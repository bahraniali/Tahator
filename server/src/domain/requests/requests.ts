/**
 * Incoming requests (a supplier offering goods, a builder needing them, or a cash purchase) and opening a case from one.
 *
 * Rules: a request from the portal is always for the requesting party; opening a case links the request and marks it in_case.
 * Never: lets a party file a request on behalf of another party.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { assertParty } from '../parties/parties.ts';
import { openCase, type Side } from '../board/cases.ts';
import { isValidRials } from '../../../../shared/money.ts';

export type Direction = 'offer' | 'need' | 'purchase';

export interface RequestInput { partyId?: number; direction: Direction; category: string; title: string; description?: string; estValueRials?: number; region?: string; urgency?: 'normal' | 'soon' | 'urgent' }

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
  await assertParty(deps, actor.orgId, partyId);
  ensure(['offer', 'need', 'purchase'].includes(input.direction), 'نوع درخواست را انتخاب کنید.', 'direction');
  ensure(input.title.trim().length >= 3, 'عنوان درخواست را بنویسید.', 'title');
  ensure(input.category.trim().length >= 2, 'دسته را انتخاب کنید.', 'category');
  if (input.estValueRials != null) ensure(isValidRials(input.estValueRials) && input.estValueRials >= 0, 'ارزش تقریبی را درست وارد کنید.', 'estValueRials');
  const id = (await deps.db.run(
      'INSERT INTO requests (org_id, party_id, direction, category, title, description, est_value_rials, region, urgency, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      actor.orgId, partyId, input.direction, input.category.trim(), input.title.trim(), input.description?.trim() || null, input.estValueRials ?? null, input.region ?? null, input.urgency ?? 'normal',
      actor.kind === 'party' ? 'portal' : 'staff', actor.userId, nowIso(deps),
    )).id;
  await audit(deps, actor, 'request.create', 'request', id);
  return id;
}

/** New requests waiting for a broker. */
export async function listRequests(deps: Deps, actor: Actor, status: 'new' | 'in_case' | 'closed' = 'new') {
  requirePerm(actor, 'cases.read');
  return await deps.db.all(
      `SELECT r.id, r.party_id partyId, p.name partyName, r.direction, r.category, r.title, r.description, r.est_value_rials estValueRials, r.region, r.urgency, r.source, r.case_id caseId, r.created_at createdAt
     FROM requests r JOIN parties p ON p.id = r.party_id WHERE r.org_id = ? AND r.status = ? ORDER BY CASE r.urgency WHEN 'urgent' THEN 0 WHEN 'soon' THEN 1 ELSE 2 END, r.id`, actor.orgId, status,
    );
}

/** Opens a case from a request; the requester joins on the side that matches the request. */
export async function openCaseFromRequest(deps: Deps, actor: Actor, requestId: number): Promise<number> {
  requirePerm(actor, 'cases.write');
  return await deps.db.tx(async () => {
      const r = await deps.db.get<{ id: number; party_id: number; direction: Direction; title: string; status: string }>('SELECT * FROM requests WHERE id = ? AND org_id = ?', requestId, actor.orgId);
      if (!r) throw new NotFound('درخواست پیدا نشد.');
      ensure(r.status === 'new', 'برای این درخواست قبلاً پرونده باز شده است.', 'form');
      const side: Side = r.direction === 'offer' ? 'supplier' : r.direction === 'need' ? 'builder' : 'buyer';
      const caseId = await openCase(deps, actor, { kind: r.direction === 'purchase' ? 'purchase' : 'barter', title: r.title, parties: [{ partyId: r.party_id, side }], requestId: r.id });
      await deps.db.run("UPDATE requests SET status = 'in_case', case_id = ? WHERE id = ?", caseId, r.id);
      return caseId;
    });
}
