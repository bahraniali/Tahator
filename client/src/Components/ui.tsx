/**
 * Shared UI primitives: buttons, fields, cards, badges, states (loading, empty, error), tabs, dialog, toasts with undo, and data hooks.
 *
 * Rules: every colour from tokens; touch targets ≥ 44px; labels always visible; every submit shows «busy» at once and blocks a second tap;
 * errors appear on the field; success is a short toast, with «برگرداندن» when the action can be undone.
 * Never: a disabled button without a reason beside it; a full-screen dialog for information.
 */
import { createContext, isValidElement, useId, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type FormEvent, type HTMLAttributes } from 'react';
import { ApiError } from '../lib/api.ts';
import { formatToman, parseTomanToRials } from '../../../shared/money.ts';
import { holidayOf, matchesSearch, tomanWords } from '../../../shared/persian.ts';
import { JALALI_MONTHS, fromJalali, jalaliMonthLength, toJalali, todayTehran } from '../../../shared/time.ts';
import { STATUS_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { Link } from '../lib/router.tsx';
import { createPortal } from 'react-dom';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Button(props: { children?: ReactNode; onClick?: () => void; type?: 'button' | 'submit'; variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'quiet'; busy?: boolean; disabled?: boolean; className?: string; title?: string; icon?: IconName }) {
  const v = props.variant ?? 'primary';
  const [showSpin, setShowSpin] = useState(false);
  useEffect(() => {
    if (!props.busy) { setShowSpin(false); return; }
    const t = setTimeout(() => setShowSpin(true), 150);
    return () => clearTimeout(t);
  }, [props.busy]);
  return (
    <button
      type={props.type ?? 'button'} onClick={props.onClick} disabled={props.disabled || props.busy} aria-busy={props.busy ? 'true' : undefined} title={props.title}
      className={cx(
        'press inline-flex min-h-11 items-center justify-center gap-2 rounded-ctl px-4 text-[15px] font-semibold disabled:cursor-not-allowed disabled:opacity-60',
        v === 'primary' && 'bg-brand text-on-brand hover:opacity-90',
        v === 'secondary' && 'border border-line bg-surface text-ink hover:bg-sunken',
        v === 'danger' && 'bg-bad text-on-brand hover:opacity-90',
        v === 'ghost' && 'text-brand hover:bg-brand-soft',
        v === 'quiet' && 'px-3 text-[14px] font-medium text-muted hover:bg-sunken hover:text-ink',
        props.className,
      )}
    >
      {showSpin ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" /> : props.icon && <Icon of={props.icon} />}
      {props.children}
    </button>
  );
}

export function Field(props: { label: string; error?: string; hint?: string; children?: ReactNode; id?: string }) {
  // A picker holds many buttons; a wrapping <label> would name the first one after the field, so pickers get a named group instead.
  const picker = isValidElement(props.children) && !!(props.children.type as { isPicker?: boolean }).isPicker;
  const lid = useId();
  const body = (
    <>
      <span id={lid} className="mb-1 block text-sm font-medium text-ink">{props.label}</span>
      <FieldLabelCtx.Provider value={props.label}>{props.children}</FieldLabelCtx.Provider>
      {props.hint && !props.error && <span className="mt-1 block text-xs text-muted">{props.hint}</span>}
      {props.error && <span className="mt-1 block text-sm text-bad" role="alert">{props.error}</span>}
    </>
  );
  return picker
    ? <div role="group" aria-labelledby={lid} className="block">{body}</div>
    : <label className="block" htmlFor={props.id}>{body}</label>;
}

const inputCls = 'block min-h-11 w-full rounded-ctl border border-field bg-surface px-3 text-base text-ink placeholder:text-muted';
export const triggerCls = 'press flex min-h-11 items-center justify-between gap-2 rounded-ctl border border-field bg-surface px-3 text-start text-base text-ink';

export function Input(props: { value: string; onChange: (v: string) => void; type?: string; inputMode?: HTMLAttributes<HTMLInputElement>['inputMode']; placeholder?: string; id?: string; autoComplete?: string; dir?: string; required?: boolean; name?: string }) {
  return <input id={props.id} name={props.name} className={inputCls} value={props.value} onChange={(e: { target: HTMLInputElement }) => props.onChange(e.target.value)} type={props.type ?? 'text'} inputMode={props.inputMode} placeholder={props.placeholder} autoComplete={props.autoComplete} dir={props.dir} required={props.required} />;
}

export function Textarea(props: { value: string; onChange: (v: string) => void; rows?: number; id?: string }) {
  return <textarea id={props.id} className={cx(inputCls, 'py-2')} rows={props.rows ?? 3} value={props.value} onChange={(e: { target: HTMLTextAreaElement }) => props.onChange(e.target.value)} />;
}

/** The label of the enclosing Field, so a picker sheet can title itself without the page repeating it. */
export const FieldLabelCtx = createContext<string>('');

type Opt = { value: string; label: string; icon?: IconName };
/** «+ طرف تازه» inside a picker: makes the missing record without leaving the form (0.3). */
export type CreateOpt = { label: string; onClick: () => void };

function CreateButton(props: { create: CreateOpt; wide?: boolean }) {
  return (
    <button type="button" data-create="true" onClick={props.create.onClick}
      className={cx('press flex min-h-11 items-center gap-1 rounded-ctl border border-dashed border-brand px-3 text-[15px] font-medium text-brand', props.wide && 'min-h-12 w-full')}>
      <Icon of="add" />{props.create.label}
    </button>
  );
}

/**
 * A choice without a native drop-down (decision 0020): up to four options are inline cards in one tap;
 * more open a bottom sheet of large rows, with search from ten. Always RTL, always 44 px targets.
 */
export function Select(props: { value: string; onChange: (v: string) => void; options: Opt[]; id?: string; placeholder?: string; label?: string; create?: CreateOpt; searchable?: boolean }) {
  const label = useContext(FieldLabelCtx) || props.label || props.placeholder || 'انتخاب';
  // «انتخاب کنید» only prompts; any other placeholder («همه نقش‌ها») is a real choice with the empty value.
  const prompt = props.placeholder === UI_LABEL.choose;
  const all: Opt[] = props.placeholder !== undefined && !prompt ? [{ value: '', label: props.placeholder }, ...props.options] : props.options;
  if (all.length <= 4 && !props.searchable) {
    return (
      <div id={props.id} role="radiogroup" aria-label={label} data-picker="cards" className="flex flex-wrap gap-2">
        {all.map((o) => {
          const on = o.value === props.value;
          return (
            <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => props.onChange(o.value)}
              className={cx('press min-h-11 rounded-ctl border px-3 text-start text-[15px] font-medium', on ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-ink', o.value === '' && !on && 'text-muted')}>
              <span className="inline-flex items-center gap-1.5">{o.icon && <Icon of={o.icon} />}{o.label}</span>
            </button>
          );
        })}
        {props.create && <CreateButton create={props.create} />}
      </div>
    );
  }
  return <SheetPicker id={props.id} title={label} value={props.value} options={all} onChange={props.onChange} search={props.searchable || all.length >= 10} prompt={props.placeholder} create={props.create} />;
}

/** A field-looking button that opens a bottom sheet of options; `cols` lays short options (numbers, months) out as a grid. */
export function SheetPicker(props: { value: string; onChange: (v: string) => void; options: Opt[]; title: string; id?: string; search?: boolean; cols?: number; className?: string; prompt?: string; create?: CreateOpt }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const cur = props.options.find((o) => o.value === props.value);
  const shown = q ? props.options.filter((o) => matchesSearch(o.label, q)) : props.options;
  const pick = (v: string) => { props.onChange(v); setOpen(false); setQ(''); };
  return (
    <>
      <button type="button" id={props.id} data-picker="sheet" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
        className={cx(triggerCls, props.className ?? 'w-full', !cur?.value && 'text-muted')}>
        <span className="truncate">{cur?.label ?? props.prompt ?? UI_LABEL.choose}</span>
        <span aria-hidden="true" className="shrink-0 text-muted">▾</span>
      </button>
      {createPortal(
        <dialog ref={ref} dir="rtl" aria-label={props.title} onClose={(e) => { e.stopPropagation(); setOpen(false); setQ(''); }}
          onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) setOpen(false); }}
          className="sheet-in mx-auto mb-0 mt-auto max-h-[85vh] w-full max-w-lg rounded-t-card border border-line bg-surface p-0 text-ink backdrop:bg-black/40 md:mb-auto md:rounded-card">
          <div className="flex max-h-[85vh] flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-line p-3">
              <h2 className="text-base font-bold">{props.title}</h2>
              <button type="button" className="press grid size-11 place-items-center rounded-ctl text-muted" aria-label="بستن" onClick={() => setOpen(false)}><Icon of="close" /></button>
            </div>
            {props.search && (
              <div className="p-3 pb-0">
                <input className={inputCls} type="search" value={q} placeholder="جستجو" aria-label="جستجو" onChange={(e: { target: HTMLInputElement }) => setQ(e.target.value)} />
              </div>
            )}
            {props.create && (
              <div className="p-3 pb-0">
                <CreateButton wide create={{ label: props.create.label, onClick: () => { setOpen(false); setQ(''); props.create!.onClick(); } }} />
              </div>
            )}
            <div role="listbox" aria-label={props.title} className={cx('overflow-y-auto p-3', props.cols ? 'grid gap-2' : 'flex flex-col gap-1')} style={props.cols ? { gridTemplateColumns: `repeat(${props.cols}, minmax(0, 1fr))` } : undefined}>
              {shown.length === 0 && <p className="p-3 text-center text-sm text-muted">چیزی پیدا نشد</p>}
              {shown.map((o) => {
                const on = o.value === props.value;
                return (
                  <button key={o.value} type="button" role="option" aria-selected={on} onClick={() => pick(o.value)}
                    className={cx('press flex min-h-12 items-center gap-2 rounded-ctl border px-3 text-[15px]', props.cols ? 'justify-center' : 'justify-between text-start',
                      on ? 'border-brand bg-brand-soft font-bold text-brand' : 'border-transparent hover:bg-sunken', o.value === '' && 'text-muted')}>
                    <span className="inline-flex items-center gap-2">{o.icon && <Icon of={o.icon} />}{o.label}</span>
                    {on && !props.cols && <Icon of="selected" />}
                  </button>
                );
              })}
            </div>
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}

Select.isPicker = true;

/** Toman input: accepts Persian or Latin digits and separators, reports rials to the form. */
export function MoneyInput(props: { rials: number | null; onChange: (rials: number | null) => void; id?: string }) {
  const [text, setText] = useState(props.rials != null ? String(props.rials / 10) : '');
  const parsed = parseTomanToRials(text);
  return (
    <div>
      <div className="relative">
        <input id={props.id} className={cx(inputCls, 'pe-16')} inputMode="numeric" value={text} onChange={(e: { target: HTMLInputElement }) => { setText(e.target.value); props.onChange(parseTomanToRials(e.target.value)); }} />
        <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-sm text-muted">تومان</span>
      </div>
      {parsed != null && parsed > 0 && <span className="mt-1 block text-xs text-muted" aria-live="polite">{formatToman(parsed)}<span className="block text-ink">{tomanWords(parsed)}</span></span>}
    </div>
  );
}

/**
 * A Persian-calendar date: day, month and year as three taps (no typing, no Gregorian); reports YYYY-MM-DD or '' to the form.
 * Optional fields offer «بدون تاریخ».
 */
export function DateField(props: { value: string; onChange: (day: string) => void; optional?: boolean; id?: string; yearsBack?: number; yearsAhead?: number }) {
  const now = toJalali(todayTehran());
  const cur = props.value ? toJalali(props.value) : null;
  const [jy, setJy] = useState(cur?.jy ?? now.jy);
  const [jm, setJm] = useState(cur?.jm ?? now.jm);
  const [jd, setJd] = useState(cur?.jd ?? now.jd);
  const [on, setOn] = useState(!!props.value || !props.optional);
  const emit = (y: number, m: number, d: number, active = on) => {
    const len = jalaliMonthLength(y, m);
    const dd = Math.min(d, len);
    setJy(y); setJm(m); setJd(dd);
    props.onChange(active ? fromJalali(y, m, dd) ?? '' : '');
  };
  useEffect(() => { if (!props.optional && !props.value) emit(jy, jm, jd, true); }, []);
  const years = Array.from({ length: (props.yearsBack ?? 1) + (props.yearsAhead ?? 5) + 1 }, (_, i) => now.jy - (props.yearsBack ?? 1) + i);
  if (!on) return <Button variant="secondary" onClick={() => { setOn(true); emit(jy, jm, jd, true); }}>انتخاب تاریخ</Button>;
  const fa = (n: number) => n.toLocaleString('fa-IR', { useGrouping: false });
  const picked = fromJalali(jy, jm, Math.min(jd, jalaliMonthLength(jy, jm)));
  const holiday = picked ? holidayOf(picked) : null;
  return (
    <div className="flex flex-wrap items-center gap-2" id={props.id}>
      <SheetPicker title="روز" className="w-20" cols={5} value={String(jd)} onChange={(v) => emit(jy, jm, Number(v))}
        options={Array.from({ length: jalaliMonthLength(jy, jm) }, (_, i) => ({ value: String(i + 1), label: fa(i + 1) }))} />
      <SheetPicker title="ماه" className="w-32" cols={3} value={String(jm)} onChange={(v) => emit(jy, Number(v), jd)}
        options={JALALI_MONTHS.map((name, i) => ({ value: String(i + 1), label: name }))} />
      <SheetPicker title="سال" className="w-24" cols={3} value={String(jy)} onChange={(v) => emit(Number(v), jm, jd)}
        options={years.map((y) => ({ value: String(y), label: fa(y) }))} />
      {props.optional && <button type="button" className="min-h-11 px-2 text-sm text-muted underline" onClick={() => { setOn(false); props.onChange(''); }}>بدون تاریخ</button>}
      {holiday && <span className="flex w-full items-center gap-1 text-xs text-warn" aria-live="polite"><Icon of="warning" size="badge" />{holiday}؛ روز کاری نیست</span>}
    </div>
  );
}

DateField.isPicker = true;

export function Card(props: { children?: ReactNode; className?: string; title?: string; actions?: ReactNode }) {
  return (
    <section className={cx('pop rounded-card border border-line bg-surface p-4', props.className)}>
      {(props.title || props.actions) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {props.title && <h2 className="text-base font-bold">{props.title}</h2>}
          {props.actions}
        </div>
      )}
      {props.children}
    </section>
  );
}

export function Badge(props: { children?: ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'brand' }) {
  const t = props.tone ?? 'neutral';
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
      t === 'neutral' && 'bg-sunken text-muted', t === 'ok' && 'bg-ok-soft text-ok', t === 'warn' && 'bg-warn-soft text-warn', t === 'bad' && 'bg-bad-soft text-bad', t === 'brand' && 'bg-brand-soft text-brand')}>
      {props.children}
    </span>
  );
}

