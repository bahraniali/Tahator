/**
 * Contracts: drafted from a versioned template and the approved deal, signed once, registered, and amended only as a new version.
 *
 * Rules: the text is rendered from the template plus the deal's legs, parties, guarantees and the dispute ladder; its SHA-256 is stored;
 * the person who signs is not the person who drafted (four eyes); signing commits the deal's asset shares in the same transaction,
 * so a unit taken meanwhile stops the signature with a clear message; a signed text never changes (a database trigger refuses).
 * Open (decision 0008): the template text is a working sample until the lawyer approves it; the draft says so on its first line.
 * Templates and clauses are edited in Settings → «قراردادها» as new versions a second person approves (library.ts); drafts use the newest approved one.
 * The builder (decision 0028) picks the template, the clauses with their numbers, special clauses, period and place; a special clause needs a
 * legal review by someone other than the drafter before signing; every version has a public verification code; an amendment is signed only
 * after every party of the case accepts it in the portal.
 * Signing needs a signed brokerage contract («قرارداد کارگزاری») with every builder and supplier of the agreement (decision 0037).
 * Never: rewrites a signed contract; lets a contract exist for an unapproved deal; signs an amendment a party has not accepted.
 */
import { postReferrerCommission } from '../ledger/commission.ts';
import { audit, canActForParty, requirePerm, nowIso, today, type Actor, type Deps } from '../context.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { randomBytes } from 'node:crypto';
import { sha256 } from '../../lib/crypto.ts';
import { caseEvent, getCaseRow, moveOnIfReady } from '../board/cases.ts';
import { missingMandates } from '../deals/mandates.ts';
import { commitDealShares, getDeal, legsOf } from '../deals/deals.ts';
import { formatToman } from '../../../../shared/money.ts';
import { tomanWords } from '../../../../shared/persian.ts';
import { showDay } from '../../../../shared/time.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { approvedClauses, clausesBlock, clauseText } from './library.ts';
import { showForeign } from '../ledger/currencies.ts';
import { alert } from '../alerts.ts';

const LAWYER_NOTE = 'پیش‌نویس از قالب نمونه — متن نهایی پیش از استفاده واقعی باید به تأیید وکیل مجموعه برسد.';

export const DEFAULT_CONTRACT_TEMPLATES: { key: string; name: string; body: string }[] = [
  {
    key: 'barter', name: 'قرارداد تهاتر',
    body: `{{note}}

قرارداد تهاتر شماره {{case_number}} — تاریخ {{today}}

طرفین:
{{parties}}

موضوع: مبادله اقلام زیر با ارزش‌گذاری «{{valuation}}».
{{legs}}

ضمانت‌ها:
{{guarantees}}

{{clauses}}`,
  },
  {
    key: 'purchase', name: 'قرارداد خرید',
    body: `{{note}}

قرارداد خرید شماره {{case_number}} — تاریخ {{today}}

طرفین:
{{parties}}

موضوع و مبلغ:
{{legs}}

ضمانت‌ها:
{{guarantees}}

{{clauses}}`,
  },
  {
    key: 'pre_contract', name: 'پیش‌قرارداد',
    body: `{{note}}

پیش‌قرارداد شماره {{case_number}} — تاریخ {{today}}

طرفین:
{{parties}}

طرفین توافق کردند که قرارداد اصلی را بر پایهٔ اقلام زیر ببندند:
{{legs}}

این پیش‌قرارداد تا امضای قرارداد اصلی معتبر است و تعهدی برای انتقال دارایی نمی‌سازد.

{{clauses}}`,
  },
  {
    key: 'quote', name: 'پیش‌فاکتور',
    body: `پیش‌فاکتور شماره {{case_number}} — تاریخ {{today}}

برای:
{{parties}}

اقلام:
{{quote_lines}}

جمع: {{quote_total}}
اعتبار تا: {{valid_until}}`,
  },
];

