/**
 * Cases on the board: opening, task states, moving between stages through gates, holds and exits.
 *
 * Rules: a case leaves a stage only when every mandatory task is done and the stage's gate checks pass;
 * it moves back only to stages the template allows, with a reason; tasks needing review are approved by someone other than the doer;
 * a party actor sees only cases they take part in, and only through the portal functions.
 * Never: skips a mandatory task; deletes history (moving back reopens tasks and logs the reason).
 */
import type { Actor, Deps, Role } from '../context.ts';
import { audit, can, nowIso, requirePerm, today } from '../context.ts';
import { DomainError, ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { addDays } from '../../../../shared/time.ts';
import { BARTER_TYPES, latestTemplateId, templateDef, type BarterType, type StageDef } from './templates.ts';
import { assertParty } from '../parties/parties.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf, changed } from '../../db/db.ts';
import { sql } from 'kysely';

export type CaseKind = 'barter' | 'purchase' | 'fractional' | 'intermediary';
export type TaskState = 'todo' | 'doing' | 'review' | 'done' | 'blocked' | 'skipped';
export type Side = 'builder' | 'supplier' | 'buyer' | 'investor' | 'platform' | 'landowner';

export interface CaseRow {
  id: number; number: string; kind: CaseKind; barter_type: BarterType | null; title: string; template_id: number; stage_key: string; stage_entered_at: string;
  status: 'active' | 'closed' | 'rejected' | 'cancelled'; status_reason: string | null; on_hold: number; on_hold_reason: string | null; on_hold_until: string | null; disputed: number;
  owner_user_id: number | null; parent_case_id: number | null; request_id: number | null; created_at: string; closed_at: string | null;
}
export interface TaskRow {
  id: number; case_id: number; stage_key: string; key: string; title: string; role: Role; mandatory: number; needs_review: number; state: TaskState;
  blocked_reason: string | null; blocked_until: string | null; skip_reason: string | null; assignee_user_id: number | null; due_day: string | null; doer_user_id: number | null; done_by: number | null; done_at: string | null;
}

/** A gate check returns a Persian reason when the case may not leave the stage, or null. Other modules register theirs. */
export type GateCheck = (deps: Deps, c: CaseRow) => Promise<string | null>;
const gates = new Map<string, GateCheck[]>();
export function registerGate(stageKey: string, check: GateCheck): void {
  gates.set(stageKey, [...(gates.get(stageKey) ?? []), check]);
}

/** Hooks run after a case enters a stage (for example: execution builds obligations). */
/** Hooks registered under this key run when a case closes after its last stage. */
export const CLOSED = '$closed';

export type StageHook = (deps: Deps, actor: Actor, c: CaseRow) => Promise<void>;
const enterHooks = new Map<string, StageHook[]>();
export function onEnterStage(stageKey: string, hook: StageHook): void {
  enterHooks.set(stageKey, [...(enterHooks.get(stageKey) ?? []), hook]);
}

/** Rules that let a whole stage be passed automatically (for example qualification for already-qualified parties). */
export type SkipRule = (deps: Deps, c: CaseRow) => Promise<boolean>;
const skipRules = new Map<string, SkipRule>();
export function registerSkipRule(name: string, rule: SkipRule): void {
  skipRules.set(name, rule);
}

export async function getCaseRow(deps: Deps, id: number): Promise<CaseRow> {
  const c = await deps.db.q.selectFrom('cases').selectAll().where('id', '=', id).executeTakeFirst();
  if (!c) throw new NotFound('پرونده پیدا نشد.');
  return c as CaseRow;
}

/** Throws NotFound unless the actor may see the case (staff with cases.read, or a party in the case). */
export async function assertCaseVisible(deps: Deps, actor: Actor, c: CaseRow): Promise<void> {
  if (actor.kind === 'party') {
    const inCase = actor.partyId && (await deps.db.q.selectFrom('case_parties').select('case_id').where('case_id', '=', c.id).where('party_id', '=', actor.partyId).executeTakeFirst());
    if (!inCase) throw new NotFound('پرونده پیدا نشد.');
    return;
  }
  requirePerm(actor, 'cases.read');
}

async function stageOf(deps: Deps, c: CaseRow, key = c.stage_key): Promise<{ stage: StageDef; index: number; all: StageDef[] }> {
  const all = (await templateDef(deps, c.template_id)).stages;
  const index = all.findIndex((s) => s.key === key);
  if (index < 0) throw new Error('stage missing');
  return { stage: all[index]!, index, all };
}

async function event(deps: Deps, actor: Actor | null, caseId: number, kind: string, text: string): Promise<void> {
  await deps.db.q.insertInto('case_events').values({ case_id: caseId, kind, text, actor_user_id: actor?.userId ?? null, at: nowIso(deps) }).execute();
}
export { event as caseEvent };

/** Creates (or reopens) the tasks of a stage for a case, honouring barter-type extras. */
async function instantiateTasks(deps: Deps, c: CaseRow, stage: StageDef, reopen = true): Promise<void> {
  const due = stage.slaDays ? addDays(today(deps), stage.slaDays) : null;
  for (const td of stage.tasks) {
    if (td.onlyFor && (!c.barter_type || !td.onlyFor.includes(c.barter_type))) continue;
    const existing = await deps.db.q.selectFrom('case_tasks').select('id').where('case_id', '=', c.id).where('stage_key', '=', stage.key).where('key', '=', td.key).executeTakeFirst();
    if (existing) {
      if (!reopen) continue;
      await deps.db.q.updateTable('case_tasks').set({ state: 'todo', due_day: due, done_by: null, done_at: null, doer_user_id: null, skip_reason: null, blocked_reason: null, blocked_until: null })
        .where('id', '=', existing.id).execute();
    } else {
      await deps.db.q.insertInto('case_tasks').values({
        case_id: c.id, stage_key: stage.key, key: td.key, title: td.title, role: td.role, mandatory: td.mandatory ? 1 : 0, needs_review: td.review ? 1 : 0, due_day: due, created_at: nowIso(deps),
      }).execute();
    }
  }
}

async function nextNumber(deps: Deps, kind: CaseKind): Promise<string> {
  const prefix = kind === 'purchase' ? 'P' : 'T';
  const r = await deps.db.q.selectFrom('cases').select((eb) => eb.fn.countAll<number>().as('n')).where('number', 'like', `${prefix}-%`).executeTakeFirstOrThrow();
  return `${prefix}-${String(Number(r.n) + 1).padStart(4, '0')}`;
}

export interface OpenCaseInput { kind: CaseKind; title: string; parties: { partyId: number; side: Side }[]; requestId?: number; parentCaseId?: number; barterType?: BarterType }

/** Opens a case on the board at its first stage. Runs inside the caller's transaction when there is one. */
export async function openCase(deps: Deps, actor: Actor, input: OpenCaseInput): Promise<number> {
  requirePerm(actor, 'cases.write');
  ensure(input.title.trim().length >= 3, 'عنوان پرونده را بنویسید.', 'title');
  ensure(input.parties.length >= 1, 'دست‌کم یک طرف به پرونده اضافه کنید.', 'parties');
  for (const p of input.parties) await assertParty(deps, p.partyId, 'parties');
  if (input.barterType) ensure(BARTER_TYPES.some((b) => b.key === input.barterType), 'نوع تهاتر درست نیست.', 'barterType');
  return deps.db.tx(async () => {
    const templateKey = input.kind === 'purchase' ? 'purchase' : 'barter';
    const templateId = await latestTemplateId(deps, templateKey);
    const first = (await templateDef(deps, templateId)).stages[0]!;
    const id = idOf(await deps.db.q.insertInto('cases').values({
      number: await nextNumber(deps, input.kind), kind: input.kind, barter_type: input.barterType ?? null, title: input.title.trim(), template_id: templateId,
      stage_key: first.key, stage_entered_at: nowIso(deps), owner_user_id: actor.userId, parent_case_id: input.parentCaseId ?? null, request_id: input.requestId ?? null, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    for (const p of input.parties) await deps.db.q.insertInto('case_parties').ignore().values({ case_id: id, party_id: p.partyId, side: p.side }).execute();
    const c = await getCaseRow(deps, id);
    await instantiateTasks(deps, c, first);
    await autoDone(deps, actor, id, first.key, 'register');
    if (input.barterType) await autoDone(deps, actor, id, first.key, 'type');
    await event(deps, actor, id, 'open', 'پرونده باز شد.');
    await audit(deps, actor, 'case.open', 'case', id);
    return id;
  });
}

/** Adds a party to an open case. */
export async function addCaseParty(deps: Deps, actor: Actor, caseId: number, partyId: number, side: Side): Promise<void> {
  requirePerm(actor, 'cases.write');
  await joinCase(deps, actor, caseId, partyId, side);
}

/** Adds a party to a case as a consequence of another permitted action (an award, a replacement, a share transfer). */
export async function joinCase(deps: Deps, actor: Actor, caseId: number, partyId: number, side: Side): Promise<void> {
  const c = await getCaseRow(deps, caseId);
  await assertParty(deps, partyId);
  await deps.db.q.insertInto('case_parties').values({ case_id: c.id, party_id: partyId, side }).onDuplicateKeyUpdate({ side }).execute();
  await event(deps, actor, c.id, 'party', 'یک طرف به پرونده اضافه شد.');
}

/** Sets the barter type; the extras of that type are added to stages entered from now on. */
export async function setBarterType(deps: Deps, actor: Actor, caseId: number, type: BarterType): Promise<void> {
  requirePerm(actor, 'cases.write');
  ensure(BARTER_TYPES.some((b) => b.key === type), 'نوع تهاتر درست نیست.', 'barterType');
  await deps.db.tx(async () => {
    const c = await getCaseRow(deps, caseId);
    await deps.db.q.updateTable('cases').set({ barter_type: type }).where('id', '=', c.id).execute();
    await instantiateTasks(deps, { ...c, barter_type: type }, (await stageOf(deps, c)).stage, false);
    await autoDone(deps, actor, c.id, c.stage_key, 'type');
    await event(deps, actor, c.id, 'type', `نوع تهاتر: ${BARTER_TYPES.find((b) => b.key === type)!.label}`);
  });
}

function actorHasTaskRole(actor: Actor, task: TaskRow): boolean {
  if (actor.kind === 'party') return task.role === 'party';
  return actor.roles.includes('admin') || actor.roles.includes(task.role);
}

const TRANSITIONS: Record<TaskState, TaskState[]> = {
  todo: ['doing', 'done', 'blocked', 'skipped', 'review'],
  doing: ['review', 'done', 'blocked', 'skipped', 'todo'],
  review: ['done', 'doing'],
  blocked: ['todo', 'doing'],
  done: ['doing'],
  skipped: ['todo'],
};

/** Changes a task's state under the board rules; returns the new state. */
export async function setTaskState(deps: Deps, actor: Actor, taskId: number, to: TaskState, opts: { reason?: string; until?: string } = {}): Promise<TaskState> {
  if (actor.kind === 'staff') requirePerm(actor, 'tasks.write');
  return deps.db.tx(async () => {
    const task = (await deps.db.q.selectFrom('case_tasks as t').innerJoin('cases as c', 'c.id', 't.case_id')
      .selectAll('t').select(['c.stage_key as case_stage', 'c.status as case_status']).where('t.id', '=', taskId).forUpdate().executeTakeFirst()) as (TaskRow & { case_stage: string; case_status: string }) | undefined;
    if (!task) throw new NotFound('کار پیدا نشد.');
    if (actor.kind === 'party') await assertCaseVisible(deps, actor, await getCaseRow(deps, task.case_id));
    if (!actorHasTaskRole(actor, task)) throw new Forbidden('این کار به نقش شما سپرده نشده است.');
    ensure(task.case_status === 'active' && task.stage_key === task.case_stage, 'این کار مال مرحله فعلی پرونده نیست.', 'state');
    ensure(TRANSITIONS[task.state].includes(to), 'این تغییر وضعیت ممکن نیست.', 'state');
    const now = nowIso(deps);
    const upd = deps.db.q.updateTable('case_tasks').where('id', '=', task.id);
    if (to === 'blocked') {
      ensure(opts.reason?.trim(), 'بنویسید منتظر چه کسی یا چه چیزی هستید.', 'reason');
      await upd.set({ state: 'blocked', blocked_reason: opts.reason!.trim(), blocked_until: opts.until ?? null }).execute();
    } else if (to === 'skipped') {
      ensure(!task.mandatory, 'این کار اجباری است و رد شدنی نیست.', 'state');
      ensure(opts.reason?.trim(), 'دلیل نامرتبط بودن را بنویسید.', 'reason');
      await upd.set({ state: 'skipped', skip_reason: opts.reason!.trim() }).execute();
    } else if (to === 'done') {
      if (task.needs_review) {
        ensure(task.state === 'review', 'این کار باید اول برای بازبینی فرستاده شود.', 'state');
        ensure(task.doer_user_id !== actor.userId, 'بازبینی را باید کس دیگری انجام دهد.', 'state');
      }
      await upd.set({ state: 'done', done_by: actor.userId, done_at: now, doer_user_id: task.doer_user_id ?? actor.userId }).execute();
    } else if (to === 'review') {
      ensure(task.needs_review, 'این کار بازبینی لازم ندارد؛ مستقیم انجام‌شده بزنید.', 'state');
      await upd.set({ state: 'review', doer_user_id: actor.userId }).execute();
    } else {
      if (task.state === 'done') {
        ensure(task.done_by === actor.userId && Date.parse(task.done_at!) > deps.clock().getTime() - 10 * 60_000, 'فقط تا ۱۰ دقیقه و فقط توسط همان شخص برمی‌گردد.', 'state');
      }
      await upd.set({ state: to, blocked_reason: null, blocked_until: null, done_by: null, done_at: null, doer_user_id: to === 'doing' ? actor.userId : null }).execute();
    }
    await event(deps, actor, task.case_id, 'task', `«${task.title}»: ${TASK_STATE_LABEL[to]}`);
    return to;
  });
}

export const TASK_STATE_LABEL: Record<TaskState, string> = {
  todo: 'برای انجام', doing: 'در حال انجام', review: 'در بازبینی', done: 'انجام‌شده', blocked: 'مسدود', skipped: 'نامرتبط',
};

/** Marks a task done on behalf of the system when the matching record exists (for example the committee decision). */
export async function autoDone(deps: Deps, actor: Actor | null, caseId: number, stageKey: string, taskKey: string): Promise<void> {
  const r = await deps.db.q.updateTable('case_tasks')
    .set({ state: 'done', done_by: actor?.userId ?? null, done_at: nowIso(deps), doer_user_id: sql<number | null>`COALESCE(doer_user_id, ${actor?.userId ?? null})` })
    .where('case_id', '=', caseId).where('stage_key', '=', stageKey).where('key', '=', taskKey).where('state', 'not in', ['done', 'skipped'])
    .executeTakeFirst();
  if (changed(r)) await event(deps, actor, caseId, 'task', `کار «${taskKey}» با ثبت رکورد مربوط خودکار انجام شد.`);
}

/** Why the case cannot leave its current stage, as a list of plain reasons (empty = may leave). */
export async function gateBlockers(deps: Deps, c: CaseRow): Promise<string[]> {
  const open = await deps.db.q.selectFrom('case_tasks').select('title')
    .where('case_id', '=', c.id).where('stage_key', '=', c.stage_key).where('mandatory', '=', 1).where('state', '<>', 'done').orderBy('id').execute();
  const reasons = open.map((t) => `کار «${t.title}» هنوز انجام نشده است.`);
  for (const g of gates.get(c.stage_key) ?? []) {
    const r = await g(deps, c);
    if (r) reasons.push(r);
  }
  if (c.on_hold) reasons.push('پرونده در حالت انتظار است.');
  return reasons;
}

/** Moves the case to the next stage when the gate is open; passes stages whose skip rule holds. */
export async function advanceStage(deps: Deps, actor: Actor, caseId: number): Promise<string> {
  requirePerm(actor, 'cases.write');
  return deps.db.tx(async () => {
    let c = await getCaseRow(deps, caseId);
    ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
    const blockers = await gateBlockers(deps, c);
    if (blockers.length) throw new DomainError(blockers.join(' '), 'gate');
    const { index, all } = await stageOf(deps, c);
    let nextIndex = index + 1;
    if (nextIndex >= all.length) {
      await deps.db.q.updateTable('cases').set({ status: 'closed', closed_at: nowIso(deps) }).where('id', '=', c.id).execute();
      await event(deps, actor, c.id, 'close', 'پرونده بسته شد.');
      await audit(deps, actor, 'case.close', 'case', c.id);
      for (const h of enterHooks.get(CLOSED) ?? []) await h(deps, actor, c);
      return 'closed';
    }
    while (nextIndex < all.length - 1) {
      const s = all[nextIndex]!;
      const rule = s.skipWhen ? skipRules.get(s.skipWhen) : undefined;
      if (!rule || !(await rule(deps, c))) break;
      await event(deps, actor, c.id, 'skip', `مرحله «${s.name}» خودکار رد شد، چون شرطش از قبل برقرار است.`);
      nextIndex++;
    }
    const next = all[nextIndex]!;
    await deps.db.q.updateTable('cases').set({ stage_key: next.key, stage_entered_at: nowIso(deps) }).where('id', '=', c.id).execute();
    c = await getCaseRow(deps, caseId);
    await instantiateTasks(deps, c, next);
    await event(deps, actor, c.id, 'stage', `پرونده به مرحله «${next.name}» رفت.`);
    for (const h of enterHooks.get(next.key) ?? []) await h(deps, actor, c);
    return next.key;
  });
}

/** Moves the case back to an allowed earlier stage with a reason; that stage's tasks reopen. */
export async function moveBack(deps: Deps, actor: Actor, caseId: number, toStage: string, reason: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  await sendBack(deps, actor, caseId, toStage, reason);
}

/** The move back itself, for rules that send a case back as part of another permitted decision (the committee's «revise»). */
export async function sendBack(deps: Deps, actor: Actor, caseId: number, toStage: string, reason: string): Promise<void> {
  ensure(reason?.trim(), 'دلیل برگشت را بنویسید.', 'reason');
  await deps.db.tx(async () => {
    const c = await getCaseRow(deps, caseId);
    const { stage, all } = await stageOf(deps, c);
    ensure(stage.backTo?.includes(toStage), 'از این مرحله فقط به مرحله‌های مجاز می‌شود برگشت.', 'toStage');
    const target = all.find((s) => s.key === toStage)!;
    await deps.db.q.updateTable('cases').set({ stage_key: target.key, stage_entered_at: nowIso(deps) }).where('id', '=', c.id).execute();
    await instantiateTasks(deps, { ...c, stage_key: target.key }, target);
    await event(deps, actor, c.id, 'back', `برگشت به «${target.name}»: ${reason.trim()}`);
  });
}

/** Puts a case on hold (waiting for someone) or resumes it. Deadlines do not count while on hold. */
export async function setHold(deps: Deps, actor: Actor, caseId: number, hold: boolean, reason?: string, until?: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  if (hold) ensure(reason?.trim(), 'بنویسید منتظر چه کسی هستید.', 'reason');
  const c = await getCaseRow(deps, caseId);
  await deps.db.q.updateTable('cases').set({ on_hold: hold ? 1 : 0, on_hold_reason: hold ? reason!.trim() : null, on_hold_until: hold ? until ?? null : null }).where('id', '=', c.id).execute();
  await event(deps, actor, c.id, 'hold', hold ? `در انتظار: ${reason!.trim()}` : 'پرونده از انتظار درآمد.');
}

/** Rejects or cancels a case with a mandatory reason; it leaves the board and is archived. */
export async function exitCase(deps: Deps, actor: Actor, caseId: number, status: 'rejected' | 'cancelled', reason: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  await endCase(deps, actor, caseId, status, reason);
}

/** Ends a case as part of another permitted decision (a committee rejection, a termination ruled in a dispute). */
export async function endCase(deps: Deps, actor: Actor, caseId: number, status: 'rejected' | 'cancelled', reason: string): Promise<void> {
  ensure(reason?.trim(), 'دلیل را بنویسید.', 'reason');
  const c = await getCaseRow(deps, caseId);
  ensure(c.status === 'active', 'این پرونده قبلاً بسته شده است.', 'form');
  await deps.db.q.updateTable('cases').set({ status, status_reason: reason.trim(), closed_at: nowIso(deps) }).where('id', '=', c.id).execute();
  await event(deps, actor, c.id, status, `${status === 'rejected' ? 'رد شد' : 'فسخ شد'}: ${reason.trim()}`);
  await audit(deps, actor, `case.${status}`, 'case', c.id);
}

/** The board: active cases grouped by stage of the newest template of a kind. */
export async function board(deps: Deps, actor: Actor, kind: 'barter' | 'purchase') {
  requirePerm(actor, 'cases.read');
  const tplId = await latestTemplateId(deps, kind);
  const stages = (await templateDef(deps, tplId)).stages;
  const kinds = kind === 'purchase' ? ['purchase'] : ['barter', 'fractional', 'intermediary'];
  const t = today(deps);
  const countTasks = (extra: ReturnType<typeof sql>) =>
    sql<number>`(SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.stage_key = c.stage_key AND ${extra})`;
  const cases = await deps.db.q.selectFrom('cases as c').leftJoin('users as u', 'u.id', 'c.owner_user_id')
    .selectAll('c')
    .select([
      'u.display_name as owner_name',
      countTasks(sql`t.mandatory = 1`).as('mandatory_total'),
      countTasks(sql`t.mandatory = 1 AND t.state = 'done'`).as('mandatory_done'),
      countTasks(sql`t.state = 'blocked'`).as('blocked'),
      countTasks(sql`t.state NOT IN ('done', 'skipped') AND t.due_day < ${t}`).as('overdue'),
    ])
    .where('c.status', '=', 'active').where('c.kind', 'in', kinds).orderBy('c.id').execute();
  return {
    stages: stages.map((s) => ({ key: s.key, name: s.name })),
    cards: await mapAsync(cases, async (c) => ({
      id: c.id, number: c.number, title: c.title, stageKey: c.stage_key, kind: c.kind as CaseKind, barterType: c.barter_type as BarterType | null,
      progress: { done: Number(c.mandatory_done), total: Number(c.mandatory_total) }, onHold: !!c.on_hold, disputed: !!c.disputed, blocked: Number(c.blocked) > 0, overdue: Number(c.overdue) > 0,
      ownerName: c.owner_name, parties: await casePartyNames(deps, c.id),
    })),
  };
}

/** The parties of a case with their sides. */
export async function casePartyNames(deps: Deps, caseId: number) {
  return (await deps.db.q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id')
    .select(['p.id as partyId', 'p.name', 'cp.side']).where('cp.case_id', '=', caseId).orderBy('cp.side').execute()) as { partyId: number; name: string; side: Side }[];
}

function taskDto(t: TaskRow) {
  return { id: t.id, stageKey: t.stage_key, key: t.key, title: t.title, role: t.role, mandatory: !!t.mandatory, needsReview: !!t.needs_review, state: t.state, blockedReason: t.blocked_reason, blockedUntil: t.blocked_until, skipReason: t.skip_reason, dueDay: t.due_day, doneAt: t.done_at };
}

/** One case for staff: stages with tasks, gate status, parties and history. */
export async function getCase(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, caseId);
  await assertCaseVisible(deps, actor, c);
  const { stage, all } = await stageOf(deps, c);
  const tasks = (await deps.db.q.selectFrom('case_tasks').selectAll().where('case_id', '=', c.id).orderBy('id').execute()) as TaskRow[];
  return {
    id: c.id, number: c.number, kind: c.kind, barterType: c.barter_type, title: c.title, status: c.status, statusReason: c.status_reason,
    stageKey: c.stage_key, stageName: stage.name, onHold: !!c.on_hold, onHoldReason: c.on_hold_reason, disputed: !!c.disputed, parentCaseId: c.parent_case_id,
    stages: all.map((s) => ({ key: s.key, name: s.name, backAllowed: !!stage.backTo?.includes(s.key) })),
    tasks: tasks.filter((t) => t.stage_key === c.stage_key).map(taskDto),
    history: tasks.filter((t) => t.stage_key !== c.stage_key).map(taskDto),
    gate: c.status === 'active' ? await gateBlockers(deps, c) : [],
    parties: await casePartyNames(deps, c.id),
    children: await deps.db.q.selectFrom('cases').select(['id', 'number', 'title', 'stage_key as stageKey']).where('parent_case_id', '=', c.id).orderBy('id').execute(),
    events: await deps.db.q.selectFrom('case_events').select(['kind', 'text', 'at']).where('case_id', '=', c.id).orderBy('id', 'desc').limit(50).execute(),
    canWrite: can(actor, 'cases.write'),
  };
}

/** Index of a stage in the case's template (used by fractional mother/child rules). */
export async function stageIndex(deps: Deps, c: CaseRow, key = c.stage_key): Promise<number> {
  return (await stageOf(deps, c, key)).index;
}
