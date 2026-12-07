/**
 * Business time: Tehran time zone and the Persian (Jalali) calendar for everything a person reads.
 *
 * Rules: store instants as ISO-8601 UTC strings and calendar days as YYYY-MM-DD in Tehran time; show them with the Persian calendar.
 * Never: shows a UTC date to a person (several real bugs came from that).
 */
export const BUSINESS_TZ = 'Asia/Tehran';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const faDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: BUSINESS_TZ, year: 'numeric', month: 'long', day: 'numeric' });
const faDateTime = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: BUSINESS_TZ, year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Today's calendar day in Tehran as YYYY-MM-DD. */
export function todayTehran(now = new Date()): string {
  return dayFmt.format(now);
}

/** Adds whole days to a YYYY-MM-DD day. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from day a to day b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** Shows a YYYY-MM-DD day in the Persian calendar, e.g. «۱۶ آذر ۱۴۰۵». */
export function showDay(day: string | null | undefined): string {
  if (!day) return '—';
  return faDate.format(new Date(`${day}T12:00:00Z`));
}

/** Shows an ISO instant in the Persian calendar with Tehran time. */
export function showInstant(iso: string | null | undefined): string {
  if (!iso) return '—';
  return faDateTime.format(new Date(iso));
}

const jParts = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });

export const JALALI_MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];

/** The Persian calendar year, month and day of a YYYY-MM-DD day. */
export function toJalali(day: string): { jy: number; jm: number; jd: number } {
  const parts = jParts.formatToParts(new Date(`${day}T12:00:00Z`));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { jy: get('year'), jm: get('month'), jd: get('day') };
}

/** The YYYY-MM-DD day of a Persian calendar date, or null when that date does not exist (e.g. 30 Esfand of a common year). */
export function fromJalali(jy: number, jm: number, jd: number): string | null {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd) || jm < 1 || jm > 12 || jd < 1 || jd > 31) return null;
  // estimate from 1 Farvardin ≈ 21 March, then walk to the exact day by asking the calendar itself
  const offset = jm <= 6 ? (jm - 1) * 31 : 186 + (jm - 7) * 30;
  let day = addDays(`${jy + 621}-03-21`, offset + jd - 1);
  const ord = (m: number, d: number) => (m <= 6 ? (m - 1) * 31 : 186 + (m - 7) * 30) + d;
  for (let i = 0; i < 8; i++) {
    const j = toJalali(day);
    if (j.jy === jy && j.jm === jm && j.jd === jd) return day;
    let diff = (jy - j.jy) * 365 + ord(jm, jd) - ord(j.jm, j.jd);
    if (diff === 0) diff = jy > j.jy || (jy === j.jy && ord(jm, jd) > ord(j.jm, j.jd)) ? 1 : -1;
    day = addDays(day, diff);
  }
  const j = toJalali(day);
  return j.jy === jy && j.jm === jm && j.jd === jd ? day : null;
}

/** Number of days in a Persian calendar month (Esfand has 30 in a leap year). */
export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return fromJalali(jy, 12, 30) ? 30 : 29;
}
