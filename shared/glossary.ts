/**
 * The glossary: one name for each thing across the whole product, in the words a builder or supplier uses.
 *
 * Rules: every label on screen comes from here or from the server's Persian messages; the wording test fails
 * if a word from BANNED_WORDS reaches the client code.
 * Never: renames a stored code (route, column, enum value) to change a label; only labels change.
 * Open (decision 0004): «قلم» for leg, «اعتبارسنجی» for qualification and «تأمین‌کننده» for barter supplier are provisional until owner interviews.
 */
export const PARTY_ROLE_LABEL: Record<string, string> = {
  builder: 'سازنده', supplier: 'تأمین‌کننده', service_provider: 'پیمانکار خدمات', landowner: 'مالک زمین', investor: 'سرمایه‌گذار', buyer: 'خریدار', referrer: 'معرف',
};
/** Score axes (0031): a builder and a supplier are judged on different things. */
export const AXIS_LABEL: Record<string, string> = {
  legal: 'مدارک و وضعیت حقوقی', financial: 'توان مالی و چک برگشتی', technical: 'توان فنی', history: 'سابقه کار', project: 'وضعیت پروژه و پروانه',
  delivery: 'تحویل به‌موقع در کارهای قبلی', capacity: 'ظرفیت تأمین',
};
export const SCORE_ROLE_LABEL: Record<string, string> = { builder: 'به‌عنوان سازنده', supplier: 'به‌عنوان تأمین‌کننده' };
/** Shared spaces a building may have («مشاعات»), offered as one-tap chips; others can be typed. */
export const AMENITY_OPTIONS = ['استخر', 'سونا', 'جکوزی', 'سالن اجتماعات', 'سالن ورزش', 'لابی', 'نگهبانی', 'روف‌گاردن', 'فضای سبز', 'آسانسور', 'پارکینگ مهمان', 'موتورخانهٔ مرکزی', 'شوتینگ زباله', 'سیستم اعلام حریق'];
/** A unit's extras. */
export const UNIT_EXTRA_LABEL = { parking: 'پارکینگ', storage: 'انباری', amenities: 'مشاعات' } as const;
export const USAGE_KIND_LABEL: Record<string, string> = { residential: 'مسکونی', commercial: 'تجاری', office: 'اداری', mixed: 'مختلط' };
export const CONSTRUCTION_STAGE_LABEL: Record<string, string> = { permit: 'پروانه', excavation: 'گودبرداری', foundation: 'فونداسیون', skeleton: 'اسکلت', roof: 'سقف‌ها', finishing: 'نازک‌کاری', done: 'تمام‌شده' };
export const STAFF_ROLE_LABEL: Record<string, string> = {
  admin: 'مدیر سامانه', broker: 'کارشناس', intake: 'کارشناس پذیرش', risk: 'کارشناس اعتبارسنجی', appraiser: 'کارشناس قیمت‌گذاری', committee: 'کمیته ریسک', commercial: 'مدیر بازرگانی', legal: 'حقوقی', finance: 'مالی', inspector: 'ناظر', viewer: 'مدیرعامل (فقط دیدن)', party: 'طرف معامله',
};
export const SIDE_LABEL: Record<string, string> = { builder: 'سازنده', supplier: 'تأمین‌کننده', buyer: 'خریدار', investor: 'سرمایه‌گذار', platform: 'مجموعه ما', landowner: 'مالک زمین' };
export const ASSET_KIND_LABEL: Record<string, string> = {
  unit_under_construction: 'واحد در حال ساخت', ready_property: 'ملک آماده', land: 'زمین', participation_share: 'سهم مشارکت در ساخت', other: 'دارایی دیگر',
};
export const ASSET_STATUS_LABEL: Record<string, string> = { free: 'آزاد', reserved: 'رزرو', locked: 'در معامله', transferred: 'منتقل‌شده' };
export const TASK_STATE_LABEL: Record<string, string> = { todo: 'برای انجام', doing: 'در حال انجام', review: 'در بازبینی', done: 'انجام‌شده', blocked: 'مسدود', skipped: 'نامرتبط' };
export const OFFERING_KIND_LABEL: Record<string, string> = { goods: 'کالا', service: 'خدمت', package: 'بسته کالا و خدمت' };
export const DIRECTION_LABEL: Record<string, string> = { need: 'نیاز به کالا یا خدمت', offer: 'عرضهٔ کالا یا خدمت', asset: 'عرضهٔ دارایی', purchase: 'نیاز نقدی' };
/** What each kind of request means, under its card in the request wizard (decision 0043). */
export const DIRECTION_HINT: Record<string, string> = { need: 'سازنده چیزی لازم دارد', offer: 'تأمین‌کننده چیزی می‌فروشد یا انجام می‌دهد', asset: 'ملک، خودرو، سکه، ارز یا کالایی برای تهاتر' };
/**
 * Ready bundles in the request wizard: the usual items of one stage of building, by the names of the goods-and-services table
 * (a name not in the table is left out). Owner 2026-12-14; later they move to Settings.
 */
