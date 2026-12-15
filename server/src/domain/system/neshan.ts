/**
 * The Neshan map behind the server (decision 0048): place search, «which province and city is this point», and the map picture,
 * all asked by the server with the company's Neshan service key, so the key never reaches a browser.
 *
 * Rules: the key is pasted by someone with settings.write, sealed in app_settings and audited without its value; a person sees
 * only whether a key is set and its last four letters; every call has a 4 s limit and each person at most 60 map calls a minute;
 * a point outside Iran's box is refused; Neshan's answer is mapped onto shared/places.ts (province and city in our own spelling).
 * Never: returns, logs or audits the key; passes Neshan's error text (it can echo the key) to the person; lets a party or staff
 * member without a session call the map.
 */
import { audit, can, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure } from '../../lib/errors.ts';
import { seal, unseal } from '../../lib/crypto.ts';
import { PROVINCES, type Province } from '../../../../shared/places.ts';
import { foldForSearch } from '../../../../shared/persian.ts';

const KEY = 'neshan_service_key';
const API = 'https://api.neshan.org';
const TIMEOUT_MS = 4000;
const PER_MINUTE = 60;
/** Iran's bounding box, with a little margin. */
const BOX = { minLat: 24.5, maxLat: 40.0, minLng: 43.5, maxLng: 63.5 };
const UNAVAILABLE = 'نقشه در دسترس نیست؛ استان و شهر را از فهرست انتخاب کنید.';

export interface MapKeyStatus { on: boolean; last4: string | null }
export interface PlaceGuess { province: string | null; city: string | null; address: string | null }
export interface PlaceHit { title: string; address: string; lat: number; lng: number }

async function storedKey(deps: Deps): Promise<string | null> {
  const row = await deps.db.q.selectFrom('app_settings').select('v').where('k', '=', KEY).executeTakeFirst();
  if (!row?.v) return null;
  try { return unseal(deps.keys, row.v); } catch { return null; }
}

/** Whether the map can be shown; staff with settings.write also see the key's last four letters. */
export async function mapKeyStatus(deps: Deps, actor: Actor): Promise<MapKeyStatus> {
  const k = await storedKey(deps);
  return { on: !!k, last4: k && can(actor, 'settings.write') ? k.slice(-4) : null };
}

/** Saves (or with an empty value removes) the Neshan service key. */
export async function setMapKey(deps: Deps, actor: Actor, raw: string): Promise<MapKeyStatus> {
  requirePerm(actor, 'settings.write');
  const k = raw.trim();
  ensure(k === '' || /^[A-Za-z0-9._-]{8,200}$/.test(k), 'کلید باید همان متنی باشد که نشان داده است (حرف و عدد لاتین، بدون فاصله).', 'key');
  await deps.db.tx(async () => {
    if (!k) await deps.db.q.deleteFrom('app_settings').where('k', '=', KEY).execute();
    else {
      const row = { v: seal(deps.keys, k), updated_at: nowIso(deps), updated_by: actor.userId };
      await deps.db.q.insertInto('app_settings').values({ k: KEY, ...row }).onDuplicateKeyUpdate(row).execute();
    }
    await audit(deps, actor, k ? 'settings.map_key' : 'settings.map_key_remove', 'app_settings', null, { set: !!k });
  });
  return { on: !!k, last4: k ? k.slice(-4) : null };
}

