/**
 * Needs and offers (decision 0037): a need is one thing a builder needs; suppliers are asked for a price and answer with an offer;
 * an offer has versions (a change of price, scope, days or mix makes a new version and the old one stays readable); the builder likes
 * or declines each version it was shown; liked offers from one supplier become an agreement (agreements.ts).
 *
 * Rules: a need belongs to one builder and has one owner («مسئول حساب» of the builder by default); a supplier answers only needs it was
 * asked about, and only for itself; a staff member records an offer that came by phone, file, price list or visit with its source and day;
 * the builder sees the offers sent to it, without the suppliers' names until its brokerage contract is signed; a need in an agreement
 * takes no new offers; what to do next on a need is computed from these records (needStep), never ticked.
 * Never: changes an offer version in place; shows a party another builder's need or another supplier's offer.
 */
import { foldForSearch } from '../../../../shared/persian.ts';
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { assertParty } from '../parties/parties.ts';
import { resolveCategory } from '../catalog/categories.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { idOf } from '../../db/db.ts';
import { alert } from '../alerts.ts';
import { hasSignedMandate } from '../deals/mandates.ts';
import { sql } from 'kysely';
import { currentScore } from '../qualification/qualification.ts';

export type NeedMode = 'barter' | 'cash' | 'both';
export type OfferSource = 'portal' | 'phone' | 'file' | 'price_list' | 'visit';
export const OFFER_SOURCES: OfferSource[] = ['portal', 'phone', 'file', 'price_list', 'visit'];

export interface NeedInput {
  builderPartyId?: number; projectId?: number | null; title?: string; categoryId?: number | null; category?: string; mode?: NeedMode | null;
  /** «نقدی» and «تهاتری» as a multi-choice; both mean either way. Wins over `mode` when given. */
  modes?: ('cash' | 'barter')[] | null;
  /** What exactly (۸ نفره، سایز ۱۶): added to the item's name to make the title. */
  spec?: string | null;
  quantity?: string | null; qty?: number | string | null; unit?: string | null; estValueRials?: number | null; note?: string | null; ownerUserId?: number | null;
}

/** The two payment ways picked on the form, as the stored mode; none picked is an error. */
export function modeOf(modes: readonly string[]): NeedMode {
  const set = new Set(modes);
  ensure(set.size > 0 && [...set].every((m) => m === 'cash' || m === 'barter'), 'دست‌کم یکی از نقدی یا تهاتری را انتخاب کنید.', 'modes');
  return set.size === 2 ? 'both' : (set.has('cash') ? 'cash' : 'barter');
}

interface NeedRow { id: number; builder_party_id: number; project_id: number | null; title: string; status: string; agreement_id: number | null; owner_user_id: number | null }

async function getNeed(deps: Deps, id: number): Promise<NeedRow> {
  const n = await deps.db.q.selectFrom('needs').select(['id', 'builder_party_id', 'project_id', 'title', 'status', 'agreement_id', 'owner_user_id']).where('id', '=', id).executeTakeFirst();
  if (!n) throw new NotFound('نیاز پیدا نشد.');
  return n;
}

/** Checks one need's fields (also each item of a request) and returns the row to store. */
export async function checkNeedInput(deps: Deps, builderPartyId: number, input: NeedInput) {
  const mode = input.modes ? modeOf(input.modes) : input.mode ?? null;
  if (mode != null) ensure(['barter', 'cash', 'both'].includes(mode), 'روش پرداخت را انتخاب کنید.', 'modes');
  if (input.estValueRials != null) ensure(isValidRials(input.estValueRials) && input.estValueRials >= 0, 'ارزش تقریبی را درست وارد کنید.', 'estValueRials');
  if (input.projectId) {
    const p = await deps.db.q.selectFrom('projects').select('builder_party_id').where('id', '=', input.projectId).executeTakeFirst();
    ensure(p && p.builder_party_id === builderPartyId, 'این پروژه مال همین سازنده نیست.', 'projectId');
  }
  const cat = input.categoryId || input.category ? await resolveCategory(deps, { categoryId: input.categoryId ?? null, category: input.category ?? null }) : null;
  const node = cat ? await deps.db.q.selectFrom('categories').select(['name', 'parent_id', 'units']).where('id', '=', cat.id).executeTakeFirstOrThrow() : null;
  const spec = input.spec?.trim().slice(0, 120) || '';
  // an item of the table names the need itself; a top category or nothing («سایر») needs the title typed
  let title = input.title?.trim() ?? '';
  if (node && node.parent_id != null) title = spec ? `${node.name} ${spec}` : title || node.name;
  else if (spec && !title) title = spec;
  ensure(title.length >= 2, node ? 'بنویسید دقیقاً چه چیزی لازم است.' : 'کالا یا خدمت را از فهرست انتخاب کنید، یا در «سایر» نامش را بنویسید.', node ? 'spec' : 'title');
  const rawQty = input.qty == null || input.qty === '' ? null : Number(String(input.qty).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٫,]/g, '.'));
  if (rawQty != null) ensure(Number.isFinite(rawQty) && rawQty > 0 && rawQty < 1e12, 'مقدار را به عدد بنویسید.', 'qty');
  const units = node?.units ? node.units.split('، ').filter(Boolean) : [];
  const unit = input.unit?.trim().slice(0, 30) || (rawQty != null ? units[0] ?? null : null);
  if (rawQty != null) ensure(unit, 'واحد مقدار را انتخاب کنید.', 'unit');
  const qtyText = rawQty != null ? `${rawQty.toLocaleString('fa-IR', { maximumFractionDigits: 3 })} ${unit}` : input.quantity?.trim().slice(0, 100) || null;
  return {
    title: title.slice(0, 200), project_id: input.projectId ?? null, category_id: cat?.id ?? null, mode,
    quantity: qtyText, qty: rawQty != null ? String(rawQty) : null, unit: rawQty != null ? unit : null,
    est_value_rials: input.estValueRials ?? null, note: input.note?.trim() || null,
  };
}

