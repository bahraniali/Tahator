/**
 * The Express 5 app: security headers, /up and /health, hashed static assets, then the named routes (routes.ts), then the error answer.
 *
 * Rules: every non-GET API call needs a valid CSRF header (except sign-in); errors become plain Persian on the right field;
 * a request over 500 ms or 50 queries logs one line with the route name (never the URL with ids or query).
 * Never: leaks stack traces, SQL, or whether another party's row exists; serves uploaded files as static files; caches API data in a service worker.
 */
import { sql } from 'kysely';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import type { Deps } from '../domain/context.ts';
import { randomBytes } from 'node:crypto';
import { DomainError, Forbidden, NotFound, Unauthenticated } from '../lib/errors.ts';
import { APP_VERSION } from '../version.ts';
import { log } from '../lib/log.ts';
import { themeCss } from '../domain/system/appearance.ts';
import { InertiaShell } from './inertia.ts';
import { mountRoutes } from './routes.ts';
import { stripBidiControls } from '../../../shared/persian.ts';

export interface AppOptions { staticDir?: string; secureCookies?: boolean; serverTiming?: boolean; cacheShell?: boolean }

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

function securityHeaders(res: ServerResponse, secure: boolean): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(s);
}

export function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** Reads a raw body up to `max` bytes (file uploads sent as the request body). */
export async function readRaw(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new DomainError('حجم فایل بیشتر از حد مجاز است.', 'file');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function readBody(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new DomainError('حجم داده بیشتر از حد مجاز است.', 'file');
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    // invisible direction controls are dropped from every string here, so none reaches a name, a contract or a log
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'), (_k, x: unknown) => (typeof x === 'string' ? stripBidiControls(x) : x));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    throw new DomainError('داده فرستاده‌شده خوانا نیست.', 'form');
  }
}

/** Serves a built file (hashed assets, icons, manifest) with its pre-compressed copy; pages go through Inertia, never through here. */
function serveStatic(req: IncomingMessage, res: ServerResponse, dir: string, path: string): boolean {
  if (path === '/' || path === '/index.html' || path.startsWith('/api/')) return false;
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, '');
  const file = join(dir, safe);
  if (!file.startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) return false;
  // /fonts/ holds fixed font files (a new font version gets a new folder) and fonts.css, which theme.css asks for with ?v=<app version>.
  const isAsset = safe.startsWith('/assets/') || safe.startsWith('/fonts/');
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

