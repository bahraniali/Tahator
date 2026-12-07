/**
 * Versioned board templates: the stages a case moves through, built from a plain checklist of tasks per stage.
 *
 * Rules: a template version never changes once stored; a case keeps the version it started with;
 * barter-type extras add tasks to a stage only for cases of that type.
 * Never: edits a stored definition in place (a database trigger refuses it).
 */
import type { Deps, Role } from '../context.ts';
import { nowIso } from '../context.ts';

export type BarterType = 'simple' | 'combined' | 'difference' | 'fractional' | 'multi_asset' | 'credit' | 'service' | 'package' | 'other_asset';

export const BARTER_TYPES: { key: BarterType; label: string }[] = [
  { key: 'simple', label: 'ساده: کالا در برابر دارایی' },
  { key: 'combined', label: 'ترکیبی: کالا به‌اضافه پول در برابر دارایی' },
  { key: 'difference', label: 'با مابه‌التفاوت' },
  { key: 'fractional', label: 'کسری: چند تأمین‌کننده، یک دارایی' },
  { key: 'multi_asset', label: 'چند دارایی یا چند پروژه' },
  { key: 'credit', label: 'اعتباری: کالا الان، انتخاب دارایی بعداً' },
  { key: 'service', label: 'خدمت در برابر دارایی' },
  { key: 'package', label: 'بسته کالا و خدمت' },
  { key: 'other_asset', label: 'دارایی غیر از واحد در حال ساخت' },
];

export interface TaskDef { key: string; title: string; role: Role; mandatory: boolean; review?: boolean; onlyFor?: BarterType[] }
export interface StageDef { key: string; name: string; ownerRole: Role; slaDays?: number; tasks: TaskDef[]; backTo?: string[]; skipWhen?: 'all_parties_qualified' }
export interface TemplateDef { stages: StageDef[] }

const t = (key: string, title: string, role: Role, mandatory = true, extra: Partial<TaskDef> = {}): TaskDef => ({ key, title, role, mandatory, ...extra });

/** The barter board: nine stages, from intake to settlement. */
export const BARTER_V1: TemplateDef = {
  stages: [
    { key: 'intake', name: 'ورودی', ownerRole: 'broker', slaDays: 2, tasks: [
      t('register', 'ثبت درخواست', 'broker'), t('type', 'تعیین نوع تهاتر', 'broker'), t('assign', 'تخصیص کارگزار', 'broker'), t('duplicate', 'بررسی پرونده تکراری', 'broker', false),
    ] },
    { key: 'screening', name: 'ارزیابی اولیه', ownerRole: 'broker', slaDays: 3, tasks: [
      t('call', 'تماس و شناخت نیاز', 'broker'), t('fit', 'بررسی تناسب منطقه، دسته و ارزش', 'broker'), t('rough_value', 'ارزش تقریبی', 'broker'), t('sample', 'نمونه محصول یا عکس پروژه', 'broker', false),
    ] },
    { key: 'qualification', name: 'اعتبارسنجی', ownerRole: 'risk', slaDays: 10, skipWhen: 'all_parties_qualified', tasks: [
      t('documents', 'دریافت مدارک', 'risk'), t('checks', 'استعلام هویتی و چک', 'risk'), t('visit', 'بازدید کارخانه یا پروژه', 'risk', true, { review: true }), t('score', 'امتیاز و رده', 'risk'),
    ] },
    { key: 'structuring', name: 'ساختاردهی', ownerRole: 'broker', slaDays: 14, tasks: [
      t('counterparty', 'یافتن طرف مقابل', 'broker'), t('legs', 'تعریف اقلام معامله', 'broker'), t('valuation', 'ارزش‌گذاری کارشناسی', 'appraiser'),
      t('balance', 'تراز و مابه‌التفاوت', 'broker'), t('terms', 'فرستادن برگه شرایط به طرفین', 'broker'),
      t('cash_schedule', 'زمان‌بندی پرداخت نقدی', 'finance', true, { onlyFor: ['combined', 'difference'] }),
      t('service_schedule', 'زمان‌بندی اجرای خدمات', 'broker', true, { onlyFor: ['package', 'service'] }),
      t('asset_documents', 'مدارک و استعلام دارایی', 'legal', true, { onlyFor: ['other_asset'] }),
    ] },
    { key: 'committee', name: 'کمیته ریسک', ownerRole: 'committee', slaDays: 5, backTo: ['structuring'], tasks: [
      t('review', 'بررسی پرونده', 'committee'), t('guarantees', 'تعیین ضمانت‌ها', 'committee'), t('decision', 'ثبت مصوبه', 'committee'),
    ] },
    { key: 'contract', name: 'قرارداد و ثبت', ownerRole: 'legal', slaDays: 10, backTo: ['structuring'], tasks: [
      t('draft', 'تنظیم قرارداد از قالب', 'legal'), t('parties_review', 'بازبینی طرفین', 'legal'), t('guarantee_received', 'دریافت ضمانت', 'finance'),
      t('sign', 'امضا', 'legal', true, { review: true }), t('register', 'ثبت در دفترخانه', 'legal'), t('lock', 'قفل دارایی', 'legal'),
      t('co_ownership', 'توافق‌نامه مشاعی', 'legal', true, { onlyFor: ['fractional'] }),
    ] },
    { key: 'execution', name: 'اجرا و پایش', ownerRole: 'inspector', tasks: [
      t('obligations', 'ساختن تعهدات از اقلام', 'broker'), t('all_done', 'همه اقلام انجام شد', 'inspector'),
    ] },
    { key: 'handover', name: 'تحویل و انتقال', ownerRole: 'legal', slaDays: 30, tasks: [
      t('minutes', 'صورت‌جلسه تحویل', 'legal'), t('transfer', 'انتقال سند یا سهم', 'legal'), t('release_guarantees', 'آزادسازی ضمانت‌ها', 'finance'),
    ] },
    { key: 'settlement', name: 'تسویه و بستن', ownerRole: 'finance', tasks: [
      t('reconcile', 'تطبیق دفتر کل', 'finance'), t('retention', 'آزادسازی حسن انجام کار', 'finance'), t('survey', 'نظرسنجی از طرفین', 'broker', false), t('score_update', 'به‌روزرسانی امتیاز', 'risk'),
    ] },
  ],
};

