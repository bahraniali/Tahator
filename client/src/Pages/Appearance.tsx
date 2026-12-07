/**
 * Settings → «ظاهر»: each person chooses day, night or «مثل گوشی» for their own phone; the system manager chooses the company's
 * main colour from the checked colours, the company name and logo, and the font (a ready one or their own, weight by weight).
 *
 * Rules: the day/night choice is kept in a cookie on this device and applied at once (the server reads it, so pages open without a flash);
 * a colour change applies at once for this person and on the next page for everyone, with «برگرداندن»; people who may not change the
 * colour see it without the choices.
 * Never: offers a free colour picker (contrast is checked only for the presets); colours meaning (ok, warn, bad) are not changeable;
 *        accepts an SVG logo.
 */
import { useRef, useState } from 'react';
import { router } from '@inertiajs/react';
import { post, postFile } from '../lib/api.ts';
import { usePageData } from '../lib/page.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { Button, Card, cx, ErrorBox, Field, FormError, Input, PageHeader, Skeleton, useToast } from '../Components/ui.tsx';
import { NAV_LABEL } from '../../../shared/glossary.ts';
import { DEFAULT_MODE, CUSTOM_FONT_FAMILY, FONT_FALLBACK, FONT_WEIGHTS, SURFACES, THEME_COOKIE, THEME_MODES, type ThemeMode } from '../../../shared/theme.ts';

interface Identity {
  name: string; logo: string | null; font: string; canEdit: boolean;
  fonts: { key: string; label: string; family: string }[];
  custom: { weight: number; uploaded: boolean }[];
}
interface Data { brand: string; canEdit: boolean; presets: { key: string; label: string; light: string; dark: string }[]; identity: Identity }

const SAMPLE = 'قرارداد ۱۲۴ · ۲٬۵۰۰٬۰۰۰ تومان';

const MODE_ICON: Record<ThemeMode, IconName> = { system: 'themeSystem', light: 'themeLight', dark: 'themeDark' };

function readMode(): ThemeMode {
  const m = new RegExp(`(?:^|;\\s*)${THEME_COOKIE}=(light|dark|system)`).exec(document.cookie)?.[1];
  return (m as ThemeMode | undefined) ?? DEFAULT_MODE;
}

