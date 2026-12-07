/**
 * Decides whether an actor may read or attach files of an owner (party, project, asset, case, obligation, dispute, contract).
 *
 * Rules: staff need documents.read; a party actor may only reach owners that belong to them or to a case they take part in.
 * Never: answers 403 for a row of someone else (it is 404, so existence does not leak).
 */
import type { Actor, Deps } from '../context.ts';
import { requirePerm } from '../context.ts';
import { NotFound } from '../../lib/errors.ts';
import type { OwnerType } from './documents.ts';

const TABLE: Record<OwnerType, string> = { party: 'parties', project: 'projects', asset: 'assets', case: 'cases', obligation: 'obligations', dispute: 'disputes', contract: 'contracts' };

/** Throws NotFound unless the owner exists in the actor's organisation and the actor may reach it. */
export async function assertOwnerAccess(deps: Deps, actor: Actor, type: OwnerType, id: number): Promise<void> {
  const table = TABLE[type];
  if (!table) throw new NotFound();
  if (!(await deps.db.get(`SELECT 1 FROM ${table} WHERE id = ? AND org_id = ?`, id, actor.orgId))) throw new NotFound();
  if (actor.kind === 'staff') {
    requirePerm(actor, 'documents.read');
    return;
  }
  const p = actor.partyId;
  const ok = await (async () => {
      switch (type) {
        case 'party': return id === p;
        case 'case': return !!(await deps.db.get('SELECT 1 FROM case_parties WHERE case_id = ? AND party_id = ?', id, p));
        case 'obligation': return !!(await deps.db.get('SELECT 1 FROM obligations WHERE id = ? AND (obligor_party_id = ? OR beneficiary_party_id = ?)', id, p, p));
        case 'dispute': return !!(await deps.db.get('SELECT 1 FROM disputes d JOIN case_parties cp ON cp.case_id = d.case_id WHERE d.id = ? AND cp.party_id = ?', id, p));
        case 'contract': return !!(await deps.db.get('SELECT 1 FROM contracts k JOIN deals d ON d.id = k.deal_id JOIN case_parties cp ON cp.case_id = d.case_id WHERE k.id = ? AND cp.party_id = ?', id, p));
        case 'asset': return !!(await deps.db.get('SELECT 1 FROM assets WHERE id = ? AND owner_party_id = ?', id, p));
        case 'project': return !!(await deps.db.get('SELECT 1 FROM projects WHERE id = ? AND builder_party_id = ?', id, p));
      }
    })();
  if (!ok) throw new NotFound();
}
