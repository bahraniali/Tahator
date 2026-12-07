/**
 * Contracts: drafted from a versioned template and the approved deal, signed once, registered, and amended only as a new version.
 *
 * Rules: the text is rendered from the template plus the deal's legs, parties, guarantees and the dispute ladder; its SHA-256 is stored;
 * the person who signs is not the person who drafted (four eyes); signing commits the deal's asset shares in the same transaction,
 * so a unit taken meanwhile stops the signature with a clear message; a signed text never changes (a database trigger refuses).
 * Open (decision 0008): the template text is a working sample until the lawyer approves it; the draft says so on its first line.
 * Never: rewrites a signed contract; lets a contract exist for an unapproved deal.
 */
import { audit, requirePerm, nowIso, today, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { sha256 } from '../../lib/crypto.ts';
import { autoDone, caseEvent, getCaseRow } from '../board/cases.ts';
import { commitDealShares, getDeal, legsOf } from '../deals/deals.ts';
import { formatToman } from '../../../../shared/money.ts';
import { showDay } from '../../../../shared/time.ts';

const LAWYER_NOTE = 'پیش‌نویس از قالب نمونه — متن نهایی پیش از استفاده واقعی باید به تأیید وکیل مجموعه برسد.';

const COMMON_CLAUSES = `ماده — تحویل مرحله‌ای: هر قلم پس از تأیید ناظر یا مسئول مربوط در سامانه «انجام‌شده» محسوب می‌شود و سهم دارایی گیرنده به نسبت ارزش تأییدشده آزاد می‌شود.
ماده — حسن انجام کار: از ارزش خدمات، درصدی که در جدول اقلام آمده تا پایان دوره تضمین نگه داشته می‌شود.
ماده — حل اختلاف: ۱) اخطار رسمی با مهلت ۷ روز؛ ۲) مذاکره با میانجی‌گری کارگزار تا ۱۴ روز؛ ۳) کارشناسی مستقل تا ۲۱ روز؛ ۴) داوری مرضی‌الطرفین؛ ۵) اجرای رأی و ضمانت‌ها.
ماده — در دوره اختلاف، ارزش قلم مورد اختلاف معلق می‌ماند و آزادسازی سهم مربوط متوقف می‌شود.`;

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

${COMMON_CLAUSES}`,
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

${COMMON_CLAUSES}`,
  },
];

/** Stores the sample templates (version 1) for an organisation if missing. */
export async function ensureContractTemplates(deps: Deps, orgId: number): Promise<void> {
  for (const t of DEFAULT_CONTRACT_TEMPLATES) {
    if (!(await deps.db.get('SELECT 1 FROM contract_templates WHERE org_id = ? AND `key` = ?', orgId, t.key))) {
      await deps.db.run('INSERT INTO contract_templates (org_id, `key`, version, name, body, created_at) VALUES (?, ?, 1, ?, ?, ?)', orgId, t.key, t.name, t.body, nowIso(deps));
    }
  }
}

export async function listTemplates(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  await ensureContractTemplates(deps, actor.orgId);
  return await deps.db.all('SELECT id, `key`, version, name, body, created_at createdAt FROM contract_templates WHERE org_id = ? ORDER BY `key`, version DESC', actor.orgId);
}

const VALUATION_TEXT: Record<string, string> = { fixed: 'مبلغ ثابت به ریال', indexed: 'شاخص‌دار با بند تعدیل', area: 'متراژ ثابت' };
const LEG_KIND_TEXT: Record<string, string> = { goods: 'کالا', service: 'خدمت', cash: 'پول نقد', asset_share: 'سهم از دارایی', credit: 'اعتبار' };
const SIDE_TEXT: Record<string, string> = { builder: 'سازنده', supplier: 'تأمین‌کننده', buyer: 'خریدار', investor: 'سرمایه‌گذار', platform: 'کارگزار و واسط', landowner: 'مالک زمین' };
const GUARANTEE_TEXT: Record<string, string> = { cheque: 'چک', promissory_note: 'سفته', bank_guarantee: 'ضمانت‌نامه بانکی', power_of_attorney: 'وکالت', platform_guarantee: 'ضمانت مجموعه' };

