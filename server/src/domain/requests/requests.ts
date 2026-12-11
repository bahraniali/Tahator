/**
 * Incoming requests (a supplier offering goods, a builder needing them, or a cash purchase). Taking one turns it into a need
 * (work/needs.ts takeRequest).
 *
 * Rules: a request from the portal is always for the requesting party.
 * Never: lets a party file a request on behalf of another party.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import { assertParty } from '../parties/parties.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { resolveCategory } from '../catalog/categories.ts';

export type Direction = 'offer' | 'need' | 'purchase';

export interface RequestInput { partyId?: number; direction: Direction; categoryId?: number | null; category?: string; title: string; description?: string; estValueRials?: number; region?: string; urgency?: 'normal' | 'soon' | 'urgent' }

/** Records a request. Staff choose the party; a party actor always files for itself. */
export async function createRequest(deps: Deps, actor: Actor, input: RequestInput): Promise<number> {
  let partyId: number;
  if (actor.kind === 'party') {
    partyId = actor.partyId!;
  } else {
    requirePerm(actor, 'requests.write');
    ensure(input.partyId, 'درخواست‌کننده را انتخاب کنید.', 'partyId');
    partyId = input.partyId!;
  }
  await assertParty(deps, partyId);
  ensure(['offer', 'need', 'purchase'].includes(input.direction), 'نوع درخواست را انتخاب کنید.', 'direction');
  ensure(input.title.trim().length >= 3, 'عنوان درخواست را بنویسید.', 'title');
  const cat = await resolveCategory(deps, input);
  if (input.estValueRials != null) ensure(isValidRials(input.estValueRials) && input.estValueRials >= 0, 'ارزش تقریبی را درست وارد کنید.', 'estValueRials');
  const id = idOf(await deps.db.q.insertInto('requests').values({
    party_id: partyId, direction: input.direction, category: cat.name, category_id: cat.id, title: input.title.trim(), description: input.description?.trim() || null,
    est_value_rials: input.estValueRials ?? null, region: input.region ?? null, urgency: input.urgency ?? 'normal',
    source: actor.kind === 'party' ? 'portal' : 'staff', created_by: actor.userId, created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'request.create', 'request', id);
  return id;
}

/** Requests in one status, the most urgent first. */
export async function listRequests(deps: Deps, actor: Actor, status: 'new' | 'in_case' | 'closed' = 'new') {
  requirePerm(actor, 'cases.read');
  return deps.db.q.selectFrom('requests as r').innerJoin('parties as p', 'p.id', 'r.party_id')
    .select(['r.id', 'r.party_id as partyId', 'p.name as partyName', 'r.direction', 'r.category', 'r.category_id as categoryId', 'r.title', 'r.description', 'r.est_value_rials as estValueRials',
      'r.region', 'r.urgency', 'r.source', 'r.case_id as caseId', 'r.created_at as createdAt'])
    .where('r.status', '=', status)
    .orderBy(sql`CASE r.urgency WHEN 'urgent' THEN 0 WHEN 'soon' THEN 1 ELSE 2 END`).orderBy('r.id')
    .execute();
}
