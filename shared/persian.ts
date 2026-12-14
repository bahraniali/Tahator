/**
 * Persian text and Iranian identifiers, shared by server and client: search folding, wrong-keyboard fix, invisible direction marks,
 * numbers in words, and the checks for IBAN (شبا), card, company national id (شناسه ملی) and mobile numbers, plus public holidays.
 *
 * Rules: folding is for comparing only, never for showing; checks follow the published check-digit rules (ISO 13616 for IBAN, Luhn for
 *        cards, the registry's weights for company ids); lunar holidays come from the Umm al-Qura calendar and may move a day, so they are
 *        reported as «احتمالا\u064B». Several tables and algorithms are adapted from Kashi (MIT, see THIRD_PARTY.md).
 * Never: changes text a person typed beyond removing direction-control characters; treats a bank name found from a number as proof.
 */

/** Persian and Arabic-Indic digits to Latin digits. */
export function latinDigits(s: string): string {
  return s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/** Only the digits of a text, Persian digits read as Latin. */
export const onlyDigits = (s: string) => latinDigits(s).replace(/\D/g, '');

/**
 * Folds text for comparing: Latin digits, lower case, Arabic «ي/ى» → «ی», «ك» → «ک», «ة/ۀ» → «ه», «أ/إ/ٱ» → «ا», «ؤ» → «و»,
 * no diacritics or tatweel, and no spaces, half-spaces or direction marks: «کاشی سازان», «کاشی\u200Cسازان» and «کاشیسازان» fold the same.
 */
export function foldForSearch(text: string): string {
  return latinDigits(text).toLowerCase()
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[ةۀ]/g, 'ه').replace(/[أإٱ]/g, 'ا').replace(/ؤ/g, 'و')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\s\u200C\u200D\u200E\u200F]+/g, '');
}

// the standard Persian keyboard (ISIRI 9147) on QWERTY keys
const EN_KEYS = "qwertyuiop[]\\asdfghjkl;'zxcvbnm,C?H";
const FA_KEYS = 'ضصثقفغعهخحجچپشسیبلاتنمکگظطزرذدپوژ؟آ';
const toFaKey = new Map([...EN_KEYS].map((ch, i) => [ch, FA_KEYS[i]]));

/** Text typed with the English layout by mistake, as the Persian it was meant to be: «sghl» → «سلام». */
export function fixKeyboardLayout(text: string): string {
  return [...text].map((ch) => toFaKey.get(ch === 'C' || ch === 'H' ? ch : ch.toLowerCase()) ?? ch).join('');
}

/** A guess that Latin text was Persian typed on the English layout (no vowels, or ; ' [ ] , inside a word). */
export function looksLikeWrongLayout(text: string): boolean {
  const t = text.trim();
  if (!t || /[؀-ۿ]/.test(t) || !/[a-z]/i.test(t)) return false;
  const words = t.split(/\s+/).filter((w) => /[a-z]/i.test(w));
  const odd = words.filter((w) => /[a-z][;'[\],\\]|[;'[\],\\][a-z]/i.test(w) || (w.length >= 3 && !/[aeiouy]/i.test(w)));
  return odd.length > 0 && odd.length * 2 >= words.length;
}

/** The ways to search for what a person typed: the folded text, and its keyboard-fixed form when it looks mistyped. */
export function searchForms(query: string): string[] {
  const q = foldForSearch(query);
  if (!q) return [];
  return looksLikeWrongLayout(query) ? [q, foldForSearch(fixKeyboardLayout(query))] : [q];
}

/** True when text contains what a person searched for, folded both ways (and keyboard-fixed when it looks mistyped). */
export function matchesSearch(text: string, query: string): boolean {
  const forms = searchForms(query);
  if (!forms.length) return true;
  const t = foldForSearch(text);
  return forms.some((f) => t.includes(f));
}

/**
 * Invisible characters that change the order text is shown in (embeddings, overrides, isolates: U+202A–202E, U+2066–2069).
 * One in a party name could make a printed contract read differently from what was stored («Trojan Source»).
 */
export const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
export const stripBidiControls = (s: string) => s.replace(BIDI_CONTROLS, '');

