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
import { requireFeature } from '../system/features.ts';
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { platformPartyId } from '../parties/parties.ts';
import { postJournal, balance } from '../ledger/ledger.ts';
import { onObligationAccepted } from '../execution/obligations.ts';
import { isValidRials, applyBp } from '../../../../shared/money.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

export const PLATFORM_PROFIT_SHARE_BP = 2000;
export type Scope = 'total' | 'builder' | 'project' | 'supplier';
export type PositionKind = 'buy_share' | 'guarantee' | 'full_intermediary';

/** Cash the platform holds in its pool. */
export async function poolCash(deps: Deps): Promise<number> {
  return -Number(await balance(deps, 'pool'));
}

function investorsQuery(deps: Deps) {
  return deps.db.q.selectFrom('parties as p').innerJoin('party_roles as r', (j) => j.onRef('r.party_id', '=', 'p.id').on('r.role', '=', 'investor'));
}

async function investorIds(deps: Deps): Promise<number[]> {
  return (await investorsQuery(deps).select('p.id').orderBy('p.id').execute()).map((r) => r.id);
}

async function allocated(deps: Deps, investorId: number): Promise<number> {
  const r = await deps.db.q.selectFrom('position_allocations as a').innerJoin('positions as p', 'p.id', 'a.position_id')
    .select(sql<number>`COALESCE(SUM(a.amount_rials), 0)`.as('v')).where('a.investor_party_id', '=', investorId).where('p.status', '=', 'open').executeTakeFirstOrThrow();
  return Number(r.v);
}

/** Capital an investor has that is not tied to an open position. */
export async function freeCapital(deps: Deps, investorId: number): Promise<number> {
  return Number(await balance(deps, `capital:${investorId}`)) - (await allocated(deps, investorId));
}

/** Records an investor's cash contribution under its private contract. */
export async function contribute(deps: Deps, actor: Actor, investorId: number, amountRials: number, note?: string): Promise<number> {
  await requireFeature(deps, 'investors');
  requirePerm(actor, 'investors.write');
  ensure(isValidRials(amountRials) && amountRials > 0, 'مبلغ را درست وارد کنید.', 'amountRials');
  if (!(await investorsQuery(deps).select('p.id').where('p.id', '=', investorId).executeTakeFirst())) throw new DomainError('این طرف سرمایه‌گذار ثبت نشده است.', 'investorId');
  const id = await postJournal(deps, actor, { kind: 'capital_in', memo: `آورده سرمایه‌گذار${note?.trim() ? `: ${note.trim()}` : ''}`, lines: [{ account: `capital:${investorId}`, amount: amountRials }, { account: 'pool', amount: -amountRials }] });
  await audit(deps, actor, 'capital.in', 'party', investorId, { amountRials });
  return id;
}

/** Sets an exposure limit (0 ref for the total). */
export async function setLimit(deps: Deps, actor: Actor, scope: Scope, refId: number, limitRials: number): Promise<void> {
  await requireFeature(deps, 'investors');
  requirePerm(actor, 'investors.write');
  ensure(['total', 'builder', 'project', 'supplier'].includes(scope), 'نوع سقف را انتخاب کنید.', 'scope');
  ensure(isValidRials(limitRials) && limitRials >= 0, 'سقف را درست وارد کنید.', 'limitRials');
  if (scope !== 'total') ensure(refId > 0, 'سازنده، پروژه یا تأمین‌کننده را انتخاب کنید.', 'refId');
  await deps.db.q.insertInto('exposure_limits').values({ scope, ref_id: scope === 'total' ? 0 : refId, limit_rials: limitRials })
    .onDuplicateKeyUpdate({ limit_rials: limitRials }).execute();
  await audit(deps, actor, 'limit.set', scope, refId, { limitRials });
}

const SCOPE_COLUMN = { total: null, builder: 'builder_party_id', project: 'project_id', supplier: 'supplier_party_id' } as const;

async function exposureOf(deps: Deps, scope: Scope, ref: number): Promise<number> {
  let q = deps.db.q.selectFrom('positions').select(sql<number>`COALESCE(SUM(exposure_rials), 0)`.as('v')).where('status', '=', 'open');
  const col = SCOPE_COLUMN[scope];
  if (col) q = q.where(col, '=', ref);
  return Number((await q.executeTakeFirstOrThrow()).v);
}

async function limitOf(deps: Deps, scope: Scope, ref: number) {
  return deps.db.q.selectFrom('exposure_limits').select('limit_rials').where('scope', '=', scope).where('ref_id', '=', scope === 'total' ? 0 : ref).executeTakeFirst();
}

