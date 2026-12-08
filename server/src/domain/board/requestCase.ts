/**
 * The request phase of a case (decision 0030): need cards, one per item the builder needs, and the case experts chosen by name.
 *
 * Rules: a request leaves «ثبت درخواست» only with a chosen expert, at least one open need card and, for a barter request,
 * its project and builder; a need card is never deleted, it is dropped with a reason (and can be opened again);
 * the need and expert tasks tick themselves when these records exist.
 * Never: picks an expert on its own (the person who opens a case is not assumed to be its expert); shows need cards to a party.
 */
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';
import {
  assertExperts, autoDone, caseEvent, expertCandidates, getCaseRow, needValues, registerGate, registerTaskCheck, type CaseRow, type NeedInput,
} from './cases.ts';

async function openNeeds(deps: Deps, caseId: number): Promise<number> {
  const r = await deps.db.q.selectFrom('case_needs').select((eb) => eb.fn.countAll<number>().as('n')).where('case_id', '=', caseId).where('status', '=', 'open').executeTakeFirstOrThrow();
  return Number(r.n);
}
async function expertCount(deps: Deps, caseId: number): Promise<number> {
  const r = await deps.db.q.selectFrom('case_experts').select((eb) => eb.fn.countAll<number>().as('n')).where('case_id', '=', caseId).executeTakeFirstOrThrow();
  return Number(r.n);
}

async function activeCase(deps: Deps, caseId: number): Promise<CaseRow> {
  const c = await getCaseRow(deps, caseId);
  ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
  return c;
}

/** Adds a need card to a case. */
export async function addNeed(deps: Deps, actor: Actor, caseId: number, input: NeedInput): Promise<number> {
  requirePerm(actor, 'cases.write');
  const v = await needValues(deps, input);
  return deps.db.tx(async () => {
    const c = await activeCase(deps, caseId);
    const id = idOf(await deps.db.q.insertInto('case_needs').values({ ...v, case_id: c.id, created_by: actor.userId, created_at: nowIso(deps), updated_at: nowIso(deps) }).executeTakeFirstOrThrow());
    await autoDone(deps, actor, c.id, 'intake', 'needs');
    await caseEvent(deps, actor, c.id, 'need', `کارت نیاز «${v.title}» اضافه شد.`);
    await audit(deps, actor, 'need.add', 'case', c.id, { needId: id });
    return id;
  });
}

async function needRow(deps: Deps, needId: number) {
  const n = await deps.db.q.selectFrom('case_needs').select(['id', 'case_id', 'title', 'status']).where('id', '=', needId).executeTakeFirst();
  if (!n) throw new NotFound('کارت نیاز پیدا نشد.');
  return n;
}

/** Changes a need card's fields. */
export async function updateNeed(deps: Deps, actor: Actor, needId: number, input: NeedInput): Promise<void> {
  requirePerm(actor, 'cases.write');
  const v = await needValues(deps, input);
  await deps.db.tx(async () => {
    const n = await needRow(deps, needId);
    await activeCase(deps, n.case_id);
    await deps.db.q.updateTable('case_needs').set({ ...v, updated_at: nowIso(deps) }).where('id', '=', n.id).execute();
    await caseEvent(deps, actor, n.case_id, 'need', `کارت نیاز «${v.title}» ویرایش شد.`);
  });
}

/** Drops a need card with a reason (the builder no longer needs it), or opens a dropped card again. */
export async function setNeedDropped(deps: Deps, actor: Actor, needId: number, dropped: boolean, reason?: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  if (dropped) ensure(reason?.trim(), 'بنویسید چرا این نیاز کنار رفت.', 'reason');
  await deps.db.tx(async () => {
    const n = await needRow(deps, needId);
    await activeCase(deps, n.case_id);
    ensure(n.status !== 'resolved', 'این نیاز به قرارداد رسیده است.', 'form');
    await deps.db.q.updateTable('case_needs').set({ status: dropped ? 'dropped' : 'open', status_reason: dropped ? reason!.trim().slice(0, 300) : null, updated_at: nowIso(deps) }).where('id', '=', n.id).execute();
    await caseEvent(deps, actor, n.case_id, 'need', dropped ? `کارت نیاز «${n.title}» کنار رفت: ${reason!.trim()}` : `کارت نیاز «${n.title}» دوباره باز شد.`);
    if (dropped) await closeRequestIfDone(deps, actor, n.case_id);
  });
}

/**
 * Closes a request that split into deal cases (0034) once every deal case is finished and no card is open.
 * A request with no deal cases, or a fractional mother, closes through its own stages instead.
 */
