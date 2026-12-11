/**
 * Deleting a need or an agreement for good (owner, 0.6.1 feedback; decision 0039): the rows go, and only a line in the history of each
 * party involved remains (audit_log, shown on the party's page under «حذف‌شده‌ها»).
 *
 * Rules: a reason is required; a need inside an agreement is deleted only after that agreement; an agreement is deleted only before
 * anything binding happened (no signed contract, no ledger journal, no obligation, no committed share, no dispute, no agreement made
 * from it); deleting an agreement gives its needs back open with their offers; everything runs in one transaction.
 * Never: deletes ledger rows or a signed contract; leaves a row that points at a deleted one; deletes without writing the history line.
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { audit, requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';

/** One history line per party, so each party's page shows what was deleted about it. */
async function historyLines(deps: Deps, actor: Actor, action: string, partyIds: number[], meta: Record<string, unknown>) {
  for (const id of [...new Set(partyIds)]) await audit(deps, actor, action, 'party', id, meta);
}

/** Deletes a need with its offers and price requests. Returns nothing; the history keeps title, builder and reason. */
export async function deleteNeed(deps: Deps, actor: Actor, needId: number, reason: string): Promise<void> {
  requirePerm(actor, 'offers.write');
  ensure(reason?.trim(), 'بنویسید چرا این نیاز حذف می‌شود.', 'reason');
  await deps.db.tx(async () => {
    const q = deps.db.q;
    const n = await q.selectFrom('needs').select(['id', 'title', 'builder_party_id', 'agreement_id', 'quantity']).where('id', '=', needId).forUpdate().executeTakeFirst();
    if (!n) throw new NotFound('نیاز پیدا نشد.');
    if (n.agreement_id) {
      const c = await q.selectFrom('cases').select('number').where('id', '=', n.agreement_id).executeTakeFirst();
      ensure(false, `این نیاز در توافق ${c?.number ?? ''} است؛ اول آن توافق را حذف کنید.`, 'form');
    }
    const used = await q.selectFrom('agreement_offers as ao').innerJoin('offers as o', 'o.id', 'ao.offer_id').innerJoin('cases as c', 'c.id', 'ao.agreement_id')
      .select('c.number').where('o.need_id', '=', needId).executeTakeFirst();
    ensure(!used, `پیشنهادهای این نیاز در توافق ${used?.number ?? ''} مانده‌اند؛ اول آن توافق را حذف کنید.`, 'form');
    const suppliers = (await q.selectFrom('offer_requests').select('supplier_party_id').where('need_id', '=', needId).execute()).map((r) => r.supplier_party_id);
    const offers = await q.selectFrom('offers').select('id').where('need_id', '=', needId).execute();
    if (offers.length) {
      await q.updateTable('offers').set({ previous_id: null }).where('need_id', '=', needId).execute();
      await q.deleteFrom('offers').where('need_id', '=', needId).execute();
    }
    await q.deleteFrom('offer_requests').where('need_id', '=', needId).execute();
    await q.updateTable('requests').set({ status: 'closed' }).where('id', '=', q.selectFrom('needs').select('request_id').where('id', '=', needId).where('request_id', 'is not', null)).execute();
    await q.deleteFrom('needs').where('id', '=', needId).execute();
    await historyLines(deps, actor, 'need.delete', [n.builder_party_id, ...suppliers], {
      needId, title: n.title, quantity: n.quantity, offers: offers.length, reason: reason.trim().slice(0, 300),
    });
  });
}

