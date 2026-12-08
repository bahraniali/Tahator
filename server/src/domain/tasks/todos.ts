/**
 * Free tasks (decision 0027): work that is not a stage task of a case — with an assignee, a deadline, a priority, a checklist,
 * an optional link to a case, party, project or deal, and a repeat (daily, weekly, monthly).
 *
 * Rules: only staff; tasks.write creates and assigns; the assignee, the creator or an admin changes a task; the team view needs reports.read;
 * a repeated task makes its next one when it is done, and undoing within ten minutes cancels that next one;
 * reminders (a day before, on the day, once when late) go in-app and to Bale once per kind.
 * Never: deletes a task (it is cancelled); shows a task to a party; sends a reminder twice.
 */
import { audit, nowIso, requirePerm, requireStaff, today, type Actor, type Deps } from '../context.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';
import { addDays, daysBetween, showDay } from '../../../../shared/time.ts';
import { registerInboxProvider } from '../board/inbox.ts';
import { registerScheduler } from '../../worker/worker.ts';
import { alert } from '../alerts.ts';
import { sql } from 'kysely';

export type LinkType = 'case' | 'party' | 'project' | 'deal';
export type Recur = 'daily' | 'weekly' | 'monthly';
export type TodoView = 'mine' | 'team' | 'created' | 'link';
export interface TodoInput {
  title: string; note?: string; assigneeUserId?: number; dueDay?: string | null; priority?: number;
  linkType?: LinkType | null; linkId?: number | null; recur?: Recur | null; checks?: string[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LINK_TABLE = { case: 'cases', party: 'parties', project: 'projects', deal: 'deals' } as const;

async function todoRow(deps: Deps, id: number) {
  const t = await deps.db.q.selectFrom('todos').selectAll().where('id', '=', id).executeTakeFirst();
  if (!t) throw new NotFound('کار پیدا نشد.');
  return t;
}

function mayChange(actor: Actor, t: { assignee_user_id: number; created_by: number }): void {
  requireStaff(actor);
  if (t.assignee_user_id !== actor.userId && t.created_by !== actor.userId && !actor.roles.includes('admin')) throw new Forbidden('این کار مال شما نیست.');
}

async function checkAssignee(deps: Deps, userId: number): Promise<void> {
  const u = await deps.db.q.selectFrom('users').select('id').where('id', '=', userId).where('kind', '=', 'staff').where('active', '=', 1).executeTakeFirst();
  ensure(u, 'این همکار پیدا نشد یا غیرفعال است.', 'assigneeUserId');
}

async function checkLink(deps: Deps, type: LinkType | null | undefined, id: number | null | undefined): Promise<void> {
  if (!type) return;
  ensure(LINK_TABLE[type] && id, 'پیوند درست نیست.', 'linkId');
  const r = await deps.db.q.selectFrom(LINK_TABLE[type]).select('id').where('id', '=', id!).executeTakeFirst();
  ensure(r, 'آنچه به آن پیوند داده‌اید پیدا نشد.', 'linkId');
}

function cleanInput(input: TodoInput) {
  const title = input.title?.trim() ?? '';
  ensure(title && title.length <= 200, 'عنوان کار را بنویسید.', 'title');
  const priority = input.priority ?? 2;
  ensure([1, 2, 3].includes(priority), 'اولویت درست نیست.', 'priority');
  ensure(!input.dueDay || DAY.test(input.dueDay), 'مهلت درست نیست.', 'dueDay');
  ensure(!input.recur || ['daily', 'weekly', 'monthly'].includes(input.recur), 'تکرار درست نیست.', 'recur');
  const checks = (input.checks ?? []).map((c) => String(c).trim()).filter(Boolean);
  ensure(checks.length <= 30 && checks.every((c) => c.length <= 200), 'فهرست بررسی بیش از حد بلند است.', 'checks');
  return { title, priority, checks, note: input.note?.trim() || null };
}

/** Creates a task (assigned to the creator unless someone else is named). */
export async function createTodo(deps: Deps, actor: Actor, input: TodoInput): Promise<number> {
  requirePerm(actor, 'tasks.write');
  const c = cleanInput(input);
  const assignee = input.assigneeUserId ?? actor.userId;
  await checkAssignee(deps, assignee);
  await checkLink(deps, input.linkType, input.linkId);
  return deps.db.tx(async () => {
    const id = idOf(await deps.db.q.insertInto('todos').values({
      title: c.title, note: c.note, assignee_user_id: assignee, created_by: actor.userId, due_day: input.dueDay || null, priority: c.priority,
      link_type: input.linkType || null, link_id: input.linkType ? input.linkId ?? null : null, recur: input.recur || null, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    for (const label of c.checks) await deps.db.q.insertInto('todo_checks').values({ todo_id: id, label, done: 0, created_at: nowIso(deps) }).execute();
    await audit(deps, actor, 'todo.create', 'todo', id, { assignee });
    if (assignee !== actor.userId) {
      await alert(deps, { userId: assignee }, 'کار تازه برای شما', `«${c.title}»${input.dueDay ? ` — مهلت ${showDay(input.dueDay)}` : ''}`, '/today?view=mine', `todo:${id}:assigned`);
    }
    return id;
  });
}

/** Changes a task's title, note, assignee, deadline, priority or repeat. */
export async function updateTodo(deps: Deps, actor: Actor, id: number, input: TodoInput): Promise<void> {
  const t = await todoRow(deps, id);
  mayChange(actor, t);
  ensure(t.state === 'open', 'کار بسته شده؛ اول دوباره بازش کنید.', 'form');
  const c = cleanInput(input);
  const assignee = input.assigneeUserId ?? t.assignee_user_id;
  if (assignee !== t.assignee_user_id) { requirePerm(actor, 'tasks.write'); await checkAssignee(deps, assignee); }
  await deps.db.q.updateTable('todos').set({ title: c.title, note: c.note, assignee_user_id: assignee, due_day: input.dueDay || null, priority: c.priority, recur: input.recur || null }).where('id', '=', id).execute();
  if (input.dueDay !== t.due_day) await deps.db.q.deleteFrom('todo_reminders').where('todo_id', '=', id).execute();
  await audit(deps, actor, 'todo.update', 'todo', id);
  if (assignee !== t.assignee_user_id && assignee !== actor.userId) {
    await alert(deps, { userId: assignee }, 'کار تازه برای شما', `«${c.title}»`, '/today?view=mine', `todo:${id}:assigned:${assignee}`);
  }
}

function nextDue(day: string, recur: Recur): string {
  if (recur === 'daily') return addDays(day, 1);
  if (recur === 'weekly') return addDays(day, 7);
  const d = new Date(`${day}T12:00:00Z`);
  const want = d.getUTCMonth() + 1;
  d.setUTCMonth(want);
  if (d.getUTCMonth() !== want % 12) d.setUTCDate(0); // 31 Jan → 28/29 Feb
  return d.toISOString().slice(0, 10);
}

/** Done, cancelled, or open again (undo within ten minutes by the same person). Returns the next task of a repeat, if one was made. */
export async function setTodoState(deps: Deps, actor: Actor, id: number, to: 'open' | 'done' | 'cancelled'): Promise<number | null> {
  return deps.db.tx(async () => {
    const t = await todoRow(deps, id);
    mayChange(actor, t);
    ensure(t.state !== to, 'وضعیت همین است.', 'state');
    const now = nowIso(deps);
    let next: number | null = null;
    if (to === 'open') {
      ensure(t.done_by === actor.userId && t.done_at && Date.parse(t.done_at) > deps.clock().getTime() - 10 * 60_000, 'فقط تا ۱۰ دقیقه و فقط توسط همان شخص برمی‌گردد.', 'state');
      if (t.next_id) await deps.db.q.updateTable('todos').set({ state: 'cancelled', done_by: actor.userId, done_at: now }).where('id', '=', t.next_id).where('state', '=', 'open').execute();
      await deps.db.q.updateTable('todos').set({ state: 'open', done_by: null, done_at: null, next_id: null }).where('id', '=', id).execute();
    } else {
      ensure(t.state === 'open', 'این کار بسته شده است.', 'state');
      if (to === 'done' && t.recur) {
        const due = nextDue(t.due_day ?? today(deps), t.recur as Recur);
        next = idOf(await deps.db.q.insertInto('todos').values({
          title: t.title, note: t.note, assignee_user_id: t.assignee_user_id, created_by: t.created_by, due_day: due, priority: t.priority,
          link_type: t.link_type, link_id: t.link_id, recur: t.recur, series_id: t.series_id ?? t.id, created_at: now,
        }).executeTakeFirstOrThrow());
        const checks = await deps.db.q.selectFrom('todo_checks').select('label').where('todo_id', '=', id).orderBy('id').execute();
        for (const c of checks) await deps.db.q.insertInto('todo_checks').values({ todo_id: next, label: c.label, done: 0, created_at: now }).execute();
      }
      await deps.db.q.updateTable('todos').set({ state: to, done_by: actor.userId, done_at: now, next_id: next }).where('id', '=', id).execute();
    }
    await audit(deps, actor, `todo.${to}`, 'todo', id);
    return next;
  });
}

/** Adds a checklist line. */
export async function addCheck(deps: Deps, actor: Actor, todoId: number, label: string): Promise<number> {
  const t = await todoRow(deps, todoId);
  mayChange(actor, t);
  const l = label.trim();
  ensure(l && l.length <= 200, 'متن را بنویسید.', 'label');
  const n = await deps.db.q.selectFrom('todo_checks').select(sql<number>`COUNT(*)`.as('n')).where('todo_id', '=', todoId).executeTakeFirstOrThrow();
  ensure(Number(n.n) < 30, 'بیش از ۳۰ مورد نمی‌شود.', 'label');
  return idOf(await deps.db.q.insertInto('todo_checks').values({ todo_id: todoId, label: l, done: 0, created_at: nowIso(deps) }).executeTakeFirstOrThrow());
}

/** Ticks or unticks a checklist line. */
export async function setCheck(deps: Deps, actor: Actor, checkId: number, done: boolean): Promise<void> {
  const c = await deps.db.q.selectFrom('todo_checks').select('todo_id').where('id', '=', checkId).executeTakeFirst();
  if (!c) throw new NotFound('مورد پیدا نشد.');
  mayChange(actor, await todoRow(deps, c.todo_id));
  await deps.db.q.updateTable('todo_checks').set({ done: done ? 1 : 0 }).where('id', '=', checkId).execute();
}

/** Tasks for a view: mine (assigned to me), created (by me for others), team (everyone; reports.read), link (one case, party, project or deal). */
export async function listTodos(deps: Deps, actor: Actor, view: TodoView, opts: { linkType?: LinkType; linkId?: number; done?: boolean } = {}) {
  requireStaff(actor);
  let q = deps.db.q.selectFrom('todos as t').innerJoin('users as a', 'a.id', 't.assignee_user_id').innerJoin('users as c', 'c.id', 't.created_by')
    .select(['t.id', 't.title', 't.note', 't.due_day as dueDay', 't.priority', 't.state', 't.recur', 't.link_type as linkType', 't.link_id as linkId',
      't.assignee_user_id as assigneeUserId', 'a.display_name as assigneeName', 't.created_by as createdBy', 'c.display_name as creatorName', 't.done_at as doneAt', 't.done_by as doneBy']);
  if (view === 'mine') q = q.where('t.assignee_user_id', '=', actor.userId);
  else if (view === 'created') q = q.where('t.created_by', '=', actor.userId).where('t.assignee_user_id', '<>', actor.userId);
  else if (view === 'team') requirePerm(actor, 'reports.read');
  else {
    ensure(opts.linkType && LINK_TABLE[opts.linkType] && opts.linkId, 'پیوند درست نیست.', 'linkId');
    requirePerm(actor, 'cases.read');
    q = q.where('t.link_type', '=', opts.linkType!).where('t.link_id', '=', opts.linkId!);
  }
  const t = today(deps);
  q = opts.done ? q.where('t.state', '=', 'done').where('t.done_at', '>=', `${addDays(t, -7)}`) : q.where('t.state', '=', 'open');
  const rows = await q.orderBy(sql`t.due_day IS NULL`).orderBy('t.due_day').orderBy('t.priority').orderBy('t.id').limit(300).execute();
  const checks = rows.length ? await deps.db.q.selectFrom('todo_checks').select(['id', 'todo_id', 'label', 'done']).where('todo_id', 'in', rows.map((r) => r.id)).orderBy('id').execute() : [];
  const names = await linkNames(deps, rows);
  return rows.map((r) => ({
    ...r, late: !!r.dueDay && r.state === 'open' && r.dueDay < t,
    mine: r.assigneeUserId === actor.userId, canChange: r.assigneeUserId === actor.userId || r.createdBy === actor.userId || actor.roles.includes('admin'),
    linkLabel: r.linkType ? names.get(`${r.linkType}:${r.linkId}`) ?? null : null,
    checks: checks.filter((c) => c.todo_id === r.id).map((c) => ({ id: c.id, label: c.label, done: !!c.done })),
  }));
}

async function linkNames(deps: Deps, rows: { linkType: string | null; linkId: number | null }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = (type: string) => [...new Set(rows.filter((r) => r.linkType === type && r.linkId).map((r) => r.linkId!))];
  const cs = ids('case'); if (cs.length) for (const r of await deps.db.q.selectFrom('cases').select(['id', 'number', 'title']).where('id', 'in', cs).execute()) out.set(`case:${r.id}`, `${r.number} — ${r.title}`);
  const ps = ids('party'); if (ps.length) for (const r of await deps.db.q.selectFrom('parties').select(['id', 'name']).where('id', 'in', ps).execute()) out.set(`party:${r.id}`, r.name);
  const pj = ids('project'); if (pj.length) for (const r of await deps.db.q.selectFrom('projects').select(['id', 'name']).where('id', 'in', pj).execute()) out.set(`project:${r.id}`, r.name);
  const ds = ids('deal'); if (ds.length) for (const r of await deps.db.q.selectFrom('deals as d').innerJoin('cases as c', 'c.id', 'd.case_id').select(['d.id', 'c.number']).where('d.id', 'in', ds).execute()) out.set(`deal:${r.id}`, `معاملهٔ ${r.number}`);
  return out;
}

/** Active staff to assign tasks to. */
export async function assignablePeople(deps: Deps, actor: Actor) {
  requirePerm(actor, 'tasks.write');
  return await deps.db.q.selectFrom('users').select(['id', 'display_name as name']).where('kind', '=', 'staff').where('active', '=', 1).orderBy('display_name').execute();
}

/** Late open tasks by assignee, for the manager's dashboard. */
export async function lateTodos(deps: Deps): Promise<{ count: number; people: { name: string; n: number }[] }> {
  const rows = await deps.db.q.selectFrom('todos as t').innerJoin('users as u', 'u.id', 't.assignee_user_id')
    .select(['u.display_name as name', sql<number>`COUNT(*)`.as('n')]).where('t.state', '=', 'open').where('t.due_day', '<', today(deps))
    .groupBy('u.display_name').orderBy(sql`COUNT(*)`, 'desc').execute();
  const people = rows.map((r) => ({ name: r.name, n: Number(r.n) }));
  return { count: people.reduce((s, p) => s + p.n, 0), people };
}

/** Reminders: a day before, on the day, and once when late; each kind once per task. */
export async function todoReminders(deps: Deps): Promise<number> {
  const t = today(deps);
  const due = await deps.db.q.selectFrom('todos').select(['id', 'title', 'due_day', 'assignee_user_id', 'created_by'])
    .where('state', '=', 'open').where('due_day', '<=', addDays(t, 1)).orderBy('id').limit(500).execute();
  let n = 0;
  for (const d of due) {
    const days = daysBetween(t, d.due_day!);
    const kind = days < 0 ? 'late' : days === 0 ? 'd0' : 'd1';
    const r = await deps.db.q.insertInto('todo_reminders').ignore().values({ todo_id: d.id, kind, at: nowIso(deps) }).executeTakeFirst();
    if (!Number(r.numInsertedOrUpdatedRows ?? 0)) continue;
    const title = kind === 'late' ? 'کار از مهلت گذشت' : kind === 'd0' ? 'مهلت کار امروز است' : 'مهلت کار فرداست';
    await alert(deps, { userId: d.assignee_user_id }, title, `«${d.title}» — ${showDay(d.due_day)}`, '/today?view=mine', `todo:${d.id}:${kind}`);
    if (kind === 'late' && d.created_by !== d.assignee_user_id) await alert(deps, { userId: d.created_by }, title, `«${d.title}» — ${showDay(d.due_day)}`, '/today?view=created', `todo:${d.id}:late:creator`);
    n++;
  }
  return n;
}

registerScheduler(todoReminders);

registerInboxProvider(async (deps, actor) => {
  if (actor.kind !== 'staff') return [];
  const t = today(deps);
  const rows = await deps.db.q.selectFrom('todos').select(['id', 'title', 'due_day', 'priority']).where('assignee_user_id', '=', actor.userId).where('state', '=', 'open')
    .where((eb) => eb.or([eb('due_day', '<=', addDays(t, 2)), eb('priority', '=', 1)])).orderBy('id').limit(50).execute();
  return rows.map((r) => ({
    kind: 'todo', title: r.title, because: r.priority === 1 ? 'کار فوری شما' : 'کاری که به شما سپرده شده', link: '/today?view=mine', dueDay: r.due_day,
    urgency: r.due_day && r.due_day < t ? 0 : r.due_day && daysBetween(t, r.due_day) <= 2 ? 1 : 2,
  }));
});
