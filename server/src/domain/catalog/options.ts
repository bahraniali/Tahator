/**
 * Menu item options (decision 0026): an item may carry option groups such as «رنگ» or «ابعاد»; each option moves the
 * list price by a percentage (delta_bp), and a quote line picks at most one option per group.
 *
 * Rules: the price of a line is list × (10000 + Σ delta_bp) ÷ 10000; an option is switched off, never deleted, so old quotes keep their text;
 * only catalog.write edits options.
 * Never: lets one line pick two options of the same group; prices a line below zero.
 */
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';

export interface OfferingOption { id: number; groupName: string; label: string; deltaBp: number; active: boolean }

/** Options of several items (active only unless all is set), by item. */
export async function optionsOf(deps: Deps, offeringIds: number[], all = false): Promise<Map<number, OfferingOption[]>> {
  const out = new Map<number, OfferingOption[]>();
  if (!offeringIds.length) return out;
  let q = deps.db.q.selectFrom('offering_options').select(['id', 'offering_id', 'group_name', 'label', 'delta_bp', 'active']).where('offering_id', 'in', offeringIds);
  if (!all) q = q.where('active', '=', 1);
  for (const r of await q.orderBy('group_name').orderBy('sort').orderBy('id').execute()) {
    const list = out.get(r.offering_id) ?? [];
    list.push({ id: r.id, groupName: r.group_name, label: r.label, deltaBp: r.delta_bp, active: !!r.active });
    out.set(r.offering_id, list);
  }
  return out;
}

/** Every option of one item, for the catalog editor. */
export async function listOptions(deps: Deps, actor: Actor, offeringId: number): Promise<OfferingOption[]> {
  requirePerm(actor, 'cases.read');
  return (await optionsOf(deps, [offeringId], true)).get(offeringId) ?? [];
}

/** Adds an option to an item. */
export async function addOption(deps: Deps, actor: Actor, offeringId: number, input: { groupName: string; label: string; deltaBp?: number }): Promise<number> {
  requirePerm(actor, 'catalog.write');
  const group = input.groupName.trim();
  const label = input.label.trim();
  ensure(group && group.length <= 40, 'نام گروه را بنویسید (مثل رنگ).', 'groupName');
  ensure(label && label.length <= 80, 'نام گزینه را بنویسید.', 'label');
  const delta = input.deltaBp ?? 0;
  ensure(Number.isInteger(delta) && delta >= -5000 && delta <= 10000, 'اثر قیمت بین منفی ۵۰ تا ۱۰۰ درصد است.', 'deltaBp');
  const o = await deps.db.q.selectFrom('offerings').select('id').where('id', '=', offeringId).executeTakeFirst();
  if (!o) throw new NotFound('این قلم در کاتالوگ نیست.');
  const dup = await deps.db.q.selectFrom('offering_options').select('id').where('offering_id', '=', offeringId).where('group_name', '=', group).where('label', '=', label).where('active', '=', 1).executeTakeFirst();
  ensure(!dup, 'این گزینه از قبل هست.', 'label');
  const id = idOf(await deps.db.q.insertInto('offering_options').values({ offering_id: offeringId, group_name: group, label, delta_bp: delta, sort: 0, active: 1, created_at: nowIso(deps) }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'option.add', 'offering', offeringId, { optionId: id });
  return id;
}

/** Switches an option on or off. */
export async function setOptionActive(deps: Deps, actor: Actor, optionId: number, active: boolean): Promise<void> {
  requirePerm(actor, 'catalog.write');
  const r = await deps.db.q.selectFrom('offering_options').select('offering_id').where('id', '=', optionId).executeTakeFirst();
  if (!r) throw new NotFound('گزینه پیدا نشد.');
  await deps.db.q.updateTable('offering_options').set({ active: active ? 1 : 0 }).where('id', '=', optionId).execute();
  await audit(deps, actor, active ? 'option.on' : 'option.off', 'offering', r.offering_id, { optionId });
}

/** Checks the picked options of an item and returns their total delta and their text («رنگ: سفید · ابعاد: ۶۰×۶۰»). */
export async function pickOptions(deps: Deps, offeringId: number, ids: number[]): Promise<{ deltaBp: number; text: string | null; ids: string | null }> {
  if (!ids.length) return { deltaBp: 0, text: null, ids: null };
  const all = (await optionsOf(deps, [offeringId])).get(offeringId) ?? [];
  const picked = [...new Set(ids)].map((id) => all.find((o) => o.id === id));
  ensure(picked.every(Boolean), 'این گزینه برای این قلم نیست.', 'optionIds');
  const groups = new Set<string>();
  for (const o of picked) { ensure(!groups.has(o!.groupName), `از «${o!.groupName}» فقط یکی را انتخاب کنید.`, 'optionIds'); groups.add(o!.groupName); }
  const deltaBp = picked.reduce((s, o) => s + o!.deltaBp, 0);
  ensure(deltaBp > -10000, 'گزینه‌ها قیمت را صفر می‌کنند.', 'optionIds');
  const text = picked.sort((a, b) => a!.groupName.localeCompare(b!.groupName, 'fa')).map((o) => `${o!.groupName}: ${o!.label}`).join(' · ');
  ensure(text.length <= 500, 'گزینه‌ها بیش از حد بلند است.', 'optionIds');
  return { deltaBp, text, ids: picked.map((o) => o!.id).sort((a, b) => a - b).join(',') };
}
