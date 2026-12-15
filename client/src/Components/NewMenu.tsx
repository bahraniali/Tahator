/**
 * «+ جدید»: one button on every page (a round button above the bottom bar on a phone, at the top of the side menu on desktop)
 * that opens a sheet of cards for everything the person may start: a case, a purchase, a request, a party, a project, an offering, a dispute.
 *
 * Rules: with a single card the button opens it directly, so «+ جدید» never repeats «+ درخواست تازه» (owner, 2026-12-15);
 *        a card shows only when the person has the permission the server checks for that action; a card opens the page that owns
 *        the form with ?new=1, and that page opens its form (one form per thing, never a copy here).
 * Never: decides a permission here beyond hiding a card; the server still refuses.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../lib/icons.tsx';
import { navigate } from '../lib/router.tsx';
import { cx } from './ui.tsx';
import type { Me } from '../main.tsx';

interface NewItem { key: string; label: string; text: string; icon: IconName; to: string; perm?: string; party?: boolean; roles?: string[] }

const ITEMS: NewItem[] = [
  { key: 'request', label: 'درخواست', text: 'نیاز سازنده، عرضهٔ کالا یا دارایی؛ با چند قلم', icon: 'needs', to: '/requests/new', perm: 'requests.write' },
  { key: 'party', label: 'طرف', text: 'سازنده، تأمین‌کننده، مالک زمین…', icon: 'parties', to: '/parties?new=1', perm: 'parties.write' },
  { key: 'project', label: 'پروژه', text: 'پروژه با واحدها و دارایی‌ها', icon: 'projects', to: '/project-wizard', perm: 'projects.write' },
  { key: 'offering', label: 'کالا یا خدمت', text: 'به فهرست تأمین‌کننده', icon: 'catalog', to: '/catalog?new=1', perm: 'catalog.write' },
  { key: 'dispute', label: 'اختلاف', text: 'ثبت دستی از تماس، بازدید یا نامه', icon: 'disputes', to: '/disputes?new=1', perm: 'disputes.write' },
  { key: 'myRequest', label: 'درخواست تازه', text: 'آنچه لازم دارید یا عرضه می‌کنید', icon: 'needs', to: '/requests/new', party: true },
  { key: 'myProject', label: 'پروژه', text: 'ساختمانی که می‌سازید، با واحدها', icon: 'projects', to: '/project-wizard', party: true, roles: ['builder'] },
  { key: 'myAsset', label: 'دارایی', text: 'ملک، خودرو، سکه یا هر دارایی دیگر', icon: 'assetOffer', to: '/portal/own?new=asset', party: true, roles: ['builder', 'landowner', 'investor', 'buyer'] },
  { key: 'myOffering', label: 'کالا یا خدمت', text: 'به فهرست کالاها و خدمات شما', icon: 'catalog', to: '/portal/own?new=offering', party: true, roles: ['supplier', 'service_provider'] },
];

/** The cards this person may start. */
export function newItemsFor(me: Me): NewItem[] {
  return ITEMS.filter((i) => (me.kind === 'party' ? i.party && (!i.roles || i.roles.some((r) => (me.partyRoles ?? []).includes(r))) : !i.party && (!i.perm || me.permissions.includes(i.perm))));
}

export function NewMenu(props: { me: Me; variant: 'fab' | 'side' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement | null>(null);
  const items = newItemsFor(props.me);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  if (!items.length) return null;
  const go = (to: string) => { setOpen(false); navigate(to); };
  // one choice needs no sheet: «+ جدید» opens it straight away (a party with only «درخواست تازه»)
  const tap = () => (items.length === 1 ? navigate(items[0]!.to) : setOpen(true));
  return (
    <>
      {props.variant === 'fab'
        ? <button type="button" aria-label="جدید" aria-haspopup="dialog" onClick={tap}
            className="press fixed bottom-[calc(6.25rem+env(safe-area-inset-bottom))] end-4 z-40 grid size-14 place-items-center rounded-full bg-brand text-3xl font-black leading-none text-on-brand shadow-xl md:hidden [html[data-cartbar]_&]:hidden">+</button>
        : <button type="button" aria-haspopup="dialog" onClick={tap}
            className="press mb-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-ctl bg-brand px-3 text-[15px] font-bold text-on-brand">+ جدید</button>}
      {createPortal(
        <dialog ref={ref} dir="rtl" aria-label="جدید" onClose={(e) => { e.stopPropagation(); setOpen(false); }}
          onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) setOpen(false); }}
          className="sheet-in mx-auto mb-0 mt-auto max-h-[85vh] w-full max-w-lg rounded-t-card border border-line bg-surface p-0 text-ink backdrop:bg-black/40 md:mb-auto md:rounded-card">
          <div className="flex items-center justify-between gap-2 border-b border-line p-3">
            <h2 className="text-base font-bold">چه چیزی شروع کنیم؟</h2>
            <button type="button" className="press grid size-11 place-items-center rounded-ctl text-muted" aria-label="بستن" onClick={() => setOpen(false)}><Icon of="close" /></button>
          </div>
          <div className="grid max-h-[70vh] grid-cols-2 gap-2 overflow-y-auto p-3">
            {items.map((i) => (
              <button key={i.key} type="button" onClick={() => go(i.to)}
                className={cx('press flex min-h-24 flex-col items-start justify-between gap-2 rounded-card border border-line bg-surface p-3 text-start hover:bg-sunken', items.length % 2 === 1 && i === items[items.length - 1] && 'col-span-2')}>
                <span className="grid size-10 place-items-center rounded-ctl bg-brand-soft text-brand"><Icon of={i.icon} /></span>
                <span><span className="block font-bold">{i.label}</span><span className="block text-xs text-muted">{i.text}</span></span>
              </button>
            ))}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
