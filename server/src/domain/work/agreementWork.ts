/**
 * What an agreement's current stage needs, as one list of rows: what, whose job (role), done or not, waiting on which earlier row, whether
 * the viewer may do it, and where it is done. The agreement page and «کارهای من» both read this list (one rule in one place).
 *
 * Rules: rows come from records, never stored; a row is «mine» when one of my roles owns it and I may do it, after four eyes
 * (the one who drafted a contract or a brokerage contract does not record its signature); the server checks the same rules again on the
 * command; the brokerage contracts of both parties show from the terms stage on, as work that can be done in parallel.
 * Never: decides permissions in the page; lets a row say «done» that its gate does not see as done.
 */
import { can, today, type Actor, type Deps, type Permission, type StaffRole } from '../context.ts';
import { type CaseRow } from '../board/cases.ts';
import { dealBalance, dealOfCase } from '../deals/deals.ts';
import { approverOf } from '../deals/approval.ts';
import { mandateOfParty } from '../deals/mandates.ts';
import { currentScore } from '../qualification/qualification.ts';
import { dealBalances } from '../ledger/ledger.ts';

/** Where a row is done: a section of the agreement page, a party's page, or a button on the stage card. */
export type WorkTarget =
  | { to: 'deal' | 'contract' | 'obligations' }
  | { to: 'party'; partyId: number }
  | { to: 'approve' }
  | { to: 'send' }
  | { to: 'close' };

export interface WorkRow {
  key: string;
  title: string;
  done: boolean;
  /** The role whose job it is; «owner» is the agreement's account owner. */
  role: StaffRole | 'owner';
  /** The title of an earlier row this one waits for, when it cannot be done yet. */
  after: string | null;
  /** Work that may be done now but does not block this stage (the brokerage contracts before the contract stage). */
  early: boolean;
  /** The viewer may do it now (permission, four eyes, not waiting). */
  canAct: boolean;
  /** It is the viewer's job (one of the viewer's roles owns it, or the viewer owns the agreement). */
  mine: boolean;
  target: WorkTarget;
}

interface Draft { key: string; title: string; done: boolean; role: StaffRole | 'owner'; perm: Permission | null; after?: string | null; early?: boolean; notBy?: number | null; target: WorkTarget }

const PARTY_SIDES = new Set(['builder', 'supplier']);

