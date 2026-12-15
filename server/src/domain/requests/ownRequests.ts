/**
 * A party's own requests on the portal (owner 2026-12-15, decision 0048): read one back to edit it, change it while it is still «تازه»
 * (fix a typo, a quantity, add or take off an item), and once an expert has started on it, send «درخواست تغییر» as a note instead.
 *
 * Rules: only the requesting party reaches its request (another party's is 404, filtered in SQL); editing runs in db.tx with the request
 *        row locked, so an expert accepting it at the same moment wins and the party sees «بررسی شده»; an item taken off is marked dropped
 *        (never deleted) and an item kept by its id keeps its photos; items are checked like any new need.
 * Never: changes a request that is past «تازه» or an item that is already in an agreement; lets a party move a request to another party.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso } from '../context.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { alert } from '../alerts.ts';
import { checkNeedInput, modeOf, type NeedInput, type NeedMode } from '../work/needs.ts';
import { resolveCategory } from '../catalog/categories.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { MAX_ITEMS, type RequestInput } from './requests.ts';

function partyOf(actor: Actor): number {
  if (actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  return actor.partyId;
}

export type OwnItemInput = NeedInput & { needId?: number | null };

/** One of my requests with its items as the wizard needs them (the item's detail split back from its name). */
export async function ownRequest(deps: Deps, actor: Actor, id: number) {
  const pid = partyOf(actor);
  const q = deps.db.q;
  const r = await q.selectFrom('requests').select(['id', 'direction', 'project_id as projectId', 'mode', 'title', 'description', 'category_id as categoryId', 'est_value_rials as estValueRials', 'region', 'urgency', 'status'])
    .where('id', '=', id).where('party_id', '=', pid).executeTakeFirst();
  if (!r) throw new NotFound('درخواست پیدا نشد.');
  const needs = await q.selectFrom('needs as n').leftJoin('categories as c', 'c.id', 'n.category_id')
    .select(['n.id', 'n.title', 'n.category_id as categoryId', 'n.qty', 'n.unit', 'n.status', 'n.agreement_id as agreementId', 'c.name as categoryName', 'c.parent_id as parentId', 'c.units'])
    .where('n.request_id', '=', id).where('n.status', '<>', 'dropped').orderBy('n.id').execute();
  return {
    ...r, editable: r.status === 'new',
    items: needs.map((n) => {
      const leaf = n.categoryId != null && n.parentId != null;
      const spec = leaf && n.categoryName && n.title.startsWith(`${n.categoryName} `) ? n.title.slice(n.categoryName.length + 1) : '';
      return { needId: n.id, categoryId: leaf ? n.categoryId : null, name: leaf ? n.categoryName! : n.title, spec, qty: n.qty == null ? '' : String(Number(n.qty)), unit: n.unit ?? '',
        units: n.units ? n.units.split('، ').filter(Boolean) : [], status: n.status, inAgreement: !!n.agreementId };
    }),
  };
}

