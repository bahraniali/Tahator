/**
 * Registers handlers against the shared route table; every route declares its guard, and the guard test checks all of them.
 *
 * Rules: a handler only reads input and shapes output, calling one domain function with the Actor;
 * handlers are synchronous so idempotent routes can run in one transaction with their idempotency record.
 * Never: registers a route without a guard; adds an endpoint that runs uploaded code or shell commands.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Actor, Deps, Permission } from '../domain/context.ts';
import { ROUTES, type RouteName } from '../../../shared/routes.ts';

export type Guard = { kind: 'public' } | { kind: 'staff'; perm?: Permission } | { kind: 'party' } | { kind: 'auth' };

export interface Ctx {
  deps: Deps;
  actor: Actor;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  req: IncomingMessage;
  res: ServerResponse;
  setCookie(value: string): void;
}

export type Result = unknown | { $raw: { status?: number; type: string; body: Buffer | string; filename?: string } };

export interface RouteDef {
  name: RouteName;
  method: string;
  path: string;
  guard: Guard;
  handler: (ctx: Ctx) => Promise<Result> | Result;
  idempotent: boolean;
  maxBody: number;
  pattern: RegExp;
  keys: string[];
}

const registry = new Map<RouteName, RouteDef>();

/** Registers a handler for a named route. POST routes are idempotent by default (the client sends a key per form). */
export function on(name: RouteName, guard: Guard, handler: (ctx: Ctx) => Promise<Result> | Result, opts: { idempotent?: boolean; maxBody?: number } = {}): void {
  const [method, path] = ROUTES[name];
  const keys: string[] = [];
  const pattern = new RegExp('^' + path.replace(/:([a-zA-Z]+)/g, (_m, k: string) => { keys.push(k); return '([^/]+)'; }) + '$');
  registry.set(name, { name, method, path, guard, handler, idempotent: opts.idempotent ?? method === 'POST', maxBody: opts.maxBody ?? 1_000_000, pattern, keys });
}

/** Finds the route for a method and path. */
export function match(method: string, path: string): { route: RouteDef; params: Record<string, string> } | null {
  for (const r of registry.values()) {
    if (r.method !== method) continue;
    const m = r.pattern.exec(path);
    if (m) {
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]!); });
      return { route: r, params };
    }
  }
  return null;
}

/** All registered routes (for the guard test and the map). */
export function allRoutes(): RouteDef[] {
  return [...registry.values()];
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
