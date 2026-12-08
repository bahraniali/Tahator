/**
 * Contracts: drafted from a versioned template and the approved deal, signed once, registered, and amended only as a new version.
 *
 * Rules: the text is rendered from the template plus the deal's legs, parties, guarantees and the dispute ladder; its SHA-256 is stored;
 * the person who signs is not the person who drafted (four eyes); signing commits the deal's asset shares in the same transaction,
 * so a unit taken meanwhile stops the signature with a clear message; a signed text never changes (a database trigger refuses).
 * Open (decision 0008): the template text is a working sample until the lawyer approves it; the draft says so on its first line.
 * Templates and clauses are edited in Settings → «قراردادها» as new versions a second person approves (library.ts); drafts use the newest approved one.
 * Never: rewrites a signed contract; lets a contract exist for an unapproved deal.
 */
import { audit, requirePerm, nowIso, today, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { sha256 } from '../../lib/crypto.ts';
import { autoDone, caseEvent, getCaseRow } from '../board/cases.ts';
import { commitDealShares, getDeal, legsOf } from '../deals/deals.ts';
import { formatToman } from '../../../../shared/money.ts';
import { showDay } from '../../../../shared/time.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { clausesBlock } from './library.ts';
import { showForeign } from '../ledger/currencies.ts';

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

async function render(deps: Deps, dealId: number, templateBody: string): Promise<string> {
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
    return `${(i + 1).toLocaleString('fa-IR')}. ${LEG_KIND_TEXT[l.kind]}: ${l.title}${share} — از ${names.get(l.from_party_id)} به ${names.get(l.to_party_id)} — ارزش ${formatToman(l.value_rials)}${fxText(l)}${l.due_day ? ` — سررسید ${showDay(l.due_day)}` : ''}${ret}${l.condition_text ? ` — شرط: ${l.condition_text}` : ''}`;
  }).join('\n');
  const guarantees = (await deps.db.q.selectFrom('guarantees').select(['party_id', 'kind', 'amount_rials']).where('deal_id', '=', dealId).where('status', '=', 'held').execute())
    .map((g) => `- ${GUARANTEE_TEXT[g.kind]} از ${names.get(g.party_id)} به مبلغ ${formatToman(g.amount_rials)}`).join('\n') || '- (هنوز ثبت نشده)';
  const clauseByKey = new Map<string, string>();
  for (const k of [...templateBody.matchAll(/\{\{clause:([a-z_0-9]+)\}\}/g)].map((m) => m[1]!)) clauseByKey.set(k, await clausesBlock(deps, [k]));
  const valuation = VALUATION_TEXT[d.valuation_method] + (d.index_name ? ` (${d.index_name})` : '');
  return templateBody
    .replaceAll('{{note}}', LAWYER_NOTE).replaceAll('{{case_number}}', c.number).replaceAll('{{today}}', showDay(today(deps)))
    .replaceAll('{{parties}}', parties).replaceAll('{{legs}}', legs).replaceAll('{{guarantees}}', guarantees).replaceAll('{{valuation}}', valuation)
    .replaceAll('{{clauses}}', await clausesBlock(deps)).replace(/\{\{clause:([a-z_0-9]+)\}\}/g, (_, k: string) => clauseByKey.get(k) ?? '')
    .replaceAll('{{quote_lines}}', '').replaceAll('{{quote_total}}', '').replaceAll('{{valid_until}}', '');
}

interface ContractRow { id: number; deal_id: number; template_id: number; version: number; body: string; sha256: string; status: string; created_by: number; previous_id: number | null }

async function getContract(deps: Deps, id: number): Promise<ContractRow> {
  const r = await deps.db.q.selectFrom('contracts')
    .select(['id', 'deal_id', 'template_id', 'version', 'body', 'sha256', 'status', 'created_by', 'previous_id'])
    .where('id', '=', id).executeTakeFirst();
  if (!r) throw new NotFound('قرارداد پیدا نشد.');
  return r;
}

async function newVersion(deps: Deps, actor: Actor, dealId: number, previousId: number | null): Promise<number> {
  const d = await getDeal(deps, dealId);
  await ensureContractTemplates(deps);
  const key = d.kind === 'purchase' ? 'purchase' : 'barter';
  const tpl = await deps.db.q.selectFrom('contract_templates').select(['id', 'body'])
    .where('key', '=', key).where('status', '=', 'approved').orderBy('version', 'desc').limit(1).executeTakeFirstOrThrow();
  const body = await render(deps, dealId, tpl.body);
  const { v } = await deps.db.q.selectFrom('contracts')
    .select(sql<number>`COALESCE(MAX(version), 0) + 1`.as('v')).where('deal_id', '=', dealId).executeTakeFirstOrThrow();
  await deps.db.q.updateTable('contracts').set({ status: 'void' }).where('deal_id', '=', dealId).where('status', '=', 'draft').execute();
  return idOf(await deps.db.q.insertInto('contracts').values({
    deal_id: dealId, template_id: tpl.id, version: Number(v), body, sha256: sha256(body), previous_id: previousId, created_by: actor.userId, created_at: nowIso(deps),
  }).executeTakeFirst());
}

