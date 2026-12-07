/**
 * Disputes: a five-step ladder (formal notice 7 days → mediation 14 → independent expert 21 → arbitration 60 → enforcement 30),
 * with the disputed obligation paused, its value frozen, the faulting party's share release blocked, a repeat breach jumping one step,
 * four outcomes (corrective settlement, compensation, replacement of the supplier, termination), a penalty on the faulting party's score
 * and an evidence bundle for the expert or arbitrator.
 *
 * Rules: opening a dispute pauses the obligation and marks the case; an already-accepted obligation moves its value into suspense:<id>;
 * every step has a due day and a written note; resolution writes its own ledger journals (never edits old ones);
 * compensation is booked as an adjustment plus a payment obligation from the faulting party, so the deal's ledger still nets to zero.
 * Never: deletes a dispute event; releases a blocked share before resolution.
 */
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { joinCase, assertCaseVisible, caseEvent, endCase, getCaseRow } from '../board/cases.ts';
import { registerInboxProvider } from '../board/inbox.ts';
import { getDeal } from '../deals/deals.ts';
import { getObligation, recomputeRelease, type ObligationRow } from '../execution/obligations.ts';
import { postJournal, dealBalances, accountNames } from '../ledger/ledger.ts';
import { penalize } from '../qualification/qualification.ts';
import { commitShare } from '../projects/projects.ts';
import { alert } from '../alerts.ts';
import { registerScheduler } from '../../worker/worker.ts';
import { addDays, showDay, showInstant } from '../../../../shared/time.ts';
import { formatToman, isValidRials } from '../../../../shared/money.ts';

export const STEP_DAYS: Record<number, number> = { 1: 7, 2: 14, 3: 21, 4: 60, 5: 30 };
export const STEP_NAME: Record<number, string> = { 1: 'اخطار رسمی', 2: 'مذاکره با میانجی‌گری', 3: 'کارشناسی مستقل', 4: 'داوری', 5: 'اجرا' };
export const OUTCOME_NAME: Record<string, string> = { settlement: 'توافق اصلاحی', compensation: 'جبران یا تعدیل ارزش', replacement: 'جایگزینی تأمین‌کننده', termination: 'فسخ و استرداد' };
const PENALTY: Record<string, number> = { settlement: 5, compensation: 8, replacement: 15, termination: 25 };

interface DisputeRow { id: number; org_id: number; case_id: number; deal_id: number; leg_id: number | null; obligation_id: number | null; raised_by_party_id: number | null; against_party_id: number; kind: string; step: number; step_due_day: string; status: 'open' | 'resolved' | 'closed'; outcome: string | null; fault_party_id: number | null; summary: string; suspended_rials: number; breach_count: number; created_at: string; resolved_at: string | null; closed_at: string | null }

async function getDispute(deps: Deps, orgId: number, id: number): Promise<DisputeRow> {
  const d = await deps.db.get<DisputeRow>('SELECT * FROM disputes WHERE id = ? AND org_id = ?', id, orgId);
  if (!d) throw new NotFound('اختلاف پیدا نشد.');
  return d;
}

async function devent(deps: Deps, actor: Actor | null, disputeId: number, kind: string, text: string): Promise<void> {
  await deps.db.run('INSERT INTO dispute_events (dispute_id, kind, text, actor_user_id, at) VALUES (?, ?, ?, ?, ?)', disputeId, kind, text, actor?.userId ?? null, nowIso(deps));
}

