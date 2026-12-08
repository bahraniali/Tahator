/**
 * Linking Bale (decision 0029): a signed-in person asks for an eight-digit code, sends it to the company's Bale bot, and from then on
 * alerts also go to that chat. The worker reads the bot's new messages and matches codes.
 *
 * Rules: a code lives 15 minutes and is stored only as a hash; a chat that sends five wrong codes in an hour is ignored for that hour;
 *        the confirmation and every later message carry no code, password or sealed value; unlinking is one tap.
 * Never: logs or audits a code or a chat's text; links a chat to an inactive account.
 */
import { randomInt } from 'node:crypto';
import { audit, nowIso, type Actor, type Deps } from '../context.ts';
import { sha256 } from '../../lib/crypto.ts';
import { registerScheduler } from '../../worker/worker.ts';
import { log } from '../../lib/log.ts';

const CODE_MINUTES = 15;
const MAX_WRONG_PER_HOUR = 5;
const OFFSET_KEY = 'bale.offset';

const digits = (s: string) => s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '');

/** Whether this person is linked, and the bot to write to. */
export async function baleStatus(deps: Deps, actor: Actor) {
  const u = await deps.db.q.selectFrom('users').select('bale_chat_id').where('id', '=', actor.userId).executeTakeFirstOrThrow();
  const pending = await deps.db.q.selectFrom('bale_links').select('expires_at').where('user_id', '=', actor.userId).where('expires_at', '>', nowIso(deps)).executeTakeFirst();
  return { linked: !!u.bale_chat_id, waiting: !!pending, expiresAt: pending?.expires_at ?? null, bot: process.env.BALE_BOT_USERNAME?.replace(/^@/, '') || null, canPoll: !!deps.notifier.updates };
}

/** A new code for this person (any older one stops working). The code is returned once and kept only as a hash. */
export async function startLink(deps: Deps, actor: Actor): Promise<{ code: string; expiresAt: string }> {
  const code = String(randomInt(10_000_000, 100_000_000));
  const expiresAt = new Date(deps.clock().getTime() + CODE_MINUTES * 60_000).toISOString();
  await deps.db.q.insertInto('bale_links').values({ user_id: actor.userId, code_hash: sha256(code), expires_at: expiresAt, created_at: nowIso(deps) })
    .onDuplicateKeyUpdate({ code_hash: sha256(code), expires_at: expiresAt, created_at: nowIso(deps) }).execute();
  await audit(deps, actor, 'bale.link_start', 'user', actor.userId);
  return { code, expiresAt };
}

/** Stops sending to Bale for this person. */
export async function unlink(deps: Deps, actor: Actor): Promise<void> {
  await deps.db.q.updateTable('users').set({ bale_chat_id: null }).where('id', '=', actor.userId).execute();
  await deps.db.q.deleteFrom('bale_links').where('user_id', '=', actor.userId).execute();
  await audit(deps, actor, 'bale.unlink', 'user', actor.userId);
}

/** One message to the bot: a matching code links the chat; returns true when it linked. */
export async function linkFromMessage(deps: Deps, chatId: string, text: string): Promise<boolean> {
  if (!chatId) return false;
  const code = digits(text);
  if (code.length !== 8) return false;
  const hourAgo = new Date(deps.clock().getTime() - 3_600_000).toISOString();
  const tries = await deps.db.q.selectFrom('bale_link_tries').select('id').where('chat_id', '=', chatId).where('at', '>', hourAgo).execute();
  if (tries.length >= MAX_WRONG_PER_HOUR) return false;
  const row = await deps.db.q.selectFrom('bale_links as l').innerJoin('users as u', 'u.id', 'l.user_id').select(['l.user_id', 'u.display_name'])
    .where('l.code_hash', '=', sha256(code)).where('l.expires_at', '>', nowIso(deps)).where('u.active', '=', 1).executeTakeFirst();
  if (!row) {
    await deps.db.q.insertInto('bale_link_tries').values({ chat_id: chatId, at: nowIso(deps) }).execute();
    return false;
  }
  await deps.db.q.updateTable('users').set({ bale_chat_id: chatId }).where('id', '=', row.user_id).execute();
  await deps.db.q.deleteFrom('bale_links').where('user_id', '=', row.user_id).execute();
  await audit(deps, null, 'bale.linked', 'user', row.user_id);
  try { await deps.notifier.send({ chatId, text: `${row.display_name}، اتصال بله برقرار شد. هشدارهای سامانه از این پس اینجا هم می‌آید.` }); } catch { /* the link holds even if the thank-you fails */ }
  return true;
}

/** Worker check: reads the bot's new messages (when the messenger can be polled) and links matching codes. */
export async function pollBale(deps: Deps): Promise<number> {
  if (!deps.notifier.updates) return 0;
  const pending = await deps.db.q.selectFrom('bale_links').select('user_id').where('expires_at', '>', nowIso(deps)).limit(1).executeTakeFirst();
  if (!pending) return 0;
  const row = await deps.db.q.selectFrom('app_settings').select('v').where('k', '=', OFFSET_KEY).executeTakeFirst();
  const offset = Number(row?.v ?? 0) || 0;
  let updates: { updateId: number; chatId: string; text: string }[];
  try { updates = await deps.notifier.updates(offset); } catch (e) { log('warn', 'bale_updates_failed', { error: (e as Error).message }); return 0; }
  let n = 0;
  for (const u of updates) if (await linkFromMessage(deps, u.chatId, u.text)) n++;
  const next = updates.reduce((m, u) => Math.max(m, u.updateId + 1), offset);
  if (next !== offset) {
    await deps.db.q.insertInto('app_settings').values({ k: OFFSET_KEY, v: String(next), updated_at: nowIso(deps), updated_by: null })
      .onDuplicateKeyUpdate({ v: String(next), updated_at: nowIso(deps) }).execute();
  }
  return n;
}

registerScheduler(pollBale);