/** The rows of the agreement's current stage, for this viewer. Empty when the agreement has ended. */
export async function agreementWork(deps: Deps, actor: Actor, c: CaseRow): Promise<WorkRow[]> {
  if (c.status !== 'active') return [];
  const q = deps.db.q;
  const drafts: Draft[] = [];
  const parties = await q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id')
    .select(['p.id', 'p.name', 'cp.side']).where('cp.case_id', '=', c.id).where('p.is_platform', '=', 0).orderBy('cp.side').execute();
  const deal = await dealOfCase(deps, c.id);

  const mandateRows = async (early: boolean) => {
    for (const p of parties.filter((x) => PARTY_SIDES.has(x.side))) {
      const m = await mandateOfParty(deps, p.id);
      if (!m) drafts.push({ key: `mandate-draft-${p.id}`, title: `تنظیم قرارداد کارگزاری «${p.name}»`, done: false, role: 'owner', perm: 'deals.write', early, target: { to: 'party', partyId: p.id } });
      else drafts.push({
        key: `mandate-sign-${p.id}`, title: `ثبت امضای قرارداد کارگزاری «${p.name}»`, done: m.status === 'signed', role: 'legal', perm: 'contracts.write', early,
        notBy: m.status === 'signed' ? null : m.createdBy, target: { to: 'party', partyId: p.id },
      });
    }
  };

  if (c.stage_key === 'terms') {
    for (const p of parties) {
      const s = await currentScore(deps, p.id);
      const ok = !!s && s.validUntil >= today(deps) && s.tier !== 'D';
      drafts.push({ key: `score-${p.id}`, title: s && s.tier === 'D' ? `«${p.name}» رتبه D دارد؛ توافق با او پیش نمی‌رود` : `اعتبارسنجی «${p.name}»`, done: ok, role: 'risk', perm: 'qualification.write', target: { to: 'party', partyId: p.id } });
    }
    const b = deal ? await dealBalance(deps, deal.id) : null;
    const balanced = !!b && b.parties.length > 0 && b.balanced;
    drafts.push({ key: 'balance', title: c.kind === 'barter' ? 'سهم ملکی سازنده و تراز معامله' : 'تراز معامله', done: balanced, role: 'owner', perm: 'deals.write', target: { to: 'deal' } });
    const first = drafts.find((d) => !d.done);
    drafts.push({ key: 'send', title: 'فرستادن برای تأیید', done: false, role: 'owner', perm: 'cases.write', after: first ? first.title : null, target: { to: 'send' } });
    await mandateRows(true);
  } else if (c.stage_key === 'approval') {
    const who = await approverOf(deps, c);
    if (who === 'commercial') drafts.push({ key: 'approve', title: 'تأیید خرید نقدی', done: false, role: 'commercial', perm: 'purchases.approve', notBy: c.owner_user_id, target: { to: 'approve' } });
    else drafts.push({ key: 'committee', title: 'تصمیم کمیته', done: false, role: 'committee', perm: 'committee.decide', target: { to: 'deal' } });
    await mandateRows(true);
  } else if (c.stage_key === 'contract' && deal) {
    await mandateRows(false);
    const mandatesDone = drafts.every((d) => d.done);
    const k = await q.selectFrom('contracts').select(['id', 'status', 'created_by']).where('deal_id', '=', deal.id).where('status', 'in', ['draft', 'signed', 'registered'])
      .orderBy('id', 'desc').executeTakeFirst();
    const signed = !!k && k.status !== 'draft';
    drafts.push({ key: 'contract-draft', title: 'تنظیم متن قرارداد', done: !!k, role: 'legal', perm: 'contracts.write', target: { to: 'contract' } });
    drafts.push({
      key: 'contract-sign', title: 'ثبت امضای قرارداد (نفر دوم)', done: signed, role: 'legal', perm: 'contracts.write', notBy: k && !signed ? k.created_by : null,
      after: !k ? 'تنظیم متن قرارداد' : !mandatesDone ? 'قرارداد کارگزاری هر دو طرف' : null, target: { to: 'contract' },
    });
    if (c.kind !== 'purchase') {
      const held = await q.selectFrom('guarantees').select('id').where('deal_id', '=', deal.id).where('status', '=', 'held').executeTakeFirst();
      drafts.push({ key: 'guarantee', title: 'دریافت ضمانت', done: !!held, role: 'finance', perm: 'guarantees.write', target: { to: 'deal' } });
    }
  } else if (c.stage_key === 'execution' && deal) {
    const open = await q.selectFrom('obligations').select(['kind', 'state']).where('deal_id', '=', deal.id).where('state', '<>', 'accepted').execute();
    const goods = open.filter((o) => o.kind !== 'transfer');
    const transfers = open.filter((o) => o.kind === 'transfer');
    drafts.push({ key: 'deliver', title: goods.length ? `تأیید تحویل (${goods.length.toLocaleString('fa-IR')} مانده)` : 'تأیید تحویل کالا و خدمت', done: goods.length === 0, role: 'inspector', perm: 'obligations.review', target: { to: 'obligations' } });
    drafts.push({ key: 'transfer', title: transfers.length ? `تأیید انتقال سهم (${transfers.length.toLocaleString('fa-IR')} مانده)` : 'تأیید انتقال سهم', done: transfers.length === 0, role: 'legal', perm: 'obligations.review', target: { to: 'obligations' } });
  } else if (c.stage_key === 'settlement' && deal) {
    const open = await dealBalances(deps, deal.id);
    drafts.push({ key: 'ledger', title: open.length ? 'صفر کردن حساب‌های معامله در دفتر کل' : 'حساب‌ها صفر است', done: open.length === 0, role: 'finance', perm: 'ledger.write', target: { to: 'deal' } });
    drafts.push({ key: 'close', title: 'بستن توافق', done: false, role: 'finance', perm: 'cases.write', after: open.length ? 'صفر کردن حساب‌های معامله در دفتر کل' : null, target: { to: 'close' } });
  }

  return drafts.map((d) => {
    const after = d.done ? null : d.after ?? null;
    const allowed = !d.done && !after && (!d.perm || can(actor, d.perm)) && d.notBy !== actor.userId;
    const owns = d.role === 'owner' ? c.owner_user_id === actor.userId : actor.roles.includes(d.role);
    return { key: d.key, title: d.title, done: d.done, role: d.role, after, early: !!d.early, canAct: allowed, mine: allowed && owns, target: d.target };
  });
}

/** The one line on top of the page: the viewer's first job, or whom the agreement waits for. */
export function nextOf(rows: WorkRow[]): { mine: boolean; row: WorkRow } | null {
  const open = rows.filter((r) => !r.done);
  const mine = open.find((r) => r.mine && !r.early) ?? open.find((r) => r.mine);
  if (mine) return { mine: true, row: mine };
  const blocking = open.find((r) => !r.early && !r.after) ?? open.find((r) => !r.early) ?? open[0];
  return blocking ? { mine: false, row: blocking } : null;
}