/** Stores the sample templates (version 1) if missing. */
export async function ensureContractTemplates(deps: Deps): Promise<void> {
  for (const t of DEFAULT_CONTRACT_TEMPLATES) {
    await deps.db.q.insertInto('contract_templates').ignore()
      .values({ key: t.key, version: 1, name: t.name, body: t.body, created_at: nowIso(deps) }).execute();
  }
}

export async function listTemplates(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  await ensureContractTemplates(deps);
  return await deps.db.q.selectFrom('contract_templates')
    .select(['id', 'key', 'version', 'name', 'body', 'created_at as createdAt'])
    .orderBy('key').orderBy('version', 'desc').execute();
}

const VALUATION_TEXT: Record<string, string> = { fixed: 'مبلغ ثابت به ریال', indexed: 'شاخص‌دار با بند تعدیل', area: 'متراژ ثابت' };
const LEG_KIND_TEXT: Record<string, string> = { goods: 'کالا', service: 'خدمت', cash: 'پول نقد', asset_share: 'سهم از دارایی', credit: 'اعتبار' };
const SIDE_TEXT: Record<string, string> = { builder: 'سازنده', supplier: 'تأمین‌کننده', buyer: 'خریدار', investor: 'سرمایه‌گذار', platform: 'کارگزار و واسط', landowner: 'مالک زمین' };
const GUARANTEE_TEXT: Record<string, string> = { cheque: 'چک', promissory_note: 'سفته', bank_guarantee: 'ضمانت‌نامه بانکی', power_of_attorney: 'وکالت', platform_guarantee: 'ضمانت مجموعه' };

/** What the builder chose; empty means the template's defaults. */
export interface ContractChoices {
  templateKey?: string;
  clauses?: { key: string; values?: Record<string, string> }[];
  custom?: { title: string; body: string }[];
  startDay?: string; endDay?: string; place?: string;
}
const BUILDER_TEMPLATES = ['barter', 'purchase', 'pre_contract'];
const DAYRX = /^\d{4}-\d{2}-\d{2}$/;

/** Checks the builder's choices against the approved library; returns them cleaned. */
export async function cleanChoices(deps: Deps, ch: ContractChoices | undefined): Promise<ContractChoices | null> {
  if (!ch) return null;
  const out: ContractChoices = {};
  if (ch.templateKey) { ensure(BUILDER_TEMPLATES.includes(ch.templateKey), 'نوع قرارداد درست نیست.', 'templateKey'); out.templateKey = ch.templateKey; }
  if (ch.clauses) {
    const lib = new Map((await approvedClauses(deps)).map((c) => [c.key, c]));
    ensure(ch.clauses.length <= 40, 'بندها بیش از حد است.', 'clauses');
    out.clauses = ch.clauses.map((x) => {
      const c = lib.get(String(x.key));
      ensure(c, 'یکی از بندها در کتابخانه نیست یا تأیید نشده.', 'clauses');
      const values: Record<string, string> = {};
      for (const p of c.params) {
        const v = x.values?.[p.name];
        if (v != null && String(v).trim() && String(v).trim() !== p.value) { ensure(String(v).length <= 200, `مقدار «${p.label}» بلند است.`, 'clauses'); values[p.name] = String(v).trim(); }
      }
      return Object.keys(values).length ? { key: c.key, values } : { key: c.key };
    });
  }
  if (ch.custom?.length) {
    ensure(ch.custom.length <= 10, 'بیش از ۱۰ بند ویژه نمی‌شود.', 'custom');
    out.custom = ch.custom.map((x) => {
      const title = String(x.title ?? '').trim(); const body = String(x.body ?? '').trim();
      ensure(title && title.length <= 100 && body && body.length <= 3000, 'عنوان و متن هر بند ویژه را بنویسید.', 'custom');
      return { title, body };
    });
  }
  if (ch.startDay) { ensure(DAYRX.test(ch.startDay), 'تاریخ شروع درست نیست.', 'startDay'); out.startDay = ch.startDay; }
  if (ch.endDay) { ensure(DAYRX.test(ch.endDay) && (!ch.startDay || ch.endDay >= ch.startDay), 'پایان باید بعد از شروع باشد.', 'endDay'); out.endDay = ch.endDay; }
  if (ch.place?.trim()) { ensure(ch.place.trim().length <= 200, 'محل اجرا بلند است.', 'place'); out.place = ch.place.trim(); }
  return out;
}

