/**
 * Stores uploaded files encrypted on disk and serves them only through an audited read: photos, renders, plans (PDF and CAD),
 * receipts, permits, deeds and ZIP bundles, each with a kind label.
 *
 * Rules: files are sealed with the file key and named by random key, never by user input; size is capped at 85 MB (under the
 * proxy's 90 MB); the type is read from the first bytes and must be on the list, whatever the name or the browser says;
 * reading a file checks that the actor may see its owner and writes an audit row; a project plan may name a floor, and a unit
 * on that floor lists it as inherited.
 * Never: serves a document as a static file; trusts the client's file name for a path; opens, converts or runs an uploaded file.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso } from '../context.ts';
import { sealBytes, sha256, token, unsealBytes } from '../../lib/crypto.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';
import { removeRefusal } from './removal.ts';

export const MAX_FILE_BYTES = 85 * 1024 * 1024;

export type OwnerType = 'party' | 'project' | 'asset' | 'case' | 'obligation' | 'dispute' | 'contract' | 'offering' | 'offer' | 'offer_reply' | 'need' | 'valuation' | 'price' | 'rate' | 'asset_price';
export const OWNER_TYPES: OwnerType[] = ['party', 'project', 'asset', 'case', 'obligation', 'dispute', 'contract', 'offering', 'offer', 'offer_reply', 'need', 'valuation', 'price', 'rate', 'asset_price'];
export const DOC_KINDS = ['photo', 'render', 'plan_arch', 'plan_struct', 'plan_mep', 'proforma', 'appraisal', 'price_sheet', 'rate_source', 'receipt', 'permit', 'deed', 'id_card', 'contract', 'other'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

const ascii = (b: Buffer, from: number, len: number) => b.subarray(from, from + len).toString('latin1');

/**
 * The file's real type from its first bytes (decision 0025), or null when it is not one we keep.
 * Images, PDF, ZIP, CAD (DWG, DXF, DWF, IFC, SKP, RVT) and plain text.
 */
