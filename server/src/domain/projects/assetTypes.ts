/**
 * Asset types (decision 0044): what kinds of asset can come into a barter (apartment, land, car, coin, dollar, rebar…), each with its family,
 * unit of measure, how it is valued and its own attributes; an asset's attribute values are checked against its type.
 *
 * Rules: a type or an attribute is switched off, never deleted or renamed; keys are latin and unique (per type for attributes);
 * a required attribute must have a value; a choice attribute takes only one of its choices.
 * Never: accepts an attribute value for another type; lets anyone without settings.write change a type.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { changed, idOf } from '../../db/db.ts';
import { mapAsync } from '../../lib/async.ts';
import { priceOfDay, recentAssetPrices, type PriceOfDay } from './assetPrices.ts';

export type AssetFamily = 'real_estate' | 'share' | 'vehicle' | 'precious_metal' | 'currency' | 'commodity' | 'equipment' | 'receivable';
export const ASSET_FAMILIES: AssetFamily[] = ['real_estate', 'share', 'vehicle', 'precious_metal', 'currency', 'commodity', 'equipment', 'receivable'];
export type AttrKind = 'text' | 'int' | 'decimal' | 'rials' | 'date' | 'bool' | 'choice';
export const ATTR_KINDS: AttrKind[] = ['text', 'int', 'decimal', 'rials', 'date', 'bool', 'choice'];
export type Valuation = 'appraisal' | 'unit_price' | 'fx_rate' | 'face_value';
export const VALUATIONS: Valuation[] = ['appraisal', 'unit_price', 'fx_rate', 'face_value'];

export interface AssetAttr { id: number; key: string; label: string; kind: AttrKind; choices: string[]; required: boolean; active: boolean }
export interface AssetType {
  id: number; key: string; name: string; family: AssetFamily; measureUnit: string; divisible: boolean; needsProject: boolean;
  valuation: Valuation; categoryId: number | null; currencyCode: string | null; active: boolean; attrs: AssetAttr[];
  /** For a unit-priced or currency type: the price of one unit today (0047) and, for a unit-priced type, its last prices. */
  price: PriceOfDay | null; prices: { id: number; priceRials: number; day: string; note: string | null }[];
}

const KEY = /^[a-z][a-z0-9_]{1,29}$/;
const splitChoices = (s: string | null) => (s ? s.split(/[،,]/).map((c) => c.trim()).filter(Boolean) : []);

/** Every type with its attributes, in order; switched-off ones only when asked (settings page). */
export async function listAssetTypes(deps: Deps, _actor: Actor, opts: { includeInactive?: boolean } = {}): Promise<AssetType[]> {
  let tq = deps.db.q.selectFrom('asset_types').selectAll().orderBy('sort').orderBy('id');
  if (!opts.includeInactive) tq = tq.where('active', '=', 1);
  const types = await tq.execute();
  if (!types.length) return [];
  let aq = deps.db.q.selectFrom('asset_type_attrs').selectAll().where('type_id', 'in', types.map((t) => t.id)).orderBy('sort').orderBy('id');
  if (!opts.includeInactive) aq = aq.where('active', '=', 1);
  const attrs = await aq.execute();
  const priced = await mapAsync(types, async (t) => (t.valuation === 'unit_price' || t.valuation === 'fx_rate'
    ? { price: await priceOfDay(deps, t.id), prices: t.valuation === 'unit_price' ? await recentAssetPrices(deps, t.id) : [] } : { price: null, prices: [] }));
  return types.map((t, n) => ({ ...priced[n],
    id: t.id, key: t.key, name: t.name, family: t.family as AssetFamily, measureUnit: t.measure_unit, divisible: !!t.divisible, needsProject: !!t.needs_project,
    valuation: t.valuation as Valuation, categoryId: t.category_id, currencyCode: t.currency_code, active: !!t.active,
    attrs: attrs.filter((a) => a.type_id === t.id).map((a) => ({ id: a.id, key: a.key, label: a.label, kind: a.kind as AttrKind, choices: splitChoices(a.choices), required: !!a.required, active: !!a.active })),
  }));
}