export const REQUEST_BUNDLES: { key: string; label: string; items: string[] }[] = [
  { key: 'skeleton', label: 'سفت‌کاری اسکلت', items: ['میلگرد', 'تیرآهن', 'سیمان', 'شن و ماسه', 'بتن آماده', 'سیم و توری'] },
  { key: 'walls', label: 'دیوارچینی', items: ['آجر', 'بلوک سفالی', 'بلوک سیمانی', 'گچ'] },
  { key: 'mechanical', label: 'موتورخانه و لوله‌کشی', items: ['موتورخانه', 'لوله و اتصالات', 'پکیج و رادیاتور', 'پمپ و منبع', 'آبگرمکن'] },
  { key: 'electrical', label: 'برق ساختمان', items: ['سیم و کابل', 'تابلو برق', 'کلید و پریز', 'روشنایی', 'دوربین و آیفون'] },
  { key: 'facade', label: 'نما', items: ['سنگ نما', 'کامپوزیت', 'شیشهٔ نما', 'پنجرهٔ UPVC', 'پنجرهٔ آلومینیوم'] },
  { key: 'finishing', label: 'نازک‌کاری', items: ['کاشی', 'سرامیک', 'پارکت و لمینت', 'درب داخلی', 'درب ضدسرقت', 'شیرآلات'] },
  { key: 'elevator', label: 'آسانسور', items: ['آسانسور مسافربر', 'آسانسور خودرو'] },
];
export const URGENCY_LABEL: Record<string, string> = { normal: 'عادی', soon: 'زود', urgent: 'فوری' };
export const LEG_KIND_LABEL: Record<string, string> = { goods: 'کالا', service: 'خدمت', cash: 'پول نقد', asset_share: 'سهم از دارایی', credit: 'اعتبار' };
export const VALUATION_LABEL: Record<string, string> = { fixed: 'مبلغ ثابت به ریال', indexed: 'شاخص‌دار با بند تعدیل', area: 'متراژ ثابت' };
export const DEAL_STATUS_LABEL: Record<string, string> = { draft: 'در حال ساختن', approved: 'تأییدشده', contracted: 'قرارداد بسته شد', executing: 'در اجرا', delivered: 'تحویل شد', settled: 'تسویه شد', cancelled: 'لغو شد' };
export const OBLIGATION_KIND_LABEL: Record<string, string> = { deliver_goods: 'تحویل کالا', perform_service: 'انجام خدمت', warranty: 'گارانتی', progress: 'پیشرفت ساخت', payment: 'پرداخت', transfer: 'انتقال سند یا سهم', corrective: 'تعهد اصلاحی' };
export const OBLIGATION_STATE_LABEL: Record<string, string> = { open: 'باز', submitted: 'منتظر تأیید', accepted: 'تأییدشده', rejected: 'رد شد؛ دوباره بفرستید' };
export const HEALTH_LABEL: Record<string, string> = { green: 'طبق برنامه', yellow: 'نزدیک مهلت', red: 'دیرکرد یا رد' };
export const GUARANTEE_KIND_LABEL: Record<string, string> = { cheque: 'چک', promissory_note: 'سفته', bank_guarantee: 'ضمانت‌نامه بانکی', power_of_attorney: 'وکالت', platform_guarantee: 'ضمانت مجموعه' };
export const DISPUTE_STEP_LABEL: Record<number, string> = { 1: 'اخطار رسمی', 2: 'مذاکره با میانجی‌گری', 3: 'کارشناسی مستقل', 4: 'داوری', 5: 'اجرا' };
export const DISPUTE_CHANNEL_LABEL: Record<string, string> = { phone: 'تماس تلفنی', visit: 'بازدید کارگاه', letter: 'نامه', message: 'پیام', meeting: 'جلسه', portal: 'پرتال' };
export const DISPUTE_OUTCOME_LABEL: Record<string, string> = { settlement: 'توافق اصلاحی', compensation: 'جبران یا تعدیل ارزش', replacement: 'جایگزینی تأمین‌کننده یا دارایی', termination: 'فسخ و استرداد' };
export const LIQUIDITY_METHOD_LABEL: Record<string, string> = { buyback: 'بازخرید توسط سازنده', transfer: 'انتقال به خریدار', intermediary: 'خرید توسط مجموعه' };
export const LIQUIDITY_STATUS_LABEL: Record<string, string> = { queued: 'در صف', offered: 'پیشنهاد داده شد', done: 'انجام شد', cancelled: 'لغو شد' };
export const POSITION_KIND_LABEL: Record<string, string> = { buy_share: 'خرید سهم تأمین‌کننده', guarantee: 'ضمانت تعهدات', full_intermediary: 'واسط کامل' };

