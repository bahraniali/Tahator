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