export function PageHeader(props: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-black">{props.title}</h1>
        {props.subtitle && <p className="mt-1 text-sm text-muted">{props.subtitle}</p>}
      </div>
      {props.actions && <div className="flex flex-wrap gap-2">{props.actions}</div>}
    </header>
  );
}

/** An empty list: a large muted icon, a short title, at most one short line, at most one action; no explaining the process. */
export function Empty(props: { title: string; text?: string; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="flex flex-col items-center rounded-card border border-dashed border-line bg-surface p-6 text-center">
      {props.icon && <span className="mb-2 text-muted"><Icon of={props.icon} size="empty" /></span>}
      <p className="font-medium">{props.title}</p>
      {props.text && <p className="mt-1 text-sm text-muted">{props.text}</p>}
      {props.action && <div className="mt-3">{props.action}</div>}
    </div>
  );
}

export function ErrorBox(props: { message: string; retry?: () => void }) {
  return (
    <div className="rounded-card border border-bad bg-bad-soft p-4 text-bad" role="alert">
      <p className="font-medium">{props.message}</p>
      {props.retry && <Button variant="secondary" className="mt-2" onClick={props.retry}>دوباره</Button>}
    </div>
  );
}

export function Skeleton(props: { lines?: number }) {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: props.lines ?? 3 }, (_, i) => <div key={i} className="h-11 animate-pulse rounded-ctl bg-sunken" />)}
    </div>
  );
}

