/**
 * Requests: the one entry for everything incoming (owner 2026-12-14, decision 0043). A request is the envelope (who, which project,
 * how it is paid, how urgent, from where); a builder's need request holds one or more items, and each item is a need (work/needs.ts)
 * that runs its own way to an agreement. The other kinds are a supplier offering goods or services and someone offering an asset.
 *
 * Rules: a request is a need by default; «خرید نقدی» is a need paid in cash; a request from the portal is always for the requesting party
 * and waits as «تازه» until an expert accepts it (its items wait as «new» needs); a staff member who can work on needs files one that
 * starts in progress; accepting or dropping runs in db.tx so a request is reviewed once.
 * Never: lets a party file a request on behalf of another party; drops an item that is already in an agreement.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, can, nowIso, requirePerm } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { assertParty } from '../parties/parties.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { resolveCategory } from '../catalog/categories.ts';
import { checkNeedInput, modeOf, type NeedInput, type NeedMode } from '../work/needs.ts';

/** need (default), offer (a supplier sells goods or services), asset (property, car, coin… on offer); purchase is read as a cash need. */
export type Direction = 'need' | 'offer' | 'asset' | 'purchase';
export const MAX_ITEMS = 30;

export interface RequestInput {
  partyId?: number; direction?: Direction; projectId?: number | null; modes?: ('cash' | 'barter')[] | null; mode?: NeedMode | null;
  /** The items of a need request; each becomes a need. */
  items?: NeedInput[];
  /** The one thing of an offer or asset request (and of an old one-line need request). */
  categoryId?: number | null; category?: string; title?: string; description?: string; estValueRials?: number; region?: string; urgency?: 'normal' | 'soon' | 'urgent';
}

/** Files a request and returns it with the ids of its items in the order given, so the form can attach each item's photos and plans. */
export async function createRequestWithItems(deps: Deps, actor: Actor, input: RequestInput): Promise<{ id: number; itemIds: number[] }> {
  const id = await createRequest(deps, actor, input);
  const items = await deps.db.q.selectFrom('needs').select('id').where('request_id', '=', id).orderBy('id').execute();
  return { id, itemIds: items.map((x) => x.id) };
}

/** Records a request with its items. Staff choose the party; a party actor always files for itself. */
export async function createRequest(deps: Deps, actor: Actor, input: RequestInput): Promise<number> {
  let partyId: number;
  if (actor.kind === 'party') {
    partyId = actor.partyId!;
  } else {
    requirePerm(actor, 'requests.write');
    ensure(input.partyId, 'درخواست‌کننده را انتخاب کنید.', 'partyId');
    partyId = input.partyId!;
  }
  await assertParty(deps, partyId, 'partyId');
  let direction = input.direction ?? 'need';
  let mode: NeedMode | null = input.modes?.length ? modeOf(input.modes) : input.mode ?? null;
  if (direction === 'purchase') { direction = 'need'; mode = 'cash'; }
  ensure(['offer', 'need', 'asset'].includes(direction), 'نوع درخواست را انتخاب کنید.', 'direction');
  ensure(['normal', 'soon', 'urgent'].includes(input.urgency ?? 'normal'), 'فوریت را انتخاب کنید.', 'urgency');
  if (input.estValueRials != null) ensure(isValidRials(input.estValueRials) && input.estValueRials >= 0, 'ارزش تقریبی را درست وارد کنید.', 'estValueRials');
  const staffWorks = actor.kind === 'staff' && can(actor, 'offers.write');
  // a builder with exactly one project files for it unless another is named
  if (direction === 'need' && !input.projectId) {
    const own = await deps.db.q.selectFrom('projects').select('id').where('builder_party_id', '=', partyId).limit(2).execute();
    if (own.length === 1) input = { ...input, projectId: own[0]!.id };
  }

  // a need request: its items, checked like any need (an old one-line form sends the item in the request's own fields)
  let items: Awaited<ReturnType<typeof checkNeedInput>>[] = [];
  if (direction === 'need') {
    const raw = input.items?.length ? input.items : (input.title?.trim() ? [{ title: input.title, categoryId: input.categoryId ?? null, category: input.category, estValueRials: input.estValueRials ?? null }] : []);
    ensure(raw.length > 0, 'دست‌کم یک قلم بنویسید.', 'items');
    ensure(raw.length <= MAX_ITEMS, `هر درخواست حداکثر ${MAX_ITEMS.toLocaleString('fa-IR')} قلم دارد.`, 'items');
    for (const [i, it] of raw.entries()) {
      try { items.push(await checkNeedInput(deps, partyId, { ...it, projectId: input.projectId ?? null, mode, modes: null })); }
      catch (e) { const m = (e as Error).message; ensure(false, raw.length > 1 ? `قلم ${(i + 1).toLocaleString('fa-IR')}: ${m}` : m, 'items'); }
    }
  }
  if (direction !== 'need') ensure((input.title?.trim().length ?? 0) >= 3, 'عنوان درخواست را بنویسید.', 'title');
  if (input.projectId && direction !== 'need') {
    const p = await deps.db.q.selectFrom('projects').select('builder_party_id').where('id', '=', input.projectId).executeTakeFirst();
    ensure(p && p.builder_party_id === partyId, 'این پروژه مال همین طرف نیست.', 'projectId');
  }
  const cat = direction === 'need'
    ? (items[0]?.category_id ? await resolveCategory(deps, { categoryId: items[0].category_id }) : null)
    : (input.categoryId || input.category ? await resolveCategory(deps, input) : null);
  const title = direction === 'need'
    ? (input.title?.trim() && input.items?.length ? input.title.trim() : items.length > 1 ? `${items[0]!.title} و ${(items.length - 1).toLocaleString('fa-IR')} قلم دیگر` : items[0]!.title)
    : input.title!.trim();
  const now = nowIso(deps);
  return deps.db.tx(async () => {
    const id = idOf(await deps.db.q.insertInto('requests').values({
      party_id: partyId, project_id: input.projectId ?? null, direction, mode, category: cat?.name ?? null, category_id: cat?.id ?? null, title: title.slice(0, 200),
      description: input.description?.trim() || null, est_value_rials: direction === 'need' ? (items.reduce((s, x) => s + (x.est_value_rials ?? 0), 0) || null) : input.estValueRials ?? null,
      region: input.region?.trim() || null, urgency: input.urgency ?? 'normal', status: direction === 'need' && staffWorks ? 'in_case' : 'new',
      source: actor.kind === 'party' ? 'portal' : 'staff', created_by: actor.userId, created_at: now,
    }).executeTakeFirstOrThrow());
    if (items.length) {
      const owner = (await deps.db.q.selectFrom('parties').select('account_owner_user_id').where('id', '=', partyId).executeTakeFirstOrThrow()).account_owner_user_id;
      for (const it of items) {
        await deps.db.q.insertInto('needs').values({
          ...it, builder_party_id: partyId, owner_user_id: owner ?? (actor.kind === 'staff' ? actor.userId : null), request_id: id, status: staffWorks ? 'open' : 'new',
          created_by: actor.userId, created_at: now, updated_at: now,
        }).execute();
      }
    }
    await audit(deps, actor, 'request.create', 'request', id, { direction, items: items.length });
    return id;
  });
}