async function chosenClauses(deps: Deps, ch: ContractChoices | null): Promise<string> {
  if (!ch?.clauses && !ch?.custom) return await clausesBlock(deps);
  const lib = new Map((await approvedClauses(deps)).map((c) => [c.key, c]));
  const fromLib = ch.clauses ? ch.clauses.map((x) => { const c = lib.get(x.key); return c ? `ماده — ${c.title}: ${clauseText(c, x.values)}` : ''; }).filter(Boolean)
    : (await clausesBlock(deps)).split('\n').filter(Boolean);
  const special = (ch.custom ?? []).map((x) => `ماده ویژه — ${x.title}: ${x.body}`);
  return [...fromLib, ...special].join('\n');
}

function footer(ch: ContractChoices | null, verifyCode: string): string {
  const lines: string[] = [];
  if (ch?.startDay || ch?.endDay) lines.push(`مدت قرارداد: ${ch.startDay ? `از ${showDay(ch.startDay)}` : ''}${ch.endDay ? ` تا ${showDay(ch.endDay)}` : ''}`.trim());
  if (ch?.place) lines.push(`محل اجرا: ${ch.place}`);
  lines.push(`کد استعلام اصالت این متن: ${verifyCode} (صفحهٔ «استعلام قرارداد» در سامانه)`);
  return `\n\n${lines.join('\n')}`;
}

async function render(deps: Deps, dealId: number, templateBody: string, ch: ContractChoices | null = null, verifyCode = ''): Promise<string> {
  const d = await getDeal(deps, dealId);
  const c = await getCaseRow(deps, d.case_id);
  const names = new Map((await deps.db.q.selectFrom('parties').select(['id', 'name']).execute()).map((p) => [p.id, p.name]));
  const parties = (await deps.db.q.selectFrom('case_parties').select(['party_id', 'side']).where('case_id', '=', c.id).orderBy('side').execute())
    .map((p) => `- ${names.get(p.party_id)} (${SIDE_TEXT[p.side] ?? p.side})`).join('\n');
  const curs = new Map((await deps.db.q.selectFrom('currencies').select(['code', 'name', 'decimals']).execute()).map((c) => [c.code, c]));
  const fxText = (l: { currency?: string | null; amount_minor?: number | null; rate_rials?: number | null }) => {
    const c = l.currency ? curs.get(l.currency) : undefined;
    return c && l.amount_minor && l.rate_rials ? ` (${showForeign(l.amount_minor, c)} به نرخ ${formatToman(l.rate_rials)})` : '';
  };
  const legs = (await legsOf(deps, dealId)).map((l, i) => {
    const share = l.share_bp ? ` — ${(l.share_bp / 100).toLocaleString('fa-IR')}٪` : '';
    const ret = l.kind === 'service' ? ' — ۱۰٪ حسن انجام کار' : '';
    return `${(i + 1).toLocaleString('fa-IR')}. ${LEG_KIND_TEXT[l.kind]}: ${l.title}${share} — از ${names.get(l.from_party_id)} به ${names.get(l.to_party_id)} — ارزش ${formatToman(l.value_rials)} (${tomanWords(l.value_rials)})${fxText(l)}${l.due_day ? ` — سررسید ${showDay(l.due_day)}` : ''}${ret}${l.condition_text ? ` — شرط: ${l.condition_text}` : ''}`;
  }).join('\n');
  const guarantees = (await deps.db.q.selectFrom('guarantees').select(['party_id', 'kind', 'amount_rials']).where('deal_id', '=', dealId).where('status', '=', 'held').execute())
    .map((g) => `- ${GUARANTEE_TEXT[g.kind]} از ${names.get(g.party_id)} به مبلغ ${formatToman(g.amount_rials)} (${tomanWords(g.amount_rials)})`).join('\n') || '- (هنوز ثبت نشده)';
  const clauseByKey = new Map<string, string>();
  for (const k of [...templateBody.matchAll(/\{\{clause:([a-z_0-9]+)\}\}/g)].map((m) => m[1]!)) clauseByKey.set(k, await clausesBlock(deps, [k]));
  const valuation = VALUATION_TEXT[d.valuation_method] + (d.index_name ? ` (${d.index_name})` : '');
  return templateBody
    .replaceAll('{{note}}', LAWYER_NOTE).replaceAll('{{case_number}}', c.number).replaceAll('{{today}}', showDay(today(deps)))
    .replaceAll('{{parties}}', parties).replaceAll('{{legs}}', legs).replaceAll('{{guarantees}}', guarantees).replaceAll('{{valuation}}', valuation)
    .replaceAll('{{clauses}}', await chosenClauses(deps, ch)).replace(/\{\{clause:([a-z_0-9]+)\}\}/g, (_, k: string) => clauseByKey.get(k) ?? '')
    .replaceAll('{{quote_lines}}', '').replaceAll('{{quote_total}}', '').replaceAll('{{valid_until}}', '') + (verifyCode ? footer(ch, verifyCode) : '');
}

