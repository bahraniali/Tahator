/**
 * The «today» list: the ready-made list of what each person should do now, ordered by urgency, each with a «because».
 *
 * Rules: the list is built from records (tasks, obligations, disputes), never from a filter the person builds;
 * each item says why it is there and links to the page where it is done.
 * Never: shows tasks of cases that are closed or on hold.
 */
import type { Actor, Deps } from '../context.ts';
import { requireStaff, today } from '../context.ts';
import { daysBetween } from '../../../../shared/time.ts';
import { sql } from 'kysely';

export interface InboxItem { kind: string; title: string; because: string; link: string; dueDay: string | null; urgency: number }
export type InboxProvider = (deps: Deps, actor: Actor) => Promise<InboxItem[]>;
const providers: InboxProvider[] = [];

/** Other modules (obligations, disputes, liquidity) add their own items. */
export function registerInboxProvider(p: InboxProvider): void {
  providers.push(p);
}

function urgencyOf(day: string | null, todayDay: string): number {
  if (!day) return 3;
  const d = daysBetween(todayDay, day);
  return d < 0 ? 0 : d <= 2 ? 1 : 2;
}

/** Builds the today list for a staff member. */
export async function todayInbox(deps: Deps, actor: Actor): Promise<InboxItem[]> {
  requireStaff(actor);
  const t = today(deps);
  const admin = actor.roles.includes('admin');
  const roles = actor.roles.filter((r) => r !== 'party');
  let q = deps.db.q.selectFrom('case_tasks as t')
    .innerJoin('cases as c', (j) => j.onRef('c.id', '=', 't.case_id').onRef('c.stage_key', '=', 't.stage_key'))
    .select(['t.id', 't.title', 't.state', 't.due_day', 't.blocked_reason', 't.case_id', 'c.number', 'c.title as case_title', 't.doer_user_id', 't.role'])
    .where('c.status', '=', 'active').where('c.on_hold', '=', 0).where('t.state', 'not in', ['done', 'skipped']);
  if (!admin) q = q.where((eb) => eb.or([...(roles.length ? [eb('t.role', 'in', roles)] : []), eb('t.assignee_user_id', '=', actor.userId)]));
  const tasks = await q.orderBy(sql`t.due_day IS NULL`).orderBy('t.due_day').orderBy('t.id').limit(200).execute();
  const items: InboxItem[] = tasks
    .filter((x) => !(x.state === 'review' && x.doer_user_id === actor.userId))
    .map((x) => ({
      kind: 'task', title: `${x.title} — ${x.number}`, link: `/cases/${x.case_id}`, dueDay: x.due_day,
      because: x.state === 'blocked' ? `منتظر: ${x.blocked_reason}` : x.state === 'review' ? 'کسی آن را انجام داده و بازبینی شما لازم است' : x.due_day && x.due_day < t ? 'مهلتش گذشته است' : `کار مرحله فعلی پرونده «${x.case_title}» است`,
      urgency: x.state === 'review' ? 1 : urgencyOf(x.due_day, t),
    }));
  for (const p of providers) items.push(...(await p(deps, actor)));
  return items.sort((a, b) => a.urgency - b.urgency || (a.dueDay ?? '9').localeCompare(b.dueDay ?? '9'));
}
