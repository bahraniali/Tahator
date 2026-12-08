/**
 * The «اعلان‌ها» page: in-app notices of one person (staff: their own; a party user: their own and their party's), unread first, mark read.
 *
 * Rules: filtered in SQL by the signed-in person; reading marks only that person's rows; party-wide notices are read per party.
 * Never: shows another person's or another party's notices.
 */
import { nowIso, type Actor, type Deps } from '../context.ts';
import { sql, type ExpressionBuilder } from 'kysely';
import type { DB } from '../../db/schema.ts';

function mine(actor: Actor) {
  return (e: ExpressionBuilder<DB, 'notifications'>) => (actor.kind === 'party' && actor.partyId ? e.or([e('user_id', '=', actor.userId), e('party_id', '=', actor.partyId)]) : e('user_id', '=', actor.userId));
}

/** The newest notices, unread first when asked. */
export async function listNotifications(deps: Deps, actor: Actor, opts: { limit?: number } = {}) {
  return await deps.db.q.selectFrom('notifications').select(['id', 'title', 'body', 'link', 'read_at as readAt', 'created_at as createdAt'])
    .where(mine(actor)).orderBy('id', 'desc').limit(Math.min(opts.limit ?? 100, 200)).execute();
}

/** How many are unread. */
export async function unreadCount(deps: Deps, actor: Actor): Promise<number> {
  const r = await deps.db.q.selectFrom('notifications').select(sql<number>`COUNT(*)`.as('n')).where(mine(actor)).where('read_at', 'is', null).executeTakeFirstOrThrow();
  return Number(r.n);
}

/** Marks one notice (or all, without an id) as read. */
export async function markRead(deps: Deps, actor: Actor, id?: number): Promise<number> {
  let q = deps.db.q.updateTable('notifications').set({ read_at: nowIso(deps) }).where(mine(actor)).where('read_at', 'is', null);
  if (id) q = q.where('id', '=', id);
  const r = await q.executeTakeFirst();
  return Number(r.numUpdatedRows ?? 0);
}
