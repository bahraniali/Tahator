/**
 * The ledger: double-entry journals whose postings always sum to zero; nothing is ever edited or deleted (database triggers refuse).
 *
 * Accounts (a positive balance means the holder is owed that much):
 *   party:<id>        a party's claim inside deals (a delivery by A to B: A +V, B −V)
 *   retention:<id>    the part of a party's claim held back as good-performance retention until settlement
 *   suspense:<id>     value frozen by a dispute (id = dispute id)
 *   capital:<id>      what the platform owes an investor (contributions and their share of results)
 *   pool              the platform's cash; negative = cash held
 *   position:<id>     money the platform has put into a position; negative = asset held
 *   platform:fees     the platform's own income
 *
 * Rules: one function writes journals (postJournal) and checks the zero sum, integer amounts and the cap;
 * a journal with a ref is written once (repeating the same ref returns the first journal).
 * Never: updates or deletes a posting; a correction is a new journal.
 */
import { audit, requirePerm, nowIso, type Actor, type Deps } from '../context.ts';
import { DomainError, NotFound } from '../../lib/errors.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { mapAsync } from '../../lib/async.ts';

export interface PostingInput { account: string; amount: number }
export interface JournalInput { dealId?: number | null; kind: string; memo: string; ref?: string; lines: PostingInput[] }

/** A ledger sum read as text and turned into bigint, so totals never lose precision. */
const sumText = sql<string>`CAST(COALESCE(SUM(p.amount_rials), 0) AS CHAR)`;

/** Writes one balanced journal; must run inside the caller's transaction when it is part of a larger change. */
export async function postJournal(deps: Deps, actor: Actor | null, j: JournalInput): Promise<number> {
  const lines = j.lines.filter((l) => l.amount !== 0);
  if (lines.length < 2) throw new DomainError('سند حسابداری باید دست‌کم دو طرف داشته باشد.', 'form');
  let sum = 0n;
  for (const l of lines) {
    if (!isValidRials(l.amount)) throw new DomainError('مبلغ سند درست نیست.', 'form');
    if (!/^(party|retention|suspense|capital|position):\d+$|^pool$|^platform:fees$/.test(l.account)) throw new Error(`unknown account ${l.account}`);
    sum += BigInt(l.amount);
  }
  if (sum !== 0n) throw new Error('journal does not balance');
  return deps.db.tx(async () => {
    if (j.ref) {
      const prev = await deps.db.q.selectFrom('journals').select('id').where('ref', '=', j.ref).executeTakeFirst();
      if (prev) return prev.id;
    }
    const id = idOf(await deps.db.q.insertInto('journals').values({
      deal_id: j.dealId ?? null, kind: j.kind, memo: j.memo, ref: j.ref ?? null, created_by: actor?.userId ?? null, at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await deps.db.q.insertInto('postings').values(lines.map((l) => ({ journal_id: id, account: l.account, amount_rials: l.amount }))).execute();
    return id;
  });
}

/** Balance of an account, optionally limited to one deal's journals. */
export async function balance(deps: Deps, account: string, dealId?: number): Promise<bigint> {
  let q = deps.db.q.selectFrom('postings as p').select(sumText.as('s')).where('p.account', '=', account);
  if (dealId !== undefined) q = q.innerJoin('journals as j', 'j.id', 'p.journal_id').where('j.deal_id', '=', dealId);
  return BigInt((await q.executeTakeFirstOrThrow()).s);
}

/** Every non-zero account of one deal (used by the settlement gate and the deal page). */
export async function dealBalances(deps: Deps, dealId: number): Promise<{ account: string; rials: number }[]> {
  const rows = await deps.db.q.selectFrom('postings as p').innerJoin('journals as j', 'j.id', 'p.journal_id')
    .select(['p.account', sql<number>`SUM(p.amount_rials)`.as('rials')])
    .where('j.deal_id', '=', dealId).groupBy('p.account').having(sql`SUM(p.amount_rials)`, '<>', 0).orderBy('p.account').execute();
  return rows.map((r) => ({ account: r.account, rials: Number(r.rials) }));
}

/** Journals of a deal with their postings, newest first. */
export async function dealLedger(deps: Deps, actor: Actor, dealId: number) {
  requirePerm(actor, 'ledger.read');
  const deal = await deps.db.q.selectFrom('deals').select('id').where('id', '=', dealId).executeTakeFirst();
  if (!deal) throw new NotFound();
  const journals = await deps.db.q.selectFrom('journals').select(['id', 'kind', 'memo', 'at']).where('deal_id', '=', dealId).orderBy('id', 'desc').execute();
  return {
    journals: await mapAsync(journals, async (j) => ({
      ...j,
      postings: await deps.db.q.selectFrom('postings').select(['account', 'amount_rials as amount']).where('journal_id', '=', j.id).orderBy('id').execute(),
    })),
    balances: await dealBalances(deps, dealId),
    accountNames: await accountNames(deps),
  };
}

/** Human names for accounts (party names instead of ids). */
export async function accountNames(deps: Deps): Promise<Record<string, string>> {
  const out: Record<string, string> = { pool: 'صندوق نقد مجموعه', 'platform:fees': 'درآمد مجموعه' };
  for (const p of await deps.db.q.selectFrom('parties').select(['id', 'name']).execute()) {
    out[`party:${p.id}`] = p.name;
    out[`retention:${p.id}`] = `حسن انجام کار ${p.name}`;
    out[`capital:${p.id}`] = `سرمایه ${p.name}`;
  }
  return out;
}

/** All account balances of the company (finance view); the total is always zero. */
export async function accountsSummary(deps: Deps, actor: Actor) {
  requirePerm(actor, 'ledger.read');
  await audit(deps, actor, 'ledger.view', 'ledger', null);
  const rows = await deps.db.q.selectFrom('postings as p').select(['p.account', sql<number>`SUM(p.amount_rials)`.as('rials')])
    .groupBy('p.account').having(sql`SUM(p.amount_rials)`, '<>', 0).orderBy('p.account').execute();
  const total = BigInt((await deps.db.q.selectFrom('postings as p').select(sumText.as('s')).executeTakeFirstOrThrow()).s);
  return { accounts: rows.map((r) => ({ account: r.account, rials: Number(r.rials) })), names: await accountNames(deps), balanced: total === 0n };
}
