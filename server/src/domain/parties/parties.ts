/**
 * People and companies that take part in deals (builders, suppliers, service providers, landowners, investors, buyers, referrers),
 * with their profile (address, manager, activity, contact people) and who introduced them (decision 0031).
 *
 * Rules: national id and bank account are sealed (AES-256-GCM) and searchable only by exact value through a blind index;
 * opening a sealed value needs the sealed.read permission and writes an audit row.
 * Never: returns sealed plaintext in a list; lets a party actor read another party.
 */
import { isProvince } from '../../../../shared/places.ts';
import { checkBankAccount, foldForSearch, isValidCompanyId, isValidPersonNationalId, looksLikeMobile, normalizeMobile, searchForms } from '../../../../shared/persian.ts';
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { blindIndex, seal, unseal, toLatinDigits } from '../../lib/crypto.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { changed, idOf } from '../../db/db.ts';
import { sql } from 'kysely';

export type PartyRole = 'builder' | 'supplier' | 'service_provider' | 'landowner' | 'investor' | 'buyer' | 'referrer';
export const PARTY_ROLES: PartyRole[] = ['builder', 'supplier', 'service_provider', 'landowner', 'investor', 'buyer', 'referrer'];

export interface PartyInput {
  kind: 'person' | 'company';
  name: string;
  nationalId?: string;
  phone?: string;
  bankAccount?: string;
  city?: string;
  province?: string;
  notes?: string;
  roles: PartyRole[];
  /** Profile (0031): where they are, who runs them, what they do, who introduced them; a referrer's own commission. */
  address?: string;
  managerName?: string;
  managerPhone?: string;
  activity?: string;
  referrerPartyId?: number | null;
  commissionBp?: number | null;
}

export type ProfileInput = Pick<PartyInput, 'phone' | 'city' | 'province' | 'notes' | 'address' | 'managerName' | 'managerPhone' | 'activity' | 'referrerPartyId' | 'commissionBp'>;

/** Checks the profile fields and returns the row values. */
async function profileValues(deps: Deps, input: ProfileInput, selfId?: number) {
  const t = (v: string | undefined, n: number) => v?.trim().slice(0, n) || null;
  if (input.referrerPartyId) {
    ensure(input.referrerPartyId !== selfId, 'طرف معرف خودش نمی‌شود.', 'referrerPartyId');
    ensure(await deps.db.q.selectFrom('party_roles').select('party_id').where('party_id', '=', input.referrerPartyId).where('role', '=', 'referrer').executeTakeFirst(), 'معرف را از فهرست معرف‌ها انتخاب کنید.', 'referrerPartyId');
  }
  ensure(!input.province?.trim() || isProvince(input.province.trim()), 'استان را از فهرست انتخاب کنید.', 'province');
  if (input.commissionBp != null) ensure(Number.isInteger(input.commissionBp) && input.commissionBp >= 0 && input.commissionBp <= 10000, 'درصد کمیسیون بین ۰ تا ۱۰۰ است.', 'commissionBp');
  return {
    phone: phoneValue(input.phone, 'phone'), city: t(input.city, 80), province: t(input.province, 40), notes: input.notes?.trim() || null, address: t(input.address, 300), manager_name: t(input.managerName, 120),
    manager_phone: phoneValue(input.managerPhone, 'managerPhone'), activity: t(input.activity, 300), referrer_party_id: input.referrerPartyId || null, commission_bp: input.commissionBp ?? null,
  };
}

interface PartyRow {
  id: number; kind: string; name: string; national_id_sealed: string | null; bank_account_sealed: string | null; phone: string | null; city: string | null; notes: string | null; is_platform: number; created_at: string;
  address: string | null; manager_name: string | null; manager_phone: string | null; activity: string | null; referrer_party_id: number | null; commission_bp: number | null;
}

/** Checks a person's national code (10 digits with check digit) or a company's national id (11 digits with check digit). */
export function validNationalId(raw: string, kind: 'person' | 'company'): boolean {
  return kind === 'company' ? isValidCompanyId(raw) : isValidPersonNationalId(raw);
}

/** A phone as stored: a mobile number in its one form 09xxxxxxxxx (a mistyped one is refused), anything else (a landline) as typed. */
export function phoneValue(raw: string | undefined, field: string): string | null {
  const v = raw?.trim().slice(0, 30);
  if (!v) return null;
  if (!looksLikeMobile(v)) return v;
  const m = normalizeMobile(v);
  ensure(m, 'شمارهٔ موبایل ۱۱ رقم است و با ۰۹ شروع می‌شود.', field);
  return m;
}

/** A bank account as stored: an IBAN or card number must pass its check digits; any other 5–20 digits is a plain account number. */
export function bankAccountValue(raw: string): string {
  const c = checkBankAccount(raw);
  ensure(c.ok, c.kind === 'iban' ? 'شمارهٔ شبا درست نیست؛ IR و ۲۴ رقم را دوباره بررسی کنید.' : c.kind === 'card' ? 'شمارهٔ کارت درست نیست؛ ۱۶ رقم را دوباره بررسی کنید.' : 'شمارهٔ حساب، کارت یا شبا را با رقم بنویسید.', 'bankAccount');
  return c.normalized;
}

