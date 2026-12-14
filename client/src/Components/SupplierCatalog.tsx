/**
 * A supplier's catalog on its own page (decision 0046): its items grouped by category, «قلم تازه» for this supplier, taking an item
 * off (undo in the toast) and the items taken off, each with «برگرداندن».
 *
 * Rules: the list comes with the page (offerings, taken-off ones included); every change goes through the server and reloads it.
 * Never: deletes an item (old deals and prices point at it); decides a permission (the server checks catalog.write).
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { usePageData } from '../lib/page.ts';
import { can, useMe } from '../main.tsx';
import { Button, Card, ErrorBox, Skeleton, useToast } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { groupOfferings, NewOffering, OfferingCard, type Offering } from './Offerings.tsx';

export function SupplierCatalog(props: { partyId: number }) {
  const me = useMe();
  const q = usePageData<Offering[] | null>('offerings');
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const edit = can(me, 'catalog.write');
  const setActive = async (o: Offering, active: boolean) => {
    await post('offerings.active', { id: o.id }, { active });
    toast(active ? { tone: 'ok', text: `«${o.title}» به کاتالوگ برگشت.` }
      : { tone: 'ok', text: `«${o.title}» از کاتالوگ برداشته شد.`, undo: () => void post('offerings.active', { id: o.id }, { active: true }).then(q.reload) });
    q.reload();
  };
  const live = (q.data ?? []).filter((o) => o.active);
  const off = (q.data ?? []).filter((o) => !o.active);
  return (
    <Card title="کاتالوگ" actions={edit ? <Button variant="secondary" icon="add" onClick={() => setAdding(true)}>قلم تازه</Button> : undefined}>
      {q.error ? <ErrorBox message={q.error} retry={q.reload} /> : !q.data ? <Skeleton lines={3} /> : (
        <div className="space-y-3">
          {live.length === 0 && <p className="text-sm text-muted">هنوز قلمی در کاتالوگ این تأمین‌کننده نیست. با «قلم تازه» از دسته‌بندی‌ها انتخاب کنید.</p>}
          {groupOfferings(live).map((g) => (
            <section key={g.name} aria-label={g.name}>
              <h3 className="mb-1 text-sm font-semibold text-muted">{g.name}</h3>
              <ul className="grid gap-2 md:grid-cols-2">
                {g.items.map((o) => <OfferingCard key={o.id} o={o} canEdit={edit} showSupplier={false}
                  action={edit ? <button type="button" className="press mt-1 flex min-h-11 items-center gap-1 text-sm text-bad" onClick={() => void setActive(o, false)}><Icon of="remove" size="badge" />برداشتن از کاتالوگ</button> : undefined} />)}
              </ul>
            </section>
          ))}
          {off.length > 0 && (
            <details className="rounded-card border border-dashed border-line p-2">
              <summary className="min-h-11 cursor-pointer py-2 text-sm text-muted">برداشته‌شده‌ها ({off.length.toLocaleString('fa-IR')})</summary>
              <ul className="divide-y divide-line text-sm">
                {off.map((o) => (
                  <li key={o.id} className="flex min-h-11 items-center justify-between gap-2">
                    <span className="text-muted line-through">{o.title}</span>
                    {edit && <button type="button" className="press flex min-h-11 items-center gap-1 px-2 text-brand" onClick={() => void setActive(o, true)}><Icon of="undo" size="badge" />برگرداندن</button>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      <NewOffering open={adding} supplierPartyId={props.partyId} onClose={() => setAdding(false)} onDone={() => { setAdding(false); q.reload(); }} />
    </Card>
  );
}
