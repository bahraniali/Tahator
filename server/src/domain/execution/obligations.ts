/**
 * Execution and monitoring: obligations built from a contracted deal's legs, evidence (photos with time and place),
 * review by a second person, health colours, staged release of asset shares, retention, and deadline alerts.
 *
 * Rules: entering «اجرا و پایش» turns every leg into one obligation (goods → delivery approved by the inspector, service → work with
 * 10 % retention, cash → payment approved by finance, asset share → transfer approved by legal at handover);
 * evidence carries a client key, so an offline phone that sends twice records once; the reviewer is never the person who sent the evidence;
 * an accepted obligation posts to the ledger once (ref obligation:<id>) and releases the obligor's asset share in proportion to accepted
 * value minus retention; a paused obligation (in dispute) takes no evidence and no review.
 * Never: accepts an obligation without evidence; releases retention while a dispute is open.
 */
import { audit, nowIso, requirePerm, today, type Actor, type Deps, type Role } from '../context.ts';
import { DomainError, ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { assertCaseVisible, autoDone, caseEvent, getCaseRow, onEnterStage, registerGate, type CaseRow } from '../board/cases.ts';
import { registerInboxProvider } from '../board/inbox.ts';
import { dealIdsForCase, dealOfCase, getDeal, isFractionalParent, legsOf } from '../deals/deals.ts';
import { postJournal } from '../ledger/ledger.ts';
import { alert } from '../alerts.ts';
import { registerScheduler } from '../../worker/worker.ts';
import { addDays, daysBetween, showDay } from '../../../../shared/time.ts';
import { applyBp } from '../../../../shared/money.ts';
import { mapAsync } from "../../lib/async.ts";

export type ObligationKind = 'deliver_goods' | 'perform_service' | 'warranty' | 'progress' | 'payment' | 'transfer' | 'corrective';
export interface ObligationRow { id: number; org_id: number; deal_id: number; leg_id: number | null; obligor_party_id: number; beneficiary_party_id: number; kind: ObligationKind; title: string; due_day: string; value_rials: number; retention_bp: number; approver_role: string; evidence_hint: string | null; state: 'open' | 'submitted' | 'accepted' | 'rejected'; paused: number; accepted_at: string | null; dispute_id: number | null; created_at: string }

export const SERVICE_RETENTION_BP = 1000;
const FROM_LEG: Record<string, { kind: ObligationKind; approver: Role; hint: string; retention: number }> = {
  goods: { kind: 'deliver_goods', approver: 'inspector', hint: 'عکس کالا در محل پروژه، بارنامه یا رسید انبار', retention: 0 },
  service: { kind: 'perform_service', approver: 'inspector', hint: 'عکس کار انجام‌شده و صورت‌جلسه با امضای ناظر', retention: SERVICE_RETENTION_BP },
  cash: { kind: 'payment', approver: 'finance', hint: 'رسید واریز یا تصویر چک', retention: 0 },
  credit: { kind: 'payment', approver: 'finance', hint: 'رسید یا سند اعتبار', retention: 0 },
  asset_share: { kind: 'transfer', approver: 'legal', hint: 'سند، قرارداد واگذاری یا وکالت ثبت‌شده', retention: 0 },
};

export async function getObligation(deps: Deps, orgId: number, id: number): Promise<ObligationRow> {
  const o = await deps.db.get<ObligationRow>('SELECT * FROM obligations WHERE id = ? AND org_id = ?', id, orgId);
  if (!o) throw new NotFound('تعهد پیدا نشد.');
  return o;
}

export type AcceptHook = (deps: Deps, actor: Actor, o: ObligationRow) => Promise<void>;
const acceptHooks: AcceptHook[] = [];
/** Other modules react to an accepted obligation (for example the platform's cash leaving its pool). */
export function onObligationAccepted(h: AcceptHook): void {
  acceptHooks.push(h);
}

/** Builds obligations for a deal from its legs (once). */
export async function generateObligations(deps: Deps, actor: Actor | null, dealId: number): Promise<number> {
  const d = (await deps.db.get<{ id: number; org_id: number; case_id: number }>('SELECT id, org_id, case_id FROM deals WHERE id = ?', dealId))!;
  if ((await deps.db.get('SELECT 1 FROM obligations WHERE deal_id = ? AND leg_id IS NOT NULL', dealId))) return 0;
  let n = 0;
  for (const l of (await legsOf(deps, dealId))) {
    const m = FROM_LEG[l.kind]!;
    await deps.db.run(
            `INSERT INTO obligations (org_id, deal_id, leg_id, obligor_party_id, beneficiary_party_id, kind, title, due_day, value_rials, retention_bp, approver_role, evidence_hint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            d.org_id, dealId, l.id, l.from_party_id, l.to_party_id, m.kind, l.title, l.due_day ?? addDays(today(deps), 30), l.value_rials, m.retention, m.approver, m.hint, nowIso(deps),
          );
    n++;
  }
  await deps.db.run("UPDATE deals SET status = 'executing' WHERE id = ? AND status IN ('approved', 'contracted')", dealId);
  await autoDone(deps, actor, d.case_id, 'execution', 'obligations');
  await caseEvent(deps, actor, d.case_id, 'obligations', `${n.toLocaleString('fa-IR')} تعهد از اقلام قرارداد ساخته شد.`);
  return n;
}

onEnterStage('execution', async (deps, actor, c) => {
  if (isFractionalParent(c)) return;
  const d = await dealOfCase(deps, c.org_id, c.id);
  if (d) await generateObligations(deps, actor, d.id);
});

/** green: on track or done; yellow: due within 14 days and not yet sent; red: late, rejected or in dispute. */
export function health(o: Pick<ObligationRow, 'state' | 'due_day' | 'paused'>, todayDay: string): 'green' | 'yellow' | 'red' {
  if (o.state === 'accepted') return 'green';
  if (o.paused || o.state === 'rejected' || o.due_day < todayDay) return 'red';
  if (o.state === 'open' && daysBetween(todayDay, o.due_day) <= 14) return 'yellow';
  return 'green';
}

export interface EvidenceInput { clientKey: string; note?: string; documentId?: number; lat?: number; lng?: number; takenAt?: string }

/** Records evidence for an obligation (inspector, staff, or the obligor from the portal). Sending the same client key twice records once. */
export async function submitEvidence(deps: Deps, actor: Actor, obligationId: number, input: EvidenceInput): Promise<{ id: number; duplicate: boolean }> {
  ensure(/^[A-Za-z0-9-]{8,64}$/.test(input.clientKey ?? ''), 'شناسه ارسال نامعتبر است.', 'clientKey');
  return await deps.db.tx(async () => {
      const prev = await deps.db.get<{ id: number; obligation_id: number }>('SELECT id, obligation_id FROM evidence WHERE org_id = ? AND client_key = ?', actor.orgId, input.clientKey);
      if (prev) {
        if (prev.obligation_id !== obligationId) throw new DomainError('این شناسه ارسال برای تعهد دیگری استفاده شده است.', 'clientKey');
        return { id: prev.id, duplicate: true };
      }
      const o = await getObligation(deps, actor.orgId, obligationId);
      if (actor.kind === 'party') {
        if (o.obligor_party_id !== actor.partyId) throw new NotFound('تعهد پیدا نشد.');
      } else requirePerm(actor, 'evidence.write');
      ensure(!o.paused, 'این تعهد در اختلاف است و تا تعیین تکلیف، مدرک تازه نمی‌گیرد.', 'form');
      ensure(o.state !== 'accepted', 'این تعهد قبلاً تأیید شده است.', 'form');
      ensure(input.documentId || input.note?.trim(), 'عکس، فایل یا توضیح بفرستید.', 'note');
      if (input.documentId) {
        const doc = await deps.db.get<{ owner_type: string; owner_id: number }>('SELECT owner_type, owner_id FROM documents WHERE id = ? AND org_id = ?', input.documentId, actor.orgId);
        ensure(doc && doc.owner_type === 'obligation' && doc.owner_id === o.id, 'فایل مال این تعهد نیست.', 'documentId');
      }
      if (input.lat !== undefined || input.lng !== undefined) ensure(Math.abs(input.lat ?? 999) <= 90 && Math.abs(input.lng ?? 999) <= 180, 'موقعیت مکانی نامعتبر است.', 'lat');
      const id = (await deps.db.run('INSERT INTO evidence (org_id, obligation_id, document_id, note, taken_at, lat, lng, submitted_by, client_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            actor.orgId, o.id, input.documentId ?? null, input.note?.trim() || null, input.takenAt ?? null, input.lat ?? null, input.lng ?? null, actor.userId, input.clientKey, nowIso(deps))).id;
      await deps.db.run("UPDATE obligations SET state = 'submitted' WHERE id = ?", o.id);
      const d = await getDeal(deps, actor.orgId, o.deal_id);
      await caseEvent(deps, actor, d.case_id, 'evidence', `مدرک برای «${o.title}» رسید و منتظر تأیید است.`);
      await alert(deps, actor.orgId, { role: o.approver_role }, 'مدرک تازه منتظر تأیید شماست', `«${o.title}»`, `/inspect`, `evidence:${id}`);
      return { id, duplicate: false };
    });
}

/** Accepts or rejects submitted evidence. The reviewer holds the approver role and did not send the evidence. */
export async function reviewObligation(deps: Deps, actor: Actor, obligationId: number, input: { decision: 'accept' | 'reject'; note?: string }): Promise<void> {
  requirePerm(actor, 'obligations.review');
  ensure(input.decision === 'accept' || input.decision === 'reject', 'تأیید یا رد را انتخاب کنید.', 'decision');
  await deps.db.tx(async () => {
        const o = await getObligation(deps, actor.orgId, obligationId);
        if (!actor.roles.includes('admin') && !actor.roles.includes(o.approver_role as Role)) throw new Forbidden('تأیید این تعهد با نقش دیگری است.');
        ensure(!o.paused, 'این تعهد در اختلاف است.', 'form');
        ensure(o.state === 'submitted', 'مدرکی منتظر بررسی نیست.', 'form');
        const last = (await deps.db.get<{ submitted_by: number }>('SELECT submitted_by FROM evidence WHERE obligation_id = ? ORDER BY id DESC LIMIT 1', o.id))!;
        ensure(last.submitted_by !== actor.userId, 'کسی که مدرک را فرستاده نمی‌تواند خودش تأیید کند؛ نفر دوم لازم است.', 'form');
        if (input.decision === 'reject') ensure(input.note?.trim(), 'بنویسید چه چیزی کم است تا طرف اصلاح کند.', 'note');
        await deps.db.run('INSERT INTO obligation_reviews (obligation_id, decision, note, by_user_id, at) VALUES (?, ?, ?, ?, ?)', o.id, input.decision, input.note?.trim() || null, actor.userId, nowIso(deps));
        const d = await getDeal(deps, actor.orgId, o.deal_id);
        if (input.decision === 'reject') {
          await deps.db.run("UPDATE obligations SET state = 'rejected' WHERE id = ?", o.id);
          await caseEvent(deps, actor, d.case_id, 'review', `«${o.title}» رد شد: ${input.note!.trim()}`);
          await alert(deps, actor.orgId, { partyId: o.obligor_party_id }, 'مدرک شما تأیید نشد', `«${o.title}»: ${input.note!.trim()}`, `/portal/cases/${d.case_id}`, `reject:${o.id}:${(await deps.db.get<{ n: number }>('SELECT COUNT(*) n FROM obligation_reviews WHERE obligation_id = ?', o.id))!.n}`);
          return;
        }
        await deps.db.run("UPDATE obligations SET state = 'accepted', accepted_at = ?, accepted_by = ? WHERE id = ?", nowIso(deps), actor.userId, o.id);
        await postDelivery(deps, actor, o);
        await afterAccept(deps, actor, o);
        for (const h of acceptHooks) await h(deps, actor, o);
        await audit(deps, actor, 'obligation.accept', 'obligation', o.id);
        await caseEvent(deps, actor, d.case_id, 'review', `«${o.title}» تأیید شد.`);
        await alert(deps, actor.orgId, { partyId: o.obligor_party_id }, 'تعهد شما تأیید شد', `«${o.title}»`, `/portal/cases/${d.case_id}`, `accept:${o.id}`);
      });
}

/** Ledger entry for an accepted obligation: the obligor is owed its value (minus retention held), the beneficiary owes it. */
export async function postDelivery(deps: Deps, actor: Actor | null, o: ObligationRow): Promise<void> {
  if (o.value_rials <= 0) return;
  const held = applyBp(o.value_rials, o.retention_bp);
  await postJournal(deps, actor, {
        orgId: o.org_id, dealId: o.deal_id, kind: 'delivery', memo: `تأیید «${o.title}»`, ref: `obligation:${o.id}`,
        lines: [
          { account: `party:${o.obligor_party_id}`, amount: o.value_rials - held },
          { account: `retention:${o.obligor_party_id}`, amount: held },
          { account: `party:${o.beneficiary_party_id}`, amount: -o.value_rials },
        ],
      });
}

/** Releases asset shares in proportion to accepted value, finalises transfers, and ticks the stage tasks. */
export async function afterAccept(deps: Deps, actor: Actor | null, o: ObligationRow): Promise<void> {
  const d = await getDeal(deps, o.org_id, o.deal_id);
  if (o.kind === 'transfer') {
    for (const a of (await deps.db.all<{ asset_id: number }>("SELECT DISTINCT asset_id FROM asset_shares WHERE deal_id = ? AND party_id = ? AND status IN ('provisional', 'blocked')", d.id, o.beneficiary_party_id))) {
      const owedStill = (await deps.db.get<{ n: number }>("SELECT COUNT(*) n FROM obligations WHERE deal_id = ? AND beneficiary_party_id = ? AND kind = 'transfer' AND state <> 'accepted'", d.id, o.beneficiary_party_id))!.n;
      if (owedStill > 0) continue;
      await deps.db.run("UPDATE asset_shares SET status = 'final', released_bp = share_bp WHERE deal_id = ? AND asset_id = ? AND party_id = ? AND status IN ('provisional', 'blocked')", d.id, a.asset_id, o.beneficiary_party_id);
      const finalBp = (await deps.db.get<{ s: number }>("SELECT COALESCE(SUM(share_bp), 0) s FROM asset_shares WHERE asset_id = ? AND status = 'final'", a.asset_id))!.s;
      if (finalBp >= 10000) await deps.db.run("UPDATE assets SET status = 'transferred' WHERE id = ?", a.asset_id);
    }
  }
  await recomputeRelease(deps, d.id);
  const rest = (await deps.db.get<{ n: number }>("SELECT COUNT(*) n FROM obligations WHERE deal_id = ? AND kind <> 'transfer' AND state <> 'accepted'", d.id))!.n;
  if (rest === 0) await autoDone(deps, actor, d.case_id, 'execution', 'all_done');
  const transfers = (await deps.db.get<{ n: number; open: number }>("SELECT COUNT(*) n, SUM(state <> 'accepted') open FROM obligations WHERE deal_id = ? AND kind = 'transfer'", d.id))!;
  if (transfers.n > 0 && !transfers.open) await autoDone(deps, actor, d.case_id, 'handover', 'transfer');
}

/** Staged release: each holder's provisional share is released in proportion to the value it has delivered and had accepted, minus retention still held. */
export async function recomputeRelease(deps: Deps, dealId: number): Promise<void> {
  for (const s of (await deps.db.all<{ id: number; party_id: number; share_bp: number }>("SELECT id, party_id, share_bp FROM asset_shares WHERE deal_id = ? AND status = 'provisional'", dealId))) {
    const row = (await deps.db.get<{ total: number | null; done: number | null }>(
          `SELECT SUM(value_rials) total, SUM(CASE WHEN state = 'accepted' THEN value_rials ELSE 0 END) done FROM obligations
       WHERE deal_id = ? AND obligor_party_id = ? AND kind <> 'transfer'`, dealId, s.party_id))!;
    const org = (await deps.db.get<{ org_id: number }>('SELECT org_id FROM deals WHERE id = ?', dealId))!.org_id;
    const held = await deps.db.sumBig("SELECT COALESCE(SUM(p.amount_rials), 0) FROM postings p JOIN journals j ON j.id = p.journal_id WHERE p.org_id = ? AND j.deal_id = ? AND p.account = ?", org, dealId, `retention:${s.party_id}`);
    const total = row.total ?? 0;
    if (total <= 0) continue;
    const effective = BigInt(row.done ?? 0) - held;
    const released = effective <= 0n ? 0 : Number((BigInt(s.share_bp) * effective) / BigInt(total));
    await deps.db.run('UPDATE asset_shares SET released_bp = ? WHERE id = ?', Math.min(s.share_bp, released), s.id);
  }
}

/** Releases retention held on accepted obligations of a deal (at settlement, with no open dispute). Returns rials released. */
export async function releaseRetention(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  requirePerm(actor, 'ledger.write');
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, actor.orgId, dealId);
      const c = await getCaseRow(deps, actor.orgId, d.case_id);
      ensure(c.stage_key === 'settlement' || c.status !== 'active', 'حسن انجام کار در مرحله تسویه آزاد می‌شود.', 'form');
      ensure(!(await deps.db.get("SELECT 1 FROM disputes WHERE deal_id = ? AND status = 'open'", dealId)), 'تا اختلاف باز است، حسن انجام کار آزاد نمی‌شود.', 'form');
      let total = 0;
      for (const o of (await deps.db.all<ObligationRow>("SELECT * FROM obligations WHERE deal_id = ? AND state = 'accepted' AND retention_bp > 0", dealId))) {
        const held = applyBp(o.value_rials, o.retention_bp);
        if (held <= 0) continue;
        if ((await deps.db.get('SELECT 1 FROM journals WHERE org_id = ? AND ref = ?', actor.orgId, `retention:${o.id}`))) continue;
        await postJournal(deps, actor, { orgId: actor.orgId, dealId, kind: 'retention_release', memo: `آزادسازی حسن انجام کار «${o.title}»`, ref: `retention:${o.id}`,
                    lines: [{ account: `retention:${o.obligor_party_id}`, amount: -held }, { account: `party:${o.obligor_party_id}`, amount: held }] });
        total += held;
      }
      await recomputeRelease(deps, dealId);
      await autoDone(deps, actor, d.case_id, 'settlement', 'retention');
      await caseEvent(deps, actor, d.case_id, 'retention', 'حسن انجام کار آزاد شد.');
      return total;
    });
}

async function obligationDto(deps: Deps, o: ObligationRow & { obligor_name: string; beneficiary_name: string }, todayDay: string) {
  return {
    id: o.id, dealId: o.deal_id, kind: o.kind, title: o.title, dueDay: o.due_day, valueRials: o.value_rials, retentionBp: o.retention_bp, approverRole: o.approver_role,
    evidenceHint: o.evidence_hint, state: o.state, paused: !!o.paused, disputeId: o.dispute_id, acceptedAt: o.accepted_at,
    obligorPartyId: o.obligor_party_id, obligorName: o.obligor_name, beneficiaryPartyId: o.beneficiary_party_id, beneficiaryName: o.beneficiary_name,
    health: health(o, todayDay),
    evidence: await deps.db.all('SELECT e.id, e.document_id documentId, d.name documentName, e.note, e.taken_at takenAt, e.lat, e.lng, e.created_at createdAt, u.display_name submittedBy FROM evidence e JOIN users u ON u.id = e.submitted_by LEFT JOIN documents d ON d.id = e.document_id WHERE e.obligation_id = ? ORDER BY e.id DESC', o.id),
    reviews: await deps.db.all('SELECT r.decision, r.note, r.at, u.display_name byName FROM obligation_reviews r JOIN users u ON u.id = r.by_user_id WHERE r.obligation_id = ? ORDER BY r.id DESC', o.id),
  };
}

const OBLIGATION_SELECT = 'SELECT o.*, a.name obligor_name, b.name beneficiary_name FROM obligations o JOIN parties a ON a.id = o.obligor_party_id JOIN parties b ON b.id = o.beneficiary_party_id';

/** Obligations of a case's deal(s) with health and evidence; a party sees only the ones it gives or receives. */
export async function obligationsForCase(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, actor.orgId, caseId);
  await assertCaseVisible(deps, actor, c);
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return { obligations: [], summary: { total: 0, accepted: 0, red: 0, yellow: 0 } };
  const rows = await deps.db.all<ObligationRow & { obligor_name: string; beneficiary_name: string }>(
      `${OBLIGATION_SELECT} WHERE o.org_id = ? AND o.deal_id IN (${ids.map(() => '?').join(',')}) ${actor.kind === 'party' ? 'AND (o.obligor_party_id = ? OR o.beneficiary_party_id = ?)' : ''} ORDER BY o.due_day, o.id`,
      actor.orgId, ...ids, ...(actor.kind === 'party' ? [actor.partyId!, actor.partyId!] : []),
    );
  const t = today(deps);
  const list = (await mapAsync(rows, async (o) => await obligationDto(deps, o, t)));
  return { obligations: list, summary: { total: list.length, accepted: list.filter((o) => o.state === 'accepted').length, red: list.filter((o) => o.health === 'red').length, yellow: list.filter((o) => o.health === 'yellow').length } };
}

/** Obligations of one deal (route by deal id). */
export async function obligationsForDeal(deps: Deps, actor: Actor, dealId: number) {
  const d = await getDeal(deps, actor.orgId, dealId);
  return await obligationsForCase(deps, actor, d.case_id);
}

/** The inspector's list: evidence waiting for my role, then open obligations due within 7 days that need a visit. */
export async function myInspections(deps: Deps, actor: Actor) {
  requirePerm(actor, 'obligations.review');
  const roles = actor.roles.includes('admin') ? ['inspector', 'finance', 'legal'] : actor.roles.filter((r) => r !== 'party');
  const t = today(deps);
  const rows = await deps.db.all<ObligationRow & { obligor_name: string; beneficiary_name: string; case_id: number; number: string; case_title: string }>(
      `SELECT o.*, a.name obligor_name, b.name beneficiary_name, c.id case_id, c.number, c.title case_title FROM obligations o
     JOIN parties a ON a.id = o.obligor_party_id JOIN parties b ON b.id = o.beneficiary_party_id JOIN deals d ON d.id = o.deal_id JOIN cases c ON c.id = d.case_id
     WHERE o.org_id = ? AND o.paused = 0 AND o.approver_role IN (${roles.map(() => '?').join(',') || "''"})
       AND (o.state = 'submitted' OR (o.state IN ('open', 'rejected') AND o.due_day <= ?))
     ORDER BY o.state = 'submitted' DESC, o.due_day LIMIT 200`, actor.orgId, ...roles, addDays(t, 7),
    );
  return (await mapAsync(rows, async (o) => ({ ...(await obligationDto(deps, o, t)), caseId: o.case_id, caseNumber: o.number, caseTitle: o.case_title, canReview: o.state === 'submitted' })));
}

// ---- gates, inbox and alerts ------------------------------------------------------------------------------

async function openOf(deps: Deps, c: CaseRow, transfer: boolean): Promise<{ n: number; disputed: number }> {
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return { n: -1, disputed: 0 };
  const ph = ids.map(() => '?').join(',');
  const n = (await deps.db.get<{ n: number }>(`SELECT COUNT(*) n FROM obligations WHERE deal_id IN (${ph}) AND kind ${transfer ? '=' : '<>'} 'transfer' AND state <> 'accepted'`, ...ids))!.n;
  const disputed = (await deps.db.get<{ n: number }>(`SELECT COUNT(*) n FROM disputes WHERE deal_id IN (${ph}) AND status = 'open'`, ...ids))!.n;
  return { n, disputed };
}

registerGate('execution', async (deps, c) => {
  const r = await openOf(deps, c, false);
  if (r.n < 0) return 'هنوز تعهدی ساخته نشده است.';
  const out: string[] = [];
  if (r.n > 0) out.push(`${r.n.toLocaleString('fa-IR')} تعهد هنوز تأیید نشده است.`);
  if (r.disputed > 0) out.push('اختلاف باز دارد.');
  return out.length ? out.join(' ') : null;
});

registerGate('handover', async (deps, c) => {
  const r = await openOf(deps, c, true);
  if (r.n > 0) return `${r.n.toLocaleString('fa-IR')} انتقال سند یا سهم هنوز تأیید نشده است.`;
  if (r.disputed > 0) return 'اختلاف باز دارد.';
  return null;
});

registerInboxProvider(async (deps, actor) => {
  const roles = actor.roles.includes('admin') ? ['inspector', 'finance', 'legal'] : actor.roles.filter((r) => r !== 'party');
  if (!roles.length) return [];
  const t = today(deps);
  return (await deps.db.all<{ id: number; title: string; due_day: string; case_id: number; number: string; state: string }>(
      `SELECT o.id, o.title, o.due_day, c.id case_id, c.number, o.state FROM obligations o JOIN deals d ON d.id = o.deal_id JOIN cases c ON c.id = d.case_id
     WHERE o.org_id = ? AND o.paused = 0 AND o.state = 'submitted' AND o.approver_role IN (${roles.map(() => '?').join(',')}) LIMIT 50`, actor.orgId, ...roles,
    )).map((o) => ({ kind: 'review', title: `تأیید «${o.title}» — ${o.number}`, because: 'مدرک رسیده و تأیید آن با نقش شماست', link: '/inspect', dueDay: o.due_day, urgency: o.due_day < t ? 0 : 1 }));
});

registerInboxProvider(async (deps, actor) => {
  if (!actor.roles.includes('admin') && !actor.roles.includes('broker')) return [];
  const t = today(deps);
  return (await deps.db.all<{ title: string; due_day: string; case_id: number; number: string; obligor: string }>(
      `SELECT o.title, o.due_day, c.id case_id, c.number, p.name obligor FROM obligations o JOIN deals d ON d.id = o.deal_id JOIN cases c ON c.id = d.case_id JOIN parties p ON p.id = o.obligor_party_id
     WHERE o.org_id = ? AND o.state IN ('open', 'rejected') AND o.paused = 0 AND o.due_day < ? LIMIT 50`, actor.orgId, t,
    )).map((o) => ({ kind: 'late', title: `دیرکرد «${o.title}» — ${o.number}`, because: `${o.obligor} از مهلت ${showDay(o.due_day)} گذشته است؛ پیگیری یا اخطار لازم است`, link: `/cases/${o.case_id}?tab=obligations`, dueDay: o.due_day, urgency: 0 }));
});

/** Daily deadline check: 14 and 3 days before, and once when late. De-duplicated per obligation and kind. */
export async function obligationAlerts(deps: Deps): Promise<number> {
  const t = today(deps);
  let n = 0;
  for (const o of (await deps.db.all<ObligationRow & { case_id: number }>(
      "SELECT o.*, d.case_id FROM obligations o JOIN deals d ON d.id = o.deal_id WHERE o.state IN ('open', 'rejected') AND o.paused = 0 AND o.due_day <= ?", addDays(t, 14),
    ))) {
    const days = daysBetween(t, o.due_day);
    const kind = days < 0 ? 'late' : days <= 3 ? 'd3' : 'd14';
    if ((await deps.db.get('SELECT 1 FROM alerts_sent WHERE obligation_id = ? AND kind = ?', o.id, kind))) continue;
    await deps.db.run('INSERT INTO alerts_sent (obligation_id, kind, at) VALUES (?, ?, ?)', o.id, kind, nowIso(deps));
    const title = kind === 'late' ? 'تعهد از مهلت گذشت' : `${days.toLocaleString('fa-IR')} روز تا مهلت تعهد`;
    const body = `«${o.title}» — مهلت ${showDay(o.due_day)}`;
    await alert(deps, o.org_id, { partyId: o.obligor_party_id }, title, body, `/portal/cases/${o.case_id}`, `due:${o.id}:${kind}`);
    if (kind === 'late') await alert(deps, o.org_id, { role: 'broker' }, title, body, `/cases/${o.case_id}?tab=obligations`, `due-staff:${o.id}`);
    n++;
  }
  return n;
}

registerScheduler(obligationAlerts);
