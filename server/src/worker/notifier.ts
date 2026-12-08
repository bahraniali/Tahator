/**
 * Sends messages to the Bale messenger (the owner's chosen messenger) through its bot API.
 *
 * Rules: the bot token comes only from the environment; without it nothing is sent and the start log says so plainly.
 * Never: logs the token or the message text.
 */
import type { Notifier } from '../domain/context.ts';
import { log } from '../lib/log.ts';

/** Bale bot notifier (send and getUpdates). Tested only with a fake; the real calls are untested in this build environment. */
export class BaleNotifier implements Notifier {
  constructor(private readonly token: string) {}
  async send(msg: { chatId: string; text: string }): Promise<void> {
    const r = await fetch(`https://tapi.bale.ai/bot${this.token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: msg.chatId, text: msg.text }), signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`bale ${r.status}`);
  }
  /** Messages people sent to the bot (getUpdates, no long wait); only the chat id and the text are kept. */
  async updates(offset: number): Promise<{ updateId: number; chatId: string; text: string }[]> {
    const r = await fetch(`https://tapi.bale.ai/bot${this.token}/getUpdates`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offset, timeout: 0, limit: 50 }), signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`bale ${r.status}`);
    const j = (await r.json()) as { ok?: boolean; result?: { update_id: number; message?: { chat?: { id?: number | string }; text?: string } }[] };
    return (j.result ?? []).map((u) => ({ updateId: u.update_id, chatId: String(u.message?.chat?.id ?? ''), text: String(u.message?.text ?? '') }));
  }
}

/** A notifier that drops messages, used when no token is configured. */
export class NoNotifier implements Notifier {
  async send(): Promise<void> {
    throw new Error('no messenger token configured');
  }
}

export function notifierFromEnv(): Notifier {
  const token = process.env.BALE_BOT_TOKEN;
  if (!token) {
    log('warn', 'no_messenger', { note: 'BALE_BOT_TOKEN is empty: alerts reach nobody until it is set' });
    return new NoNotifier();
  }
  return new BaleNotifier(token);
}
