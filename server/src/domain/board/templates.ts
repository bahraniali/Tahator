/**
 * Versioned board templates: the stages a case moves through, built from a plain checklist of tasks per stage.
 *
 * Rules: a template version never changes once stored; a case keeps the version it started with;
 * barter-type extras add tasks to a stage only for cases of that type.
 * Never: edits a stored definition in place (a database trigger refuses it).
 */
import type { Deps, Role } from '../context.ts';
import { nowIso } from '../context.ts';
import { idOf } from '../../db/db.ts';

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

/**
 * A stage task. `auto` names the record that finishes it (no «انجام شد» button: the system ticks it when the record exists);
 * `note` means a person finishes it by writing what was done.
 */
export interface TaskDef { key: string; title: string; role: Role; mandatory: boolean; review?: boolean; onlyFor?: BarterType[]; auto?: string; note?: boolean }
/** The four phases a person sees (decision 0030); a stage belongs to one of them. */
export type Phase = 'request' | 'assessment' | 'agreement' | 'monitoring';
export const PHASES: Phase[] = ['request', 'assessment', 'agreement', 'monitoring'];
export interface StageDef { key: string; name: string; ownerRole: Role; phase?: Phase; slaDays?: number; tasks: TaskDef[]; backTo?: string[]; skipWhen?: 'all_parties_qualified' | 'below_committee_limit' }
export interface TemplateDef { stages: StageDef[] }

const auto = (key: string, title: string, role: Role, finishedBy: string, mandatory = false, extra: Partial<TaskDef> = {}): TaskDef => ({ key, title, role, mandatory, auto: finishedBy, ...extra });
const byNote = (key: string, title: string, role: Role, mandatory = true, extra: Partial<TaskDef> = {}): TaskDef => ({ key, title, role, mandatory, note: true, ...extra });

/**
 * The barter board (decisions 0030, 0034): four phases. Each stage moves on only when its records exist (the gates);
 * the tasks are a checklist: most tick themselves when the record is made, the rest are finished with a note.
 */