/** Records a need of a builder (quick: only the builder and what it needs are required). A need without a request gets its own one-item request. */
export async function createNeed(deps: Deps, actor: Actor, input: NeedInput & { requestId?: number | null }): Promise<number> {
  requirePerm(actor, 'offers.write');
  ensure(input.builderPartyId, 'سازنده را انتخاب کنید.', 'builderPartyId');
  const builder = input.builderPartyId!;
  await assertParty(deps, builder, 'builderPartyId');
  const v = await checkNeedInput(deps, builder, input);
  const party = await deps.db.q.selectFrom('parties').select('account_owner_user_id').where('id', '=', builder).executeTakeFirstOrThrow();
  const now = nowIso(deps);
  return deps.db.tx(async () => {
    let requestId = input.requestId ?? null;
    if (requestId) {
      const r = await deps.db.q.selectFrom('requests').select(['party_id', 'direction']).where('id', '=', requestId).executeTakeFirst();
      ensure(r && r.party_id === builder && r.direction === 'need', 'این قلم به این درخواست نمی‌خورد.', 'requestId');
    } else {
      const cat = v.category_id ? await deps.db.q.selectFrom('categories').select('name').where('id', '=', v.category_id).executeTakeFirst() : null;
      requestId = idOf(await deps.db.q.insertInto('requests').values({
        party_id: builder, project_id: v.project_id, direction: 'need', mode: v.mode, category: cat?.name ?? null, category_id: v.category_id, title: v.title,
        est_value_rials: v.est_value_rials, status: 'in_case', source: 'staff', created_by: actor.userId, created_at: now,
      }).executeTakeFirstOrThrow());
    }
    const id = idOf(await deps.db.q.insertInto('needs').values({
      ...v, builder_party_id: builder, owner_user_id: input.ownerUserId ?? party.account_owner_user_id ?? actor.userId, request_id: requestId,
      created_by: actor.userId, created_at: now, updated_at: now,
    }).executeTakeFirstOrThrow());
    await audit(deps, actor, 'need.create', 'need', id);
    return id;
  });
}

/** Changes a need that is still open. */
export async function updateNeed(deps: Deps, actor: Actor, needId: number, input: NeedInput): Promise<void> {
  requirePerm(actor, 'offers.write');
  const n = await getNeed(deps, needId);
  ensure(n.status === 'open', 'این نیاز بسته است.', 'form');
  const v = await checkNeedInput(deps, n.builder_party_id, input);
  await deps.db.q.updateTable('needs').set({ ...v, ...(input.ownerUserId ? { owner_user_id: input.ownerUserId } : {}), updated_at: nowIso(deps) }).where('id', '=', needId).execute();
  await audit(deps, actor, 'need.update', 'need', needId);
}

/** Drops a need (with a reason) or opens it again. A need in a live agreement is not dropped. */
export async function setNeedDropped(deps: Deps, actor: Actor, needId: number, dropped: boolean, reason?: string): Promise<void> {
  requirePerm(actor, 'offers.write');
  const n = await getNeed(deps, needId);
  if (dropped) {
    ensure(reason?.trim(), 'بنویسید چرا این نیاز کنار می‌رود.', 'reason');
    ensure(n.status === 'open' && !n.agreement_id, 'این نیاز در توافق است؛ اول توافق را لغو کنید.', 'form');
  } else ensure(n.status === 'dropped', 'این نیاز کنار نرفته است.', 'form');
  await deps.db.q.updateTable('needs').set({ status: dropped ? 'dropped' : 'open', status_reason: dropped ? reason!.trim().slice(0, 300) : null, updated_at: nowIso(deps) }).where('id', '=', needId).execute();
  await audit(deps, actor, dropped ? 'need.drop' : 'need.reopen', 'need', needId);
}

/**
 * Accepts a request that waits for review: its waiting items open as needs (an old one-line need request becomes one need); a
 * supplier's offer adds the item to the supplier's activity scope, so it is suggested for matching needs; an asset on offer is noted.
 * Returns the need to open next (the first item), if any.
 */
