/**
 * The HTTP request pipeline: security headers, health, static files, session and CSRF, idempotency, errors and the slow-request log.
 *
 * Rules: every non-GET API call needs a valid CSRF header (except sign-in); errors become plain Persian on the right field;
 * a request over 500 ms or 50 queries logs one line with the route name (never the URL with ids or query).
 * Never: leaks stack traces, SQL, or whether a row of another organisation exists; caches API data in a service worker.
 */
import { sql } from 'kysely';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import type { Actor, Deps } from '../domain/context.ts';
import { actorFromSession } from '../domain/auth/auth.ts';
import { DomainError, Forbidden, NotFound, Unauthenticated } from '../lib/errors.ts';
import { safeEqual } from '../lib/crypto.ts';
import { match, type Ctx, type RouteDef } from './router.ts';
import { APP_VERSION } from '../version.ts';
import { log } from '../lib/log.ts';
import './controllers/index.ts';

export const SESSION_COOKIE = 'tahator_session';

export interface AppOptions { staticDir?: string; secureCookies?: boolean; serverTiming?: boolean }

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

function securityHeaders(res: ServerResponse, secure: boolean): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(s);
}

function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

async function readBody(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new DomainError('حجم داده بیشتر از حد مجاز است.', 'file');
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    throw new DomainError('داده فرستاده‌شده خوانا نیست.', 'form');
  }
}

function serveStatic(req: IncomingMessage, res: ServerResponse, dir: string, path: string): boolean {
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, '');
  let file = join(dir, safe);
  if (!file.startsWith(dir)) return false;
  const isAsset = safe.startsWith('/assets/');
  if (!isAsset && (!existsSync(file) || statSync(file).isDirectory())) file = join(dir, 'index.html');
  if (!existsSync(file) || statSync(file).isDirectory()) return false;
  const accept = String(req.headers['accept-encoding'] ?? '');
  let body = file;
  let enc: string | undefined;
  if (accept.includes('br') && existsSync(`${file}.br`)) { body = `${file}.br`; enc = 'br'; } else if (accept.includes('gzip') && existsSync(`${file}.gz`)) { body = `${file}.gz`; enc = 'gzip'; }
  const headers: Record<string, string> = { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache', Vary: 'Accept-Encoding' };
  if (enc) headers['Content-Encoding'] = enc;
  res.writeHead(200, headers);
  res.end(readFileSync(body));
  return true;
}

