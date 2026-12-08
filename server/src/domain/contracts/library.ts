/**
 * The contract library behind Settings → «قراردادها»: versioned templates (barter, purchase, pre-contract, quote) and a library of
 * clauses whose numbers («۱۰٪», «۰٫۱٪ در روز») are parameters, each change a new version that a second person approves.
 *
 * Rules: a proposal is a new version with status pending; someone with contracts.write other than its author approves or rejects it
 * (four eyes); drafts use the newest approved version, so a signed contract keeps the text it was made from; a template may use only
 * the known placeholders; a clause parameter is a short value, never text that changes the clause's meaning.
 * Never: edits or deletes a version in place; lets the author approve their own change.
 */
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { ensureContractTemplates } from './contracts.ts';

export type LibraryKind = 'template' | 'clause';
export interface ClauseParam { name: string; label: string; value: string }

/** Placeholders a template may use; each is filled from the deal or the quote when the text is made. */
export const TEMPLATE_PLACEHOLDERS: { key: string; label: string }[] = [
  { key: 'case_number', label: 'شمارهٔ پرونده' }, { key: 'today', label: 'تاریخ امروز' }, { key: 'parties', label: 'طرف‌ها' },
  { key: 'legs', label: 'اقلام معامله' }, { key: 'valuation', label: 'روش ارزش‌گذاری' }, { key: 'guarantees', label: 'ضمانت‌ها' },
  { key: 'clauses', label: 'بندهای روشن' }, { key: 'quote_lines', label: 'اقلام پیش‌فاکتور' }, { key: 'quote_total', label: 'جمع پیش‌فاکتور' },
  { key: 'valid_until', label: 'اعتبار پیش‌فاکتور' }, { key: 'note', label: 'یادداشت پیش‌نویس' },
];

export const TEMPLATE_KEY_LABEL: Record<string, string> = { barter: 'قرارداد تهاتر', purchase: 'قرارداد خرید', pre_contract: 'پیش‌قرارداد', quote: 'پیش‌فاکتور' };

/** The sample clauses (decision 0008: samples until the lawyer approves them); numbers are parameters. */
export const DEFAULT_CLAUSES: { key: string; title: string; body: string; params: ClauseParam[]; defaultOn: boolean }[] = [
  { key: 'staged_delivery', title: 'تحویل مرحله‌ای', defaultOn: true, params: [],
    body: 'هر قلم پس از تأیید ناظر یا مسئول مربوط در سامانه «انجام‌شده» محسوب می‌شود و سهم دارایی گیرنده به نسبت ارزش تأییدشده آزاد می‌شود.' },
  { key: 'retention', title: 'حسن انجام کار', defaultOn: true, params: [{ name: 'pct', label: 'درصد', value: '۱۰' }],
    body: 'از ارزش خدمات، {{pct}} درصد تا پایان دورهٔ تضمین نگه داشته می‌شود.' },
  { key: 'late_penalty', title: 'جریمهٔ تأخیر', defaultOn: false, params: [{ name: 'per_day', label: 'درصد در روز', value: '۰٫۱' }, { name: 'cap', label: 'سقف درصد', value: '۱۰' }],
    body: 'برای هر روز تأخیر در تحویل، {{per_day}} درصد از ارزش قلم دیرکرده تا سقف {{cap}} درصد کسر می‌شود.' },
  { key: 'guarantee', title: 'ضمانت انجام تعهد', defaultOn: false, params: [{ name: 'pct', label: 'درصد', value: '۱۰' }],
    body: 'هر طرف به اندازهٔ {{pct}} درصد ارزش تعهد خود ضمانت (چک، سفته یا ضمانت‌نامهٔ بانکی) می‌سپارد که پس از انجام کامل تعهد برگردانده می‌شود.' },
  { key: 'insurance', title: 'بیمه', defaultOn: false, params: [],
    body: 'بیمهٔ مسئولیت کارگاه و حمل کالا تا تحویل بر عهدهٔ تحویل‌دهنده است.' },
  { key: 'force_majeure', title: 'قوهٔ قاهره', defaultOn: true, params: [{ name: 'days', label: 'حداکثر روز', value: '۹۰' }],
    body: 'رویدادهای خارج از ارادهٔ طرفین تا {{days}} روز مهلت‌ها را به همان اندازه عقب می‌برد؛ بیش از آن، هر طرف می‌تواند فسخ قلم‌های انجام‌نشده را بخواهد.' },
  { key: 'dispute_ladder', title: 'حل اختلاف', defaultOn: true, params: [],
    body: '۱) اخطار رسمی با مهلت ۷ روز؛ ۲) مذاکره با میانجی‌گری کارگزار تا ۱۴ روز؛ ۳) کارشناسی مستقل تا ۲۱ روز؛ ۴) داوری مرضی‌الطرفین؛ ۵) اجرای رأی و ضمانت‌ها.' },
  { key: 'suspense', title: 'تعلیق در دورهٔ اختلاف', defaultOn: true, params: [],
    body: 'در دورهٔ اختلاف، ارزش قلم مورد اختلاف معلق می‌ماند و آزادسازی سهم مربوط متوقف می‌شود.' },
  { key: 'currency', title: 'تسویهٔ ارزی', defaultOn: false, params: [{ name: 'basis', label: 'نرخ مبنا', value: 'نرخ روز ثبت در سامانه' }],
    body: 'مبالغ ارزی با {{basis}} به ریال تسویه می‌شوند و اختلاف نرخ در روز تسویه جداگانه حساب می‌شود.' },
];