async function render(deps: Deps, dealId: number, templateBody: string): Promise<string> {
  const d = await getDeal(deps, (await deps.db.get<{ org_id: number }>('SELECT org_id FROM deals WHERE id = ?', dealId))!.org_id, dealId);
  const c = await getCaseRow(deps, d.org_id, d.case_id);
  const names = new Map((await deps.db.all<{ id: number; name: string }>('SELECT id, name FROM parties WHERE org_id = ?', d.org_id)).map((p) => [p.id, p.name]));
  const parties = (await deps.db.all<{ party_id: number; side: string }>('SELECT party_id, side FROM case_parties WHERE case_id = ? ORDER BY side', c.id))
    .map((p) => `- ${names.get(p.party_id)} (${SIDE_TEXT[p.side] ?? p.side})`).join('\n');
  const legs = (await legsOf(deps, dealId)).map((l, i) => {
    const share = l.share_bp ? ` — ${(l.share_bp / 100).toLocaleString('fa-IR')}٪` : '';
    const ret = l.kind === 'service' ? ' — ۱۰٪ حسن انجام کار' : '';
    return `${(i + 1).toLocaleString('fa-IR')}. ${LEG_KIND_TEXT[l.kind]}: ${l.title}${share} — از ${names.get(l.from_party_id)} به ${names.get(l.to_party_id)} — ارزش ${formatToman(l.value_rials)}${l.due_day ? ` — سررسید ${showDay(l.due_day)}` : ''}${ret}${l.condition_text ? ` — شرط: ${l.condition_text}` : ''}`;
  }).join('\n');
  const guarantees = (await deps.db.all<{ party_id: number; kind: string; amount_rials: number }>("SELECT party_id, kind, amount_rials FROM guarantees WHERE deal_id = ? AND status = 'held'", dealId))
    .map((g) => `- ${GUARANTEE_TEXT[g.kind]} از ${names.get(g.party_id)} به مبلغ ${formatToman(g.amount_rials)}`).join('\n') || '- (هنوز ثبت نشده)';
  const valuation = VALUATION_TEXT[d.valuation_method] + (d.index_name ? ` (${d.index_name})` : '');
  return templateBody
    .replaceAll('{{note}}', LAWYER_NOTE).replaceAll('{{case_number}}', c.number).replaceAll('{{today}}', showDay(today(deps)))
    .replaceAll('{{parties}}', parties).replaceAll('{{legs}}', legs).replaceAll('{{guarantees}}', guarantees).replaceAll('{{valuation}}', valuation);
}

interface ContractRow { id: number; org_id: number; deal_id: number; template_id: number; version: number; body: string; sha256: string; status: string; created_by: number; previous_id: number | null }

async function getContract(deps: Deps, orgId: number, id: number): Promise<ContractRow> {
  const r = await deps.db.get<ContractRow>('SELECT * FROM contracts WHERE id = ? AND org_id = ?', id, orgId);
  if (!r) throw new NotFound('قرارداد پیدا نشد.');
  return r;
}