/** Adds a type; its key is made from the given key or from the next free id. */
export async function addAssetType(deps: Deps, actor: Actor, input: { name: string; family: AssetFamily; measureUnit: string; divisible?: boolean; valuation?: Valuation; key?: string }): Promise<number> {
  requirePerm(actor, 'settings.write');
  const name = input.name.trim();
  ensure(name.length >= 2 && name.length <= 60, 'نام نوع دارایی را بنویسید (تا ۶۰ حرف).', 'name');
  ensure(ASSET_FAMILIES.includes(input.family), 'گروه دارایی را انتخاب کنید.', 'family');
  const unit = input.measureUnit.trim();
  ensure(unit.length >= 1 && unit.length <= 20, 'واحد اندازه را بنویسید (مثل عدد، متر، گرم).', 'measureUnit');
  const valuation = input.valuation ?? 'appraisal';
  ensure(VALUATIONS.includes(valuation), 'روش ارزش‌گذاری را انتخاب کنید.', 'valuation');
  ensure(!(await deps.db.q.selectFrom('asset_types').select('id').where('name', '=', name).executeTakeFirst()), 'نوعی با همین نام هست.', 'name');
  return deps.db.tx(async () => {
    const max = await deps.db.q.selectFrom('asset_types').select((e) => e.fn.max('sort').as('m')).executeTakeFirstOrThrow();
    const key = input.key?.trim() || `type_${Date.now().toString(36)}`;
    ensure(KEY.test(key), 'کلید نوع فقط حروف کوچک لاتین و عدد باشد.', 'key');
    ensure(!(await deps.db.q.selectFrom('asset_types').select('id').where('key', '=', key).executeTakeFirst()), 'این کلید قبلاً به کار رفته است.', 'key');
    const id = idOf(await deps.db.q.insertInto('asset_types').values({
      key, name, family: input.family, measure_unit: unit, divisible: input.divisible === false ? 0 : 1, needs_project: input.family === 'share' ? 1 : 0,
      valuation, sort: Number(max.m ?? 0) + 1, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await audit(deps, actor, 'assetType.add', 'asset_type', id);
    return id;
  });
}

/** Adds an attribute to a type. */
export async function addAssetTypeAttr(deps: Deps, actor: Actor, typeId: number, input: { label: string; kind: AttrKind; choices?: string; required?: boolean; key?: string }): Promise<number> {
  requirePerm(actor, 'settings.write');
  const t = await deps.db.q.selectFrom('asset_types').select('id').where('id', '=', typeId).executeTakeFirst();
  if (!t) throw new NotFound('نوع دارایی پیدا نشد.');
  const label = input.label.trim();
  ensure(label.length >= 2 && label.length <= 60, 'نام ویژگی را بنویسید (تا ۶۰ حرف).', 'label');
  ensure(ATTR_KINDS.includes(input.kind), 'نوع پاسخ ویژگی را انتخاب کنید.', 'kind');
  const choices = splitChoices(input.choices ?? null);
  if (input.kind === 'choice') ensure(choices.length >= 2 && choices.length <= 20, 'دست‌کم دو گزینه بنویسید و با «،» جدا کنید.', 'choices');
  const existing = await deps.db.q.selectFrom('asset_type_attrs').select(['key', 'label', 'sort']).where('type_id', '=', typeId).execute();
  ensure(!existing.some((a) => a.label === label), 'این نوع ویژگی‌ای با همین نام دارد.', 'label');
  const key = input.key?.trim() || `attr_${existing.length + 1}`;
  ensure(KEY.test(key) && !existing.some((a) => a.key === key), 'کلید ویژگی تکراری یا نادرست است.', 'key');
  const id = idOf(await deps.db.q.insertInto('asset_type_attrs').values({
    type_id: typeId, key, label, kind: input.kind, choices: input.kind === 'choice' ? choices.join('، ') : null, required: input.required ? 1 : 0,
    sort: Math.max(0, ...existing.map((a) => a.sort)) + 1,
  }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'assetType.attr', 'asset_type', typeId, { attrId: id });
  return id;
}

/** Switches a type on or off; an off type is not offered for new assets, old assets keep it. */
export async function setAssetTypeActive(deps: Deps, actor: Actor, id: number, active: boolean): Promise<void> {
  requirePerm(actor, 'settings.write');
  const r = await deps.db.q.updateTable('asset_types').set({ active: active ? 1 : 0 }).where('id', '=', id).executeTakeFirst();
  if (!changed(r)) { const x = await deps.db.q.selectFrom('asset_types').select('id').where('id', '=', id).executeTakeFirst(); if (!x) throw new NotFound('نوع دارایی پیدا نشد.'); }
  await audit(deps, actor, 'assetType.active', 'asset_type', id, { active });
}

/** Switches an attribute on or off. */
export async function setAssetAttrActive(deps: Deps, actor: Actor, attrId: number, active: boolean): Promise<void> {
  requirePerm(actor, 'settings.write');
  const a = await deps.db.q.selectFrom('asset_type_attrs').select('type_id').where('id', '=', attrId).executeTakeFirst();
  if (!a) throw new NotFound('ویژگی پیدا نشد.');
  await deps.db.q.updateTable('asset_type_attrs').set({ active: active ? 1 : 0 }).where('id', '=', attrId).execute();
  await audit(deps, actor, 'assetType.attrActive', 'asset_type', a.type_id, { attrId, active });
}

/** The values of an asset's attributes, checked against its type: [attrId, value] pairs ready to store, and the typed values by key. */
export function checkAttrValues(type: AssetType, given: Record<string, unknown>): { rows: { attrId: number; value: string }[]; byKey: Record<string, string> } {
  const rows: { attrId: number; value: string }[] = [];
  const byKey: Record<string, string> = {};
  const known = new Set(type.attrs.map((a) => a.key));
  for (const k of Object.keys(given)) if (!known.has(k)) throw new DomainError('این ویژگی برای این نوع دارایی تعریف نشده است.', `attrs.${k}`);
  for (const a of type.attrs) {
    const raw = given[a.key];
    const s = raw == null ? '' : String(raw).trim();
    const field = `attrs.${a.key}`;
    if (!s) { ensure(!a.required, `${a.label} را بنویسید.`, field); continue; }
    ensure(s.length <= 300, `${a.label} بلند است.`, field);
    const n = Number(s);
    if (a.kind === 'int') ensure(Number.isInteger(n) && Math.abs(n) < 1e9, `${a.label} را عدد درست بنویسید.`, field);
    if (a.kind === 'decimal') ensure(Number.isFinite(n) && n >= 0 && n < 1e9, `${a.label} را عدد درست بنویسید.`, field);
    if (a.kind === 'rials') ensure(isValidRials(n) && n >= 0, `${a.label} را مبلغ درست بنویسید.`, field);
    if (a.kind === 'date') ensure(/^\d{4}-\d{2}-\d{2}$/.test(s), `${a.label} را تاریخ درست بنویسید.`, field);
    if (a.kind === 'bool') ensure(s === '1' || s === '0', `${a.label} بله یا نه است.`, field);
    if (a.kind === 'choice') ensure(a.choices.includes(s), `${a.label} را از گزینه‌ها انتخاب کنید.`, field);
    rows.push({ attrId: a.id, value: s });
    byKey[a.key] = s;
  }
  return { rows, byKey };
}

/** One active type by id with its active attributes. */
export async function assetTypeById(deps: Deps, actor: Actor, id: number): Promise<AssetType> {
  const t = (await listAssetTypes(deps, actor)).find((x) => x.id === id);
  ensure(t, 'نوع دارایی را از فهرست انتخاب کنید.', 'typeId');
  return t;
}
