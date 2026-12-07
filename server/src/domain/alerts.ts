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
export async function alert(deps: Deps, orgId: number, to: { partyId?: number; role?: string; userId?: number }, title: string, body: string, link: string, dedupeKey: string): Promise<void> {
  const users = new Map<number, string | null>();
  if (to.userId) {
    const u = await deps.db.get<{ id: number; bale_chat_id: string | null }>('SELECT id, bale_chat_id FROM users WHERE id = ? AND org_id = ? AND active = 1', to.userId, orgId);
    if (u) users.set(u.id, u.bale_chat_id);
  }
  if (to.partyId) {
    await notify(deps, orgId, { partyId: to.partyId }, title, body, link);
    for (const u of (await deps.db.all<{ id: number; bale_chat_id: string | null }>("SELECT id, bale_chat_id FROM users WHERE org_id = ? AND party_id = ? AND kind = 'party' AND active = 1", orgId, to.partyId))) {
      if (u.bale_chat_id) await enqueue(deps, orgId, 'notify.bale', { chatId: u.bale_chat_id, text: `${title}\n${body}` }, { dedupeKey: `${dedupeKey}:u${u.id}` });
    }
  }
  if (to.role) {
    for (const u of (await deps.db.all<{ id: number; bale_chat_id: string | null }>(
          "SELECT DISTINCT u.id, u.bale_chat_id FROM users u JOIN user_roles r ON r.user_id = u.id WHERE u.org_id = ? AND u.active = 1 AND u.kind = 'staff' AND r.role IN (?, 'admin')", orgId, to.role,
        ))) users.set(u.id, u.bale_chat_id);
  }
  for (const [id, chat] of users) {
    await notify(deps, orgId, { userId: id }, title, body, link);
    if (chat) await enqueue(deps, orgId, 'notify.bale', { chatId: chat, text: `${title}\n${body}` }, { dedupeKey: `${dedupeKey}:u${id}` });
  }
}
