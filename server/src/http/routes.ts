/**
 * Mounts every named route on Express: JSON actions under /api (guard, CSRF, body, idempotency, handler) and Inertia pages.
 * The names and paths live in shared/routes.ts; the handlers and their guards in controllers/*.
 *
 * Rules: a route without a session answers 401 (JSON) or goes to /login (page); a party on a staff route and staff on a portal route
 * get 404, never 403; a POST with an Idempotency-Key runs once per key and user, inside one transaction with its record.
 * Never: decides a business rule here; mounts a route that is not in the shared table.
 */
import { brandInfo } from '../domain/system/identity.ts';
import type { Express, Request, Response } from 'express';
import type { Actor, Deps } from '../domain/context.ts';
import { actorFromSession } from '../domain/auth/auth.ts';
import { Forbidden, NotFound, Unauthenticated } from '../lib/errors.ts';
import { safeEqual } from '../lib/crypto.ts';
import { allPages, allRoutes, REDIRECT_HOME, SESSION_COOKIE, type Ctx, type Guard } from './router.ts';
import { cookies, readBody, readRaw, sendError, sendJson } from './app.ts';
import type { InertiaShell } from './inertia.ts';
import { me } from './controllers/core.ts';
import './controllers/index.ts';

const NOBODY: Actor = { userId: 0, kind: 'staff', roles: [], partyId: null, name: '' };

function params(req: Request): Record<string, string> {
  return Object.fromEntries(Object.entries(req.params ?? {}).map(([k, v]) => [k, String(v)]));
}

function guardAllows(guard: Guard, actor: Actor): boolean {
  if (guard.kind === 'staff') return actor.kind === 'staff';
  if (guard.kind === 'party') return actor.kind === 'party';
  return true;
}

async function session(deps: Deps, req: Request): Promise<{ actor: Actor; csrf: string } | null> {
  try {
    return await actorFromSession(deps, cookies(req)[SESSION_COOKIE]);
  } catch (e) {
    if (e instanceof Unauthenticated) return null;
    throw e;
  }
}

export function mountRoutes(app: Express, deps: Deps, shell: InertiaShell, opts: { serverTiming: boolean }): void {
  for (const route of allRoutes()) {
    const handler = async (req: Request, res: Response) => {
      res.locals.routeName = route.name;
      const q0 = deps.db.queryCount;
      const started = performance.now();
      let actor: Actor | null = null;
      let csrf = '';
      try {
        if (route.guard.kind !== 'public') {
          const s = await session(deps, req);
          if (!s) throw new Unauthenticated();
          ({ actor, csrf } = s);
          res.locals.staff = actor.kind === 'staff';
          if (req.method !== 'GET' && !safeEqual(String(req.get('x-csrf-token') ?? ''), csrf)) throw new Forbidden('نشست شما کهنه شده است؛ صفحه را دوباره باز کنید.');
          if (!guardAllows(route.guard, actor)) throw new NotFound();
        }
        const raw = route.raw ? await readRaw(req, route.maxBody) : undefined;
        const body = req.method === 'GET' || route.raw ? {} : await readBody(req, route.maxBody);
        const setCookies: string[] = [];
        const url = new URL(req.originalUrl, 'http://local');
        const ctx: Ctx = { deps, actor: actor ?? NOBODY, params: params(req), query: url.searchParams, body, raw, csrf, req, res, setCookie: (v) => setCookies.push(v) };
        const idemKey = String(req.get('idempotency-key') ?? '');
        let result: unknown;
        if (route.idempotent && idemKey && actor) {
          const who = actor;
          result = await deps.db.tx(async () => {
            const prev = await deps.db.q.selectFrom('idempotency').select(['result', 'user_id']).where('key', '=', idemKey).executeTakeFirst();
            if (prev && prev.user_id === who.userId) return JSON.parse(prev.result);
            const r = await route.handler(ctx);
            const row = { user_id: who.userId, result: JSON.stringify(r ?? null), created_at: new Date().toISOString() };
            await deps.db.q.insertInto('idempotency').values({ key: idemKey, ...row }).onDuplicateKeyUpdate(row).execute();
            return r;
          });
        } else {
          result = await route.handler(ctx);
        }
        if (setCookies.length) res.setHeader('Set-Cookie', setCookies);
        if (opts.serverTiming && actor?.kind === 'staff') {
          res.setHeader('Server-Timing', `app;dur=${(performance.now() - started).toFixed(1)}, db;desc="queries ${deps.db.queryCount - q0}"`);
        }
        if (result && typeof result === 'object' && '$raw' in result) {
          const r = (result as { $raw: { status?: number; type: string; body: Buffer | string; filename?: string; cache?: string } }).$raw;
          const headers: Record<string, string> = { 'Content-Type': r.type, 'Cache-Control': r.cache ?? 'no-store' };
          if (r.filename) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(r.filename)}`;
          res.writeHead(r.status ?? 200, headers);
          res.end(r.body);
          return;
        }
        sendJson(res, 200, result ?? { ok: true });
      } catch (e) {
        sendError(res, e, route.name);
      }
    };
    if (route.method === 'GET') app.get(route.path, handler);
    else app.post(route.path, handler);
  }

  for (const p of allPages()) {
    app.get(p.path, async (req: Request, res: Response) => {
      res.locals.routeName = p.name;
      let shared: Record<string, unknown> = { me: null, brand: null };
      try {
        const s = await session(deps, req);
        if (!s && p.guard.kind !== 'public') return shell.location(req, res, '/login');
        if (s) res.locals.staff = s.actor.kind === 'staff';
        const url = new URL(req.originalUrl, 'http://local');
        const ctx: Ctx = { deps, actor: s?.actor ?? NOBODY, params: params(req), query: url.searchParams, body: {}, csrf: s?.csrf ?? '', req, res, setCookie: () => {} };
        shared = { me: s ? me(ctx, s.csrf) : null, brand: await brandInfo(deps) };
        if (s && !guardAllows(p.guard, s.actor)) return shell.send(req, res, 'NotFound', shared, 404);
        const component = typeof p.component === 'function' ? p.component(s?.actor ?? null) : p.component;
        if (component === REDIRECT_HOME) return shell.location(req, res, '/');
        shell.send(req, res, component, { ...shared, ...(await p.load(ctx)) });
      } catch (e) {
        if (e instanceof NotFound || (e as { status?: number }).status === 404) return shell.send(req, res, 'NotFound', shared, 404);
        if (e instanceof Forbidden) return shell.send(req, res, 'NotFound', { ...shared, message: e.message }, 403);
        sendError(res, e, p.name);
      }
    });
  }
}
