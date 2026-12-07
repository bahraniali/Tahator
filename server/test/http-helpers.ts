/**
 * Starts the real HTTP app on port 0 against a test world, with a small client that keeps the cookie and CSRF token.
 *
 * Rules: every server listens on port 0 and is closed by the test.
 * Never: uses a fixed port or path.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/http/app.ts';
import { setQuietLogs } from '../src/lib/log.ts';
import type { World } from './helpers.ts';

setQuietLogs(true);

export interface Client { status: number; headers(): Record<string, string>; call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; json: any }>; login(username: string, password: string): Promise<void> }

export async function serve(w: World): Promise<{ server: Server; base: string; client(): Client; close(): Promise<void> }> {
  const server = createServer(createApp(w.deps));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    server, base,
    client() {
      let cookie = '';
      let csrf = '';
      const c: Client = {
        status: 0,
        headers: () => ({ Cookie: cookie, 'X-CSRF-Token': csrf }),
        async call(method, path, body, headers = {}) {
          const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
          const set = r.headers.get('set-cookie');
          if (set) cookie = set.split(';')[0]!;
          const text = await r.text();
          let json: any = null;
          try { json = JSON.parse(text); } catch { json = text; }
          if (json && typeof json === 'object' && json.csrf) csrf = json.csrf;
          c.status = r.status;
          return { status: r.status, json };
        },
        async login(username, password) {
          const r = await c.call('POST', '/api/login', { username, password });
          if (r.status !== 200) throw new Error(`login failed ${r.status} ${JSON.stringify(r.json)}`);
        },
      };
      return c;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** The username of a user id (tests create users with generated names). */
export async function usernameOf(w: World, userId: number): Promise<string> {
  return (await w.deps.db.get<{ username: string }>('SELECT username FROM users WHERE id = ?', userId))!.username;
}
