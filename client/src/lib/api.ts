/**
 * Calls the server: adds the CSRF token and an idempotency key per form submission, and turns errors into field messages.
 *
 * Rules: a POST from one opened form reuses one idempotency key, so a double tap never creates two records;
 * errors carry a plain message and per-field messages.
 * Never: shows a raw status code or server text that is not the server's Persian message.
 */
import { markOffline, markOnline } from './network.ts';
import { route, type RouteName } from '../../../shared/routes.ts';

let csrf = '';
export function setCsrf(v: string | undefined): void {
  if (v) csrf = v;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly errors: Record<string, string> = {}) {
    super(message);
  }
}

export const OFFLINE = 'اینترنت وصل نیست.';

async function request<T>(method: string, url: string, body?: unknown, idemKey?: string): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, ...(idemKey ? { 'Idempotency-Key': idemKey } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    markOffline();
    throw new ApiError(OFFLINE, 0);
  }
  markOnline();
  const text = await r.text();
  let json: Record<string, unknown> = {};
  try { json = text ? JSON.parse(text) : {}; } catch { /* non-JSON */ }
  if (!r.ok) {
    if (r.status === 401 && !location.pathname.startsWith('/login')) location.assign('/login');
    throw new ApiError(typeof json.message === 'string' ? json.message : 'کار انجام نشد. دوباره امتحان کنید.', r.status, (json.errors as Record<string, string>) ?? {});
  }
  if (typeof json.csrf === 'string') setCsrf(json.csrf);
  return json as T;
}

/** GET a named route. */
export function get<T>(name: RouteName, params: Record<string, string | number | undefined> = {}): Promise<T> {
  return request<T>('GET', route(name, params));
}

/** POST to a named route with a body; pass the form's idempotency key. */
export function post<T>(name: RouteName, params: Record<string, string | number | undefined>, body: unknown, idemKey?: string): Promise<T> {
  return request<T>('POST', route(name, params), body, idemKey ?? crypto.randomUUID());
}

/** Sends a file as the raw request body to a named route (uploads that are not JSON), with its name in X-File-Name. */
export async function postFile<T>(name: RouteName, params: Record<string, string | number | undefined>, file: File, idemKey?: string): Promise<T> {
  let r: Response;
  try {
    r = await fetch(route(name, params), {
      method: 'POST', credentials: 'same-origin', body: file,
      headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': csrf, 'X-File-Name': encodeURIComponent(file.name), 'Idempotency-Key': idemKey ?? crypto.randomUUID() },
    });
  } catch {
    throw new ApiError(OFFLINE, 0);
  }
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new ApiError(typeof json.message === 'string' ? json.message : 'کار انجام نشد. دوباره امتحان کنید.', r.status, (json.errors as Record<string, string>) ?? {});
  return json as T;
}

/** A URL for a GET route (downloads). */
export function href(name: RouteName, params: Record<string, string | number | undefined> = {}): string {
  return route(name, params);
}