export function sniffType(b: Buffer, name: string): { mime: string; ext: string } | null {
  if (b.length < 4) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (ascii(b, 0, 8) === '\x89PNG\r\n\x1a\n') return { mime: 'image/png', ext: 'png' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (ascii(b, 4, 4) === 'ftyp' && ['heic', 'heix', 'mif1', 'msf1', 'hevc'].includes(ascii(b, 8, 4))) return { mime: 'image/heic', ext: 'heic' };
  if (ascii(b, 0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (ascii(b, 0, 4) === 'PK\x03\x04') return { mime: 'application/zip', ext: 'zip' };
  if (/^AC10\d\d/.test(ascii(b, 0, 6))) return { mime: 'image/vnd.dwg', ext: 'dwg' };
  if (ascii(b, 0, 6) === '(DWF V') return { mime: 'model/vnd.dwf', ext: 'dwf' };
  if (ascii(b, 0, 12) === 'ISO-10303-21') return { mime: 'application/x-step', ext: 'ifc' };
  if (b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) && /\.rvt$/i.test(name)) return { mime: 'application/vnd.autodesk.revit', ext: 'rvt' };
  if (b[0] === 0xff && b[1] === 0xfe && b.subarray(2, 40).toString('utf16le').includes('SketchUp')) return { mime: 'application/vnd.sketchup.skp', ext: 'skp' };
  const head = b.subarray(0, Math.min(b.length, 4096));
  if (head.includes(0)) return null;
  if (/^\s*0\s*\r?\n\s*SECTION/.test(head.toString('latin1'))) return { mime: 'image/vnd.dxf', ext: 'dxf' };
  if (/\.txt$/i.test(name)) return { mime: 'text/plain', ext: 'txt' };
  return null;
}

/** Saves an encrypted file and returns its document id. The caller has already checked access to the owner. */
export async function storeDocument(deps: Deps, actor: Actor, owner: { type: OwnerType; id: number }, file: { name: string; mime?: string; data: Buffer; kind?: string; floor?: number | null }): Promise<number> {
  ensure(file.data.length > 0, 'فایل خالی است.', 'file');
  ensure(file.data.length <= MAX_FILE_BYTES, 'حجم فایل بیشتر از ۸۵ مگابایت است.', 'file');
  const type = sniffType(file.data, file.name);
  ensure(type, 'این نوع فایل پذیرفته نمی‌شود: عکس، PDF، نقشه (DWG، DXF، DWF، IFC، SKP، RVT)، ZIP یا متن.', 'file');
  const kind = (DOC_KINDS as readonly string[]).includes(file.kind ?? '') ? file.kind! : type.mime.startsWith('image/jp') || type.mime === 'image/png' || type.mime === 'image/webp' || type.mime === 'image/heic' ? 'photo' : 'other';
  ensure(file.floor == null || (Number.isInteger(file.floor) && file.floor >= -10 && file.floor <= 200), 'طبقه درست نیست.', 'floor');
  const key = token(18);
  const dir = join(deps.dataDir, 'files');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${key}.bin`), sealBytes(deps.keys, file.data), { mode: 0o600 });
  const name = file.name.replace(/[\\/\0]/g, '_').slice(0, 120) || 'file';
  const id = idOf(await deps.db.q.insertInto('documents').values({
    owner_type: owner.type, owner_id: owner.id, name, mime: type.mime, kind, floor: file.floor ?? null, size: file.data.length, sha256: sha256(file.data), storage_key: key, uploaded_by: actor.userId, created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'document.store', 'document', id, { owner: owner.type });
  return id;
}

export interface DocumentRow { id: number; owner_type: OwnerType; owner_id: number; name: string; mime: string; size: number; sha256: string; storage_key: string; created_at: string }

/** Metadata of one document in the actor's organisation. */
export async function documentMeta(deps: Deps, id: number): Promise<DocumentRow> {
  const d = (await deps.db.q.selectFrom('documents').select(['id', 'owner_type', 'owner_id', 'name', 'mime', 'size', 'sha256', 'storage_key', 'created_at'])
    .where('id', '=', id).executeTakeFirst()) as DocumentRow | undefined;
  if (!d) throw new NotFound();
  return d;
}

/** Decrypts a document for a caller that has already checked access, and audits the read. */
export async function readDocument(deps: Deps, actor: Actor, d: DocumentRow): Promise<Buffer> {
  const data = unsealBytes(deps.keys, readFileSync(join(deps.dataDir, 'files', `${d.storage_key}.bin`)));
  await audit(deps, actor, 'document.read', 'document', d.id);
  return data;
}

const DOC_COLUMNS = ['id', 'name', 'mime', 'kind', 'floor', 'size', 'sha256', 'created_at as createdAt'] as const;

/**
 * Lists the files of one owner that were not taken off, each with whether this actor may take it off or replace it (removal.ts);
 * a unit also lists its project's plans for its floor (or for every floor) as inherited.
 */
export async function listDocuments(deps: Deps, owner: { type: OwnerType; id: number }, actor?: Actor) {
  const rows = await deps.db.q.selectFrom('documents').select([...DOC_COLUMNS, 'uploaded_by', 'owner_type', 'owner_id', 'removed_at'])
    .where('owner_type', '=', owner.type).where('owner_id', '=', owner.id).where('removed_at', 'is', null).orderBy('id').execute();
  const own = [];
  for (const { uploaded_by, owner_type, owner_id, removed_at, ...d } of rows) {
    const removable = actor ? !(await removeRefusal(deps, actor, { id: d.id, owner_type, owner_id, uploaded_by, removed_at })) : false;
    own.push({ ...d, inherited: false, removable });
  }
  if (owner.type !== 'asset') return own;
  const a = await deps.db.q.selectFrom('assets').select(['project_id', 'floor']).where('id', '=', owner.id).executeTakeFirst();
  if (!a?.project_id) return own;
  const plans = await deps.db.q.selectFrom('documents').select([...DOC_COLUMNS])
    .where('owner_type', '=', 'project').where('owner_id', '=', a.project_id).where('kind', 'like', 'plan_%').where('removed_at', 'is', null)
    .where((eb) => a.floor == null ? eb('floor', 'is', null) : eb.or([eb('floor', 'is', null), eb('floor', '=', a.floor)])).orderBy('id').execute();
  return [...own, ...plans.map((d) => ({ ...d, inherited: true, removable: false }))];
}