const newCode = () => randomBytes(9).toString('base64url').replace(/[-_]/g, 'x').slice(0, 12).toUpperCase();

/** The text a choice would give, without saving (the builder's preview). */
export async function previewContract(deps: Deps, actor: Actor, dealId: number, choices?: ContractChoices): Promise<{ body: string; needsLegal: boolean }> {
  if (!canActForParty(actor)) throw new Forbidden(); // legal or the case expert (0041)
  const ch = await cleanChoices(deps, choices);
  const tpl = await templateFor(deps, dealId, ch);
  return { body: await render(deps, dealId, tpl.body, ch, '••••••••••••'), needsLegal: !!ch?.custom?.length };
}

async function templateFor(deps: Deps, dealId: number, ch: ContractChoices | null) {
  const d = await getDeal(deps, dealId);
  await ensureContractTemplates(deps);
  const key = ch?.templateKey ?? (d.kind === 'purchase' ? 'purchase' : 'barter');
  return await deps.db.q.selectFrom('contract_templates').select(['id', 'body'])
    .where('key', '=', key).where('status', '=', 'approved').orderBy('version', 'desc').limit(1).executeTakeFirstOrThrow();
}

interface ContractRow { id: number; deal_id: number; template_id: number; version: number; body: string; sha256: string; status: string; created_by: number; previous_id: number | null }

async function getContract(deps: Deps, id: number): Promise<ContractRow> {
  const r = await deps.db.q.selectFrom('contracts')
    .select(['id', 'deal_id', 'template_id', 'version', 'body', 'sha256', 'status', 'created_by', 'previous_id'])
    .where('id', '=', id).executeTakeFirst();
  if (!r) throw new NotFound('قرارداد پیدا نشد.');
  return r;
}

async function newVersion(deps: Deps, actor: Actor, dealId: number, previousId: number | null, ch: ContractChoices | null, reason: string | null = null): Promise<number> {
  const tpl = await templateFor(deps, dealId, ch);
  const code = newCode();
  const body = await render(deps, dealId, tpl.body, ch, code);
  const { v } = await deps.db.q.selectFrom('contracts')
    .select(sql<number>`COALESCE(MAX(version), 0) + 1`.as('v')).where('deal_id', '=', dealId).executeTakeFirstOrThrow();
  await deps.db.q.updateTable('contracts').set({ status: 'void' }).where('deal_id', '=', dealId).where('status', '=', 'draft').execute();
  return idOf(await deps.db.q.insertInto('contracts').values({
    deal_id: dealId, template_id: tpl.id, version: Number(v), body, sha256: sha256(body), previous_id: previousId, created_by: actor.userId, created_at: nowIso(deps),
    choices: ch ? JSON.stringify(ch) : null, needs_legal: ch?.custom?.length ? 1 : 0, verify_code: code, amend_reason: reason,
  }).executeTakeFirst());
}

