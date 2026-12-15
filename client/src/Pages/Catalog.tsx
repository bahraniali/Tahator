/**
 * «کاتالوگ تأمین‌کنندگان»: what suppliers can give, with cash and barter prices side by side, grouped by the top category of the
 * category table (decision 0046). Not a shop and not stock: it feeds «whom to ask for a price», the price list and deal legs.
 *
 * Rules: grouped in the order of the category table; an item's name comes from the table; a package lists goods and services apart.
 * Never: free-text item names; hides that a package contains services.
 */
import { useState } from 'react';
import { Button, Empty, ErrorBox, PageHeader, Skeleton } from '../Components/ui.tsx';
import { useQuery } from '../lib/router.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL } from '../../../shared/glossary.ts';
import { usePageData } from '../lib/page.ts';
import { ReviewQueue } from '../Components/ReviewQueue.tsx';
import { groupOfferings, NewOffering, OfferingCard, type Offering } from '../Components/Offerings.tsx';

export function Catalog() {
  const me = useMe();
  const q = usePageData<Offering[]>();
  const [open, setOpen] = useState(useQuery('new') === '1');
  return (
    <div>
      <PageHeader title={NAV_LABEL.catalog} subtitle="آنچه هر تأمین‌کننده می‌تواند بدهد، با قیمت نقدی و تهاتری؛ برای پیدا کردن تأمین‌کننده، فهرست قیمت و ساختن معامله."
        actions={can(me, 'catalog.write') ? <Button onClick={() => setOpen(true)}>قلم تازه</Button> : undefined} />
      {can(me, 'catalog.write') && <ReviewQueue kinds={['offering']} onChange={q.reload} />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {!q.data && !q.error && <Skeleton />}
      {q.data && (q.data.length === 0 ? <Empty icon="catalog" title="هنوز کالا یا خدمتی ثبت نشده" action={can(me, 'catalog.write') ? <Button icon="add" onClick={() => setOpen(true)}>افزودن کالا یا خدمت</Button> : undefined} /> : (
        <div className="space-y-4">
          {groupOfferings(q.data).map((g) => (
            <section key={g.name} aria-label={g.name}>
              <h2 className="mb-2 flex items-center gap-2 font-bold">{g.name}<span className="text-sm font-normal text-muted">{g.items.length.toLocaleString('fa-IR')}</span></h2>
              <ul className="grid gap-2 md:grid-cols-2">{g.items.map((o) => <OfferingCard key={o.id} o={o} canEdit={can(me, 'catalog.write')} />)}</ul>
            </section>
          ))}
        </div>
      ))}
      <NewOffering open={open} onClose={() => setOpen(false)} onDone={() => { setOpen(false); q.reload(); }} />
    </div>
  );
}