/** Opens a dispute on an obligation: staff (legal) or a party of the obligation from the portal. */
export async function openDispute(deps: Deps, actor: Actor, obligationId: number, input: { summary: string; againstPartyId?: number }): Promise<number> {
  ensure(input.summary?.trim(), 'شرح اختلاف را بنویسید.', 'summary');
  return await deps.db.tx(async () => {
      const o = await getObligation(deps, actor.orgId, obligationId);
      if (actor.kind === 'party') {
        if (o.obligor_party_id !== actor.partyId && o.beneficiary_party_id !== actor.partyId) throw new NotFound('تعهد پیدا نشد.');
      } else requirePerm(actor, 'disputes.write');
      ensure(!o.paused, 'برای این تعهد اختلاف باز است.', 'form');
      const deal = await getDeal(deps, actor.orgId, o.deal_id);
      const against = input.againstPartyId ?? (actor.kind === 'party' ? (o.obligor_party_id === actor.partyId ? o.beneficiary_party_id : o.obligor_party_id) : o.obligor_party_id);
      ensure(against === o.obligor_party_id || against === o.beneficiary_party_id, 'طرف اختلاف باید یکی از دو طرف تعهد باشد.', 'againstPartyId');
      const raisedBy = actor.kind === 'party' ? actor.partyId : (against === o.obligor_party_id ? o.beneficiary_party_id : o.obligor_party_id);
      const id = (await deps.db.run(
            `INSERT INTO disputes (org_id, case_id, deal_id, leg_id, obligation_id, raised_by_party_id, against_party_id, kind, step, step_due_day, summary, suspended_rials, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
            actor.orgId, deal.case_id, deal.id, o.leg_id, o.id, raisedBy, against, o.kind, addDays(today(deps), STEP_DAYS[1]!), input.summary.trim(), o.value_rials, nowIso(deps),
          )).id;
      await deps.db.run('UPDATE obligations SET paused = 1, dispute_id = ? WHERE id = ?', id, o.id);
      await deps.db.run('UPDATE cases SET disputed = 1 WHERE id = ?', deal.case_id);
      await deps.db.run("UPDATE asset_shares SET status = 'blocked' WHERE deal_id = ? AND party_id = ? AND status = 'provisional'", deal.id, against);
      if (o.state === 'accepted' && o.value_rials > 0) {
        await postJournal(deps, actor, { orgId: actor.orgId, dealId: deal.id, kind: 'suspense', memo: `تعلیق ارزش «${o.title}» به خاطر اختلاف`, ref: `suspense:${id}`,
                    lines: [{ account: `party:${o.obligor_party_id}`, amount: -o.value_rials }, { account: `suspense:${id}`, amount: o.value_rials }] });
      }
      await devent(deps, actor, id, 'open', `اختلاف ثبت شد: ${input.summary.trim()} — گام ۱ (${STEP_NAME[1]}) تا ${showDay(addDays(today(deps), STEP_DAYS[1]!))}`);
      await caseEvent(deps, actor, deal.case_id, 'dispute', `اختلاف بر سر «${o.title}» ثبت شد.`);
      await audit(deps, actor, 'dispute.open', 'dispute', id);
      await alert(deps, actor.orgId, { partyId: against }, 'اخطار رسمی درباره تعهد شما', `«${o.title}»: ${input.summary.trim()} — مهلت پاسخ ${STEP_DAYS[1]!.toLocaleString('fa-IR')} روز`, `/portal/cases/${deal.case_id}`, `dispute:${id}:1`);
      await alert(deps, actor.orgId, { role: 'legal' }, 'اختلاف تازه', `«${o.title}» — ${input.summary.trim()}`, `/disputes/${id}`, `dispute-staff:${id}`);
      return id;
    });
}

/** Moves a dispute to the next step with a note. */
export async function escalate(deps: Deps, actor: Actor, disputeId: number, note: string): Promise<number> {
  requirePerm(actor, 'disputes.write');
  ensure(note?.trim(), 'نتیجه گام فعلی و دلیل رفتن به گام بعد را بنویسید.', 'note');
  return await deps.db.tx(async () => {
      const d = await getDispute(deps, actor.orgId, disputeId);
      ensure(d.status === 'open', 'این اختلاف بسته است.', 'form');
      ensure(d.step < 5, 'این آخرین گام است؛ اختلاف را با یکی از نتیجه‌ها ببندید.', 'form');
      const step = d.step + 1;
      await deps.db.run('UPDATE disputes SET step = ?, step_due_day = ? WHERE id = ?', step, addDays(today(deps), STEP_DAYS[step]!), d.id);
      await devent(deps, actor, d.id, 'escalate', `گام ${step.toLocaleString('fa-IR')} (${STEP_NAME[step]}): ${note.trim()}`);
      await alert(deps, actor.orgId, { partyId: d.against_party_id }, `اختلاف به گام «${STEP_NAME[step]}» رفت`, note.trim(), `/portal/cases/${d.case_id}`, `dispute:${d.id}:${step}`);
      return step;
    });
}

/** A repeat breach during a dispute: counted, and the dispute jumps one step. */
export async function recordBreach(deps: Deps, actor: Actor, disputeId: number, note: string): Promise<number> {
  requirePerm(actor, 'disputes.write');
  ensure(note?.trim(), 'تخلف تازه را شرح دهید.', 'note');
  return await deps.db.tx(async () => {
      const d = await getDispute(deps, actor.orgId, disputeId);
      ensure(d.status === 'open', 'این اختلاف بسته است.', 'form');
      const step = Math.min(5, d.step + 1);
      await deps.db.run('UPDATE disputes SET breach_count = breach_count + 1, step = ?, step_due_day = ? WHERE id = ?', step, addDays(today(deps), STEP_DAYS[step]!), d.id);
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
        const d = await getDispute(deps, actor.orgId, disputeId);
        ensure(d.status === 'open', 'این اختلاف بسته است.', 'form');
        const o = d.obligation_id ? (await getObligation(deps, actor.orgId, d.obligation_id)) : null;
        ensure(o, 'تعهد این اختلاف پیدا نشد.', 'form');
        const fault = input.faultPartyId ?? d.against_party_id;
        ensure(fault === o!.obligor_party_id || fault === o!.beneficiary_party_id, 'مقصر باید یکی از دو طرف تعهد باشد.', 'faultPartyId');
        const other = fault === o!.obligor_party_id ? o!.beneficiary_party_id : o!.obligor_party_id;
        const due = input.newDueDay ?? addDays(today(deps), 14);
        ensure(/^\d{4}-\d{2}-\d{2}$/.test(due), 'تاریخ مهلت تازه را درست بنویسید.', 'newDueDay');
        const now = nowIso(deps);
        await releaseSuspense(deps, actor, d, o!);

        if (input.outcome === 'settlement') {
          await reopen(deps, o!, due);
          if (input.correctiveTitle?.trim()) await addObligation(deps, o!, { obligor: fault, beneficiary: other, kind: 'corrective', title: input.correctiveTitle.trim(), due, value: 0, approver: o!.approver_role });
        } else if (input.outcome === 'compensation') {
          const x = input.compensationRials ?? 0;
          ensure(isValidRials(x) && x > 0, 'مبلغ جبران را وارد کنید.', 'compensationRials');
          await reopen(deps, o!, due);
          await postJournal(deps, actor, { orgId: actor.orgId, dealId: d.deal_id, kind: 'adjustment', memo: `جبران خسارت به حکم اختلاف ${d.id}`, ref: `compensation:${d.id}`,
                        lines: [{ account: `party:${fault}`, amount: -x }, { account: `party:${other}`, amount: x }] });
          await addObligation(deps, o!, { obligor: fault, beneficiary: other, kind: 'payment', title: `پرداخت جبران خسارت اختلاف شماره ${d.id}`, due, value: x, approver: 'finance' });
        } else if (input.outcome === 'replacement') {
          ensure(input.replacementPartyId && input.replacementPartyId !== fault, 'تأمین‌کننده جایگزین را انتخاب کنید.', 'replacementPartyId');
          ensure(fault === o!.obligor_party_id, 'جایگزینی فقط برای طرفی است که باید تحویل می‌داد.', 'outcome');
          const rp = input.replacementPartyId!;
          if (!(await deps.db.get('SELECT 1 FROM parties WHERE id = ? AND org_id = ?', rp, actor.orgId))) throw new NotFound('طرف جایگزین پیدا نشد.');
          if (!(await deps.db.get('SELECT 1 FROM case_parties WHERE case_id = ? AND party_id = ?', d.case_id, rp))) await joinCase(deps, actor, d.case_id, rp, 'supplier');
          const openOnes = await deps.db.all<ObligationRow>("SELECT * FROM obligations WHERE deal_id = ? AND obligor_party_id = ? AND state <> 'accepted'", d.deal_id, fault);
          for (const x of openOnes) await deps.db.run("UPDATE obligations SET obligor_party_id = ?, state = 'open', paused = 0, dispute_id = NULL, due_day = ? WHERE id = ?", rp, due, x.id);
          // the faulting supplier keeps only the share it already earned; the rest goes to the replacement
          for (const s of (await deps.db.all<{ id: number; asset_id: number; share_bp: number; released_bp: number }>("SELECT id, asset_id, share_bp, released_bp FROM asset_shares WHERE deal_id = ? AND party_id = ? AND status IN ('provisional', 'blocked')", d.deal_id, fault))) {
            const rest = s.share_bp - s.released_bp;
            if (s.released_bp > 0) await deps.db.run("UPDATE asset_shares SET share_bp = released_bp, status = 'provisional' WHERE id = ?", s.id);
            else await deps.db.run("UPDATE asset_shares SET status = 'cancelled' WHERE id = ?", s.id);
            if (rest > 0) await commitShare(deps, actor.orgId, { assetId: s.asset_id, partyId: rp, shareBp: rest, dealId: d.deal_id });
          }
          // the transfer still owed to the faulting supplier is split: what it already delivered stays its own, the rest goes to the replacement
          const delivered = (await deps.db.get<{ v: number }>("SELECT COALESCE(SUM(value_rials), 0) v FROM obligations WHERE deal_id = ? AND obligor_party_id = ? AND state = 'accepted' AND kind <> 'transfer'", d.deal_id, fault))!.v;
          let keep = delivered;
          for (const t of (await deps.db.all<ObligationRow>("SELECT * FROM obligations WHERE deal_id = ? AND beneficiary_party_id = ? AND kind = 'transfer' AND state <> 'accepted'", d.deal_id, fault))) {
            const k = Math.min(keep, t.value_rials);
            keep -= k;
            await deps.db.run('UPDATE obligations SET beneficiary_party_id = ?, value_rials = ? WHERE id = ?', rp, t.value_rials - k, t.id);
            if (k > 0) await addObligation(deps, t, { obligor: t.obligor_party_id, beneficiary: fault, kind: 'transfer', title: `انتقال سهم کسب‌شده به ${(await accountNames(deps, actor.orgId))[`party:${fault}`]}`, due, value: k, approver: 'legal' });
          }
          await deps.db.run("UPDATE obligations SET beneficiary_party_id = ? WHERE deal_id = ? AND beneficiary_party_id = ? AND state <> 'accepted' AND kind <> 'transfer'", rp, d.deal_id, fault);
          await caseEvent(deps, actor, d.case_id, 'dispute', 'تأمین‌کننده جایگزین شد؛ الحاقیه قرارداد را تنظیم کنید.');
        } else {
          // termination: open obligations end, unearned shares go back, the faulting party's guarantees are seized
          await deps.db.run("UPDATE asset_shares SET share_bp = released_bp, status = 'provisional' WHERE deal_id = ? AND status IN ('provisional', 'blocked') AND released_bp > 0", d.deal_id);
          await deps.db.run("UPDATE asset_shares SET status = 'cancelled' WHERE deal_id = ? AND status IN ('provisional', 'blocked') AND released_bp = 0", d.deal_id);
          for (const a of (await deps.db.all<{ id: number }>('SELECT DISTINCT asset_id id FROM asset_shares WHERE deal_id = ?', d.deal_id))) {
            if (!(await deps.db.get("SELECT 1 FROM asset_shares WHERE asset_id = ? AND status IN ('provisional', 'final', 'blocked')", a.id))) await deps.db.run("UPDATE assets SET status = 'free' WHERE id = ?", a.id);
          }
          await deps.db.run("UPDATE guarantees SET status = 'seized' WHERE deal_id = ? AND party_id = ? AND status = 'held'", d.deal_id, fault);
          await deps.db.run("UPDATE guarantees SET status = 'released' WHERE deal_id = ? AND party_id <> ? AND status = 'held'", d.deal_id, fault);
          await deps.db.run("UPDATE deals SET status = 'cancelled' WHERE id = ?", d.deal_id);
          await deps.db.run('UPDATE obligations SET paused = 0 WHERE deal_id = ?', d.deal_id);
        }

        await deps.db.run('UPDATE disputes SET status = ?, outcome = ?, fault_party_id = ?, resolved_at = ? WHERE id = ?', 'resolved', input.outcome, fault, now, d.id);
        await devent(deps, actor, d.id, 'resolve', `نتیجه: ${OUTCOME_NAME[input.outcome]} — ${input.note.trim()}`);
        await penalize(deps, actor, actor.orgId, fault, PENALTY[input.outcome]!, `اختلاف ${d.id}: ${OUTCOME_NAME[input.outcome]}`);
        if (input.outcome !== 'termination') await recomputeRelease(deps, d.deal_id);
        if (!(await deps.db.get("SELECT 1 FROM disputes WHERE case_id = ? AND status = 'open'", d.case_id))) await deps.db.run('UPDATE cases SET disputed = 0 WHERE id = ?', d.case_id);
        await audit(deps, actor, 'dispute.resolve', 'dispute', d.id, { outcome: input.outcome });
        await caseEvent(deps, actor, d.case_id, 'dispute', `اختلاف با «${OUTCOME_NAME[input.outcome]}» حل شد.`);
        for (const p of [fault, other]) await alert(deps, actor.orgId, { partyId: p }, 'نتیجه اختلاف', `${OUTCOME_NAME[input.outcome]}: ${input.note.trim()}`, `/portal/cases/${d.case_id}`, `dispute-resolve:${d.id}:${p}`);
        if (input.outcome === 'termination') {
          const c = await getCaseRow(deps, actor.orgId, d.case_id);
          if (c.status === 'active') await endCase(deps, actor, c.id, 'cancelled', `فسخ به حکم اختلاف: ${input.note.trim()}`);
        }
      });
}

async function releaseSuspense(deps: Deps, actor: Actor, d: DisputeRow, o: ObligationRow): Promise<void> {
  const held = await deps.db.sumBig("SELECT COALESCE(SUM(amount_rials), 0) FROM postings WHERE org_id = ? AND account = ?", d.org_id, `suspense:${d.id}`);
  if (held === 0n) return;
  await postJournal(deps, actor, { orgId: d.org_id, dealId: d.deal_id, kind: 'suspense_release', memo: `پایان تعلیق اختلاف ${d.id}`, ref: `suspense-release:${d.id}`,
        lines: [{ account: `suspense:${d.id}`, amount: -Number(held) }, { account: `party:${o.obligor_party_id}`, amount: Number(held) }] });
}

async function reopen(deps: Deps, o: ObligationRow, due: string): Promise<void> {
  await deps.db.run(`UPDATE obligations SET paused = 0, dispute_id = NULL, due_day = CASE WHEN state = 'accepted' THEN due_day ELSE ? END WHERE id = ?`, due, o.id);
  await deps.db.run("UPDATE asset_shares SET status = 'provisional' WHERE deal_id = ? AND status = 'blocked'", o.deal_id);
}

async function addObligation(deps: Deps, o: Pick<ObligationRow, 'org_id' | 'deal_id'>, x: { obligor: number; beneficiary: number; kind: string; title: string; due: string; value: number; approver: string }): Promise<number> {
  return (await deps.db.run(
      'INSERT INTO obligations (org_id, deal_id, leg_id, obligor_party_id, beneficiary_party_id, kind, title, due_day, value_rials, approver_role, evidence_hint, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      o.org_id, o.deal_id, x.obligor, x.beneficiary, x.kind, x.title, x.due, x.value, x.approver, x.kind === 'payment' ? 'رسید واریز' : x.kind === 'transfer' ? 'سند یا قرارداد واگذاری' : 'عکس و صورت‌جلسه اصلاح', nowIso(deps),
    )).id;
}

/** Closes a resolved dispute once its corrective items are done. */
export async function closeDispute(deps: Deps, actor: Actor, disputeId: number): Promise<void> {
  requirePerm(actor, 'disputes.write');
  await deps.db.tx(async () => {
        const d = await getDispute(deps, actor.orgId, disputeId);
        ensure(d.status === 'resolved', 'اول نتیجه اختلاف را ثبت کنید.', 'form');
        const open = (await deps.db.get<{ n: number }>("SELECT COUNT(*) n FROM obligations WHERE deal_id = ? AND kind IN ('corrective') AND state <> 'accepted'", d.deal_id))!.n;
        if (open && d.outcome === 'settlement') throw new DomainError('تعهد اصلاحی هنوز تأیید نشده است.', 'form');
        await deps.db.run("UPDATE disputes SET status = 'closed', closed_at = ? WHERE id = ?", nowIso(deps), d.id);
        await devent(deps, actor, d.id, 'close', 'پرونده اختلاف بسته شد.');
      });
}

function visible(deps: Deps, actor: Actor, d: DisputeRow): void {
  if (actor.kind === 'party') {
    if (d.against_party_id !== actor.partyId && d.raised_by_party_id !== actor.partyId) throw new NotFound('اختلاف پیدا نشد.');
    return;
  }
  requirePerm(actor, 'cases.read');
}

export async function listDisputes(deps: Deps, actor: Actor, status: 'open' | 'resolved' | 'closed' | 'all' = 'open') {
  requirePerm(actor, 'cases.read');
  return await deps.db.all(
      `SELECT d.id, d.case_id caseId, c.number caseNumber, c.title caseTitle, d.step, d.step_due_day stepDueDay, d.status, d.outcome, d.summary, d.breach_count breachCount, d.suspended_rials suspendedRials,
       a.name againstName, r.name raisedByName, d.created_at createdAt
     FROM disputes d JOIN cases c ON c.id = d.case_id JOIN parties a ON a.id = d.against_party_id LEFT JOIN parties r ON r.id = d.raised_by_party_id
     WHERE d.org_id = ? AND (? = 'all' OR d.status = ?) ORDER BY d.step_due_day`, actor.orgId, status, status,
    );
}

export async function showDispute(deps: Deps, actor: Actor, disputeId: number) {
  const d = await getDispute(deps, actor.orgId, disputeId);
  visible(deps, actor, d);
  const c = await getCaseRow(deps, actor.orgId, d.case_id);
  const o = d.obligation_id ? (await deps.db.get<{ id: number; title: string; value_rials: number; due_day: string; state: string; obligor_party_id: number; beneficiary_party_id: number }>('SELECT id, title, value_rials, due_day, state, obligor_party_id, beneficiary_party_id FROM obligations WHERE id = ?', d.obligation_id)) : null;
  const names = await accountNames(deps, actor.orgId);
  return {
    id: d.id, caseId: d.case_id, caseNumber: c.number, caseTitle: c.title, dealId: d.deal_id, step: d.step, stepName: STEP_NAME[d.step], stepDueDay: d.step_due_day, status: d.status, outcome: d.outcome,
    summary: d.summary, breachCount: d.breach_count, suspendedRials: d.suspended_rials, againstPartyId: d.against_party_id, againstName: names[`party:${d.against_party_id}`], raisedByName: d.raised_by_party_id ? names[`party:${d.raised_by_party_id}`] : null,
    faultPartyId: d.fault_party_id,
    obligation: o ? { id: o.id, title: o.title, valueRials: o.value_rials, dueDay: o.due_day, state: o.state, obligorPartyId: o.obligor_party_id, obligorName: names[`party:${o.obligor_party_id}`], beneficiaryPartyId: o.beneficiary_party_id, beneficiaryName: names[`party:${o.beneficiary_party_id}`] } : null,
    events: await deps.db.all('SELECT e.kind, e.text, e.at, u.display_name byName FROM dispute_events e LEFT JOIN users u ON u.id = e.actor_user_id WHERE e.dispute_id = ? ORDER BY e.id', d.id),
    caseParties: await deps.db.all('SELECT p.id partyId, p.name, cp.side FROM case_parties cp JOIN parties p ON p.id = cp.party_id WHERE cp.case_id = ?', d.case_id),
    canWrite: actor.kind === 'staff' && actor.roles.some((r) => r === 'admin' || r === 'legal'),
  };
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** A printable evidence bundle (HTML) for the expert or arbitrator: contract fingerprint, legs, obligation, evidence, reviews, ladder, ledger. */
export async function evidenceBundle(deps: Deps, actor: Actor, disputeId: number): Promise<string> {
  requirePerm(actor, 'disputes.write');
  const d = await getDispute(deps, actor.orgId, disputeId);
  const c = await getCaseRow(deps, actor.orgId, d.case_id);
  await assertCaseVisible(deps, actor, c);
  const names = await accountNames(deps, actor.orgId);
  const contract = await deps.db.get<{ version: number; sha256: string; status: string; signed_at: string | null; registration_code: string | null; body: string }>("SELECT version, sha256, status, signed_at, registration_code, body FROM contracts WHERE deal_id = ? AND status IN ('signed', 'registered') ORDER BY version DESC LIMIT 1", d.deal_id);
  const legs = await deps.db.all<{ title: string; kind: string; from_party_id: number; to_party_id: number; value_rials: number; due_day: string | null }>('SELECT title, kind, from_party_id, to_party_id, value_rials, due_day FROM deal_legs WHERE deal_id = ?', d.deal_id);
  const ev = d.obligation_id ? (await deps.db.all<{ note: string | null; taken_at: string | null; lat: number | null; lng: number | null; created_at: string; name: string | null; sha256: string | null; by: string }>(
      'SELECT e.note, e.taken_at, e.lat, e.lng, e.created_at, doc.name, doc.sha256, u.display_name "by" FROM evidence e LEFT JOIN documents doc ON doc.id = e.document_id JOIN users u ON u.id = e.submitted_by WHERE e.obligation_id = ? ORDER BY e.id', d.obligation_id)) : [];
  const reviews = d.obligation_id ? (await deps.db.all<{ decision: string; note: string | null; at: string; by: string }>('SELECT r.decision, r.note, r.at, u.display_name "by" FROM obligation_reviews r JOIN users u ON u.id = r.by_user_id WHERE r.obligation_id = ? ORDER BY r.id', d.obligation_id)) : [];
  const events = await deps.db.all<{ text: string; at: string }>('SELECT text, at FROM dispute_events WHERE dispute_id = ? ORDER BY id', d.id);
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
<h2>مانده دفتر کل معامله</h2><table>${(await dealBalances(deps, actor.orgId, d.deal_id)).map((b) => row([names[b.account] ?? b.account, formatToman(b.rials)])).join('') || row(['همه حساب‌ها صفر است', ''])}</table>
</body></html>`;
}

registerInboxProvider(async (deps, actor) => {
  if (!actor.roles.includes('admin') && !actor.roles.includes('legal')) return [];
  const t = today(deps);
  return (await deps.db.all<{ id: number; step: number; step_due_day: string; number: string }>("SELECT d.id, d.step, d.step_due_day, c.number FROM disputes d JOIN cases c ON c.id = d.case_id WHERE d.org_id = ? AND d.status = 'open' ORDER BY d.step_due_day", actor.orgId))
    .map((d) => ({ kind: 'dispute', title: `اختلاف ${d.id} — ${d.number}`, because: `گام «${STEP_NAME[d.step]}» تا ${showDay(d.step_due_day)}`, link: `/disputes/${d.id}`, dueDay: d.step_due_day, urgency: d.step_due_day < t ? 0 : 1 }));
});

registerScheduler(async (deps) => {
  const t = today(deps);
  for (const d of (await deps.db.all<DisputeRow>("SELECT * FROM disputes WHERE status = 'open' AND step_due_day < ?", t))) {
    await alert(deps, d.org_id, { role: 'legal' }, 'مهلت گام اختلاف گذشت', `اختلاف ${d.id} — گام «${STEP_NAME[d.step]}»`, `/disputes/${d.id}`, `dispute-late:${d.id}:${d.step}`);
  }
});
