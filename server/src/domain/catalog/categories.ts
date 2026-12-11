/**
 * The fixed two-level category tree of goods and services: a top category (آهن‌آلات) and its subcategories (میلگرد), each with its units;
 * the first unit is the item's default (decision 0039).
 *
 * Rules: offerings and requests point at an active node; the admin may add a node or switch one off, never delete or rename a used one;
 * a name given as text is resolved to a node (a top category before a subcategory of the same name).
 * Never: accepts a category that is not in the tree.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';

export type CategoryKind = 'goods' | 'service';
export interface CategoryNode { id: number; parentId: number | null; kind: CategoryKind; name: string; units: string[]; active: boolean; children: CategoryNode[] }

/** The whole tree, top categories in order with their subcategories; switched-off nodes only when asked (admin page). */
export async function listCategories(deps: Deps, _actor: Actor, opts: { includeInactive?: boolean } = {}): Promise<CategoryNode[]> {
  let q = deps.db.q.selectFrom('categories').select(['id', 'parent_id', 'kind', 'name', 'units', 'active']).orderBy('kind').orderBy('sort').orderBy('id');
  if (!opts.includeInactive) q = q.where('active', '=', 1);
  const rows = await q.execute();
  const node = (r: (typeof rows)[number]): CategoryNode => ({ id: r.id, parentId: r.parent_id, kind: r.kind as CategoryKind, name: r.name, units: r.units ? r.units.split('، ').filter(Boolean) : [], active: !!r.active, children: [] });
  const tops = rows.filter((r) => r.parent_id == null).map(node);
  const byId = new Map(tops.map((t) => [t.id, t]));
  for (const r of rows) if (r.parent_id != null) byId.get(r.parent_id)?.children.push(node(r));
  return tops;
}

/** Resolves an id or a name to an active node and its top category; throws a field error on «category» otherwise. */
export async function resolveCategory(deps: Deps, input: { categoryId?: number | null; category?: string | null }): Promise<{ id: number; name: string; topId: number }> {
  let q = deps.db.q.selectFrom('categories').select(['id', 'name', 'parent_id']).where('active', '=', 1);
  if (input.categoryId) q = q.where('id', '=', input.categoryId);
  else {
    const name = (input.category ?? '').trim();
    ensure(name.length >= 2, 'دسته را انتخاب کنید.', 'category');
    q = q.where('name', '=', name).orderBy((eb) => eb('parent_id', 'is not', null)).orderBy('id');
  }
  const row = await q.executeTakeFirst();
  ensure(row, 'دسته را از فهرست انتخاب کنید.', 'category');
  return { id: row.id, name: row.name, topId: row.parent_id ?? row.id };
}

/** The top category of a node (itself for a top category); null for a missing node. */
export async function topOf(deps: Deps, id: number | null): Promise<number | null> {
  if (!id) return null;
  const r = await deps.db.q.selectFrom('categories').select(['id', 'parent_id']).where('id', '=', id).executeTakeFirst();
  return r ? r.parent_id ?? r.id : null;
}

/** Adds a top category (no parent) or a subcategory; the name is unique among its siblings. */
export async function addCategory(deps: Deps, actor: Actor, input: { parentId?: number | null; kind?: CategoryKind; name: string; units?: string }): Promise<number> {
  requirePerm(actor, 'settings.write');
  const name = input.name.trim();
  ensure(name.length >= 2 && name.length <= 60, 'نام دسته را بنویسید (۲ تا ۶۰ حرف).', 'name');
  return deps.db.tx(async () => {
    let kind = input.kind;
    if (input.parentId) {
      const p = await deps.db.q.selectFrom('categories').select(['kind', 'parent_id', 'units']).where('id', '=', input.parentId).executeTakeFirst();
      ensure(p && p.parent_id == null, 'دستهٔ بالا را از فهرست انتخاب کنید.', 'parentId');
      kind = p.kind as CategoryKind;
      input.units ||= p.units ?? undefined;
    }
    ensure(kind === 'goods' || kind === 'service', 'کالا یا خدمت را انتخاب کنید.', 'kind');
    const dup = await deps.db.q.selectFrom('categories').select('id').where('name', '=', name)
      .where((eb) => input.parentId ? eb('parent_id', '=', input.parentId) : eb('parent_id', 'is', null)).executeTakeFirst();
    ensure(!dup, 'این نام در همین دسته هست.', 'name');
    const sort = await deps.db.q.selectFrom('categories').select((eb) => eb.fn.max('sort').as('m'))
      .where((eb) => input.parentId ? eb('parent_id', '=', input.parentId) : eb('parent_id', 'is', null)).executeTakeFirst();
    const id = idOf(await deps.db.q.insertInto('categories').values({
      parent_id: input.parentId ?? null, kind, name, units: input.units?.trim() || null, sort: Number(sort?.m ?? 0) + 1, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await audit(deps, actor, 'category.add', 'category', id);
    return id;
  });
}

/** Switches a node on or off; off hides it from pickers but keeps every offering and request that uses it. */
export async function setCategoryActive(deps: Deps, actor: Actor, id: number, active: boolean): Promise<void> {
  requirePerm(actor, 'settings.write');
  const r = await deps.db.q.updateTable('categories').set({ active: active ? 1 : 0 }).where('id', '=', id).executeTakeFirst();
  ensure(Number(r.numUpdatedRows) === 1, 'دسته پیدا نشد.', 'id');
  await audit(deps, actor, active ? 'category.on' : 'category.off', 'category', id);
}

/** Sets a node's units in order; the first is its default (a need's amount starts in it). */
export async function setCategoryUnits(deps: Deps, actor: Actor, id: number, units: string[]): Promise<void> {
  requirePerm(actor, 'settings.write');
  const list = [...new Set((units ?? []).map((u) => String(u).replace(/[،,]/g, ' ').trim()).filter(Boolean))];
  ensure(list.length > 0 && list.every((u) => u.length <= 30), 'دست‌کم یک واحد بنویسید؛ اولی واحد پیش‌فرض است.', 'units');
  const text = list.join('، ');
  ensure(text.length <= 120, 'واحدها بیش از اندازه است.', 'units');
  const r = await deps.db.q.updateTable('categories').set({ units: text }).where('id', '=', id).executeTakeFirst();
  ensure(Number(r.numUpdatedRows) === 1, 'دسته پیدا نشد.', 'id');
  await audit(deps, actor, 'category.units', 'category', id, { units: text });
}
