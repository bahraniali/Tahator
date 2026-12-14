/**
 * Disputes: a five-step ladder (formal notice 7 days → mediation 14 → independent expert 21 → arbitration 60 → enforcement 30),
 * with the disputed obligation paused, its value frozen, the faulting party's share release blocked, a repeat breach jumping one step,
 * four outcomes (corrective settlement, compensation, replacement of the supplier, termination), a penalty on the faulting party's score
 * and an evidence bundle for the expert or arbitrator.
 *
 * Rules: staff may record a dispute by hand (a phone call, a site visit, a letter) on any unpaused obligation of an active case,
 * and a party may object from the portal; opening a dispute pauses the obligation and marks the case; an already-accepted obligation moves its value into suspense:<id>;
 * every step has a due day and a written note; resolution writes its own ledger journals (never edits old ones);
 * compensation is booked as an adjustment plus a payment obligation from the faulting party, so the deal's ledger still nets to zero.
 * Never: deletes a dispute event; releases a blocked share before resolution.
 */
import { requireFeature } from '../system/features.ts';
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { joinCase, assertCaseVisible, caseEvent, endCase, getCaseRow } from '../board/cases.ts';
import { registerInboxProvider } from '../board/inbox.ts';
import { getDeal } from '../deals/deals.ts';
import { getObligation, recomputeRelease, type ObligationRow } from '../execution/obligations.ts';
import { postJournal, dealBalances, accountNames, balance } from '../ledger/ledger.ts';
import { penalize } from '../qualification/qualification.ts';
import { commitShare } from '../projects/projects.ts';
import { alert } from '../alerts.ts';
import { registerScheduler } from '../../worker/worker.ts';
import { addDays, showDay, showInstant } from '../../../../shared/time.ts';
import { formatToman, isValidRials } from '../../../../shared/money.ts';
import { DISPUTE_CHANNEL_LABEL as DISPUTE_CHANNEL } from '../../../../shared/glossary.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

export const STEP_DAYS: Record<number, number> = { 1: 7, 2: 14, 3: 21, 4: 60, 5: 30 };
export const STEP_NAME: Record<number, string> = { 1: 'اخطار رسمی', 2: 'مذاکره با میانجی‌گری', 3: 'کارشناسی مستقل', 4: 'داوری', 5: 'اجرا' };
export const OUTCOME_NAME: Record<string, string> = { settlement: 'توافق اصلاحی', compensation: 'جبران یا تعدیل ارزش', replacement: 'جایگزینی تأمین‌کننده', termination: 'فسخ و استرداد' };
const PENALTY: Record<string, number> = { settlement: 5, compensation: 8, replacement: 15, termination: 25 };

interface DisputeRow { id: number; case_id: number; deal_id: number; leg_id: number | null; obligation_id: number | null; raised_by_party_id: number | null; against_party_id: number; kind: string; step: number; step_due_day: string; status: 'open' | 'resolved' | 'closed'; outcome: string | null; fault_party_id: number | null; summary: string; suspended_rials: number; breach_count: number; created_at: string; resolved_at: string | null; closed_at: string | null }

async function getDispute(deps: Deps, id: number): Promise<DisputeRow> {
  const d = await deps.db.q.selectFrom('disputes').selectAll().where('id', '=', id).executeTakeFirst();
  if (!d) throw new NotFound('اختلاف پیدا نشد.');
  return d as DisputeRow;
}

async function devent(deps: Deps, actor: Actor | null, disputeId: number, kind: string, text: string): Promise<void> {
  await deps.db.q.insertInto('dispute_events').values({ dispute_id: disputeId, kind, text, actor_user_id: actor?.userId ?? null, at: nowIso(deps) }).execute();
}

