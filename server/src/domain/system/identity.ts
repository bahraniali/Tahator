/**
 * The company's visual identity: its name, its logo and the font everyone sees, all chosen by the system manager in Settings → «ظاهر».
 *
 * Rules: only settings.write changes them, every change is audited; a logo is PNG, JPEG or WebP (checked by its first bytes, not its name)
 * up to 512 KB; a font file is WOFF2, WOFF, TTF or OTF (checked the same way) up to 3 MB per weight; files are sealed on disk under
 * dataDir/brand with a random name and served only through the brand routes; the name is 2 to 40 letters.
 * Never: accepts SVG (it can carry script) or any file by its extension alone; writes a value from the request into CSS other than
 * a preset key and our own content hashes.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit, can, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { sealBytes, sha256, token, unsealBytes } from '../../lib/crypto.ts';
import { CUSTOM_FONT_FAMILY, DEFAULT_FONT, FONT_FALLBACK, FONT_PRESETS, FONT_WEIGHTS, type FontWeight } from '../../../../shared/theme.ts';

export const DEFAULT_COMPANY_NAME = 'تهاتر ساختمانی';
export const MAX_LOGO_BYTES = 512 * 1024;
export const MAX_FONT_BYTES = 3 * 1024 * 1024;

const K = { name: 'company_name', logo: 'logo', font: 'font', fontFile: (w: number) => `font_${w}` } as const;

interface StoredFile { k: string; m: string; h: string }

function sniffImage(b: Buffer): string | null {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function sniffFont(b: Buffer): string | null {
  if (b.length < 12) return null;
  const head = b.toString('latin1', 0, 4);
  if (head === 'wOF2') return 'font/woff2';
  if (head === 'wOFF') return 'font/woff';
  if (head === 'OTTO') return 'font/otf';
  if (head === 'true' || b.readUInt32BE(0) === 0x00010000) return 'font/ttf';
  return null;
}

const FORMAT: Record<string, string> = { 'font/woff2': 'woff2', 'font/woff': 'woff', 'font/otf': 'opentype', 'font/ttf': 'truetype' };

async function settings(deps: Deps): Promise<Map<string, string>> {
  const rows = await deps.db.q.selectFrom('app_settings').select(['k', 'v']).execute();
  return new Map(rows.map((r) => [r.k, r.v]));
}

function parseFile(v: string | undefined): StoredFile | null {
  if (!v) return null;
  try {
    const f = JSON.parse(v) as StoredFile;
    return /^[A-Za-z0-9_-]+$/.test(f.k) && /^[a-f0-9]+$/.test(f.h) ? f : null;
  } catch {
    return null;
  }
}

async function put(deps: Deps, actor: Actor, k: string, v: string | null): Promise<void> {
  if (v === null) {
    await deps.db.q.deleteFrom('app_settings').where('k', '=', k).execute();
    return;
  }
  const row = { v, updated_at: nowIso(deps), updated_by: actor.userId };
  await deps.db.q.insertInto('app_settings').values({ k, ...row }).onDuplicateKeyUpdate(row).execute();
}

function storeFile(deps: Deps, data: Buffer, mime: string): StoredFile {
  const dir = join(deps.dataDir, 'brand');
  mkdirSync(dir, { recursive: true });
  const k = token(18);
  writeFileSync(join(dir, `${k}.bin`), sealBytes(deps.keys, data), { mode: 0o600 });
  return { k, m: mime, h: sha256(data).slice(0, 12) };
}

function readStored(deps: Deps, f: StoredFile): Buffer {
  return unsealBytes(deps.keys, readFileSync(join(deps.dataDir, 'brand', `${f.k}.bin`)));
}

/** What every page shows: the company name and the logo address (with its content hash, so a new logo is fetched at once). */
export async function brandInfo(deps: Deps): Promise<{ name: string; logo: string | null }> {
  const s = await settings(deps);
  const logo = parseFile(s.get(K.logo));
  return { name: s.get(K.name) ?? DEFAULT_COMPANY_NAME, logo: logo ? `/api/brand/logo?v=${logo.h}` : null };
}

/** The identity part of the appearance page. */
export async function identity(deps: Deps, actor: Actor) {
  const s = await settings(deps);
  const custom = FONT_WEIGHTS.map(({ w }) => ({ weight: w, uploaded: !!parseFile(s.get(K.fontFile(w))) }));
  return {
    ...(await brandInfo(deps)),
    font: FONT_PRESETS.some((p) => p.key === s.get(K.font)) || s.get(K.font) === 'custom' ? s.get(K.font)! : DEFAULT_FONT,
    fonts: FONT_PRESETS.map((p) => ({ key: p.key, label: p.label, family: p.family })),
    custom,
    canEdit: actor.kind === 'staff' && can(actor, 'settings.write'),
  };
}

export async function setCompanyName(deps: Deps, actor: Actor, raw: string): Promise<{ name: string }> {
  requirePerm(actor, 'settings.write');
  const name = raw.replace(/\s+/g, ' ').trim();
  ensure([...name].length >= 2 && [...name].length <= 40, 'نام باید بین ۲ تا ۴۰ حرف باشد.', 'name');
  ensure(!/[<>{}\p{Cc}]/u.test(name), 'نام نمی‌تواند این نشانه‌ها را داشته باشد: < > { }', 'name');
  const before = (await brandInfo(deps)).name;
  await deps.db.tx(async () => {
    await put(deps, actor, K.name, name);
    await audit(deps, actor, 'settings.company_name', 'app_settings', null, { from: before, to: name });
  });
  return { name };
}