/** Words that must never reach the screen (technical or replaced terms). */
/** One word (or two) per state, shown with its icon (client/src/lib/icons.tsx, same key) in a status pill; never colour alone. */
export const STATUS_LABEL = {
  done: 'انجام شد', onTrack: 'طبق برنامه', nearDue: 'نزدیک مهلت', late: 'دیرکرد', waiting: 'منتظر تأیید', rejected: 'رد شد',
  open: 'باز', disputes: 'در اختلاف', queued: 'منتظر اینترنت', onHold: 'در انتظار', blocked: 'مسدود',
} as const;

/** Words repeated on many screens: one spelling everywhere. */
export const UI_LABEL = { choose: 'انتخاب کنید', close: 'بستن', save: 'ثبت', edit: 'ویرایش', add: 'افزودن', remove: 'حذف', back: 'بازگشت' } as const;
export const CASE_STATUS_LABEL: Record<string, string> = { active: 'فعال', closed: 'بسته شد', rejected: 'رد شد', cancelled: 'فسخ شد' };
export const SHARE_STATUS_LABEL: Record<string, string> = { provisional: 'موقت', final: 'قطعی', blocked: 'در اختلاف', transferred: 'واگذار شد' };
export const REQUEST_STATUS_LABEL: Record<string, string> = { new: 'تازه', in_case: 'در جریان', closed: 'بسته' };
export const COMMITTEE_DECISION_LABEL: Record<string, string> = { approve: 'تأیید', revise: 'برگشت برای اصلاح', reject: 'رد' };
export const CONTRACT_STATUS_LABEL: Record<string, string> = { draft: 'پیش‌نویس', signed: 'امضاشده', registered: 'ثبت در دفترخانه', void: 'جایگزین شد' };
export const LINE_KIND_LABEL: Record<string, string> = { goods: 'کالا', service: 'خدمت' };

