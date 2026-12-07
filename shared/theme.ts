/**
 * Appearance: the company's main colour (one of a few ready colours, checked for contrast by day and by night) and each person's
 * day/night choice. The soft tint of each colour is computed, so a colour is one pair of values.
 *
 * Rules: only these presets can be chosen (a test checks every one for 4.5:1 contrast in both modes); red and green are not offered
 * because they already mean «problem» and «fine»; the default is lime (decision 0018).
 * Never: accepts a free colour value from a form; changes the meaning colours (ok, warn, bad).
 */
export interface BrandPreset { key: string; label: string; light: string; dark: string }

export const BRAND_PRESETS: BrandPreset[] = [
  { key: 'lime', label: 'لیمویی', light: '#3f6b00', dark: '#c8ff5a' },
  { key: 'blue', label: 'آبی', light: '#1f5fbf', dark: '#7eaaf0' },
  { key: 'indigo', label: 'نیلی', light: '#3b4fc4', dark: '#9aa8f5' },
  { key: 'purple', label: 'بنفش', light: '#8a2fa8', dark: '#d39be6' },
  { key: 'pink', label: 'سرخابی', light: '#b8255f', dark: '#f29bbd' },
  { key: 'orange', label: 'نارنجی', light: '#b04a05', dark: '#f6a26b' },
  { key: 'teal', label: 'فیروزه‌ای', light: '#0a6f62', dark: '#5fd3c0' },
  { key: 'cyan', label: 'آبی آسمانی', light: '#0e6f8a', dark: '#6cc9e6' },
  { key: 'graphite', label: 'خاکستری', light: '#3d4550', dark: '#b7c0cc' },
];
export const DEFAULT_BRAND = 'lime';

export const THEME_MODES = [
  { key: 'system', label: 'مثل گوشی' },
  { key: 'light', label: 'روز' },
  { key: 'dark', label: 'شب' },
] as const;
export type ThemeMode = (typeof THEME_MODES)[number]['key'];
export const THEME_COOKIE = 'tahator_theme';
/** What a person sees before choosing: like the phone (decision 0019: pastel by day, graphite by night). */
export const DEFAULT_MODE: ThemeMode = 'system';

/** The surfaces the brand colour sits on (must match client/src/app.css). */
export const SURFACES = { light: { surface: '#ffffff', bg: '#ffffff', onBrand: '#ffffff' }, dark: { surface: '#1b1e23', bg: '#0f1114', onBrand: '#0f1114' } } as const;

/** Mixes two #rrggbb colours: t of a, the rest of b. */
export function mix(a: string, b: string, t: number): string {
  return '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * t + parseInt(b.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, '0')).join('');
}

/** The four brand variables for a preset, by day and by night. */
export function brandVars(p: BrandPreset) {
  return {
    light: { brand: p.light, soft: mix(p.light, SURFACES.light.surface, 0.1), onBrand: SURFACES.light.onBrand },
    dark: { brand: p.dark, soft: mix(p.dark, SURFACES.dark.surface, 0.2), onBrand: SURFACES.dark.onBrand },
  };
}

export function presetOf(key: string | null | undefined): BrandPreset {
  return BRAND_PRESETS.find((p) => p.key === key) ?? BRAND_PRESETS.find((p) => p.key === DEFAULT_BRAND)!;
}

/** The four weights the app uses (Tailwind normal, medium, semibold, bold); a custom font needs at least the normal one. */
export const FONT_WEIGHTS = [
  { w: 400, label: 'معمولی' },
  { w: 500, label: 'متوسط' },
  { w: 600, label: 'نیمه‌پررنگ' },
  { w: 700, label: 'پررنگ' },
] as const;
export type FontWeight = (typeof FONT_WEIGHTS)[number]['w'];

/** Ready Persian fonts with all four weights (SIL OFL). Vazirmatn is in the app's own stylesheet; the others are in /fonts/fonts.css. */
export interface FontPreset { key: string; label: string; family: string }
export const FONT_PRESETS: FontPreset[] = [
  { key: 'vazirmatn', label: 'وزیرمتن', family: 'Vazirmatn' },
  { key: 'estedad', label: 'استعداد', family: 'T Estedad' },
  { key: 'plex', label: 'آی‌بی‌ام پلکس', family: 'T IBM Plex Sans Arabic' },
  { key: 'noto', label: 'نوتو', family: 'T Noto Sans Arabic' },
];
export const DEFAULT_FONT = 'vazirmatn';
/** The family name of a font the system manager uploads. */
export const CUSTOM_FONT_FAMILY = 'T Custom';
/** What is shown when a font is missing a letter, and while it loads. */
export const FONT_FALLBACK = 'Tahoma, "Segoe UI", system-ui, sans-serif';
