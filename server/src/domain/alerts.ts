/**
 * Alerts: one in-app notification per person plus a Bale message through the job queue for people who linked Bale.
 *
 * Rules: every alert has a de-duplication key, so a retried check never sends the same message twice;
 * message text is plain Persian with a link, never a code, password or sealed value.
 * Never: calls the messenger directly from a request (the worker sends).
 */
import { notify, type Deps } from './context.ts';
import { enqueue } from '../worker/jobs.ts';

/** Sends to the users of a party (portal users) and/or staff holding a role. */
export async function alert(deps: Deps, to: { partyId?: number; role?: string; userId?: number }, title: string, body: string, link: string, dedupeKey: string): Promise<void> {
  const q = deps.db.q;
  const users = new Map<number, string | null>();
  if (to.userId) {
    const u = await q.selectFrom('users').select(['id', 'bale_chat_id']).where('id', '=', to.userId).where('active', '=', 1).executeTakeFirst();
    if (u) users.set(u.id, u.bale_chat_id);
  }
  if (to.partyId) {
    await notify(deps, { partyId: to.partyId }, title, body, link);
    const partyUsers = await q.selectFrom('users').select(['id', 'bale_chat_id']).where('party_id', '=', to.partyId).where('kind', '=', 'party').where('active', '=', 1).execute();
    for (const u of partyUsers) {
      if (u.bale_chat_id) await enqueue(deps, 'notify.bale', { chatId: u.bale_chat_id, text: `${title}\n${body}` }, { dedupeKey: `${dedupeKey}:u${u.id}` });
    }
  }
  if (to.role) {
    const staff = await q.selectFrom('users as u').innerJoin('user_roles as r', 'r.user_id', 'u.id').select(['u.id', 'u.bale_chat_id']).distinct()
      .where('u.active', '=', 1).where('u.kind', '=', 'staff').where('r.role', 'in', [to.role, 'admin']).execute();
    for (const u of staff) users.set(u.id, u.bale_chat_id);
  }
  for (const [id, chat] of users) {
    await notify(deps, { userId: id }, title, body, link);
    if (chat) await enqueue(deps, 'notify.bale', { chatId: chat, text: `${title}\n${body}` }, { dedupeKey: `${dedupeKey}:u${id}` });
  }
}