/** Deletes an agreement that nothing binding has happened in yet; its needs open again with their offers. */
export async function deleteAgreement(deps: Deps, actor: Actor, caseId: number, reason: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  requirePerm(actor, 'deals.write');
  ensure(reason?.trim(), 'بنویسید چرا این توافق حذف می‌شود.', 'reason');
  const files: string[] = [];
  await deps.db.tx(async () => {
    const q = deps.db.q;
    const c = await q.selectFrom('cases').select(['id', 'number', 'title']).where('id', '=', caseId).forUpdate().executeTakeFirst();
    if (!c) throw new NotFound('توافق پیدا نشد.');
    ensure(!(await q.selectFrom('cases').select('id').where('parent_case_id', '=', caseId).executeTakeFirst()), 'توافق دیگری از این توافق ساخته شده؛ اول آن را حذف کنید.', 'form');
    ensure(!(await q.selectFrom('disputes').select('id').where('case_id', '=', caseId).executeTakeFirst()), 'این توافق اختلاف ثبت‌شده دارد و حذف نمی‌شود؛ آن را لغو کنید.', 'form');
    const deals = (await q.selectFrom('deals').select('id').where('case_id', '=', caseId).execute()).map((d) => d.id);
    if (deals.length) {
      const blocked = async (table: 'journals' | 'obligations' | 'positions' | 'disputes', msg: string) =>
        ensure(!(await q.selectFrom(table).select('id').where('deal_id', 'in', deals).executeTakeFirst()), msg, 'form');
      await blocked('journals', 'برای این توافق سند حسابداری ثبت شده و حذف نمی‌شود؛ آن را لغو کنید.');
      await blocked('obligations', 'این توافق به اجرا رسیده و حذف نمی‌شود؛ آن را لغو کنید.');
      await blocked('positions', 'این توافق تأمین مالی دارد و حذف نمی‌شود؛ آن را لغو کنید.');
      ensure(!(await q.selectFrom('contracts').select('id').where('deal_id', 'in', deals).where('status', 'in', ['signed', 'registered']).executeTakeFirst()),
        'قرارداد این توافق امضا شده و حذف نمی‌شود؛ آن را لغو کنید.', 'form');
      ensure(!(await q.selectFrom('asset_shares').select('id').where('deal_id', 'in', deals).where('status', 'in', ['final', 'transferred']).executeTakeFirst()),
        'سهم ملکی این توافق قطعی شده و حذف نمی‌شود؛ آن را لغو کنید.', 'form');
    }
    const partyIds = (await q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').select('p.id')
      .where('cp.case_id', '=', caseId).where('p.is_platform', '=', 0).execute()).map((r) => r.id);
    const needs = await q.selectFrom('needs').select(['id', 'title']).where('agreement_id', '=', caseId).execute();
    if (deals.length) {
      const contracts = (await q.selectFrom('contracts').select('id').where('deal_id', 'in', deals).execute()).map((k) => k.id);
      if (contracts.length) {
        await q.deleteFrom('contract_acceptances').where('contract_id', 'in', contracts).execute();
        await q.updateTable('contracts').set({ previous_id: null }).where('id', 'in', contracts).execute();
        await q.deleteFrom('contracts').where('id', 'in', contracts).execute();
      }
      await q.deleteFrom('committee_decisions').where('deal_id', 'in', deals).execute();
      await q.deleteFrom('guarantees').where('deal_id', 'in', deals).execute();
      await q.deleteFrom('asset_shares').where('deal_id', 'in', deals).execute();
      await q.deleteFrom('deal_legs').where('deal_id', 'in', deals).execute();
      await q.updateTable('deals').set({ linked_deal_id: null }).where('linked_deal_id', 'in', deals).execute();
      await q.deleteFrom('deals').where('id', 'in', deals).execute();
    }
    await q.deleteFrom('committee_decisions').where('case_id', '=', caseId).execute();
    await q.deleteFrom('agreement_offers').where('agreement_id', '=', caseId).execute();
    await q.deleteFrom('agreement_links').where((eb) => eb.or([eb('a_id', '=', caseId), eb('b_id', '=', caseId)])).execute();
    await q.deleteFrom('case_events').where('case_id', '=', caseId).execute();
    await q.deleteFrom('case_parties').where('case_id', '=', caseId).execute();
    await q.deleteFrom('monthly_reports_sent').where('case_id', '=', caseId).execute();
    await q.updateTable('requests').set({ case_id: null }).where('case_id', '=', caseId).execute();
    await q.updateTable('needs').set({ agreement_id: null, status: 'open', status_reason: null }).where('agreement_id', '=', caseId).execute();
    await q.updateTable('todos').set({ link_type: null, link_id: null }).where('link_type', '=', 'case').where('link_id', '=', caseId).execute();
    const docs = await q.selectFrom('documents').select(['id', 'storage_key']).where('owner_type', '=', 'case').where('owner_id', '=', caseId).execute();
    if (docs.length) {
      await q.deleteFrom('documents').where('id', 'in', docs.map((d) => d.id)).execute();
      files.push(...docs.map((d) => d.storage_key));
    }
    await q.deleteFrom('cases').where('id', '=', caseId).execute();
    await historyLines(deps, actor, 'agreement.delete', partyIds, {
      caseId, number: c.number, title: c.title, needs: needs.map((n) => n.title), reason: reason.trim().slice(0, 300),
    });
  });
  // the encrypted files go only after the rows are gone for good
  for (const key of files) rmSync(join(deps.dataDir, 'files', `${key}.bin`), { force: true });
}

export interface DeletedLine { action: 'need.delete' | 'agreement.delete'; at: string; by: string | null; title: string; number: string | null; reason: string }

/** What was deleted about a party, newest first (staff only; the page of the party). */
export async function deletedForParty(deps: Deps, actor: Actor, partyId: number): Promise<DeletedLine[]> {
  requirePerm(actor, 'parties.read');
  const rows = await deps.db.q.selectFrom('audit_log as a').leftJoin('users as u', 'u.id', 'a.actor_user_id').select(['a.action', 'a.at', 'a.meta', 'u.display_name as by'])
    .where('a.entity', '=', 'party').where('a.entity_id', '=', partyId).where('a.action', 'in', ['need.delete', 'agreement.delete']).orderBy('a.id', 'desc').limit(50).execute();
  return rows.map((r) => {
    const m = JSON.parse(r.meta ?? '{}') as { title?: string; number?: string; reason?: string };
    return { action: r.action as DeletedLine['action'], at: r.at, by: r.by, title: m.title ?? '', number: m.number ?? null, reason: m.reason ?? '' };
  });
}