const calls = new Map<number, number[]>();
function throttle(deps: Deps, actor: Actor): void {
  const now = deps.clock().getTime();
  const recent = (calls.get(actor.userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= PER_MINUTE) throw new DomainError('کمی صبر کنید و دوباره نقشه را بکشید.');
  recent.push(now);
  calls.set(actor.userId, recent);
}

function point(lat: number, lng: number): void {
  ensure(Number.isFinite(lat) && Number.isFinite(lng) && lat >= BOX.minLat && lat <= BOX.maxLat && lng >= BOX.minLng && lng <= BOX.maxLng, 'این نقطه در ایران نیست.', 'place');
}

async function call(deps: Deps, actor: Actor, path: string, params: Record<string, string>, asKeyParam = false): Promise<Response> {
  if (actor.userId <= 0) throw new DomainError(UNAVAILABLE);
  throttle(deps, actor);
  const key = await storedKey(deps);
  if (!key) throw new DomainError(UNAVAILABLE);
  const url = new URL(path, API);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (asKeyParam) url.searchParams.set('key', key);
  let r: Response;
  try {
    r = await (deps.fetch ?? fetch)(url, { headers: asKeyParam ? {} : { 'Api-Key': key }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new DomainError(UNAVAILABLE);
  }
  if (!r.ok) throw new DomainError(UNAVAILABLE);
  return r;
}

/** Neshan's «استان فارس» / «شهر شیراز» onto our own list (compared folded); unknown names stay null rather than free text. */
export function matchPlace(state: unknown, city: unknown): { province: string | null; city: string | null } {
  const clean = (v: unknown) => (typeof v === 'string' ? foldForSearch(v.trim().replace(/^(استان|شهر)\s+/, '')) : '');
  const st = clean(state); const ct = clean(city);
  const prov = st ? PROVINCES.find((p) => foldForSearch(p.name) === st) : undefined;
  const inProv = (p: Province | undefined) => (p && ct ? p.cities.find((c) => foldForSearch(c) === ct) : undefined);
  const c1 = inProv(prov);
  if (prov) return { province: prov.name, city: c1 ?? null };
  for (const p of PROVINCES) { const c = inProv(p); if (c) return { province: p.name, city: c }; }
  return { province: null, city: null };
}

/** The province, city and street address of a point. */
export async function reversePlace(deps: Deps, actor: Actor, lat: number, lng: number): Promise<PlaceGuess> {
  point(lat, lng);
  const r = await call(deps, actor, '/v5/reverse', { lat: String(lat), lng: String(lng) });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  const m = matchPlace(j.state, j.city);
  return { ...m, address: typeof j.formatted_address === 'string' ? j.formatted_address.slice(0, 300) : null };
}

/** Places that match a few words, nearest to the given point first (Neshan's order). */
export async function searchPlaces(deps: Deps, actor: Actor, term: string, lat: number, lng: number): Promise<PlaceHit[]> {
  const t = term.trim();
  ensure(t.length >= 2 && t.length <= 80, 'دست‌کم دو حرف بنویسید.', 'term');
  point(lat, lng);
  const r = await call(deps, actor, '/v1/search', { term: t, lat: String(lat), lng: String(lng) });
  const j = (await r.json().catch(() => ({}))) as { items?: Array<{ title?: unknown; address?: unknown; location?: { x?: unknown; y?: unknown } }> };
  return (j.items ?? []).slice(0, 8).flatMap((i) => {
    const la = Number(i.location?.y); const ln = Number(i.location?.x);
    if (!Number.isFinite(la) || !Number.isFinite(ln) || typeof i.title !== 'string') return [];
    return [{ title: i.title.slice(0, 120), address: typeof i.address === 'string' ? i.address.slice(0, 200) : '', lat: la, lng: ln }];
  });
}

/** The map picture around a point (PNG from Neshan's static map), at most 640 × 640. */
export async function mapPicture(deps: Deps, actor: Actor, lat: number, lng: number, zoom: number, width: number, height: number): Promise<{ type: string; body: Buffer }> {
  point(lat, lng);
  const z = Math.min(18, Math.max(5, Math.round(zoom)));
  const w = Math.min(640, Math.max(200, Math.round(width))); const h = Math.min(640, Math.max(200, Math.round(height)));
  const r = await call(deps, actor, '/v4/static', { type: 'neshan', zoom: String(z), center: `${lat},${lng}`, width: String(w), height: String(h) }, true);
  const type = r.headers.get('content-type') ?? '';
  if (!/^image\/(png|jpeg|webp)/.test(type)) throw new DomainError(UNAVAILABLE);
  const body = Buffer.from(await r.arrayBuffer());
  ensure(body.length > 0 && body.length < 3 * 1024 * 1024, UNAVAILABLE);
  return { type: type.split(';')[0], body };
}
