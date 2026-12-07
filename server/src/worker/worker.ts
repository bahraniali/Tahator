/**
 * The background worker loop: holds the leader lock, runs scheduled checks (deadline alerts), then runs due jobs.
 *
 * Rules: only the lock holder runs scheduled checks, so during a blue-green switch no alert goes out twice;
 * stop() returns running jobs to the queue.
 * Never: blocks the web server's event loop with long work.
 */
import { randomUUID } from 'node:crypto';
import type { Deps } from '../domain/context.ts';
import { acquireLeader, registerJob, releaseLeader, requeueMine, runDueJobs } from './jobs.ts';
import { log } from '../lib/log.ts';

export type Scheduler = (deps: Deps) => Promise<unknown>;
const schedulers: Scheduler[] = [];

/** Modules add periodic checks (for example obligation deadlines). */
export function registerScheduler(s: Scheduler): void {
  schedulers.push(s);
}

registerJob('notify.bale', async (deps, p) => {
  await deps.notifier.send({ chatId: String(p.chatId), text: String(p.text) });
});

/** One tick: scheduled checks then due jobs, only when holding the lock. Exposed for tests. */
export async function tick(deps: Deps, holder: string): Promise<boolean> {
  if (!(await acquireLeader(deps, 'worker', holder))) return false;
  for (const s of schedulers) {
    try {
      await s(deps);
    } catch (e) {
      log('error', 'scheduler_failed', { error: (e as Error).message });
    }
  }
  await runDueJobs(deps, holder);
  return true;
}

export function startWorker(deps: Deps, intervalMs = 15_000) {
  const holder = `${process.pid}-${randomUUID().slice(0, 8)}`;
  let stopping = false;
  let running: Promise<unknown> = Promise.resolve();
  const timer = setInterval(() => {
    if (stopping) return;
    running = tick(deps, holder).catch((e) => log('error', 'worker_tick_failed', { error: (e as Error).message }));
  }, intervalMs);
  return {
    async stop() {
      stopping = true;
      clearInterval(timer);
      await running;
      await requeueMine(deps, holder);
      await releaseLeader(deps, 'worker', holder);
    },
  };
}
