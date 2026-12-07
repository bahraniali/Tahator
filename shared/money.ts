/**
 * Money rules shared by server and client: amounts are integer rials, shown as toman with thousands separators.
 *
 * Rules: one unit in code (rials) and the unit is named in every column (amount_rials); conversion happens only for display.
 * Never: uses floating-point money; accepts an amount above the typing-mistake cap.
 */

/** Largest single amount the system accepts: 10^15 rials (a typing-mistake guard, well inside safe integers). */
export const MAX_RIALS = 1_000_000_000_000_000;

/** Returns true when v is an integer rial amount within the cap (zero and negatives allowed for postings). */
export function isValidRials(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && Math.abs(v) <= MAX_RIALS;
}

/** Formats rials as toman with Persian digits and separators, e.g. «۱۲٬۵۰۰٬۰۰۰ تومان». */
export function formatToman(rials: number | bigint): string {
  const toman = typeof rials === 'bigint' ? rials / 10n : BigInt(Math.trunc(rials / 10));
  return `${new Intl.NumberFormat('fa-IR').format(toman)} تومان`;
}

/** A short toman amount for small spaces (a dashboard card on a phone): «۱۸ میلیارد تومان», «۲٫۵ میلیون تومان»; the exact figure goes beside it. */
export function compactToman(rials: number): string {
  const toman = Math.trunc(rials / 10);
  const abs = Math.abs(toman);
  const f = (x: number) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: x < 10 ? 1 : 0 }).format(x);
  if (abs >= 1e9) return `${f(toman / 1e9)} میلیارد تومان`;
  if (abs >= 1e6) return `${f(toman / 1e6)} میلیون تومان`;
  return formatToman(rials);
}

/** The short form split in two, so a number can be shown large (and counted up) with its unit beside it. */
export function compactParts(rials: number): { value: number; unit: string; digits: number } {
  const toman = Math.trunc(rials / 10);
  const abs = Math.abs(toman);
  if (abs >= 1e9) return { value: toman / 1e9, unit: 'میلیارد تومان', digits: abs < 1e10 ? 1 : 0 };
  if (abs >= 1e6) return { value: toman / 1e6, unit: 'میلیون تومان', digits: abs < 1e7 ? 1 : 0 };
  return { value: toman, unit: 'تومان', digits: 0 };
}

/** Parses a toman amount typed by a person (Persian or Latin digits, separators allowed) into rials. */
export function parseTomanToRials(input: string): number | null {
  const latin = input.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const digits = latin.replace(/[,،٬\s]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const rials = Number(digits) * 10;
  return isValidRials(rials) ? rials : null;
}

/** Basis points: 10000 = 100 %. Shares of an asset are stored in basis points. */
export const FULL_SHARE_BP = 10_000;

/** Applies basis points to an amount, rounding down to whole rials. */
export function applyBp(rials: number, bp: number): number {
  return Number((BigInt(rials) * BigInt(bp)) / 10_000n);
}
