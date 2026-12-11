/**
 * «کارهای من»: the ready-made list of what each person should do next, ordered by urgency, each with a «because» (decision 0037).
 * Nothing here is a stored task: every item is computed from the records (needs, offers, agreements, obligations, disputes, free todos).
 *
 * Rules: each module that owns a record adds its own items through a provider; each item says why it is there and links to the page
 * where it is done; an item is for the person who can do it (their role, or they are the account owner of the need or agreement);
 * an item someone else must do appears for the owner under «منتظر دیگران», never as their own work.
 * Never: stores a task list per stage; shows items of agreements that are closed.
 */
import type { Actor, Deps } from '../context.ts';
import { requireStaff } from '../context.ts';
import { daysBetween } from '../../../../shared/time.ts';

export interface InboxItem { kind: string; title: string; because: string; link: string; dueDay: string | null; urgency: number; waiting?: boolean }
export type InboxProvider = (deps: Deps, actor: Actor) => Promise<InboxItem[]>;
const providers: InboxProvider[] = [];

/** Other modules (needs, agreements, obligations, disputes, liquidity) add their own items. */
export function registerInboxProvider(p: InboxProvider): void {
  providers.push(p);
}

/** 0 late, 1 due within two days, 2 later, 3 no day. */
export function urgencyOf(day: string | null, todayDay: string): number {
  if (!day) return 3;
  const d = daysBetween(todayDay, day);
  return d < 0 ? 0 : d <= 2 ? 1 : 2;
}

/** Builds the list for a staff member: what to do now, then what they are waiting on. */
export async function todayInbox(deps: Deps, actor: Actor): Promise<InboxItem[]> {
  requireStaff(actor);
  const items: InboxItem[] = [];
  for (const p of providers) items.push(...(await p(deps, actor)));
  return items.sort((a, b) => Number(!!a.waiting) - Number(!!b.waiting) || a.urgency - b.urgency || (a.dueDay ?? '9').localeCompare(b.dueDay ?? '9'));
}
