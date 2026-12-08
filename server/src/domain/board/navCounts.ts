/**
 * The small numbers on the menu: how many things wait for this person in «امروز», in new requests and in evidence to approve.
 *
 * Rules: a count is the length of the same list the page shows (so the badge and the page never disagree); a place the person
 * cannot open has no count; a party sees no staff counts (only its unread notices).
 * Never: counts rows of another party; returns anything but numbers.
 */
import { can, type Actor, type Deps } from '../context.ts';
import { todayInbox } from './inbox.ts';
import { myInspections } from '../execution/obligations.ts';
import { unreadCount } from '../notifications/notifications.ts';

export interface NavCounts { today?: number; requests?: number; review?: number; notifications?: number }

export async function navCounts(deps: Deps, actor: Actor): Promise<NavCounts> {
  const notifications = await unreadCount(deps, actor);
  if (actor.kind !== 'staff') return { notifications };
  const out: NavCounts = { today: (await todayInbox(deps, actor)).length, notifications };
  if (can(actor, 'cases.read')) {
    const r = await deps.db.q.selectFrom('requests').select((eb) => eb.fn.countAll<number>().as('n')).where('status', '=', 'new').executeTakeFirstOrThrow();
    out.requests = Number(r.n);
  }
  if (can(actor, 'obligations.review')) out.review = (await myInspections(deps, actor)).filter((o) => o.canReview).length;
  return out;
}
