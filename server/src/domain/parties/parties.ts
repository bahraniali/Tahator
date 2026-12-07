/**
 * People and companies that take part in deals (builders, suppliers, service providers, landowners, investors, buyers).
 *
 * Rules: national id and bank account are sealed (AES-256-GCM) and searchable only by exact value through a blind index;
 * opening a sealed value needs the sealed.read permission and writes an audit row.
 * Never: returns sealed plaintext in a list; lets a party actor read another party.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { blindIndex, seal, unseal, toLatinDigits } from '../../lib/crypto.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

export type PartyRole = 'builder' | 'supplier' | 'service_provider' | 'landowner' | 'investor' | 'buyer';
export const PARTY_ROLES: PartyRole[] = ['builder', 'supplier', 'service_provider', 'landowner', 'investor', 'buyer'];

export interface PartyInput {
  kind: 'person' | 'company';
  name: string;
  nationalId?: string;
  phone?: string;
  bankAccount?: string;
  city?: string;
  notes?: string;
  roles: PartyRole[];
}

interface PartyRow { id: number; kind: string; name: string; national_id_sealed: string | null; bank_account_sealed: string | null; phone: string | null; city: string | null; notes: string | null; is_platform: number; created_at: string }

/** Checks an Iranian national id (10 digits with check digit) or a company national id (11 digits). */
export function validNationalId(raw: string, kind: 'person' | 'company'): boolean {
  const v = toLatinDigits(raw).replace(/\D/g, '');
  if (kind === 'company') return /^\d{11}$/.test(v);
  if (!/^\d{10}$/.test(v) || /^(\d)\1{9}$/.test(v)) return false;
  const sum = [...v.slice(0, 9)].reduce((s, d, i) => s + Number(d) * (10 - i), 0) % 11;
  const check = Number(v[9]);
  return sum < 2 ? check === sum : check === 11 - sum;
}

