/**
 * A supplier's activity scope (decision 0039): the goods and services it works in, picked from the category table, and the provinces or
 * cities where it works; «whom to ask for a price» suggests suppliers by this scope (needs.ts suggestSuppliers).
 *
 * Rules: an item or a whole group (a top category) may be picked; no area means everywhere; the list is replaced as a whole.
 * Never: accepts a category that is not in the table; keeps an area longer than the column.
 */
import { audit, requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import { assertParty } from './parties.ts';

export interface PartyScope { categoryIds: number[]; regions: string[] }

/** The scope of one party. */
export async function partyScope(deps: Deps, partyId: number): Promise<PartyScope> {
  const cats = await deps.db.q.selectFrom('party_categories').select('category_id').where('party_id', '=', partyId).orderBy('category_id').execute();
  const p = await deps.db.q.selectFrom('parties').select('regions').where('id', '=', partyId).executeTakeFirst();
  return { categoryIds: cats.map((c) => c.category_id), regions: (p?.regions ?? '').split('، ').map((x) => x.trim()).filter(Boolean) };
}

/** Replaces a party's goods-and-services scope and its areas. */
export async function setPartyScope(deps: Deps, actor: Actor, partyId: number, input: { categoryIds: number[]; regions: string[] }): Promise<void> {
  requirePerm(actor, 'parties.write');
  await assertParty(deps, partyId);
  const ids = [...new Set((input.categoryIds ?? []).map(Number))];
  ensure(ids.every((x) => Number.isSafeInteger(x) && x > 0) && ids.length <= 200, 'حوزهٔ کار را از فهرست انتخاب کنید.', 'categoryIds');
  if (ids.length) {
    const found = await deps.db.q.selectFrom('categories').select('id').where('id', 'in', ids).execute();
    ensure(found.length === ids.length, 'حوزهٔ کار را از فهرست انتخاب کنید.', 'categoryIds');
  }
  const regions = [...new Set((input.regions ?? []).map((r) => String(r).replace(/[،,]/g, ' ').trim()).filter(Boolean))];
  const text = regions.join('، ');
  ensure(text.length <= 500, 'فهرست شهرها و استان‌ها بلند است؛ کوتاه‌ترش کنید.', 'regions');
  await deps.db.tx(async () => {
    await deps.db.q.deleteFrom('party_categories').where('party_id', '=', partyId).execute();
    if (ids.length) await deps.db.q.insertInto('party_categories').values(ids.map((category_id) => ({ party_id: partyId, category_id }))).execute();
    await deps.db.q.updateTable('parties').set({ regions: text || null }).where('id', '=', partyId).execute();
    await audit(deps, actor, 'party.scope', 'party', partyId, { categories: ids.length, regions: regions.length });
  });
}
