/**
 * Stores uploaded files encrypted on disk and serves them only through an audited read.
 *
 * Rules: files are sealed with the file key and named by random key, never by user input; size is capped at 15 MB;
 * reading a file checks that the actor may see its owner and writes an audit row.
 * Never: serves a document as a static file; trusts the client's file name for a path.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso } from '../context.ts';
import { sealBytes, sha256, token, unsealBytes } from '../../lib/crypto.ts';
import { ensure, NotFound } from '../../lib/errors.ts';

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain'];

export type OwnerType = 'party' | 'project' | 'asset' | 'case' | 'obligation' | 'dispute' | 'contract';

/** Saves an encrypted file and returns its document id. The caller has already checked access to the owner. */
export async function storeDocument(deps: Deps, actor: Actor, owner: { type: OwnerType; id: number }, file: { name: string; mime: string; data: Buffer }): Promise<number> {
  ensure(file.data.length > 0, 'فایل خالی است.', 'file');
  ensure(file.data.length <= MAX_FILE_BYTES, 'حجم فایل بیشتر از ۱۵ مگابایت است.', 'file');
  ensure(ALLOWED_MIME.includes(file.mime), 'فقط عکس، PDF یا متن ساده پذیرفته می‌شود.', 'file');
  const key = token(18);
  const dir = join(deps.dataDir, 'files', String(actor.orgId));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${key}.bin`), sealBytes(deps.keys, file.data), { mode: 0o600 });
  const name = file.name.replace(/[\\/\0]/g, '_').slice(0, 120) || 'file';
  const id = (await deps.db.run(
      'INSERT INTO documents (org_id, owner_type, owner_id, name, mime, size, sha256, storage_key, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      actor.orgId, owner.type, owner.id, name, file.mime, file.data.length, sha256(file.data), key, actor.userId, nowIso(deps),
    )).id;
  await audit(deps, actor, 'document.store', 'document', id, { owner: owner.type });
  return id;
}

export interface DocumentRow { id: number; org_id: number; owner_type: OwnerType; owner_id: number; name: string; mime: string; size: number; sha256: string; storage_key: string; created_at: string }

/** Metadata of one document in the actor's organisation. */
export async function documentMeta(deps: Deps, orgId: number, id: number): Promise<DocumentRow> {
  const d = await deps.db.get<DocumentRow>('SELECT * FROM documents WHERE id = ? AND org_id = ?', id, orgId);
  if (!d) throw new NotFound();
  return d;
}

/** Decrypts a document for a caller that has already checked access, and audits the read. */
export async function readDocument(deps: Deps, actor: Actor, d: DocumentRow): Promise<Buffer> {
  const data = unsealBytes(deps.keys, readFileSync(join(deps.dataDir, 'files', String(d.org_id), `${d.storage_key}.bin`)));
  await audit(deps, actor, 'document.read', 'document', d.id);
  return data;
}

/** Lists documents of one owner. */
export async function listDocuments(deps: Deps, orgId: number, owner: { type: OwnerType; id: number }) {
  return await deps.db.all<{ id: number; name: string; mime: string; size: number; sha256: string; createdAt: string }>(
      'SELECT id, name, mime, size, sha256, created_at createdAt FROM documents WHERE org_id = ? AND owner_type = ? AND owner_id = ? ORDER BY id', orgId, owner.type, owner.id,
    );
}