/** Stores the sample clauses (version 1, approved) if missing. */
export async function ensureClauses(deps: Deps): Promise<void> {
  let sort = 0;
  for (const c of DEFAULT_CLAUSES) {
    sort += 1;
    await deps.db.q.insertInto('contract_clauses').ignore().values({
      key: c.key, version: 1, title: c.title, body: c.body, params: JSON.stringify(c.params), default_on: c.defaultOn ? 1 : 0, sort, created_at: nowIso(deps),
    }).execute();
  }
}

export interface ClauseRow { id: number; key: string; version: number; title: string; body: string; params: ClauseParam[]; defaultOn: boolean; sort: number; status: string; note: string | null; createdBy: number | null; createdAt: string }

/** The newest approved version of every clause, in order. */
export async function approvedClauses(deps: Deps): Promise<ClauseRow[]> {
  await ensureClauses(deps);
  const rows = await deps.db.q.selectFrom('contract_clauses as c')
    .select(['c.id', 'c.key', 'c.version', 'c.title', 'c.body', 'c.params', 'c.default_on', 'c.sort', 'c.status', 'c.note', 'c.created_by', 'c.created_at'])
    .where('c.status', '=', 'approved')
    .where('c.version', '=', (eb) => eb.selectFrom('contract_clauses as d').select(sql<number>`MAX(d.version)`.as('v')).whereRef('d.key', '=', 'c.key').where('d.status', '=', 'approved'))
    .orderBy('c.sort').orderBy('c.id').execute();
  return rows.map(clauseOut);
}

function clauseOut(r: { id: number; key: string; version: number; title: string; body: string; params: string; default_on: number; sort: number; status: string; note: string | null; created_by: number | null; created_at: string }): ClauseRow {
  return { id: r.id, key: r.key, version: r.version, title: r.title, body: r.body, params: JSON.parse(r.params) as ClauseParam[], defaultOn: !!r.default_on, sort: r.sort, status: r.status, note: r.note, createdBy: r.created_by, createdAt: r.created_at };
}

/** A clause's text with its parameters filled (the given values first, then the clause's own). */
export function clauseText(c: Pick<ClauseRow, 'body' | 'params'>, values: Record<string, string> = {}): string {
  return c.params.reduce((t, p) => t.replaceAll(`{{${p.name}}}`, values[p.name] ?? p.value), c.body);
}

/** The numbered «ماده» block for a template: the given clause keys, or every clause that is on by default. */
export async function clausesBlock(deps: Deps, keys?: string[]): Promise<string> {
  const all = await approvedClauses(deps);
  const chosen = keys ? all.filter((c) => keys.includes(c.key)) : all.filter((c) => c.defaultOn);
  return chosen.map((c) => `ماده — ${c.title}: ${clauseText(c)}`).join('\n');
}

