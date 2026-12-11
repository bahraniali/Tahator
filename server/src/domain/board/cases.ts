/**
 * Agreements (decision 0037): an agreement with one supplier for one or more needs of a builder, stored as a `cases` row with
 * its parties, deal, contract and obligations. It follows one short lifecycle (templates.ts); its stage is its status.
 *
 * Rules: an agreement leaves a stage only when the stage's gate checks pass (the records exist), never by ticking a task;
 * it moves back only to stages the lifecycle allows, with a reason; a stage may be passed by its skip rule;
 * a party actor sees only agreements it takes part in, and only through the portal functions.
 * Never: deletes history (moving back logs the reason); keeps a task list per stage.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { latestTemplateId, templateDef, type StageDef } from './templates.ts';
import { assertParty } from '../parties/parties.ts';
import { idOf } from '../../db/db.ts';

export type CaseKind = 'barter' | 'purchase' | 'intermediary';
export type Side = 'builder' | 'supplier' | 'buyer' | 'investor' | 'platform' | 'landowner';

export interface CaseRow {
  id: number; number: string; kind: CaseKind; title: string; template_id: number; stage_key: string; stage_entered_at: string;
  status: 'active' | 'closed' | 'rejected' | 'cancelled'; status_reason: string | null; on_hold: number; on_hold_reason: string | null; on_hold_until: string | null; disputed: number;
  owner_user_id: number | null; parent_case_id: number | null; project_id: number | null; created_at: string; closed_at: string | null;
}

/** A gate check returns a Persian reason when the agreement may not leave the stage, or null. Other modules register theirs. */
export type GateCheck = (deps: Deps, c: CaseRow) => Promise<string | null>;
const gates = new Map<string, GateCheck[]>();
export function registerGate(stageKey: string, check: GateCheck): void {
  gates.set(stageKey, [...(gates.get(stageKey) ?? []), check]);
}

/** Hooks registered under this key run when an agreement closes after its last stage. */
export const CLOSED = '$closed';
/** The hook key run when an agreement is rejected or cancelled (not closed by finishing its stages). */
export const ENDED = '$ended';

/** Hooks run after an agreement enters a stage (for example: execution builds obligations). */
export type StageHook = (deps: Deps, actor: Actor, c: CaseRow) => Promise<void>;
const enterHooks = new Map<string, StageHook[]>();
const backHooks = new Map<string, StageHook[]>();
/** Runs when an agreement is sent back to a stage (the terms reopen the deal for changes). */
export function onBackTo(stageKey: string, hook: StageHook): void {
  backHooks.set(stageKey, [...(backHooks.get(stageKey) ?? []), hook]);
}
export function onEnterStage(stageKey: string, hook: StageHook): void {
  enterHooks.set(stageKey, [...(enterHooks.get(stageKey) ?? []), hook]);
}

/** Rules that let a whole stage be passed automatically (the approval of a small barter). */
export type SkipRule = (deps: Deps, c: CaseRow) => Promise<boolean>;
const skipRules = new Map<string, SkipRule>();
export function registerSkipRule(name: string, rule: SkipRule): void {
  skipRules.set(name, rule);
}

export async function getCaseRow(deps: Deps, id: number): Promise<CaseRow> {
  const c = await deps.db.q.selectFrom('cases').selectAll().where('id', '=', id).executeTakeFirst();
  if (!c) throw new NotFound('توافق پیدا نشد.');
  return c as CaseRow;
}

