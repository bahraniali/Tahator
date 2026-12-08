/**
 * Cases on the board: opening a request, task states, moving between stages through gates, holds and exits.
 *
 * Rules: a case leaves a stage only when every mandatory task is done and the stage's gate checks pass;
 * it moves back only to stages the template allows, with a reason; tasks needing review are approved by someone other than the doer;
 * a task the system finishes from a record (`auto`) has no manual «انجام شد»; a note task is finished with a written note;
 * each stage belongs to one of four phases, and work of a later phase (deal, quote, contract, obligations) waits for its phase;
 * a party actor sees only cases they take part in, and only through the portal functions.
 * Never: skips a mandatory task; deletes history (moving back reopens tasks and logs the reason).
 */
import type { Actor, Deps, Role } from '../context.ts';
import { audit, can, nowIso, requirePerm, today } from '../context.ts';
import { DomainError, ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { addDays } from '../../../../shared/time.ts';
import { BARTER_TYPES, latestTemplateId, PHASES, phaseOf, templateDef, type BarterType, type Phase, type StageDef } from './templates.ts';
import { assertParty } from '../parties/parties.ts';
import { CASE_TIMELINE_LABEL, PHASE_LABEL } from '../../../../shared/glossary.ts';
import { markCurrent, needFlow, type TimelineStep } from './needFlow.ts';
import { caseDocuments } from '../documents/caseDocuments.ts';
import { resolveRoles } from '../auth/roles.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf, changed } from '../../db/db.ts';
import { sql } from 'kysely';

export type CaseKind = 'barter' | 'purchase' | 'fractional' | 'intermediary';
export type TaskState = 'todo' | 'doing' | 'review' | 'done' | 'blocked' | 'skipped';
export type Side = 'builder' | 'supplier' | 'buyer' | 'investor' | 'platform' | 'landowner';

export interface CaseRow {
  id: number; number: string; kind: CaseKind; barter_type: BarterType | null; title: string; template_id: number; stage_key: string; stage_entered_at: string;
  status: 'active' | 'closed' | 'rejected' | 'cancelled'; status_reason: string | null; on_hold: number; on_hold_reason: string | null; on_hold_until: string | null; disputed: number;
  owner_user_id: number | null; parent_case_id: number | null; contract_group: number | null; request_id: number | null; project_id: number | null; created_at: string; closed_at: string | null;
}
export interface TaskRow {
  id: number; case_id: number; stage_key: string; key: string; title: string; role: Role; mandatory: number; needs_review: number; state: TaskState;
  blocked_reason: string | null; blocked_until: string | null; skip_reason: string | null; note: string | null; assignee_user_id: number | null; due_day: string | null; doer_user_id: number | null; done_by: number | null; done_at: string | null;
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
/** The hook key run when a case is rejected or cancelled (not closed by finishing its stages). */
export const ENDED = '$ended';

export type StageHook = (deps: Deps, actor: Actor, c: CaseRow) => Promise<void>;
const enterHooks = new Map<string, StageHook[]>();
export function onEnterStage(stageKey: string, hook: StageHook): void {
  enterHooks.set(stageKey, [...(enterHooks.get(stageKey) ?? []), hook]);
}

/** Checks that tick an `auto` task when its record already exists (run when the stage's tasks are made and before a move). */
export type TaskCheck = (deps: Deps, c: CaseRow) => Promise<boolean>;
const taskChecks = new Map<string, TaskCheck>();
export function registerTaskCheck(stageKey: string, taskKey: string, check: TaskCheck): void {
  taskChecks.set(`${stageKey}/${taskKey}`, check);
}

/** Ticks the open `auto` tasks of the current stage whose records exist. */
export async function syncAutoTasks(deps: Deps, actor: Actor | null, c: CaseRow): Promise<void> {
  const open = await deps.db.q.selectFrom('case_tasks').select('key').where('case_id', '=', c.id).where('stage_key', '=', c.stage_key).where('state', 'not in', ['done', 'skipped']).execute();
  for (const t of open) {
    const check = taskChecks.get(`${c.stage_key}/${t.key}`);
    if (check && (await check(deps, c))) await autoDone(deps, actor, c.id, c.stage_key, t.key);
  }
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

export async function stageOf(deps: Deps, c: CaseRow, key = c.stage_key): Promise<{ stage: StageDef; index: number; all: StageDef[] }> {
  const all = (await templateDef(deps, c.template_id)).stages;
  const index = all.findIndex((s) => s.key === key);
  if (index < 0) throw new Error('stage missing');
  return { stage: all[index]!, index, all };
}


/** The phase the case is in now. */
export async function casePhase(deps: Deps, c: CaseRow): Promise<Phase> {
  return phaseOf((await stageOf(deps, c)).stage);
}

/** Refuses work that belongs to a later phase (for example a quote or a deal while the request is still being assessed). */
export async function assertPhaseAtLeast(deps: Deps, c: CaseRow, phase: Phase, what: string): Promise<void> {
  const now = await casePhase(deps, c);
  ensure(PHASES.indexOf(now) >= PHASES.indexOf(phase), `${what} از مرحلهٔ «${PHASE_LABEL[phase]}» شروع می‌شود؛ این پرونده هنوز در «${PHASE_LABEL[now]}» است.`, 'form');
}

async function event(deps: Deps, actor: Actor | null, caseId: number, kind: string, text: string): Promise<void> {
  await deps.db.q.insertInto('case_events').values({ case_id: caseId, kind, text, actor_user_id: actor?.userId ?? null, at: nowIso(deps) }).execute();
}
export { event as caseEvent };

/** Creates (or reopens) the tasks of a stage for a case, honouring barter-type extras. */
async function instantiateTasks(deps: Deps, c: CaseRow, stage: StageDef, reopen = true, actor: Actor | null = null): Promise<void> {
  const due = stage.slaDays ? addDays(today(deps), stage.slaDays) : null;
  for (const td of stage.tasks) {
    if (td.onlyFor && (!c.barter_type || !td.onlyFor.includes(c.barter_type))) continue;
    const existing = await deps.db.q.selectFrom('case_tasks').select('id').where('case_id', '=', c.id).where('stage_key', '=', stage.key).where('key', '=', td.key).executeTakeFirst();
    if (existing) {
      if (!reopen) continue;
      await deps.db.q.updateTable('case_tasks').set({ state: 'todo', due_day: due, done_by: null, done_at: null, doer_user_id: null, skip_reason: null, note: null, blocked_reason: null, blocked_until: null })
        .where('id', '=', existing.id).execute();
    } else {
      await deps.db.q.insertInto('case_tasks').values({
        case_id: c.id, stage_key: stage.key, key: td.key, title: td.title, role: td.role, mandatory: td.mandatory ? 1 : 0, needs_review: td.review ? 1 : 0, due_day: due, created_at: nowIso(deps),
      }).execute();
    }
  }
  await syncAutoTasks(deps, actor, { ...c, stage_key: stage.key });
}

async function nextNumber(deps: Deps, kind: CaseKind): Promise<string> {
  const prefix = kind === 'purchase' ? 'P' : 'T';
  const r = await deps.db.q.selectFrom('cases').select((eb) => eb.fn.countAll<number>().as('n')).where('number', 'like', `${prefix}-%`).executeTakeFirstOrThrow();
  return `${prefix}-${String(Number(r.n) + 1).padStart(4, '0')}`;
}

export type NeedMode = 'barter' | 'cash' | 'both';
export type NeedAgainst = 'own_property' | 'other_asset';
export interface NeedInput { title: string; categoryId?: number | null; mode: NeedMode; against?: NeedAgainst | null; quantity?: string | null; estValueRials?: number | null; note?: string | null }

/** Checks a need card's fields; returns the row values. */
export async function needValues(deps: Deps, n: NeedInput) {
  ensure(String(n.title ?? '').trim().length >= 2, 'بنویسید سازنده چه چیزی لازم دارد.', 'title');
  ensure(['barter', 'cash', 'both'].includes(n.mode), 'بگویید تهاتری، نقدی یا هر دو.', 'mode');
  const against = n.mode === 'cash' ? null : (n.against ?? 'own_property');
  ensure(against === null || ['own_property', 'other_asset'].includes(against), 'بگویید در برابر چه چیزی.', 'against');
  if (n.estValueRials != null) ensure(Number.isInteger(n.estValueRials) && n.estValueRials >= 0 && n.estValueRials <= 1e15, 'مبلغ درست نیست.', 'estValueRials');
  if (n.categoryId) ensure(await deps.db.q.selectFrom('categories').select('id').where('id', '=', n.categoryId).executeTakeFirst(), 'دسته پیدا نشد.', 'categoryId');
  return {
    title: n.title.trim().slice(0, 200), category_id: n.categoryId || null, mode: n.mode, against, quantity: n.quantity?.trim().slice(0, 100) || null,
    est_value_rials: n.estValueRials ?? null, note: n.note?.trim() || null,
  };
}

/** Active staff who can be a case expert: anyone acting as «کارشناس پرونده» (the ready role or a role based on it) or an admin. */
export async function expertCandidates(deps: Deps): Promise<{ id: number; name: string }[]> {
  const users = await deps.db.q.selectFrom('users').select(['id', 'display_name as name']).where('kind', '=', 'staff').where('active', '=', 1).orderBy('display_name').execute();
  const out: { id: number; name: string }[] = [];
  for (const u of users) {
    const keys = (await deps.db.q.selectFrom('user_roles').select('role').where('user_id', '=', u.id).execute()).map((r) => r.role as Role);
    const acting = (await resolveRoles(deps, keys)).roles;
    if (acting.includes('broker') || acting.includes('admin')) out.push(u);
  }
  return out;
}

/** Throws unless every id is a possible case expert (chosen by name, never assumed). */
export async function assertExperts(deps: Deps, userIds: number[]): Promise<void> {
  ensure(Array.isArray(userIds) && userIds.every((u) => Number.isInteger(u) && u > 0), 'کارشناس را از فهرست انتخاب کنید.', 'experts');
  const ok = new Set((await expertCandidates(deps)).map((u) => u.id));
  for (const u of userIds) ensure(ok.has(u), 'این شخص کارشناس پرونده نیست؛ از فهرست انتخاب کنید.', 'experts');
}

export interface OpenCaseInput {
  kind: CaseKind; title?: string; parties?: { partyId: number; side: Side }[]; requestId?: number; parentCaseId?: number; barterType?: BarterType;
  /** The project the request is about; its builder joins the case when no builder is given. */
  projectId?: number;
  /** The case experts, chosen by name (a child case takes its mother's). */
  experts?: number[];
  needs?: NeedInput[];
}

/** Opens a case («درخواست») on the board at its first stage. Runs inside the caller's transaction when there is one. */
export async function openCase(deps: Deps, actor: Actor, input: OpenCaseInput): Promise<number> {
  requirePerm(actor, 'cases.write');
  const parties = [...(input.parties ?? [])];
  for (const p of parties) await assertParty(deps, p.partyId, 'parties');
  let projectName: string | null = null;
  if (input.projectId) {
    const pr = await deps.db.q.selectFrom('projects').select(['id', 'name', 'builder_party_id']).where('id', '=', input.projectId).executeTakeFirst();
    ensure(pr, 'پروژه پیدا نشد.', 'projectId');
    projectName = pr!.name;
    if (pr!.builder_party_id && !parties.some((p) => p.side === 'builder')) parties.push({ partyId: pr!.builder_party_id, side: 'builder' });
  }
  if (input.barterType) ensure(BARTER_TYPES.some((b) => b.key === input.barterType), 'نوع تهاتر درست نیست.', 'barterType');
  if (input.experts?.length) await assertExperts(deps, input.experts);
  const needs = await Promise.all((input.needs ?? []).map((n) => needValues(deps, n)));
  const title = input.title?.trim() || (projectName ? `درخواست ${projectName}` : needs[0] ? `${input.kind === 'purchase' ? 'خرید' : 'درخواست'} ${needs[0].title}` : '');
  ensure(title.length >= 3, input.kind === 'purchase' ? 'بنویسید چه چیزی خریده شود.' : 'پروژه را انتخاب کنید.', input.kind === 'purchase' ? 'title' : 'projectId');
  return deps.db.tx(async () => {
    const templateKey = input.kind === 'purchase' ? 'purchase' : 'barter';
    const templateId = await latestTemplateId(deps, templateKey);
    const first = (await templateDef(deps, templateId)).stages[0]!;
    const id = idOf(await deps.db.q.insertInto('cases').values({
      number: await nextNumber(deps, input.kind), kind: input.kind, barter_type: input.barterType ?? null, title, template_id: templateId,
      stage_key: first.key, stage_entered_at: nowIso(deps), owner_user_id: actor.userId, parent_case_id: input.parentCaseId ?? null, request_id: input.requestId ?? null,
      project_id: input.projectId ?? null, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    for (const p of parties) await deps.db.q.insertInto('case_parties').ignore().values({ case_id: id, party_id: p.partyId, side: p.side }).execute();
    const experts = input.parentCaseId
      ? (await deps.db.q.selectFrom('case_experts').select('user_id').where('case_id', '=', input.parentCaseId).execute()).map((e) => e.user_id)
      : [...new Set(input.experts ?? [])];
    for (const u of experts) await deps.db.q.insertInto('case_experts').values({ case_id: id, user_id: u, added_by: actor.userId, added_at: nowIso(deps) }).execute();
    for (const n of needs) await deps.db.q.insertInto('case_needs').values({ ...n, case_id: id, created_by: actor.userId, created_at: nowIso(deps), updated_at: nowIso(deps) }).execute();
    const c = await getCaseRow(deps, id);
    await instantiateTasks(deps, c, first, true, actor);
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
export async function setTaskState(deps: Deps, actor: Actor, taskId: number, to: TaskState, opts: { reason?: string; until?: string; note?: string } = {}): Promise<TaskState> {
  if (actor.kind === 'staff') requirePerm(actor, 'tasks.write');
  return deps.db.tx(async () => {
    const task = (await deps.db.q.selectFrom('case_tasks as t').innerJoin('cases as c', 'c.id', 't.case_id')
      .selectAll('t').select(['c.stage_key as case_stage', 'c.status as case_status']).where('t.id', '=', taskId).forUpdate().executeTakeFirst()) as (TaskRow & { case_stage: string; case_status: string }) | undefined;
    if (!task) throw new NotFound('کار پیدا نشد.');
    if (actor.kind === 'party') await assertCaseVisible(deps, actor, await getCaseRow(deps, task.case_id));
    if (!actorHasTaskRole(actor, task)) throw new Forbidden('این کار به نقش شما سپرده نشده است.');
    ensure(task.case_status === 'active' && task.stage_key === task.case_stage, 'این کار مال مرحله فعلی پرونده نیست.', 'state');
    ensure(TRANSITIONS[task.state].includes(to), 'این تغییر وضعیت ممکن نیست.', 'state');
    const def = (await stageOf(deps, await getCaseRow(deps, task.case_id))).stage.tasks.find((t) => t.key === task.key);
    if (def?.auto && (to === 'done' || to === 'review')) throw new DomainError(`این کار با «${def.auto}» خودکار انجام می‌شود.`, 'state');
    const note = opts.note?.trim() || null;
    if (def?.note && (to === 'review' || (to === 'done' && !task.needs_review))) ensure(note, 'بنویسید چه کردید (یک خط کافی است).', 'note');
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
      await upd.set({ state: 'done', done_by: actor.userId, done_at: now, doer_user_id: task.doer_user_id ?? actor.userId, ...(note ? { note } : {}) }).execute();
    } else if (to === 'review') {
      ensure(task.needs_review, 'بازبینی لازم ندارد؛ «انجام شد» را بزنید.', 'state');
      await upd.set({ state: 'review', doer_user_id: actor.userId, ...(note ? { note } : {}) }).execute();
    } else {
      if (task.state === 'done') {
        ensure(task.done_by === actor.userId && Date.parse(task.done_at!) > deps.clock().getTime() - 10 * 60_000, 'فقط تا ۱۰ دقیقه و فقط توسط همان شخص برمی‌گردد.', 'state');
      }
      await upd.set({ state: to, blocked_reason: null, blocked_until: null, done_by: null, done_at: null, doer_user_id: to === 'doing' ? actor.userId : null }).execute();
    }
    await event(deps, actor, task.case_id, 'task', `«${task.title}»: ${TASK_STATE_LABEL[to]}${note && to !== 'todo' ? ` — ${note}` : ''}`);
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
    await syncAutoTasks(deps, actor, c);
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
    await instantiateTasks(deps, c, next, true, actor);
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
    await instantiateTasks(deps, { ...c, stage_key: target.key }, target, true, actor);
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
  for (const h of enterHooks.get(ENDED) ?? []) await h(deps, actor, c);
}

/** The board: active cases in four columns, one per phase; each card names its step inside the phase. */
export async function board(deps: Deps, actor: Actor, kind: 'barter' | 'purchase') {
  requirePerm(actor, 'cases.read');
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
    phases: PHASES.map((p) => ({ key: p, name: PHASE_LABEL[p] })),
    cards: await mapAsync(cases, async (c) => {
      const { stage } = await stageOf(deps, c as CaseRow);
      return {
        id: c.id, number: c.number, title: c.title, stageKey: c.stage_key, stageName: stage.name, phase: phaseOf(stage), kind: c.kind as CaseKind, barterType: c.barter_type as BarterType | null,
        progress: { done: Number(c.mandatory_done), total: Number(c.mandatory_total) }, onHold: !!c.on_hold, disputed: !!c.disputed, blocked: Number(c.blocked) > 0, overdue: Number(c.overdue) > 0,
        experts: (await caseExperts(deps, c.id)).map((e) => e.name), parties: await casePartyNames(deps, c.id),
      };
    }),
  };
}

/** The case experts by name. */
export async function caseExperts(deps: Deps, caseId: number) {
  return (await deps.db.q.selectFrom('case_experts as e').innerJoin('users as u', 'u.id', 'e.user_id')
    .select(['u.id as userId', 'u.display_name as name']).where('e.case_id', '=', caseId).orderBy('e.added_at').orderBy('u.id').execute());
}

/** The need cards of a case (open first). */
export async function caseNeeds(deps: Deps, caseId: number) {
  const own = await deps.db.q.selectFrom('cases').select(['kind', 'stage_key', 'status']).where('id', '=', caseId).executeTakeFirst();
  const rows = (await deps.db.q.selectFrom('case_needs as n').leftJoin('categories as k', 'k.id', 'n.category_id')
    .leftJoin('quotes as wq', 'wq.id', 'n.awarded_quote_id').leftJoin('parties as wp', 'wp.id', 'wq.supplier_party_id')
    .leftJoin('cases as dc', 'dc.id', 'n.deal_case_id')
    .select(['n.id', 'n.title', 'n.category_id as categoryId', 'k.name as categoryName', 'n.mode', 'n.against', 'n.quantity', 'n.est_value_rials as estValueRials', 'n.note', 'n.status', 'n.status_reason as statusReason',
      'n.awarded_quote_id as awardedQuoteId', 'wp.name as winnerName', 'wq.supplier_party_id as winnerPartyId', 'n.deal_case_id as dealCaseId',
      'dc.number as dealNumber', 'dc.stage_key as dealStage', 'dc.status as dealStatus', 'dc.contract_group as dealGroup',
      sql<number | null>`(SELECT MAX(r.id) FROM rfqs r WHERE r.need_id = n.id AND r.status <> 'cancelled')`.as('rfqId'),
      sql<number>`(SELECT COUNT(*) FROM quotes x JOIN rfqs r ON r.id = x.rfq_id WHERE r.need_id = n.id AND r.status <> 'cancelled')`.as('quoteCount')])
    .where('n.case_id', '=', caseId).orderBy(sql`n.status = 'open'`, 'desc').orderBy('n.id').execute()) as {
      id: number; title: string; categoryId: number | null; categoryName: string | null; mode: NeedMode; against: NeedAgainst | null; quantity: string | null;
      estValueRials: number | null; note: string | null; status: 'open' | 'resolved' | 'dropped'; statusReason: string | null;
      awardedQuoteId: number | null; winnerName: string | null; winnerPartyId: number | null; dealCaseId: number | null; dealNumber: string | null;
      dealStage: string | null; dealStatus: string | null; dealGroup: number | null; rfqId: number | null; quoteCount: number | string;
    }[];
  // a purchase carries its cards' contract itself
  const ownStage = own?.kind === 'purchase' ? own.stage_key : null;
  return rows.map(({ quoteCount, dealStage, dealStatus, ...n }) => ({
    ...n, quoteCount: Number(quoteCount),
    flow: needFlow({ ...n, quoteCount: Number(quoteCount), contractStage: dealStage ?? ownStage, contractStatus: dealStage ? dealStatus : own?.status ?? null }),
  }));
}

/** The other contracts linked with a contract (same group), with whether each one's contract is signed. */
export async function linkedContracts(deps: Deps, c: CaseRow) {
  if (!c.contract_group) return [];
  const rows = await deps.db.q.selectFrom('cases as k').select(['k.id', 'k.number', 'k.title', 'k.status', 'k.stage_key as stageKey',
    sql<number>`EXISTS (SELECT 1 FROM deals d JOIN contracts t ON t.deal_id = d.id WHERE d.case_id = k.id AND t.status IN ('signed', 'registered'))`.as('signed')])
    .where('k.contract_group', '=', c.contract_group).where('k.id', '<>', c.id).orderBy('k.id').execute();
  return rows.map((r) => ({ id: r.id, number: r.number, title: r.title, status: r.status, stageKey: r.stageKey, signed: !!Number(r.signed) }));
}

/** The one timeline of a case: a request's four steps, a purchase's three, or a contract's own stages after the request's intake. */
async function caseTimeline(deps: Deps, c: CaseRow, all: StageDef[], needs: Awaited<ReturnType<typeof caseNeeds>>): Promise<TimelineStep[]> {
  const index = all.findIndex((s) => s.key === c.stage_key);
  const past = (key: string) => { const i = all.findIndex((s) => s.key === key); return i >= 0 && index > i; };
  const ended = c.status === 'closed';
  if (c.parent_case_id) {
    return markCurrent(all.filter((s) => s.key !== 'intake').map((s) => ({ key: s.key, name: s.name, done: all.indexOf(s) < index })), ended);
  }
  const live = needs.filter((n) => n.status !== 'dropped');
  const done = live.filter((n) => n.flow.step === 'done' || n.flow.step === 'delivery' || n.status === 'resolved').length;
  const supply = { key: 'supply', name: CASE_TIMELINE_LABEL.supply, done: live.length > 0 && live.every((n) => n.status !== 'open'),
    detail: live.length ? `${done.toLocaleString('fa-IR')} از ${live.length.toLocaleString('fa-IR')} نیاز به قرارداد رسید` : 'هنوز نیازی ثبت نشده' };
  const request = { key: 'request', name: CASE_TIMELINE_LABEL.request, done: past('intake') };
  const close = { key: 'close', name: CASE_TIMELINE_LABEL.close, done: ended };
  if (c.kind === 'purchase') return markCurrent([request, supply, close], ended);
  const m = await deps.db.q.selectFrom('mandates').select('status').where('case_id', '=', c.id).executeTakeFirst();
  const mandate = { key: 'mandate', name: CASE_TIMELINE_LABEL.mandate, done: m?.status === 'signed' && past('qualification'),
    detail: m?.status === 'signed' ? (past('qualification') ? null : 'قرارداد امضا شد؛ ارزیابی سازنده مانده') : m ? 'منتظر امضای سازنده' : 'قرارداد کارگزاری تنظیم نشده' };
  return markCurrent([request, mandate, supply, close], ended);
}

/** Which tabs of the case page are open in the current phase (the same rule the deal, quote and contract functions apply). */
function openTabs(phase: Phase, kind: CaseKind) {
  const at = (p: Phase) => PHASES.indexOf(phase) >= PHASES.indexOf(p);
  return { needs: true, rfq: (kind === 'purchase' || kind === 'barter') && at('assessment'), proforma: at('agreement'), deal: at('agreement'), contract: at('agreement'), obligations: at('monitoring') };
}

/** The parties of a case with their sides. */
export async function casePartyNames(deps: Deps, caseId: number) {
  return (await deps.db.q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id')
    .select(['p.id as partyId', 'p.name', 'cp.side']).where('cp.case_id', '=', caseId).orderBy('cp.side').execute()) as { partyId: number; name: string; side: Side }[];
}

function taskDto(t: TaskRow, stages: StageDef[]) {
  const def = stages.find((s) => s.key === t.stage_key)?.tasks.find((d) => d.key === t.key);
  return {
    id: t.id, stageKey: t.stage_key, key: t.key, title: t.title, role: t.role, mandatory: !!t.mandatory, needsReview: !!t.needs_review, state: t.state, blockedReason: t.blocked_reason,
    blockedUntil: t.blocked_until, skipReason: t.skip_reason, note: t.note, dueDay: t.due_day, doneAt: t.done_at, auto: def?.auto ?? null, noteRequired: !!def?.note,
  };
}

/** One case for staff: stages with tasks, gate status, parties and history. */
export async function getCase(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, caseId);
  await assertCaseVisible(deps, actor, c);
  const { stage, all } = await stageOf(deps, c);
  const tasks = (await deps.db.q.selectFrom('case_tasks').selectAll().where('case_id', '=', c.id).orderBy('id').execute()) as TaskRow[];
  const phase = phaseOf(stage);
  const index = all.findIndex((s) => s.key === c.stage_key);
  const project = c.project_id ? await deps.db.q.selectFrom('projects').select(['id', 'name']).where('id', '=', c.project_id).executeTakeFirst() : undefined;
  const needs = await caseNeeds(deps, c.id);
  const parent = c.parent_case_id ? await deps.db.q.selectFrom('cases').select(['id', 'number', 'title']).where('id', '=', c.parent_case_id).executeTakeFirst() : undefined;
  return {
    id: c.id, number: c.number, kind: c.kind, barterType: c.barter_type, title: c.title, status: c.status, statusReason: c.status_reason,
    stageKey: c.stage_key, stageName: stage.name, phase, onHold: !!c.on_hold, onHoldReason: c.on_hold_reason, disputed: !!c.disputed, parentCaseId: c.parent_case_id,
    project: project ? { id: project.id, name: project.name } : null,
    stages: all.map((s) => ({ key: s.key, name: s.name, phase: phaseOf(s), backAllowed: !!stage.backTo?.includes(s.key) })),
    phases: PHASES.filter((p) => all.some((s) => phaseOf(s) === p)).map((p) => ({
      key: p, name: PHASE_LABEL[p],
      state: c.status === 'closed' || PHASES.indexOf(p) < PHASES.indexOf(phase) ? 'done' : p === phase ? 'current' : 'todo',
      steps: all.filter((s) => phaseOf(s) === p).map((s) => ({ key: s.key, name: s.name, state: all.indexOf(s) < index || c.status === 'closed' ? 'done' : s.key === c.stage_key ? 'current' : 'todo' })),
    })),
    tabs: openTabs(phase, c.kind),
    needs,
    timeline: await caseTimeline(deps, c, all, needs),
    parent: parent ?? null,
    documents: c.parent_case_id ? [] : await caseDocuments(deps, c),
    linked: await linkedContracts(deps, c),
    contractNeeds: c.parent_case_id ? (await deps.db.q.selectFrom('case_needs').select(['id', 'title']).where('deal_case_id', '=', c.id).orderBy('id').execute()) : [],
    experts: await caseExperts(deps, c.id),
    tasks: tasks.filter((t) => t.stage_key === c.stage_key).map((t) => taskDto(t, all)),
    history: tasks.filter((t) => t.stage_key !== c.stage_key).map((t) => taskDto(t, all)),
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
