/**
 * «کارهای من»: everything waiting for this person, most urgent first, each with the reason it is here; below it what waits on others;
 * beside it the free tasks: mine, the ones I gave to others, and the team's (managers).
 *
 * Rules: every item says why it is on the list and links to the place to act; the view sits in the address (?view=) so a reminder opens it.
 * Never: shows an item without a reason.
 */
import { useState } from 'react';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { Button, Empty, ErrorBox, MetaRow, PageHeader, Segmented, Skeleton, StatusPill } from '../Components/ui.tsx';
import { showDay } from '../../../shared/time.ts';
import { can, useMe } from '../main.tsx';
import { usePageData } from '../lib/page.ts';
import { TodoForm, TodoList } from '../Components/Todos.tsx';
import { TODO_VIEW_LABEL } from '../../../shared/glossary.ts';

interface Item { kind: string; title: string; because: string; link: string; dueDay: string | null; urgency: number; waiting?: boolean }

export function Today() {
  const me = useMe();
  const q = usePageData<Item[]>();
  const view = (useQuery('view') ?? 'today') as keyof typeof TODO_VIEW_LABEL;
  const [adding, setAdding] = useState(false);
  const [n, setN] = useState(0);
  const views = (['today', 'mine', 'created', ...(can(me, 'reports.read') ? ['team'] : [])] as (keyof typeof TODO_VIEW_LABEL)[]).map((k) => ({ key: k, label: TODO_VIEW_LABEL[k], to: k === 'today' ? '/today' : `/today?view=${k}` }));
  return (
    <div className="space-y-3">
      <PageHeader title={`سلام ${me.name}`} actions={can(me, 'tasks.write') ? <Button variant="secondary" onClick={() => setAdding(true)}>کار تازه</Button> : undefined} />
      <Segmented label="نما" active={view} onChange={(k) => navigate(k === 'today' ? '/today' : `/today?view=${k}`)} options={views} />
      {adding && <TodoForm open onClose={() => setAdding(false)} onDone={() => { setAdding(false); setN((x) => x + 1); if (view === 'today') navigate('/today?view=mine'); }} />}
      {view !== 'today' ? <TodoList view={view} reloadKey={n} empty={view === 'mine' ? 'کاری به شما سپرده نشده' : view === 'created' ? 'کاری به کسی نسپرده‌اید' : 'کار بازی در تیم نیست'} /> : <>
      {q.loading && !q.data && <Skeleton lines={4} />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.length === 0
        ? <Empty icon="done" title="کاری نمانده" />
        : <>
          <ItemList items={q.data.filter((i) => !i.waiting)} />
          {q.data.every((i) => i.waiting) && <Empty icon="done" title="کاری با شما نمانده" />}
          {q.data.some((i) => i.waiting) && <>
            <h2 className="pt-2 text-sm font-semibold text-muted">منتظر دیگران</h2>
            <ItemList items={q.data.filter((i) => i.waiting)} />
          </>}
        </>)}
      </>}
    </div>
  );
}

function ItemList(props: { items: Item[] }) {
  return (
    <ul className="space-y-2">
      {props.items.map((i, n) => (
        <li key={n}>
          <Link to={i.link} className={`block rounded-card border border-line p-3 shadow-sm hover:bg-sunken ${i.waiting ? 'bg-sunken' : 'bg-surface'}`}>
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium">{i.title}</span>
              {i.urgency === 0 ? <StatusPill status="late" /> : i.urgency === 1 ? <StatusPill status="nearDue" /> : null}
            </div>
            <MetaRow className="mt-1" items={[{ icon: 'cases', text: i.because }, !!i.dueDay && { icon: 'due', label: 'مهلت', text: showDay(i.dueDay) }]} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