export async function setLogo(deps: Deps, actor: Actor, data: Buffer | undefined): Promise<{ logo: string }> {
  requirePerm(actor, 'settings.write');
  ensure(data && data.length > 0, 'فایلی نرسید.', 'file');
  ensure(data.length <= MAX_LOGO_BYTES, 'حجم لوگو بیشتر از ۵۱۲ کیلوبایت است.', 'file');
  const mime = sniffImage(data);
  ensure(mime, 'لوگو باید عکس PNG، JPG یا WebP باشد.', 'file');
  const f = storeFile(deps, data, mime);
  await deps.db.tx(async () => {
    await put(deps, actor, K.logo, JSON.stringify(f));
    await audit(deps, actor, 'settings.logo', 'app_settings', null, { mime, size: data.length, hash: f.h });
  });
  return { logo: `/api/brand/logo?v=${f.h}` };
}

export async function removeLogo(deps: Deps, actor: Actor): Promise<{ ok: true }> {
  requirePerm(actor, 'settings.write');
  await deps.db.tx(async () => {
    await put(deps, actor, K.logo, null);
    await audit(deps, actor, 'settings.logo_remove', 'app_settings', null);
  });
  return { ok: true };
}

export async function setFont(deps: Deps, actor: Actor, key: string): Promise<{ font: string }> {
  requirePerm(actor, 'settings.write');
  const s = await settings(deps);
  if (key === 'custom') ensure(parseFile(s.get(K.fontFile(400))), 'اول فایل وزن «معمولی» را بفرستید.', 'font');
  else ensure(FONT_PRESETS.some((p) => p.key === key), 'یکی از فونت‌های فهرست را انتخاب کنید.', 'font');
  await deps.db.tx(async () => {
    await put(deps, actor, K.font, key);
    await audit(deps, actor, 'settings.font', 'app_settings', null, { from: s.get(K.font) ?? DEFAULT_FONT, to: key });
  });
  return { font: key };
}

function weightOf(raw: string): FontWeight {
  const w = Number(raw);
  const hit = FONT_WEIGHTS.find((x) => x.w === w);
  if (!hit) throw new NotFound();
  return hit.w;
}

export async function setFontFile(deps: Deps, actor: Actor, weightRaw: string, data: Buffer | undefined): Promise<{ weight: number }> {
  requirePerm(actor, 'settings.write');
  const w = weightOf(weightRaw);
  ensure(data && data.length > 0, 'فایلی نرسید.', 'file');
  ensure(data.length <= MAX_FONT_BYTES, 'حجم فایل فونت بیشتر از ۳ مگابایت است.', 'file');
  const mime = sniffFont(data);
  ensure(mime, 'فایل فونت باید WOFF2، WOFF، TTF یا OTF باشد.', 'file');
  const f = storeFile(deps, data, mime);
  await deps.db.tx(async () => {
    await put(deps, actor, K.fontFile(w), JSON.stringify(f));
    await audit(deps, actor, 'settings.font_file', 'app_settings', null, { weight: w, mime, size: data.length, hash: f.h });
  });
  return { weight: w };
}

/** Removes the uploaded font; if it was in use, everyone goes back to the default font. */
export async function removeCustomFont(deps: Deps, actor: Actor): Promise<{ font: string }> {
  requirePerm(actor, 'settings.write');
  const s = await settings(deps);
  await deps.db.tx(async () => {
    for (const { w } of FONT_WEIGHTS) await put(deps, actor, K.fontFile(w), null);
    if (s.get(K.font) === 'custom') await put(deps, actor, K.font, DEFAULT_FONT);
    await audit(deps, actor, 'settings.font_remove', 'app_settings', null);
  });
  return { font: s.get(K.font) === 'custom' ? DEFAULT_FONT : (s.get(K.font) ?? DEFAULT_FONT) };
}

/** The logo bytes for the public brand route (the sign-in page shows it too). */
export async function logoFile(deps: Deps): Promise<{ mime: string; data: Buffer }> {
  const f = parseFile((await settings(deps)).get(K.logo));
  if (!f) throw new NotFound();
  return { mime: f.m, data: readStored(deps, f) };
}

export async function fontFile(deps: Deps, weightRaw: string): Promise<{ mime: string; data: Buffer }> {
  const f = parseFile((await settings(deps)).get(K.fontFile(weightOf(weightRaw))));
  if (!f) throw new NotFound();
  return { mime: f.m, data: readStored(deps, f) };
}

/** The font part of /theme.css: the ready fonts' stylesheet, the uploaded font's faces, and the family everyone uses. */
export async function fontCss(deps: Deps, version: string): Promise<string> {
  const s = await settings(deps);
  const faces = FONT_WEIGHTS.flatMap(({ w }) => {
    const f = parseFile(s.get(K.fontFile(w)));
    return f ? [`@font-face{font-family:"${CUSTOM_FONT_FAMILY}";font-style:normal;font-weight:${w};font-display:swap;src:url("/api/brand/font/${w}?v=${f.h}") format("${FORMAT[f.m]}");}`] : [];
  });
  const key = s.get(K.font) ?? DEFAULT_FONT;
  const family = key === 'custom' && faces.length ? CUSTOM_FONT_FAMILY : (FONT_PRESETS.find((p) => p.key === key) ?? FONT_PRESETS[0]!).family;
  return `@import url("/fonts/fonts.css?v=${encodeURIComponent(version)}");\n${faces.join('\n')}\n:root:root{--font-sans:"${family}",${FONT_FALLBACK};}\n`;
}
