/**
 * Projects (buildings) and assets (units, ready properties, land, participation shares) that builders offer in deals.
 *
 * Rules: an asset's unique id (شناسه یکتا) is unique in the organisation; shares of one asset never exceed 100 %;
 * locking a share runs under the database write lock with an idempotency key, so one asset is never given twice.
 * Never: changes the share of a transferred asset; lets a party actor see assets of others.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { assertParty, assertRole } from '../parties/parties.ts';
import { FULL_SHARE_BP, isValidRials } from '../../../../shared/money.ts';

export type AssetKind = 'unit_under_construction' | 'ready_property' | 'land' | 'participation_share' | 'other';
export const ASSET_KINDS: AssetKind[] = ['unit_under_construction', 'ready_property', 'land', 'participation_share', 'other'];

/** Registers a building project of a builder. */
export async function createProject(deps: Deps, actor: Actor, input: { name: string; city?: string; address?: string; permitNo?: string; builderPartyId: number; landownerPartyId?: number; progressPct?: number; supervisor?: string; plannedDeliveryDay?: string }): Promise<number> {
  requirePerm(actor, 'projects.write');
  ensure(input.name.trim().length >= 2, 'نام پروژه را بنویسید.', 'name');
  await assertParty(deps, actor.orgId, input.builderPartyId, 'builderPartyId');
  await assertRole(deps, input.builderPartyId, 'builder');
  if (input.landownerPartyId) await assertParty(deps, actor.orgId, input.landownerPartyId, 'landownerPartyId');
  const pct = input.progressPct ?? 0;
  ensure(Number.isInteger(pct) && pct >= 0 && pct <= 100, 'درصد پیشرفت بین ۰ تا ۱۰۰ باشد.', 'progressPct');
  const id = (await deps.db.run(
      'INSERT INTO projects (org_id, name, city, address, permit_no, builder_party_id, landowner_party_id, progress_pct, supervisor, planned_delivery_day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      actor.orgId, input.name.trim(), input.city ?? null, input.address ?? null, input.permitNo ?? null, input.builderPartyId, input.landownerPartyId ?? null, pct, input.supervisor ?? null, input.plannedDeliveryDay ?? null, nowIso(deps),
    )).id;
  await audit(deps, actor, 'project.create', 'project', id);
  return id;
}

/** Updates the physical progress reported by the supervisor. */
export async function setProgress(deps: Deps, actor: Actor, projectId: number, pct: number): Promise<void> {
  requirePerm(actor, 'projects.write');
  ensure(Number.isInteger(pct) && pct >= 0 && pct <= 100, 'درصد پیشرفت بین ۰ تا ۱۰۰ باشد.', 'progressPct');
  const r = await deps.db.run('UPDATE projects SET progress_pct = ? WHERE id = ? AND org_id = ?', pct, projectId, actor.orgId);
  if (!r.changes) throw new NotFound();
  await audit(deps, actor, 'project.progress', 'project', projectId, { pct });
}

/** Lists projects with their builder name and asset counts. */
export async function listProjects(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  return await deps.db.all(
      `SELECT p.id, p.name, p.city, p.permit_no permitNo, p.progress_pct progressPct, p.planned_delivery_day plannedDeliveryDay, b.name builderName, p.builder_party_id builderPartyId,
      (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) assetCount,
      (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id AND a.status <> 'free') committedCount
     FROM projects p JOIN parties b ON b.id = p.builder_party_id WHERE p.org_id = ? ORDER BY p.id DESC`, actor.orgId,
    );
}