/** Throws with a plain reason when a new exposure would break a limit. */
export async function checkExposure(deps: Deps, x: { builderId: number; projectId: number | null; supplierId: number | null }, add: number): Promise<void> {
  if (!(await limitOf(deps, 'total', 0))) throw new DomainError('سقف کل ریسک تعیین نشده؛ اول در «سرمایه‌گذاری» ثبتش کنید.', 'form');
  const checks: [Scope, number | null, string][] = [
    ['total', 0, 'سقف کل ریسک'], ['builder', x.builderId, 'سقف این سازنده'], ['project', x.projectId, 'سقف این پروژه'], ['supplier', x.supplierId, 'سقف این تأمین‌کننده'],
  ];
  for (const [scope, ref, label] of checks) {
    if (ref == null) continue;
    const lim = await limitOf(deps, scope, ref);
    if (!lim) continue;
    const used = await exposureOf(deps, scope, ref);
    if (used + add > lim.limit_rials) throw new DomainError(`${label} پر می‌شود: مانده ${Math.max(0, lim.limit_rials - used).toLocaleString('fa-IR')} ریال است.`, 'form');
  }
}

/** Opens a position after the limit check and allocates it to investors' free capital. Must run inside a transaction. */
export async function openPosition(deps: Deps, actor: Actor, p: { kind: PositionKind; dealId?: number | null; builderId: number; projectId: number | null; supplierId: number | null; assetShareId?: number | null; exposureRials: number; feeRials?: number }): Promise<number> {
  ensure(isValidRials(p.exposureRials) && p.exposureRials > 0, 'مبلغ ریسک درست نیست.', 'form');
  await checkExposure(deps, p, p.exposureRials);
  const inv = (await mapAsync(await investorIds(deps), async (id) => ({ id, free: await freeCapital(deps, id) }))).filter((x) => x.free > 0);
  const totalFree = inv.reduce((s, x) => s + x.free, 0);
  if (totalFree < p.exposureRials) throw new DomainError('سرمایه آزاد سرمایه‌گذاران برای این کار کافی نیست.', 'form');
  const id = idOf(await deps.db.q.insertInto('positions').values({
    deal_id: p.dealId ?? null, kind: p.kind, builder_party_id: p.builderId, project_id: p.projectId, supplier_party_id: p.supplierId, asset_share_id: p.assetShareId ?? null,
    exposure_rials: p.exposureRials, fee_rials: p.feeRials ?? 0, created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  let left = p.exposureRials;
  inv.sort((a, b) => b.free - a.free);
  const rows: { position_id: number; investor_party_id: number; amount_rials: number }[] = [];
  inv.forEach((x, i) => {
    const amt = i === inv.length - 1 ? left : Number((BigInt(p.exposureRials) * BigInt(x.free)) / BigInt(totalFree));
    const a = Math.min(amt, left, x.free);
    if (a > 0) rows.push({ position_id: id, investor_party_id: x.id, amount_rials: a });
    left -= a;
  });
  // rounding left a few rials: put them on the investor with the most free capital
  if (left > 0) {
    const first = rows.find((r) => r.investor_party_id === inv[0]!.id);
    if (first) first.amount_rials += left;
    else rows.push({ position_id: id, investor_party_id: inv[0]!.id, amount_rials: left });
  }
  if (rows.length) await deps.db.q.insertInto('position_allocations').values(rows).execute();
  await audit(deps, actor, 'position.open', 'position', id, { kind: p.kind, exposure: p.exposureRials });
  return id;
}

/** Pays cash out of the pool into a position (the pool never goes below zero). */
export async function payFromPool(deps: Deps, actor: Actor | null, positionId: number, amount: number, memo: string, ref: string): Promise<void> {
  if (await deps.db.q.selectFrom('journals').select('id').where('ref', '=', ref).executeTakeFirst()) return;
  if ((await poolCash(deps)) < amount) throw new DomainError('نقد صندوق مجموعه برای این پرداخت کافی نیست.', 'form');
  await postJournal(deps, actor, { kind: 'position_pay', memo, ref, lines: [{ account: 'pool', amount }, { account: `position:${positionId}`, amount: -amount }] });
}

async function allocationsOf(deps: Deps, positionId: number) {
  return deps.db.q.selectFrom('position_allocations').select(['investor_party_id', 'amount_rials']).where('position_id', '=', positionId).orderBy('investor_party_id').execute();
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
  await requireFeature(deps, 'investors');
  requirePerm(actor, 'investors.write');
  await deps.db.tx(async () => {
    const p = await deps.db.q.selectFrom('positions').select(['id', 'kind', 'status', 'exposure_rials', 'fee_rials']).where('id', '=', positionId).forUpdate().executeTakeFirst();
    if (!p) throw new NotFound('موقعیت پیدا نشد.');
    ensure(p.status === 'open', 'این موقعیت بسته است.', 'form');
    const allocations = await allocationsOf(deps, p.id);
    const invested = -Number(await balance(deps, `position:${p.id}`));
    if (p.kind === 'guarantee') {
      if (input.outcome === 'defaulted') {
        const loss = input.lossRials ?? 0;
        ensure(isValidRials(loss) && loss > 0, 'مبلغ پرداختی بابت ضمانت را وارد کنید.', 'lossRials');
        ensure((await poolCash(deps)) >= loss, 'نقد صندوق برای پرداخت ضمانت کافی نیست.', 'lossRials');
        await postJournal(deps, actor, { kind: 'guarantee_loss', memo: `پرداخت ضمانت موقعیت ${p.id}`, ref: `position-close:${p.id}`,
          lines: [{ account: 'pool', amount: loss }, ...shareResult(-loss, allocations)] });
      }
    } else {
      const proceeds = input.proceedsRials ?? 0;
      ensure(isValidRials(proceeds) && proceeds >= 0, 'مبلغ برگشتی را وارد کنید.', 'proceedsRials');
      const lines = [{ account: 'pool', amount: -proceeds }, { account: `position:${p.id}`, amount: invested }, ...shareResult(proceeds - invested, allocations)];
      await postJournal(deps, actor, { kind: 'position_close', memo: `بستن موقعیت ${p.id}${input.note?.trim() ? `: ${input.note.trim()}` : ''}`, ref: `position-close:${p.id}`, lines });
    }
    await deps.db.q.updateTable('positions').set({ status: input.outcome, closed_at: nowIso(deps) }).where('id', '=', p.id).execute();
    await audit(deps, actor, `position.${input.outcome}`, 'position', p.id);
  });
}

/** The platform guarantees a supplier's obligations in a deal for a fee (shape 2). */
export async function platformGuarantee(deps: Deps, actor: Actor, dealId: number, input: { supplierPartyId: number; amountRials: number; feeRials: number }): Promise<number> {
  await requireFeature(deps, 'investors');
  requirePerm(actor, 'investors.write');
  ensure(isValidRials(input.feeRials) && input.feeRials >= 0, 'کارمزد را درست وارد کنید.', 'feeRials');
  return deps.db.tx(async () => {
    const q = deps.db.q;
    const d = await q.selectFrom('deals').select(['id', 'case_id', 'status']).where('id', '=', dealId).executeTakeFirst();
    if (!d) throw new NotFound('معامله پیدا نشد.');
    ensure(!['settled', 'cancelled'].includes(d.status), 'این معامله بسته است.', 'form');
    const side = (s: string) => q.selectFrom('case_parties').select('party_id').where('case_id', '=', d.case_id).where('side', '=', s);
    if (!(await side('supplier').where('party_id', '=', input.supplierPartyId).executeTakeFirst())) throw new DomainError('تأمین‌کننده این پرونده را انتخاب کنید.', 'supplierPartyId');
    const builder = await side('builder').executeTakeFirst();
    if (!builder) throw new DomainError('سازنده پرونده مشخص نیست.', 'form');
    const project = (await q.selectFrom('deal_legs as l').innerJoin('assets as a', 'a.id', 'l.asset_id').select('a.project_id')
      .where('l.deal_id', '=', dealId).where('l.kind', '=', 'asset_share').limit(1).executeTakeFirst())?.project_id ?? null;
    const pos = await openPosition(deps, actor, { kind: 'guarantee', dealId, builderId: builder.party_id, projectId: project, supplierId: input.supplierPartyId, exposureRials: input.amountRials, feeRials: input.feeRials });
    const platform = await platformPartyId(deps);
    await q.insertInto('guarantees').values({ deal_id: dealId, party_id: platform, kind: 'platform_guarantee', amount_rials: input.amountRials, reference: `position:${pos}`, created_at: nowIso(deps) }).execute();
    if (input.feeRials > 0) {
      const allocations = await allocationsOf(deps, pos);
      await postJournal(deps, actor, { kind: 'guarantee_fee', memo: `کارمزد ضمانت موقعیت ${pos}`, ref: `guarantee-fee:${pos}`, lines: [{ account: 'pool', amount: -input.feeRials }, ...shareResult(input.feeRials, allocations)] });
    }
    return pos;
  });
}

// When the platform's own cash leg is accepted, the cash really leaves the pool into the position of that deal.
onObligationAccepted(async (deps, actor, o) => {
  if (o.kind !== 'payment') return;
  if (o.obligor_party_id !== (await platformPartyId(deps))) return;
  const pos = await deps.db.q.selectFrom('positions').select('id').where('deal_id', '=', o.deal_id).where('kind', 'in', ['full_intermediary', 'buy_share']).where('status', '=', 'open')
    .orderBy('id').limit(1).executeTakeFirst();
  if (!pos) throw new DomainError('برای پرداخت مجموعه، موقعیت باز پیدا نشد.', 'form');
  await payFromPool(deps, actor, pos.id, o.value_rials, `پرداخت مجموعه بابت «${o.title}»`, `pool-pay:${o.id}`);
});

/** Investors' page: each investor's own account, the pool, the limits with usage, and the positions with allocations. */
export async function investorsOverview(deps: Deps, actor: Actor) {
  await requireFeature(deps, 'investors');
  requirePerm(actor, 'ledger.read');
  const q = deps.db.q;
  const investorRows = await investorsQuery(deps).select(['p.id', 'p.name']).orderBy('p.name').execute();
  const investors = await mapAsync(investorRows, async (i) => {
    const contributed = Number((await q.selectFrom('postings as p').innerJoin('journals as j', 'j.id', 'p.journal_id')
      .select(sql<string>`CAST(COALESCE(SUM(p.amount_rials), 0) AS CHAR)`.as('s')).where('p.account', '=', `capital:${i.id}`).where('j.kind', '=', 'capital_in').executeTakeFirstOrThrow()).s);
    const bal = Number(await balance(deps, `capital:${i.id}`));
    const alloc = await allocated(deps, i.id);
    return { ...i, contributedRials: contributed, capitalRials: bal, resultRials: bal - contributed, allocatedRials: alloc, freeRials: bal - alloc };
  });
  const limitRows = await q.selectFrom('exposure_limits').select(['scope', 'ref_id', 'limit_rials']).orderBy('scope').orderBy('ref_id').execute();
  const limits = await mapAsync(limitRows, async (l) => {
    const scope = l.scope as Scope;
    const name = scope === 'total' ? 'کل مجموعه'
      : scope === 'project' ? (await q.selectFrom('projects').select('name').where('id', '=', l.ref_id).executeTakeFirst())?.name
        : (await q.selectFrom('parties').select('name').where('id', '=', l.ref_id).executeTakeFirst())?.name;
    return { scope, refId: l.ref_id, name: name ?? '—', limitRials: l.limit_rials, usedRials: await exposureOf(deps, scope, l.ref_id) };
  });
  const positionRows = await q.selectFrom('positions as p').leftJoin('deals as d', 'd.id', 'p.deal_id').innerJoin('parties as b', 'b.id', 'p.builder_party_id').leftJoin('parties as s', 's.id', 'p.supplier_party_id')
    .select(['p.id', 'p.kind', 'p.status', 'p.exposure_rials', 'p.fee_rials', 'p.created_at', 'p.closed_at', 'd.case_id', 'b.name as builder', 's.name as supplier'])
    .orderBy(sql`p.status = 'open'`, 'desc').orderBy('p.id', 'desc').execute();
  const positions = await mapAsync(positionRows, async (p) => ({
    id: p.id, kind: p.kind as PositionKind, status: p.status, exposureRials: p.exposure_rials, feeRials: p.fee_rials, caseId: p.case_id, builderName: p.builder, supplierName: p.supplier, createdAt: p.created_at, closedAt: p.closed_at,
    investedRials: -Number(await balance(deps, `position:${p.id}`)),
    allocations: await q.selectFrom('position_allocations as a').innerJoin('parties as x', 'x.id', 'a.investor_party_id')
      .select(['x.name as investorName', 'a.amount_rials as amountRials']).where('a.position_id', '=', p.id).orderBy('a.investor_party_id').execute(),
  }));
  return { poolCashRials: await poolCash(deps), feesRials: Number(await balance(deps, 'platform:fees')), investors, limits, positions, profitShareBp: PLATFORM_PROFIT_SHARE_BP };
}