/** Changes my request while it waits as «تازه»: the envelope and the full list of items (an item with needId is kept, others are new). */
export async function updateOwnRequest(deps: Deps, actor: Actor, id: number, input: Omit<RequestInput, 'items'> & { items?: OwnItemInput[] }): Promise<{ itemIds: number[] }> {
  const pid = partyOf(actor);
  const q = deps.db.q;
  ensure(['normal', 'soon', 'urgent'].includes(input.urgency ?? 'normal'), 'فوریت را انتخاب کنید.', 'urgency');
  if (input.estValueRials != null) ensure(isValidRials(input.estValueRials) && input.estValueRials >= 0, 'ارزش تقریبی را درست وارد کنید.', 'estValueRials');
  return deps.db.tx(async () => {
    const r = await q.selectFrom('requests').select(['id', 'direction', 'status', 'mode', 'project_id']).where('id', '=', id).where('party_id', '=', pid).forUpdate().executeTakeFirst();
    if (!r) throw new NotFound('درخواست پیدا نشد.');
    ensure(r.status === 'new', 'کارشناس این درخواست را بررسی کرده؛ برای تغییر «درخواست تغییر» بفرستید.', 'form');
    const now = nowIso(deps);
    const projectId = input.projectId === undefined ? r.project_id : input.projectId;
    if (r.direction !== 'need') {
      ensure((input.title?.trim().length ?? 0) >= 3, 'عنوان درخواست را بنویسید.', 'title');
      const cat = input.categoryId || input.category ? await resolveCategory(deps, input) : null;
      await q.updateTable('requests').set({
        title: input.title!.trim().slice(0, 200), category: cat?.name ?? null, category_id: cat?.id ?? null, description: input.description?.trim() || null,
        est_value_rials: input.estValueRials ?? null, region: input.region?.trim() || null, urgency: input.urgency ?? 'normal',
      }).where('id', '=', id).execute();
      await audit(deps, actor, 'request.update', 'request', id);
      return { itemIds: [] };
    }
    const mode: NeedMode | null = input.modes?.length ? modeOf(input.modes) : (r.mode as NeedMode | null);
    const raw = (input.items ?? []) as OwnItemInput[];
    ensure(raw.length > 0, 'دست‌کم یک قلم بنویسید.', 'items');
    ensure(raw.length <= MAX_ITEMS, `هر درخواست حداکثر ${MAX_ITEMS.toLocaleString('fa-IR')} قلم دارد.`, 'items');
    const existing = await q.selectFrom('needs').select(['id', 'status', 'agreement_id']).where('request_id', '=', id).where('status', '<>', 'dropped').execute();
    const checked = [];
    for (const [i, it] of raw.entries()) {
      try { checked.push({ needId: it.needId ?? null, v: await checkNeedInput(deps, pid, { ...it, projectId, mode, modes: null }) }); }
      catch (e) { const m = (e as Error).message; ensure(false, raw.length > 1 ? `قلم ${(i + 1).toLocaleString('fa-IR')}: ${m}` : m, 'items'); }
    }
    const owner = (await q.selectFrom('parties').select('account_owner_user_id').where('id', '=', pid).executeTakeFirstOrThrow()).account_owner_user_id;
    const itemIds: number[] = [];
    for (const { needId, v } of checked) {
      const old = needId ? existing.find((n) => n.id === needId) : undefined;
      if (needId) ensure(old && !old.agreement_id, 'یکی از قلم‌ها دیگر قابل تغییر نیست.', 'items');
      if (old) {
        await q.updateTable('needs').set({ ...v, updated_at: now }).where('id', '=', old.id).execute();
        itemIds.push(old.id);
      } else {
        const ins = await q.insertInto('needs').values({ ...v, builder_party_id: pid, owner_user_id: owner ?? null, request_id: id, status: 'new', created_by: actor.userId, created_at: now, updated_at: now }).executeTakeFirstOrThrow();
        itemIds.push(Number(ins.insertId));
      }
    }
    const kept = new Set(itemIds);
    for (const n of existing) {
      if (kept.has(n.id)) continue;
      ensure(!n.agreement_id, 'قلمی که به توافق رسیده برداشته نمی‌شود.', 'items');
      await q.updateTable('needs').set({ status: 'dropped', status_reason: 'سازنده از درخواست برداشت', updated_at: now }).where('id', '=', n.id).execute();
    }
    const first = checked[0]!.v;
    const cat = first.category_id ? await resolveCategory(deps, { categoryId: first.category_id }) : null;
    await q.updateTable('requests').set({
      project_id: projectId ?? null, mode, urgency: input.urgency ?? 'normal', description: input.description?.trim() || null, category: cat?.name ?? null, category_id: cat?.id ?? null,
      title: (checked.length > 1 ? `${first.title} و ${(checked.length - 1).toLocaleString('fa-IR')} قلم دیگر` : first.title).slice(0, 200),
      est_value_rials: checked.reduce((s, x) => s + (x.v.est_value_rials ?? 0), 0) || null,
    }).where('id', '=', id).execute();
    await audit(deps, actor, 'request.update', 'request', id, { items: checked.length });
    return { itemIds };
  });
}

/** After an expert started on my request: a short note of what should change goes to the expert (the request itself does not change). */
export async function askRequestChange(deps: Deps, actor: Actor, id: number, note: string): Promise<void> {
  const pid = partyOf(actor);
  ensure(note?.trim().length >= 3, 'بنویسید چه چیزی باید عوض شود.', 'note');
  const r = await deps.db.q.selectFrom('requests as r').innerJoin('parties as p', 'p.id', 'r.party_id')
    .select(['r.id', 'r.title', 'p.name', 'p.account_owner_user_id as ownerId']).where('r.id', '=', id).where('r.party_id', '=', pid).executeTakeFirst();
  if (!r) throw new NotFound('درخواست پیدا نشد.');
  const text = note.trim().slice(0, 500);
  await alert(deps, r.ownerId ? { userId: r.ownerId } : { role: 'broker' }, `«${r.name}» تغییر درخواست می‌خواهد`, `${r.title}: ${text}`, '/requests', `reqchange:${id}:${nowIso(deps)}`);
  await audit(deps, actor, 'request.changeAsked', 'request', id);
}