export async function takeRequest(deps: Deps, actor: Actor, requestId: number): Promise<{ needId: number | null }> {
  requirePerm(actor, 'offers.write');
  return deps.db.tx(async () => {
    const r = await deps.db.q.selectFrom('requests').select(['id', 'party_id', 'project_id', 'direction', 'mode', 'title', 'status', 'category_id', 'description', 'est_value_rials']).where('id', '=', requestId).forUpdate().executeTakeFirst();
    if (!r) throw new NotFound('درخواست پیدا نشد.');
    ensure(r.status === 'new', 'این درخواست قبلاً بررسی شده است.', 'form');
    if (r.direction === 'offer' || r.direction === 'asset') {
      let note = 'دیده شد';
      if (r.direction === 'offer' && r.category_id) {
        await deps.db.q.insertInto('party_categories').ignore().values({ party_id: r.party_id, category_id: r.category_id }).execute();
        note = 'به حوزهٔ کار تأمین‌کننده افزوده شد';
      }
      await deps.db.q.updateTable('requests').set({ status: 'closed', closed_note: note }).where('id', '=', r.id).execute();
      await audit(deps, actor, 'request.take', 'request', r.id, { direction: r.direction });
      return { needId: null };
    }
    const waiting = await deps.db.q.selectFrom('needs').select('id').where('request_id', '=', r.id).where('status', '=', 'new').orderBy('id').execute();
    let needId: number | null = waiting[0]?.id ?? null;
    if (waiting.length) {
      await deps.db.q.updateTable('needs').set({ status: 'open', updated_at: nowIso(deps) }).where('request_id', '=', r.id).where('status', '=', 'new').execute();
    } else {
      const projects = r.project_id ? [{ id: r.project_id }] : await deps.db.q.selectFrom('projects').select('id').where('builder_party_id', '=', r.party_id).limit(2).execute();
      needId = await createNeed(deps, actor, {
        builderPartyId: r.party_id, title: r.title, categoryId: r.category_id, mode: (r.mode as NeedMode | null) ?? null, estValueRials: r.est_value_rials,
        note: r.description, projectId: projects.length === 1 ? projects[0]!.id : null, requestId: r.id,
      });
    }
    await deps.db.q.updateTable('requests').set({ status: 'in_case' }).where('id', '=', r.id).execute();
    await audit(deps, actor, 'request.take', 'request', r.id, { direction: r.direction });
    return { needId };
  });
}

/** Sets the staff member who looks after a party («مسئول حساب»); its new needs go to them. */
export async function setAccountOwner(deps: Deps, actor: Actor, partyId: number, userId: number | null): Promise<void> {
  requirePerm(actor, 'parties.write');
  await assertParty(deps, partyId);
  if (userId) ensure(await deps.db.q.selectFrom('users').select('id').where('id', '=', userId).where('kind', '=', 'staff').where('active', '=', 1).executeTakeFirst(), 'این همکار پیدا نشد.', 'userId');
  await deps.db.q.updateTable('parties').set({ account_owner_user_id: userId }).where('id', '=', partyId).execute();
  await audit(deps, actor, 'party.account_owner', 'party', partyId, { userId });
}

/** Asks suppliers for a price on a need; each sees it in its portal and is alerted once. Returns how many were newly asked. */
export async function askForOffers(deps: Deps, actor: Actor, needId: number, supplierPartyIds: number[]): Promise<number> {
  requirePerm(actor, 'offers.write');
  ensure(supplierPartyIds.length > 0, 'دست‌کم یک تأمین‌کننده انتخاب کنید.', 'suppliers');
  const n = await getNeed(deps, needId);
  ensure(n.status === 'open' && !n.agreement_id, 'این نیاز دیگر پیشنهاد نمی‌گیرد.', 'form');
  let added = 0;
  for (const sid of [...new Set(supplierPartyIds.map(Number))]) {
    ensure(sid !== n.builder_party_id, 'سازنده نمی‌تواند به نیاز خودش پیشنهاد بدهد.', 'suppliers');
    await assertParty(deps, sid, 'suppliers');
    const r = await deps.db.q.insertInto('offer_requests').ignore().values({ need_id: needId, supplier_party_id: sid, sent_by: actor.userId, sent_at: nowIso(deps) }).executeTakeFirst();
    if (Number(r.numInsertedOrUpdatedRows ?? 0) > 0) {
      added++;
      await alert(deps, { partyId: sid }, 'درخواست قیمت تازه', n.title, '/portal', `ask:${needId}:${sid}`);
    }
  }
  await audit(deps, actor, 'need.ask', 'need', needId, { suppliers: supplierPartyIds.length });
  return added;
}

export interface OfferInput {
  supplierPartyId?: number; goodsRials: number; servicesRials: number; propertyBp?: number; deliveryDays: number; scopeNote?: string;
  source?: OfferSource; receivedOn?: string; documentId?: number | null; changeNote?: string;
}

/**
 * Records an offer, or a new version of the supplier's current offer on the need. A supplier on the portal records its own (it must have
 * been asked); staff record one that came another way, with its source and day. Returns the new offer id.
 */
