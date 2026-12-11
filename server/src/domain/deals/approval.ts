/**
 * Approving an agreement's amount and terms (decision 0041): the pricing expert («کارشناس قیمت‌گذاری»), the case expert or an admin
 * approves a balanced deal at the end of the «معامله» step, and the agreement moves straight on to «قرارداد و تضامین». There is no
 * risk committee and no separate approval stage any more; going back to the terms reopens the deal for changes.
 *
 * Rules: only a balanced draft deal is approved; the approval is a committee_decisions row marked «appraiser»; reopening is refused once
 * a contract is signed (then an amendment is the way); draft contracts of a reopened deal are voided.
 * Never: approves an unbalanced deal; reopens a deal with a signed contract.
 */
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure } from '../../lib/errors.ts';
import { caseEvent, getCaseRow, moveOnIfReady, onBackTo, onEnterStage, registerSkipRule, sendBack, endCase, type CaseRow } from '../board/cases.ts';
import { dealBalance, dealOfCase, getDeal } from './deals.ts';
import { limitBreaches } from '../qualification/qualification.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { sql } from 'kysely';

const LIMIT_KEY = 'committee_limit_rials';

/** The deal value under which the committee is not needed (0 = always needed). */
export async function committeeLimit(deps: Deps): Promise<number> {
  const r = await deps.db.q.selectFrom('app_settings').select('v').where('k', '=', LIMIT_KEY).executeTakeFirst();
  return Number(r?.v ?? 0) || 0;
}

/** Sets the committee limit (settings.write; audited). */
export async function setCommitteeLimit(deps: Deps, actor: Actor, rials: number): Promise<void> {
  requirePerm(actor, 'settings.write');
  ensure(isValidRials(rials) && rials >= 0, 'سقف را درست وارد کنید.', 'limitRials');
  const row = { v: String(rials), updated_at: nowIso(deps) };
  await deps.db.q.insertInto('app_settings').values({ k: LIMIT_KEY, ...row }).onDuplicateKeyUpdate(row).execute();
  await audit(deps, actor, 'settings.committee_limit', 'settings', 0, { rials });
}

/** A deal's size: the most any one party gives in it. */
export async function dealSize(deps: Deps, dealId: number): Promise<number> {
  const r = await deps.db.q.selectFrom('deal_legs').select(['from_party_id', sql<string>`CAST(SUM(value_rials) AS CHAR)`.as('s')]).where('deal_id', '=', dealId).groupBy('from_party_id').execute();
  return Math.max(0, ...r.map((x) => Number(x.s)));
}

/** Whether the agreement is below the committee limit: balanced, small enough, nobody above its own limit. */
export async function belowCommitteeLimit(deps: Deps, c: CaseRow): Promise<boolean> {
  const limit = await committeeLimit(deps);
  if (limit <= 0) return false;
  const d = await dealOfCase(deps, c.id);
  if (!d || d.status !== 'draft') return false;
  if (!(await dealBalance(deps, d.id)).balanced) return false;
  if ((await dealSize(deps, d.id)) > limit) return false;
  return (await limitBreaches(deps, d.id)).length === 0;
}

/** Who must approve: nobody (automatic), the commercial manager, or the committee. */
export async function approverOf(deps: Deps, c: CaseRow): Promise<'automatic' | 'commercial' | 'committee'> {
  if (!(await belowCommitteeLimit(deps, c))) return 'committee';
  return c.kind === 'purchase' ? 'commercial' : 'automatic';
}

// the approval stage is passed for a barter below the limit; the deal is then approved automatically on entering the contract stage
registerSkipRule('approval_not_needed', async () => true);

onEnterStage('contract', async (deps, actor, c) => {
  const d = await dealOfCase(deps, c.id);
  if (!d || d.status !== 'draft') return;
  if (!(await dealBalance(deps, d.id)).balanced) throw new DomainError('معامله تراز نیست و تأیید نمی‌شود.', 'form');
  const limit = await committeeLimit(deps);
  await deps.db.q.insertInto('committee_decisions').values({
    case_id: c.id, deal_id: d.id, decision: 'approve', automatic: 1, by_role: 'automatic', decided_by: actor.userId, at: nowIso(deps),
    conditions: `تأیید خودکار: ارزش زیر سقف کمیته (${(limit / 10).toLocaleString('fa-IR')} تومان) است.`,
  }).execute();
  await deps.db.q.updateTable('deals').set({ status: 'approved' }).where('id', '=', d.id).execute();
  await audit(deps, actor, 'committee.auto_approve', 'deal', d.id);
  await caseEvent(deps, actor, c.id, 'committee', 'توافق زیر سقف کمیته بود و خودکار تأیید شد.');
});

