/**
 * Free tasks: assignee, deadline, priority, checklist, link, repeat, reminders once per kind, the views, and the dashboard's late count.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { createParty } from '../src/domain/parties/parties.ts';
import { addCheck, createTodo, lateTodos, listTodos, setCheck, setTodoState, todoReminders, updateTodo } from '../src/domain/tasks/todos.ts';
import { todayInbox } from '../src/domain/board/inbox.ts';

test('a task for a colleague: checklist, link, views by who may see them; a party never touches tasks', async () => {
  const w = await world();
  const broker = await w.staff(['broker'], 'کارگزار');
  const finance = await w.staff(['finance'], 'مالی');
  const viewer = await w.staff(['viewer'], 'ناظر کل');
  const party = await createParty(w.deps, w.admin, { kind: 'company', name: 'شرکت آزمون', roles: ['supplier'] });
  assert.equal((await caught(() => createTodo(w.deps, viewer, { title: 'x' })))!.name, 'Forbidden');
  assert.match((await caught(() => createTodo(w.deps, broker, { title: ' ' })))!.message, /عنوان/);
  assert.match((await caught(() => createTodo(w.deps, broker, { title: 'تماس', linkType: 'party', linkId: 99999 })))!.message, /پیدا نشد/);
  const id = await createTodo(w.deps, broker, { title: 'پیگیری چک', assigneeUserId: finance.userId, dueDay: '2026-12-09', priority: 1, linkType: 'party', linkId: party, checks: ['تماس', 'ثبت در دفتر'] });
  const mine = await listTodos(w.deps, finance, 'mine');
  assert.equal(mine.length, 1);
  assert.equal(mine[0]!.linkLabel, 'شرکت آزمون');
  assert.deepEqual(mine[0]!.checks.map((c) => c.label), ['تماس', 'ثبت در دفتر']);
  assert.equal((await listTodos(w.deps, broker, 'created')).length, 1);
  assert.equal((await listTodos(w.deps, broker, 'mine')).length, 0);
  assert.equal((await listTodos(w.deps, w.admin, 'link', { linkType: 'party', linkId: party })).length, 1);
  const inspector = await w.staff(['inspector'], 'بازرس');
  assert.equal((await caught(() => listTodos(w.deps, inspector, 'team')))!.name, 'Forbidden');
  assert.equal((await listTodos(w.deps, w.admin, 'team')).length, 1);
  const other = await w.staff(['broker'], 'کارگزار دوم');
  assert.equal((await caught(() => setTodoState(w.deps, other, id, 'done')))!.name, 'Forbidden');
  await setCheck(w.deps, finance, mine[0]!.checks[0]!.id, true);
  await addCheck(w.deps, finance, id, 'فرستادن رسید');
  assert.equal((await listTodos(w.deps, finance, 'mine'))[0]!.checks.filter((c) => c.done).length, 1);
  assert.ok((await todayInbox(w.deps, finance)).some((i) => i.kind === 'todo' && i.title === 'پیگیری چک'), 'urgent work shows on «امروز»');
  const portal = await w.portal(party);
  assert.equal((await caught(() => listTodos(w.deps, portal, 'mine')))!.name, 'Forbidden');
});

test('a weekly task makes its next one when done; undo within ten minutes cancels it; a monthly one keeps the month end', async () => {
  const w = await world();
  const broker = await w.staff(['broker'], 'کارگزار');
  const id = await createTodo(w.deps, broker, { title: 'گزارش هفتگی', dueDay: '2026-12-07', recur: 'weekly', checks: ['جمع کردن اعداد'] });
  await setCheck(w.deps, broker, (await listTodos(w.deps, broker, 'mine'))[0]!.checks[0]!.id, true);
  const next = await setTodoState(w.deps, broker, id, 'done');
  let open = await listTodos(w.deps, broker, 'mine');
  assert.equal(open.length, 1);
  assert.equal(open[0]!.id, next);
  assert.equal(open[0]!.dueDay, '2026-12-14');
  assert.equal(open[0]!.checks[0]!.done, false, 'the checklist starts fresh');
  await setTodoState(w.deps, broker, id, 'open');
  open = await listTodos(w.deps, broker, 'mine');
  assert.deepEqual(open.map((t) => t.id), [id], 'undo cancels the next one');
  await setTodoState(w.deps, broker, id, 'done');
  w.clock.advanceDays(1);
  assert.match((await caught(() => setTodoState(w.deps, broker, id, 'open')))!.message, /۱۰ دقیقه/);
  const m = await createTodo(w.deps, broker, { title: 'اجاره', dueDay: '2027-01-31', recur: 'monthly' });
  const mNext = await setTodoState(w.deps, broker, m, 'done');
  assert.equal((await listTodos(w.deps, broker, 'mine')).find((t) => t.id === mNext)!.dueDay, '2027-02-28');
});

test('reminders go a day before, on the day and once when late; the dashboard counts late tasks by person', async () => {
  const w = await world();
  const broker = await w.staff(['broker'], 'کارگزار');
  await w.deps.db.q.updateTable('users').set({ bale_chat_id: '777' }).where('id', '=', broker.userId).execute();
  const id = await createTodo(w.deps, w.admin, { title: 'بازدید از کارگاه', assigneeUserId: broker.userId, dueDay: '2026-12-08' });
  assert.equal(await todoReminders(w.deps), 1, 'a day before');
  assert.equal(await todoReminders(w.deps), 0, 'never twice');
  w.clock.advanceDays(1);
  assert.equal(await todoReminders(w.deps), 1, 'on the day');
  w.clock.advanceDays(1);
  assert.equal(await todoReminders(w.deps), 1, 'late');
  w.clock.advanceDays(3);
  assert.equal(await todoReminders(w.deps), 0, 'late only once');
  const jobs = await w.deps.db.q.selectFrom('jobs').select('payload').where('kind', '=', 'notify.bale').execute();
  assert.ok(jobs.length >= 3, 'Bale messages are queued for the worker');
  const late = await lateTodos(w.deps);
  assert.equal(late.count, 1);
  assert.equal(late.people[0]!.name, 'کارگزار');
  await updateTodo(w.deps, broker, id, { title: 'بازدید از کارگاه', dueDay: '2026-12-20' });
  assert.equal((await lateTodos(w.deps)).count, 0);
});
