/**
 * The documents a case needs (سند، پروانه، کارت ملی) and which of them are already on file: a deed or permit on the case's
 * project, an id card on its builder (or buyer), or any of them on the case itself (decision 0036).
 *
 * Rules: the list comes from CASE_DOCUMENTS in the glossary; a missing document never blocks the case, it shows as missing.
 * Never: returns the files themselves (only ids, read through the access-checked route).
 */
import type { Deps } from '../context.ts';
import { CASE_DOCUMENTS } from '../../../../shared/glossary.ts';

export async function caseDocuments(deps: Deps, c: { id: number; kind: string; project_id: number | null }) {
  const need = CASE_DOCUMENTS[c.kind] ?? [];
  if (!need.length) return [];
  const party = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', c.id).where('side', 'in', ['builder', 'buyer']).executeTakeFirst();
  const docs = await deps.db.q.selectFrom('documents').select(['id', 'kind', 'owner_type', 'owner_id'])
    .where((eb) => eb.or([
      eb.and([eb('owner_type', '=', 'case'), eb('owner_id', '=', c.id)]),
      ...(c.project_id ? [eb.and([eb('owner_type', '=', 'project'), eb('owner_id', '=', c.project_id)])] : []),
      ...(party ? [eb.and([eb('owner_type', '=', 'party'), eb('owner_id', '=', party.party_id)])] : []),
    ]))
    .where('kind', 'in', need.map((n) => n.kind)).orderBy('id', 'desc').execute();
  return need.map((n) => {
    const d = docs.find((x) => x.kind === n.kind);
    return { kind: n.kind, label: n.label, documentId: d?.id ?? null };
  });
}