/** Everything the settings page shows: per template key and per clause key, the version in use, a waiting proposal and the history size. */
export async function contractLibrary(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  await ensureClauses(deps);
  await ensureContractTemplates(deps);
  const names = new Map((await deps.db.q.selectFrom('users').select(['id', 'display_name']).execute()).map((u) => [u.id, u.display_name]));
  const tpl = await deps.db.q.selectFrom('contract_templates')
    .select(['id', 'key', 'version', 'name', 'body', 'status', 'note', 'created_by', 'created_at']).orderBy('key').orderBy('version', 'desc').execute();
  const cls = await deps.db.q.selectFrom('contract_clauses')
    .select(['id', 'key', 'version', 'title', 'body', 'params', 'default_on', 'sort', 'status', 'note', 'created_by', 'created_at']).orderBy('sort').orderBy('key').orderBy('version', 'desc').execute();
  const group = <T extends { key: string; status: string; created_by: number | null }>(rows: T[]) => {
    const keys = [...new Set(rows.map((r) => r.key))];
    return keys.map((key) => {
      const mine = rows.filter((r) => r.key === key);
      const current = mine.find((r) => r.status === 'approved') ?? null;
      const pending = mine.find((r) => r.status === 'pending' && (!current || (r as unknown as { version: number }).version > (current as unknown as { version: number }).version)) ?? null;
      return { key, current, pending, pendingBy: pending?.created_by ? names.get(pending.created_by) ?? null : null, versions: mine.length };
    });
  };
  return {
    placeholders: TEMPLATE_PLACEHOLDERS,
    templates: group(tpl).map((g) => ({ ...g, label: TEMPLATE_KEY_LABEL[g.key] ?? g.current?.name ?? g.key,
      current: g.current && { id: g.current.id, version: g.current.version, name: g.current.name, body: g.current.body },
      pending: g.pending && { id: g.pending.id, version: g.pending.version, name: g.pending.name, body: g.pending.body, note: g.pending.note, mine: g.pending.created_by === actor.userId } })),
    clauses: group(cls).map((g) => ({ ...g,
      current: g.current && { ...clauseOut(g.current), createdBy: undefined },
      pending: g.pending && { ...clauseOut(g.pending), createdBy: undefined, mine: g.pending.created_by === actor.userId } })),
  };
}

const KNOWN = new Set(TEMPLATE_PLACEHOLDERS.map((p) => p.key));