async function newVersion(deps: Deps, actor: Actor, dealId: number, previousId: number | null): Promise<number> {
  const d = await getDeal(deps, actor.orgId, dealId);
  await ensureContractTemplates(deps, actor.orgId);
  const key = d.kind === 'purchase' ? 'purchase' : 'barter';
  const tpl = (await deps.db.get<{ id: number; body: string }>('SELECT id, body FROM contract_templates WHERE org_id = ? AND `key` = ? ORDER BY version DESC LIMIT 1', actor.orgId, key))!;
  const body = await render(deps, dealId, tpl.body);
  const version = (await deps.db.get<{ v: number }>('SELECT COALESCE(MAX(version), 0) + 1 v FROM contracts WHERE deal_id = ?', dealId))!.v;
  await deps.db.run("UPDATE contracts SET status = 'void' WHERE deal_id = ? AND status = 'draft'", dealId);
  return (await deps.db.run('INSERT INTO contracts (org_id, deal_id, template_id, version, body, sha256, previous_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      actor.orgId, dealId, tpl.id, version, body, sha256(body), previousId, actor.userId, nowIso(deps))).id;
}

/** Drafts the contract of an approved deal (a fresh draft replaces an unsigned one). */
export async function draftContract(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  requirePerm(actor, 'contracts.write');
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, actor.orgId, dealId);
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
        const k = await getContract(deps, actor.orgId, contractId);
        ensure(k.status === 'draft', 'فقط پیش‌نویس امضا می‌شود.', 'form');
        ensure(k.created_by !== actor.userId, 'کسی که قرارداد را تنظیم کرده نمی‌تواند امضای نهایی را ثبت کند؛ نفر دوم لازم است.', 'form');
        const d = await getDeal(deps, actor.orgId, k.deal_id);
        ensure(['approved', 'contracted', 'executing'].includes(d.status), 'معامله در وضعیتی نیست که قرارداد امضا شود.', 'form');
        ensure(sha256(k.body) === k.sha256, 'متن قرارداد با اثر انگشت ذخیره‌شده نمی‌خواند.', 'form');
        await commitDealShares(deps, actor, d.id);
        await deps.db.run("UPDATE contracts SET status = 'signed', signed_at = ?, signed_by = ? WHERE id = ?", nowIso(deps), actor.userId, k.id);
        if (k.previous_id) await deps.db.run("UPDATE contracts SET status = 'void' WHERE id = ?", k.previous_id);
        if (d.status === 'approved') await deps.db.run("UPDATE deals SET status = 'contracted' WHERE id = ?", d.id);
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
        const k = await getContract(deps, actor.orgId, contractId);
        ensure(k.status === 'signed', 'فقط قرارداد امضاشده ثبت می‌شود.', 'form');
        await deps.db.run("UPDATE contracts SET status = 'registered', registration_code = ? WHERE id = ?", code.trim(), k.id);
        const d = await getDeal(deps, actor.orgId, k.deal_id);
        await autoDone(deps, actor, d.case_id, 'contract', 'register');
        await caseEvent(deps, actor, d.case_id, 'contract', 'قرارداد در دفترخانه ثبت شد.');
      });
}

/** Starts an amendment: a new draft version that will replace the signed one when it is signed. */
export async function amendContract(deps: Deps, actor: Actor, contractId: number, reason: string): Promise<number> {
  requirePerm(actor, 'contracts.write');
  ensure(reason?.trim(), 'دلیل الحاقیه را بنویسید.', 'reason');
  return await deps.db.tx(async () => {
      const k = await getContract(deps, actor.orgId, contractId);
      ensure(k.status === 'signed' || k.status === 'registered', 'الحاقیه فقط برای قرارداد امضاشده است.', 'form');
      const id = await newVersion(deps, actor, k.deal_id, k.id);
      const d = await getDeal(deps, actor.orgId, k.deal_id);
      await caseEvent(deps, actor, d.case_id, 'contract', `الحاقیه شروع شد: ${reason.trim()}`);
      return id;
    });
}

/** Contracts of a deal, newest first. */
export async function contractsOfDeal(deps: Deps, orgId: number, dealId: number) {
  return await deps.db.all('SELECT c.id, c.version, c.status, c.sha256, c.body, c.signed_at signedAt, c.registration_code registrationCode, c.previous_id previousId, c.created_at createdAt, u.display_name createdBy, s.display_name signedBy FROM contracts c JOIN users u ON u.id = c.created_by LEFT JOIN users s ON s.id = c.signed_by WHERE c.org_id = ? AND c.deal_id = ? ORDER BY c.version DESC', orgId, dealId);
}
