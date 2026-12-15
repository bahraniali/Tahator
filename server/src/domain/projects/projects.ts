/**
 * Projects (buildings) and assets (units, ready properties, land, participation shares) that builders offer in deals,
 * with the project's facts as the builder tells them (usage, stage, areas, unit value) and which units are open to trade (decision 0031).
 *
 * Rules: an asset's unique id (شناسه یکتا) is unique in the organisation; shares of one asset never exceed 100 %;
 * a builder on the portal adds its own project, its units and its own assets (decision 0048): they start «منتظر بررسی» and cannot go into a
 * deal until a staff member approves them (review.ts); staff-made rows are approved from the start;
 * locking a share runs under the database write lock with an idempotency key, so one asset is never given twice.
 * Never: changes the share of a transferred asset; lets a party actor see assets of others.
 */
import { isProvince } from '../../../../shared/places.ts';
import { freeQuantityX100, quantityAsset, quantityToBp } from './assetPrices.ts';
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { DomainError, ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { assertParty, assertRole } from '../parties/parties.ts';
import { FULL_SHARE_BP, isValidRials } from '../../../../shared/money.ts';
import { changed, idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { latestPropertyValuation } from '../deals/mandates.ts';
import { assetTypeById, checkAttrValues, type AssetType } from './assetTypes.ts';

export type AssetKind = 'unit_under_construction' | 'ready_property' | 'land' | 'participation_share' | 'other';
export const ASSET_KINDS: AssetKind[] = ['unit_under_construction', 'ready_property', 'land', 'participation_share', 'other'];
export type UsageKind = 'residential' | 'commercial' | 'office' | 'mixed';
export const USAGE_KINDS: UsageKind[] = ['residential', 'commercial', 'office', 'mixed'];
export type ConstructionStage = 'permit' | 'excavation' | 'foundation' | 'skeleton' | 'roof' | 'finishing' | 'done';
export const CONSTRUCTION_STAGES: ConstructionStage[] = ['permit', 'excavation', 'foundation', 'skeleton', 'roof', 'finishing', 'done'];

/** The facts of a project the builder tells at intake; every field is optional. */
export interface ProjectFacts { usageKind?: UsageKind | null; constructionStage?: ConstructionStage | null; totalAreaM2?: number | null; unitCount?: number | null; unitAreaM2?: number | null; unitValueRials?: number | null; tradableNote?: string | null }

function factValues(f: ProjectFacts) {
  if (f.usageKind) ensure(USAGE_KINDS.includes(f.usageKind), 'کاربری را از فهرست انتخاب کنید.', 'usageKind');
  if (f.constructionStage) ensure(CONSTRUCTION_STAGES.includes(f.constructionStage), 'مرحلهٔ ساخت را از فهرست انتخاب کنید.', 'constructionStage');
  const area = (v: number | null | undefined, field: string) => {
    if (v == null || (v as unknown) === '') return null;
    ensure(Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) < 10_000_000, 'متراژ را درست وارد کنید.', field);
    return Math.round(Number(v) * 100);
  };
  if (f.unitCount != null) ensure(Number.isInteger(f.unitCount) && f.unitCount > 0 && f.unitCount <= 5000, 'تعداد واحد را درست وارد کنید.', 'unitCount');
  if (f.unitValueRials != null) ensure(isValidRials(f.unitValueRials) && f.unitValueRials >= 0, 'ارزش هر واحد را درست وارد کنید.', 'unitValueRials');
  return {
    usage_kind: f.usageKind || null, construction_stage: f.constructionStage || null, total_area_m2_x100: area(f.totalAreaM2, 'totalAreaM2'), unit_count: f.unitCount ?? null,
    unit_area_m2_x100: area(f.unitAreaM2, 'unitAreaM2'), unit_value_rials: f.unitValueRials ?? null, tradable_note: f.tradableNote?.trim().slice(0, 300) || null,
  };
}

/**
 * Who may write: staff with projects.write (rows are approved at once), or a party for its own rows (they wait for review).
 * A party reaches only its own project; another's answers 404.
 */
export async function projectWriter(deps: Deps, actor: Actor, own: { ownerPartyId?: number | null; projectId?: number | null }): Promise<'ok' | 'pending'> {
  if (actor.kind === 'staff') { requirePerm(actor, 'projects.write'); return 'ok'; }
  if (!actor.partyId) throw new Forbidden();
  if (own.ownerPartyId != null && own.ownerPartyId !== actor.partyId) throw new NotFound();
  if (own.projectId != null) {
    const p = await deps.db.q.selectFrom('projects').select('builder_party_id').where('id', '=', own.projectId).executeTakeFirst();
    if (!p || p.builder_party_id !== actor.partyId) throw new NotFound('پروژه پیدا نشد.');
  }
  return 'pending';
}

/** Registers a building project of a builder. */
export async function createProject(deps: Deps, actor: Actor, input: { name: string; city?: string; province?: string; lat?: number | null; lng?: number | null; address?: string; permitNo?: string; builderPartyId: number; landownerPartyId?: number; progressPct?: number; supervisor?: string; plannedDeliveryDay?: string } & ProjectFacts): Promise<number> {
  const review = await projectWriter(deps, actor, { ownerPartyId: input.builderPartyId });
  ensure(input.name.trim().length >= 2, 'نام پروژه را بنویسید.', 'name');
  ensure(!input.province?.trim() || isProvince(input.province.trim()), 'استان را از فهرست انتخاب کنید.', 'province');
  await assertParty(deps, input.builderPartyId, 'builderPartyId');
  await assertRole(deps, input.builderPartyId, 'builder');
  if (input.landownerPartyId) await assertParty(deps, input.landownerPartyId, 'landownerPartyId');
  const pct = input.progressPct ?? 0;
  ensure(Number.isInteger(pct) && pct >= 0 && pct <= 100, 'درصد پیشرفت بین ۰ تا ۱۰۰ باشد.', 'progressPct');
  const id = idOf(await deps.db.q.insertInto('projects').values({
    name: input.name.trim(), city: input.city?.trim() || null, province: input.province?.trim() || null, address: input.address ?? null,
    lat_e6: geo(input.lat, -90, 90, 'lat'), lng_e6: geo(input.lng, -180, 180, 'lng'), review_status: review, created_by: actor.userId, permit_no: input.permitNo ?? null, builder_party_id: input.builderPartyId,
    landowner_party_id: input.landownerPartyId ?? null, progress_pct: pct, supervisor: input.supervisor ?? null, planned_delivery_day: input.plannedDeliveryDay ?? null, ...factValues(input), created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'project.create', 'project', id);
  return id;
}

/** A point on the map in degrees, stored as degrees × 10^6 (null when not picked). */
function geo(v: number | null | undefined, min: number, max: number, field: string): number | null {
  if (v == null || (v as unknown) === '') return null;
  ensure(Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max, 'جای روی نقشه درست نیست.', field);
  return Math.round(Number(v) * 1_000_000);
}

/** Changes a project's facts (usage, stage, areas, unit value, what is open to trade). */
export async function updateProjectFacts(deps: Deps, actor: Actor, projectId: number, facts: ProjectFacts): Promise<void> {
  await projectWriter(deps, actor, { projectId });
  const v = factValues(facts);
  const p = await deps.db.q.selectFrom('projects').select('id').where('id', '=', projectId).executeTakeFirst();
  if (!p) throw new NotFound('پروژه پیدا نشد.');
  await deps.db.q.updateTable('projects').set(v).where('id', '=', projectId).execute();
  await audit(deps, actor, 'project.facts', 'project', projectId);
}

/** Marks an asset open or closed to trade; a closed asset cannot be offered in a deal. */
export async function setAssetTradable(deps: Deps, actor: Actor, assetId: number, tradable: boolean): Promise<void> {
  requirePerm(actor, 'projects.write');
  const r = await deps.db.q.updateTable('assets').set({ tradable: tradable ? 1 : 0 }).where('id', '=', assetId).executeTakeFirst();
  if (!changed(r)) {
    const a = await deps.db.q.selectFrom('assets').select('id').where('id', '=', assetId).executeTakeFirst();
    if (!a) throw new NotFound('دارایی پیدا نشد.');
  }
  await audit(deps, actor, 'asset.tradable', 'asset', assetId, { tradable });
}

/** Refuses an asset the builder does not want to trade. */
export async function assertTradable(deps: Deps, assetId: number): Promise<void> {
  const a = await deps.db.q.selectFrom('assets').select('tradable').where('id', '=', assetId).executeTakeFirst();
  if (!a) throw new NotFound('دارایی پیدا نشد.');
  ensure(!!a.tradable, 'سازنده این دارایی را برای تهاتر نمی‌دهد.', 'assetId');
}

/** Updates the physical progress reported by the supervisor. */
export async function setProgress(deps: Deps, actor: Actor, projectId: number, pct: number): Promise<void> {
  requirePerm(actor, 'projects.write');
  ensure(Number.isInteger(pct) && pct >= 0 && pct <= 100, 'درصد پیشرفت بین ۰ تا ۱۰۰ باشد.', 'progressPct');
  const r = await deps.db.q.updateTable('projects').set({ progress_pct: pct }).where('id', '=', projectId).executeTakeFirst();
  if (!changed(r)) throw new NotFound();
  await audit(deps, actor, 'project.progress', 'project', projectId, { pct });
}

/** Lists projects with their builder name and asset counts. */
export async function listProjects(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  return deps.db.q.selectFrom('projects as p').innerJoin('parties as b', 'b.id', 'p.builder_party_id')
    .select(['p.id', 'p.name', 'p.city', 'p.province', 'p.review_status as reviewStatus', 'p.permit_no as permitNo', 'p.progress_pct as progressPct', 'p.planned_delivery_day as plannedDeliveryDay', 'b.name as builderName', 'p.builder_party_id as builderPartyId',
      sql<number>`(SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id)`.as('assetCount'),
      sql<number>`(SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id AND a.status <> 'free')`.as('committedCount')])
    .orderBy('p.id', 'desc').execute();
}

/** The type an asset of an old kind gets when none is given (the same rule as migration 0030). */
const typeIdOfKind = (kind: AssetKind) => (kind === 'land' ? 2 : kind === 'participation_share' ? 5 : 1);

/** The old kind an asset of a type gets, so deals and reports that read the kind keep working. */
function kindOfType(t: AssetType, projectId: number | undefined): AssetKind {
  if (t.family === 'share') return 'participation_share';
  if (t.family !== 'real_estate') return 'other';
  if (t.key === 'land') return 'land';
  return projectId ? 'unit_under_construction' : 'ready_property';
}

export interface AssetInput {
  projectId?: number; ownerPartyId: number; kind?: AssetKind; typeId?: number; attrs?: Record<string, unknown>; quantity?: number;
  title: string; uniqueId?: string; areaM2?: number; floor?: number; baseValueRials: number;
}

/**
 * Registers an asset owned by a party: a unit in a project, a property, or any other type (car, coin, dollar, rebar…).
 * With a type, its attributes are checked against the type and its quantity is in the type's unit; area and floor come from those attributes.
 */
export async function createAsset(deps: Deps, actor: Actor, input: AssetInput & UnitExtras): Promise<number> {
  const review = await projectWriter(deps, actor, { ownerPartyId: input.ownerPartyId, projectId: input.projectId ?? null });
  ensure(input.title.trim().length >= 2, 'عنوان دارایی را بنویسید.', 'title');
  ensure(isValidRials(input.baseValueRials) && input.baseValueRials >= 0, 'ارزش پایه را درست وارد کنید.', 'baseValueRials');
  const type = input.typeId ? await assetTypeById(deps, actor, input.typeId) : null;
  const kind = input.kind ?? (type ? kindOfType(type, input.projectId) : undefined);
  ensure(kind && ASSET_KINDS.includes(kind), 'نوع دارایی را انتخاب کنید.', type ? 'typeId' : 'kind');
  await assertParty(deps, input.ownerPartyId, 'ownerPartyId');
  if (input.projectId) {
    const p = await deps.db.q.selectFrom('projects').select('id').where('id', '=', input.projectId).executeTakeFirst();
    ensure(p, 'پروژه پیدا نشد.', 'projectId');
  }
  if (kind === 'unit_under_construction') ensure(input.projectId, 'واحد در حال ساخت باید به یک پروژه وصل باشد.', 'projectId');
  if (type?.needsProject) ensure(input.projectId, `${type.name} باید به یک پروژه وصل باشد.`, 'projectId');
  if (input.uniqueId) {
    ensure(!(await deps.db.q.selectFrom('assets').select('id').where('unique_id', '=', input.uniqueId.trim()).executeTakeFirst()), 'این شناسه یکتا قبلاً برای دارایی دیگری ثبت شده است.', 'uniqueId');
  }
  const checked = type ? checkAttrValues(type, input.attrs ?? {}) : { rows: [], byKey: {} as Record<string, string> };
  if (!type) {
    // an asset made the older way (the project wizard): its area, floor, parking and storage are also stored as attributes of its type
    const t = await assetTypeById(deps, actor, typeIdOfKind(kind)).catch(() => null);
    const given: Record<string, number | undefined> = { area: input.areaM2, floor: input.floor, parking: input.parkingCount, storage: input.storageCount };
    for (const a of t?.attrs ?? []) if (given[a.key] != null) checked.rows.push({ attrId: a.id, value: String(given[a.key]) });
  }
  const num = (k: string) => (checked.byKey[k] != null ? Number(checked.byKey[k]) : undefined);
  const areaM2 = input.areaM2 ?? num('area');
  const area = areaM2 != null ? Math.round(areaM2 * 100) : null;
  if (area != null) ensure(Number.isFinite(area) && area > 0 && area < 1_000_000_000, 'متراژ را درست وارد کنید.', type ? 'attrs.area' : 'areaM2');
  let quantity: number;
  if (input.quantity != null) {
    ensure(Number.isFinite(input.quantity) && input.quantity > 0 && input.quantity < 1e12, 'مقدار را درست وارد کنید.', 'quantity');
    if (type && !type.divisible) ensure(Number.isInteger(input.quantity), `مقدار ${type.name} عدد صحیح است.`, 'quantity');
    quantity = Math.round(input.quantity * 100);
  } else if (area != null && (!type || type.family === 'real_estate')) quantity = area;
  else {
    ensure(!type || type.family === 'real_estate' || type.family === 'share' || !type.divisible, 'مقدار را بنویسید.', 'quantity');
    quantity = 100;
  }
  const extras = extraValues({ ...input, parkingCount: input.parkingCount ?? num('parking'), storageCount: input.storageCount ?? num('storage') });
  return deps.db.tx(async () => {
    const id = idOf(await deps.db.q.insertInto('assets').values({ ...extras,
      project_id: input.projectId ?? null, owner_party_id: input.ownerPartyId, kind, type_id: type?.id ?? typeIdOfKind(kind), quantity_x100: quantity,
      title: input.title.trim(), unique_id: input.uniqueId?.trim() || null,
      area_m2_x100: area, floor: input.floor ?? num('floor') ?? null, base_value_rials: input.baseValueRials, created_at: nowIso(deps), review_status: review, created_by: actor.userId,
    }).executeTakeFirstOrThrow());
    if (checked.rows.length) await deps.db.q.insertInto('asset_attr_values').values(checked.rows.map((r) => ({ asset_id: id, attr_id: r.attrId, value: r.value }))).execute();
    await audit(deps, actor, 'asset.create', 'asset', id);
    return id;
  });
}

/** A unit's parking spaces and storerooms, with the price of one of each (both already counted in its base value). */
export interface UnitExtras { parkingCount?: number; storageCount?: number; parkingPriceRials?: number; storagePriceRials?: number }

function extraValues(x: UnitExtras) {
  const count = (v: number | undefined, label: string, field: string) => {
    const n = v ?? 0;
    ensure(Number.isInteger(n) && n >= 0 && n <= 20, `تعداد ${label} بین ۰ تا ۲۰ است.`, field);
    return n;
  };
  const price = (v: number | undefined, label: string, field: string) => {
    const n = v ?? 0;
    ensure(isValidRials(n) && n >= 0, `قیمت ${label} را درست وارد کنید.`, field);
    return n;
  };
  return {
    parking_count: count(x.parkingCount, 'پارکینگ', 'parkingCount'), storage_count: count(x.storageCount, 'انباری', 'storageCount'),
    parking_price_rials: price(x.parkingPriceRials, 'پارکینگ', 'parkingPriceRials'), storage_price_rials: price(x.storagePriceRials, 'انباری', 'storagePriceRials'),
  };
}

/** SUM of live shares of an asset (provisional, final, blocked). */
const committedBp = sql<number>`COALESCE((SELECT SUM(s.share_bp) FROM asset_shares s WHERE s.asset_id = a.id AND s.status IN ('provisional', 'final', 'blocked')), 0)`;

/** Lists assets, optionally of one project or owner, with the share already committed. */
export async function listAssets(deps: Deps, actor: Actor, filter: { projectId?: number; ownerPartyId?: number } = {}) {
  requirePerm(actor, 'cases.read');
  let q = deps.db.q.selectFrom('assets as a').innerJoin('parties as o', 'o.id', 'a.owner_party_id').leftJoin('asset_types as t', 't.id', 'a.type_id')
    .select(['a.review_status as reviewStatus', 'a.type_id as typeId', 't.name as typeName', 't.family', 't.measure_unit as measureUnit', 'a.quantity_x100 as quantityX100', 'a.id', 'a.project_id as projectId', 'a.owner_party_id as ownerPartyId', 'o.name as ownerName', 'a.kind', 'a.title', 'a.unique_id as uniqueId', 'a.area_m2_x100 as areaM2x100',
      'a.floor', 'a.base_value_rials as baseValueRials', 'a.status', 'a.tradable', 'a.parking_count as parkingCount', 'a.storage_count as storageCount',
      'a.parking_price_rials as parkingPriceRials', 'a.storage_price_rials as storagePriceRials', committedBp.as('committedBp')]);
  if (filter.projectId) q = q.where('a.project_id', '=', filter.projectId);
  if (filter.ownerPartyId) q = q.where('a.owner_party_id', '=', filter.ownerPartyId);
  const rows = await q.orderBy('a.id').execute();
  const values = rows.length ? await deps.db.q.selectFrom('asset_attr_values as v').innerJoin('asset_type_attrs as t', 't.id', 'v.attr_id')
    .select(['v.asset_id as assetId', 't.key', 't.label', 't.kind', 'v.value']).where('v.asset_id', 'in', rows.map((r) => r.id)).orderBy('t.sort').execute() : [];
  return rows.map((r) => ({ ...r, attrs: values.filter((v) => v.assetId === r.id).map(({ key, label, kind, value }) => ({ key, label, kind, value })),
    quantity: r.quantityX100 == null ? null : Number(r.quantityX100) / 100, tradable: !!r.tradable, committedBp: Number(r.committedBp), parkingPriceRials: Number(r.parkingPriceRials), storagePriceRials: Number(r.storagePriceRials) }));
}

/** Share of an asset still free, in basis points. */
export async function freeShareBp(deps: Deps, assetId: number): Promise<number> {
  const r = await deps.db.q.selectFrom('asset_shares').select(sql<number>`COALESCE(SUM(share_bp), 0)`.as('s'))
    .where('asset_id', '=', assetId).where('status', 'in', ['provisional', 'final', 'blocked', 'transferred']).executeTakeFirstOrThrow();
  return FULL_SHARE_BP - Number(r.s);
}

/**
 * Commits a share of an asset to a party for a deal. Runs inside the caller's transaction, which holds the write lock,
 * and locks the asset row (FOR UPDATE), so two concurrent attempts on the same asset are serialised and the second sees the first one's share.
 */
export async function commitShare(deps: Deps, input: { assetId: number; partyId: number; shareBp: number; dealId: number; quantityX100?: number | null }): Promise<number> {
  if (!deps.db.inTx) throw new Error('commitShare must run inside a transaction');
  const a = await deps.db.q.selectFrom('assets').select(['status', 'owner_party_id']).where('id', '=', input.assetId).forUpdate().executeTakeFirst();
  if (!a) throw new NotFound('دارایی پیدا نشد.');
  if (a.status === 'transferred') throw new DomainError('این دارایی قبلاً منتقل شده است.', 'assetId');
  const free = await freeShareBp(deps, input.assetId);
  // a share by quantity (0047) is checked on the quantity, and its bp is worked out again now, against what is free at this moment
  const qa = input.quantityX100 ? await quantityAsset(deps, input.assetId) : null;
  if (qa && input.quantityX100) {
    const freeQ = await freeQuantityX100(deps, input.assetId, qa.totalX100);
    if (input.quantityX100 > freeQ) throw new DomainError(freeQ === 0 ? 'این دارایی قبلاً کامل واگذار شده است و دوباره واگذار نمی‌شود.' : `فقط ${(freeQ / 100).toLocaleString('fa-IR')} ${qa.unit} از این دارایی آزاد است.`, 'assetId');
    input = { ...input, shareBp: quantityToBp(input.quantityX100, qa.totalX100, freeQ, free) };
  }
  ensure(Number.isInteger(input.shareBp) && input.shareBp > 0 && input.shareBp <= FULL_SHARE_BP, 'سهم باید بین ۰ و ۱۰۰ درصد باشد.', 'shareBp');
  if (input.shareBp > free) {
    throw new DomainError(free === 0 ? 'این دارایی قبلاً کامل واگذار شده است و دوباره واگذار نمی‌شود.' : `فقط ${(free / 100).toLocaleString('fa-IR')} درصد از این دارایی آزاد است.`, 'assetId');
  }
  const id = idOf(await deps.db.q.insertInto('asset_shares').values({
    asset_id: input.assetId, party_id: input.partyId, share_bp: input.shareBp, quantity_x100: qa ? input.quantityX100 ?? null : null, deal_id: input.dealId, status: 'provisional', created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await deps.db.q.updateTable('assets').set({ status: 'locked' }).where('id', '=', input.assetId).execute();
  return id;
}


export interface UnitInput extends UnitExtras { floor: number; title: string; areaM2?: number; baseValueRials: number; ownerPartyId?: number; uniqueId?: string }

/** Adds units to a project in one go (the floor table); each belongs to the builder unless another owner (the landowner) is named. */
export async function addUnits(deps: Deps, actor: Actor, projectId: number, units: UnitInput[]): Promise<number[]> {
  await projectWriter(deps, actor, { projectId });
  ensure(units.length > 0 && units.length <= 500, 'دست‌کم یک واحد و حداکثر ۵۰۰ واحد.', 'units');
  return deps.db.tx(async () => {
    const p = await deps.db.q.selectFrom('projects').select(['id', 'builder_party_id', 'landowner_party_id']).where('id', '=', projectId).executeTakeFirst();
    if (!p) throw new NotFound('پروژه پیدا نشد.');
    const ids: number[] = [];
    for (const [i, u] of units.entries()) {
      ensure(Number.isInteger(u.floor) && u.floor >= -10 && u.floor <= 200, `طبقهٔ ردیف ${(i + 1).toLocaleString('fa-IR')} درست نیست.`, 'units');
      const owner = u.ownerPartyId ?? p.builder_party_id;
      ensure(owner === p.builder_party_id || owner === p.landowner_party_id, 'مالک واحد سازنده یا مالک زمین همین پروژه است.', 'units');
      try {
        ids.push(await createAsset(deps, actor, { projectId, ownerPartyId: owner, kind: 'unit_under_construction', title: u.title, uniqueId: u.uniqueId, areaM2: u.areaM2, floor: u.floor, baseValueRials: u.baseValueRials, parkingCount: u.parkingCount, storageCount: u.storageCount, parkingPriceRials: u.parkingPriceRials, storagePriceRials: u.storagePriceRials }));
      } catch (e) {
        if (e instanceof DomainError) throw new DomainError(`واحد «${u.title}»: ${e.message}`, 'units');
        throw e;
      }
    }
    return ids;
  });
}

/** The project wizard's last step: the project and its floor table in one transaction. */
export async function createProjectWithUnits(deps: Deps, actor: Actor, input: Parameters<typeof createProject>[2] & ProjectPrices & { units: UnitInput[]; amenities?: string[] }): Promise<number> {
  await projectWriter(deps, actor, { ownerPartyId: input.builderPartyId });
  return deps.db.tx(async () => {
    const id = await createProject(deps, actor, input);
    await setProjectPrices(deps, actor, id, input);
    if (input.units.length) await addUnits(deps, actor, id, input.units);
    if (input.amenities?.length) await setAmenities(deps, actor, id, input.amenities);
    return id;
  });
}

/** The project's price per m², per parking space and per storeroom: the defaults for its units. */
export interface ProjectPrices { priceM2Rials?: number | null; parkingPriceRials?: number | null; storagePriceRials?: number | null }

export async function setProjectPrices(deps: Deps, actor: Actor, projectId: number, x: ProjectPrices): Promise<void> {
  await projectWriter(deps, actor, { projectId });
  const v = (n: number | null | undefined, field: string) => {
    if (n == null) return null;
    ensure(isValidRials(n) && n >= 0, 'قیمت را درست وارد کنید.', field);
    return n;
  };
  await deps.db.q.updateTable('projects').set({ price_m2_rials: v(x.priceM2Rials, 'priceM2Rials'), parking_price_rials: v(x.parkingPriceRials, 'parkingPriceRials'), storage_price_rials: v(x.storagePriceRials, 'storagePriceRials') })
    .where('id', '=', projectId).execute();
}

/** Replaces the project's shared spaces («مشاعات»: pool, hall, …); each label once, 2–80 letters, at most 40. */
export async function setAmenities(deps: Deps, actor: Actor, projectId: number, labels: string[]): Promise<void> {
  await projectWriter(deps, actor, { projectId });
  const clean = [...new Set(labels.map((l) => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean))];
  ensure(clean.length <= 40, 'حداکثر ۴۰ مورد مشاعات.', 'amenities');
  for (const l of clean) ensure(l.length >= 2 && l.length <= 80, `«${l.slice(0, 20)}» باید ۲ تا ۸۰ حرف باشد.`, 'amenities');
  await deps.db.tx(async () => {
    const p = await deps.db.q.selectFrom('projects').select('id').where('id', '=', projectId).executeTakeFirst();
    if (!p) throw new NotFound('پروژه پیدا نشد.');
    await deps.db.q.deleteFrom('project_amenities').where('project_id', '=', projectId).execute();
    if (clean.length) await deps.db.q.insertInto('project_amenities').values(clean.map((label) => ({ project_id: projectId, label }))).execute();
  });
  await audit(deps, actor, 'project.amenities', 'project', projectId, { count: clean.length });
}

/** One project: its facts and its units floor by floor, top floor first, each with the share already committed. */
export async function projectDetail(deps: Deps, actor: Actor, id: number) {
  requirePerm(actor, 'cases.read');
  const p = await deps.db.q.selectFrom('projects as p').innerJoin('parties as b', 'b.id', 'p.builder_party_id').leftJoin('parties as l', 'l.id', 'p.landowner_party_id')
    .select(['p.id', 'p.name', 'p.city', 'p.address', 'p.permit_no as permitNo', 'p.progress_pct as progressPct', 'p.supervisor', 'p.planned_delivery_day as plannedDeliveryDay',
      'p.builder_party_id as builderPartyId', 'b.name as builderName', 'p.landowner_party_id as landownerPartyId', 'l.name as landownerName',
      'p.usage_kind as usageKind', 'p.construction_stage as constructionStage', 'p.total_area_m2_x100 as totalAreaM2x100', 'p.unit_count as declaredUnitCount',
      'p.unit_area_m2_x100 as unitAreaM2x100', 'p.unit_value_rials as unitValueRials', 'p.tradable_note as tradableNote',
      'p.price_m2_rials as priceM2Rials', 'p.parking_price_rials as parkingPriceRials', 'p.storage_price_rials as storagePriceRials'])
    .where('p.id', '=', id).executeTakeFirst();
  if (!p) throw new NotFound('پروژه پیدا نشد.');
  const amenities = (await deps.db.q.selectFrom('project_amenities').select('label').where('project_id', '=', id).orderBy('id').execute()).map((r) => r.label);
  const units = await Promise.all((await listAssets(deps, actor, { projectId: id })).map(async (u) => ({ ...u, valuation: await latestPropertyValuation(deps, 'asset', u.id) })));
  const floors = [...new Set(units.map((u) => u.floor ?? 0))].sort((a, b) => b - a);
  return { ...p, amenities, priceM2Rials: p.priceM2Rials == null ? null : Number(p.priceM2Rials), parkingPriceRials: p.parkingPriceRials == null ? null : Number(p.parkingPriceRials),
    storagePriceRials: p.storagePriceRials == null ? null : Number(p.storagePriceRials), valuation: await latestPropertyValuation(deps, 'project', id), floors: floors.map((f) => ({ floor: f, units: units.filter((u) => (u.floor ?? 0) === f) })), unitCount: units.length,
    totalValueRials: units.reduce((s, u) => s + u.baseValueRials, 0), committedCount: units.filter((u) => u.committedBp > 0).length };
}