/** The cash purchase board: request for quotes, award, contract, delivery, payment. */
export const PURCHASE_V1: TemplateDef = {
  stages: [
    { key: 'intake', name: 'ورودی', ownerRole: 'broker', slaDays: 2, tasks: [t('register', 'ثبت نیاز خرید', 'broker'), t('assign', 'تخصیص کارگزار', 'broker')] },
    { key: 'rfq', name: 'استعلام قیمت', ownerRole: 'broker', slaDays: 7, tasks: [t('invite', 'دعوت از تأمین‌کنندگان', 'broker'), t('quotes', 'دریافت پیشنهادها', 'broker'), t('compare', 'مقایسه پیشنهادها', 'broker')] },
    { key: 'award', name: 'انتخاب تأمین‌کننده', ownerRole: 'broker', slaDays: 3, backTo: ['rfq'], tasks: [t('award', 'انتخاب پیشنهاد', 'broker'), t('buyer_ok', 'تأیید خریدار', 'broker')] },
    { key: 'contract', name: 'قرارداد', ownerRole: 'legal', slaDays: 5, backTo: ['award'], tasks: [t('draft', 'تنظیم قرارداد از قالب', 'legal'), t('sign', 'امضا', 'legal', true, { review: true })] },
    { key: 'execution', name: 'تحویل و پایش', ownerRole: 'inspector', tasks: [t('obligations', 'ساختن تعهدات از اقلام', 'broker'), t('all_done', 'همه اقلام انجام شد', 'inspector')] },
    { key: 'settlement', name: 'تسویه و بستن', ownerRole: 'finance', tasks: [t('reconcile', 'تطبیق دفتر کل', 'finance'), t('score_update', 'به‌روزرسانی امتیاز', 'risk', false)] },
  ],
};

export const DEFAULT_TEMPLATES: { key: string; name: string; def: TemplateDef }[] = [
  { key: 'barter', name: 'تهاتر', def: BARTER_V1 },
  { key: 'purchase', name: 'خرید نقدی', def: PURCHASE_V1 },
];

/** Stores the default templates (version 1) for an organisation if missing. */
export async function ensureDefaultTemplates(deps: Deps, orgId: number): Promise<void> {
  for (const tpl of DEFAULT_TEMPLATES) {
    if (!(await deps.db.get('SELECT 1 FROM board_templates WHERE org_id = ? AND `key` = ?', orgId, tpl.key))) {
      await deps.db.run('INSERT INTO board_templates (org_id, `key`, version, name, definition, created_at) VALUES (?, ?, 1, ?, ?, ?)', orgId, tpl.key, tpl.name, JSON.stringify(tpl.def), nowIso(deps));
    }
  }
}

/** Adds a new version of a template; existing cases keep their old version. */
export async function addTemplateVersion(deps: Deps, orgId: number, key: string, def: TemplateDef): Promise<number> {
  const last = await deps.db.get<{ v: number; name: string }>('SELECT MAX(version) v, name FROM board_templates WHERE org_id = ? AND `key` = ?', orgId, key);
  return (await deps.db.run('INSERT INTO board_templates (org_id, `key`, version, name, definition, created_at) VALUES (?, ?, ?, ?, ?, ?)', orgId, `key`, (last?.v ?? 0) + 1, last?.name ?? `key`, JSON.stringify(def), nowIso(deps))).id;
}

/** The newest version id of a template key. */
export async function latestTemplateId(deps: Deps, orgId: number, key: string): Promise<number> {
  const r = await deps.db.get<{ id: number }>('SELECT id FROM board_templates WHERE org_id = ? AND `key` = ? ORDER BY version DESC LIMIT 1', orgId, key);
  if (!r) throw new Error(`template ${key} missing`);
  return r.id;
}

const cache = new Map<number, TemplateDef>();
/** Reads a stored template version (cached; versions never change). */
export async function templateDef(deps: Deps, templateId: number): Promise<TemplateDef> {
  let d = cache.get(templateId);
  if (!d) {
    const r = await deps.db.get<{ definition: string }>('SELECT definition FROM board_templates WHERE id = ?', templateId);
    if (!r) throw new Error('template missing');
    d = JSON.parse(r.definition) as TemplateDef;
    cache.set(templateId, d);
  }
  return d;
}
