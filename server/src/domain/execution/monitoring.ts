/**
 * Two-sided monitoring (decision 0028): the receiver confirms «دریافت شد», either side reports progress, each case has a health score,
 * and a monthly report (Persian calendar month) is ready to read and print, with a notice to the parties once a month.
 *
 * Rules: a party acts only on obligations it receives (receipt) or gives (progress), filtered in SQL; staff report with evidence.write;
 *        the score is computed from records at the moment of the request (nothing typed by hand); the monthly notice goes once per case and month.
 * Never: lets the obligor confirm its own delivery; shows a party an obligation that is not its own.
 */
import { audit, canActForParty, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { assertCaseVisible, caseEvent, getCaseRow } from '../board/cases.ts';
import { dealIdsForCase } from '../deals/deals.ts';
import { alert } from '../alerts.ts';
import { registerScheduler } from '../../worker/worker.ts';
import { daysBetween, fromJalali, jalaliMonthLength, JALALI_MONTHS, toJalali } from '../../../../shared/time.ts';
import { idOf } from '../../db/db.ts';

async function obligation(deps: Deps, id: number) {
  const o = await deps.db.q.selectFrom('obligations as o').innerJoin('deals as d', 'd.id', 'o.deal_id')
    .select(['o.id', 'o.title', 'o.state', 'o.obligor_party_id', 'o.beneficiary_party_id', 'o.received_at', 'd.case_id']).where('o.id', '=', id).executeTakeFirst();
  if (!o) throw new NotFound('تعهد پیدا نشد.');
  return o;
}

/** The receiving party confirms it got what the obligation promised (once). */
export async function confirmReceipt(deps: Deps, actor: Actor, obligationId: number): Promise<void> {
  // the receiver from its portal, or the case expert recording what the receiver said by phone or in person (0041)
  const staff = actor.kind === 'staff';
  if (staff ? !canActForParty(actor) : actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  await deps.db.tx(async () => {
    const o = await obligation(deps, obligationId);
    if (!staff && o.beneficiary_party_id !== actor.partyId) throw new NotFound('تعهد پیدا نشد.');
    ensure(!o.received_at, 'قبلاً «دریافت شد» زده‌اید.', 'form');
    await deps.db.q.updateTable('obligations').set({ received_at: nowIso(deps), received_by: actor.userId }).where('id', '=', o.id).execute();
    await audit(deps, actor, 'obligation.received', 'obligation', o.id);
    await caseEvent(deps, actor, o.case_id, 'obligations', staff ? `دریافت «${o.title}» از طرف گیرنده ثبت شد.` : `گیرنده دریافت «${o.title}» را تأیید کرد.`);
    await alert(deps, { partyId: o.obligor_party_id }, 'گیرنده دریافت را تأیید کرد', `«${o.title}»`, `/portal/cases/${o.case_id}`, `received:${o.id}:obligor`);
    await alert(deps, { role: 'broker' }, 'دریافت تأیید شد', `«${o.title}»`, `/agreements/${o.case_id}?tab=obligations`, `received:${o.id}:staff`);
  });
}

/** A progress report on an obligation: the obligor from the portal, or staff with evidence.write. */
export async function reportProgress(deps: Deps, actor: Actor, obligationId: number, pct: number, note?: string): Promise<number> {
  const o = await obligation(deps, obligationId);
  if (actor.kind === 'party') { if (o.obligor_party_id !== actor.partyId) throw new NotFound('تعهد پیدا نشد.'); }
  else requirePerm(actor, 'evidence.write');
  ensure(Number.isInteger(pct) && pct >= 0 && pct <= 100, 'درصد پیشرفت بین ۰ تا ۱۰۰ است.', 'pct');
  ensure(!note || note.length <= 1000, 'توضیح بلند است.', 'note');
  ensure(o.state !== 'accepted', 'این تعهد تأیید شده است.', 'form');
  const id = idOf(await deps.db.q.insertInto('obligation_reports').values({
    obligation_id: o.id, party_id: actor.kind === 'party' ? actor.partyId! : null, user_id: actor.userId, pct, note: note?.trim() || null, at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await caseEvent(deps, actor, o.case_id, 'obligations', `گزارش پیشرفت «${o.title}»: ${pct.toLocaleString('fa-IR')}٪`);
  if (actor.kind === 'party') await alert(deps, { partyId: o.beneficiary_party_id }, 'گزارش پیشرفت تازه', `«${o.title}»: ${pct.toLocaleString('fa-IR')}٪`, `/portal/cases/${o.case_id}`, `progress:${id}`);
  return id;
}

export interface HealthInput { state: string; due_day: string; accepted_at: string | null; paused: number; received_at?: string | null }

/**
 * The health score of a set of obligations, 0 to 100: each obligation counts equally — accepted on time 1, accepted late 0.7,
 * not yet due 1 (0.8 within 7 days), late or rejected 0, paused for a dispute 0.3; each open dispute takes 10 off. No obligations: null.
 */
export function healthScore(obs: HealthInput[], todayDay: string, openDisputes = 0): number | null {
  if (!obs.length) return null;
  const part = (o: HealthInput): number => {
    if (o.state === 'accepted') return o.accepted_at && o.accepted_at.slice(0, 10) > o.due_day ? 0.7 : 1;
    if (o.paused) return 0.3;
    if (o.state === 'rejected' || o.due_day < todayDay) return 0;
    return daysBetween(todayDay, o.due_day) <= 7 ? 0.8 : 1;
  };
  const avg = obs.reduce((s, o) => s + part(o), 0) / obs.length;
  return Math.max(0, Math.min(100, Math.round(avg * 100) - openDisputes * 10));
}

/** Health of a case: score, counts and the word for it. A party gets the score of its own obligations. */
export async function caseHealth(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, caseId);
  await assertCaseVisible(deps, actor, c);
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return { score: null, word: null, total: 0, late: 0, received: 0 };
  let q = deps.db.q.selectFrom('obligations').select(['state', 'due_day', 'accepted_at', 'paused', 'received_at']).where('deal_id', 'in', ids);
  if (actor.kind === 'party') q = q.where((eb) => eb.or([eb('obligor_party_id', '=', actor.partyId!), eb('beneficiary_party_id', '=', actor.partyId!)]));
  const obs = await q.execute();
  const disputes = await deps.db.q.selectFrom('disputes').select('id').where('case_id', '=', c.id).where('status', '=', 'open').execute();
  const t = today(deps);
  const score = healthScore(obs, t, disputes.length);
  return {
    score, word: score == null ? null : score >= 80 ? 'خوب' : score >= 50 ? 'نیازمند توجه' : 'در خطر',
    total: obs.length, late: obs.filter((o) => o.state !== 'accepted' && o.due_day < t).length, received: obs.filter((o) => o.received_at).length,
  };
}

/** «1405-09» → first and last day and the month's name. */
export function monthRange(month: string): { from: string; to: string; name: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  ensure(m, 'ماه درست نیست.', 'month');
  const jy = Number(m[1]); const jm = Number(m[2]);
  ensure(jm >= 1 && jm <= 12, 'ماه درست نیست.', 'month');
  return { from: fromJalali(jy, jm, 1)!, to: fromJalali(jy, jm, jalaliMonthLength(jy, jm))!, name: `${JALALI_MONTHS[jm - 1]} ${jy.toLocaleString('fa-IR', { useGrouping: false })}` };
}

export function monthOf(day: string): string {
  const j = toJalali(day);
  return `${j.jy}-${String(j.jm).padStart(2, '0')}`;
}

/** The monthly report of a case (a party sees only its own obligations): health, obligations, receipts, progress and events of the month. */
export async function monthlyReport(deps: Deps, actor: Actor, caseId: number, month?: string) {
  const c = await getCaseRow(deps, caseId);
  await assertCaseVisible(deps, actor, c);
  const m = month || monthOf(today(deps));
  const r = monthRange(m);
  const ids = await dealIdsForCase(deps, c);
  let q = deps.db.q.selectFrom('obligations as o').innerJoin('parties as a', 'a.id', 'o.obligor_party_id').innerJoin('parties as b', 'b.id', 'o.beneficiary_party_id')
    .select(['o.id', 'o.title', 'o.kind', 'o.state', 'o.due_day as dueDay', 'o.value_rials as valueRials', 'o.accepted_at as acceptedAt', 'o.received_at as receivedAt', 'a.name as obligor', 'b.name as beneficiary']);
  q = ids.length ? q.where('o.deal_id', 'in', ids) : q.where('o.id', '=', 0);
  if (actor.kind === 'party') q = q.where((eb) => eb.or([eb('o.obligor_party_id', '=', actor.partyId!), eb('o.beneficiary_party_id', '=', actor.partyId!)]));
  const obs = await q.orderBy('o.due_day').orderBy('o.id').execute();
  const end = `${r.to}T23:59:59.999Z`;
  const reports = obs.length ? await deps.db.q.selectFrom('obligation_reports').select(['obligation_id as obligationId', 'pct', 'note', 'at'])
    .where('obligation_id', 'in', obs.map((o) => o.id)).where('at', '>=', r.from).where('at', '<=', end).orderBy('at').execute() : [];
  const events = await deps.db.q.selectFrom('case_events').select(['text', 'at']).where('case_id', '=', c.id)
    .where('kind', 'in', ['stage', 'contract', 'review', 'close', 'dispute', 'obligations']).where('at', '>=', r.from).where('at', '<=', end).orderBy('id').limit(200).execute();
  const contract = ids.length ? await deps.db.q.selectFrom('contracts').select(['version', 'sha256', 'verify_code as verifyCode']).where('deal_id', 'in', ids)
    .where('status', 'in', ['signed', 'registered']).orderBy('version', 'desc').limit(1).executeTakeFirst() : undefined;
  return {
    caseId: c.id, number: c.number, title: c.title, month: m, monthName: r.name, from: r.from, to: r.to, contract: contract ?? null,
    health: await caseHealth(deps, actor, caseId),
    obligations: obs.map((o) => ({ ...o, inMonth: o.dueDay >= r.from && o.dueDay <= r.to, progress: reports.filter((x) => x.obligationId === o.id).at(-1)?.pct ?? null })),
    reports, events,
  };
}

/** On the first days of a Persian month, tells the parties of each contracted case that last month's report is ready (once per case and month). */
export async function monthlyReportNotices(deps: Deps): Promise<number> {
  const t = today(deps);
  if (toJalali(t).jd > 3) return 0;
  const j = toJalali(t);
  const prev = j.jm === 1 ? `${j.jy - 1}-12` : `${j.jy}-${String(j.jm - 1).padStart(2, '0')}`;
  const cases = await deps.db.q.selectFrom('deals as d').innerJoin('cases as c', 'c.id', 'd.case_id').select(['c.id', 'c.number'])
    .where('d.status', 'in', ['contracted', 'executing', 'delivered']).where('c.status', '=', 'active').execute();
  let n = 0;
  for (const c of cases) {
    const r = await deps.db.q.insertInto('monthly_reports_sent').ignore().values({ case_id: c.id, month: prev, at: nowIso(deps) }).executeTakeFirst();
    if (!Number(r.numInsertedOrUpdatedRows ?? 0)) continue;
    const parties = await deps.db.q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').select('p.id').where('cp.case_id', '=', c.id).where('p.is_platform', '=', 0).execute();
    const name = monthRange(prev).name;
    for (const p of parties) await alert(deps, { partyId: p.id }, `گزارش ماه ${name}`, `پرونده ${c.number}: گزارش ماهانه آماده است.`, `/portal/cases/${c.id}/report?month=${prev}`, `monthly:${c.id}:${prev}:${p.id}`);
    n++;
  }
  return n;
}

registerScheduler(monthlyReportNotices);