export const BARTER_BOARD: TemplateDef = {
  stages: [
    { key: 'intake', name: 'ثبت درخواست', phase: 'request', ownerRole: 'broker', slaDays: 2, tasks: [
      auto('register', 'ثبت درخواست', 'broker', 'باز شدن پرونده'),
      auto('needs', 'کارت‌های نیاز سازنده', 'broker', 'ثبت دست‌کم یک کارت نیاز', true),
      auto('experts', 'انتخاب کارشناس پرونده', 'broker', 'انتخاب دست‌کم یک کارشناس با نام', true),
      byNote('call', 'تماس با سازنده و شناخت نیاز', 'broker'),
      byNote('duplicate', 'بررسی پرونده تکراری', 'broker', false),
    ] },
    { key: 'qualification', name: 'ارزیابی سازنده', phase: 'assessment', ownerRole: 'risk', slaDays: 10, tasks: [
      byNote('documents', 'دریافت مدارک', 'risk'),
      byNote('visit', 'بازدید پروژه', 'risk', true, { review: true }),
      auto('score', 'امتیاز و رده', 'risk', 'ثبت امتیاز اعتبارسنجی همهٔ طرف‌ها', true),
    ] },
    { key: 'structuring', name: 'ساختن معامله', phase: 'agreement', ownerRole: 'broker', slaDays: 14, tasks: [
      auto('counterparty', 'یافتن طرف مقابل', 'broker', 'افزودن تأمین‌کننده به پرونده', true),
      auto('legs', 'تعریف اقلام معامله', 'broker', 'افزودن قلم به معامله'),
      auto('valuation', 'ارزش‌گذاری کارشناسی', 'appraiser', 'ثبت ارزش‌گذاری'),
      auto('balance', 'تراز و مابه‌التفاوت', 'broker', 'تراز شدن معامله'),
      byNote('terms', 'فرستادن برگه شرایط به طرفین', 'broker'),
      byNote('cash_schedule', 'زمان‌بندی پرداخت نقدی', 'finance', true, { onlyFor: ['combined', 'difference'] }),
      byNote('service_schedule', 'زمان‌بندی اجرای خدمات', 'broker', true, { onlyFor: ['package', 'service'] }),
      byNote('asset_documents', 'مدارک و استعلام دارایی', 'legal', true, { onlyFor: ['other_asset'] }),
    ] },
    { key: 'committee', name: 'کمیته ریسک', phase: 'agreement', ownerRole: 'committee', slaDays: 5, backTo: ['structuring'], skipWhen: 'below_committee_limit', tasks: [
      byNote('review', 'بررسی پرونده', 'committee'), byNote('guarantees', 'تعیین ضمانت‌ها', 'committee'),
      auto('decision', 'ثبت مصوبه', 'committee', 'رأی کمیته'),
    ] },
    { key: 'contract', name: 'قرارداد', phase: 'agreement', ownerRole: 'legal', slaDays: 10, backTo: ['structuring'], tasks: [
      auto('draft', 'تنظیم قرارداد از قالب', 'legal', 'ساختن پیش‌نویس قرارداد'),
      byNote('parties_review', 'بازبینی طرفین', 'legal'),
      auto('guarantee_received', 'دریافت ضمانت', 'finance', 'ثبت ضمانت'),
      auto('sign', 'امضا', 'legal', 'امضای قرارداد توسط نفر دوم'),
      auto('register', 'ثبت در دفترخانه', 'legal', 'ثبت شمارهٔ دفترخانه'),
      auto('lock', 'قفل دارایی', 'legal', 'قفل سهم دارایی'),
      byNote('co_ownership', 'توافق‌نامه مشاعی', 'legal', true, { onlyFor: ['fractional'] }),
    ] },
    { key: 'execution', name: 'اجرا', phase: 'monitoring', ownerRole: 'inspector', tasks: [
      auto('obligations', 'ساختن تعهدات از اقلام', 'broker', 'ورود به اجرا'),
      auto('all_done', 'همه اقلام انجام شد', 'inspector', 'تأیید همهٔ تعهدها'),
    ] },
    { key: 'handover', name: 'تحویل و انتقال', phase: 'monitoring', ownerRole: 'legal', slaDays: 30, tasks: [
      byNote('minutes', 'صورت‌جلسه تحویل', 'legal'),
      auto('transfer', 'انتقال سند یا سهم', 'legal', 'تأیید انتقال'),
      auto('release_guarantees', 'آزادسازی ضمانت‌ها', 'finance', 'آزاد کردن ضمانت‌ها'),
    ] },
    { key: 'settlement', name: 'تسویه و بستن', phase: 'monitoring', ownerRole: 'finance', tasks: [
      auto('retention', 'آزادسازی حسن انجام کار', 'finance', 'آزاد کردن حسن انجام کار'),
      byNote('survey', 'نظرسنجی از طرفین', 'broker', false),
      byNote('score_update', 'به‌روزرسانی امتیاز', 'risk'),
    ] },
  ],
};

