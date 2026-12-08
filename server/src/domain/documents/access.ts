/**
 * Decides whether an actor may read or attach files of an owner (party, project, asset, case, obligation, dispute, contract, catalog item).
 *
 * Rules: staff need documents.read; a party actor may only reach owners that belong to them or to a case they take part in.
 * Never: answers 403 for a row of someone else (it is 404, so existence does not leak).
 */
import type { Actor, Deps } from '../context.ts';
import { requirePerm } from '../context.ts';
import { NotFound } from '../../lib/errors.ts';
import type { OwnerType } from './documents.ts';

const TABLE = { party: 'parties', project: 'projects', asset: 'assets', case: 'cases', obligation: 'obligations', dispute: 'disputes', contract: 'contracts', offering: 'offerings' } as const satisfies Record<OwnerType, string>;

/** Throws NotFound unless the owner exists in the actor's organisation and the actor may reach it. */
export async function assertOwnerAccess(deps: Deps, actor: Actor, type: OwnerType, id: number): Promise<void> {
  const table = TABLE[type];
  if (!table) throw new NotFound();
  if (!(await deps.db.q.selectFrom(table).select('id').where('id', '=', id).executeTakeFirst())) throw new NotFound();
  if (actor.kind === 'staff') {
    requirePerm(actor, 'documents.read');
    return;
  }
  const p = actor.partyId;
  const ok = await (async () => {
      if (p === null) return false;
      const q = deps.db.q;
      switch (type) {
        case 'party': return id === p;
        case 'case': return !!(await q.selectFrom('case_parties').select('case_id').where('case_id', '=', id).where('party_id', '=', p).executeTakeFirst());
        case 'obligation': return !!(await q.selectFrom('obligations').select('id').where('id', '=', id)
          .where((eb) => eb.or([eb('obligor_party_id', '=', p), eb('beneficiary_party_id', '=', p)])).executeTakeFirst());
        case 'dispute': return !!(await q.selectFrom('disputes as d').innerJoin('case_parties as cp', 'cp.case_id', 'd.case_id').select('d.id')
          .where('d.id', '=', id).where('cp.party_id', '=', p).executeTakeFirst());
        case 'contract': return !!(await q.selectFrom('contracts as k').innerJoin('deals as d', 'd.id', 'k.deal_id').innerJoin('case_parties as cp', 'cp.case_id', 'd.case_id')
          .select('k.id').where('k.id', '=', id).where('cp.party_id', '=', p).executeTakeFirst());
        case 'asset': return !!(await q.selectFrom('assets').select('id').where('id', '=', id).where('owner_party_id', '=', p).executeTakeFirst());
        case 'offering': return !!(await q.selectFrom('offerings').select('id').where('id', '=', id).where('supplier_party_id', '=', p).executeTakeFirst());
        case 'project': return !!(await q.selectFrom('projects').select('id').where('id', '=', id).where('builder_party_id', '=', p).executeTakeFirst());
      }
    })();
  if (!ok) throw new NotFound();
}
