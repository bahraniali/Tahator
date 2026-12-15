/**
 * The person's day/night choice on this device: read from and written to the theme cookie (the server reads it so a page opens
 * without a flash), applied at once on <html data-theme>.
 *
 * Rules: «مثل گوشی» (system) removes data-theme so the phone decides; the cookie lives a year.
 * Never: stores the choice on the server or in local storage (one place: the cookie).
 */
import { DEFAULT_MODE, THEME_COOKIE, type ThemeMode } from '../../../shared/theme.ts';

export function readMode(): ThemeMode {
  const m = new RegExp(`(?:^|;\\s*)${THEME_COOKIE}=(light|dark|system)`).exec(document.cookie)?.[1];
  return (m as ThemeMode | undefined) ?? DEFAULT_MODE;
}

export function applyMode(mode: ThemeMode): void {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${THEME_COOKIE}=${mode}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  if (mode === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
}

export function isNight(mode: ThemeMode): boolean {
  return mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
}

/** Night now? Then day, else night: the one-tap switch in the menu. */
export function toggleMode(): ThemeMode {
  const next: ThemeMode = isNight(readMode()) ? 'light' : 'dark';
  applyMode(next);
  return next;
}
