/**
 * «امروز»: everything waiting for this person, most urgent first, each with the reason it is here;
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

interface Item { kind: string; title: string; because: string; link: string; dueDay: string | null; urgency: number }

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
        : (
          <ul className="space-y-2">
            {q.data.map((i, n) => (
              <li key={n}>
                <Link to={i.link} className="block rounded-card border border-line bg-surface p-3 shadow-sm hover:bg-sunken">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{i.title}</span>
                    {i.urgency === 0 ? <StatusPill status="late" /> : i.urgency === 1 ? <StatusPill status="nearDue" /> : null}
                  </div>
                  <MetaRow className="mt-1" items={[{ icon: 'cases', text: i.because }, !!i.dueDay && { icon: 'due', label: 'مهلت', text: showDay(i.dueDay) }]} />
                </Link>
              </li>
            ))}
          </ul>
        ))}
      </>}
    </div>
  );
}