/** Builds the request handler for node:http. */
export function createApp(deps: Deps, opts: AppOptions = {}) {
  const secure = opts.secureCookies ?? false;
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = performance.now();
    const q0 = deps.db.queryCount;
    const url = new URL(req.url ?? '/', 'http://local');
    const method = req.method ?? 'GET';
    securityHeaders(res, secure);
    let routeName = 'static';
    let actor: Actor | null = null;
    try {
      if (url.pathname === '/up') {
        res.writeHead(200, { 'Content-Type': 'text/plain', 'X-App-Version': APP_VERSION, 'Cache-Control': 'no-store' });
        res.end('ok');
        return;
      }
      if (url.pathname === '/health') {
        return sendJson(res, 200, await health(deps));
      }
      if (!url.pathname.startsWith('/api/')) {
        if (method === 'GET' && opts.staticDir && serveStatic(req, res, opts.staticDir, url.pathname)) return;
        return sendJson(res, 404, { message: 'پیدا نشد.' });
      }
      const m = match(method, url.pathname);
      if (!m) return sendJson(res, 404, { message: 'پیدا نشد.' });
      const route: RouteDef = m.route;
      routeName = route.name;
      const raw = cookies(req)[SESSION_COOKIE];
      let csrf = '';
      if (route.guard.kind !== 'public') {
        const s = await actorFromSession(deps, raw);
        actor = s.actor;
        csrf = s.csrf;
        if (method !== 'GET' && !safeEqual(String(req.headers['x-csrf-token'] ?? ''), csrf)) throw new Forbidden('نشست شما کهنه شده است؛ صفحه را دوباره باز کنید.');
        if (route.guard.kind === 'staff' && actor.kind !== 'staff') throw new NotFound();
        if (route.guard.kind === 'party' && actor.kind !== 'party') throw new NotFound();
      }
      const body = method === 'GET' ? {} : await readBody(req, route.maxBody);
      const setCookies: string[] = [];
      const ctx: Ctx = {
        deps, actor: actor ?? ({ userId: 0, kind: 'staff', roles: [], partyId: null, name: '' } as Actor), params: m.params, query: url.searchParams, body, req, res,
        setCookie: (v) => setCookies.push(v),
      };
      const idemKey = String(req.headers['idempotency-key'] ?? '');
      let result: unknown;
      if (route.idempotent && idemKey && actor) {
        result = (await deps.db.tx(async () => {
                  const prev = await deps.db.q.selectFrom('idempotency').select(['result', 'user_id']).where('key', '=', idemKey).executeTakeFirst();
                  if (prev && prev.user_id === actor!.userId) return JSON.parse(prev.result);
                  const r = await route.handler(ctx);
                  const row = { user_id: actor!.userId, result: JSON.stringify(r ?? null), created_at: new Date().toISOString() };
                  await deps.db.q.insertInto('idempotency').values({ key: idemKey, ...row }).onDuplicateKeyUpdate(row).execute();
                  return r;
                }));
      } else {
        result = await route.handler(ctx);
      }
      if (setCookies.length) res.setHeader('Set-Cookie', setCookies);
      if (opts.serverTiming && actor?.kind === 'staff') {
        res.setHeader('Server-Timing', `app;dur=${(performance.now() - started).toFixed(1)}, db;desc="queries ${deps.db.queryCount - q0}"`);
      }
      if (result && typeof result === 'object' && '$raw' in result) {
        const r = (result as { $raw: { status?: number; type: string; body: Buffer | string; filename?: string } }).$raw;
        const headers: Record<string, string> = { 'Content-Type': r.type, 'Cache-Control': 'no-store' };
        if (r.filename) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(r.filename)}`;
        res.writeHead(r.status ?? 200, headers);
        res.end(r.body);
        return;
      }
      sendJson(res, 200, result ?? { ok: true });
    } catch (e) {
      if (e instanceof DomainError) sendJson(res, 422, { message: e.message, errors: { [e.field]: e.message } });
      else if (e instanceof NotFound) sendJson(res, 404, { message: e.message });
      else if (e instanceof Forbidden) sendJson(res, 403, { message: e.message });
      else if (e instanceof Unauthenticated) sendJson(res, 401, { message: e.message });
      else if ((e as { status?: number }).status === 404) sendJson(res, 404, { message: 'پیدا نشد.' });
      else {
        log('error', 'request_failed', { route: routeName, error: (e as Error).message });
        sendJson(res, 500, { message: 'خطای پیش‌بینی‌نشده‌ای پیش آمد. دوباره امتحان کنید؛ اگر تکرار شد به پشتیبانی خبر دهید.' });
      }
    } finally {
      const ms = performance.now() - started;
      const queries = deps.db.queryCount - q0;
      if (ms > 500 || queries > 50) log('warn', 'slow_request', { route: routeName, ms: Math.round(ms), queries });
    }
  };
}

/** Health summary for monitors: database, worker heartbeat, disk. */
export async function health(deps: Deps) {
  let dbOk = false;
  try {
    dbOk = Number((await deps.db.get<{ ok: number }>('SELECT 1 ok'))?.ok) === 1;
  } catch { /* reported below */ }
  const lock = await deps.db.q.selectFrom('leader_locks').select(['holder', 'expires_at']).where('name', '=', 'worker').executeTakeFirst();
  const workerOk = !!lock && Date.parse(lock.expires_at) > Date.now() - 60_000;
  const failed = await deps.db.q.selectFrom('jobs').select(sql<number>`COUNT(*)`.as('n')).where('status', '=', 'failed').executeTakeFirstOrThrow();
  const failedJobs = Number(failed.n);
  return { version: APP_VERSION, database: dbOk, worker: workerOk, failedJobs };
}
