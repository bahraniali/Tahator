/**
 * The job queue: messages and calls to other systems run here, so a person never waits for another server.
 *
 * Rules: jobs carry no secrets; a dedupe key makes enqueueing the same alert twice a no-op; a job is claimed with a lease,
 * retried with backoff up to five times, and returned to the queue if the worker stops mid-way.
 * Never: runs scheduled work in more than one process (the worker holds the leader lock first).
 */
import type { Deps } from '../domain/context.ts';
import { nowIso } from '../domain/context.ts';

export type JobHandler = (deps: Deps, payload: Record<string, unknown>) => Promise<void>;
const handlers = new Map<string, JobHandler>();

export function registerJob(kind: string, handler: JobHandler): void {
  handlers.set(kind, handler);
}

/** Queues a job; returns false when a job with the same dedupe key already exists. */
export async function enqueue(deps: Deps, orgId: number, kind: string, payload: Record<string, unknown>, opts: { dedupeKey?: string; runAt?: string } = {}): Promise<boolean> {
  const r = await deps.db.run(
      'INSERT OR IGNORE INTO jobs (org_id, kind, payload, dedupe_key, run_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      orgId, kind, JSON.stringify(payload), opts.dedupeKey ?? null, opts.runAt ?? nowIso(deps), nowIso(deps),
    );
  return r.changes > 0;
}

/** Takes or renews the named leader lock; true when this holder owns it for the next ttl. */
export async function acquireLeader(deps: Deps, name: string, holder: string, ttlMs = 60_000): Promise<boolean> {
  const now = deps.clock();
  const exp = new Date(now.getTime() + ttlMs).toISOString();
  return await deps.db.tx(async () => {
      const cur = await deps.db.get<{ holder: string; expires_at: string }>('SELECT holder, expires_at FROM leader_locks WHERE name = ?', name);
      if (cur && cur.holder !== holder && Date.parse(cur.expires_at) > now.getTime()) return false;
      await deps.db.run('INSERT INTO leader_locks (name, holder, expires_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at', name, holder, exp);
      return true;
    });
}

/** Releases the leader lock if held. */
export async function releaseLeader(deps: Deps, name: string, holder: string): Promise<void> {
  await deps.db.run('DELETE FROM leader_locks WHERE name = ? AND holder = ?', name, holder);
}

/** Claims and runs due jobs; returns how many ran. */
export async function runDueJobs(deps: Deps, holder: string, limit = 20): Promise<number> {
  const now = nowIso(deps);
  const due = await deps.db.tx(async () => {
      const rows = await deps.db.all<{ id: number; kind: string; payload: string; attempts: number }>(
            "SELECT id, kind, payload, attempts FROM jobs WHERE status = 'queued' AND run_at <= ? ORDER BY run_at, id LIMIT ?", now, limit,
          );
      for (const r of rows) await deps.db.run("UPDATE jobs SET status = 'running', locked_by = ?, locked_until = ? WHERE id = ?", holder, new Date(Date.parse(now) + 120_000).toISOString(), r.id);
      return rows;
    });
  for (const j of due) {
    const h = handlers.get(j.kind);
    try {
      if (!h) throw new Error(`no handler for ${j.kind}`);
      await h(deps, JSON.parse(j.payload));
      await deps.db.run("UPDATE jobs SET status = 'done', attempts = attempts + 1, locked_by = NULL WHERE id = ?", j.id);
    } catch (e) {
      const attempts = j.attempts + 1;
      const failed = attempts >= 5;
      const retryAt = new Date(deps.clock().getTime() + 2 ** attempts * 30_000).toISOString();
      await deps.db.run('UPDATE jobs SET status = ?, attempts = ?, last_error = ?, run_at = ?, locked_by = NULL WHERE id = ?', failed ? 'failed' : 'queued', attempts, String((e as Error).message).slice(0, 300), retryAt, j.id);
    }
  }
  return due.length;
}

/** Returns jobs this holder was running to the queue (graceful stop). */
export async function requeueMine(deps: Deps, holder: string): Promise<void> {
  await deps.db.run("UPDATE jobs SET status = 'queued', locked_by = NULL WHERE status = 'running' AND locked_by = ?", holder);
}
