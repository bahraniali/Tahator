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

interface PartyRow { id: number; org_id: number; kind: string; name: string; national_id_sealed: string | null; bank_account_sealed: string | null; phone: string | null; city: string | null; notes: string | null; is_platform: number; created_at: string }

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
    ensure(!(await deps.db.get('SELECT 1 FROM parties WHERE org_id = ? AND national_id_index = ?', actor.orgId, nidIndex)), 'این کد ملی قبلاً ثبت شده است؛ همان طرف را باز کنید.', 'nationalId');
    nid = seal(deps.keys, toLatinDigits(input.nationalId).replace(/\D/g, ''));
  }
  const bank = input.bankAccount?.trim() ? seal(deps.keys, toLatinDigits(input.bankAccount.trim())) : null;
  return await deps.db.tx(async () => {
      const id = (await deps.db.run(
            'INSERT INTO parties (org_id, kind, name, national_id_sealed, national_id_index, phone, bank_account_sealed, city, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            actor.orgId, input.kind, input.name.trim(), nid, nidIndex, input.phone?.trim() || null, bank, input.city?.trim() || null, input.notes?.trim() || null, nowIso(deps),
          )).id;
      for (const r of new Set(input.roles)) await deps.db.run('INSERT INTO party_roles (party_id, role) VALUES (?, ?)', id, r);
      await audit(deps, actor, 'party.create', 'party', id);
      return id;
    });
}

/** Lists parties, optionally by role or search text; sealed fields only show whether they are filled. */
export async function listParties(deps: Deps, actor: Actor, filter: { role?: string; q?: string } = {}) {
  requirePerm(actor, 'parties.read');
  const rows = await deps.db.all<PartyRow & { roles: string }>(
      `SELECT p.*, (SELECT group_concat(role) FROM party_roles WHERE party_id = p.id) roles FROM parties p
     WHERE p.org_id = ? AND (? IS NULL OR EXISTS (SELECT 1 FROM party_roles r WHERE r.party_id = p.id AND r.role = ?))
     AND (? IS NULL OR p.name LIKE ?) ORDER BY p.name LIMIT 500`,
      actor.orgId, filter.role ?? null, filter.role ?? null, filter.q ?? null, `%${filter.q ?? ''}%`,
    );
  return rows.map((r) => partyDto(deps, actor, r));
}

/** Finds a party by exact national id through the blind index. */
export async function findByNationalId(deps: Deps, actor: Actor, nationalId: string): Promise<number | null> {
  requirePerm(actor, 'parties.read');
  const r = await deps.db.get<{ id: number }>('SELECT id FROM parties WHERE org_id = ? AND national_id_index = ?', actor.orgId, blindIndex(deps.keys, nationalId));
  return r?.id ?? null;
}

/** Reads one party (staff) or the actor's own party (portal). */
export async function getParty(deps: Deps, actor: Actor, id: number) {
  if (actor.kind === 'party') {
    if (actor.partyId !== id) throw new NotFound();
  } else requirePerm(actor, 'parties.read');
  const r = await deps.db.get<PartyRow & { roles: string }>(
      'SELECT p.*, (SELECT group_concat(role) FROM party_roles WHERE party_id = p.id) roles FROM parties p WHERE p.id = ? AND p.org_id = ?', id, actor.orgId,
    );
  if (!r) throw new NotFound();
  return partyDto(deps, actor, r);
}

function partyDto(_deps: Deps, _actor: Actor, r: PartyRow & { roles: string | null }) {
  return {
    id: r.id, kind: r.kind, name: r.name, phone: r.phone, city: r.city, notes: r.notes, isPlatform: !!r.is_platform,
    roles: (r.roles ?? '').split(',').filter(Boolean), hasNationalId: !!r.national_id_sealed, hasBankAccount: !!r.bank_account_sealed, createdAt: r.created_at,
  };
}

/** Opens a sealed field for a permitted staff member and records who opened it. */
export async function revealSealed(deps: Deps, actor: Actor, partyId: number, field: 'nationalId' | 'bankAccount'): Promise<string | null> {
  requirePerm(actor, 'sealed.read');
  const r = await deps.db.get<PartyRow>('SELECT * FROM parties WHERE id = ? AND org_id = ?', partyId, actor.orgId);
  if (!r) throw new NotFound();
  const sealed = field === 'nationalId' ? r.national_id_sealed : r.bank_account_sealed;
  await audit(deps, actor, 'party.reveal', 'party', partyId, { field });
  return sealed ? unseal(deps.keys, sealed) : null;
}

/** The organisation's own party, used when the organisation itself is a side (intermediary). */
export async function platformPartyId(deps: Deps, orgId: number): Promise<number> {
  const r = await deps.db.get<{ id: number }>('SELECT id FROM parties WHERE org_id = ? AND is_platform = 1', orgId);
  if (!r) throw new Error('platform party missing');
  return r.id;
}

/** Throws unless the party belongs to the actor's organisation. */
export async function assertParty(deps: Deps, orgId: number, partyId: number, field = 'partyId'): Promise<void> {
  ensure(await deps.db.get('SELECT 1 FROM parties WHERE id = ? AND org_id = ?', partyId, orgId), 'طرف پیدا نشد.', field);
}

/** Throws unless the party has the role. */
export async function assertRole(deps: Deps, partyId: number, role: PartyRole, field = 'partyId'): Promise<void> {
  if (!(await deps.db.get('SELECT 1 FROM party_roles WHERE party_id = ? AND role = ?', partyId, role))) {
    throw new Forbidden(`این طرف نقش «${roleLabel(role)}» ندارد.`);
  }
  void field;
}

export function roleLabel(r: PartyRole): string {
  return { builder: 'سازنده', supplier: 'تأمین‌کننده', service_provider: 'پیمانکار خدمات', landowner: 'مالک زمین', investor: 'سرمایه‌گذار', buyer: 'خریدار' }[r];
}
