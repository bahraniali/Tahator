/**
 * Reviewing what parties add themselves (owner 2026-12-15, decision 0048): a builder's project, unit or asset and a supplier's catalog item
 * start «منتظر بررسی»; a staff member checks the deed, the place and the category, then approves («تأیید») or turns it back with a reason.
 *
 * Rules: projects and assets need projects.write, catalog items catalog.write; the reviewer is never the person who made the row (four eyes);
 *        approving a project approves its waiting units too; the party is told either way; only approved rows go into a deal, matching or
 *        the price list (deals.ts, matching.ts, prices.ts check review_status).
 * Never: lets a party approve its own row; deletes a turned-back row (the party can fix and add it again, the old one stays as history).
 */
import type { Actor, Deps } from '../context.ts';
import { audit, can, nowIso, requirePerm } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { alert } from '../alerts.ts';

export type ReviewKind = 'project' | 'asset' | 'offering';
const TABLE = { project: 'projects', asset: 'assets', offering: 'offerings' } as const;
const PERM = { project: 'projects.write', asset: 'projects.write', offering: 'catalog.write' } as const;

/** What waits for review, oldest first. */
export async function reviewQueue(deps: Deps, actor: Actor) {
  const q = deps.db.q;
  const canProjects = actor.kind === 'staff' && can(actor, 'projects.write');
  const canCatalog = actor.kind === 'staff' && can(actor, 'catalog.write');
  ensure(canProjects || canCatalog, 'بررسی برای کارشناس پروژه یا کاتالوگ است.', 'form');
  const projects = canProjects ? await q.selectFrom('projects as p').innerJoin('parties as b', 'b.id', 'p.builder_party_id')
    .select(['p.id', 'p.name as title', 'b.name as partyName', 'p.city', 'p.province', 'p.created_at as createdAt', 'p.lat_e6 as latE6', 'p.lng_e6 as lngE6'])
    .where('p.review_status', '=', 'pending').orderBy('p.id').execute() : [];
  const assets = canProjects ? await q.selectFrom('assets as a').innerJoin('parties as o', 'o.id', 'a.owner_party_id').leftJoin('projects as p', 'p.id', 'a.project_id')
    .select(['a.id', 'a.title', 'o.name as partyName', 'p.name as projectName', 'a.base_value_rials as baseValueRials', 'a.created_at as createdAt'])
    .where('a.review_status', '=', 'pending').where((e) => e.or([e('p.id', 'is', null), e('p.review_status', '<>', 'pending')])).orderBy('a.id').execute() : [];
  const offerings = canCatalog ? await q.selectFrom('offerings as o').innerJoin('parties as s', 's.id', 'o.supplier_party_id')
    .select(['o.id', 'o.title', 's.name as partyName', 'o.category', 'o.cash_price_rials as cashPriceRials', 'o.barter_price_rials as barterPriceRials', 'o.created_at as createdAt'])
    .where('o.review_status', '=', 'pending').orderBy('o.id').execute() : [];
  return { projects, assets, offerings };
}

/** Approves a waiting row or turns it back with a reason; the party hears about it. */
export async function reviewRow(deps: Deps, actor: Actor, kind: ReviewKind, id: number, ok: boolean, note?: string | null): Promise<void> {
  ensure(kind in TABLE, 'نوع مورد درست نیست.', 'kind');
  requirePerm(actor, PERM[kind]);
  if (!ok) ensure(note?.trim(), 'بنویسید چرا تأیید نشد تا طرف درستش کند.', 'note');
  const q = deps.db.q;
  const table = TABLE[kind];
  await deps.db.tx(async () => {
    const r = await q.selectFrom(table).select(['id', 'review_status', 'created_by']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!r) throw new NotFound();
    ensure(r.review_status === 'pending', 'این مورد قبلاً بررسی شده است.', 'form');
    ensure(r.created_by !== actor.userId, 'کسی که ثبت کرده نمی‌تواند خودش تأیید کند.', 'form');
    const set = { review_status: ok ? 'ok' : 'rejected', reviewed_by: actor.userId, review_note: note?.trim().slice(0, 300) || null };
    await q.updateTable(table).set(set).where('id', '=', id).execute();
    if (kind === 'project' && ok) await q.updateTable('assets').set(set).where('project_id', '=', id).where('review_status', '=', 'pending').execute();
  });
  const who = kind === 'project'
    ? await q.selectFrom('projects').select(['builder_party_id as partyId', 'name as title']).where('id', '=', id).executeTakeFirstOrThrow()
    : kind === 'asset'
      ? await q.selectFrom('assets').select(['owner_party_id as partyId', 'title']).where('id', '=', id).executeTakeFirstOrThrow()
      : await q.selectFrom('offerings').select(['supplier_party_id as partyId', 'title']).where('id', '=', id).executeTakeFirstOrThrow();
  await alert(deps, { partyId: who.partyId }, ok ? 'تأیید شد' : 'نیاز به اصلاح دارد', ok ? `«${who.title}» تأیید شد.` : `«${who.title}»: ${note!.trim()}`, '/portal/own', `review:${kind}:${id}:${nowIso(deps)}`);
  await audit(deps, actor, ok ? `${kind}.approve` : `${kind}.reject`, kind, id);
}
