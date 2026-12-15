/**
 * Taking a file off a record, putting it back (undo) and replacing it with a newer one (owner 2026-12-15, decision 0048): a builder who
 * uploaded the wrong photo of an item, a supplier who sent the wrong proforma.
 *
 * Rules: taking off only hides the file (removed_at); the encrypted file and its row stay as history and a replaced file points to the
 *        new one; a party may take off only a file it uploaded itself, and a need's file only while the need is not yet in an agreement,
 *        an offer's file only before the builder answered it; staff may take off a file they uploaded, a system manager any file;
 *        files of an obligation (evidence), a contract, a dispute or a valuation are never taken off (a newer one is added instead).
 * Never: erases a file from disk; lets one party touch another party's file (404).
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { assertOwnerAccess } from './access.ts';
import type { OwnerType } from './documents.ts';

const KEPT: OwnerType[] = ['obligation', 'contract', 'dispute', 'valuation'];

interface DocRef { id: number; owner_type: string; owner_id: number; uploaded_by: number | null; removed_at: string | null }

/** Why this actor may not take this file off, or null when they may. */
export async function removeRefusal(deps: Deps, actor: Actor, d: DocRef): Promise<string | null> {
  if (KEPT.includes(d.owner_type as OwnerType)) return 'مدرک و قرارداد پاک نمی‌شود؛ نسخهٔ تازه بفرستید.';
  if (actor.kind === 'staff') return actor.roles.includes('admin') || d.uploaded_by === actor.userId ? null : 'فقط کسی که فایل را گذاشته یا مدیر سامانه می‌تواند آن را بردارد.';
  if (d.uploaded_by !== actor.userId) return 'فقط فایلی را که خودتان گذاشته‌اید می‌توانید بردارید.';
  const q = deps.db.q;
  if (d.owner_type === 'need') {
    const n = await q.selectFrom('needs').select(['agreement_id', 'status']).where('id', '=', d.owner_id).executeTakeFirst();
    if (!n || n.agreement_id || n.status === 'done' || n.status === 'dropped') return 'این قلم به توافق رسیده؛ برای تغییر با کارشناس‌تان صحبت کنید.';
  }
  if (d.owner_type === 'offer') {
    const o = await q.selectFrom('offers').select('builder_response').where('id', '=', d.owner_id).executeTakeFirst();
    if (!o || o.builder_response) return 'سازنده به این پیشنهاد پاسخ داده؛ فایل تازه را با قیمت تازه بفرستید.';
  }
  return null;
}

async function load(deps: Deps, actor: Actor, id: number): Promise<DocRef> {
  const d = await deps.db.q.selectFrom('documents').select(['id', 'owner_type', 'owner_id', 'uploaded_by', 'removed_at']).where('id', '=', id).executeTakeFirst();
  if (!d) throw new NotFound('فایل پیدا نشد.');
  await assertOwnerAccess(deps, actor, d.owner_type as OwnerType, d.owner_id, actor.kind === 'party');
  return d;
}

/** Takes a file off its record (hidden, kept); `replacedBy` names the newer file of the same record that takes its place. */
export async function removeDocument(deps: Deps, actor: Actor, id: number, replacedBy?: number | null): Promise<void> {
  const d = await load(deps, actor, id);
  const why = await removeRefusal(deps, actor, d);
  ensure(!why, why ?? '', 'form');
  if (replacedBy) {
    const n = await deps.db.q.selectFrom('documents').select(['owner_type', 'owner_id', 'uploaded_by']).where('id', '=', replacedBy).executeTakeFirst();
    ensure(n && n.owner_type === d.owner_type && n.owner_id === d.owner_id && n.uploaded_by === actor.userId, 'فایل تازه پیدا نشد.', 'form');
  }
  if (d.removed_at) return;
  await deps.db.q.updateTable('documents').set({ removed_at: nowIso(deps), removed_by: actor.userId, replaced_by: replacedBy ?? null }).where('id', '=', id).execute();
  await audit(deps, actor, replacedBy ? 'document.replace' : 'document.remove', 'document', id, replacedBy ? { by: replacedBy } : undefined);
}

/** Puts a file that was taken off back (the undo of «برداشتن»). */
export async function restoreDocument(deps: Deps, actor: Actor, id: number): Promise<void> {
  const d = await load(deps, actor, id);
  const why = await removeRefusal(deps, actor, d);
  ensure(!why, why ?? '', 'form');
  if (!d.removed_at) return;
  await deps.db.q.updateTable('documents').set({ removed_at: null, removed_by: null, replaced_by: null }).where('id', '=', id).execute();
  await audit(deps, actor, 'document.restore', 'document', id);
}