export function Tabs(props: { tabs: { key: string; label: string; count?: number }[]; active: string; onChange: (k: string) => void }) {
  return (
    <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
      {props.tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={t.key === props.active} onClick={() => props.onChange(t.key)}
          className={cx('min-h-11 whitespace-nowrap border-b-2 px-3 text-sm', t.key === props.active ? 'border-brand font-semibold text-brand' : 'border-transparent text-muted hover:text-ink')}>
          {t.label}{t.count != null && t.count > 0 && <span className="ms-1 text-xs">({t.count.toLocaleString('fa-IR')})</span>}
        </button>
      ))}
    </div>
  );
}

/** A decision dialog (native <dialog>); used only when the person must decide something. */
export function Dialog(props: { open: boolean; title: string; onClose: () => void; children?: ReactNode; sheet?: boolean }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) d.showModal();
    if (!props.open && d.open) d.close();
  }, [props.open]);
  // Through a portal, and its events stop here: a dialog opened from inside another form (a new party from the
  // new-case form) must not submit or close the outer one, since React events bubble along the component tree.
  return createPortal(
    <dialog ref={ref} dir="rtl" aria-label={props.title} onClose={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) props.onClose(); }}
      onSubmit={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
      className={props.sheet
        ? 'sheet-in mx-auto mb-0 mt-auto max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-card border border-line bg-surface p-0 text-ink md:mb-auto md:rounded-card'
        : 'sheet-in m-auto w-[min(32rem,92vw)] rounded-card border border-line bg-surface p-0 text-ink'}>
      <div className="p-4">
        {props.sheet && <div aria-hidden className="mx-auto -mt-1 mb-2 h-1 w-10 rounded-full bg-line md:hidden" />}
        <div className="mb-3 flex items-start justify-between gap-2">
          <h2 className="text-lg font-semibold">{props.title}</h2>
          {props.sheet && <button type="button" aria-label="بستن" onClick={props.onClose} className="press -m-2 flex size-11 shrink-0 items-center justify-center rounded-ctl text-muted hover:text-ink"><Icon of="close" /></button>}
        </div>
        {props.children}
      </div>
    </dialog>,
    document.body,
  );
}