/** Drops a request that waits for review, with a reason; its waiting items go with it. */
export async function dropRequest(deps: Deps, actor: Actor, requestId: number, reason: string): Promise<void> {
  requirePerm(actor, 'offers.write');
  ensure(reason?.trim(), 'بنویسید چرا این درخواست کنار می‌رود.', 'reason');
  await deps.db.tx(async () => {
    const r = await deps.db.q.selectFrom('requests').select(['id', 'status']).where('id', '=', requestId).forUpdate().executeTakeFirst();
    if (!r) throw new NotFound('درخواست پیدا نشد.');
    ensure(r.status === 'new', 'این درخواست قبلاً بررسی شده است.', 'form');
    await deps.db.q.updateTable('requests').set({ status: 'closed', closed_note: reason.trim().slice(0, 300) }).where('id', '=', requestId).execute();
    await deps.db.q.updateTable('needs').set({ status: 'dropped', status_reason: reason.trim().slice(0, 300), updated_at: nowIso(deps) })
      .where('request_id', '=', requestId).where('status', '=', 'new').execute();
  });
  await audit(deps, actor, 'request.drop', 'request', requestId);
}

/** Requests in one status, the most urgent first, each with its items (needs) and their state. */
export async function listRequests(deps: Deps, actor: Actor, status: 'new' | 'in_case' | 'closed' = 'new') {
  requirePerm(actor, 'cases.read');
  const rows = await deps.db.q.selectFrom('requests as r').innerJoin('parties as p', 'p.id', 'r.party_id').leftJoin('projects as pj', 'pj.id', 'r.project_id')
    .select(['r.id', 'r.party_id as partyId', 'p.name as partyName', 'r.direction', 'r.mode', 'r.category', 'r.category_id as categoryId', 'r.title', 'r.description', 'r.est_value_rials as estValueRials',
      'r.region', 'r.urgency', 'r.source', 'r.status', 'r.closed_note as closedNote', 'r.project_id as projectId', 'pj.name as projectName', 'r.created_at as createdAt'])
    .where('r.status', '=', status)
    .orderBy(sql`CASE r.urgency WHEN 'urgent' THEN 0 WHEN 'soon' THEN 1 ELSE 2 END`).orderBy('r.id', status === 'new' ? 'asc' : 'desc').limit(200)
    .execute();
  const ids = rows.length ? rows.map((r) => r.id) : [0];
  const items = await deps.db.q.selectFrom('needs').select(['id', 'request_id as requestId', 'title', 'quantity', 'status', 'mode', 'agreement_id as agreementId'])
    .where('request_id', 'in', ids).orderBy('id').execute();
  return rows.map((r) => ({ ...r, items: items.filter((i) => i.requestId === r.id) }));
}