/** Proposes a new version of a template; it waits for a second person. */
export async function proposeTemplate(deps: Deps, actor: Actor, key: string, input: { name: string; body: string; note?: string }): Promise<number> {
  requirePerm(actor, 'contracts.write');
  ensure(key in TEMPLATE_KEY_LABEL, 'این قالب را نمی‌شناسیم.', 'key');
  const name = input.name.trim();
  const body = input.body.replace(/\r\n/g, '\n').trim();
  ensure(name.length >= 2 && name.length <= 200, 'نام قالب را بنویسید.', 'name');
  ensure(body.length >= 20 && body.length <= 60000, 'متن قالب کوتاه است.', 'body');
  const unknown = [...body.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1]!).filter((k) => !KNOWN.has(k) && !k.startsWith('clause:'));
  ensure(!unknown.length, `این جای‌خالی‌ها را نمی‌شناسیم: ${unknown.join('، ')}`, 'body');
  await ensureContractTemplates(deps);
  return deps.db.tx(async () => {
    await deps.db.q.updateTable('contract_templates').set({ status: 'rejected', decided_by: actor.userId, decided_at: nowIso(deps) })
      .where('key', '=', key).where('status', '=', 'pending').execute();
    const { v } = await deps.db.q.selectFrom('contract_templates').select(sql<number>`COALESCE(MAX(version), 0) + 1`.as('v')).where('key', '=', key).executeTakeFirstOrThrow();
    const id = idOf(await deps.db.q.insertInto('contract_templates').values({
      key, version: Number(v), name, body, status: 'pending', note: input.note?.trim().slice(0, 500) || null, created_by: actor.userId, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await audit(deps, actor, 'template.propose', 'contract_template', id, { key, version: Number(v) });
    return id;
  });
}

/** Proposes a new clause (no key) or a new version of one; parameters are named in the text as {{name}}. */
export async function proposeClause(deps: Deps, actor: Actor, key: string | null, input: { title: string; body: string; params: ClauseParam[]; defaultOn: boolean; note?: string }): Promise<number> {
  requirePerm(actor, 'contracts.write');
  const title = input.title.trim();
  const body = input.body.replace(/\r\n/g, '\n').trim();
  ensure(title.length >= 2 && title.length <= 200, 'عنوان بند را بنویسید.', 'title');
  ensure(body.length >= 10 && body.length <= 5000, 'متن بند کوتاه است.', 'body');
  const named = [...new Set([...body.matchAll(/\{\{([a-z][a-z_0-9]{0,29})\}\}/g)].map((m) => m[1]!))];
  const params = named.map((name) => {
    const p = input.params.find((x) => x.name === name);
    ensure(p && p.value.trim().length > 0 && p.value.length <= 60, `مقدار «${name}» را بنویسید.`, 'params');
    return { name, label: (p.label || name).trim().slice(0, 40), value: p.value.trim() };
  });
  ensure(!/\{\{/.test(params.reduce((t, p) => t.replaceAll(`{{${p.name}}}`, ''), body)), 'نام جای‌خالی فقط حروف لاتین کوچک و _ است.', 'body');
  return deps.db.tx(async () => {
    await ensureClauses(deps);
    let k = key;
    let sort = 0;
    if (k) {
      const prev = await deps.db.q.selectFrom('contract_clauses').select('sort').where('key', '=', k).orderBy('version', 'desc').executeTakeFirst();
      if (!prev) throw new NotFound('بند پیدا نشد.');
      sort = prev.sort;
      await deps.db.q.updateTable('contract_clauses').set({ status: 'rejected', decided_by: actor.userId, decided_at: nowIso(deps) })
        .where('key', '=', k).where('status', '=', 'pending').execute();
    } else {
      const { n, s } = await deps.db.q.selectFrom('contract_clauses').select([sql<number>`COUNT(DISTINCT \`key\`)`.as('n'), sql<number>`COALESCE(MAX(sort), 0)`.as('s')]).executeTakeFirstOrThrow();
      k = `custom_${Number(n) + 1}`;
      sort = Number(s) + 1;
    }
    const { v } = await deps.db.q.selectFrom('contract_clauses').select(sql<number>`COALESCE(MAX(version), 0) + 1`.as('v')).where('key', '=', k).executeTakeFirstOrThrow();
    const id = idOf(await deps.db.q.insertInto('contract_clauses').values({
      key: k, version: Number(v), title, body, params: JSON.stringify(params), default_on: input.defaultOn ? 1 : 0, sort,
      status: 'pending', note: input.note?.trim().slice(0, 500) || null, created_by: actor.userId, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await audit(deps, actor, 'clause.propose', 'contract_clause', id, { key: k, version: Number(v) });
    return id;
  });
}

/** Approves or rejects a waiting version; never by its author. */
export async function decideLibrary(deps: Deps, actor: Actor, kind: LibraryKind, id: number, approve: boolean): Promise<void> {
  requirePerm(actor, 'contracts.write');
  const table = kind === 'template' ? 'contract_templates' : 'contract_clauses';
  await deps.db.tx(async () => {
    const row = await deps.db.q.selectFrom(table).select(['id', 'status', 'created_by']).where('id', '=', id).executeTakeFirst();
    if (!row) throw new NotFound(kind === 'template' ? 'قالب پیدا نشد.' : 'بند پیدا نشد.');
    ensure(row.status === 'pending', 'این نسخه منتظر تأیید نیست.', 'form');
    ensure(row.created_by !== actor.userId, 'تغییر را نفر دوم تأیید می‌کند، نه نویسندهٔ آن.', 'form');
    await deps.db.q.updateTable(table).set({ status: approve ? 'approved' : 'rejected', decided_by: actor.userId, decided_at: nowIso(deps) }).where('id', '=', id).execute();
    await audit(deps, actor, `${kind}.${approve ? 'approve' : 'reject'}`, table === 'contract_templates' ? 'contract_template' : 'contract_clause', id);
  });
}
