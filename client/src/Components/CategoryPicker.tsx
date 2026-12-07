/**
 * Picks a category from the fixed tree in two taps: a top category card, then a subcategory card; search finds any subcategory.
 *
 * Rules: always a subcategory; kind (goods or service) narrows the tree when the form knows it; the chosen node's units come back
 * so the form can suggest a unit; RTL sheet like every picker (decision 0020).
 * Never: free text; a switched-off category.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { get } from '../lib/api.ts';
import { Icon } from '../lib/icons.tsx';
import { FieldLabelCtx, Segmented, triggerCls } from './ui.tsx';

export interface CategoryNode { id: number; parentId: number | null; kind: 'goods' | 'service'; name: string; units: string[]; active: boolean; children: CategoryNode[] }

let cache: Promise<CategoryNode[]> | null = null;
/** The tree, loaded once per page load (it changes rarely; the admin page reloads it). */
export function loadCategories(fresh = false): Promise<CategoryNode[]> {
  if (fresh || !cache) cache = get<CategoryNode[]>('categories.list').catch((e) => { cache = null; throw e; });
  return cache;
}

const norm = (t: string) => t.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, ' ').toLowerCase();

export function CategoryPicker(props: { value: string; onChange: (id: string, node: CategoryNode | null) => void; kind?: 'goods' | 'service'; id?: string }) {
  const title = useContext(FieldLabelCtx) || 'دسته';
  const [tree, setTree] = useState<CategoryNode[] | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'goods' | 'service'>(props.kind ?? 'goods');
  const [top, setTop] = useState<CategoryNode | null>(null);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => { loadCategories().then(setTree, () => setErr(true)); }, []);
  useEffect(() => { if (props.kind) setKind(props.kind); }, [props.kind]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const all = tree ?? [];
  let chosen: { top: CategoryNode; sub: CategoryNode } | null = null;
  for (const t of all) for (const c of t.children) if (String(c.id) === props.value) chosen = { top: t, sub: c };
  const tops = all.filter((t) => t.kind === kind);
  const hits = q ? all.filter((t) => !props.kind || t.kind === props.kind).flatMap((t) => t.children.filter((c) => norm(`${t.name} ${c.name}`).includes(norm(q))).map((c) => ({ t, c }))) : [];
  const close = () => { setOpen(false); setTop(null); setQ(''); };
  const pick = (c: CategoryNode) => { props.onChange(String(c.id), c); close(); };
  const card = 'press flex min-h-12 items-center rounded-ctl border px-3 text-start text-[15px]';
  return (
    <>
      <button type="button" id={props.id} data-picker="category" aria-haspopup="dialog" aria-expanded={open} disabled={!tree && !err}
        onClick={() => { if (err) { setErr(false); loadCategories(true).then(setTree, () => setErr(true)); return; } setTop(chosen?.top ?? null); setOpen(true); }}
        className={`${triggerCls} w-full ${chosen ? '' : 'text-muted'}`}>
        <span className="truncate">{err ? 'فهرست دسته‌ها نیامد؛ دوباره بزنید' : !tree ? 'در حال آمدن فهرست…' : chosen ? `${chosen.top.name} › ${chosen.sub.name}` : 'انتخاب دسته'}</span>
        <span aria-hidden="true" className="shrink-0 text-muted">▾</span>
      </button>
      {createPortal(
        <dialog ref={ref} dir="rtl" aria-label={title} onClose={(e) => { e.stopPropagation(); close(); }}
          onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) close(); }}
          className="sheet-in mx-auto mb-0 mt-auto max-h-[85vh] w-full max-w-lg rounded-t-card border border-line bg-surface p-0 text-ink backdrop:bg-black/40 md:mb-auto md:rounded-card">
          <div className="flex max-h-[85vh] flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-line p-3">
              {top && !q
                ? <button type="button" className="press flex min-h-11 items-center gap-1 rounded-ctl px-2 font-bold" onClick={() => setTop(null)}><span aria-hidden="true">→</span>{top.name}</button>
                : <h2 className="text-base font-bold">{title}</h2>}
              <button type="button" className="press grid size-11 place-items-center rounded-ctl text-muted" aria-label="بستن" onClick={close}><Icon of="close" /></button>
            </div>
            <div className="space-y-3 p-3 pb-0">
              <input className="block min-h-11 w-full rounded-ctl border border-line bg-surface px-3 text-base text-ink placeholder:text-muted" type="search" value={q} placeholder="جستجو: میلگرد، کاشی، نظارت…" aria-label="جستجوی دسته" onChange={(e: { target: HTMLInputElement }) => setQ(e.target.value)} />
              {!props.kind && !top && !q && <Segmented label="کالا یا خدمت" active={kind} onChange={(k) => setKind(k as 'goods')} options={[{ key: 'goods', label: 'کالا' }, { key: 'service', label: 'خدمات' }]} />}
            </div>
            <div className="overflow-y-auto p-3">
              {q ? (
                <div role="listbox" aria-label={title} className="flex flex-col gap-1">
                  {hits.length === 0 && <p className="p-3 text-center text-sm text-muted">چیزی پیدا نشد</p>}
                  {hits.map(({ t, c }) => (
                    <button key={c.id} type="button" role="option" aria-selected={String(c.id) === props.value} onClick={() => pick(c)} className={`${card} justify-between border-transparent hover:bg-sunken`}>
                      <span>{c.name}</span><span className="text-sm text-muted">{t.name}</span>
                    </button>
                  ))}
                </div>
              ) : top ? (
                <div role="listbox" aria-label={top.name} className="grid grid-cols-2 gap-2">
                  {top.children.map((c) => {
                    const on = String(c.id) === props.value;
                    return <button key={c.id} type="button" role="option" aria-selected={on} onClick={() => pick(c)} className={`${card} ${on ? 'border-brand bg-brand-soft font-bold text-brand' : 'border-line bg-surface'}`}>{c.name}</button>;
                  })}
                </div>
              ) : (
                <div role="listbox" aria-label="دسته‌ها" className="grid grid-cols-2 gap-2">
                  {tops.map((t) => {
                    const on = chosen?.top.id === t.id;
                    return (
                      <button key={t.id} type="button" role="option" aria-selected={on} onClick={() => setTop(t)} className={`${card} flex-col !items-start justify-center gap-0.5 py-2 ${on ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface'}`}>
                        <span className="font-bold">{t.name}</span><span className="text-xs text-muted">{t.children.length.toLocaleString('fa-IR')} زیردسته</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
CategoryPicker.isPicker = true;
