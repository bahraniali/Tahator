/**
 * Excel exports of the reports (decision 0029): cases, obligations, free tasks and — with ledger.read — account balances, one sheet each,
 * right-to-left, amounts in toman, days in the Persian calendar.
 *
 * Rules: reports.read for every sheet, ledger.read for the money sheet; every export is audited; the rows come from the same records as the pages.
 * Never: exports a sealed field (national id, bank account) or a password; exports for a party.
 */
import { audit, can, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import { xlsx, type Sheet } from '../../lib/xlsx.ts';
import { templateDef } from '../board/templates.ts';
import { accountNames } from '../ledger/ledger.ts';
import { health } from '../execution/obligations.ts';
import { BOARD_KIND_LABEL, CASE_STATUS_LABEL, OBLIGATION_KIND_LABEL, OBLIGATION_STATE_LABEL, TODO_PRIORITY_LABEL } from '../../../../shared/glossary.ts';
import { showDay } from '../../../../shared/time.ts';
import { sql } from 'kysely';

export type ExportKind = 'all' | 'cases' | 'obligations' | 'tasks' | 'ledger';
const toman = (rials: number) => Math.round(rials / 10);
const day = (d: string | null | undefined) => (d ? showDay(d.slice(0, 10)) : '');
const HEALTH_WORD = { green: 'طبق برنامه', yellow: 'نزدیک مهلت', red: 'دیرکرد' } as const;

async function casesSheet(deps: Deps): Promise<Sheet> {
  const rows = await deps.db.q.selectFrom('cases').select(['id', 'number', 'title', 'kind', 'stage_key', 'status', 'template_id', 'on_hold', 'disputed', 'created_at', 'closed_at']).orderBy('id').execute();
  const stageNames = new Map<number, Map<string, string>>();
  for (const id of [...new Set(rows.map((r) => r.template_id))]) stageNames.set(id, new Map((await templateDef(deps, id)).stages.map((s) => [s.key, s.name])));
  const parties = await deps.db.q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').select(['cp.case_id', 'p.name']).where('p.is_platform', '=', 0).execute();
  return {
    name: 'پرونده‌ها',
    rows: [['شماره', 'عنوان', 'نوع', 'مرحله', 'وضعیت', 'طرف‌ها', 'نگه‌داشته', 'اختلاف', 'تاریخ باز شدن', 'تاریخ بسته شدن'],
      ...rows.map((r) => [r.number, r.title, BOARD_KIND_LABEL[r.kind] ?? r.kind, stageNames.get(r.template_id)?.get(r.stage_key) ?? r.stage_key, CASE_STATUS_LABEL[r.status] ?? r.status,
        parties.filter((p) => p.case_id === r.id).map((p) => p.name).join('، '), r.on_hold ? 'بله' : '', r.disputed ? 'بله' : '', day(r.created_at), day(r.closed_at)])],
  };
}

async function obligationsSheet(deps: Deps): Promise<Sheet> {
  const t = today(deps);
  const rows = await deps.db.q.selectFrom('obligations as o').innerJoin('deals as d', 'd.id', 'o.deal_id').innerJoin('cases as c', 'c.id', 'd.case_id')
    .innerJoin('parties as a', 'a.id', 'o.obligor_party_id').innerJoin('parties as b', 'b.id', 'o.beneficiary_party_id')
    .select(['c.number', 'o.title', 'o.kind', 'o.state', 'o.due_day', 'o.paused', 'o.value_rials', 'o.accepted_at', 'o.received_at', 'a.name as obligor', 'b.name as beneficiary', 'o.id'])
    .where('d.status', '<>', 'cancelled').orderBy('o.due_day').orderBy('o.id').execute();
  const progress = new Map((await deps.db.q.selectFrom('obligation_reports as r').select(['r.obligation_id', 'r.pct'])
    .where('r.id', 'in', (eb) => eb.selectFrom('obligation_reports').select(sql<number>`MAX(id)`.as('m')).groupBy('obligation_id')).execute()).map((r) => [r.obligation_id, r.pct]));
  return {
    name: 'تعهدها',
    rows: [['پرونده', 'تعهد', 'نوع', 'متعهد', 'گیرنده', 'مهلت', 'وضعیت', 'سلامت', 'پیشرفت (٪)', 'مبلغ (تومان)', 'تأیید', 'دریافت'],
      ...rows.map((o) => [o.number, o.title, OBLIGATION_KIND_LABEL[o.kind] ?? o.kind, o.obligor, o.beneficiary, day(o.due_day), OBLIGATION_STATE_LABEL[o.state] ?? o.state,
        o.paused ? 'در اختلاف' : HEALTH_WORD[health({ state: o.state as 'open', due_day: o.due_day, paused: o.paused }, t)], progress.get(o.id) ?? null, toman(o.value_rials), day(o.accepted_at), day(o.received_at)])],
  };
}

async function tasksSheet(deps: Deps): Promise<Sheet> {
  const t = today(deps);
  const rows = await deps.db.q.selectFrom('todos as t').innerJoin('users as a', 'a.id', 't.assignee_user_id').innerJoin('users as c', 'c.id', 't.created_by')
    .select(['t.title', 'a.display_name as assignee', 'c.display_name as creator', 't.due_day', 't.priority', 't.state', 't.done_at']).where('t.state', '<>', 'cancelled').orderBy('t.state').orderBy('t.due_day').execute();
  return {
    name: 'کارها',
    rows: [['کار', 'مسئول', 'سپارنده', 'مهلت', 'اولویت', 'وضعیت', 'انجام'],
      ...rows.map((r) => [r.title, r.assignee, r.creator, day(r.due_day), TODO_PRIORITY_LABEL[r.priority] ?? '', r.state === 'done' ? 'انجام‌شده' : r.due_day && r.due_day < t ? 'عقب‌افتاده' : 'باز', day(r.done_at)])],
  };
}

async function ledgerSheet(deps: Deps): Promise<Sheet> {
  const rows = await deps.db.q.selectFrom('postings').select(['account', sql<number>`SUM(amount_rials)`.as('rials')]).groupBy('account').having(sql`SUM(amount_rials)`, '<>', 0).orderBy('account').execute();
  const names = await accountNames(deps);
  return { name: 'مانده حساب‌ها', rows: [['حساب', 'مانده (تومان)'], ...rows.map((r) => [names[r.account] ?? r.account, toman(Number(r.rials))])] };
}

/** The workbook for a kind ('all' gives every sheet the person may see). */
export async function exportReport(deps: Deps, actor: Actor, kind: ExportKind): Promise<{ body: Buffer; filename: string }> {
  requirePerm(actor, 'reports.read');
  ensure(['all', 'cases', 'obligations', 'tasks', 'ledger'].includes(kind), 'گزارش درست نیست.', 'kind');
  if (kind === 'ledger') requirePerm(actor, 'ledger.read');
  const sheets: Sheet[] = [];
  if (kind === 'all' || kind === 'cases') sheets.push(await casesSheet(deps));
  if (kind === 'all' || kind === 'obligations') sheets.push(await obligationsSheet(deps));
  if (kind === 'all' || kind === 'tasks') sheets.push(await tasksSheet(deps));
  if ((kind === 'all' && can(actor, 'ledger.read')) || kind === 'ledger') sheets.push(await ledgerSheet(deps));
  await audit(deps, actor, 'report.export', 'report', null, { kind, sheets: sheets.length });
  return { body: xlsx(sheets), filename: `tahator-${kind}-${today(deps)}.xlsx` };
}
