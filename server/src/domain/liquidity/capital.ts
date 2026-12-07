/**
 * The platform as a financial intermediary: investors' capital, exposure limits and positions (buy a supplier's share at a discount,
 * guarantee a supplier's obligations, or stand in the middle of both contracts), each position allocated to investors.
 *
 * Rules: capital stays inside the brokerage company (decision 0005), so every investor has its own capital account and report;
 * a position opens only if the total limit is set and no limit (total, builder, project, supplier) would be exceeded, and only from
 * free capital; the allocation to investors is pro-rata to their free capital and fixed at opening; on closing, profit is shared
 * PLATFORM_PROFIT_SHARE_BP to the platform and the rest to investors by allocation, and a loss falls on investors by allocation.
 * Open (decision 0009): the platform's profit share and the limits are business numbers the owner sets; the defaults are placeholders.
 * Never: opens a position without a total limit; lets the pool go below zero; mixes one investor's money into another's report.
 */
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { platformPartyId } from '../parties/parties.ts';
import { postJournal, balance } from '../ledger/ledger.ts';
import { onObligationAccepted } from '../execution/obligations.ts';
import { isValidRials, applyBp } from '../../../../shared/money.ts';
import { mapAsync } from "../../lib/async.ts";

export const PLATFORM_PROFIT_SHARE_BP = 2000;
export type Scope = 'total' | 'builder' | 'project' | 'supplier';
export type PositionKind = 'buy_share' | 'guarantee' | 'full_intermediary';

/** Cash the platform holds in its pool. */
export async function poolCash(deps: Deps, orgId: number): Promise<number> {
  return -Number(await balance(deps, orgId, 'pool'));
}

async function investorIds(deps: Deps, orgId: number): Promise<number[]> {
  return (await deps.db.all<{ id: number }>("SELECT p.id FROM parties p JOIN party_roles r ON r.party_id = p.id AND r.role = 'investor' WHERE p.org_id = ? ORDER BY p.id", orgId)).map((r) => r.id);
}

async function allocated(deps: Deps, investorId: number): Promise<number> {
  return (await deps.db.get<{ v: number }>("SELECT COALESCE(SUM(a.amount_rials), 0) v FROM position_allocations a JOIN positions p ON p.id = a.position_id WHERE a.investor_party_id = ? AND p.status = 'open'", investorId))!.v;
}

/** Capital an investor has that is not tied to an open position. */
export async function freeCapital(deps: Deps, orgId: number, investorId: number): Promise<number> {
  return Number(await balance(deps, orgId, `capital:${investorId}`)) - (await allocated(deps, investorId));
}

/** Records an investor's cash contribution under its private contract. */
export async function contribute(deps: Deps, actor: Actor, investorId: number, amountRials: number, note?: string): Promise<number> {
  requirePerm(actor, 'investors.write');
  ensure(isValidRials(amountRials) && amountRials > 0, 'مبلغ را درست وارد کنید.', 'amountRials');
  if (!(await deps.db.get("SELECT 1 FROM parties p JOIN party_roles r ON r.party_id = p.id AND r.role = 'investor' WHERE p.id = ? AND p.org_id = ?", investorId, actor.orgId))) throw new DomainError('این طرف سرمایه‌گذار ثبت نشده است.', 'investorId');
  const id = await postJournal(deps, actor, { orgId: actor.orgId, kind: 'capital_in', memo: `آورده سرمایه‌گذار${note?.trim() ? `: ${note.trim()}` : ''}`, lines: [{ account: `capital:${investorId}`, amount: amountRials }, { account: 'pool', amount: -amountRials }] });
  await audit(deps, actor, 'capital.in', 'party', investorId, { amountRials });
  return id;
}