/** Menu labels (one or two words; the icon for each is the same key in client/src/lib/icons.tsx). */
export const NAV_LABEL = {
  today: 'کارهای من', dashboard: 'داشبورد', needs: 'درخواست‌ها', cases: 'توافق‌ها', requests: 'درخواست‌ها', parties: 'طرف‌ها', review: 'تأیید مدرک',
  projects: 'پروژه‌ها و دارایی‌ها', catalog: 'کاتالوگ تأمین‌کنندگان', disputes: 'اختلاف‌ها', liquidity: 'نقدشوندگی', investors: 'سرمایه‌گذاری',
  users: 'کاربران', settings: 'تنظیمات', roles: 'نقش‌ها', categories: 'دسته‌بندی‌ها', assetTypes: 'انواع دارایی', contracts: 'قراردادها', prices: 'فهرست قیمت', currencies: 'واحدهای پول', notifications: 'اعلان‌ها', bale: 'اتصال بله', updates: 'به‌روزرسانی', appearance: 'ظاهر', map: 'نقشهٔ نشان', more: 'بیشتر', logout: 'خروج', portal: 'خانه', account: 'حساب من', night: 'حالت شب', day: 'حالت روز', myProjects: 'پروژه‌ها و دارایی‌های من', myCatalog: 'کالا و خدمات من', myOwn: 'ثبت‌شده‌های من',
} as const;
/** What a party added itself, as an expert sees it (decision 0048). */
export const REVIEW_STATUS_LABEL: Record<string, string> = { pending: 'منتظر بررسی', ok: 'تأیید شد', rejected: 'نیاز به اصلاح' };
/** The «قدم بعدی شما» card on a party's first page (decision 0048): a title and its one button. */
export const NEXT_STEP_LABEL: Record<string, { title: string; text: string; action: string }> = {
  amendment: { title: 'تغییر قرارداد منتظر شماست', text: 'متن تازه را بخوانید و بگویید می‌پذیرید یا نه.', action: 'خواندن تغییر' },
  evidence: { title: 'وقت تحویل است', text: 'عکس یا رسید تحویل را بفرستید تا تأیید شود.', action: 'فرستادن مدرک' },
  price: { title: 'منتظر قیمت شما هستند', text: 'برای اقلامی که از شما پرسیده‌اند قیمت بدهید.', action: 'دادن قیمت' },
  offers: { title: 'پیشنهاد تازه رسید', text: 'پیشنهادها را ببینید و یکی را بپسندید.', action: 'دیدن پیشنهادها' },
  contract: { title: 'پیش‌نویس قرارداد آماده است', text: 'متن را بخوانید؛ اگر بندی را قبول ندارید به کارشناس بگویید.', action: 'خواندن قرارداد' },
  addProject: { title: 'پروژه‌تان را اضافه کنید', text: 'با پروژهٔ ثبت‌شده، پیشنهادها دقیق‌تر و تهاتر با واحدها ممکن می‌شود.', action: 'افزودن پروژه' },
  addCatalog: { title: 'کالا و خدمات‌تان را اضافه کنید', text: 'با فهرست کالاها، برای نیازهای مناسب از شما قیمت می‌خواهند.', action: 'افزودن کالا یا خدمت' },
  firstRequest: { title: 'اولین درخواست‌تان را ثبت کنید', text: 'بگویید چه لازم دارید یا چه عرضه می‌کنید؛ کارشناس پیگیری می‌کند.', action: 'درخواست تازه' },
  waiting: { title: 'درخواست شما رسید', text: 'کارشناس بررسی می‌کند؛ تا آن وقت می‌توانید ویرایشش کنید.', action: 'ویرایش درخواست' },
  allGood: { title: 'همه‌چیز طبق برنامه است', text: 'کاری منتظر شما نیست.', action: 'درخواست تازه' },
};
export const NAV_GROUP_LABEL = { daily: 'کار روزانه', people: 'طرف‌ها و دارایی‌ها', money: 'پول', admin: 'تنظیمات' } as const;
/** What each permission lets a person do, in a few words; grouped for the roles page. */
export const PERMISSION_LABEL: Record<string, string> = {
  'cases.read': 'دیدن پرونده‌ها', 'cases.write': 'ساختن و پیش بردن پرونده', 'tasks.write': 'انجام کارهای پرونده', 'deals.write': 'ساختن معامله',
  'requests.write': 'درخواست‌ها', 'offers.write': 'نیازها و پیشنهادها', 'purchases.approve': 'تأیید خرید نقدی', 'contracts.write': 'قرارداد، امضا و قالب‌ها', 'disputes.write': 'اختلاف‌ها',
  'parties.read': 'دیدن طرف‌ها', 'parties.write': 'ثبت طرف و حساب درگاه', 'sealed.read': 'دیدن کد ملی و حساب بانکی', 'projects.write': 'پروژه و دارایی',
  'catalog.write': 'کالا و خدمات', 'documents.read': 'دیدن فایل‌ها',
  'ledger.read': 'دیدن دفتر مالی', 'ledger.write': 'ثبت در دفتر مالی', 'guarantees.write': 'ضمانت‌ها', 'liquidity.write': 'نقدشوندگی', 'investors.write': 'سرمایه‌گذاران', 'prices.write': 'فهرست قیمت',
  'valuation.write': 'ارزیابی دارایی', 'qualification.write': 'اعتبارسنجی', 'committee.decide': 'رأی کمیته', 'obligations.review': 'تأیید مدرک', 'evidence.write': 'فرستادن مدرک',
  'reports.read': 'داشبورد و گزارش', 'users.manage': 'کاربران و نقش‌ها', 'system.update': 'به‌روزرسانی سامانه', 'settings.write': 'نام، لوگو، رنگ و فونت',
};
export const PERMISSION_GROUPS: { label: string; perms: string[] }[] = [
  { label: 'پرونده', perms: ['cases.read', 'cases.write', 'tasks.write', 'deals.write', 'requests.write', 'offers.write', 'purchases.approve', 'contracts.write', 'disputes.write'] },
  { label: 'طرف‌ها و دارایی', perms: ['parties.read', 'parties.write', 'sealed.read', 'projects.write', 'catalog.write', 'documents.read'] },
  { label: 'پول', perms: ['ledger.read', 'ledger.write', 'guarantees.write', 'liquidity.write', 'investors.write', 'prices.write'] },
  { label: 'بررسی', perms: ['valuation.write', 'qualification.write', 'committee.decide', 'obligations.review', 'evidence.write'] },
  { label: 'مدیریت', perms: ['reports.read', 'users.manage', 'system.update', 'settings.write'] },
];
/** File labels (0.3, meeting 2): photos and renders show as a gallery; plans may name a floor. */
export const DOC_KIND_LABEL: Record<string, string> = { photo: 'عکس', render: 'رندر', plan_arch: 'نقشهٔ معماری', plan_struct: 'نقشهٔ سازه', plan_mep: 'نقشهٔ تأسیسات', proforma: 'پیش‌فاکتور', appraisal: 'گزارش کارشناسی', price_sheet: 'فهرست قیمت تأمین‌کننده', rate_source: 'منبع نرخ', receipt: 'رسید', permit: 'مجوز', deed: 'سند یا قولنامه', id_card: 'کارت ملی', contract: 'قرارداد امضاشده', other: 'سایر' };
/** A quote («پیش‌فاکتور») through its life (0.3). */
export const PROFORMA_STATUS_LABEL: Record<string, string> = { draft: 'در حال چیدن', needs_approval: 'منتظر تأیید تخفیف', sent: 'فرستاده شد', accepted: 'پذیرفته شد', rejected: 'رد شد', withdrawn: 'پس گرفته شد', converted: 'به معامله رفت' };
export const BOARD_KIND_LABEL: Record<string, string> = { barter: 'تهاتر', purchase: 'خرید نقدی' };