/** Builds the Express app (also a node:http request handler). */
export function createApp(deps: Deps, opts: AppOptions = {}) {
  const secure = opts.secureCookies ?? false;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.set('etag', false);
  const shell = new InertiaShell(opts.staticDir, opts.cacheShell ?? !!opts.staticDir);

  app.use((req, res, next) => {
    const started = performance.now();
    const q0 = deps.db.queryCount;
    securityHeaders(res, secure);
    res.on('finish', () => {
      const ms = performance.now() - started;
      const queries = deps.db.queryCount - q0;
      const name = String(res.locals.routeName ?? 'static');
      if (ms > 500 || queries > 50) log('warn', 'slow_request', { route: name, ms: Math.round(ms), queries });
      if (opts.serverTiming && res.locals.staff && !res.headersSent) res.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`);
    });
    next();
  });

  app.get('/up', (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'X-App-Version': APP_VERSION, 'Cache-Control': 'no-store' });
    res.end('ok');
  });
  app.get('/health', async (_req, res) => { sendJson(res, 200, await health(deps)); });
  app.get('/theme.css', async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(await themeCss(deps, APP_VERSION));
  });

  if (opts.staticDir) {
    const dir = opts.staticDir;
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (!serveStatic(req, res, dir, req.path)) return next();
    });
  }

  mountRoutes(app, deps, shell, { serverTiming: !!opts.serverTiming });

  app.use('/api', (_req, res) => sendJson(res, 404, { message: 'پیدا نشد.' }));
  app.use((req, res) => shell.send(req, res, 'NotFound', {}, 404));

  // Express 5 passes rejected promises here.
  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    sendError(res, e, String(res.locals.routeName ?? 'static'));
  });
  return app;
}

/** Turns a thrown error into its HTTP answer: 422 on a field, 404, 403, 401, or a plain 500 with no details. */
export function sendError(res: ServerResponse, e: unknown, routeName: string): void {
  if (e instanceof DomainError) sendJson(res, 422, { message: e.message, errors: { [e.field]: e.message } });
  else if (e instanceof NotFound) sendJson(res, 404, { message: e.message });
  else if (e instanceof Forbidden) sendJson(res, 403, { message: e.message });
  else if (e instanceof Unauthenticated) sendJson(res, 401, { message: e.message });
  else if ((e as { status?: number }).status === 404) sendJson(res, 404, { message: 'پیدا نشد.' });
  else if ((e as { type?: string }).type === 'entity.too.large') sendJson(res, 422, { message: 'حجم داده بیشتر از حد مجاز است.', errors: { file: 'حجم داده بیشتر از حد مجاز است.' } });
  else {
    const ref = randomBytes(3).toString('hex').toUpperCase();
    const known = dbErrorMessage(e);
    log('error', 'request_failed', { route: routeName, ref, code: (e as { code?: string }).code ?? null, error: (e as Error).message });
    const message = `${known?.message ?? 'خطای پیش‌بینی‌نشده‌ای پیش آمد. دوباره امتحان کنید؛ اگر تکرار شد کد پیگیری را به پشتیبانی بدهید.'} (کد پیگیری: ${ref})`;
    sendJson(res, known?.status ?? 500, { message, ref });
  }
}

/**
 * The plain cause of a database refusal, so the person learns what went wrong instead of «خطای پیش‌بینی‌نشده» (owner, 0.6.1 feedback).
 * Only the kind of refusal is told; never table names, SQL or values.
 */
export function dbErrorMessage(e: unknown): { status: number; message: string } | null {
  const code = (e as { code?: string }).code ?? '';
  switch (code) {
    case 'ER_DUP_ENTRY': return { status: 409, message: 'این مورد قبلاً ثبت شده است؛ تکراری ثبت نمی‌شود.' };
    case 'ER_ROW_IS_REFERENCED':
    case 'ER_ROW_IS_REFERENCED_2': return { status: 409, message: 'این مورد جای دیگری به کار رفته است و حذف یا عوض نمی‌شود.' };
    case 'ER_NO_REFERENCED_ROW':
    case 'ER_NO_REFERENCED_ROW_2': return { status: 409, message: 'یکی از موارد انتخاب‌شده دیگر وجود ندارد؛ صفحه را تازه کنید و دوباره انتخاب کنید.' };
    case 'ER_DATA_TOO_LONG': return { status: 422, message: 'یکی از نوشته‌ها از اندازهٔ مجاز بلندتر است؛ کوتاه‌ترش کنید.' };
    case 'ER_WARN_DATA_OUT_OF_RANGE':
    case 'ER_DATA_OUT_OF_RANGE': return { status: 422, message: 'یکی از عددها از اندازهٔ مجاز بزرگ‌تر است.' };
    case 'ER_CONSTRAINT_FAILED':
    case 'ER_CHECK_CONSTRAINT_VIOLATED': return { status: 422, message: 'یکی از مقدارها مجاز نیست (مثلاً منفی یا بیش از حد)؛ مقدارها را دوباره ببینید.' };
    case 'ER_TRUNCATED_WRONG_VALUE':
    case 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD': return { status: 422, message: 'یکی از مقدارها شکل درستی ندارد (مثلاً تاریخ یا عدد).' };
    case 'ER_LOCK_WAIT_TIMEOUT':
    case 'ER_LOCK_DEADLOCK': return { status: 503, message: 'سامانه همین لحظه سرِ همین مورد مشغول بود؛ چند ثانیه بعد دوباره بزنید.' };
    case 'ECONNREFUSED':
    case 'PROTOCOL_CONNECTION_LOST':
    case 'ER_CON_COUNT_ERROR': return { status: 503, message: 'پایگاه داده در دسترس نیست؛ چند دقیقه بعد دوباره امتحان کنید و اگر ماند به پشتیبانی خبر دهید.' };
    default: return null;
  }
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