/** Sets an exposure limit (0 ref for the total). */
export async function setLimit(deps: Deps, actor: Actor, scope: Scope, refId: number, limitRials: number): Promise<void> {
  requirePerm(actor, 'investors.write');
  ensure(['total', 'builder', 'project', 'supplier'].includes(scope), 'نوع سقف را انتخاب کنید.', 'scope');
  ensure(isValidRials(limitRials) && limitRials >= 0, 'سقف را درست وارد کنید.', 'limitRials');
  if (scope !== 'total') ensure(refId > 0, 'سازنده، پروژه یا تأمین‌کننده را انتخاب کنید.', 'refId');
  await deps.db.run('INSERT INTO exposure_limits (org_id, scope, ref_id, limit_rials) VALUES (?, ?, ?, ?) ON CONFLICT (org_id, scope, ref_id) DO UPDATE SET limit_rials = excluded.limit_rials',
        actor.orgId, scope, scope === 'total' ? 0 : refId, limitRials);
  await audit(deps, actor, 'limit.set', scope, refId, { limitRials });
}

async function exposureOf(deps: Deps, orgId: number, col: string | null, ref: number): Promise<number> {
  return (await deps.db.get<{ v: number }>(`SELECT COALESCE(SUM(exposure_rials), 0) v FROM positions WHERE org_id = ? AND status = 'open' ${col ? `AND ${col} = ?` : ''}`, ...(col ? [orgId, ref] : [orgId])))!.v;
}

/** Throws with a plain reason when a new exposure would break a limit. */
export async function checkExposure(deps: Deps, orgId: number, x: { builderId: number; projectId: number | null; supplierId: number | null }, add: number): Promise<void> {
  const total = await deps.db.get<{ limit_rials: number }>("SELECT limit_rials FROM exposure_limits WHERE org_id = ? AND scope = 'total' AND ref_id = 0", orgId);
  if (!total) throw new DomainError('سقف کل ریسک مجموعه تعیین نشده است؛ اول در «سرمایه و سقف ریسک» آن را ثبت کنید.', 'form');
  const checks: [Scope, string | null, number | null, string][] = [
    ['total', null, 0, 'سقف کل ریسک'], ['builder', 'builder_party_id', x.builderId, 'سقف این سازنده'], ['project', 'project_id', x.projectId, 'سقف این پروژه'], ['supplier', 'supplier_party_id', x.supplierId, 'سقف این تأمین‌کننده'],
  ];
  for (const [scope, col, ref, label] of checks) {
    if (ref == null) continue;
    const lim = await deps.db.get<{ limit_rials: number }>('SELECT limit_rials FROM exposure_limits WHERE org_id = ? AND scope = ? AND ref_id = ?', orgId, scope, scope === 'total' ? 0 : ref);
    if (!lim) continue;
    const used = await exposureOf(deps, orgId, col, ref);
    if (used + add > lim.limit_rials) throw new DomainError(`${label} پر می‌شود: مانده ${Math.max(0, lim.limit_rials - used).toLocaleString('fa-IR')} ریال است.`, 'form');
  }
}