/** Drafts the contract of an approved deal (a fresh draft replaces an unsigned one). */
export async function draftContract(deps: Deps, actor: Actor, dealId: number, choices?: ContractChoices): Promise<number> {
  if (!canActForParty(actor)) throw new Forbidden(); // legal or the case expert (0041)
  const ch = await cleanChoices(deps, choices);
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, dealId);
      ensure(d.status === 'approved', d.status === 'draft' ? 'قرارداد فقط برای معامله تأییدشده تنظیم می‌شود.' : 'این معامله قرارداد امضاشده دارد؛ برای تغییر، الحاقیه بزنید.', 'form');
      const id = await newVersion(deps, actor, dealId, null, ch);
      await caseEvent(deps, actor, d.case_id, 'contract', ch?.custom?.length ? 'پیش‌نویس قرارداد با بند ویژه تنظیم شد؛ بازبینی حقوقی لازم است.' : 'پیش‌نویس قرارداد تنظیم شد.');
      return id;
    });
}

/** Records that both sides signed a draft (legal or the case expert, the drafter too; decision 0041); commits the asset shares in the same transaction. */
export async function signContract(deps: Deps, actor: Actor, contractId: number): Promise<void> {
  if (!canActForParty(actor)) throw new Forbidden();
  await deps.db.tx(async () => {
        const k = await getContract(deps, contractId);
        ensure(k.status === 'draft', 'فقط پیش‌نویس امضا می‌شود.', 'form');
        const d = await getDeal(deps, k.deal_id);
        ensure(['approved', 'contracted', 'executing'].includes(d.status), 'معامله در وضعیتی نیست که قرارداد امضا شود.', 'form');
        ensure(sha256(k.body) === k.sha256, 'متن قرارداد با اثر انگشت ذخیره‌شده نمی‌خواند.', 'form');
        const extra = await deps.db.q.selectFrom('contracts').select(['needs_legal', 'legal_by']).where('id', '=', k.id).executeTakeFirstOrThrow();
        ensure(!extra.needs_legal || extra.legal_by, 'این متن بند ویژه دارد؛ اول بازبینی حقوقی لازم است.', 'form');
        if (k.previous_id) {
          const waiting = await partiesYetToAccept(deps, k.id);
          ensure(!waiting.length, `الحاقیه هنوز پذیرفته نشده: ${waiting.join('، ')}`, 'form');
        }
        const unsigned = await missingMandates(deps, d.case_id);
        ensure(!unsigned.length, `قرارداد کارگزاری ${unsigned.join('، ')} هنوز امضا نشده است.`, 'form');
        await commitDealShares(deps, actor, d.id);
        await deps.db.q.updateTable('contracts').set({ status: 'signed', signed_at: nowIso(deps), signed_by: actor.userId }).where('id', '=', k.id).execute();
        if (k.previous_id) await deps.db.q.updateTable('contracts').set({ status: 'void' }).where('id', '=', k.previous_id).execute();
        if (d.status === 'approved') {
          await deps.db.q.updateTable('deals').set({ status: 'contracted' }).where('id', '=', d.id).execute();
          await postReferrerCommission(deps, actor, d.id);
        }
        await audit(deps, actor, 'contract.sign', 'contract', k.id, { sha256: k.sha256 });
        await caseEvent(deps, actor, d.case_id, 'contract', `قرارداد نسخه ${k.version.toLocaleString('fa-IR')} امضا شد.`);
        await moveOnIfReady(deps, actor, d.case_id, 'contract');
      });
}

