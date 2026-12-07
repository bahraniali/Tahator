/**
 * Fractional barter: one asset is worth more than any single supplier's goods, so a mother case splits it among several suppliers,
 * each in its own child case (its own qualification, deal, contract and obligations).
 *
 * Rules: only a mother case of type «چندطرفه» opens children, before its committee stage; each child joins the mother's builder and one supplier;
 * the asset's shares are committed by the children's deals, so the 100 % cap holds across all of them;
 * the mother's gates look at all children (see deals.ts: dealIdsForCase) and it cannot leave structuring until every child has passed qualification.
 * Never: lets one supplier see another supplier's child case in the portal.
 */
import { requirePerm, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure } from '../../lib/errors.ts';
import { caseEvent, getCaseRow, joinCase, openCase } from './cases.ts';

export async function createChildCase(deps: Deps, actor: Actor, parentId: number, input: { supplierPartyId: number; title?: string }): Promise<number> {
  requirePerm(actor, 'cases.write');
  return deps.db.tx(async () => {
    const p = await getCaseRow(deps, parentId);
    ensure(p.status === 'active', 'این پرونده بسته است.', 'form');
    ensure(p.barter_type === 'fractional' && p.parent_case_id == null, 'زیرپرونده فقط برای تهاتر چندطرفه ساخته می‌شود؛ اول نوع تهاتر را «چندطرفه» کنید.', 'form');
    ensure(['intake', 'screening', 'qualification', 'structuring'].includes(p.stage_key), 'پس از کمیته ریسک زیرپرونده تازه اضافه نمی‌شود.', 'form');
    const q = deps.db.q;
    const builder = await q.selectFrom('case_parties').select('party_id').where('case_id', '=', p.id).where('side', '=', 'builder').executeTakeFirst();
    if (!builder) throw new DomainError('اول سازنده را به پرونده مادر اضافه کنید.', 'form');
    const taken = await q.selectFrom('cases as c').innerJoin('case_parties as cp', 'cp.case_id', 'c.id').select('c.id')
      .where('c.parent_case_id', '=', p.id).where('cp.party_id', '=', input.supplierPartyId).where('cp.side', '=', 'supplier').where('c.status', '=', 'active').executeTakeFirst();
    ensure(!taken, 'این تأمین‌کننده زیرپرونده دارد.', 'supplierPartyId');
    const supplierName = (await q.selectFrom('parties').select('name').where('id', '=', input.supplierPartyId).executeTakeFirst())?.name;
    if (!supplierName) throw new DomainError('تأمین‌کننده را انتخاب کنید.', 'supplierPartyId');
    const id = await openCase(deps, actor, {
      kind: 'barter', barterType: 'simple', parentCaseId: p.id, title: input.title?.trim() || `${p.title} — سهم ${supplierName}`,
      parties: [{ partyId: builder.party_id, side: 'builder' }, { partyId: input.supplierPartyId, side: 'supplier' }],
    });
    await joinCase(deps, actor, p.id, input.supplierPartyId, 'supplier');
    await caseEvent(deps, actor, p.id, 'child', `زیرپرونده برای «${supplierName}» باز شد.`);
    return id;
  });
}