export const BANNED_WORDS = ['کوالیفیکیشن', 'تسک', 'بکاپ', 'دیتابیس', 'Error:', 'undefined', 'null', 'HTTP ', 'status code', 'enum'];

/** Free tasks (decision 0027). */
export const TODO_PRIORITY_LABEL: Record<number, string> = { 1: 'فوری', 2: 'عادی', 3: 'هر وقت شد' };
export const TODO_RECUR_LABEL: Record<string, string> = { daily: 'هر روز', weekly: 'هر هفته', monthly: 'هر ماه' };
export const TODO_VIEW_LABEL = { today: 'امروز', mine: 'کارهای من', created: 'سپرده‌ام', team: 'تیم' } as const;

/** The four phases of a case (decision 0030) and the need cards of a request. */
export const PHASE_LABEL: Record<string, string> = { request: 'درخواست', assessment: 'ارزیابی', agreement: 'توافق', monitoring: 'پایش' };
export const PRICE_REVIEW_LABEL: Record<string, string> = { fair: 'قیمت مناسب', high: 'گران', low: 'ارزان؛ کیفیت بررسی شود' };
export const NEED_MODE_LABEL: Record<string, string> = { barter: 'تهاتری', cash: 'نقدی', both: 'نقدی و تهاتری' };
export const NEED_AGAINST_LABEL: Record<string, string> = { own_property: 'در برابر ملک همین پروژه', other_asset: 'در برابر دارایی دیگر' };
export const NEED_STATUS_LABEL: Record<string, string> = { new: 'منتظر بررسی', open: 'باز', done: 'به اجرا رسید', dropped: 'کنار رفت' };
/** Where an offer came from. */
export const OFFER_SOURCE_LABEL: Record<string, string> = { portal: 'از درگاه', phone: 'تلفنی', file: 'فایل پیشنهاد', price_list: 'فهرست قیمت', visit: 'حضوری' };
/** The builder's answer to an offer. */
export const OFFER_RESPONSE_LABEL: Record<string, string> = { liked: 'سازنده پسندید', declined: 'سازنده نپسندید' };
/** The stages of an agreement's life (decision 0037). */
export const AGREEMENT_STAGE_LABEL: Record<string, string> = { terms: 'معامله', approval: 'تأیید', contract: 'قرارداد و تضامین', execution: 'اجرا و تحویل', settlement: 'تسویه' };
export const AGREEMENT_KIND_LABEL: Record<string, string> = { barter: 'تهاتری', purchase: 'خرید نقدی' };