/** Registers a party with its roles; refuses a second party with the same national id. */
export async function createParty(deps: Deps, actor: Actor, input: PartyInput): Promise<number> {
  requirePerm(actor, 'parties.write');
  ensure(input.name.trim().length >= 2, 'نام را کامل بنویسید.', 'name');
  ensure(input.roles.length > 0 && input.roles.every((r) => PARTY_ROLES.includes(r)), 'دست‌کم یک نقش انتخاب کنید.', 'roles');
  let nid: string | null = null;
  let nidIndex: string | null = null;
  if (input.nationalId?.trim()) {
    ensure(validNationalId(input.nationalId, input.kind), input.kind === 'person' ? 'کد ملی درست نیست؛ ۱۰ رقم را دوباره بررسی کنید.' : 'شناسه ملی شرکت ۱۱ رقم است.', 'nationalId');
    nidIndex = blindIndex(deps.keys, input.nationalId);
    ensure(!(await deps.db.q.selectFrom('parties').select('id').where('national_id_index', '=', nidIndex).executeTakeFirst()), 'این کد ملی قبلاً ثبت شده است؛ همان طرف را باز کنید.', 'nationalId');
    nid = seal(deps.keys, toLatinDigits(input.nationalId).replace(/\D/g, ''));
  }
  const bank = input.bankAccount?.trim() ? seal(deps.keys, toLatinDigits(input.bankAccount.trim())) : null;
  return deps.db.tx(async () => {
    const id = idOf(await deps.db.q.insertInto('parties').values({
      kind: input.kind, name: input.name.trim(), national_id_sealed: nid, national_id_index: nidIndex, phone: input.phone?.trim() || null,
      bank_account_sealed: bank, city: input.city?.trim() || null, notes: input.notes?.trim() || null, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await deps.db.q.insertInto('party_roles').values([...new Set(input.roles)].map((role) => ({ party_id: id, role }))).execute();
    await audit(deps, actor, 'party.create', 'party', id);
    return id;
  });
}

/** The parties table with each party's roles joined into one comma list. */
function partiesWithRoles(deps: Deps) {
  return deps.db.q.selectFrom('parties as p').selectAll('p')
    .select(sql<string | null>`(SELECT GROUP_CONCAT(r.role) FROM party_roles r WHERE r.party_id = p.id)`.as('roles'));
}

/** Lists parties, optionally by role or search text; sealed fields only show whether they are filled. */
export async function listParties(deps: Deps, actor: Actor, filter: { role?: string; q?: string } = {}) {
  requirePerm(actor, 'parties.read');
  let query = partiesWithRoles(deps);
  if (filter.role) query = query.where((eb) => eb.exists(eb.selectFrom('party_roles as r').select('r.party_id').whereRef('r.party_id', '=', 'p.id').where('r.role', '=', filter.role!)));
  if (filter.q) query = query.where('p.name', 'like', `%${filter.q}%`);
  const rows = await query.orderBy('p.name').limit(500).execute();
  return rows.map((r) => partyDto(r));
}

/** Finds a party by exact national id through the blind index. */
export async function findByNationalId(deps: Deps, actor: Actor, nationalId: string): Promise<number | null> {
  requirePerm(actor, 'parties.read');
  const r = await deps.db.q.selectFrom('parties').select('id').where('national_id_index', '=', blindIndex(deps.keys, nationalId)).executeTakeFirst();
  return r?.id ?? null;
}

/** Reads one party (staff) or the actor's own party (portal). */
export async function getParty(deps: Deps, actor: Actor, id: number) {
  if (actor.kind === 'party') {
    if (actor.partyId !== id) throw new NotFound();
  } else requirePerm(actor, 'parties.read');
  const r = await partiesWithRoles(deps).where('p.id', '=', id).executeTakeFirst();
  if (!r) throw new NotFound();
  return partyDto(r);
}

function partyDto(r: PartyRow & { roles: string | null }) {
  return {
    id: r.id, kind: r.kind, name: r.name, phone: r.phone, city: r.city, notes: r.notes, isPlatform: !!r.is_platform,
    roles: (r.roles ?? '').split(',').filter(Boolean), hasNationalId: !!r.national_id_sealed, hasBankAccount: !!r.bank_account_sealed, createdAt: r.created_at,
  };
}

/** Opens a sealed field for a permitted staff member and records who opened it. */
export async function revealSealed(deps: Deps, actor: Actor, partyId: number, field: 'nationalId' | 'bankAccount'): Promise<string | null> {
  requirePerm(actor, 'sealed.read');
  const r = await deps.db.q.selectFrom('parties').select(['national_id_sealed', 'bank_account_sealed']).where('id', '=', partyId).executeTakeFirst();
  if (!r) throw new NotFound();
  const sealed = field === 'nationalId' ? r.national_id_sealed : r.bank_account_sealed;
  await audit(deps, actor, 'party.reveal', 'party', partyId, { field });
  return sealed ? unseal(deps.keys, sealed) : null;
}

/** The company's own party, used when the company itself is a side (intermediary). */
export async function platformPartyId(deps: Deps): Promise<number> {
  const r = await deps.db.q.selectFrom('parties').select('id').where('is_platform', '=', 1).executeTakeFirst();
  if (!r) throw new Error('platform party missing');
  return r.id;
}

/** Throws unless the party exists. */
export async function assertParty(deps: Deps, partyId: number, field = 'partyId'): Promise<void> {
  ensure(await deps.db.q.selectFrom('parties').select('id').where('id', '=', partyId).executeTakeFirst(), 'طرف پیدا نشد.', field);
}

/** Throws unless the party has the role. */
export async function assertRole(deps: Deps, partyId: number, role: PartyRole): Promise<void> {
  if (!(await deps.db.q.selectFrom('party_roles').select('party_id').where('party_id', '=', partyId).where('role', '=', role).executeTakeFirst())) {
    throw new Forbidden(`این طرف نقش «${roleLabel(role)}» ندارد.`);
  }
}

export function roleLabel(r: PartyRole): string {
  return { builder: 'سازنده', supplier: 'تأمین‌کننده', service_provider: 'پیمانکار خدمات', landowner: 'مالک زمین', investor: 'سرمایه‌گذار', buyer: 'خریدار' }[r];
}
