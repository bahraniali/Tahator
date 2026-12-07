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
export async function enqueue(deps: Deps, kind: string, payload: Record<string, unknown>, opts: { dedupeKey?: string; runAt?: string } = {}): Promise<boolean> {
  const r = await deps.db.q.insertInto('jobs').ignore().values({
    kind, payload: JSON.stringify(payload), dedupe_key: opts.dedupeKey ?? null, run_at: opts.runAt ?? nowIso(deps), created_at: nowIso(deps),
  }).executeTakeFirst();
  return Number(r.numInsertedOrUpdatedRows ?? 0) > 0;
}

/** Takes or renews the named leader lease; true when this holder owns it for the next ttl. A lease row (not GET_LOCK) survives pooled connections. */
export async function acquireLeader(deps: Deps, name: string, holder: string, ttlMs = 60_000): Promise<boolean> {
  const now = deps.clock();
  const exp = new Date(now.getTime() + ttlMs).toISOString();
  return deps.db.tx(async () => {
    const cur = await deps.db.q.selectFrom('leader_locks').select(['holder', 'expires_at']).where('name', '=', name).forUpdate().executeTakeFirst();
    if (cur && cur.holder !== holder && Date.parse(cur.expires_at) > now.getTime()) return false;
    await deps.db.q.insertInto('leader_locks').values({ name, holder, expires_at: exp })
      .onDuplicateKeyUpdate({ holder, expires_at: exp }).execute();
    return true;
  });
}

/** Releases the leader lock if held. */
export async function releaseLeader(deps: Deps, name: string, holder: string): Promise<void> {
  await deps.db.q.deleteFrom('leader_locks').where('name', '=', name).where('holder', '=', holder).execute();
}

/** Claims and runs due jobs; returns how many ran. */
export async function runDueJobs(deps: Deps, holder: string, limit = 20): Promise<number> {
  const now = nowIso(deps);
  const due = await deps.db.tx(async () => {
    const rows = await deps.db.q.selectFrom('jobs').select(['id', 'kind', 'payload', 'attempts'])
      .where('status', '=', 'queued').where('run_at', '<=', now).orderBy('run_at').orderBy('id').limit(limit).forUpdate().execute();
    if (rows.length) {
      await deps.db.q.updateTable('jobs').set({ status: 'running', locked_by: holder, locked_until: new Date(Date.parse(now) + 120_000).toISOString() })
        .where('id', 'in', rows.map((r) => r.id)).execute();
    }
    return rows;
  });
  for (const j of due) {
    const h = handlers.get(j.kind);
    try {
      if (!h) throw new Error(`no handler for ${j.kind}`);
      await h(deps, JSON.parse(j.payload));
      await deps.db.q.updateTable('jobs').set((eb) => ({ status: 'done', attempts: eb('attempts', '+', 1), locked_by: null })).where('id', '=', j.id).execute();
    } catch (e) {
      const attempts = j.attempts + 1;
      const failed = attempts >= 5;
      const retryAt = new Date(deps.clock().getTime() + 2 ** attempts * 30_000).toISOString();
      await deps.db.q.updateTable('jobs').set({ status: failed ? 'failed' : 'queued', attempts, last_error: String((e as Error).message).slice(0, 300), run_at: retryAt, locked_by: null })
        .where('id', '=', j.id).execute();
    }
  }
  return due.length;
}

/** Returns jobs this holder was running to the queue (graceful stop). */
export async function requeueMine(deps: Deps, holder: string): Promise<void> {
  await deps.db.q.updateTable('jobs').set({ status: 'queued', locked_by: null }).where('status', '=', 'running').where('locked_by', '=', holder).execute();
}