/** 0.5 process review (decision 0036): the flowchart of one need card, and the one timeline of a case. */
export const NEED_FLOW_LABEL = { rfq: 'استعلام', quotes: 'پیشنهادها', winner: 'برنده', contract: 'قرارداد', delivery: 'تحویل', done: 'انجام شد' } as const;
export const CASE_TIMELINE_LABEL = { request: 'ثبت پرونده', mandate: 'قرارداد کارگزاری و ارزیابی', supply: 'تأمین نیازها', close: 'بستن پرونده' } as const;
/** The documents a new case asks for in the last step of its wizard, by case kind (owner's choice, 0.5): where each one is kept. */
export const CASE_DOCUMENTS: Record<string, { kind: 'deed' | 'permit' | 'id_card'; label: string; owner: 'project' | 'builder' }[]> = {
  barter: [
    { kind: 'deed', label: 'سند یا قولنامهٔ زمین', owner: 'project' },
    { kind: 'permit', label: 'پروانهٔ ساخت', owner: 'project' },
    { kind: 'id_card', label: 'کارت ملی مدیر سازنده', owner: 'builder' },
  ],
  purchase: [{ kind: 'id_card', label: 'کارت ملی درخواست‌دهنده', owner: 'builder' }],
};

/** Families of asset types (decision 0044). */
export const ASSET_FAMILY_LABEL: Record<string, string> = {
  real_estate: 'ملک', share: 'سهم مشارکت', vehicle: 'خودرو', precious_metal: 'طلا و سکه', currency: 'ارز', commodity: 'کالا', equipment: 'ماشین‌آلات', receivable: 'چک و طلب',
};

/** What kind of answer an attribute of an asset type takes. */
export const ATTR_KIND_LABEL: Record<string, string> = {
  text: 'متن', int: 'عدد صحیح', decimal: 'عدد اعشاری', rials: 'مبلغ', date: 'تاریخ', bool: 'بله یا نه', choice: 'یکی از گزینه‌ها',
};

/** How an asset of a type is valued. */
export const ASSET_VALUATION_LABEL: Record<string, string> = {
  appraisal: 'کارشناسی', unit_price: 'قیمت روز هر واحد', fx_rate: 'نرخ ارز', face_value: 'مبلغ اسمی',
};

/** Where a new project, party or request is, until someone picks another place (owner, 2026-12-15). */
export const PLACE_DEFAULT = { province: 'فارس', city: 'شیراز' } as const;