export async function closeRequestIfDone(deps: Deps, actor: Actor, requestId: number): Promise<boolean> {
  const q = deps.db.q;
  const r = await q.selectFrom('cases').select(['id', 'status', 'parent_case_id', 'barter_type']).where('id', '=', requestId).executeTakeFirst();
  if (!r || r.status !== 'active' || r.parent_case_id || r.barter_type === 'fractional') return false;
  const kids = await q.selectFrom('cases').select('status').where('parent_case_id', '=', r.id).execute();
  if (!kids.length || kids.some((k) => k.status === 'active')) return false;
  if (await openNeeds(deps, r.id)) return false;
  await q.updateTable('cases').set({ status: 'closed', status_reason: 'همهٔ نیازها به قرارداد رسید یا کنار رفت.', closed_at: nowIso(deps) }).where('id', '=', r.id).execute();
  await caseEvent(deps, actor, r.id, 'close', 'درخواست بسته شد: همهٔ نیازها به قرارداد رسید یا کنار رفت.');
  await audit(deps, actor, 'case.close', 'case', r.id);
  return true;
}

/** Sets the case experts (one or more, by name). */
export async function setCaseExperts(deps: Deps, actor: Actor, caseId: number, userIds: number[]): Promise<void> {
  requirePerm(actor, 'cases.write');
  const ids = [...new Set(userIds)];
  ensure(ids.length >= 1, 'دست‌کم یک کارشناس پرونده انتخاب کنید.', 'experts');
  await assertExperts(deps, ids);
  await deps.db.tx(async () => {
    const c = await activeCase(deps, caseId);
    const before = (await deps.db.q.selectFrom('case_experts').select('user_id').where('case_id', '=', c.id).execute()).map((e) => e.user_id);
    const gone = before.filter((u) => !ids.includes(u));
    if (gone.length) await deps.db.q.deleteFrom('case_experts').where('case_id', '=', c.id).where('user_id', 'in', gone).execute();
    for (const u of ids.filter((x) => !before.includes(x))) await deps.db.q.insertInto('case_experts').values({ case_id: c.id, user_id: u, added_by: actor.userId, added_at: nowIso(deps) }).execute();
    await autoDone(deps, actor, c.id, 'intake', 'experts');
    const names = (await deps.db.q.selectFrom('users').select('display_name').where('id', 'in', ids).execute()).map((u) => u.display_name);
    await caseEvent(deps, actor, c.id, 'experts', `کارشناس پرونده: ${names.join('، ')}`);
    await audit(deps, actor, 'case.experts', 'case', c.id, { experts: ids });
  });
}

/** Sets the project a request is about; its builder joins the case when the case has no builder yet. */
export async function setCaseProject(deps: Deps, actor: Actor, caseId: number, projectId: number): Promise<void> {
  requirePerm(actor, 'cases.write');
  await deps.db.tx(async () => {
    const c = await activeCase(deps, caseId);
    const pr = await deps.db.q.selectFrom('projects').select(['id', 'name', 'builder_party_id']).where('id', '=', projectId).executeTakeFirst();
    ensure(pr, 'پروژه را انتخاب کنید.', 'projectId');
    await deps.db.q.updateTable('cases').set({ project_id: pr!.id }).where('id', '=', c.id).execute();
    const hasBuilder = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', c.id).where('side', '=', 'builder').executeTakeFirst();
    if (!hasBuilder && pr!.builder_party_id) await deps.db.q.insertInto('case_parties').ignore().values({ case_id: c.id, party_id: pr!.builder_party_id, side: 'builder' }).execute();
    await caseEvent(deps, actor, c.id, 'project', `پروژهٔ درخواست: ${pr!.name}`);
  });
}

/** The people who may be chosen as case experts (for the picker). */
export async function expertOptions(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  return await expertCandidates(deps);
}

// ---- the request gate and its self-ticking tasks ------------------------------------------------------------

/** A child case shares its mother's need cards, so its need task is met from the start. */
registerTaskCheck('intake', 'needs', async (deps, c) => c.parent_case_id != null || (await openNeeds(deps, c.id)) > 0);
registerTaskCheck('intake', 'experts', async (deps, c) => (await expertCount(deps, c.id)) > 0);

registerGate('intake', async (deps, c) => {
  const out: string[] = [];
  if ((await expertCount(deps, c.id)) === 0) out.push('هنوز کارشناس پرونده انتخاب نشده است.');
  if (c.parent_case_id == null && (c.kind === 'barter' || c.kind === 'purchase')) {
    if ((await openNeeds(deps, c.id)) === 0) out.push('هنوز کارت نیازی ثبت نشده است.');
  }
  if (c.parent_case_id == null && c.kind === 'barter') {
    if (!c.project_id) out.push('پروژهٔ این درخواست معلوم نیست.');
    const builder = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', c.id).where('side', '=', 'builder').executeTakeFirst();
    if (!builder) out.push('سازندهٔ این درخواست معلوم نیست.');
  }
  return out.length ? out.join(' ') : null;
});