/** Records the notary registration code of a signed contract. */
export async function registerContract(deps: Deps, actor: Actor, contractId: number, code: string): Promise<void> {
  requirePerm(actor, 'contracts.write');
  ensure(code?.trim(), 'شماره ثبت دفترخانه را بنویسید.', 'code');
  await deps.db.tx(async () => {
        const k = await getContract(deps, contractId);
        ensure(k.status === 'signed', 'فقط قرارداد امضاشده ثبت می‌شود.', 'form');
        await deps.db.q.updateTable('contracts').set({ status: 'registered', registration_code: code.trim() }).where('id', '=', k.id).execute();
        const d = await getDeal(deps, k.deal_id);
        await caseEvent(deps, actor, d.case_id, 'contract', 'قرارداد در دفترخانه ثبت شد.');
      });
}

/** Starts an amendment: a new draft version that will replace the signed one when it is signed. */
export async function amendContract(deps: Deps, actor: Actor, contractId: number, reason: string, choices?: ContractChoices): Promise<number> {
  requirePerm(actor, 'contracts.write');
  ensure(reason?.trim(), 'دلیل الحاقیه را بنویسید.', 'reason');
  return await deps.db.tx(async () => {
      const k = await getContract(deps, contractId);
      ensure(k.status === 'signed' || k.status === 'registered', 'الحاقیه فقط برای قرارداد امضاشده است.', 'form');
      const prev = await deps.db.q.selectFrom('contracts').select('choices').where('id', '=', k.id).executeTakeFirstOrThrow();
      const ch = choices ? await cleanChoices(deps, choices) : prev.choices ? (JSON.parse(prev.choices) as ContractChoices) : null;
      const id = await newVersion(deps, actor, k.deal_id, k.id, ch, reason.trim());
      const d = await getDeal(deps, k.deal_id);
      await caseEvent(deps, actor, d.case_id, 'contract', `الحاقیه شروع شد: ${reason.trim()}`);
      for (const p of await contractParties(deps, id)) await alert(deps, { partyId: p.id }, 'الحاقیه برای پذیرش شما', `«${reason.trim()}» — پرونده ${(await getCaseRow(deps, d.case_id)).number}`, `/portal/cases/${d.case_id}`, `amend:${id}:${p.id}`);
      return id;
    });
}

/** The parties of a contract's case who must accept an amendment (everyone but the company itself). */
async function contractParties(deps: Deps, contractId: number): Promise<{ id: number; name: string }[]> {
  return await deps.db.q.selectFrom('contracts as k').innerJoin('deals as d', 'd.id', 'k.deal_id').innerJoin('case_parties as cp', 'cp.case_id', 'd.case_id')
    .innerJoin('parties as p', 'p.id', 'cp.party_id').select(['p.id', 'p.name']).distinct()
    .where('k.id', '=', contractId).where('p.is_platform', '=', 0).orderBy('p.id').execute();
}

async function partiesYetToAccept(deps: Deps, contractId: number): Promise<string[]> {
  return (await partiesYetToDecide(deps, contractId, true)).map((p) => p.name);
}

/** The parties who have not accepted an amendment yet (or, with `acceptedOnly` false, have not answered at all). */
async function partiesYetToDecide(deps: Deps, contractId: number, acceptedOnly = false): Promise<{ id: number; name: string }[]> {
  let q = deps.db.q.selectFrom('contract_acceptances').select('party_id').where('contract_id', '=', contractId);
  if (acceptedOnly) q = q.where('decision', '=', 'accept');
  const done = new Set((await q.execute()).map((r) => r.party_id));
  return (await contractParties(deps, contractId)).filter((p) => !done.has(p.id));
}

