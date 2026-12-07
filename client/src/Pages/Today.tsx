/**
 * «امروز»: everything waiting for this person, most urgent first, each with the reason it is here.
 *
 * Rules: every item says why it is on the list and links to the place to act.
 * Never: shows an item without a reason.
 */
import { Link } from '../lib/router.tsx';
import { Empty, ErrorBox, MetaRow, PageHeader, Skeleton, StatusPill } from '../Components/ui.tsx';
import { showDay } from '../../../shared/time.ts';
import { useMe } from '../main.tsx';
import { usePageData } from '../lib/page.ts';

interface Item { kind: string; title: string; because: string; link: string; dueDay: string | null; urgency: number }

export function Today() {
  const me = useMe();
  const q = usePageData<Item[]>();
  return (
    <div>
      <PageHeader title={`سلام ${me.name}`} />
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
    </div>
  );
}
