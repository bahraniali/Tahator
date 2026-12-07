/**
 * Registers handlers against the shared route table: JSON actions with on(), Inertia pages with page(); every route declares its guard.
 *
 * Rules: a handler only reads input and shapes output, calling one domain function with the Actor;
 * an idempotent route runs in one transaction with its idempotency record; a page loader may reuse the JSON handler of the same data.
 * Never: registers a route without a guard; adds an endpoint that runs uploaded code or shell commands.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Actor, Deps, Permission } from '../domain/context.ts';
import { ROUTES, type ApiName, type PageName } from '../../../shared/routes.ts';

/** The session cookie: HttpOnly, SameSite=Lax; holds a random token whose hash is stored. */
export const SESSION_COOKIE = 'tahator_session';

export type Guard = { kind: 'public' } | { kind: 'staff'; perm?: Permission } | { kind: 'party' } | { kind: 'auth' };

export interface Ctx {
  deps: Deps;
  actor: Actor;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  /** The raw request body, only for routes registered with { raw: true } (file uploads that are not JSON). */
  raw?: Buffer;
  /** The session's CSRF token ('' without a session). */
  csrf: string;
  req: IncomingMessage;
  res: ServerResponse;
  setCookie(value: string): void;
}

export type Result = unknown | { $raw: { status?: number; type: string; body: Buffer | string; filename?: string; cache?: string } };

export interface RouteDef {
  name: ApiName;
  method: string;
  path: string;
  guard: Guard;
  handler: (ctx: Ctx) => Promise<Result> | Result;
  idempotent: boolean;
  maxBody: number;
  raw: boolean;
}

const registry = new Map<ApiName, RouteDef>();

/** Registers a handler for a named route. POST routes are idempotent by default (the client sends a key per form). */
export function on(name: ApiName, guard: Guard, handler: (ctx: Ctx) => Promise<Result> | Result, opts: { idempotent?: boolean; maxBody?: number; raw?: boolean } = {}): void {
  const [method, path] = ROUTES[name];
  registry.set(name, { name, method, path, guard, handler, idempotent: opts.idempotent ?? method === 'POST', maxBody: opts.maxBody ?? 1_000_000, raw: opts.raw ?? false });
}

/** All registered JSON routes (for the guard test and the map). */
export function allRoutes(): RouteDef[] {
  return [...registry.values()];
}

/** Runs the JSON handler of a named route with the same context (a page loader reusing the data of an API route). */
export async function callRoute<T = unknown>(name: ApiName, ctx: Ctx): Promise<T> {
  const r = registry.get(name);
  if (!r) throw new Error(`route ${name} is not registered`);
  return await r.handler(ctx) as T;
}

/** An Inertia page: the component to show and its props, loaded on the server. */
export interface PageDef {
  name: PageName;
  path: string;
  guard: Guard;
  component: string | ((actor: Actor | null) => string);
  load: (ctx: Ctx) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

/** A page component value meaning «go to the home page» (the sign-in page for someone already signed in). */
export const REDIRECT_HOME = '$redirect:/';

const pages = new Map<PageName, PageDef>();

/** Registers an Inertia page for a named page route. The component may depend on who is signed in (staff home or party portal). */
export function page(name: PageName, guard: Guard, component: PageDef['component'], load: PageDef['load'] = () => ({})): void {
  pages.set(name, { name, path: ROUTES[name][1], guard, component, load });
}

/** All registered pages (for the guard test and the map). */
export function allPages(): PageDef[] {
  return [...pages.values()];
}

/** Reads a positive integer path parameter. */
export function idParam(ctx: Ctx, key = 'id'): number {
  const n = Number(ctx.params[key]);
  if (!Number.isSafeInteger(n) || n <= 0) throw Object.assign(new Error('bad id'), { status: 404 });
  return n;
}

/** Typed body readers that never trust the client's types. */
export const b = {
  str(ctx: Ctx, k: string): string {
    const v = ctx.body[k];
    return typeof v === 'string' ? v : v == null ? '' : String(v);
  },
  optStr(ctx: Ctx, k: string): string | undefined {
    const v = ctx.body[k];
    return typeof v === 'string' && v.trim() ? v : undefined;
  },
  num(ctx: Ctx, k: string): number {
    const v = ctx.body[k];
    return typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  },
  optNum(ctx: Ctx, k: string): number | undefined {
    const v = ctx.body[k];
    if (v == null || v === '') return undefined;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : undefined;
  },
  arr<T = unknown>(ctx: Ctx, k: string): T[] {
    const v = ctx.body[k];
    return Array.isArray(v) ? (v as T[]) : [];
  },
  bool(ctx: Ctx, k: string): boolean {
    return ctx.body[k] === true || ctx.body[k] === 'true';
  },
};