const ONES = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
const TEENS = ['ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
const TENS = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
const HUNDREDS = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
const SCALES = ['', 'هزار', 'میلیون', 'میلیارد', 'هزار میلیارد'];

function under1000(n: number): string {
  const parts: string[] = [];
  const rest = n % 100;
  if (n >= 100) parts.push(HUNDREDS[Math.floor(n / 100)]);
  if (rest >= 10 && rest < 20) parts.push(TEENS[rest - 10]);
  else {
    if (rest >= 20) parts.push(TENS[Math.floor(rest / 10)]);
    if (rest % 10) parts.push(ONES[rest % 10]);
  }
  return parts.join(' و ');
}

/** A whole number in Persian words: 4_200_000_000 → «چهار میلیارد و دویست میلیون»; up to 10^15. */
export function numberToWords(value: number | bigint): string {
  let n = typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
  if (n === 0n) return 'صفر';
  const negative = n < 0n;
  if (negative) n = -n;
  if (n >= 10n ** 15n) return '';
  const groups: string[] = [];
  for (let i = 0; n > 0n; i += 1, n /= 1000n) {
    const g = Number(n % 1000n);
    if (!g) continue;
    groups.unshift([i === 1 && g === 1 ? '' : under1000(g), SCALES[i]].filter(Boolean).join(' '));
  }
  return (negative ? 'منفی ' : '') + groups.join(' و ');
}

/** Rials as toman in words: «چهار میلیارد و دویست میلیون تومان». */
export const tomanWords = (rials: number) => `${numberToWords(Math.trunc(rials / 10))} تومان`;

/** Banks by the three-digit code inside an Iranian IBAN (after IR and the two check digits); the list may be incomplete. */
const IBAN_BANKS: Record<string, string> = {
  '010': 'بانک مرکزی', '011': 'بانک صنعت و معدن', '012': 'بانک ملت', '013': 'بانک رفاه', '014': 'بانک مسکن', '015': 'بانک سپه', '016': 'بانک کشاورزی',
  '017': 'بانک ملی', '018': 'بانک تجارت', '019': 'بانک صادرات', '020': 'بانک توسعه صادرات', '021': 'پست بانک', '022': 'بانک توسعه تعاون',
  '053': 'بانک کارآفرین', '054': 'بانک پارسیان', '055': 'بانک اقتصاد نوین', '056': 'بانک سامان', '057': 'بانک پاسارگاد', '058': 'بانک سرمایه',
  '059': 'بانک سینا', '060': 'بانک قرض\u200Cالحسنه مهر ایران', '061': 'بانک شهر', '062': 'بانک آینده', '064': 'بانک گردشگری', '066': 'بانک دی',
  '069': 'بانک ایران زمین', '070': 'بانک قرض\u200Cالحسنه رسالت', '078': 'بانک خاورمیانه',
};

/** Banks by the first six digits of a card (BIN); the list may be incomplete. */
const CARD_BANKS: Record<string, string> = {
  '603799': 'بانک ملی', '589210': 'بانک سپه', '627648': 'بانک توسعه صادرات', '627961': 'بانک صنعت و معدن', '603770': 'بانک کشاورزی', '639217': 'بانک کشاورزی',
  '628023': 'بانک مسکن', '627760': 'پست بانک', '502908': 'بانک توسعه تعاون', '627412': 'بانک اقتصاد نوین', '622106': 'بانک پارسیان', '639194': 'بانک پارسیان',
  '627884': 'بانک پارسیان', '502229': 'بانک پاسارگاد', '639347': 'بانک پاسارگاد', '627488': 'بانک کارآفرین', '502910': 'بانک کارآفرین', '621986': 'بانک سامان',
  '639346': 'بانک سینا', '639607': 'بانک سرمایه', '636214': 'بانک آینده', '502806': 'بانک شهر', '504706': 'بانک شهر', '502938': 'بانک دی', '603769': 'بانک صادرات',
  '610433': 'بانک ملت', '991975': 'بانک ملت', '627353': 'بانک تجارت', '585983': 'بانک تجارت', '589463': 'بانک رفاه', '505785': 'بانک ایران زمین',
  '606373': 'بانک قرض\u200Cالحسنه مهر ایران', '505416': 'بانک گردشگری', '636795': 'بانک مرکزی', '585947': 'بانک خاورمیانه', '505809': 'بانک خاورمیانه',
  '504172': 'بانک قرض\u200Cالحسنه رسالت', '627381': 'بانک انصار', '639599': 'بانک قوامین', '636949': 'بانک حکمت ایرانیان', '639370': 'بانک مهر اقتصاد',
};

function mod97(numeric: string): number {
  let r = 0;
  for (let i = 0; i < numeric.length; i += 7) r = Number(String(r) + numeric.slice(i, i + 7)) % 97;
  return r;
}

/** An Iranian IBAN: IR and 24 digits whose check digits are right (ISO 13616). «IR» may be left out; spaces and dashes are ignored. */
export function isValidIban(value: string): boolean {
  const raw = latinDigits(value).toUpperCase().replace(/[\s-]/g, '');
  const d = raw.startsWith('IR') ? raw.slice(2) : raw;
  return /^\d{24}$/.test(d) && mod97(`${d.slice(2)}1827${d.slice(0, 2)}`) === 1;
}

/** A 16-digit card number that passes the Luhn check (and is not one digit repeated). */
export function isValidCardNumber(value: string): boolean {
  const n = onlyDigits(value);
  if (!/^\d{16}$/.test(n) || /^(\d)\1{15}$/.test(n)) return false;
  let sum = 0;
  for (let i = 0; i < 16; i += 1) {
    let d = Number(n[15 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export type BankAccountKind = 'iban' | 'card' | 'account';

/**
 * What a typed bank account is and whether it can be right: something that looks like an IBAN (starts with IR, or 24 digits) must pass
 * its check, 16 digits must be a valid card; any other 5–20 digits is taken as a plain account number. The bank name is a hint only.
 */
export function checkBankAccount(value: string): { ok: boolean; kind: BankAccountKind | null; bank: string | null; normalized: string } {
  const raw = latinDigits(value).toUpperCase().replace(/[\s\-_.]/g, '');
  if (raw.startsWith('IR') || /^\d{24}$/.test(raw)) {
    const d = raw.replace(/^IR/, '');
    const ok = isValidIban(d);
    return { ok, kind: 'iban', bank: ok ? IBAN_BANKS[d.slice(2, 5)] ?? null : null, normalized: `IR${d}` };
  }
  if (/^\d{16}$/.test(raw)) {
    const ok = isValidCardNumber(raw);
    return { ok, kind: 'card', bank: ok ? CARD_BANKS[raw.slice(0, 6)] ?? null : null, normalized: raw };
  }
  if (/^\d{5,20}$/.test(raw)) return { ok: true, kind: 'account', bank: null, normalized: raw };
  return { ok: false, kind: null, bank: null, normalized: raw };
}

/** IR and groups of four, for reading: «IR06 0170 0000 …». */
export const formatIban = (value: string) => `IR${onlyDigits(value).slice(0, 24)}`.replace(/(.{4})(?=.)/g, '$1 ');

/** A person's national code (کد ملی): 10 digits with the mod-11 check, not one digit repeated. */
export function isValidPersonNationalId(raw: string): boolean {
  const v = onlyDigits(raw);
  if (!/^\d{10}$/.test(v) || /^(\d)\1{9}$/.test(v)) return false;
  const sum = [...v.slice(0, 9)].reduce((s, d, i) => s + Number(d) * (10 - i), 0) % 11;
  const check = Number(v[9]);
  return sum < 2 ? check === sum : check === 11 - sum;
}

const LEGAL_WEIGHTS = [29, 27, 23, 19, 17, 29, 27, 23, 19, 17];

/** A company's national id (شناسه ملی اشخاص حقوقی): 11 digits; the tenth digit + 2 is added to each digit, weighted, mod 11. */
export function isValidCompanyId(raw: string): boolean {
  const n = onlyDigits(raw);
  if (!/^\d{11}$/.test(n) || /^0+$/.test(n.slice(3, 9))) return false;
  const d = [...n].map(Number);
  const dec = d[9] + 2;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) sum += (d[i] + dec) * LEGAL_WEIGHTS[i];
  const r = sum % 11;
  return (r === 10 ? 0 : r) === d[10];
}

/** A mobile number in the one stored form 09xxxxxxxxx (+98…, 0098…, 98… and 9… accepted), or null when it is not a mobile number. */
export function normalizeMobile(value: string): string | null {
  let d = onlyDigits(value);
  if (d.startsWith('0098')) d = `0${d.slice(4)}`;
  else if (d.startsWith('98') && d.length === 12) d = `0${d.slice(2)}`;
  else if (d.startsWith('9') && d.length === 10) d = `0${d}`;
  return /^09\d{9}$/.test(d) ? d : null;
}

/** True when what was typed is meant as a mobile number (starts with 09, +989, 00989 or 989), right or wrong. */
export const looksLikeMobile = (value: string) => /^(\+?98|0098|0)?9/.test(latinDigits(value).replace(/[\s\-()]/g, '')) && onlyDigits(value).length >= 10;

/** Fixed public holidays of the solar calendar, by «month-day». */
const SOLAR_HOLIDAYS: Record<string, string> = {
  '1-1': 'عید نوروز', '1-2': 'عید نوروز', '1-3': 'عید نوروز', '1-4': 'عید نوروز', '1-12': 'روز جمهوری اسلامی', '1-13': 'روز طبیعت',
  '3-14': 'رحلت امام خمینی', '3-15': 'قیام ۱۵ خرداد', '11-22': 'پیروزی انقلاب اسلامی', '12-29': 'ملی شدن صنعت نفت',
};

/** Public holidays of the lunar calendar, by «month-day»; the official day can differ by one from the computed calendar. */
const LUNAR_HOLIDAYS: Record<string, string> = {
  '1-9': 'تاسوعا', '1-10': 'عاشورا', '2-20': 'اربعین', '2-28': 'رحلت پیامبر و شهادت امام حسن', '2-30': 'شهادت امام رضا', '3-8': 'شهادت امام حسن عسکری',
  '3-17': 'میلاد پیامبر', '6-3': 'شهادت حضرت فاطمه', '7-13': 'ولادت امام علی', '7-27': 'مبعث', '8-15': 'ولادت امام زمان', '9-21': 'شهادت امام علی',
  '10-1': 'عید فطر', '10-2': 'عید فطر', '10-25': 'شهادت امام صادق', '12-10': 'عید قربان', '12-18': 'عید غدیر',
};

const solarParts = new Intl.DateTimeFormat('en-US-u-ca-persian', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });
let lunarParts: Intl.DateTimeFormat | null = null;
try { lunarParts = new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura', { timeZone: 'UTC', month: 'numeric', day: 'numeric' }); } catch { lunarParts = null; }
const md = (f: Intl.DateTimeFormat, d: Date) => { const p = f.formatToParts(d); return `${Number(p.find((x) => x.type === 'month')!.value)}-${Number(p.find((x) => x.type === 'day')!.value)}`; };

/**
 * Why a YYYY-MM-DD day is not a working day, or null: «جمعه», a fixed holiday by name, or «احتمالا\u064B تعطیل: …» for a lunar holiday
 * (Thursday is a half day for many offices and is not reported).
 */
export function holidayOf(day: string): string | null {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const solar = SOLAR_HOLIDAYS[md(solarParts, d)];
  if (solar) return `تعطیل رسمی: ${solar}`;
  if (lunarParts) {
    const lunar = LUNAR_HOLIDAYS[md(lunarParts, d)];
    // the last day of Safar is the holiday even when the month has 29 days
    const safarEnd = !lunar && md(lunarParts, new Date(d.getTime() + 86_400_000)) === '3-1' && md(lunarParts, d) === '2-29' ? LUNAR_HOLIDAYS['2-30'] : null;
    if (lunar || safarEnd) return `احتمالا\u064B تعطیل: ${lunar ?? safarEnd}`;
  }
  return d.getUTCDay() === 5 ? 'جمعه' : null;
}