export async function recordOffer(deps: Deps, actor: Actor, needId: number, input: OfferInput): Promise<number> {
  const portal = actor.kind === 'party';
  if (!portal) requirePerm(actor, 'offers.write');
  const supplier = portal ? actor.partyId! : Number(input.supplierPartyId);
  ensure(supplier, 'تأمین‌کننده را انتخاب کنید.', 'supplierPartyId');
  for (const [k, v] of [['goodsRials', input.goodsRials], ['servicesRials', input.servicesRials]] as const) ensure(isValidRials(Number(v ?? 0)) && Number(v ?? 0) >= 0, 'مبلغ را درست وارد کنید.', k);
  ensure(Number(input.goodsRials ?? 0) + Number(input.servicesRials ?? 0) > 0, 'مبلغ کالا یا خدمت را وارد کنید.', 'goodsRials');
  const bp = Number(input.propertyBp ?? 0);
  ensure(Number.isInteger(bp) && bp >= 0 && bp <= 10000, 'سهم ملک بین ۰ تا ۱۰۰ درصد است.', 'propertyBp');
  ensure(Number.isInteger(Number(input.deliveryDays)) && input.deliveryDays >= 0 && input.deliveryDays <= 3650, 'مدت تحویل را به روز بنویسید.', 'deliveryDays');
  const source: OfferSource = portal ? 'portal' : input.source ?? 'phone';
  ensure(OFFER_SOURCES.includes(source) && (portal || source !== 'portal'), 'بنویسید پیشنهاد از کجا رسید.', 'source');
  const receivedOn = portal ? today(deps) : input.receivedOn || today(deps);
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) && receivedOn <= today(deps), 'روز رسیدن پیشنهاد نمی‌تواند بعد از امروز باشد.', 'receivedOn');
  return deps.db.tx(async () => {
    const n = await getNeed(deps, needId);
    if (portal) {
      const asked = await deps.db.q.selectFrom('offer_requests').select('id').where('need_id', '=', needId).where('supplier_party_id', '=', supplier).executeTakeFirst();
      if (!asked) throw new NotFound('نیاز پیدا نشد.');
    } else await assertParty(deps, supplier, 'supplierPartyId');
    ensure(supplier !== n.builder_party_id, 'سازنده نمی‌تواند به نیاز خودش پیشنهاد بدهد.', 'supplierPartyId');
    ensure(n.status === 'open' && !n.agreement_id, 'این نیاز دیگر پیشنهاد نمی‌گیرد.', 'form');
    if (input.documentId) {
      const doc = await deps.db.q.selectFrom('documents').select('id').where('id', '=', input.documentId).where('owner_type', '=', 'party').where('owner_id', '=', supplier).executeTakeFirst();
      ensure(doc, 'فایل پیشنهاد پیدا نشد.', 'file');
    }
    const prev = await deps.db.q.selectFrom('offers').select(['id', 'version']).where('need_id', '=', needId).where('supplier_party_id', '=', supplier).where('state', '=', 'current').forUpdate().executeTakeFirst();
    if (prev) ensure(input.changeNote?.trim(), 'بنویسید در نسخهٔ تازه چه چیزی عوض شد.', 'changeNote');
    const id = idOf(await deps.db.q.insertInto('offers').values({
      need_id: needId, supplier_party_id: supplier, version: (prev?.version ?? 0) + 1, previous_id: prev?.id ?? null,
      goods_rials: Number(input.goodsRials ?? 0), services_rials: Number(input.servicesRials ?? 0), property_bp: bp, delivery_days: Number(input.deliveryDays),
      scope_note: input.scopeNote?.trim() || null, source, received_on: receivedOn, document_id: input.documentId ?? null, change_note: input.changeNote?.trim().slice(0, 300) || null,
      created_by: actor.userId, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    if (prev) await deps.db.q.updateTable('offers').set({ state: 'replaced' }).where('id', '=', prev.id).execute();
    await deps.db.q.insertInto('offer_requests').ignore().values({ need_id: needId, supplier_party_id: supplier, sent_by: actor.userId, sent_at: nowIso(deps) }).execute();
    await audit(deps, actor, 'offer.record', 'need', needId, { offerId: id, version: (prev?.version ?? 0) + 1, source });
    if (n.owner_user_id) await alert(deps, { userId: n.owner_user_id }, prev ? 'نسخهٔ تازهٔ پیشنهاد' : 'پیشنهاد تازه', n.title, `/needs/${needId}`, `offer:${id}`);
    return id;
  });
}

/** Withdraws a supplier's current offer (staff, or the supplier itself). */
export async function withdrawOffer(deps: Deps, actor: Actor, offerId: number, reason?: string): Promise<void> {
  if (actor.kind !== 'party') requirePerm(actor, 'offers.write');
  await deps.db.tx(async () => {
    const o = await deps.db.q.selectFrom('offers').select(['id', 'need_id', 'supplier_party_id', 'state']).where('id', '=', offerId).forUpdate().executeTakeFirst();
    if (!o || (actor.kind === 'party' && o.supplier_party_id !== actor.partyId)) throw new NotFound('پیشنهاد پیدا نشد.');
    ensure(o.state === 'current', 'این نسخه دیگر جاری نیست.', 'form');
    const n = await getNeed(deps, o.need_id);
    ensure(!n.agreement_id, 'این پیشنهاد در توافق است؛ اول توافق را لغو کنید.', 'form');
    await deps.db.q.updateTable('offers').set({ state: 'withdrawn', change_note: reason?.trim().slice(0, 300) || null }).where('id', '=', o.id).execute();
    await audit(deps, actor, 'offer.withdraw', 'need', o.need_id, { offerId });
  });
}

/** Finance's view of a price: fair, high or low, with a note. Advice shown next to the offer; it blocks nothing. */
export async function reviewOfferPrice(deps: Deps, actor: Actor, offerId: number, input: { verdict: 'fair' | 'high' | 'low'; note?: string }): Promise<void> {
  requirePerm(actor, 'prices.write');
  ensure(['fair', 'high', 'low'].includes(input.verdict), 'نظر قیمت را انتخاب کنید.', 'verdict');
  const o = await deps.db.q.selectFrom('offers').select(['id', 'created_by', 'state']).where('id', '=', offerId).executeTakeFirst();
  if (!o) throw new NotFound('پیشنهاد پیدا نشد.');
  ensure(o.state === 'current', 'فقط نسخهٔ جاری بررسی می‌شود.', 'form');
  await deps.db.q.updateTable('offers').set({ fair_check: input.verdict, fair_note: input.note?.trim().slice(0, 300) || null, fair_checked_by: actor.userId }).where('id', '=', offerId).execute();
  await audit(deps, actor, 'offer.fair_check', 'offer', offerId, { verdict: input.verdict });
}

/** Shows current offers to the builder (its portal and its alert). */
export async function sendOffersToBuilder(deps: Deps, actor: Actor, needId: number, offerIds: number[]): Promise<number> {
  requirePerm(actor, 'offers.write');
  ensure(offerIds.length > 0, 'دست‌کم یک پیشنهاد انتخاب کنید.', 'offers');
  const n = await getNeed(deps, needId);
  ensure(n.status === 'open' && !n.agreement_id, 'این نیاز دیگر باز نیست.', 'form');
  const r = await deps.db.q.updateTable('offers').set({ sent_to_builder_at: nowIso(deps), sent_by: actor.userId })
    .where('need_id', '=', needId).where('id', 'in', offerIds.map(Number)).where('state', '=', 'current').where('sent_to_builder_at', 'is', null).executeTakeFirst();
  const sent = Number(r.numUpdatedRows ?? 0);
  if (sent) await alert(deps, { partyId: n.builder_party_id }, 'پیشنهاد تازه برای نیاز شما', n.title, '/portal', `sent:${needId}:${offerIds.join('-')}`);
  await audit(deps, actor, 'need.send_offers', 'need', needId, { sent });
  return sent;
}

/** The builder likes or declines an offer it was shown: from its portal, or recorded by staff after a call. */
export async function respondToOffer(deps: Deps, actor: Actor, offerId: number, response: 'liked' | 'declined', note?: string): Promise<void> {
  ensure(response === 'liked' || response === 'declined', 'نظرتان را انتخاب کنید.', 'response');
  if (actor.kind !== 'party') requirePerm(actor, 'offers.write');
  await deps.db.tx(async () => {
    const o = await deps.db.q.selectFrom('offers as o').innerJoin('needs as n', 'n.id', 'o.need_id')
      .select(['o.id', 'o.state', 'o.sent_to_builder_at', 'n.id as needId', 'n.builder_party_id', 'n.agreement_id', 'n.owner_user_id', 'n.title']).where('o.id', '=', offerId).forUpdate().executeTakeFirst();
    if (!o || (actor.kind === 'party' && (o.builder_party_id !== actor.partyId || !o.sent_to_builder_at))) throw new NotFound('پیشنهاد پیدا نشد.');
    ensure(o.state === 'current', 'این نسخه دیگر جاری نیست؛ نسخهٔ تازه را ببینید.', 'form');
    ensure(!o.agreement_id, 'این نیاز در توافق است.', 'form');
    if (response === 'declined' && actor.kind === 'party') ensure(note?.trim(), 'بنویسید چرا این پیشنهاد مناسب نیست.', 'note');
    await deps.db.q.updateTable('offers').set({
      builder_response: response, builder_note: note?.trim().slice(0, 500) || null, builder_response_by: actor.userId, builder_response_at: nowIso(deps),
      builder_response_via: actor.kind === 'party' ? 'portal' : 'staff', ...(o.sent_to_builder_at ? {} : { sent_to_builder_at: nowIso(deps), sent_by: actor.userId }),
    }).where('id', '=', offerId).execute();
    await audit(deps, actor, `offer.${response}`, 'offer', offerId);
    if (actor.kind === 'party' && o.owner_user_id) await alert(deps, { userId: o.owner_user_id }, response === 'liked' ? 'سازنده پیشنهاد را پسندید' : 'سازنده پیشنهاد را نپسندید', o.title, `/needs/${o.needId}`, `resp:${offerId}`);
  });
}

// ---- what to do next on a need ---------------------------------------------------------------------------

export type NeedStep = 'ask' | 'waiting_offers' | 'send' | 'waiting_builder' | 'agree' | 'declined' | 'in_agreement' | 'done' | 'dropped';
export const NEED_STEP_LABEL: Record<NeedStep, string> = {
  ask: 'از تأمین‌کننده قیمت بخواهید', waiting_offers: 'منتظر پیشنهاد تأمین‌کننده', send: 'پیشنهادها را برای سازنده بفرستید', waiting_builder: 'منتظر نظر سازنده',
  agree: 'توافق را بسازید', declined: 'سازنده پیشنهادها را نپسندید؛ پیشنهاد تازه بگیرید', in_agreement: 'در توافق', done: 'انجام شد', dropped: 'کنار رفت',
};

interface StepInput { status: string; agreement_id: number | null; asked: number; current: number; unsent: number; waiting: number; liked: number }

/** The next step on a need, from its records. */
export function needStep(n: StepInput): NeedStep {
  if (n.status === 'done') return 'done';
  if (n.status === 'dropped') return 'dropped';
  if (n.agreement_id) return 'in_agreement';
  if (n.liked > 0) return 'agree';
  if (n.unsent > 0) return 'send';
  if (n.waiting > 0) return 'waiting_builder';
  if (n.current > 0) return 'declined';
  if (n.asked > 0) return 'waiting_offers';
  return 'ask';
}

const counts = {
  asked: sql<number>`(SELECT COUNT(*) FROM offer_requests r WHERE r.need_id = n.id)`,
  current: sql<number>`(SELECT COUNT(*) FROM offers o WHERE o.need_id = n.id AND o.state = 'current')`,
  unsent: sql<number>`(SELECT COUNT(*) FROM offers o WHERE o.need_id = n.id AND o.state = 'current' AND o.sent_to_builder_at IS NULL)`,
  waiting: sql<number>`(SELECT COUNT(*) FROM offers o WHERE o.need_id = n.id AND o.state = 'current' AND o.sent_to_builder_at IS NOT NULL AND o.builder_response IS NULL)`,
  liked: sql<number>`(SELECT COUNT(*) FROM offers o WHERE o.need_id = n.id AND o.state = 'current' AND o.builder_response = 'liked')`,
};

/** Needs for the staff list: open ones by default, the person's own or all, each with its next step. */
export async function listNeeds(deps: Deps, actor: Actor, filter: { status?: 'open' | 'closed'; mine?: boolean; builderPartyId?: number; projectId?: number } = {}) {
  requirePerm(actor, 'cases.read');
  let q = deps.db.q.selectFrom('needs as n').innerJoin('parties as b', 'b.id', 'n.builder_party_id').leftJoin('projects as p', 'p.id', 'n.project_id')
    .leftJoin('users as u', 'u.id', 'n.owner_user_id').leftJoin('cases as c', 'c.id', 'n.agreement_id')
    .select(['n.id', 'n.title', 'n.status', 'n.mode', 'n.quantity', 'n.est_value_rials as estValueRials', 'n.agreement_id', 'n.builder_party_id as builderPartyId', 'b.name as builderName',
      'n.project_id as projectId', 'p.name as projectName', 'n.owner_user_id as ownerUserId', 'u.display_name as ownerName', 'c.number as agreementNumber', 'n.updated_at as updatedAt', 'n.request_id as requestId',
      counts.asked.as('asked'), counts.current.as('current'), counts.unsent.as('unsent'), counts.waiting.as('waiting'), counts.liked.as('liked')]);
  q = filter.status === 'closed' ? q.where('n.status', 'in', ['done', 'dropped']) : q.where('n.status', '=', 'open');
  if (filter.mine) q = q.where('n.owner_user_id', '=', actor.userId);
  if (filter.builderPartyId) q = q.where('n.builder_party_id', '=', filter.builderPartyId);
  if (filter.projectId) q = q.where('n.project_id', '=', filter.projectId);
  const rows = await q.orderBy('n.updated_at', 'desc').limit(300).execute();
  return rows.map((r) => {
    const c = { asked: Number(r.asked), current: Number(r.current), unsent: Number(r.unsent), waiting: Number(r.waiting), liked: Number(r.liked) };
    const step = needStep({ status: r.status, agreement_id: r.agreement_id, ...c });
    return { ...r, ...c, agreementId: r.agreement_id, step, stepLabel: NEED_STEP_LABEL[step] };
  });
}

/** Everything about one need for its page: offers by supplier with all versions, who was asked, suggested suppliers. */
export async function needDetail(deps: Deps, actor: Actor, needId: number) {
  requirePerm(actor, 'cases.read');
  const q = deps.db.q;
  const n = await q.selectFrom('needs as n').innerJoin('parties as b', 'b.id', 'n.builder_party_id').leftJoin('projects as p', 'p.id', 'n.project_id')
    .leftJoin('users as u', 'u.id', 'n.owner_user_id').leftJoin('categories as cat', 'cat.id', 'n.category_id').leftJoin('cases as c', 'c.id', 'n.agreement_id')
    .select(['n.id', 'n.title', 'n.status', 'n.status_reason as statusReason', 'n.mode', 'n.quantity', 'n.est_value_rials as estValueRials', 'n.note', 'n.category_id as categoryId', 'cat.name as categoryName',
      'n.builder_party_id as builderPartyId', 'b.name as builderName', 'n.project_id as projectId', 'p.name as projectName', 'n.owner_user_id as ownerUserId', 'u.display_name as ownerName',
      'n.agreement_id as agreementId', 'c.number as agreementNumber', 'c.stage_key as agreementStage', 'n.created_at as createdAt',
      counts.asked.as('asked'), counts.current.as('current'), counts.unsent.as('unsent'), counts.waiting.as('waiting'), counts.liked.as('liked')])
    .where('n.id', '=', needId).executeTakeFirst();
  if (!n) throw new NotFound('نیاز پیدا نشد.');
  const step = needStep({ status: n.status, agreement_id: n.agreementId, asked: Number(n.asked), current: Number(n.current), unsent: Number(n.unsent), waiting: Number(n.waiting), liked: Number(n.liked) });
  const offers = await q.selectFrom('offers as o').innerJoin('parties as s', 's.id', 'o.supplier_party_id').leftJoin('users as r', 'r.id', 'o.fair_checked_by')
    .select(['o.id', 'o.supplier_party_id as supplierPartyId', 's.name as supplierName', 'o.version', 'o.state', 'o.goods_rials as goodsRials', 'o.services_rials as servicesRials',
      'o.property_bp as propertyBp', 'o.delivery_days as deliveryDays', 'o.scope_note as scopeNote', 'o.source', 'o.received_on as receivedOn', 'o.document_id as documentId', 'o.change_note as changeNote',
      'o.fair_check as priceReview', 'o.fair_note as priceReviewNote', 'r.display_name as priceReviewedBy', 'o.sent_to_builder_at as sentAt', 'o.builder_response as builderResponse',
      'o.builder_note as builderNote', 'o.builder_response_via as builderResponseVia', 'o.created_at as createdAt'])
    .where('o.need_id', '=', needId).orderBy('o.supplier_party_id').orderBy('o.version', 'desc').execute();
  const asked = await q.selectFrom('offer_requests as r').innerJoin('parties as s', 's.id', 'r.supplier_party_id')
    .select(['r.supplier_party_id as supplierPartyId', 's.name as supplierName', 'r.sent_at as sentAt']).where('r.need_id', '=', needId).orderBy('r.id').execute();
  const suggested = await suggestSuppliers(deps, { categoryId: n.categoryId, projectId: n.projectId, builderPartyId: n.builderPartyId, exclude: asked.map((a) => a.supplierPartyId) });
  return {
    need: { ...n, asked: Number(n.asked), current: Number(n.current), unsent: Number(n.unsent), waiting: Number(n.waiting), liked: Number(n.liked), step, stepLabel: NEED_STEP_LABEL[step] },
    offers, asked, suggested, builderMandateSigned: await hasSignedMandate(deps, n.builderPartyId),
  };
}

/** A word of a place, for matching a project's city with a supplier's area (ی/ک, spaces and «استان» ignored). */
const placeKey = (t: string) => foldForSearch(t).replace(/استان/g, '').replace(/\s+/g, '');

export interface SupplierFit { id: number; name: string; fit: 'item' | 'group'; place: 'same' | 'everywhere' | 'other' | 'unknown'; score: number | null; tier: string | null; reasons: { kind: 'item' | 'place' | 'score'; text: string }[] }

/**
 * The suppliers that fit a need best, at most `limit` (3 by default): only those whose activity scope or catalog covers the need's
 * item (or its group), ranked by how close the item is, then by working in the project's city, then by their score. A need without
 * an item from the table gets no suggestions (the picker's search finds anyone).
 */
export async function suggestSuppliers(deps: Deps, input: { categoryId: number | null; projectId?: number | null; builderPartyId?: number; exclude?: number[]; limit?: number }): Promise<SupplierFit[]> {
  if (!input.categoryId) return [];
  const q = deps.db.q;
  const node = await q.selectFrom('categories').select(['id', 'parent_id']).where('id', '=', input.categoryId).executeTakeFirst();
  if (!node) return [];
  const top = node.parent_id ?? node.id;
  const group = (await q.selectFrom('categories').select('id').where((eb) => eb.or([eb('id', '=', top), eb('parent_id', '=', top)])).execute()).map((r) => r.id);
  const rows = await q.selectFrom('parties as s').innerJoin('party_roles as pr', 'pr.party_id', 's.id')
    .select(['s.id', 's.name', 's.regions', 's.city',
      sql<number>`(SELECT COUNT(*) FROM party_categories pc WHERE pc.party_id = s.id AND (pc.category_id = ${node.id} OR (pc.category_id = ${top} AND ${node.parent_id != null ? 1 : 0} = 1)))`.as('scopeItem'),
      sql<number>`(SELECT COUNT(*) FROM offerings f WHERE f.supplier_party_id = s.id AND f.active = 1 AND f.category_id = ${node.id})`.as('soldItem'),
      sql<number>`(SELECT COUNT(*) FROM party_categories pc WHERE pc.party_id = s.id AND pc.category_id IN (${sql.join(group)}))`.as('scopeGroup'),
      sql<number>`(SELECT COUNT(*) FROM offerings f WHERE f.supplier_party_id = s.id AND f.active = 1 AND f.category_id IN (${sql.join(group)}))`.as('soldGroup')])
    .where('pr.role', 'in', ['supplier', 'service_provider']).where('s.is_platform', '=', 0)
    .$if(!!input.builderPartyId, (w) => w.where('s.id', '<>', input.builderPartyId!))
    .$if(!!input.exclude?.length, (w) => w.where('s.id', 'not in', input.exclude!))
    .groupBy(['s.id', 's.name', 's.regions', 's.city']).execute();
  const city = input.projectId ? (await q.selectFrom('projects').select('city').where('id', '=', input.projectId).executeTakeFirst())?.city ?? null : null;
  const out: (SupplierFit & { rank: number })[] = [];
  for (const r of rows) {
    const item = Number(r.scopeItem) + Number(r.soldItem) > 0;
    const grp = item || Number(r.scopeGroup) + Number(r.soldGroup) > 0;
    if (!grp) continue;
    const areas = (r.regions ?? '').split(/[،,]/).map((x) => x.trim()).filter(Boolean);
    const place: SupplierFit['place'] = !city ? 'unknown' : !areas.length ? (r.city && placeKey(r.city) === placeKey(city) ? 'same' : 'everywhere')
      : areas.some((a) => placeKey(a) === placeKey(city)) ? 'same' : 'other';
    if (place === 'other') continue;
    const sc = await currentScore(deps, r.id);
    const valid = sc && sc.validUntil >= today(deps) ? sc : null;
    if (valid?.tier === 'D') continue;
    const reasons: SupplierFit['reasons'] = [{ kind: 'item', text: item ? 'همین قلم را کار می‌کند' : 'در همین گروه کار می‌کند' }];
    if (place === 'same') reasons.push({ kind: 'place', text: `در ${city} کار می‌کند` });
    if (valid) reasons.push({ kind: 'score', text: `امتیاز ${valid.score.toLocaleString('fa-IR')} (${valid.tier})` });
    out.push({ id: r.id, name: r.name, fit: item ? 'item' : 'group', place, score: valid?.score ?? null, tier: valid?.tier ?? null, reasons,
      rank: (item ? 1000 : 0) + (place === 'same' ? 300 : 0) + (valid?.score ?? 0) });
  }
  return out.sort((x, y) => y.rank - x.rank || x.name.localeCompare(y.name, 'fa')).slice(0, input.limit ?? 3).map(({ rank: _r, ...x }) => x);
}

// ---- portal ----------------------------------------------------------------------------------------------

/** A builder's needs with the offers shown to it; suppliers are named only once its brokerage contract is signed. */
export async function builderNeeds(deps: Deps, actor: Actor) {
  if (actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  const named = await hasSignedMandate(deps, actor.partyId);
  const needs = await deps.db.q.selectFrom('needs as n').leftJoin('projects as p', 'p.id', 'n.project_id')
    .select(['n.id', 'n.title', 'n.status', 'n.quantity', 'p.name as projectName', 'n.agreement_id as agreementId'])
    .where('n.builder_party_id', '=', actor.partyId).where('n.status', '=', 'open').orderBy('n.id', 'desc').limit(100).execute();
  const ids = needs.length ? needs.map((x) => x.id) : [0];
  const offers = await deps.db.q.selectFrom('offers as o').innerJoin('parties as s', 's.id', 'o.supplier_party_id')
    .select(['o.id', 'o.need_id as needId', 'o.supplier_party_id as supplierPartyId', 's.name as supplierName', 'o.version', 'o.goods_rials as goodsRials', 'o.services_rials as servicesRials',
      'o.property_bp as propertyBp', 'o.delivery_days as deliveryDays', 'o.scope_note as scopeNote', 'o.change_note as changeNote', 'o.builder_response as response', 'o.builder_note as note'])
    .where('o.need_id', 'in', ids).where('o.state', '=', 'current').where('o.sent_to_builder_at', 'is not', null).orderBy('o.id').execute();
  const letters = new Map<number, string>();
  const label = (sid: number) => {
    if (!letters.has(sid)) letters.set(sid, `پیشنهاددهندهٔ ${(letters.size + 1).toLocaleString('fa-IR')}`);
    return letters.get(sid)!;
  };
  return {
    named,
    needs: needs.map((nd) => ({
      ...nd,
      offers: offers.filter((o) => o.needId === nd.id).map(({ supplierPartyId, supplierName, ...o }) => ({ ...o, supplier: named ? supplierName : label(supplierPartyId) })),
    })),
  };
}

/** A supplier's price requests: what it was asked for, and its own current offer on each. Never the builder's other offers. */
export async function supplierRequests(deps: Deps, actor: Actor) {
  if (actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  const rows = await deps.db.q.selectFrom('offer_requests as r').innerJoin('needs as n', 'n.id', 'r.need_id').leftJoin('categories as cat', 'cat.id', 'n.category_id')
    .leftJoin('offers as o', (j) => j.onRef('o.need_id', '=', 'n.id').on('o.supplier_party_id', '=', actor.partyId!).on('o.state', '=', 'current'))
    .select(['n.id as needId', 'n.title', 'n.quantity', 'cat.name as categoryName', 'n.status', 'n.agreement_id as agreementId', 'r.sent_at as askedAt',
      'o.id as offerId', 'o.version', 'o.goods_rials as goodsRials', 'o.services_rials as servicesRials', 'o.property_bp as propertyBp', 'o.delivery_days as deliveryDays', 'o.scope_note as scopeNote'])
    .where('r.supplier_party_id', '=', actor.partyId).orderBy('r.id', 'desc').limit(100).execute();
  return rows.map((r) => ({ ...r, open: r.status === 'open' && !r.agreementId }));
}
