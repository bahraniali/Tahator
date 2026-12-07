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

export interface PostingInput { account: string; amount: number }
export interface JournalInput { orgId: number; dealId?: number | null; kind: string; memo: string; ref?: string; lines: PostingInput[] }

/** Writes one balanced journal; must run inside the caller's transaction when it is part of a larger change. */
export function postJournal(deps: Deps, actor: Actor | null, j: JournalInput): number {
  const lines = j.lines.filter((l) => l.amount !== 0);
  if (lines.length < 2) throw new DomainError('سند حسابداری باید دست‌کم دو طرف داشته باشد.', 'form');
  let sum = 0n;
  for (const l of lines) {
    if (!isValidRials(l.amount)) throw new DomainError('مبلغ سند درست نیست.', 'form');
    if (!/^(party|retention|suspense|capital|position):\d+$|^pool$|^platform:fees$/.test(l.account)) throw new Error(`unknown account ${l.account}`);
    sum += BigInt(l.amount);
  }
  if (sum !== 0n) throw new Error('journal does not balance');
  return deps.db.tx(() => {
    if (j.ref) {
      const prev = deps.db.get<{ id: number }>('SELECT id FROM journals WHERE org_id = ? AND ref = ?', j.orgId, j.ref);
      if (prev) return prev.id;
    }
    const id = deps.db.run('INSERT INTO journals (org_id, deal_id, kind, memo, ref, created_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      j.orgId, j.dealId ?? null, j.kind, j.memo, j.ref ?? null, actor?.userId ?? null, nowIso(deps)).id;
    for (const l of lines) deps.db.run('INSERT INTO postings (journal_id, org_id, account, amount_rials) VALUES (?, ?, ?, ?)', id, j.orgId, l.account, l.amount);
    return id;
  });
}

/** Balance of an account, optionally limited to one deal's journals. */
export function balance(deps: Deps, orgId: number, account: string, dealId?: number): bigint {
  return dealId === undefined
    ? deps.db.sumBig('SELECT COALESCE(SUM(amount_rials), 0) s FROM postings WHERE org_id = ? AND account = ?', orgId, account)
    : deps.db.sumBig('SELECT COALESCE(SUM(p.amount_rials), 0) s FROM postings p JOIN journals j ON j.id = p.journal_id WHERE p.org_id = ? AND p.account = ? AND j.deal_id = ?', orgId, account, dealId);
}

/** Every non-zero account of one deal (used by the settlement gate and the deal page). */
export function dealBalances(deps: Deps, orgId: number, dealId: number): { account: string; rials: number }[] {
  return deps.db.all<{ account: string; rials: number }>(
    `SELECT p.account, SUM(p.amount_rials) rials FROM postings p JOIN journals j ON j.id = p.journal_id
     WHERE p.org_id = ? AND j.deal_id = ? GROUP BY p.account HAVING SUM(p.amount_rials) <> 0 ORDER BY p.account`, orgId, dealId,
  );
}

/** Journals of a deal with their postings, newest first. */
export function dealLedger(deps: Deps, actor: Actor, dealId: number) {
  requirePerm(actor, 'ledger.read');
  const deal = deps.db.get('SELECT id FROM deals WHERE id = ? AND org_id = ?', dealId, actor.orgId);
  if (!deal) throw new NotFound();
  const journals = deps.db.all<{ id: number; kind: string; memo: string; at: string }>('SELECT id, kind, memo, at FROM journals WHERE org_id = ? AND deal_id = ? ORDER BY id DESC', actor.orgId, dealId);
  return {
    journals: journals.map((j) => ({ ...j, postings: deps.db.all<{ account: string; amount: number }>('SELECT account, amount_rials amount FROM postings WHERE journal_id = ? ORDER BY id', j.id) })),
    balances: dealBalances(deps, actor.orgId, dealId),
    accountNames: accountNames(deps, actor.orgId),
  };
}

/** Human names for accounts (party names instead of ids). */
export function accountNames(deps: Deps, orgId: number): Record<string, string> {
  const out: Record<string, string> = { pool: 'صندوق نقد مجموعه', 'platform:fees': 'درآمد مجموعه' };
  for (const p of deps.db.all<{ id: number; name: string }>('SELECT id, name FROM parties WHERE org_id = ?', orgId)) {
    out[`party:${p.id}`] = p.name;
    out[`retention:${p.id}`] = `حسن انجام کار ${p.name}`;
    out[`capital:${p.id}`] = `سرمایه ${p.name}`;
  }
  return out;
}

/** All account balances of the organisation (finance view); the total is always zero. */
export function accountsSummary(deps: Deps, actor: Actor) {
  requirePerm(actor, 'ledger.read');
  audit(deps, actor, 'ledger.view', 'ledger', null);
  const rows = deps.db.all<{ account: string; rials: number }>('SELECT account, SUM(amount_rials) rials FROM postings WHERE org_id = ? GROUP BY account HAVING SUM(amount_rials) <> 0 ORDER BY account', actor.orgId);
  const total = deps.db.sumBig('SELECT COALESCE(SUM(amount_rials), 0) FROM postings WHERE org_id = ?', actor.orgId);
  return { accounts: rows, names: accountNames(deps, actor.orgId), balanced: total === 0n };
}