/** Opens a dispute on an obligation: staff (legal) or a party of the obligation from the portal. */
export async function openDispute(deps: Deps, actor: Actor, obligationId: number, input: { summary: string; againstPartyId?: number; channel?: string }): Promise<number> {
  ensure(input.summary?.trim(), 'شرح اختلاف را بنویسید.', 'summary');
  ensure(!input.channel || (input.channel in DISPUTE_CHANNEL && input.channel !== 'portal'), 'راه رسیدن خبر را از فهرست انتخاب کنید.', 'channel');
  return deps.db.tx(async () => {
    const q = deps.db.q;
    const o = await getObligation(deps, obligationId);
    if (actor.kind === 'party') {
      if (o.obligor_party_id !== actor.partyId && o.beneficiary_party_id !== actor.partyId) throw new NotFound('تعهد پیدا نشد.');
    } else requirePerm(actor, 'disputes.write');
    ensure(!o.paused, 'برای این تعهد اختلاف باز است.', 'form');
    const deal = await getDeal(deps, o.deal_id);
    const against = input.againstPartyId ?? (actor.kind === 'party' ? (o.obligor_party_id === actor.partyId ? o.beneficiary_party_id : o.obligor_party_id) : o.obligor_party_id);
    ensure(against === o.obligor_party_id || against === o.beneficiary_party_id, 'طرف اختلاف باید یکی از دو طرف تعهد باشد.', 'againstPartyId');
    const raisedBy = actor.kind === 'party' ? actor.partyId : (against === o.obligor_party_id ? o.beneficiary_party_id : o.obligor_party_id);
    const id = idOf(await q.insertInto('disputes').values({
      case_id: deal.case_id, deal_id: deal.id, leg_id: o.leg_id, obligation_id: o.id, raised_by_party_id: raisedBy, against_party_id: against, kind: o.kind, step: 1,
      step_due_day: addDays(today(deps), STEP_DAYS[1]!), summary: input.summary.trim(), suspended_rials: o.value_rials, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await q.updateTable('obligations').set({ paused: 1, dispute_id: id }).where('id', '=', o.id).execute();
    await q.updateTable('cases').set({ disputed: 1 }).where('id', '=', deal.case_id).execute();
    await q.updateTable('asset_shares').set({ status: 'blocked' }).where('deal_id', '=', deal.id).where('party_id', '=', against).where('status', '=', 'provisional').execute();
    if (o.state === 'accepted' && o.value_rials > 0) {
      await postJournal(deps, actor, { dealId: deal.id, kind: 'suspense', memo: `تعلیق ارزش «${o.title}» به خاطر اختلاف`, ref: `suspense:${id}`,
        lines: [{ account: `party:${o.obligor_party_id}`, amount: -o.value_rials }, { account: `suspense:${id}`, amount: o.value_rials }] });
    }
    const via = actor.kind === 'party' ? `اعتراض طرف از ${DISPUTE_CHANNEL.portal}` : `ثبت دستی${input.channel ? ` (از راه ${DISPUTE_CHANNEL[input.channel]})` : ''}`;
    await devent(deps, actor, id, 'open', `${via}: ${input.summary.trim()} — گام ۱ (${STEP_NAME[1]}) تا ${showDay(addDays(today(deps), STEP_DAYS[1]!))}`);
    await caseEvent(deps, actor, deal.case_id, 'dispute', `اختلاف بر سر «${o.title}» ثبت شد.`);
    await audit(deps, actor, 'dispute.open', 'dispute', id);
    await alert(deps, { partyId: against }, 'اخطار رسمی درباره تعهد شما', `«${o.title}»: ${input.summary.trim()} — مهلت پاسخ ${STEP_DAYS[1]!.toLocaleString('fa-IR')} روز`, `/portal/cases/${deal.case_id}`, `dispute:${id}:1`);
    await alert(deps, { role: 'legal' }, 'اختلاف تازه', `«${o.title}» — ${input.summary.trim()}`, `/disputes/${id}`, `dispute-staff:${id}`);
    return id;
  });
}

/** Moves a dispute to the next step with a note. */
export async function escalate(deps: Deps, actor: Actor, disputeId: number, note: string): Promise<number> {
  await requireFeature(deps, 'dispute_ladder');
  requirePerm(actor, 'disputes.write');
  ensure(note?.trim(), 'نتیجه و دلیل گام بعد را بنویسید.', 'note');
  return deps.db.tx(async () => {
    const d = await getDispute(deps, disputeId);
    ensure(d.status === 'open', 'این اختلاف بسته است.', 'form');
    ensure(d.step < 5, 'این آخرین گام است؛ اختلاف را با یکی از نتیجه‌ها ببندید.', 'form');
    const step = d.step + 1;
    await deps.db.q.updateTable('disputes').set({ step, step_due_day: addDays(today(deps), STEP_DAYS[step]!) }).where('id', '=', d.id).execute();
    await devent(deps, actor, d.id, 'escalate', `گام ${step.toLocaleString('fa-IR')} (${STEP_NAME[step]}): ${note.trim()}`);
    await alert(deps, { partyId: d.against_party_id }, `اختلاف به گام «${STEP_NAME[step]}» رفت`, note.trim(), `/portal/cases/${d.case_id}`, `dispute:${d.id}:${step}`);
    return step;
  });
}

/** A repeat breach during a dispute: counted, and the dispute jumps one step. */
export async function recordBreach(deps: Deps, actor: Actor, disputeId: number, note: string): Promise<number> {
  await requireFeature(deps, 'dispute_ladder');
  requirePerm(actor, 'disputes.write');
  ensure(note?.trim(), 'تخلف تازه را شرح دهید.', 'note');
  return deps.db.tx(async () => {
    const d = await getDispute(deps, disputeId);
    ensure(d.status === 'open', 'این اختلاف بسته است.', 'form');
    const step = Math.min(5, d.step + 1);
    await deps.db.q.updateTable('disputes').set((eb) => ({ breach_count: eb('breach_count', '+', 1), step, step_due_day: addDays(today(deps), STEP_DAYS[step]!) })).where('id', '=', d.id).execute();
    await devent(deps, actor, d.id, 'breach', `تخلف تکراری (${(d.breach_count + 1).toLocaleString('fa-IR')}): ${note.trim()} — پرش به گام ${step.toLocaleString('fa-IR')} (${STEP_NAME[step]})`);
    return step;
  });
}

export interface ResolveInput { outcome: 'settlement' | 'compensation' | 'replacement' | 'termination'; note: string; faultPartyId?: number; newDueDay?: string; correctiveTitle?: string; compensationRials?: number; replacementPartyId?: number }

/** Ends the dispute with one of four outcomes and books its consequences. */
export async function resolveDispute(deps: Deps, actor: Actor, disputeId: number, input: ResolveInput): Promise<void> {
  requirePerm(actor, 'disputes.write');
  ensure(['settlement', 'compensation', 'replacement', 'termination'].includes(input.outcome), 'نتیجه را انتخاب کنید.', 'outcome');
  ensure(input.note?.trim(), 'خلاصه توافق یا رأی را بنویسید.', 'note');
  await deps.db.tx(async () => {
    const q = deps.db.q;
    const d = await getDispute(deps, disputeId);
    ensure(d.status === 'open', 'این اختلاف بسته است.', 'form');
    const o = d.obligation_id ? await getObligation(deps, d.obligation_id) : null;
    ensure(o, 'تعهد این اختلاف پیدا نشد.', 'form');
    const fault = input.faultPartyId ?? d.against_party_id;
    ensure(fault === o.obligor_party_id || fault === o.beneficiary_party_id, 'مقصر باید یکی از دو طرف تعهد باشد.', 'faultPartyId');
    const other = fault === o.obligor_party_id ? o.beneficiary_party_id : o.obligor_party_id;
    const due = input.newDueDay ?? addDays(today(deps), 14);
    ensure(/^\d{4}-\d{2}-\d{2}$/.test(due), 'تاریخ مهلت تازه را درست بنویسید.', 'newDueDay');
    const now = nowIso(deps);
    await releaseSuspense(deps, actor, d, o);

    if (input.outcome === 'settlement') {
      await reopen(deps, o, due);
      if (input.correctiveTitle?.trim()) await addObligation(deps, o.deal_id, { obligor: fault, beneficiary: other, kind: 'corrective', title: input.correctiveTitle.trim(), due, value: 0, approver: o.approver_role });
    } else if (input.outcome === 'compensation') {
      const x = input.compensationRials ?? 0;
      ensure(isValidRials(x) && x > 0, 'مبلغ جبران را وارد کنید.', 'compensationRials');
      await reopen(deps, o, due);
      await postJournal(deps, actor, { dealId: d.deal_id, kind: 'adjustment', memo: `جبران خسارت به حکم اختلاف ${d.id}`, ref: `compensation:${d.id}`,
        lines: [{ account: `party:${fault}`, amount: -x }, { account: `party:${other}`, amount: x }] });
      await addObligation(deps, o.deal_id, { obligor: fault, beneficiary: other, kind: 'payment', title: `پرداخت جبران خسارت اختلاف شماره ${d.id}`, due, value: x, approver: 'finance' });
    } else if (input.outcome === 'replacement') {
      ensure(input.replacementPartyId && input.replacementPartyId !== fault, 'تأمین‌کننده جایگزین را انتخاب کنید.', 'replacementPartyId');
      ensure(fault === o.obligor_party_id, 'جایگزینی فقط برای طرفی است که باید تحویل می‌داد.', 'outcome');
      const rp = input.replacementPartyId!;
      if (!(await q.selectFrom('parties').select('id').where('id', '=', rp).executeTakeFirst())) throw new NotFound('طرف جایگزین پیدا نشد.');
      if (!(await q.selectFrom('case_parties').select('case_id').where('case_id', '=', d.case_id).where('party_id', '=', rp).executeTakeFirst())) await joinCase(deps, actor, d.case_id, rp, 'supplier');
      await q.updateTable('obligations').set({ obligor_party_id: rp, state: 'open', paused: 0, dispute_id: null, due_day: due })
        .where('deal_id', '=', d.deal_id).where('obligor_party_id', '=', fault).where('state', '<>', 'accepted').execute();
      // the faulting supplier keeps only the share it already earned; the rest goes to the replacement
      const shares = await q.selectFrom('asset_shares').select(['id', 'asset_id', 'share_bp', 'quantity_x100', 'released_bp'])
        .where('deal_id', '=', d.deal_id).where('party_id', '=', fault).where('status', 'in', ['provisional', 'blocked']).orderBy('id').execute();
      for (const s of shares) {
        const rest = s.share_bp - s.released_bp;
        // a share by quantity (0047) keeps the quantity it earned, rounded down; the replacement gets the rest of the quantity
        const keptQ = s.quantity_x100 != null ? Math.floor((s.quantity_x100 * s.released_bp) / s.share_bp) : null;
        if (s.released_bp > 0) await q.updateTable('asset_shares').set((eb) => ({ share_bp: eb.ref('released_bp'), quantity_x100: keptQ, status: 'provisional' })).where('id', '=', s.id).execute();
        else await q.updateTable('asset_shares').set({ status: 'cancelled' }).where('id', '=', s.id).execute();
        if (rest > 0) await commitShare(deps, { assetId: s.asset_id, partyId: rp, shareBp: rest, dealId: d.deal_id, quantityX100: s.quantity_x100 != null ? s.quantity_x100 - (keptQ ?? 0) : null });
      }
      // the transfer still owed to the faulting supplier is split: what it already delivered stays its own, the rest goes to the replacement
      const delivered = Number((await q.selectFrom('obligations').select(sql<number>`COALESCE(SUM(value_rials), 0)`.as('v'))
        .where('deal_id', '=', d.deal_id).where('obligor_party_id', '=', fault).where('state', '=', 'accepted').where('kind', '<>', 'transfer').executeTakeFirstOrThrow()).v);
      let keep = delivered;
      const owedTransfers = await q.selectFrom('obligations').select(['id', 'value_rials', 'obligor_party_id'])
        .where('deal_id', '=', d.deal_id).where('beneficiary_party_id', '=', fault).where('kind', '=', 'transfer').where('state', '<>', 'accepted').orderBy('id').execute();
      for (const t of owedTransfers) {
        const k = Math.min(keep, t.value_rials);
        keep -= k;
        await q.updateTable('obligations').set({ beneficiary_party_id: rp, value_rials: t.value_rials - k }).where('id', '=', t.id).execute();
        if (k > 0) await addObligation(deps, d.deal_id, { obligor: t.obligor_party_id, beneficiary: fault, kind: 'transfer', title: `انتقال سهم کسب‌شده به ${(await accountNames(deps))[`party:${fault}`]}`, due, value: k, approver: 'legal' });
      }
      await q.updateTable('obligations').set({ beneficiary_party_id: rp })
        .where('deal_id', '=', d.deal_id).where('beneficiary_party_id', '=', fault).where('state', '<>', 'accepted').where('kind', '<>', 'transfer').execute();
      await caseEvent(deps, actor, d.case_id, 'dispute', 'تأمین‌کننده جایگزین شد؛ الحاقیه قرارداد را تنظیم کنید.');
    } else {
      // termination: open obligations end, unearned shares go back, the faulting party's guarantees are seized
      await q.updateTable('asset_shares').set((eb) => ({ share_bp: eb.ref('released_bp'), status: 'provisional' }))
        .where('deal_id', '=', d.deal_id).where('status', 'in', ['provisional', 'blocked']).where('released_bp', '>', 0).execute();
      await q.updateTable('asset_shares').set({ status: 'cancelled' }).where('deal_id', '=', d.deal_id).where('status', 'in', ['provisional', 'blocked']).where('released_bp', '=', 0).execute();
      const assets = await q.selectFrom('asset_shares').select('asset_id').distinct().where('deal_id', '=', d.deal_id).execute();
      for (const a of assets) {
        const live = await q.selectFrom('asset_shares').select('id').where('asset_id', '=', a.asset_id).where('status', 'in', ['provisional', 'final', 'blocked']).executeTakeFirst();
        if (!live) await q.updateTable('assets').set({ status: 'free' }).where('id', '=', a.asset_id).execute();
      }
      await q.updateTable('guarantees').set({ status: 'seized' }).where('deal_id', '=', d.deal_id).where('party_id', '=', fault).where('status', '=', 'held').execute();
      await q.updateTable('guarantees').set({ status: 'released' }).where('deal_id', '=', d.deal_id).where('party_id', '<>', fault).where('status', '=', 'held').execute();
      await q.updateTable('deals').set({ status: 'cancelled' }).where('id', '=', d.deal_id).execute();
      await q.updateTable('obligations').set({ paused: 0 }).where('deal_id', '=', d.deal_id).execute();
    }
    await q.updateTable('disputes').set({ status: 'resolved', outcome: input.outcome, fault_party_id: fault, resolved_at: now }).where('id', '=', d.id).execute();
    await devent(deps, actor, d.id, 'resolve', `نتیجه: ${OUTCOME_NAME[input.outcome]} — ${input.note.trim()}`);
    await penalize(deps, actor, fault, PENALTY[input.outcome]!, `اختلاف ${d.id}: ${OUTCOME_NAME[input.outcome]}`);
    if (input.outcome !== 'termination') await recomputeRelease(deps, d.deal_id);
    if (!(await q.selectFrom('disputes').select('id').where('case_id', '=', d.case_id).where('status', '=', 'open').executeTakeFirst())) {
      await q.updateTable('cases').set({ disputed: 0 }).where('id', '=', d.case_id).execute();
    }
    await audit(deps, actor, 'dispute.resolve', 'dispute', d.id, { outcome: input.outcome });
    await caseEvent(deps, actor, d.case_id, 'dispute', `اختلاف با «${OUTCOME_NAME[input.outcome]}» حل شد.`);
    for (const p of [fault, other]) await alert(deps, { partyId: p }, 'نتیجه اختلاف', `${OUTCOME_NAME[input.outcome]}: ${input.note.trim()}`, `/portal/cases/${d.case_id}`, `dispute-resolve:${d.id}:${p}`);
    if (input.outcome === 'termination') {
      const c = await getCaseRow(deps, d.case_id);
      if (c.status === 'active') await endCase(deps, actor, c.id, 'cancelled', `فسخ به حکم اختلاف: ${input.note.trim()}`);
    }
  });
}

async function releaseSuspense(deps: Deps, actor: Actor, d: DisputeRow, o: ObligationRow): Promise<void> {
  const held = await balance(deps, `suspense:${d.id}`);
  if (held === 0n) return;
  await postJournal(deps, actor, { dealId: d.deal_id, kind: 'suspense_release', memo: `پایان تعلیق اختلاف ${d.id}`, ref: `suspense-release:${d.id}`,
    lines: [{ account: `suspense:${d.id}`, amount: -Number(held) }, { account: `party:${o.obligor_party_id}`, amount: Number(held) }] });
}

async function reopen(deps: Deps, o: ObligationRow, due: string): Promise<void> {
  await deps.db.q.updateTable('obligations').set({ paused: 0, dispute_id: null, due_day: sql<string>`CASE WHEN state = 'accepted' THEN due_day ELSE ${due} END` }).where('id', '=', o.id).execute();
  await deps.db.q.updateTable('asset_shares').set({ status: 'provisional' }).where('deal_id', '=', o.deal_id).where('status', '=', 'blocked').execute();
}

async function addObligation(deps: Deps, dealId: number, x: { obligor: number; beneficiary: number; kind: string; title: string; due: string; value: number; approver: string }): Promise<number> {
  return idOf(await deps.db.q.insertInto('obligations').values({
    deal_id: dealId, leg_id: null, obligor_party_id: x.obligor, beneficiary_party_id: x.beneficiary, kind: x.kind, title: x.title, due_day: x.due, value_rials: x.value, approver_role: x.approver,
    evidence_hint: x.kind === 'payment' ? 'رسید واریز' : x.kind === 'transfer' ? 'سند یا قرارداد واگذاری' : 'عکس و صورت‌جلسه اصلاح', created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
}

/** Closes a resolved dispute once its corrective items are done. */
export async function closeDispute(deps: Deps, actor: Actor, disputeId: number): Promise<void> {
  requirePerm(actor, 'disputes.write');
  await deps.db.tx(async () => {
    const d = await getDispute(deps, disputeId);
    ensure(d.status === 'resolved', 'اول نتیجه اختلاف را ثبت کنید.', 'form');
    const open = await deps.db.q.selectFrom('obligations').select('id').where('deal_id', '=', d.deal_id).where('kind', '=', 'corrective').where('state', '<>', 'accepted').executeTakeFirst();
    if (open && d.outcome === 'settlement') throw new DomainError('تعهد اصلاحی هنوز تأیید نشده است.', 'form');
    await deps.db.q.updateTable('disputes').set({ status: 'closed', closed_at: nowIso(deps) }).where('id', '=', d.id).execute();
    await devent(deps, actor, d.id, 'close', 'پرونده اختلاف بسته شد.');
  });
}

function visible(actor: Actor, d: DisputeRow): void {
  if (actor.kind === 'party') {
    if (d.against_party_id !== actor.partyId && d.raised_by_party_id !== actor.partyId) throw new NotFound('اختلاف پیدا نشد.');
    return;
  }
  requirePerm(actor, 'cases.read');
}

/** Disputes in one status (or all), the nearest step deadline first. */
/** Obligations a staff member may open a dispute on by hand: unpaused, in an active case; with case and party names for the wizard. */
export async function disputeCandidates(deps: Deps, actor: Actor) {
  requirePerm(actor, 'disputes.write');
  return deps.db.q.selectFrom('obligations as o').innerJoin('deals as d', 'd.id', 'o.deal_id').innerJoin('cases as c', 'c.id', 'd.case_id')
    .innerJoin('parties as ob', 'ob.id', 'o.obligor_party_id').innerJoin('parties as be', 'be.id', 'o.beneficiary_party_id')
    .select(['o.id', 'o.title', 'o.kind', 'o.state', 'o.due_day as dueDay', 'o.value_rials as valueRials', 'c.id as caseId', 'c.number as caseNumber', 'c.title as caseTitle',
      'o.obligor_party_id as obligorPartyId', 'ob.name as obligorName', 'o.beneficiary_party_id as beneficiaryPartyId', 'be.name as beneficiaryName'])
    .where('o.paused', '=', 0).where('c.status', '=', 'active').orderBy('c.id', 'desc').orderBy('o.due_day').orderBy('o.id').limit(500).execute();
}

export async function listDisputes(deps: Deps, actor: Actor, status: 'open' | 'resolved' | 'closed' | 'all' = 'open') {
  requirePerm(actor, 'cases.read');
  let q = deps.db.q.selectFrom('disputes as d').innerJoin('cases as c', 'c.id', 'd.case_id').innerJoin('parties as a', 'a.id', 'd.against_party_id').leftJoin('parties as r', 'r.id', 'd.raised_by_party_id')
    .select(['d.id', 'd.case_id as caseId', 'c.number as caseNumber', 'c.title as caseTitle', 'd.step', 'd.step_due_day as stepDueDay', 'd.status', 'd.outcome', 'd.summary',
      'd.breach_count as breachCount', 'd.suspended_rials as suspendedRials', 'a.name as againstName', 'r.name as raisedByName', 'd.created_at as createdAt']);
  if (status !== 'all') q = q.where('d.status', '=', status);
  return q.orderBy('d.step_due_day').orderBy('d.id').execute();
}

/** One dispute with its obligation, ladder and parties. */
export async function showDispute(deps: Deps, actor: Actor, disputeId: number) {
  const q = deps.db.q;
  const d = await getDispute(deps, disputeId);
  visible(actor, d);
  const c = await getCaseRow(deps, d.case_id);
  const o = d.obligation_id
    ? await q.selectFrom('obligations').select(['id', 'title', 'value_rials', 'due_day', 'state', 'obligor_party_id', 'beneficiary_party_id']).where('id', '=', d.obligation_id).executeTakeFirst()
    : null;
  const names = await accountNames(deps);
  return {
    id: d.id, caseId: d.case_id, caseNumber: c.number, caseTitle: c.title, dealId: d.deal_id, step: d.step, stepName: STEP_NAME[d.step], stepDueDay: d.step_due_day, status: d.status, outcome: d.outcome,
    summary: d.summary, breachCount: d.breach_count, suspendedRials: d.suspended_rials, againstPartyId: d.against_party_id, againstName: names[`party:${d.against_party_id}`], raisedByName: d.raised_by_party_id ? names[`party:${d.raised_by_party_id}`] : null,
    faultPartyId: d.fault_party_id,
    obligation: o ? { id: o.id, title: o.title, valueRials: o.value_rials, dueDay: o.due_day, state: o.state, obligorPartyId: o.obligor_party_id, obligorName: names[`party:${o.obligor_party_id}`], beneficiaryPartyId: o.beneficiary_party_id, beneficiaryName: names[`party:${o.beneficiary_party_id}`] } : null,
    events: await q.selectFrom('dispute_events as e').leftJoin('users as u', 'u.id', 'e.actor_user_id').select(['e.kind', 'e.text', 'e.at', 'u.display_name as byName']).where('e.dispute_id', '=', d.id).orderBy('e.id').execute(),
    caseParties: await q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').select(['p.id as partyId', 'p.name', 'cp.side']).where('cp.case_id', '=', d.case_id).orderBy('cp.side').execute(),
    canWrite: actor.kind === 'staff' && actor.roles.some((r) => r === 'admin' || r === 'legal'),
  };
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** A printable evidence bundle (HTML) for the expert or arbitrator: contract fingerprint, legs, obligation, evidence, reviews, ladder, ledger. */
export async function evidenceBundle(deps: Deps, actor: Actor, disputeId: number): Promise<string> {
  requirePerm(actor, 'disputes.write');
  const q = deps.db.q;
  const d = await getDispute(deps, disputeId);
  const c = await getCaseRow(deps, d.case_id);
  await assertCaseVisible(deps, actor, c);
  const names = await accountNames(deps);
  const contract = await q.selectFrom('contracts').select(['version', 'sha256', 'status', 'signed_at', 'registration_code', 'body'])
    .where('deal_id', '=', d.deal_id).where('status', 'in', ['signed', 'registered']).orderBy('version', 'desc').limit(1).executeTakeFirst();
  const legs = await q.selectFrom('deal_legs').select(['title', 'kind', 'from_party_id', 'to_party_id', 'value_rials', 'due_day']).where('deal_id', '=', d.deal_id).orderBy('id').execute();
  const ev = d.obligation_id
    ? await q.selectFrom('evidence as e').leftJoin('documents as doc', 'doc.id', 'e.document_id').innerJoin('users as u', 'u.id', 'e.submitted_by')
      .select(['e.note', 'e.taken_at', 'e.lat', 'e.lng', 'e.created_at', 'doc.name', 'doc.sha256', 'u.display_name as by']).where('e.obligation_id', '=', d.obligation_id).orderBy('e.id').execute()
    : [];
  const reviews = d.obligation_id
    ? await q.selectFrom('obligation_reviews as r').innerJoin('users as u', 'u.id', 'r.by_user_id').select(['r.decision', 'r.note', 'r.at', 'u.display_name as by']).where('r.obligation_id', '=', d.obligation_id).orderBy('r.id').execute()
    : [];
  const events = await q.selectFrom('dispute_events').select(['text', 'at']).where('dispute_id', '=', d.id).orderBy('id').execute();
  await audit(deps, actor, 'dispute.bundle', 'dispute', d.id);
  const row = (cells: unknown[]) => `<tr>${cells.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`;
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>بسته مدارک اختلاف ${d.id}</title>
<style>body{font-family:Tahoma,sans-serif;margin:2rem;line-height:1.8}table{border-collapse:collapse;width:100%;margin:.5rem 0 1.5rem}td,th{border:1px solid #999;padding:.3rem .5rem;text-align:right;vertical-align:top}pre{white-space:pre-wrap;border:1px solid #ccc;padding:1rem}.ltr{direction:ltr;unicode-bidi:isolate}</style></head><body>
<h1>بسته مدارک اختلاف شماره ${d.id}</h1>
<p>پرونده ${esc(c.number)} — ${esc(c.title)}<br>تهیه‌شده در ${esc(showInstant(nowIso(deps)))} توسط ${esc(actor.name)}</p>
<h2>اختلاف</h2><table>${row(['شرح', d.summary])}${row(['طرف اختلاف', names[`party:${d.against_party_id}`]])}${row(['گام فعلی', `${d.step} — ${STEP_NAME[d.step]}`])}${row(['ارزش معلق', formatToman(d.suspended_rials)])}${row(['تعداد تخلف', d.breach_count])}${row(['وضعیت', d.status])}</table>
<h2>قرارداد</h2>${contract ? `<table>${row(['نسخه', contract.version])}${row(['وضعیت', contract.status])}${row(['امضا', contract.signed_at ? showInstant(contract.signed_at) : '—'])}${row(['ثبت دفترخانه', contract.registration_code ?? '—'])}<tr><td>اثر انگشت SHA-256</td><td class="ltr">${esc(contract.sha256)}</td></tr></table><pre>${esc(contract.body)}</pre>` : '<p>قرارداد امضاشده‌ای نیست.</p>'}
<h2>اقلام معامله</h2><table><tr><th>قلم</th><th>از</th><th>به</th><th>ارزش</th><th>سررسید</th></tr>${legs.map((l) => row([l.title, names[`party:${l.from_party_id}`], names[`party:${l.to_party_id}`], formatToman(l.value_rials), showDay(l.due_day)])).join('')}</table>
<h2>مدارک ارسالی</h2><table><tr><th>زمان ثبت</th><th>زمان عکس</th><th>موقعیت</th><th>فایل</th><th>اثر انگشت فایل</th><th>توضیح</th><th>فرستنده</th></tr>${ev.map((e) => `<tr><td>${esc(showInstant(e.created_at))}</td><td>${esc(e.taken_at ? showInstant(e.taken_at) : '—')}</td><td class="ltr">${e.lat != null ? `${e.lat.toFixed(5)}, ${e.lng!.toFixed(5)}` : '—'}</td><td>${esc(e.name ?? '—')}</td><td class="ltr">${esc(e.sha256 ?? '—')}</td><td>${esc(e.note ?? '')}</td><td>${esc(e.by)}</td></tr>`).join('')}</table>
<h2>بررسی‌ها</h2><table><tr><th>زمان</th><th>نتیجه</th><th>توضیح</th><th>بررسی‌کننده</th></tr>${reviews.map((r) => row([showInstant(r.at), r.decision === 'accept' ? 'تأیید' : 'رد', r.note ?? '', r.by])).join('')}</table>
<h2>مراحل اختلاف</h2><table>${events.map((e) => row([showInstant(e.at), e.text])).join('')}</table>
<h2>مانده دفتر کل معامله</h2><table>${(await dealBalances(deps, d.deal_id)).map((b) => row([names[b.account] ?? b.account, formatToman(b.rials)])).join('') || row(['همه حساب‌ها صفر است', ''])}</table>
</body></html>`;
}

registerInboxProvider(async (deps, actor) => {
  if (!actor.roles.includes('admin') && !actor.roles.includes('legal')) return [];
  const t = today(deps);
  const rows = await deps.db.q.selectFrom('disputes as d').innerJoin('cases as c', 'c.id', 'd.case_id').select(['d.id', 'd.step', 'd.step_due_day', 'c.number'])
    .where('d.status', '=', 'open').orderBy('d.step_due_day').execute();
  return rows.map((d) => ({ kind: 'dispute', title: `اختلاف ${d.id} — ${d.number}`, because: `گام «${STEP_NAME[d.step]}» تا ${showDay(d.step_due_day)}`, link: `/disputes/${d.id}`, dueDay: d.step_due_day, urgency: d.step_due_day < t ? 0 : 1 }));
});

registerScheduler(async (deps) => {
  const t = today(deps);
  const late = await deps.db.q.selectFrom('disputes').select(['id', 'step']).where('status', '=', 'open').where('step_due_day', '<', t).orderBy('id').execute();
  for (const d of late) {
    await alert(deps, { role: 'legal' }, 'مهلت گام اختلاف گذشت', `اختلاف ${d.id} — گام «${STEP_NAME[d.step]}»`, `/disputes/${d.id}`, `dispute-late:${d.id}:${d.step}`);
  }
});