/** Drafts the contract of an approved deal (a fresh draft replaces an unsigned one). */
export async function draftContract(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  requirePerm(actor, 'contracts.write');
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, dealId);
      ensure(d.status === 'approved', d.status === 'draft' ? 'قرارداد فقط برای معامله تأییدشده تنظیم می‌شود.' : 'این معامله قرارداد امضاشده دارد؛ برای تغییر، الحاقیه بزنید.', 'form');
      const id = await newVersion(deps, actor, dealId, null);
      await autoDone(deps, actor, d.case_id, 'contract', 'draft');
      await caseEvent(deps, actor, d.case_id, 'contract', 'پیش‌نویس قرارداد تنظیم شد.');
      return id;
    });
}

/** Signs a draft: a different person from the drafter; commits the asset shares in the same transaction. */
export async function signContract(deps: Deps, actor: Actor, contractId: number): Promise<void> {
  requirePerm(actor, 'contracts.write');
  await deps.db.tx(async () => {
        const k = await getContract(deps, contractId);
        ensure(k.status === 'draft', 'فقط پیش‌نویس امضا می‌شود.', 'form');
        ensure(k.created_by !== actor.userId, 'تنظیم‌کننده قرارداد امضا را ثبت نمی‌کند؛ نفر دوم لازم است.', 'form');
        const d = await getDeal(deps, k.deal_id);
        ensure(['approved', 'contracted', 'executing'].includes(d.status), 'معامله در وضعیتی نیست که قرارداد امضا شود.', 'form');
        ensure(sha256(k.body) === k.sha256, 'متن قرارداد با اثر انگشت ذخیره‌شده نمی‌خواند.', 'form');
        await commitDealShares(deps, actor, d.id);
        await deps.db.q.updateTable('contracts').set({ status: 'signed', signed_at: nowIso(deps), signed_by: actor.userId }).where('id', '=', k.id).execute();
        if (k.previous_id) await deps.db.q.updateTable('contracts').set({ status: 'void' }).where('id', '=', k.previous_id).execute();
        if (d.status === 'approved') await deps.db.q.updateTable('deals').set({ status: 'contracted' }).where('id', '=', d.id).execute();
        await autoDone(deps, actor, d.case_id, 'contract', 'sign');
        await audit(deps, actor, 'contract.sign', 'contract', k.id, { sha256: k.sha256 });
        await caseEvent(deps, actor, d.case_id, 'contract', `قرارداد نسخه ${k.version.toLocaleString('fa-IR')} امضا شد.`);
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
        await autoDone(deps, actor, d.case_id, 'contract', 'register');
        await caseEvent(deps, actor, d.case_id, 'contract', 'قرارداد در دفترخانه ثبت شد.');
      });
}

/** Starts an amendment: a new draft version that will replace the signed one when it is signed. */
export async function amendContract(deps: Deps, actor: Actor, contractId: number, reason: string): Promise<number> {
  requirePerm(actor, 'contracts.write');
  ensure(reason?.trim(), 'دلیل الحاقیه را بنویسید.', 'reason');
  return await deps.db.tx(async () => {
      const k = await getContract(deps, contractId);
      ensure(k.status === 'signed' || k.status === 'registered', 'الحاقیه فقط برای قرارداد امضاشده است.', 'form');
      const id = await newVersion(deps, actor, k.deal_id, k.id);
      const d = await getDeal(deps, k.deal_id);
      await caseEvent(deps, actor, d.case_id, 'contract', `الحاقیه شروع شد: ${reason.trim()}`);
      return id;
    });
}

/** Contracts of a deal, newest first. */
export async function contractsOfDeal(deps: Deps, dealId: number) {
  return await deps.db.q.selectFrom('contracts as c')
    .innerJoin('users as u', 'u.id', 'c.created_by')
    .leftJoin('users as s', 's.id', 'c.signed_by')
    .select(['c.id', 'c.version', 'c.status', 'c.sha256', 'c.body', 'c.signed_at as signedAt', 'c.registration_code as registrationCode',
      'c.previous_id as previousId', 'c.created_at as createdAt', 'u.display_name as createdBy', 's.display_name as signedBy'])
    .where('c.deal_id', '=', dealId).orderBy('c.version', 'desc').execute();
}