interface Toast { id: number; text: string; undo?: () => void; tone: 'ok' | 'bad' }
const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost(props: { children?: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((xs) => [...xs, { ...t, id }]);
    setTimeout(() => setToasts((xs) => xs.filter((x) => x.id !== id)), t.undo ? 10_000 : 4_000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {props.children}
      <div className="fixed inset-x-0 bottom-24 z-50 flex flex-col items-center gap-2 px-3 md:bottom-6" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} data-volatile className={cx('toast-in flex min-h-12 w-full max-w-md items-center justify-between gap-3 rounded-ctl px-4 py-2 shadow-lg', t.tone === 'ok' ? 'bg-ink text-bg' : 'bg-bad text-on-brand')}>
            <span>{t.text}</span>
            {t.undo && <button className="press -me-2 min-h-11 shrink-0 rounded-ctl px-2 font-semibold underline" onClick={() => { t.undo!(); setToasts((xs) => xs.filter((x) => x.id !== t.id)); }}>برگرداندن</button>}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Loads data for a page with loading, error and reload. */
export function useLoad<T>(fn: () => Promise<T>, deps: readonly unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn().then((d) => { if (alive) { setData(d); setError(null); } }).catch((e: Error) => { if (alive) setError(e.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [...deps, n]);
  return { data, error, loading, reload: () => setN((x) => x + 1) };
}

/** Form state with one idempotency key per opened form, field errors, and a busy flag. */
export function useForm<V extends Record<string, unknown>>(initial: V) {
  const [values, setValues] = useState<V>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());
  // a changed field drops its own message (it may be fixed now); the others stay until the next save
  const set = <K extends keyof V>(k: K, v: V[K]) => {
    setValues((x) => ({ ...x, [k]: v }));
    setErrors((x) => (x[k as string] ? { ...x, [k as string]: '' } : x));
  };
  const submit = (fn: (values: V, idemKey: string) => Promise<void>) => async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    const form = (e?.currentTarget ?? null) as HTMLElement | null;
    setBusy(true);
    setErrors({});
    try {
      await fn(values, key.current);
      key.current = crypto.randomUUID();
    } catch (err) {
      setErrors(formErrors(err, Object.keys(initial)));
      scrollToError(form);
    } finally {
      setBusy(false);
    }
  };
  return { values, set, setValues, errors, busy, submit, reset: () => { setValues(initial); setErrors({}); } };
}

/**
 * The messages of a failed save: each on its field, and the server's own reason on the form whenever no field of this form shows it
 * (a field the form does not have, or no field at all), so the real cause is never hidden.
 */
export function formErrors(err: unknown, fields: string[]): Record<string, string> {
  if (!(err instanceof ApiError)) return { form: (err as Error).message || 'کار انجام نشد. دوباره امتحان کنید.' };
  const shown = Object.keys(err.errors).filter((k) => k !== 'form' && fields.includes(k));
  return { ...err.errors, form: shown.length ? '' : err.message };
}

/** Brings the first error message of a form (or of the page) into view after it renders. */
export function scrollToError(root: HTMLElement | null) {
  requestAnimationFrame(() => {
    const el = (root ?? document).querySelector<HTMLElement>('[role="alert"]');
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

export function FormError(props: { message?: string }) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => { if (props.message) ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [props.message]);
  return props.message ? <p ref={ref} className="flex items-start gap-2 rounded-ctl bg-bad-soft p-3 text-sm text-bad" role="alert"><Icon of="warning" className="mt-0.5" />{props.message}</p> : null;
}

/**
 * A list that is a table on desktop and cards on a phone. A row that opens something carries a real button on its first column, so the
 * keyboard and a screen reader can open it too; `canOpen` leaves out rows that open nothing.
 */
export function DataList<T>(props: { rows: T[]; columns: { label: string; cell: (r: T) => ReactNode; primary?: boolean }[]; rowKey: (r: T) => string | number; onRow?: (r: T) => void; canOpen?: (r: T) => boolean; empty: ReactNode }) {
  if (!props.rows.length) return <>{props.empty}</>;
  const opens = (r: T) => !!props.onRow && (props.canOpen?.(r) ?? true);
  const open = (r: T) => (opens(r) ? () => props.onRow!(r) : undefined);
  // the click bubbles to the row, which opens it once
  const cell = (r: T, c: { cell: (r: T) => ReactNode; primary?: boolean }) => (c.primary && opens(r) ? <button type="button" className="min-h-6 text-start">{c.cell(r)}</button> : c.cell(r));
  return (
    <>
      <div className="hidden overflow-x-auto rounded-card border border-line bg-surface md:block">
        <table className="w-full text-sm">
          <thead className="bg-sunken text-muted"><tr>{props.columns.map((c) => <th key={c.label} className="px-3 py-2 text-start font-medium">{c.label}</th>)}</tr></thead>
          <tbody>
            {props.rows.map((r) => (
              <tr key={props.rowKey(r)} className={cx('border-t border-line', opens(r) && 'cursor-pointer hover:bg-sunken')} onClick={open(r)}>
                {props.columns.map((c) => <td key={c.label} className="px-3 py-2 align-top">{cell(r, c)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden">
        {props.rows.map((r) => (
          <li key={props.rowKey(r)} className={cx('rounded-card border border-line bg-surface p-3', opens(r) && 'cursor-pointer')} onClick={open(r)}>
            {props.columns.map((c) => (
              <div key={c.label} className={cx('flex justify-between gap-3 py-0.5 text-sm', c.primary && 'text-base font-semibold')}>
                {!c.primary && <span className="text-muted">{c.label}</span>}
                <span className={c.primary ? '' : 'text-end'}>{cell(r, c)}</span>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}

export function Money(props: { rials: number | null | undefined }) {
  return <span title={props.rials == null ? undefined : tomanWords(props.rials)}>{props.rials == null ? '—' : formatToman(props.rials)}</span>;
}

export { cx };

const STATUS_TONE: Record<keyof typeof STATUS_LABEL, 'neutral' | 'ok' | 'warn' | 'bad' | 'brand'> = {
  done: 'ok', onTrack: 'ok', nearDue: 'warn', late: 'bad', waiting: 'brand', rejected: 'bad', open: 'neutral', disputes: 'bad', queued: 'warn', onHold: 'warn', blocked: 'warn',
};
export type StatusKey = keyof typeof STATUS_LABEL;

/** One status: icon + word in its tone. A row shows one primary status, never two that say the same. */
export function StatusPill(props: { status: StatusKey; label?: string }) {
  const t = STATUS_TONE[props.status];
  const cls = { neutral: 'bg-sunken text-ink', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad', brand: 'bg-brand-soft text-brand' }[t];
  return (
    <span className={cx('inline-flex min-h-6 items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium', cls)}>
      <Icon of={props.status} size="badge" />{props.label ?? STATUS_LABEL[props.status]}
    </span>
  );
}

/** Facts as icon + value pairs on one wrapping line, instead of a sentence. */
export function MetaRow(props: { items: ({ icon: IconName; text: ReactNode; label?: string } | false | null | undefined)[]; className?: string }) {
  const items = props.items.filter(Boolean) as { icon: IconName; text: ReactNode; label?: string }[];
  return (
    <p className={cx('relative flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted', props.className)}>
      {items.map((x, i) => (
        <span key={i} className="inline-flex min-w-0 max-w-full items-center gap-1" title={x.label}>
          <Icon of={x.icon} size="badge" />{x.label && <span className="sr-only">{x.label}: </span>}<span className="min-w-0 break-words">{x.text}</span>
        </span>
      ))}
    </p>
  );
}

/** A dashboard number, bento style: an icon tile, the label, and the number large at the end; the whole card opens the list behind it. */
export function StatCard(props: { icon: IconName; label: string; value: ReactNode; sub?: ReactNode; to?: string; tone?: 'brand' | 'ok' | 'warn' | 'bad'; small?: boolean }) {
  const tile = { brand: 'bg-brand-soft text-brand', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', bad: 'bg-bad-soft text-bad' }[props.tone ?? 'brand'];
  const body = (
    <div className="flex h-full min-h-32 flex-col justify-between gap-3 rounded-card border border-line bg-surface p-4">
      <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-ctl', tile)}><Icon of={props.icon} /></span>
      <div className="min-w-0">
        <div className="flex items-end justify-between gap-2">
          <p className="text-sm text-muted">{props.label}</p>
          <p className={cx('num-tab font-black leading-none', props.small ? 'text-lg' : 'text-3xl')}>{props.value}</p>
        </div>
        {props.sub && <p className="mt-1 text-xs text-muted">{props.sub}</p>}
      </div>
    </div>
  );
  return props.to ? <Link to={props.to} className="pop press block h-full rounded-card">{body}</Link> : <div className="pop h-full">{body}</div>;
}

/** A two-or-three-way switch with a sliding pill; each option is a button, or a link when it has `to`. */
export function Segmented(props: { options: { key: string; label: string; to?: string }[]; active: string; onChange?: (k: string) => void; label: string }) {
  const i = Math.max(0, props.options.findIndex((o) => o.key === props.active));
  const w = 100 / props.options.length;
  return (
    <div className="pop relative grid rounded-full bg-sunken p-1 md:max-w-sm" style={{ gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))` }} role={props.options.some((o) => o.to) ? 'group' : 'tablist'} aria-label={props.label}>
      <span aria-hidden="true" className="slide absolute inset-y-1 start-1 rounded-full bg-brand" style={{ width: `calc(${w}% - 0.5rem / ${props.options.length})`, transform: `translateX(${-i * 100}%)` }} />
      {props.options.map((o) => {
        const on = o.key === props.active;
        const cls = cx('relative z-10 flex min-h-10 items-center justify-center rounded-full text-sm font-bold transition-colors', on ? 'text-on-brand' : 'text-muted');
        return o.to
          ? <Link key={o.key} to={o.to} className={cls} aria-current={on ? 'page' : undefined}>{o.label}</Link>
          : <button key={o.key} role="tab" aria-selected={on} className={cls} onClick={() => props.onChange?.(o.key)}>{o.label}</button>;
      })}
    </div>
  );
}

/** Several of a few choices («نقدی» and «تهاتری»): each card toggles with a check; `min` keeps that many picked. */
export function Chips(props: { options: Opt[]; value: string[]; onChange: (v: string[]) => void; label?: string; id?: string; min?: number }) {
  const label = useContext(FieldLabelCtx) || props.label || '';
  return (
    <div id={props.id} role="group" aria-label={label} data-picker="chips" className="flex flex-wrap gap-2">
      {props.options.map((o) => {
        const on = props.value.includes(o.value);
        const next = on ? props.value.filter((x) => x !== o.value) : [...props.value, o.value];
        return (
          <button key={o.value} type="button" role="checkbox" aria-checked={on} data-value={o.value}
            onClick={() => { if (on && next.length < (props.min ?? 0)) return; props.onChange(next); }}
            className={cx('press flex min-h-11 items-center gap-1.5 rounded-ctl border px-3 text-[15px] font-medium', on ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-ink')}>
            <Icon of={on ? 'selected' : o.icon ?? 'add'} />{o.label}
          </button>
        );
      })}
    </div>
  );
}
Chips.isPicker = true;

/**
 * The steps of a path as numbered circles on one line, each with its word under it: done steps carry a tick, the current one is filled.
 * A step that is already done (or any step, with free) can be tapped to go back to it when onStep is given.
 */
export function Stepper(props: { steps: string[]; current: number; label: string; onStep?: (i: number) => void; free?: boolean; doneAll?: boolean }) {
  const fa = (n: number) => n.toLocaleString('fa-IR');
  return (
    <ol className="flex items-start" aria-label={props.label}>
      {props.steps.map((w, i) => {
        const state = props.doneAll || i < props.current ? 'done' : i === props.current ? 'current' : 'todo';
        const tap = props.onStep && (props.free || state === 'done') && i !== props.current;
        const dot = (
          <>
            <span className={cx('relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold',
              state === 'done' ? 'border-brand bg-brand text-on-brand' : state === 'current' ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-muted')}>
              {state === 'done' ? <Icon of="done" size="badge" /> : fa(i + 1)}
            </span>
            <span className={cx('mt-1 block text-center text-[11px] leading-tight', state === 'current' ? 'font-bold text-ink' : 'text-muted')}>{w}</span>
            {state === 'done' && <span className="sr-only">، انجام شد</span>}
          </>
        );
        return (
          <li key={w} aria-current={state === 'current' ? 'step' : undefined} className="relative flex min-w-0 flex-1 flex-col items-center">
            {i > 0 && <span aria-hidden className={cx('absolute top-4 h-0.5 w-full -translate-y-1/2 end-1/2', state === 'todo' ? 'bg-line' : 'bg-brand')} />}
            {tap ? <button type="button" onClick={() => props.onStep!(i)} className="press flex min-h-11 w-full flex-col items-center">{dot}</button> : <div className="flex w-full flex-col items-center">{dot}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The «قبلی / بعدی» bar of every wizard (owner, 2026-12-15): on a phone a bar that sticks above the bottom menu with a wide main button;
 * on a desktop a plain row under the form with «گام ۲ از ۴», normal-size buttons and no shadow. `inline` keeps it in the flow (inside a dialog).
 */
export function WizardFooter(props: { step: number; total: number; back?: { label: string; onClick: () => void }; children: ReactNode; inline?: boolean }) {
  const fa = (n: number) => n.toLocaleString('fa-IR');
  return (
    <div className={cx('wizard-foot flex items-center gap-2',
      props.inline ? 'pt-1' : 'sticky bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-30 rounded-card border border-line bg-surface p-2 shadow-xl md:static md:rounded-none md:border-0 md:border-t md:bg-transparent md:px-0 md:pb-0 md:pt-3 md:shadow-none')}>
      <span className="hidden flex-1 text-sm text-muted md:block">گام {fa(props.step + 1)} از {fa(props.total)}</span>
      {props.back && <Button variant="secondary" onClick={props.back.onClick}>{props.back.label}</Button>}
      <div className={cx('flex min-w-0 gap-2 md:flex-none [&>button]:flex-1 md:[&>button]:min-w-32', props.inline ? '' : 'flex-1')}>{props.children}</div>
    </div>
  );
}

/** A progress ring that draws itself once: done out of total, with the count in the middle. */
export function Ring(props: { done: number; total: number; label: string; size?: number }) {
  const size = props.size ?? 112;
  const r = size / 2 - 8;
  const len = 2 * Math.PI * r;
  const k = props.total ? props.done / props.total : 0;
  const n = (x: number) => x.toLocaleString('fa-IR');
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${props.label}: ${n(props.done)} از ${n(props.total)}`} className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-sunken)" strokeWidth="11" />
      <circle className="ring-draw" cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-brand)" strokeWidth="11" strokeLinecap="round"
        strokeDasharray={len} strokeDashoffset={len * (1 - k)} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ ['--ring-len' as string]: `${len}` }} />
      <text x="50%" y="48%" textAnchor="middle" fill="var(--color-ink)" fontSize="22" fontWeight="800">{n(props.done)}/{n(props.total)}</text>
      <text x="50%" y="66%" textAnchor="middle" fill="var(--color-muted)" fontSize="11">{props.label}</text>
    </svg>
  );
}