/** Throws NotFound unless the actor may see the agreement (staff with cases.read, or a party in it). */
export async function assertCaseVisible(deps: Deps, actor: Actor, c: CaseRow): Promise<void> {
  if (actor.kind === 'party') {
    const inCase = actor.partyId && (await deps.db.q.selectFrom('case_parties').select('case_id').where('case_id', '=', c.id).where('party_id', '=', actor.partyId).executeTakeFirst());
    if (!inCase) throw new NotFound('توافق پیدا نشد.');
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

async function event(deps: Deps, actor: Actor | null, caseId: number, kind: string, text: string): Promise<void> {
  await deps.db.q.insertInto('case_events').values({ case_id: caseId, kind, text, actor_user_id: actor?.userId ?? null, at: nowIso(deps) }).execute();
}
export { event as caseEvent };

async function nextNumber(deps: Deps, kind: CaseKind): Promise<string> {
  const prefix = kind === 'purchase' ? 'P' : 'T';
  const r = await deps.db.q.selectFrom('cases').select((eb) => eb.fn.countAll<number>().as('n')).where('number', 'like', `${prefix}-%`).executeTakeFirstOrThrow();
  return `${prefix}-${String(Number(r.n) + 1).padStart(4, '0')}`;
}

export interface OpenCaseInput {
  kind: CaseKind; title: string; parties: { partyId: number; side: Side }[]; projectId?: number | null; ownerUserId?: number | null; parentCaseId?: number;
}

/** Opens an agreement at its first stage. Callers are the agreement builder (from offers) and the intermediary flow. */
export async function openCase(deps: Deps, actor: Actor, input: OpenCaseInput): Promise<number> {
  requirePerm(actor, 'cases.write');
  for (const p of input.parties) await assertParty(deps, p.partyId, 'parties');
  ensure(input.title.trim().length >= 2, 'عنوان توافق را بنویسید.', 'title');
  return deps.db.tx(async () => {
    const templateId = await latestTemplateId(deps, 'agreement');
    const first = (await templateDef(deps, templateId)).stages[0]!;
    const id = idOf(await deps.db.q.insertInto('cases').values({
      number: await nextNumber(deps, input.kind), kind: input.kind, title: input.title.trim(), template_id: templateId,
      stage_key: first.key, stage_entered_at: nowIso(deps), owner_user_id: input.ownerUserId ?? actor.userId, parent_case_id: input.parentCaseId ?? null,
      project_id: input.projectId ?? null, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    for (const p of input.parties) await deps.db.q.insertInto('case_parties').ignore().values({ case_id: id, party_id: p.partyId, side: p.side }).execute();
    await event(deps, actor, id, 'open', 'توافق باز شد.');
    await audit(deps, actor, 'case.open', 'case', id);
    return id;
  });
}

/** Adds a party to an agreement as a consequence of another permitted action (a replacement, a share transfer). */
export async function joinCase(deps: Deps, actor: Actor, caseId: number, partyId: number, side: Side): Promise<void> {
  const c = await getCaseRow(deps, caseId);
  await assertParty(deps, partyId);
  await deps.db.q.insertInto('case_parties').values({ case_id: c.id, party_id: partyId, side }).onDuplicateKeyUpdate({ side }).execute();
  await event(deps, actor, c.id, 'party', 'یک طرف به توافق اضافه شد.');
}

/** Why the agreement cannot leave its current stage, as a list of plain reasons (empty = may leave). */
export async function gateBlockers(deps: Deps, c: CaseRow): Promise<string[]> {
  const reasons: string[] = [];
  for (const g of gates.get(c.stage_key) ?? []) {
    const r = await g(deps, c);
    if (r) reasons.push(r);
  }
  if (c.on_hold) reasons.push(`متوقف است: ${c.on_hold_reason ?? ''}`.trim());
  return reasons;
}

/** Moves the agreement to the next stage when the gate is open; passes stages whose skip rule holds. */
export async function advanceStage(deps: Deps, actor: Actor, caseId: number): Promise<string> {
  requirePerm(actor, 'cases.write');
  return await moveOn(deps, actor, caseId);
}

/** The move itself, also run by the system after the record that opens a gate (a signature, the last accepted obligation). */
export async function moveOn(deps: Deps, actor: Actor, caseId: number): Promise<string> {
  return deps.db.tx(async () => {
    let c = await getCaseRow(deps, caseId);
    ensure(c.status === 'active', 'این توافق بسته است.', 'form');
    const blockers = await gateBlockers(deps, c);
    if (blockers.length) throw new DomainError(blockers.join(' '), 'gate');
    const { index, all } = await stageOf(deps, c);
    let nextIndex = index + 1;
    if (nextIndex >= all.length) {
      await deps.db.q.updateTable('cases').set({ status: 'closed', closed_at: nowIso(deps) }).where('id', '=', c.id).execute();
      await event(deps, actor, c.id, 'close', 'توافق تمام و بسته شد.');
      await audit(deps, actor, 'case.close', 'case', c.id);
      for (const h of enterHooks.get(CLOSED) ?? []) await h(deps, actor, c);
      return 'closed';
    }
    while (nextIndex < all.length - 1) {
      const s = all[nextIndex]!;
      const rule = s.skipWhen ? skipRules.get(s.skipWhen) : undefined;
      if (!rule || !(await rule(deps, c))) break;
      await event(deps, actor, c.id, 'skip', `«${s.name}» لازم نبود و خودکار رد شد.`);
      nextIndex++;
    }
    const next = all[nextIndex]!;
    await deps.db.q.updateTable('cases').set({ stage_key: next.key, stage_entered_at: nowIso(deps) }).where('id', '=', c.id).execute();
    c = await getCaseRow(deps, caseId);
    await event(deps, actor, c.id, 'stage', `توافق به «${next.name}» رسید.`);
    for (const h of enterHooks.get(next.key) ?? []) await h(deps, actor, c);
    return next.key;
  });
}

/** Moves on only if the gate is open now; used right after the record that may open it. Returns the new stage or null. */
export async function moveOnIfReady(deps: Deps, actor: Actor, caseId: number, fromStage: string): Promise<string | null> {
  const c = await getCaseRow(deps, caseId);
  if (c.status !== 'active' || c.stage_key !== fromStage) return null;
  if ((await gateBlockers(deps, c)).length) return null;
  return await moveOn(deps, actor, caseId);
}

/** Moves the agreement back to an allowed earlier stage with a reason. */
export async function moveBack(deps: Deps, actor: Actor, caseId: number, toStage: string, reason: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  await sendBack(deps, actor, caseId, toStage, reason);
}

/** The move back itself, for rules that send an agreement back as part of another permitted decision (the committee's «revise»). */
export async function sendBack(deps: Deps, actor: Actor, caseId: number, toStage: string, reason: string): Promise<void> {
  ensure(reason?.trim(), 'دلیل برگشت را بنویسید.', 'reason');
  await deps.db.tx(async () => {
    const c = await getCaseRow(deps, caseId);
    const { stage, all } = await stageOf(deps, c);
    ensure(stage.backTo?.includes(toStage), 'از این مرحله فقط به مرحله‌های مجاز می‌شود برگشت.', 'toStage');
    const target = all.find((s) => s.key === toStage)!;
    await deps.db.q.updateTable('cases').set({ stage_key: target.key, stage_entered_at: nowIso(deps) }).where('id', '=', c.id).execute();
    await event(deps, actor, c.id, 'back', `برگشت به «${stageTitle(target)}»: ${reason.trim()}`);
    for (const h of backHooks.get(target.key) ?? []) await h(deps, actor, { ...c, stage_key: target.key });
  });
}

/** Holds an agreement (waiting for someone or for a decision) or resumes it. Deadlines do not count while on hold. */
export async function setHold(deps: Deps, actor: Actor, caseId: number, hold: boolean, reason?: string, until?: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  await holdCase(deps, actor, caseId, hold, reason, until);
}

/** The hold itself, also set by the system (a linked agreement was cancelled). */
export async function holdCase(deps: Deps, actor: Actor | null, caseId: number, hold: boolean, reason?: string, until?: string): Promise<void> {
  if (hold) ensure(reason?.trim(), 'بنویسید منتظر چه کسی یا چه چیزی هستید.', 'reason');
  const c = await getCaseRow(deps, caseId);
  await deps.db.q.updateTable('cases').set({ on_hold: hold ? 1 : 0, on_hold_reason: hold ? reason!.trim() : null, on_hold_until: hold ? until ?? null : null }).where('id', '=', c.id).execute();
  await event(deps, actor, c.id, 'hold', hold ? `متوقف: ${reason!.trim()}` : 'توافق از توقف درآمد.');
}

/** Withdraws (before signing) or ends an agreement with a mandatory reason. */
export async function exitCase(deps: Deps, actor: Actor, caseId: number, status: 'rejected' | 'cancelled', reason: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  await endCase(deps, actor, caseId, status, reason);
}

/** Ends an agreement as part of another permitted decision (a committee rejection, a termination ruled in a dispute). */
export async function endCase(deps: Deps, actor: Actor, caseId: number, status: 'rejected' | 'cancelled', reason: string): Promise<void> {
  ensure(reason?.trim(), 'دلیل را بنویسید.', 'reason');
  await deps.db.tx(async () => {
    const c = await getCaseRow(deps, caseId);
    ensure(c.status === 'active', 'این توافق قبلاً بسته شده است.', 'form');
    await deps.db.q.updateTable('cases').set({ status, status_reason: reason.trim(), closed_at: nowIso(deps) }).where('id', '=', c.id).execute();
    await event(deps, actor, c.id, status, `${status === 'rejected' ? 'رد شد' : 'لغو شد'}: ${reason.trim()}`);
    await audit(deps, actor, `case.${status}`, 'case', c.id);
    for (const h of enterHooks.get(ENDED) ?? []) await h(deps, actor, c);
  });
}

/** The parties of an agreement with their sides. */
export async function casePartyNames(deps: Deps, caseId: number) {
  return (await deps.db.q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id')
    .select(['p.id as partyId', 'p.name', 'cp.side']).where('cp.case_id', '=', caseId).orderBy('cp.side').execute()) as { partyId: number; name: string; side: Side }[];
}

/** The party on one side of an agreement. */
export async function partyOnSide(deps: Deps, caseId: number, side: Side): Promise<number | null> {
  return (await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', caseId).where('side', '=', side).executeTakeFirst())?.party_id ?? null;
}

/** The lifecycle as steps for a page: done, current or still to come. */
export async function lifecycle(deps: Deps, c: CaseRow) {
  const { index, all } = await stageOf(deps, c);
  return all.map((s, i) => ({ key: s.key, name: stageTitle(s), state: c.status === 'closed' || i < index ? 'done' : i === index && c.status === 'active' ? 'current' : 'todo' }))
    .filter((s) => s.key !== 'approval');
}

/** The stage names people see (0041): «معامله» for the terms, «قرارداد و تضامین» for the contract; the approval stage is always passed. */
export function stageTitle(s: StageDef): string {
  return s.key === 'terms' ? 'معامله' : s.key === 'contract' ? 'قرارداد و تضامین' : s.name;
}

