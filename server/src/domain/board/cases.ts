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
import { mapAsync } from "../../lib/async.ts";

export type CaseKind = 'barter' | 'purchase' | 'fractional' | 'intermediary';
export type TaskState = 'todo' | 'doing' | 'review' | 'done' | 'blocked' | 'skipped';
export type Side = 'builder' | 'supplier' | 'buyer' | 'investor' | 'platform' | 'landowner';

export interface CaseRow {
  id: number; org_id: number; number: string; kind: CaseKind; barter_type: BarterType | null; title: string; template_id: number; stage_key: string; stage_entered_at: string;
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

export async function getCaseRow(deps: Deps, orgId: number, id: number): Promise<CaseRow> {
  const c = await deps.db.get<CaseRow>('SELECT * FROM cases WHERE id = ? AND org_id = ?', id, orgId);
  if (!c) throw new NotFound('پرونده پیدا نشد.');
  return c;
}

/** Throws NotFound unless the actor may see the case (staff with cases.read, or a party in the case). */
export async function assertCaseVisible(deps: Deps, actor: Actor, c: CaseRow): Promise<void> {
  if (actor.kind === 'party') {
    if (!actor.partyId || !(await deps.db.get('SELECT 1 FROM case_parties WHERE case_id = ? AND party_id = ?', c.id, actor.partyId))) throw new NotFound('پرونده پیدا نشد.');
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
  await deps.db.run('INSERT INTO case_events (case_id, kind, text, actor_user_id, at) VALUES (?, ?, ?, ?, ?)', caseId, kind, text, actor?.userId ?? null, nowIso(deps));
}
export { event as caseEvent };

/** Creates (or reopens) the tasks of a stage for a case, honouring barter-type extras. */
async function instantiateTasks(deps: Deps, c: CaseRow, stage: StageDef, reopen = true): Promise<void> {
  const due = stage.slaDays ? addDays(today(deps), stage.slaDays) : null;
  for (const td of stage.tasks) {
    if (td.onlyFor && (!c.barter_type || !td.onlyFor.includes(c.barter_type))) continue;
    const existing = await deps.db.get<{ id: number }>('SELECT id FROM case_tasks WHERE case_id = ? AND stage_key = ? AND key = ?', c.id, stage.key, td.key);
    if (existing) {
      if (!reopen) continue;
      await deps.db.run("UPDATE case_tasks SET state = 'todo', due_day = ?, done_by = NULL, done_at = NULL, doer_user_id = NULL, skip_reason = NULL, blocked_reason = NULL, blocked_until = NULL WHERE id = ?", due, existing.id);
    } else {
      await deps.db.run(
                'INSERT INTO case_tasks (case_id, stage_key, key, title, role, mandatory, needs_review, due_day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                c.id, stage.key, td.key, td.title, td.role, td.mandatory ? 1 : 0, td.review ? 1 : 0, due, nowIso(deps),
              );
    }
  }
}

async function nextNumber(deps: Deps, orgId: number, kind: CaseKind): Promise<string> {
  const prefix = kind === 'purchase' ? 'P' : 'T';
  const n = (await deps.db.get<{ n: number }>('SELECT COUNT(*) n FROM cases WHERE org_id = ? AND number LIKE ?', orgId, `${prefix}-%`))!.n + 1;
  return `${prefix}-${String(n).padStart(4, '0')}`;
}

export interface OpenCaseInput { kind: CaseKind; title: string; parties: { partyId: number; side: Side }[]; requestId?: number; parentCaseId?: number; barterType?: BarterType }

/** Opens a case on the board at its first stage. Runs inside the caller's transaction when there is one. */
export async function openCase(deps: Deps, actor: Actor, input: OpenCaseInput): Promise<number> {
  requirePerm(actor, 'cases.write');
  ensure(input.title.trim().length >= 3, 'عنوان پرونده را بنویسید.', 'title');
  ensure(input.parties.length >= 1, 'دست‌کم یک طرف به پرونده اضافه کنید.', 'parties');
  for (const p of input.parties) await assertParty(deps, actor.orgId, p.partyId, 'parties');
  if (input.barterType) ensure(BARTER_TYPES.some((b) => b.key === input.barterType), 'نوع تهاتر درست نیست.', 'barterType');
  return await deps.db.tx(async () => {
      const templateKey = input.kind === 'purchase' ? 'purchase' : 'barter';
      const templateId = await latestTemplateId(deps, actor.orgId, templateKey);
      const first = (await templateDef(deps, templateId)).stages[0]!;
      const id = (await deps.db.run(
            'INSERT INTO cases (org_id, number, kind, barter_type, title, template_id, stage_key, stage_entered_at, owner_user_id, parent_case_id, request_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            actor.orgId, await nextNumber(deps, actor.orgId, input.kind), input.kind, input.barterType ?? null, input.title.trim(), templateId, first.key, nowIso(deps), actor.userId, input.parentCaseId ?? null, input.requestId ?? null, nowIso(deps),
          )).id;
      for (const p of input.parties) await deps.db.run('INSERT OR IGNORE INTO case_parties (case_id, party_id, side) VALUES (?, ?, ?)', id, p.partyId, p.side);
      const c = await getCaseRow(deps, actor.orgId, id);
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
  const c = await getCaseRow(deps, actor.orgId, caseId);
  await assertParty(deps, actor.orgId, partyId);
  await deps.db.run('INSERT OR REPLACE INTO case_parties (case_id, party_id, side) VALUES (?, ?, ?)', c.id, partyId, side);
  await event(deps, actor, c.id, 'party', 'یک طرف به پرونده اضافه شد.');
}

/** Sets the barter type; the extras of that type are added to stages entered from now on. */
export async function setBarterType(deps: Deps, actor: Actor, caseId: number, type: BarterType): Promise<void> {
  requirePerm(actor, 'cases.write');
  ensure(BARTER_TYPES.some((b) => b.key === type), 'نوع تهاتر درست نیست.', 'barterType');
  await deps.db.tx(async () => {
        const c = await getCaseRow(deps, actor.orgId, caseId);
        await deps.db.run('UPDATE cases SET barter_type = ? WHERE id = ?', type, c.id);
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
  return await deps.db.tx(async () => {
      const task = await deps.db.get<TaskRow & { org_id: number; case_stage: string; case_status: string }>(
            'SELECT t.*, c.org_id, c.stage_key case_stage, c.status case_status FROM case_tasks t JOIN cases c ON c.id = t.case_id WHERE t.id = ? AND c.org_id = ?', taskId, actor.orgId,
          );
      if (!task) throw new NotFound('کار پیدا نشد.');
      if (actor.kind === 'party') await assertCaseVisible(deps, actor, await getCaseRow(deps, actor.orgId, task.case_id));
      if (!actorHasTaskRole(actor, task)) throw new Forbidden('این کار به نقش شما سپرده نشده است.');
      ensure(task.case_status === 'active' && task.stage_key === task.case_stage, 'این کار مال مرحله فعلی پرونده نیست.', 'state');
      ensure(TRANSITIONS[task.state].includes(to), 'این تغییر وضعیت ممکن نیست.', 'state');
      const now = nowIso(deps);
      if (to === 'blocked') {
        ensure(opts.reason?.trim(), 'بنویسید منتظر چه کسی یا چه چیزی هستید.', 'reason');
        await deps.db.run("UPDATE case_tasks SET state = 'blocked', blocked_reason = ?, blocked_until = ? WHERE id = ?", opts.reason!.trim(), opts.until ?? null, task.id);
      } else if (to === 'skipped') {
        ensure(!task.mandatory, 'این کار اجباری است و رد شدنی نیست.', 'state');
        ensure(opts.reason?.trim(), 'دلیل نامرتبط بودن را بنویسید.', 'reason');
        await deps.db.run("UPDATE case_tasks SET state = 'skipped', skip_reason = ? WHERE id = ?", opts.reason!.trim(), task.id);
      } else if (to === 'done') {
        if (task.needs_review) {
          ensure(task.state === 'review', 'این کار باید اول برای بازبینی فرستاده شود.', 'state');
          ensure(task.doer_user_id !== actor.userId, 'بازبینی را باید کس دیگری انجام دهد.', 'state');
        }
        await deps.db.run("UPDATE case_tasks SET state = 'done', done_by = ?, done_at = ?, doer_user_id = COALESCE(doer_user_id, ?) WHERE id = ?", actor.userId, now, actor.userId, task.id);
      } else if (to === 'review') {
        ensure(task.needs_review, 'این کار بازبینی لازم ندارد؛ مستقیم انجام‌شده بزنید.', 'state');
        await deps.db.run("UPDATE case_tasks SET state = 'review', doer_user_id = ? WHERE id = ?", actor.userId, task.id);
      } else {
        if (task.state === 'done') {
          ensure(task.done_by === actor.userId && Date.parse(task.done_at!) > deps.clock().getTime() - 10 * 60_000, 'فقط تا ۱۰ دقیقه و فقط توسط همان شخص برمی‌گردد.', 'state');
        }
        await deps.db.run('UPDATE case_tasks SET state = ?, blocked_reason = NULL, blocked_until = NULL, done_by = NULL, done_at = NULL, doer_user_id = ? WHERE id = ?', to, to === 'doing' ? actor.userId : null, task.id);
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
  const r = await deps.db.run(
      "UPDATE case_tasks SET state = 'done', done_by = ?, done_at = ?, doer_user_id = COALESCE(doer_user_id, ?) WHERE case_id = ? AND stage_key = ? AND key = ? AND state NOT IN ('done', 'skipped')",
      actor?.userId ?? null, nowIso(deps), actor?.userId ?? null, caseId, stageKey, taskKey,
    );
  if (r.changes) await event(deps, actor, caseId, 'task', `کار «${taskKey}» با ثبت رکورد مربوط خودکار انجام شد.`);
}

/** Why the case cannot leave its current stage, as a list of plain reasons (empty = may leave). */
export async function gateBlockers(deps: Deps, c: CaseRow): Promise<string[]> {
  const open = await deps.db.all<{ title: string }>(
      "SELECT title FROM case_tasks WHERE case_id = ? AND stage_key = ? AND mandatory = 1 AND state <> 'done'", c.id, c.stage_key,
    );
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
  return await deps.db.tx(async () => {
      let c = await getCaseRow(deps, actor.orgId, caseId);
      ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
      const blockers = await gateBlockers(deps, c);
      if (blockers.length) throw new DomainError(blockers.join(' '), 'gate');
      const { index, all } = await stageOf(deps, c);
      let nextIndex = index + 1;
      if (nextIndex >= all.length) {
        await deps.db.run("UPDATE cases SET status = 'closed', closed_at = ? WHERE id = ?", nowIso(deps), c.id);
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
      await deps.db.run('UPDATE cases SET stage_key = ?, stage_entered_at = ? WHERE id = ?', next.key, nowIso(deps), c.id);
      c = (await getCaseRow(deps, actor.orgId, caseId));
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
        const c = await getCaseRow(deps, actor.orgId, caseId);
        const { stage, all } = await stageOf(deps, c);
        ensure(stage.backTo?.includes(toStage), 'از این مرحله فقط به مرحله‌های مجاز می‌شود برگشت.', 'toStage');
        const target = all.find((s) => s.key === toStage)!;
        await deps.db.run('UPDATE cases SET stage_key = ?, stage_entered_at = ? WHERE id = ?', target.key, nowIso(deps), c.id);
        await instantiateTasks(deps, { ...c, stage_key: target.key }, target);
        await event(deps, actor, c.id, 'back', `برگشت به «${target.name}»: ${reason.trim()}`);
      });
}

/** Puts a case on hold (waiting for someone) or resumes it. Deadlines do not count while on hold. */
export async function setHold(deps: Deps, actor: Actor, caseId: number, hold: boolean, reason?: string, until?: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  if (hold) ensure(reason?.trim(), 'بنویسید منتظر چه کسی هستید.', 'reason');
  const c = await getCaseRow(deps, actor.orgId, caseId);
  await deps.db.run('UPDATE cases SET on_hold = ?, on_hold_reason = ?, on_hold_until = ? WHERE id = ?', hold ? 1 : 0, hold ? reason!.trim() : null, hold ? until ?? null : null, c.id);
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
  const c = await getCaseRow(deps, actor.orgId, caseId);
  ensure(c.status === 'active', 'این پرونده قبلاً بسته شده است.', 'form');
  await deps.db.run('UPDATE cases SET status = ?, status_reason = ?, closed_at = ? WHERE id = ?', status, reason.trim(), nowIso(deps), c.id);
  await event(deps, actor, c.id, status, `${status === 'rejected' ? 'رد شد' : 'فسخ شد'}: ${reason.trim()}`);
  await audit(deps, actor, `case.${status}`, 'case', c.id);
}

/** The board: active cases grouped by stage of the newest template of a kind. */
export async function board(deps: Deps, actor: Actor, kind: 'barter' | 'purchase') {
  requirePerm(actor, 'cases.read');
  const tplId = await latestTemplateId(deps, actor.orgId, kind);
  const stages = (await templateDef(deps, tplId)).stages;
  const kinds = kind === 'purchase' ? ['purchase'] : ['barter', 'fractional', 'intermediary'];
  const cases = await deps.db.all<CaseRow & { mandatory_total: number; mandatory_done: number; blocked: number; overdue: number; owner_name: string | null }>(
      `SELECT c.*, u.display_name owner_name,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.stage_key = c.stage_key AND t.mandatory = 1) mandatory_total,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.stage_key = c.stage_key AND t.mandatory = 1 AND t.state = 'done') mandatory_done,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.stage_key = c.stage_key AND t.state = 'blocked') blocked,
      (SELECT COUNT(*) FROM case_tasks t WHERE t.case_id = c.id AND t.stage_key = c.stage_key AND t.state NOT IN ('done','skipped') AND t.due_day < ?) overdue
     FROM cases c LEFT JOIN users u ON u.id = c.owner_user_id
     WHERE c.org_id = ? AND c.status = 'active' AND c.kind IN (${kinds.map(() => '?').join(',')}) ORDER BY c.id`,
      today(deps), actor.orgId, ...kinds,
    );
  return {
    stages: stages.map((s) => ({ key: s.key, name: s.name })),
    cards: (await mapAsync(cases, async (c) => ({
          id: c.id, number: c.number, title: c.title, stageKey: c.stage_key, kind: c.kind, barterType: c.barter_type,
          progress: { done: c.mandatory_done, total: c.mandatory_total }, onHold: !!c.on_hold, disputed: !!c.disputed, blocked: c.blocked > 0, overdue: c.overdue > 0,
          ownerName: c.owner_name, parties: await casePartyNames(deps, c.id),
        }))),
  };
}

export async function casePartyNames(deps: Deps, caseId: number) {
  return await deps.db.all<{ partyId: number; name: string; side: Side }>('SELECT p.id partyId, p.name, cp.side FROM case_parties cp JOIN parties p ON p.id = cp.party_id WHERE cp.case_id = ? ORDER BY cp.side', caseId);
}

function taskDto(t: TaskRow) {
  return { id: t.id, stageKey: t.stage_key, key: t.key, title: t.title, role: t.role, mandatory: !!t.mandatory, needsReview: !!t.needs_review, state: t.state, blockedReason: t.blocked_reason, blockedUntil: t.blocked_until, skipReason: t.skip_reason, dueDay: t.due_day, doneAt: t.done_at };
}

/** One case for staff: stages with tasks, gate status, parties and history. */
export async function getCase(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, actor.orgId, caseId);
  await assertCaseVisible(deps, actor, c);
  const { stage, all } = await stageOf(deps, c);
  const tasks = await deps.db.all<TaskRow>('SELECT * FROM case_tasks WHERE case_id = ? ORDER BY id', c.id);
  return {
    id: c.id, number: c.number, kind: c.kind, barterType: c.barter_type, title: c.title, status: c.status, statusReason: c.status_reason,
    stageKey: c.stage_key, stageName: stage.name, onHold: !!c.on_hold, onHoldReason: c.on_hold_reason, disputed: !!c.disputed, parentCaseId: c.parent_case_id,
    stages: all.map((s) => ({ key: s.key, name: s.name, backAllowed: !!stage.backTo?.includes(s.key) })),
    tasks: tasks.filter((t) => t.stage_key === c.stage_key).map(taskDto),
    history: tasks.filter((t) => t.stage_key !== c.stage_key).map(taskDto),
    gate: c.status === 'active' ? (await gateBlockers(deps, c)) : [],
    parties: await casePartyNames(deps, c.id),
    children: await deps.db.all<{ id: number; number: string; title: string; stageKey: string }>('SELECT id, number, title, stage_key stageKey FROM cases WHERE parent_case_id = ?', c.id),
    events: await deps.db.all<{ kind: string; text: string; at: string }>('SELECT kind, text, at FROM case_events WHERE case_id = ? ORDER BY id DESC LIMIT 50', c.id),
    canWrite: can(actor, 'cases.write'),
  };
}

/** Index of a stage in the case's template (used by fractional mother/child rules). */
export async function stageIndex(deps: Deps, c: CaseRow, key = c.stage_key): Promise<number> {
  return (await stageOf(deps, c, key)).index;
}
