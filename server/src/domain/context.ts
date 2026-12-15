/**
 * The shared context every domain function receives: dependencies, the acting person, permissions and audit.
 *
 * Rules: every surface (staff pages, party portal, inspector page) calls the same domain function with an Actor;
 * permissions and party scope are checked here, never only in the UI.
 * Never: shows a party another party's rows; writes audit data that contains a secret.
 */
import type { Db } from '../db/db.ts';
import type { AppKeys } from '../lib/crypto.ts';
import { Forbidden } from '../lib/errors.ts';
import { todayTehran } from '../../../shared/time.ts';

export type StaffRole = 'admin' | 'broker' | 'intake' | 'risk' | 'appraiser' | 'committee' | 'commercial' | 'legal' | 'finance' | 'inspector' | 'viewer';
export type Role = StaffRole | 'party';

export type Permission =
  | 'users.manage' | 'parties.read' | 'parties.write' | 'sealed.read' | 'projects.write' | 'catalog.write'
  | 'requests.write' | 'cases.read' | 'cases.write' | 'tasks.write' | 'deals.write' | 'valuation.write'
  | 'qualification.write' | 'committee.decide' | 'contracts.write' | 'ledger.read' | 'ledger.write'
  | 'guarantees.write' | 'obligations.review' | 'evidence.write' | 'disputes.write' | 'offers.write'
  | 'liquidity.write' | 'investors.write' | 'reports.read' | 'documents.read' | 'system.update' | 'settings.write' | 'prices.write' | 'purchases.approve';

/** Which permissions each staff role carries. Admin carries all of them. */
export const ROLE_PERMISSIONS: Record<StaffRole, Permission[]> = {
  admin: [],
  // the case expert moves every step of an agreement forward by itself (decision 0041): terms, contract, guarantees, delivery
  broker: ['parties.read', 'parties.write', 'projects.write', 'catalog.write', 'requests.write', 'cases.read', 'cases.write', 'tasks.write', 'deals.write', 'offers.write', 'documents.read', 'reports.read',
    'valuation.write', 'guarantees.write', 'obligations.review', 'evidence.write'],
  /** «کارشناس پذیرش» (0030): takes a builder's request — builder, project, need cards — and chooses the case experts; no deals or money. */
  intake: ['parties.read', 'parties.write', 'projects.write', 'requests.write', 'cases.read', 'cases.write', 'tasks.write', 'documents.read'],
  risk: ['parties.read', 'sealed.read', 'qualification.write', 'cases.read', 'tasks.write', 'documents.read'],
  appraiser: ['parties.read', 'valuation.write', 'cases.read', 'tasks.write', 'documents.read'],
  /** «مدیر بازرگانی» (0037): approves cash purchases below the committee limit; follows the needs and offers. */
  commercial: ['parties.read', 'purchases.approve', 'cases.read', 'tasks.write', 'reports.read', 'documents.read'],
  committee: ['parties.read', 'committee.decide', 'cases.read', 'tasks.write', 'ledger.read', 'reports.read', 'documents.read'],
  legal: ['parties.read', 'sealed.read', 'contracts.write', 'evidence.write', 'obligations.review', 'disputes.write', 'cases.read', 'cases.write', 'tasks.write', 'guarantees.write', 'documents.read'],
  finance: ['parties.read', 'sealed.read', 'ledger.read', 'ledger.write', 'guarantees.write', 'obligations.review', 'evidence.write', 'investors.write', 'liquidity.write', 'prices.write', 'cases.read', 'tasks.write', 'reports.read', 'documents.read'],
  inspector: ['cases.read', 'obligations.review', 'evidence.write', 'tasks.write', 'documents.read'],
  /** The managing director or a partner who follows everything and changes nothing (decision 0017). */
  viewer: ['parties.read', 'cases.read', 'ledger.read', 'reports.read', 'documents.read'],
};

/** Permissions shown with a warning on the roles page (private data, money, the system). */
export const SENSITIVE_PERMISSIONS: Permission[] = ['sealed.read', 'ledger.write', 'liquidity.write', 'investors.write', 'prices.write', 'users.manage', 'system.update', 'settings.write'];