/** Legal review of a text with a special clause (the drafter may record it; decision 0041). */
export async function legalReview(deps: Deps, actor: Actor, contractId: number): Promise<void> {
  requirePerm(actor, 'contracts.write');
  await deps.db.tx(async () => {
    const k = await deps.db.q.selectFrom('contracts').select(['id', 'status', 'needs_legal', 'legal_by', 'created_by', 'deal_id']).where('id', '=', contractId).executeTakeFirst();
    if (!k) throw new NotFound('قرارداد پیدا نشد.');
    ensure(k.status === 'draft', 'فقط پیش‌نویس بازبینی می‌شود.', 'form');
    ensure(k.needs_legal && !k.legal_by, 'این متن بازبینی حقوقی لازم ندارد یا انجام شده.', 'form');
    await deps.db.q.updateTable('contracts').set({ legal_by: actor.userId, legal_at: nowIso(deps) }).where('id', '=', k.id).execute();
    await audit(deps, actor, 'contract.legal', 'contract', k.id);
    await caseEvent(deps, actor, (await getDeal(deps, k.deal_id)).case_id, 'contract', 'بازبینی حقوقی بند ویژه انجام شد.');
  });
}

/**
 * A party accepts or rejects an amendment of its own case: from its portal, or recorded by legal or the case expert after a call or a
 * meeting (then `partyId` names the party; decision 0039).
 */
