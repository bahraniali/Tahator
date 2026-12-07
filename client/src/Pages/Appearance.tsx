/**
 * Settings → «ظاهر»: each person chooses day, night or «مثل گوشی» for their own phone; the system manager chooses the company's
 * main colour for everyone from the checked colours.
 *
 * Rules: the day/night choice is kept in a cookie on this device and applied at once (the server reads it, so pages open without a flash);
 * a colour change applies at once for this person and on the next page for everyone, with «برگرداندن»; people who may not change the
 * colour see it without the choices.
 * Never: offers a free colour picker (contrast is checked only for the presets); colours meaning (ok, warn, bad) are not changeable.
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { usePageData } from '../lib/page.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { Card, cx, ErrorBox, FormError, PageHeader, Skeleton, useToast } from '../Components/ui.tsx';
import { NAV_LABEL } from '../../../shared/glossary.ts';
import { SURFACES, THEME_COOKIE, THEME_MODES, type ThemeMode } from '../../../shared/theme.ts';

interface Data { brand: string; canEdit: boolean; presets: { key: string; label: string; light: string; dark: string }[] }

const MODE_ICON: Record<ThemeMode, IconName> = { system: 'themeSystem', light: 'themeLight', dark: 'themeDark' };

function readMode(): ThemeMode {
  const m = new RegExp(`(?:^|;\\s*)${THEME_COOKIE}=(light|dark)`).exec(document.cookie)?.[1];
  return (m as ThemeMode | undefined) ?? 'system';
}

function applyMode(mode: ThemeMode): void {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  if (mode === 'system') {
    document.cookie = `${THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    delete document.documentElement.dataset.theme;
  } else {
    document.cookie = `${THEME_COOKIE}=${mode}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    document.documentElement.dataset.theme = mode;
  }
}

/** Loads the company colour stylesheet again so a new colour shows without a full reload. */
function reloadThemeCss(): void {
  const link = document.querySelector<HTMLLinkElement>('link[href^="/theme.css"]');
  if (link) link.href = `/theme.css?v=${Date.now()}`;
}

function isNight(mode: ThemeMode): boolean {
  return mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
}

export function Appearance() {
  const q = usePageData<Data>();
  const toast = useToast();
  const [mode, setMode] = useState<ThemeMode>(readMode);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | undefined>();

  const pickMode = (m: ThemeMode) => { applyMode(m); setMode(m); };

  const pickBrand = async (key: string, undoTo?: string) => {
    if (!q.data || busy) return;
    const before = q.data.brand;
    setBusy(key);
    setErr(undefined);
    try {
      await post('appearance.brand', {}, { brand: key });
      reloadThemeCss();
      q.reload();
      if (!undoTo) toast({ tone: 'ok', text: 'رنگ عوض شد.', undo: () => void pickBrand(before, before) });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  const d = q.data;
  const night = isNight(mode);
  return (
    <div className="space-y-4">
      <PageHeader title={NAV_LABEL.appearance} />
      <Card title="حالت نمایش">
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="حالت نمایش">
          {THEME_MODES.map((m) => (
            <button key={m.key} role="radio" aria-checked={mode === m.key} onClick={() => pickMode(m.key)}
              className={cx('flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border text-sm', mode === m.key ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line text-muted')}>
              <Icon of={MODE_ICON[m.key]} size="bar" />
              {m.label}
            </button>
          ))}
        </div>
      </Card>

      <Card title="رنگ اصلی">
        {!d ? <Skeleton lines={2} /> : (
          <>
            {!d.canEdit && <p className="mb-3 text-sm text-muted">رنگ را مدیر سامانه برای همه انتخاب می‌کند.</p>}
            <div className="grid grid-cols-4 gap-3" role="radiogroup" aria-label="رنگ اصلی">
              {d.presets.filter((p) => d.canEdit || p.key === d.brand).map((p) => {
                const on = p.key === d.brand;
                return (
                  <button key={p.key} role="radio" aria-checked={on} disabled={!d.canEdit || !!busy} onClick={() => void pickBrand(p.key)}
                    className="flex min-h-11 flex-col items-center gap-1 text-xs disabled:cursor-default">
                    <span className={cx('flex size-11 items-center justify-center rounded-full', on && 'ring-2 ring-ink ring-offset-2 ring-offset-surface')}
                      style={{ background: night ? p.dark : p.light, color: night ? SURFACES.dark.onBrand : SURFACES.light.onBrand }}>
                      {on && <Icon of="selected" />}
                    </span>
                    <span className={on ? 'font-semibold' : 'text-muted'}>{p.label}</span>
                  </button>
                );
              })}
            </div>
            <FormError message={err} />
          </>
        )}
      </Card>
    </div>
  );
}