/** The cash purchase board: the same four phases (a purchase needs no builder assessment). */
export const PURCHASE_BOARD: TemplateDef = {
  stages: [
    { key: 'intake', name: 'ثبت نیاز خرید', phase: 'request', ownerRole: 'broker', slaDays: 2, tasks: [
      auto('register', 'ثبت نیاز خرید', 'broker', 'باز شدن پرونده'),
      auto('needs', 'کارت‌های نیاز', 'broker', 'ثبت دست‌کم یک کارت نیاز', true),
      auto('experts', 'انتخاب کارشناس پرونده', 'broker', 'انتخاب دست‌کم یک کارشناس با نام', true),
    ] },
    { key: 'rfq', name: 'استعلام قیمت', phase: 'assessment', ownerRole: 'broker', slaDays: 7, tasks: [
      auto('invite', 'دعوت از تأمین‌کنندگان', 'broker', 'فرستادن استعلام'), auto('quotes', 'دریافت پیشنهادها', 'broker', 'رسیدن پیشنهاد همهٔ دعوت‌شده‌ها'),
      auto('compare', 'مقایسه پیشنهادها', 'broker', 'انتخاب پیشنهاد'),
    ] },
    { key: 'award', name: 'انتخاب تأمین‌کننده', phase: 'agreement', ownerRole: 'broker', slaDays: 3, backTo: ['rfq'], tasks: [
      auto('award', 'انتخاب پیشنهاد', 'broker', 'انتخاب پیشنهاد'), byNote('buyer_ok', 'تأیید خریدار', 'broker'),
    ] },
    { key: 'contract', name: 'قرارداد', phase: 'agreement', ownerRole: 'legal', slaDays: 5, backTo: ['award'], tasks: [
      auto('draft', 'تنظیم قرارداد از قالب', 'legal', 'ساختن پیش‌نویس قرارداد'), auto('sign', 'امضا', 'legal', 'امضای قرارداد توسط نفر دوم'),
    ] },
    { key: 'execution', name: 'تحویل و پایش', phase: 'monitoring', ownerRole: 'inspector', tasks: [
      auto('obligations', 'ساختن تعهدات از اقلام', 'broker', 'ورود به اجرا'), auto('all_done', 'همه اقلام انجام شد', 'inspector', 'تأیید همهٔ تعهدها'),
    ] },
    { key: 'settlement', name: 'تسویه و بستن', phase: 'monitoring', ownerRole: 'finance', tasks: [byNote('score_update', 'به‌روزرسانی امتیاز', 'risk', false)] },
  ],
};

/** The phase of a stage (every stored template since 0.4 names it; 0018 removed the cases of older ones). */
export function phaseOf(stage: StageDef): Phase {
  return stage.phase ?? 'request';
}

/** The templates new cases start with; an older stored version stays for the cases that began on it. */
export const DEFAULT_TEMPLATES: { key: string; name: string; version: number; def: TemplateDef }[] = [
  // v3 (0034): the committee stage is skipped for a deal below the committee limit
  { key: 'barter', name: 'تهاتر', version: 3, def: BARTER_BOARD },
  { key: 'purchase', name: 'خرید نقدی', version: 2, def: PURCHASE_BOARD },
];

/** Stores each default template when the database has no version that new (runs at every start; idempotent). */
export async function ensureDefaultTemplates(deps: Deps): Promise<void> {
  for (const tpl of DEFAULT_TEMPLATES) {
    const last = await deps.db.q.selectFrom('board_templates').select('version').where('key', '=', tpl.key).orderBy('version', 'desc').limit(1).executeTakeFirst();
    if (!last || last.version < tpl.version) {
      await deps.db.q.insertInto('board_templates').values({ key: tpl.key, version: tpl.version, name: tpl.name, definition: JSON.stringify(tpl.def), created_at: nowIso(deps) }).execute();
    }
  }
}

/** Adds a new version of a template; existing cases keep their old version. */
export async function addTemplateVersion(deps: Deps, key: string, def: TemplateDef): Promise<number> {
  const last = await deps.db.q.selectFrom('board_templates').select(['version', 'name']).where('key', '=', key).orderBy('version', 'desc').limit(1).executeTakeFirst();
  return idOf(await deps.db.q.insertInto('board_templates').values({
    key, version: (last?.version ?? 0) + 1, name: last?.name ?? key, definition: JSON.stringify(def), created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
}

/** The newest version id of a template key. */
export async function latestTemplateId(deps: Deps, key: string): Promise<number> {
  const r = await deps.db.q.selectFrom('board_templates').select('id').where('key', '=', key).orderBy('version', 'desc').limit(1).executeTakeFirst();
  if (!r) throw new Error(`template ${key} missing`);
  return r.id;
}

const cache = new Map<number, TemplateDef>();
/** Reads a stored template version (cached; versions never change). */
export async function templateDef(deps: Deps, templateId: number): Promise<TemplateDef> {
  let d = cache.get(templateId);
  if (!d) {
    const r = await deps.db.q.selectFrom('board_templates').select('definition').where('id', '=', templateId).executeTakeFirst();
    if (!r) throw new Error('template missing');
    d = JSON.parse(r.definition) as TemplateDef;
    cache.set(templateId, d);
  }
  return d;
}
