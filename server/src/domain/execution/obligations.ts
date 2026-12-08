/**
 * Execution and monitoring: obligations built from a contracted deal's legs, evidence (photos with time and place),
 * review by a second person, health colours, staged release of asset shares, retention, and deadline alerts.
 *
 * Rules: entering «اجرا» (phase «پایش») turns every leg into one obligation (goods → delivery approved by the inspector, service → work with
 * 10 % retention, cash → payment approved by finance, asset share → transfer approved by legal at handover);
 * evidence carries a client key, so an offline phone that sends twice records once; the reviewer is never the person who sent the evidence;
 * an accepted obligation posts to the ledger once (ref obligation:<id>) and releases the obligor's asset share in proportion to accepted
 * value minus retention; a paused obligation (in dispute) takes no evidence and no review.
 * Never: accepts an obligation without evidence; releases retention while a dispute is open.
 */
import { audit, nowIso, requirePerm, today, type Actor, type Deps, type Role } from '../context.ts';
import { DomainError, ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { assertCaseVisible, autoDone, caseEvent, getCaseRow, onEnterStage, registerGate, type CaseRow } from '../board/cases.ts';
import { registerInboxProvider } from '../board/inbox.ts';
import { dealIdsForCase, dealOfCase, getDeal, isFractionalParent, legsOf } from '../deals/deals.ts';
import { balance, postJournal } from '../ledger/ledger.ts';
import { alert } from '../alerts.ts';
import { registerScheduler } from '../../worker/worker.ts';
import { addDays, daysBetween, showDay } from '../../../../shared/time.ts';
import { applyBp } from '../../../../shared/money.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

export type ObligationKind = 'deliver_goods' | 'perform_service' | 'warranty' | 'progress' | 'payment' | 'transfer' | 'corrective';
export interface ObligationRow { id: number; deal_id: number; leg_id: number | null; obligor_party_id: number; beneficiary_party_id: number; kind: ObligationKind; title: string; due_day: string; value_rials: number; retention_bp: number; approver_role: string; evidence_hint: string | null; state: 'open' | 'submitted' | 'accepted' | 'rejected'; paused: number; accepted_at: string | null; dispute_id: number | null; created_at: string; received_at?: string | null; received_by?: number | null }

export const SERVICE_RETENTION_BP = 1000;
const FROM_LEG: Record<string, { kind: ObligationKind; approver: Role; hint: string; retention: number }> = {
  goods: { kind: 'deliver_goods', approver: 'inspector', hint: 'عکس کالا در محل پروژه، بارنامه یا رسید انبار', retention: 0 },
  service: { kind: 'perform_service', approver: 'inspector', hint: 'عکس کار انجام‌شده و صورت‌جلسه با امضای ناظر', retention: SERVICE_RETENTION_BP },
  cash: { kind: 'payment', approver: 'finance', hint: 'رسید واریز یا تصویر چک', retention: 0 },
  credit: { kind: 'payment', approver: 'finance', hint: 'رسید یا سند اعتبار', retention: 0 },
  asset_share: { kind: 'transfer', approver: 'legal', hint: 'سند، قرارداد واگذاری یا وکالت ثبت‌شده', retention: 0 },
};

/** One obligation by id; NotFound when missing. */
export async function getObligation(deps: Deps, id: number): Promise<ObligationRow> {
  const o = await deps.db.q.selectFrom('obligations').selectAll().where('id', '=', id).executeTakeFirst();
  if (!o) throw new NotFound('تعهد پیدا نشد.');
  return o as ObligationRow;
}

export type AcceptHook = (deps: Deps, actor: Actor, o: ObligationRow) => Promise<void>;
const acceptHooks: AcceptHook[] = [];
/** Other modules react to an accepted obligation (for example the platform's cash leaving its pool). */
export function onObligationAccepted(h: AcceptHook): void {
  acceptHooks.push(h);
}

const count = (q: { executeTakeFirstOrThrow(): Promise<{ n: number | string | bigint }> }) => q.executeTakeFirstOrThrow().then((r) => Number(r.n));

/** Builds obligations for a deal from its legs (once). */
export async function generateObligations(deps: Deps, actor: Actor | null, dealId: number): Promise<number> {
  const q = deps.db.q;
  const d = await q.selectFrom('deals').select(['id', 'case_id']).where('id', '=', dealId).executeTakeFirstOrThrow();
  if (await q.selectFrom('obligations').select('id').where('deal_id', '=', dealId).where('leg_id', 'is not', null).executeTakeFirst()) return 0;
  let n = 0;
  for (const l of await legsOf(deps, dealId)) {
    const m = FROM_LEG[l.kind]!;
    await q.insertInto('obligations').values({
      deal_id: dealId, leg_id: l.id, obligor_party_id: l.from_party_id, beneficiary_party_id: l.to_party_id, kind: m.kind, title: l.title,
      due_day: l.due_day ?? addDays(today(deps), 30), value_rials: l.value_rials, retention_bp: m.retention, approver_role: m.approver, evidence_hint: m.hint, created_at: nowIso(deps),
    }).execute();
    n++;
  }
  await q.updateTable('deals').set({ status: 'executing' }).where('id', '=', dealId).where('status', 'in', ['approved', 'contracted']).execute();
  await autoDone(deps, actor, d.case_id, 'execution', 'obligations');
  await caseEvent(deps, actor, d.case_id, 'obligations', `${n.toLocaleString('fa-IR')} تعهد از اقلام قرارداد ساخته شد.`);
  return n;
}

onEnterStage('execution', async (deps, actor, c) => {
  if (isFractionalParent(c)) return;
  const d = await dealOfCase(deps, c.id);
  if (d) await generateObligations(deps, actor, d.id);
});

/** green: on track or done; yellow: due within 14 days and not yet sent; red: late, rejected or in dispute. */
export function health(o: Pick<ObligationRow, 'state' | 'due_day' | 'paused'>, todayDay: string): 'green' | 'yellow' | 'red' {
  if (o.state === 'accepted') return 'green';
  if (o.paused || o.state === 'rejected' || o.due_day < todayDay) return 'red';
  if (o.state === 'open' && daysBetween(todayDay, o.due_day) <= 14) return 'yellow';
  return 'green';
}

export interface EvidenceInput { clientKey: string; note?: string; documentId?: number; lat?: number; lng?: number; takenAt?: string }

/** Records evidence for an obligation (inspector, staff, or the obligor from the portal). Sending the same client key twice records once. */
export async function submitEvidence(deps: Deps, actor: Actor, obligationId: number, input: EvidenceInput): Promise<{ id: number; duplicate: boolean }> {
  ensure(/^[A-Za-z0-9-]{8,64}$/.test(input.clientKey ?? ''), 'شناسه ارسال نامعتبر است.', 'clientKey');
  return deps.db.tx(async () => {
    const q = deps.db.q;
    const prev = await q.selectFrom('evidence').select(['id', 'obligation_id']).where('client_key', '=', input.clientKey).executeTakeFirst();
    if (prev) {
      if (prev.obligation_id !== obligationId) throw new DomainError('این شناسه ارسال برای تعهد دیگری استفاده شده است.', 'clientKey');
      return { id: prev.id, duplicate: true };
    }
    const o = await getObligation(deps, obligationId);
    if (actor.kind === 'party') {
      if (o.obligor_party_id !== actor.partyId) throw new NotFound('تعهد پیدا نشد.');
    } else requirePerm(actor, 'evidence.write');
    ensure(!o.paused, 'تعهد در اختلاف است؛ مدرک تازه نمی‌گیرد.', 'form');
    ensure(o.state !== 'accepted', 'این تعهد قبلاً تأیید شده است.', 'form');
    ensure(input.documentId || input.note?.trim(), 'عکس، فایل یا توضیح بفرستید.', 'note');
    if (input.documentId) {
      const doc = await q.selectFrom('documents').select(['owner_type', 'owner_id']).where('id', '=', input.documentId).executeTakeFirst();
      ensure(doc && doc.owner_type === 'obligation' && doc.owner_id === o.id, 'فایل مال این تعهد نیست.', 'documentId');
    }
    if (input.lat !== undefined || input.lng !== undefined) ensure(Math.abs(input.lat ?? 999) <= 90 && Math.abs(input.lng ?? 999) <= 180, 'موقعیت مکانی نامعتبر است.', 'lat');
    const id = idOf(await q.insertInto('evidence').values({
      obligation_id: o.id, document_id: input.documentId ?? null, note: input.note?.trim() || null, taken_at: input.takenAt ?? null, lat: input.lat ?? null, lng: input.lng ?? null,
      submitted_by: actor.userId, client_key: input.clientKey, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await q.updateTable('obligations').set({ state: 'submitted' }).where('id', '=', o.id).execute();
    const d = await getDeal(deps, o.deal_id);
    await caseEvent(deps, actor, d.case_id, 'evidence', `مدرک برای «${o.title}» رسید و منتظر تأیید است.`);
    await alert(deps, { role: o.approver_role }, 'مدرک تازه منتظر تأیید شماست', `«${o.title}»`, `/inspect`, `evidence:${id}`);
    return { id, duplicate: false };
  });
}

/** Accepts or rejects submitted evidence. The reviewer holds the approver role and did not send the evidence. */
export async function reviewObligation(deps: Deps, actor: Actor, obligationId: number, input: { decision: 'accept' | 'reject'; note?: string }): Promise<void> {
  requirePerm(actor, 'obligations.review');
  ensure(input.decision === 'accept' || input.decision === 'reject', 'تأیید یا رد را انتخاب کنید.', 'decision');
  await deps.db.tx(async () => {
    const q = deps.db.q;
    const o = await getObligation(deps, obligationId);
    if (!actor.roles.includes('admin') && !actor.roles.includes(o.approver_role as Role)) throw new Forbidden('تأیید این تعهد با نقش دیگری است.');
    ensure(!o.paused, 'این تعهد در اختلاف است.', 'form');
    ensure(o.state === 'submitted', 'مدرکی منتظر بررسی نیست.', 'form');
    const last = await q.selectFrom('evidence').select('submitted_by').where('obligation_id', '=', o.id).orderBy('id', 'desc').limit(1).executeTakeFirstOrThrow();
    ensure(last.submitted_by !== actor.userId, 'فرستنده مدرک تأیید نمی‌کند؛ نفر دوم لازم است.', 'form');
    if (input.decision === 'reject') ensure(input.note?.trim(), 'بنویسید چه چیزی کم است تا طرف اصلاح کند.', 'note');
    await q.insertInto('obligation_reviews').values({ obligation_id: o.id, decision: input.decision, note: input.note?.trim() || null, by_user_id: actor.userId, at: nowIso(deps) }).execute();
    const d = await getDeal(deps, o.deal_id);
    if (input.decision === 'reject') {
      await q.updateTable('obligations').set({ state: 'rejected' }).where('id', '=', o.id).execute();
      await caseEvent(deps, actor, d.case_id, 'review', `«${o.title}» رد شد: ${input.note!.trim()}`);
      const n = await count(q.selectFrom('obligation_reviews').select((eb) => eb.fn.countAll<number>().as('n')).where('obligation_id', '=', o.id));
      await alert(deps, { partyId: o.obligor_party_id }, 'مدرک شما تأیید نشد', `«${o.title}»: ${input.note!.trim()}`, `/portal/cases/${d.case_id}`, `reject:${o.id}:${n}`);
      return;
    }
    await q.updateTable('obligations').set({ state: 'accepted', accepted_at: nowIso(deps), accepted_by: actor.userId }).where('id', '=', o.id).execute();
    await postDelivery(deps, actor, o);
    await afterAccept(deps, actor, o);
    for (const h of acceptHooks) await h(deps, actor, o);
    await audit(deps, actor, 'obligation.accept', 'obligation', o.id);
    await caseEvent(deps, actor, d.case_id, 'review', `«${o.title}» تأیید شد.`);
    await alert(deps, { partyId: o.obligor_party_id }, 'تعهد شما تأیید شد', `«${o.title}»`, `/portal/cases/${d.case_id}`, `accept:${o.id}`);
  });
}

/** Ledger entry for an accepted obligation: the obligor is owed its value (minus retention held), the beneficiary owes it. */
export async function postDelivery(deps: Deps, actor: Actor | null, o: ObligationRow): Promise<void> {
  if (o.value_rials <= 0) return;
  const held = applyBp(o.value_rials, o.retention_bp);
  await postJournal(deps, actor, {
    dealId: o.deal_id, kind: 'delivery', memo: `تأیید «${o.title}»`, ref: `obligation:${o.id}`,
    lines: [
      { account: `party:${o.obligor_party_id}`, amount: o.value_rials - held },
      { account: `retention:${o.obligor_party_id}`, amount: held },
      { account: `party:${o.beneficiary_party_id}`, amount: -o.value_rials },
    ],
  });
}

/** Releases asset shares in proportion to accepted value, finalises transfers, and ticks the stage tasks. */
export async function afterAccept(deps: Deps, actor: Actor | null, o: ObligationRow): Promise<void> {
  const q = deps.db.q;
  const d = await getDeal(deps, o.deal_id);
  if (o.kind === 'transfer') {
    const assets = await q.selectFrom('asset_shares').select('asset_id').distinct()
      .where('deal_id', '=', d.id).where('party_id', '=', o.beneficiary_party_id).where('status', 'in', ['provisional', 'blocked']).execute();
    for (const a of assets) {
      const owedStill = await count(q.selectFrom('obligations').select((eb) => eb.fn.countAll<number>().as('n'))
        .where('deal_id', '=', d.id).where('beneficiary_party_id', '=', o.beneficiary_party_id).where('kind', '=', 'transfer').where('state', '<>', 'accepted'));
      if (owedStill > 0) continue;
      await q.updateTable('asset_shares').set((eb) => ({ status: 'final', released_bp: eb.ref('share_bp') }))
        .where('deal_id', '=', d.id).where('asset_id', '=', a.asset_id).where('party_id', '=', o.beneficiary_party_id).where('status', 'in', ['provisional', 'blocked']).execute();
      const finalBp = Number((await q.selectFrom('asset_shares').select(sql<number>`COALESCE(SUM(share_bp), 0)`.as('s')).where('asset_id', '=', a.asset_id).where('status', '=', 'final').executeTakeFirstOrThrow()).s);
      if (finalBp >= 10000) await q.updateTable('assets').set({ status: 'transferred' }).where('id', '=', a.asset_id).execute();
    }
  }
  await recomputeRelease(deps, d.id);
  const rest = await count(q.selectFrom('obligations').select((eb) => eb.fn.countAll<number>().as('n')).where('deal_id', '=', d.id).where('kind', '<>', 'transfer').where('state', '<>', 'accepted'));
  if (rest === 0) await autoDone(deps, actor, d.case_id, 'execution', 'all_done');
  const transfers = await q.selectFrom('obligations').select([(eb) => eb.fn.countAll<number>().as('n'), sql<number | null>`SUM(state <> 'accepted')`.as('open')])
    .where('deal_id', '=', d.id).where('kind', '=', 'transfer').executeTakeFirstOrThrow();
  if (Number(transfers.n) > 0 && !Number(transfers.open)) await autoDone(deps, actor, d.case_id, 'handover', 'transfer');
}

/** Staged release: each holder's provisional share is released in proportion to the value it has delivered and had accepted, minus retention still held. */
export async function recomputeRelease(deps: Deps, dealId: number): Promise<void> {
  const q = deps.db.q;
  const shares = await q.selectFrom('asset_shares').select(['id', 'party_id', 'share_bp']).where('deal_id', '=', dealId).where('status', '=', 'provisional').execute();
  for (const s of shares) {
    const row = await q.selectFrom('obligations')
      .select([sql<number | null>`SUM(value_rials)`.as('total'), sql<number | null>`SUM(CASE WHEN state = 'accepted' THEN value_rials ELSE 0 END)`.as('done')])
      .where('deal_id', '=', dealId).where('obligor_party_id', '=', s.party_id).where('kind', '<>', 'transfer').executeTakeFirstOrThrow();
    const held = await balance(deps, `retention:${s.party_id}`, dealId);
    const total = Number(row.total ?? 0);
    if (total <= 0) continue;
    const effective = BigInt(Number(row.done ?? 0)) - held;
    const released = effective <= 0n ? 0 : Number((BigInt(s.share_bp) * effective) / BigInt(total));
    await q.updateTable('asset_shares').set({ released_bp: Math.min(s.share_bp, released) }).where('id', '=', s.id).execute();
  }
}

/** Releases retention held on accepted obligations of a deal (at settlement, with no open dispute). Returns rials released. */
export async function releaseRetention(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  requirePerm(actor, 'ledger.write');
  return deps.db.tx(async () => {
    const q = deps.db.q;
    const d = await getDeal(deps, dealId);
    const c = await getCaseRow(deps, d.case_id);
    ensure(c.stage_key === 'settlement' || c.status !== 'active', 'حسن انجام کار در مرحله تسویه آزاد می‌شود.', 'form');
    ensure(!(await q.selectFrom('disputes').select('id').where('deal_id', '=', dealId).where('status', '=', 'open').executeTakeFirst()), 'تا اختلاف باز است، حسن انجام کار آزاد نمی‌شود.', 'form');
    let total = 0;
    const accepted = (await q.selectFrom('obligations').selectAll().where('deal_id', '=', dealId).where('state', '=', 'accepted').where('retention_bp', '>', 0).orderBy('id').execute()) as ObligationRow[];
    for (const o of accepted) {
      const held = applyBp(o.value_rials, o.retention_bp);
      if (held <= 0) continue;
      if (await q.selectFrom('journals').select('id').where('ref', '=', `retention:${o.id}`).executeTakeFirst()) continue;
      await postJournal(deps, actor, { dealId, kind: 'retention_release', memo: `آزادسازی حسن انجام کار «${o.title}»`, ref: `retention:${o.id}`,
        lines: [{ account: `retention:${o.obligor_party_id}`, amount: -held }, { account: `party:${o.obligor_party_id}`, amount: held }] });
      total += held;
    }
    await recomputeRelease(deps, dealId);
    await autoDone(deps, actor, d.case_id, 'settlement', 'retention');
    await caseEvent(deps, actor, d.case_id, 'retention', 'حسن انجام کار آزاد شد.');
    return total;
  });
}

type ObligationWithNames = ObligationRow & { obligor_name: string; beneficiary_name: string };

async function obligationDto(deps: Deps, o: ObligationWithNames, todayDay: string) {
  const q = deps.db.q;
  return {
    id: o.id, dealId: o.deal_id, kind: o.kind, title: o.title, dueDay: o.due_day, valueRials: o.value_rials, retentionBp: o.retention_bp, approverRole: o.approver_role,
    evidenceHint: o.evidence_hint, state: o.state, paused: !!o.paused, disputeId: o.dispute_id, acceptedAt: o.accepted_at,
    obligorPartyId: o.obligor_party_id, obligorName: o.obligor_name, beneficiaryPartyId: o.beneficiary_party_id, beneficiaryName: o.beneficiary_name,
    health: health(o, todayDay), receivedAt: o.received_at,
    progress: (await q.selectFrom('obligation_reports').select(['pct', 'note', 'at']).where('obligation_id', '=', o.id).orderBy('id', 'desc').limit(1).executeTakeFirst()) ?? null,
    evidence: await q.selectFrom('evidence as e').innerJoin('users as u', 'u.id', 'e.submitted_by').leftJoin('documents as d', 'd.id', 'e.document_id')
      .select(['e.id', 'e.document_id as documentId', 'd.name as documentName', 'e.note', 'e.taken_at as takenAt', 'e.lat', 'e.lng', 'e.created_at as createdAt', 'u.display_name as submittedBy'])
      .where('e.obligation_id', '=', o.id).orderBy('e.id', 'desc').execute(),
    reviews: await q.selectFrom('obligation_reviews as r').innerJoin('users as u', 'u.id', 'r.by_user_id')
      .select(['r.decision', 'r.note', 'r.at', 'u.display_name as byName']).where('r.obligation_id', '=', o.id).orderBy('r.id', 'desc').execute(),
  };
}

/** Obligations joined with the names of both sides. */
function obligationsWithNames(deps: Deps) {
  return deps.db.q.selectFrom('obligations as o').innerJoin('parties as a', 'a.id', 'o.obligor_party_id').innerJoin('parties as b', 'b.id', 'o.beneficiary_party_id')
    .selectAll('o').select(['a.name as obligor_name', 'b.name as beneficiary_name']);
}

/** Obligations of a case's deal(s) with health and evidence; a party sees only the ones it gives or receives. */
export async function obligationsForCase(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, caseId);
  await assertCaseVisible(deps, actor, c);
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return { obligations: [], summary: { total: 0, accepted: 0, red: 0, yellow: 0 } };
  let q = obligationsWithNames(deps).where('o.deal_id', 'in', ids);
  if (actor.kind === 'party') {
    const pid = actor.partyId ?? 0;
    q = q.where((eb) => eb.or([eb('o.obligor_party_id', '=', pid), eb('o.beneficiary_party_id', '=', pid)]));
  }
  const rows = (await q.orderBy('o.due_day').orderBy('o.id').execute()) as ObligationWithNames[];
  const t = today(deps);
  const list = await mapAsync(rows, (o) => obligationDto(deps, o, t));
  return { obligations: list, summary: { total: list.length, accepted: list.filter((o) => o.state === 'accepted').length, red: list.filter((o) => o.health === 'red').length, yellow: list.filter((o) => o.health === 'yellow').length } };
}

/** Obligations of one deal (route by deal id). */
export async function obligationsForDeal(deps: Deps, actor: Actor, dealId: number) {
  const d = await getDeal(deps, dealId);
  return obligationsForCase(deps, actor, d.case_id);
}

function reviewRoles(actor: Actor): string[] {
  return actor.roles.includes('admin') ? ['inspector', 'finance', 'legal'] : actor.roles.filter((r) => r !== 'party');
}

/** The inspector's list: evidence waiting for my role, then open obligations due within 7 days that need a visit. */
export async function myInspections(deps: Deps, actor: Actor) {
  requirePerm(actor, 'obligations.review');
  const roles = reviewRoles(actor);
  if (!roles.length) return [];
  const t = today(deps);
  const rows = await obligationsWithNames(deps).innerJoin('deals as d', 'd.id', 'o.deal_id').innerJoin('cases as c', 'c.id', 'd.case_id')
    .select(['c.id as case_id', 'c.number', 'c.title as case_title'])
    .where('o.paused', '=', 0).where('o.approver_role', 'in', roles)
    .where((eb) => eb.or([eb('o.state', '=', 'submitted'), eb.and([eb('o.state', 'in', ['open', 'rejected']), eb('o.due_day', '<=', addDays(t, 7))])]))
    .orderBy(sql`o.state = 'submitted'`, 'desc').orderBy('o.due_day').limit(200).execute();
  return mapAsync(rows, async (o) => ({ ...(await obligationDto(deps, o as ObligationWithNames, t)), caseId: o.case_id, caseNumber: o.number, caseTitle: o.case_title, canReview: o.state === 'submitted' }));
}

// ---- gates, inbox and alerts ------------------------------------------------------------------------------

async function openOf(deps: Deps, c: CaseRow, transfer: boolean): Promise<{ n: number; disputed: number }> {
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return { n: -1, disputed: 0 };
  const q = deps.db.q;
  const n = await count(q.selectFrom('obligations').select((eb) => eb.fn.countAll<number>().as('n'))
    .where('deal_id', 'in', ids).where('kind', transfer ? '=' : '<>', 'transfer').where('state', '<>', 'accepted'));
  const disputed = await count(q.selectFrom('disputes').select((eb) => eb.fn.countAll<number>().as('n')).where('deal_id', 'in', ids).where('status', '=', 'open'));
  return { n, disputed };
}

registerGate('execution', async (deps, c) => {
  const r = await openOf(deps, c, false);
  if (r.n < 0) return 'هنوز تعهدی ساخته نشده است.';
  const out: string[] = [];
  if (r.n > 0) out.push(`${r.n.toLocaleString('fa-IR')} تعهد هنوز تأیید نشده است.`);
  if (r.disputed > 0) out.push('اختلاف باز دارد.');
  return out.length ? out.join(' ') : null;
});

registerGate('handover', async (deps, c) => {
  const r = await openOf(deps, c, true);
  if (r.n > 0) return `${r.n.toLocaleString('fa-IR')} انتقال سند یا سهم هنوز تأیید نشده است.`;
  if (r.disputed > 0) return 'اختلاف باز دارد.';
  return null;
});

registerInboxProvider(async (deps, actor) => {
  const roles = reviewRoles(actor);
  if (!roles.length) return [];
  const t = today(deps);
  const rows = await deps.db.q.selectFrom('obligations as o').innerJoin('deals as d', 'd.id', 'o.deal_id').innerJoin('cases as c', 'c.id', 'd.case_id')
    .select(['o.id', 'o.title', 'o.due_day', 'c.id as case_id', 'c.number', 'o.state'])
    .where('o.paused', '=', 0).where('o.state', '=', 'submitted').where('o.approver_role', 'in', roles).orderBy('o.id').limit(50).execute();
  return rows.map((o) => ({ kind: 'review', title: `تأیید «${o.title}» — ${o.number}`, because: 'مدرک رسیده و تأیید آن با نقش شماست', link: '/inspect', dueDay: o.due_day, urgency: o.due_day < t ? 0 : 1 }));
});

registerInboxProvider(async (deps, actor) => {
  if (!actor.roles.includes('admin') && !actor.roles.includes('broker')) return [];
  const t = today(deps);
  const rows = await deps.db.q.selectFrom('obligations as o').innerJoin('deals as d', 'd.id', 'o.deal_id').innerJoin('cases as c', 'c.id', 'd.case_id').innerJoin('parties as p', 'p.id', 'o.obligor_party_id')
    .select(['o.title', 'o.due_day', 'c.id as case_id', 'c.number', 'p.name as obligor'])
    .where('o.state', 'in', ['open', 'rejected']).where('o.paused', '=', 0).where('o.due_day', '<', t).orderBy('o.due_day').limit(50).execute();
  return rows.map((o) => ({ kind: 'late', title: `دیرکرد «${o.title}» — ${o.number}`, because: `${o.obligor} از مهلت ${showDay(o.due_day)} گذشته است؛ پیگیری یا اخطار لازم است`, link: `/cases/${o.case_id}?tab=obligations`, dueDay: o.due_day, urgency: 0 }));
});

/** Daily deadline check: 7, 3 and 1 days before, and once when late. De-duplicated per obligation and kind. */
export async function obligationAlerts(deps: Deps): Promise<number> {
  const t = today(deps);
  let n = 0;
  const due = await deps.db.q.selectFrom('obligations as o').innerJoin('deals as d', 'd.id', 'o.deal_id')
    .select(['o.id', 'o.title', 'o.due_day', 'o.obligor_party_id', 'd.case_id'])
    .where('o.state', 'in', ['open', 'rejected']).where('o.paused', '=', 0).where('o.due_day', '<=', addDays(t, 7)).orderBy('o.id').execute();
  for (const o of due) {
    const days = daysBetween(t, o.due_day);
    const kind = days < 0 ? 'late' : days <= 1 ? 'd1' : days <= 3 ? 'd3' : 'd7';
    const r = await deps.db.q.insertInto('alerts_sent').ignore().values({ obligation_id: o.id, kind, at: nowIso(deps) }).executeTakeFirst();
    if (!Number(r.numInsertedOrUpdatedRows ?? 0)) continue;
    const title = kind === 'late' ? 'تعهد از مهلت گذشت' : `${days.toLocaleString('fa-IR')} روز تا مهلت تعهد`;
    const body = `«${o.title}» — مهلت ${showDay(o.due_day)}`;
    await alert(deps, { partyId: o.obligor_party_id }, title, body, `/portal/cases/${o.case_id}`, `due:${o.id}:${kind}`);
    if (kind === 'late') await alert(deps, { role: 'broker' }, title, body, `/cases/${o.case_id}?tab=obligations`, `due-staff:${o.id}`);
    n++;
  }
  return n;
}

registerScheduler(obligationAlerts);