/** The commercial manager's decision on a cash purchase below the committee limit. */
export async function approvePurchase(deps: Deps, actor: Actor, caseId: number, input: { decision: 'approve' | 'revise' | 'reject'; note?: string }): Promise<void> {
  requirePerm(actor, 'purchases.approve');
  ensure(['approve', 'revise', 'reject'].includes(input.decision), 'تصمیم را انتخاب کنید.', 'decision');
  const note = input.note?.trim() || null;
  if (input.decision !== 'approve') ensure(note, input.decision === 'revise' ? 'بنویسید چه چیزی باید اصلاح شود.' : 'دلیل رد را بنویسید.', 'note');
  await deps.db.tx(async () => {
    const c = await getCaseRow(deps, caseId);
    ensure(c.status === 'active' && c.stage_key === 'approval', 'این توافق در مرحلهٔ «تأیید» نیست.', 'decision');
    ensure((await approverOf(deps, c)) === 'commercial', 'این توافق را کمیته تأیید می‌کند، نه مدیر بازرگانی.', 'decision');
    ensure(c.owner_user_id !== actor.userId, 'کارشناس همین خرید آن را تأیید نمی‌کند؛ نفر دوم لازم است.', 'decision');
    const d = (await dealOfCase(deps, c.id))!;
    await deps.db.q.insertInto('committee_decisions').values({ case_id: c.id, deal_id: d.id, decision: input.decision, conditions: note, decided_by: actor.userId, by_role: 'commercial', at: nowIso(deps) }).execute();
    await audit(deps, actor, `purchase.${input.decision}`, 'deal', d.id);
    if (input.decision === 'approve') {
      await deps.db.q.updateTable('deals').set({ status: 'approved' }).where('id', '=', (await getDeal(deps, d.id)).id).execute();
      await caseEvent(deps, actor, c.id, 'committee', `مدیر بازرگانی خرید را تأیید کرد${note ? `؛ ${note}` : ''}.`);
      await moveOnIfReady(deps, actor, c.id, 'approval');
    } else if (input.decision === 'revise') {
      await sendBack(deps, actor, c.id, 'terms', `مدیر بازرگانی اصلاح خواست: ${note}`);
    } else {
      await endCase(deps, actor, c.id, 'rejected', `مدیر بازرگانی رد کرد: ${note}`);
    }
  });
}

/** Approves the amount and terms of a balanced deal and moves the agreement on to its contract (0041). */
export async function approveTerms(deps: Deps, actor: Actor, caseId: number, note?: string): Promise<void> {
  requirePerm(actor, 'valuation.write');
  await deps.db.tx(async () => {
    const c = await getCaseRow(deps, caseId);
    ensure(c.status === 'active' && c.stage_key === 'terms', 'این توافق در گام «معامله» نیست.', 'form');
    const d = await dealOfCase(deps, c.id);
    ensure(d, 'هنوز معامله‌ای ساخته نشده است.', 'form');
    ensure(d!.status === 'draft', 'مبلغ و مفاد قبلاً تأیید شده است.', 'form');
    const b = await dealBalance(deps, d!.id);
    ensure(b.parties.length >= 2 && b.balanced, 'معامله تراز نیست؛ اول فرق را پوشش دهید.', 'form');
    await deps.db.q.insertInto('committee_decisions').values({ case_id: c.id, deal_id: d!.id, decision: 'approve', conditions: note?.trim() || null, decided_by: actor.userId, by_role: 'appraiser', at: nowIso(deps) }).execute();
    await deps.db.q.updateTable('deals').set({ status: 'approved' }).where('id', '=', d!.id).execute();
    await audit(deps, actor, 'terms.approve', 'deal', d!.id);
    await caseEvent(deps, actor, c.id, 'committee', `مبلغ و مفاد معامله تأیید شد${note?.trim() ? `؛ ${note.trim()}` : ''}.`);
    await moveOnIfReady(deps, actor, c.id, 'terms');
  });
}

// going back to the terms opens the deal again for changes, unless a contract is already signed
onBackTo('terms', async (deps, actor, c) => {
  const d = await dealOfCase(deps, c.id);
  if (!d || d.status === 'draft') return;
  const signed = await deps.db.q.selectFrom('contracts').select('id').where('deal_id', '=', d.id).where('status', 'in', ['signed', 'registered']).executeTakeFirst();
  if (signed) throw new DomainError('قرارداد امضا شده است؛ برای تغییر، الحاقیه بزنید.', 'form');
  await deps.db.q.updateTable('contracts').set({ status: 'void' }).where('deal_id', '=', d.id).where('status', '=', 'draft').execute();
  await deps.db.q.updateTable('deals').set({ status: 'draft' }).where('id', '=', d.id).execute();
  await audit(deps, actor, 'terms.reopen', 'deal', d.id);
  await caseEvent(deps, actor, c.id, 'deal', 'معامله برای تغییر دوباره باز شد.');
});