/** Admin-only permissions (no other role carries them): managing users, software updates and company settings such as the main colour. */
export const ALL_PERMISSIONS: Permission[] = [...new Set(Object.values(ROLE_PERMISSIONS).flat()), 'users.manage', 'system.update', 'settings.write'];

/** Who is acting. Party actors (builders, suppliers) only ever see their own cases. */
export interface Actor {
  userId: number;
  kind: 'staff' | 'party';
  roles: Role[];
  partyId: number | null;
  name: string;
  /** The permissions resolved from the roles table at sign-in (decision 0024); when absent, the ready roles' defaults apply. */
  permissions?: Permission[];
  /** The names of the person's own roles, for the menu («حقوقی ارشد»); absent for ready roles only (labels come from the glossary). */
  roleNames?: string[];
  /** The switchable parts that are on (decision 0037), read with the session; absent for party actors. */
  features?: string[];
  /** A party actor's roles (builder, supplier…), read with the session: they shape the portal menu (decision 0048). */
  partyRoles?: string[];
}

/** A notification channel (the owner reads Bale); tests use a fake. */
export interface Notifier {
  send(msg: { chatId: string; text: string }): Promise<void>;
  /** New messages sent to the bot after an update id (for linking a chat); absent when the messenger cannot be polled. */
  updates?(offset: number): Promise<{ updateId: number; chatId: string; text: string }[]>;
}

/** Everything a domain function needs besides its arguments. */
export interface Deps {
  db: Db;
  keys: AppKeys;
  dataDir: string;
  clock: () => Date;
  notifier: Notifier;
  /** Where the web app drops update requests and uploaded releases for the server's updater (UPDATE_DIR; decision 0012). */
  updateDir?: string;
  /** Outbound HTTP for the map service (Neshan); tests pass a fake, production uses the global fetch. */
  fetch?: typeof fetch;
}

/** True when the actor holds the permission. */
export function can(actor: Actor, perm: Permission): boolean {
  if (actor.kind !== 'staff') return false;
  if (actor.roles.includes('admin')) return true;
  if (actor.permissions) return actor.permissions.includes(perm);
  return actor.roles.some((r) => r !== 'party' && !!ROLE_PERMISSIONS[r as StaffRole]?.includes(perm));
}

/**
 * Records a step that belongs to a party (its signature, its answer, its delivery report) when the party works by phone or in person
 * (decision 0039): legal with contracts.write, or the case expert with deals.write.
 */
export function canActForParty(actor: Actor): boolean {
  return can(actor, 'contracts.write') || can(actor, 'deals.write');
}

/** Throws Forbidden unless the actor holds the permission. */
export function requirePerm(actor: Actor, perm: Permission): void {
  if (!can(actor, perm)) throw new Forbidden();
}

/** Throws Forbidden unless the actor is a staff member. */
export function requireStaff(actor: Actor): void {
  if (actor.kind !== 'staff') throw new Forbidden();
}

export function nowIso(deps: Deps): string {
  return deps.clock().toISOString();
}

export function today(deps: Deps): string {
  return todayTehran(deps.clock());
}

/** Appends one audit row. meta must never contain secrets or sealed plaintext. */
export async function audit(deps: Deps, actor: Actor | null, action: string, entity: string, entityId: number | null, meta?: Record<string, unknown>): Promise<void> {
  await deps.db.q.insertInto('audit_log').values({
    actor_user_id: actor?.userId ?? null, action, entity, entity_id: entityId, meta: meta ? JSON.stringify(meta) : null, at: nowIso(deps),
  }).execute();
}

/** Adds an in-app notification for a staff user or a party; delivery to Bale goes through the job queue. */
export async function notify(deps: Deps, to: { userId?: number; partyId?: number }, title: string, body: string, link?: string): Promise<void> {
  await deps.db.q.insertInto('notifications').values({
    user_id: to.userId ?? null, party_id: to.partyId ?? null, title, body, link: link ?? null, created_at: nowIso(deps),
  }).execute();
}