function applyMode(mode: ThemeMode): void {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  if (mode === 'system') {
    document.cookie = `${THEME_COOKIE}=system; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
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
              className={cx('flex min-h-20 flex-col items-center justify-center gap-1 rounded-ctl border text-sm', mode === m.key ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line text-muted')}>
              <Icon of={MODE_ICON[m.key]} size="bar" />
              {m.label}
            </button>
          ))}
        </div>
      </Card>

      {d && <NameAndLogo id={d.identity} />}
      {d && <FontPicker id={d.identity} />}

      <Card title="رنگ اصلی">
        {!d ? <Skeleton lines={2} /> : (
          <>
            {!d.canEdit && <p className="mb-3 flex items-center gap-1 text-sm text-muted"><Icon of="roles" size="badge" />فقط مدیر سامانه</p>}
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

/** Shows the change for everyone: the stylesheet for this page, and the shared props (name, logo) for the frame. */
function refreshAll(): void {
  reloadThemeCss();
  router.reload();
}

function NameAndLogo(props: { id: Identity }) {
  const id = props.id;
  const toast = useToast();
  const [name, setName] = useState(id.name);
  const [err, setErr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement | null>(null);

  const run = async (fn: () => Promise<unknown>, done: string, undo?: () => void) => {
    setBusy(true);
    setErr(undefined);
    try {
      await fn();
      refreshAll();
      toast({ tone: 'ok', text: done, undo });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const before = id.name;
  const saveName = () => void run(() => post('identity.name', {}, { name }), 'نام عوض شد.', () => void post('identity.name', {}, { name: before }).then(refreshAll));

  if (!id.canEdit) return null;
  return (
    <Card title="نام و لوگو">
      <div className="space-y-3">
        <Field label="نام مجموعه" id="company-name">
          <div className="flex gap-2">
            <Input id="company-name" value={name} onChange={setName} />
            <Button variant="secondary" busy={busy} onClick={saveName}>ذخیره</Button>
          </div>
        </Field>
        <div className="flex items-center gap-3">
          <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-ctl border border-line bg-sunken">
            {id.logo ? <img src={id.logo} alt="لوگوی فعلی" className="max-h-14 max-w-14 object-contain" /> : <Icon of="logo" size="bar" />}
          </span>
          <Button variant="secondary" busy={busy} onClick={() => file.current?.click()}><Icon of="upload" /> {id.logo ? 'لوگوی تازه' : 'گذاشتن لوگو'}</Button>
          {id.logo && <Button variant="ghost" onClick={() => void run(() => post('identity.logoRemove', {}, {}), 'لوگو برداشته شد.')}><Icon of="remove" /> برداشتن</Button>}
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label="فایل لوگو"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => postFile('identity.logo', {}, f), 'لوگو گذاشته شد.'); }} />
        </div>
        <p className="text-xs text-muted">PNG، JPG یا WebP، تا ۵۱۲ کیلوبایت</p>
        <FormError message={err} />
      </div>
    </Card>
  );
}

function FontPicker(props: { id: Identity }) {
  const id = props.id;
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | undefined>();
  const hasCustom = id.custom.some((c) => c.weight === 400 && c.uploaded);
  const choices = [...id.fonts, ...(hasCustom ? [{ key: 'custom', label: 'فونت خودتان', family: CUSTOM_FONT_FAMILY }] : [])];

  const run = async (key: string, fn: () => Promise<unknown>, done?: string, undo?: () => void) => {
    setBusy(key);
    setErr(undefined);
    try {
      await fn();
      refreshAll();
      if (done) toast({ tone: 'ok', text: done, undo });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const pick = (key: string) => {
    const before = id.font;
    void run(key, () => post('identity.font', {}, { font: key }), 'فونت عوض شد.', () => void post('identity.font', {}, { font: before }).then(refreshAll));
  };

  return (
    <Card title="فونت">
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="فونت">
        {choices.filter((f) => id.canEdit || f.key === id.font).map((f) => {
          const on = f.key === id.font;
          return (
            <button key={f.key} role="radio" aria-checked={on} disabled={!id.canEdit || !!busy} onClick={() => pick(f.key)}
              className={cx('flex min-h-20 flex-col items-start justify-center gap-1 rounded-ctl border px-3 text-start disabled:cursor-default', on ? 'border-brand bg-brand-soft' : 'border-line')}
              style={{ fontFamily: `"${f.family}", ${FONT_FALLBACK}` }}>
              <span className="flex w-full items-center justify-between text-base font-bold">{f.label} {on && <Icon of="selected" />}</span>
              <span className="text-xs text-muted">{SAMPLE}</span>
            </button>
          );
        })}
      </div>
      {id.canEdit && (
        <details className="mt-3">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-brand"><Icon of="font" /> فونت خودتان</summary>
          <ul className="mt-1 divide-y divide-line">
            {FONT_WEIGHTS.map(({ w, label }) => {
              const up = id.custom.find((c) => c.weight === w)?.uploaded;
              return (
                <li key={w} className="flex min-h-12 items-center gap-2">
                  <Icon of={up ? 'done' : 'open'} />
                  <span className="flex-1 text-sm" style={{ fontWeight: w }}>{label}</span>
                  <label className={cx('flex min-h-11 cursor-pointer items-center gap-1 px-2 text-sm text-brand', busy && 'pointer-events-none opacity-50')}>
                    <Icon of="upload" /> {up ? 'عوض کردن' : 'فرستادن'}
                    <input type="file" accept=".woff2,.woff,.ttf,.otf" className="hidden"
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(`w${w}`, () => postFile('identity.fontFile', { weight: w }, f), `${label} رسید.`); }} />
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-xs text-muted">WOFF2، WOFF، TTF یا OTF · «معمولی» لازم است</p>
          {id.custom.some((c) => c.uploaded) && (
            <Button variant="ghost" onClick={() => void run('rm', () => post('identity.fontRemove', {}, {}), 'فونت خودتان برداشته شد.')}><Icon of="remove" /> برداشتن فونت خودتان</Button>
          )}
        </details>
      )}
      <FormError message={err} />
    </Card>
  );
}