/** Registers an asset owned by a party (a unit in a project, or another property). */
export async function createAsset(deps: Deps, actor: Actor, input: { projectId?: number; ownerPartyId: number; kind: AssetKind; title: string; uniqueId?: string; areaM2?: number; floor?: number; baseValueRials: number }): Promise<number> {
  requirePerm(actor, 'projects.write');
  ensure(ASSET_KINDS.includes(input.kind), 'نوع دارایی را انتخاب کنید.', 'kind');
  ensure(input.title.trim().length >= 2, 'عنوان دارایی را بنویسید.', 'title');
  ensure(isValidRials(input.baseValueRials) && input.baseValueRials >= 0, 'ارزش پایه را درست وارد کنید.', 'baseValueRials');
  await assertParty(deps, actor.orgId, input.ownerPartyId, 'ownerPartyId');
  if (input.projectId) {
    const p = await deps.db.get<{ builder_party_id: number }>('SELECT builder_party_id FROM projects WHERE id = ? AND org_id = ?', input.projectId, actor.orgId);
    ensure(p, 'پروژه پیدا نشد.', 'projectId');
  }
  if (input.kind === 'unit_under_construction') ensure(input.projectId, 'واحد در حال ساخت باید به یک پروژه وصل باشد.', 'projectId');
  if (input.uniqueId) {
    ensure(!(await deps.db.get('SELECT 1 FROM assets WHERE org_id = ? AND unique_id = ?', actor.orgId, input.uniqueId.trim())), 'این شناسه یکتا قبلاً برای دارایی دیگری ثبت شده است.', 'uniqueId');
  }
  const area = input.areaM2 != null ? Math.round(input.areaM2 * 100) : null;
  const id = (await deps.db.run(
      'INSERT INTO assets (org_id, project_id, owner_party_id, kind, title, unique_id, area_m2_x100, floor, base_value_rials, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      actor.orgId, input.projectId ?? null, input.ownerPartyId, input.kind, input.title.trim(), input.uniqueId?.trim() || null, area, input.floor ?? null, input.baseValueRials, nowIso(deps),
    )).id;
  await audit(deps, actor, 'asset.create', 'asset', id);
  return id;
}

/** Lists assets, optionally of one project or owner, with the share already committed. */
export async function listAssets(deps: Deps, actor: Actor, filter: { projectId?: number; ownerPartyId?: number } = {}) {
  requirePerm(actor, 'cases.read');
  return await deps.db.all(
      `SELECT a.id, a.project_id projectId, a.owner_party_id ownerPartyId, o.name ownerName, a.kind, a.title, a.unique_id uniqueId, a.area_m2_x100 areaM2x100, a.floor, a.base_value_rials baseValueRials, a.status,
      COALESCE((SELECT SUM(share_bp) FROM asset_shares s WHERE s.asset_id = a.id AND s.status IN ('provisional','final','blocked')), 0) committedBp
     FROM assets a JOIN parties o ON o.id = a.owner_party_id WHERE a.org_id = ? AND (? IS NULL OR a.project_id = ?) AND (? IS NULL OR a.owner_party_id = ?) ORDER BY a.id`,
      actor.orgId, filter.projectId ?? null, filter.projectId ?? null, filter.ownerPartyId ?? null, filter.ownerPartyId ?? null,
    );
}

/** Share of an asset still free, in basis points. */
export async function freeShareBp(deps: Deps, assetId: number): Promise<number> {
  const used = (await deps.db.get<{ s: number }>("SELECT COALESCE(SUM(share_bp), 0) s FROM asset_shares WHERE asset_id = ? AND status IN ('provisional','final','blocked','transferred')", assetId))!.s;
  return FULL_SHARE_BP - used;
}

/**
 * Commits a share of an asset to a party for a deal. Runs inside the caller's transaction (BEGIN IMMEDIATE),
 * so two concurrent attempts on the same asset are serialised and the second sees the first one's share.
 */
export async function commitShare(deps: Deps, orgId: number, input: { assetId: number; partyId: number; shareBp: number; dealId: number }): Promise<number> {
  const a = await deps.db.get<{ status: string; owner_party_id: number }>('SELECT status, owner_party_id FROM assets WHERE id = ? AND org_id = ?', input.assetId, orgId);
  if (!a) throw new NotFound('دارایی پیدا نشد.');
  if (a.status === 'transferred') throw new DomainError('این دارایی قبلاً منتقل شده است.', 'assetId');
  ensure(Number.isInteger(input.shareBp) && input.shareBp > 0 && input.shareBp <= FULL_SHARE_BP, 'سهم باید بین ۰ و ۱۰۰ درصد باشد.', 'shareBp');
  const free = await freeShareBp(deps, input.assetId);
  if (input.shareBp > free) {
    throw new DomainError(free === 0 ? 'این دارایی قبلاً کامل واگذار شده است و دوباره واگذار نمی‌شود.' : `فقط ${(free / 100).toLocaleString('fa-IR')} درصد از این دارایی آزاد است.`, 'assetId');
  }
  const id = (await deps.db.run(
      "INSERT INTO asset_shares (org_id, asset_id, party_id, share_bp, deal_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'provisional', ?)",
      orgId, input.assetId, input.partyId, input.shareBp, input.dealId, nowIso(deps),
    )).id;
  await deps.db.run("UPDATE assets SET status = 'locked' WHERE id = ?", input.assetId);
  return id;
}