export async function decideAmendment(deps: Deps, actor: Actor, contractId: number, accept: boolean, reason?: string, onBehalfOf?: number): Promise<void> {
  const staff = actor.kind === 'staff';
  if (staff) { if (!canActForParty(actor)) throw new Forbidden(); ensure(onBehalfOf, 'بنویسید پاسخ کدام طرف است.', 'partyId'); }
  else if (actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  const partyId: number = staff ? Number(onBehalfOf) : actor.partyId!;
  await deps.db.tx(async () => {
    const k = await deps.db.q.selectFrom('contracts').select(['id', 'status', 'previous_id', 'deal_id']).where('id', '=', contractId).executeTakeFirst();
    const mine = k ? (await contractParties(deps, k.id)).some((p) => p.id === partyId) : false;
    if (!k || !mine || !k.previous_id) throw new NotFound('الحاقیه پیدا نشد.');
    ensure(k.status === 'draft', 'این الحاقیه دیگر منتظر تصمیم نیست.', 'form');
    ensure(accept || reason?.trim(), 'دلیل نپذیرفتن را بنویسید.', 'reason');
    const old = await deps.db.q.selectFrom('contract_acceptances').select('decision').where('contract_id', '=', k.id).where('party_id', '=', partyId).executeTakeFirst();
    ensure(!old, staff ? 'پاسخ این طرف قبلاً ثبت شده است.' : 'شما قبلاً تصمیم گرفته‌اید.', 'form');
    await deps.db.q.insertInto('contract_acceptances').values({ contract_id: k.id, party_id: partyId, decision: accept ? 'accept' : 'reject', reason: reason?.trim() || null, user_id: actor.userId, at: nowIso(deps) }).execute();
    const d = await getDeal(deps, k.deal_id);
    const name = (await deps.db.q.selectFrom('parties').select('name').where('id', '=', partyId).executeTakeFirstOrThrow()).name;
    await caseEvent(deps, actor, d.case_id, 'contract', `${accept ? `${name} الحاقیه را پذیرفت` : `${name} الحاقیه را نپذیرفت: ${reason!.trim()}`}${staff ? ` (ثبت ${actor.name})` : ''}.`);
    await alert(deps, { role: 'legal' }, accept ? 'الحاقیه پذیرفته شد' : 'الحاقیه رد شد', `${name} — پرونده ${(await getCaseRow(deps, d.case_id)).number}`, `/agreements/${d.case_id}?tab=contract`, `amend-decide:${k.id}:${actor.partyId}`);
  });
}

/** Public check of a text by its code: only what proves the text (no names, no amounts). */
export async function verifyContract(deps: Deps, code: string) {
  const c = String(code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{12}$/.test(c)) throw new NotFound('کد درست نیست.');
  const k = await deps.db.q.selectFrom('contracts as k').innerJoin('deals as d', 'd.id', 'k.deal_id').innerJoin('cases as c', 'c.id', 'd.case_id')
    .select(['k.version', 'k.status', 'k.sha256', 'k.signed_at as signedAt', 'k.created_at as createdAt', 'c.number', 'k.registration_code as registrationCode'])
    .where('k.verify_code', '=', c).executeTakeFirst();
  if (!k) throw new NotFound('قراردادی با این کد نیست.');
  return { ...k, registered: !!k.registrationCode, registrationCode: undefined };
}

/** What the builder needs: templates, approved clauses, and earlier contracts with the same parties («مثل قرارداد قبلی»). */
export async function builderData(deps: Deps, actor: Actor, dealId: number) {
  if (!canActForParty(actor)) throw new Forbidden(); // legal or the case expert (0041)
  await ensureContractTemplates(deps);
  const d = await getDeal(deps, dealId);
  const templates = (await deps.db.q.selectFrom('contract_templates').select(['key', 'name']).where('status', '=', 'approved').where('key', 'in', BUILDER_TEMPLATES).orderBy('key').orderBy('version', 'desc').execute())
    .filter((t, i, a) => a.findIndex((x) => x.key === t.key) === i);
  const parties = (await deps.db.q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').select('p.id').where('cp.case_id', '=', d.case_id).where('p.is_platform', '=', 0).execute()).map((p) => p.id);
  const previous = parties.length ? await deps.db.q.selectFrom('contracts as k').innerJoin('deals as dd', 'dd.id', 'k.deal_id').innerJoin('cases as c', 'c.id', 'dd.case_id')
    .select(['k.id', 'k.version', 'k.choices', 'c.number', 'c.title', 'k.signed_at as signedAt'])
    .where('k.status', 'in', ['signed', 'registered']).where('k.deal_id', '<>', dealId).where('k.choices', 'is not', null)
    .where('dd.case_id', 'in', (eb) => eb.selectFrom('case_parties').select('case_id').where('party_id', 'in', parties))
    .orderBy('k.id', 'desc').limit(5).execute() : [];
  return {
    defaultTemplate: d.kind === 'purchase' ? 'purchase' : 'barter',
    templates,
    clauses: (await approvedClauses(deps)).map((c) => ({ key: c.key, title: c.title, body: c.body, params: c.params, defaultOn: c.defaultOn })),
    previous: previous.map((p) => ({ id: p.id, version: p.version, number: p.number, title: p.title, signedAt: p.signedAt, choices: JSON.parse(p.choices!) as ContractChoices })),
  };
}

/** Contracts of a deal, newest first. */
export async function contractsOfDeal(deps: Deps, dealId: number) {
  const rows = await deps.db.q.selectFrom('contracts as c')
    .innerJoin('users as u', 'u.id', 'c.created_by')
    .leftJoin('users as s', 's.id', 'c.signed_by')
    .select(['c.id', 'c.version', 'c.status', 'c.sha256', 'c.body', 'c.signed_at as signedAt', 'c.registration_code as registrationCode',
      'c.previous_id as previousId', 'c.created_at as createdAt', 'u.display_name as createdBy', 's.display_name as signedBy',
      'c.needs_legal as needsLegal', 'c.legal_at as legalAt', 'c.verify_code as verifyCode', 'c.amend_reason as amendReason', 'c.choices'])
    .where('c.deal_id', '=', dealId).orderBy('c.version', 'desc').execute();
  const acc = rows.length ? await deps.db.q.selectFrom('contract_acceptances as a').innerJoin('parties as p', 'p.id', 'a.party_id')
    .select(['a.contract_id', 'p.name', 'a.decision', 'a.reason']).where('a.contract_id', 'in', rows.map((r) => r.id)).execute() : [];
  const out = [];
  for (const r of rows) {
    const waiting = r.previousId && r.status === 'draft' ? await partiesYetToAccept(deps, r.id) : [];
    const unanswered = r.previousId && r.status === 'draft' ? await partiesYetToDecide(deps, r.id) : [];
    out.push({ ...r, needsLegal: !!r.needsLegal, choices: r.choices ? JSON.parse(r.choices) as ContractChoices : null,
      acceptances: acc.filter((a) => a.contract_id === r.id).map((a) => ({ name: a.name, decision: a.decision, reason: a.reason })), waitingFor: waiting, unanswered });
  }
  return out;
}