/** Opens a position after the limit check and allocates it to investors' free capital. Must run inside a transaction. */
export async function openPosition(deps: Deps, actor: Actor, p: { kind: PositionKind; dealId?: number | null; builderId: number; projectId: number | null; supplierId: number | null; assetShareId?: number | null; exposureRials: number; feeRials?: number }): Promise<number> {
  ensure(isValidRials(p.exposureRials) && p.exposureRials > 0, 'مبلغ ریسک درست نیست.', 'form');
  await checkExposure(deps, actor.orgId, p, p.exposureRials);
  const inv = (await mapAsync((await investorIds(deps, actor.orgId)), async (id) => ({ id, free: await freeCapital(deps, actor.orgId, id) }))).filter((x) => x.free > 0);
  const totalFree = inv.reduce((s, x) => s + x.free, 0);
  if (totalFree < p.exposureRials) throw new DomainError('سرمایه آزاد سرمایه‌گذاران برای این کار کافی نیست.', 'form');
  const id = (await deps.db.run('INSERT INTO positions (org_id, deal_id, kind, builder_party_id, project_id, supplier_party_id, asset_share_id, exposure_rials, fee_rials, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      actor.orgId, p.dealId ?? null, p.kind, p.builderId, p.projectId, p.supplierId, p.assetShareId ?? null, p.exposureRials, p.feeRials ?? 0, nowIso(deps))).id;
  let left = p.exposureRials;
  inv.sort((a, b) => b.free - a.free);
  await mapAsync(inv, async (x, i) => {
        const amt = i === inv.length - 1 ? left : Number((BigInt(p.exposureRials) * BigInt(x.free)) / BigInt(totalFree));
        const a = Math.min(amt, left, x.free);
        if (a > 0) await deps.db.run('INSERT INTO position_allocations (position_id, investor_party_id, amount_rials) VALUES (?, ?, ?)', id, x.id, a);
        left -= a;
      });
  if (left > 0) {
    // rounding left a few rials: put them on the investor with the most free capital
    await deps.db.run('UPDATE position_allocations SET amount_rials = amount_rials + ? WHERE position_id = ? AND investor_party_id = ?', left, id, inv[0]!.id);
  }
  await audit(deps, actor, 'position.open', 'position', id, { kind: p.kind, exposure: p.exposureRials });
  return id;
}

/** Pays cash out of the pool into a position (the pool never goes below zero). */
export async function payFromPool(deps: Deps, actor: Actor | null, orgId: number, positionId: number, amount: number, memo: string, ref: string): Promise<void> {
  if ((await deps.db.get('SELECT 1 FROM journals WHERE org_id = ? AND ref = ?', orgId, ref))) return;
  if ((await poolCash(deps, orgId)) < amount) throw new DomainError('نقد صندوق مجموعه برای این پرداخت کافی نیست.', 'form');
  await postJournal(deps, actor, { orgId, kind: 'position_pay', memo, ref, lines: [{ account: 'pool', amount }, { account: `position:${positionId}`, amount: -amount }] });
}

/** Shares a result (profit or loss) of a position among investors by allocation; the platform takes its share of a profit. */
function shareResult(result: number, allocations: { investor_party_id: number; amount_rials: number }[]) {
  const lines: { account: string; amount: number }[] = [];
  let toInvestors = result;
  if (result > 0) {
    const fee = applyBp(result, PLATFORM_PROFIT_SHARE_BP);
    lines.push({ account: 'platform:fees', amount: fee });
    toInvestors -= fee;
  }
  const base = allocations.reduce((s, a) => s + a.amount_rials, 0);
  let left = toInvestors;
  allocations.forEach((a, i) => {
    const part = i === allocations.length - 1 ? left : Number((BigInt(toInvestors) * BigInt(a.amount_rials)) / BigInt(base || 1));
    lines.push({ account: `capital:${a.investor_party_id}`, amount: part });
    left -= part;
  });
  return lines;
}

/** Closes a position with the cash it brought back (or, for a defaulted guarantee, the loss paid). */
export async function closePosition(deps: Deps, actor: Actor, positionId: number, input: { outcome: 'closed' | 'defaulted'; proceedsRials?: number; lossRials?: number; note?: string }): Promise<void> {
  requirePerm(actor, 'investors.write');
  await deps.db.tx(async () => {
        const p = await deps.db.get<{ id: number; kind: PositionKind; status: string; exposure_rials: number; fee_rials: number }>('SELECT * FROM positions WHERE id = ? AND org_id = ?', positionId, actor.orgId);
        if (!p) throw new NotFound('موقعیت پیدا نشد.');
        ensure(p.status === 'open', 'این موقعیت بسته است.', 'form');
        const allocations = await deps.db.all<{ investor_party_id: number; amount_rials: number }>('SELECT investor_party_id, amount_rials FROM position_allocations WHERE position_id = ? ORDER BY investor_party_id', p.id);
        const invested = -Number(await balance(deps, actor.orgId, `position:${p.id}`));
        if (p.kind === 'guarantee') {
          if (input.outcome === 'defaulted') {
            const loss = input.lossRials ?? 0;
            ensure(isValidRials(loss) && loss > 0, 'مبلغ پرداختی بابت ضمانت را وارد کنید.', 'lossRials');
            ensure((await poolCash(deps, actor.orgId)) >= loss, 'نقد صندوق برای پرداخت ضمانت کافی نیست.', 'lossRials');
            await postJournal(deps, actor, { orgId: actor.orgId, kind: 'guarantee_loss', memo: `پرداخت ضمانت موقعیت ${p.id}`, ref: `position-close:${p.id}`,
                        lines: [{ account: 'pool', amount: loss }, ...shareResult(-loss, allocations)] });
          }
        } else {
          const proceeds = input.proceedsRials ?? 0;
          ensure(isValidRials(proceeds) && proceeds >= 0, 'مبلغ برگشتی را وارد کنید.', 'proceedsRials');
          const lines = [{ account: 'pool', amount: -proceeds }, { account: `position:${p.id}`, amount: invested }, ...shareResult(proceeds - invested, allocations)];
          await postJournal(deps, actor, { orgId: actor.orgId, kind: 'position_close', memo: `بستن موقعیت ${p.id}${input.note?.trim() ? `: ${input.note.trim()}` : ''}`, ref: `position-close:${p.id}`, lines });
        }
        await deps.db.run('UPDATE positions SET status = ?, closed_at = ? WHERE id = ?', input.outcome, nowIso(deps), p.id);
        await audit(deps, actor, `position.${input.outcome}`, 'position', p.id);
      });
}

/** The platform guarantees a supplier's obligations in a deal for a fee (shape 2). */
export async function platformGuarantee(deps: Deps, actor: Actor, dealId: number, input: { supplierPartyId: number; amountRials: number; feeRials: number }): Promise<number> {
  requirePerm(actor, 'investors.write');
  ensure(isValidRials(input.feeRials) && input.feeRials >= 0, 'کارمزد را درست وارد کنید.', 'feeRials');
  return await deps.db.tx(async () => {
      const d = await deps.db.get<{ id: number; case_id: number; status: string }>('SELECT id, case_id, status FROM deals WHERE id = ? AND org_id = ?', dealId, actor.orgId);
      if (!d) throw new NotFound('معامله پیدا نشد.');
      ensure(!['settled', 'cancelled'].includes(d.status), 'این معامله بسته است.', 'form');
      if (!(await deps.db.get("SELECT 1 FROM case_parties WHERE case_id = ? AND party_id = ? AND side = 'supplier'", d.case_id, input.supplierPartyId))) throw new DomainError('تأمین‌کننده این پرونده را انتخاب کنید.', 'supplierPartyId');
      const builder = await deps.db.get<{ party_id: number }>("SELECT party_id FROM case_parties WHERE case_id = ? AND side = 'builder'", d.case_id);
      if (!builder) throw new DomainError('سازنده پرونده مشخص نیست.', 'form');
      const project = (await deps.db.get<{ project_id: number | null }>("SELECT a.project_id FROM deal_legs l JOIN assets a ON a.id = l.asset_id WHERE l.deal_id = ? AND l.kind = 'asset_share' LIMIT 1", dealId))?.project_id ?? null;
      const pos = await openPosition(deps, actor, { kind: 'guarantee', dealId, builderId: builder.party_id, projectId: project, supplierId: input.supplierPartyId, exposureRials: input.amountRials, feeRials: input.feeRials });
      const platform = await platformPartyId(deps, actor.orgId);
      await deps.db.run("INSERT INTO guarantees (org_id, deal_id, party_id, kind, amount_rials, reference, created_at) VALUES (?, ?, ?, 'platform_guarantee', ?, ?, ?)", actor.orgId, dealId, platform, input.amountRials, `position:${pos}`, nowIso(deps));
      if (input.feeRials > 0) {
        const allocations = await deps.db.all<{ investor_party_id: number; amount_rials: number }>('SELECT investor_party_id, amount_rials FROM position_allocations WHERE position_id = ? ORDER BY investor_party_id', pos);
        await postJournal(deps, actor, { orgId: actor.orgId, kind: 'guarantee_fee', memo: `کارمزد ضمانت موقعیت ${pos}`, ref: `guarantee-fee:${pos}`, lines: [{ account: 'pool', amount: -input.feeRials }, ...shareResult(input.feeRials, allocations)] });
      }
      return pos;
    });
}

// When the platform's own cash leg is accepted, the cash really leaves the pool into the position of that deal.
onObligationAccepted(async (deps, actor, o) => {
  if (o.kind !== 'payment') return;
  if (o.obligor_party_id !== (await platformPartyId(deps, o.org_id))) return;
  const pos = await deps.db.get<{ id: number }>("SELECT id FROM positions WHERE deal_id = ? AND kind IN ('full_intermediary', 'buy_share') AND status = 'open' ORDER BY id LIMIT 1", o.deal_id);
  if (!pos) throw new DomainError('برای پرداخت مجموعه، موقعیت باز پیدا نشد.', 'form');
  await payFromPool(deps, actor, o.org_id, pos.id, o.value_rials, `پرداخت مجموعه بابت «${o.title}»`, `pool-pay:${o.id}`);
});

/** Investors' page: each investor's own account, the pool, the limits with usage, and the positions with allocations. */
export async function investorsOverview(deps: Deps, actor: Actor) {
  requirePerm(actor, 'ledger.read');
  const org = actor.orgId;
  const investors = (await mapAsync((await deps.db.all<{ id: number; name: string }>("SELECT p.id, p.name FROM parties p JOIN party_roles r ON r.party_id = p.id AND r.role = 'investor' WHERE p.org_id = ? ORDER BY p.name", org)), async (i) => {
      const contributed = Number(await deps.db.sumBig("SELECT COALESCE(SUM(p.amount_rials), 0) FROM postings p JOIN journals j ON j.id = p.journal_id WHERE p.org_id = ? AND p.account = ? AND j.kind = 'capital_in'", org, `capital:${i.id}`));
      const bal = Number(await balance(deps, org, `capital:${i.id}`));
      const alloc = await allocated(deps, i.id);
      return { ...i, contributedRials: contributed, capitalRials: bal, resultRials: bal - contributed, allocatedRials: alloc, freeRials: bal - alloc };
    }));
  const limits = (await mapAsync((await deps.db.all<{ scope: Scope; ref_id: number; limit_rials: number }>('SELECT scope, ref_id, limit_rials FROM exposure_limits WHERE org_id = ? ORDER BY scope, ref_id', org)), async (l) => {
      const col = l.scope === 'total' ? null : l.scope === 'builder' ? 'builder_party_id' : l.scope === 'project' ? 'project_id' : 'supplier_party_id';
      const name = l.scope === 'total' ? 'کل مجموعه' : l.scope === 'project' ? (await deps.db.get<{ name: string }>('SELECT name FROM projects WHERE id = ?', l.ref_id))?.name : (await deps.db.get<{ name: string }>('SELECT name FROM parties WHERE id = ?', l.ref_id))?.name;
      return { scope: l.scope, refId: l.ref_id, name: name ?? '—', limitRials: l.limit_rials, usedRials: await exposureOf(deps, org, col, l.ref_id) };
    }));
  const positions = (await mapAsync((await deps.db.all<{ id: number; kind: PositionKind; status: string; exposure_rials: number; fee_rials: number; deal_id: number | null; case_id: number | null; builder: string; supplier: string | null; created_at: string; closed_at: string | null }>(
        `SELECT p.*, d.case_id, b.name builder, s.name supplier FROM positions p LEFT JOIN deals d ON d.id = p.deal_id JOIN parties b ON b.id = p.builder_party_id LEFT JOIN parties s ON s.id = p.supplier_party_id WHERE p.org_id = ? ORDER BY p.status = 'open' DESC, p.id DESC`, org,
      )), async (p) => ({
      id: p.id, kind: p.kind, status: p.status, exposureRials: p.exposure_rials, feeRials: p.fee_rials, caseId: p.case_id, builderName: p.builder, supplierName: p.supplier, createdAt: p.created_at, closedAt: p.closed_at,
      investedRials: -Number(await balance(deps, org, `position:${p.id}`)),
      allocations: await deps.db.all<{ investorName: string; amountRials: number }>('SELECT x.name investorName, a.amount_rials amountRials FROM position_allocations a JOIN parties x ON x.id = a.investor_party_id WHERE a.position_id = ?', p.id),
    })));
  return { poolCashRials: await poolCash(deps, org), feesRials: Number(await balance(deps, org, 'platform:fees')), investors, limits, positions, profitShareBp: PLATFORM_PROFIT_SHARE_BP };
}