/** Registers a party with its roles; refuses a second party with the same national id. */
export async function createParty(deps: Deps, actor: Actor, input: PartyInput): Promise<number> {
  requirePerm(actor, 'parties.write');
  ensure(input.name.trim().length >= 2, 'نام را کامل بنویسید.', 'name');
  ensure(input.roles.length > 0 && input.roles.every((r) => PARTY_ROLES.includes(r)), 'دست‌کم یک نقش انتخاب کنید.', 'roles');
  let nid: string | null = null;
  let nidIndex: string | null = null;
  if (input.nationalId?.trim()) {
    ensure(validNationalId(input.nationalId, input.kind), input.kind === 'person' ? 'کد ملی درست نیست؛ ۱۰ رقم را دوباره بررسی کنید.' : 'شناسه ملی شرکت درست نیست؛ ۱۱ رقم را دوباره بررسی کنید.', 'nationalId');
    nidIndex = blindIndex(deps.keys, input.nationalId);
    ensure(!(await deps.db.q.selectFrom('parties').select('id').where('national_id_index', '=', nidIndex).executeTakeFirst()), 'این کد ملی قبلاً ثبت شده است؛ همان طرف را باز کنید.', 'nationalId');
    nid = seal(deps.keys, toLatinDigits(input.nationalId).replace(/\D/g, ''));
  }
  const bank = input.bankAccount?.trim() ? seal(deps.keys, bankAccountValue(input.bankAccount)) : null;
  const profile = await profileValues(deps, input);
  return deps.db.tx(async () => {
    const id = idOf(await deps.db.q.insertInto('parties').values({
      kind: input.kind, name: input.name.trim(), name_search: foldForSearch(input.name), national_id_sealed: nid, national_id_index: nidIndex, bank_account_sealed: bank, ...profile, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await deps.db.q.insertInto('party_roles').values([...new Set(input.roles)].map((role) => ({ party_id: id, role }))).execute();
    await audit(deps, actor, 'party.create', 'party', id);
    return id;
  });
}

/** Changes a party's profile (never its sealed fields, name or roles). */
export async function updatePartyProfile(deps: Deps, actor: Actor, partyId: number, input: ProfileInput): Promise<void> {
  requirePerm(actor, 'parties.write');
  await assertParty(deps, partyId);
  const v = await profileValues(deps, input, partyId);
  await deps.db.q.updateTable('parties').set(v).where('id', '=', partyId).execute();
  await audit(deps, actor, 'party.profile', 'party', partyId);
}

/** Adds a person at a party the staff talk to. */
export async function addContact(deps: Deps, actor: Actor, partyId: number, input: { name: string; job?: string; phone?: string }): Promise<number> {
  requirePerm(actor, 'parties.write');
  await assertParty(deps, partyId);
  ensure(String(input.name ?? '').trim().length >= 2, 'نام را بنویسید.', 'name');
  return idOf(await deps.db.q.insertInto('party_contacts').values({
    party_id: partyId, name: input.name.trim().slice(0, 120), job: input.job?.trim().slice(0, 120) || null, phone: phoneValue(input.phone, 'phone'), created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
}

/** Removes a contact person (a phone book entry, not a record anything depends on). */
export async function removeContact(deps: Deps, actor: Actor, contactId: number): Promise<void> {
  requirePerm(actor, 'parties.write');
  const r = await deps.db.q.deleteFrom('party_contacts').where('id', '=', contactId).executeTakeFirst();
  if (!changed(r)) throw new NotFound();
}

/** The contact people of a party. */
export async function partyContacts(deps: Deps, partyId: number) {
  return await deps.db.q.selectFrom('party_contacts').select(['id', 'name', 'job', 'phone']).where('party_id', '=', partyId).orderBy('id').execute();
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
  if (filter.q) {
    // folded text matches a name typed with the Arabic yeh or kaf to the Persian one, ignores half-spaces and digits' script, and tries the Persian of a word typed on the English keyboard
    const forms = searchForms(filter.q);
    const like = (t: string) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    if (forms.length) query = query.where((eb) => eb.or([eb('p.name', 'like', like(filter.q!.trim())), ...forms.map((f) => eb('p.name_search', 'like', like(f)))]));
  }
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
    address: r.address, managerName: r.manager_name, managerPhone: r.manager_phone, activity: r.activity, referrerPartyId: r.referrer_party_id, commissionBp: r.commission_bp,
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
  return { builder: 'سازنده', supplier: 'تأمین‌کننده', service_provider: 'پیمانکار خدمات', landowner: 'مالک زمین', investor: 'سرمایه‌گذار', buyer: 'خریدار', referrer: 'معرف' }[r];
}
