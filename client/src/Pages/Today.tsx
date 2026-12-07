/**
 * «امروز»: everything waiting for this person, most urgent first, each with the reason it is here.
 *
 * Rules: every item says why it is on the list and links to the place to act.
 * Never: shows an item without a reason.
 */
import { get } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Badge, Empty, ErrorBox, PageHeader, Skeleton, useLoad } from '../Components/ui.tsx';
import { showDay } from '../../../shared/time.ts';
import { useMe } from '../main.tsx';

interface Item { kind: string; title: string; because: string; link: string; dueDay: string | null; urgency: number }

export function Today() {
  const me = useMe();
  const q = useLoad(() => get<Item[]>('inbox.today'));
  return (
    <div>
      <PageHeader title={`سلام ${me.name}`} subtitle="کارهایی که امروز منتظر شماست، فوری‌ترها بالا." />
      {q.loading && !q.data && <Skeleton lines={4} />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.length === 0
        ? <Empty title="کاری منتظر شما نیست" text="وقتی پرونده‌ای به نقش شما برسد، اینجا با دلیلش می‌آید." />
        : (
          <ul className="space-y-2">
            {q.data.map((i, n) => (
              <li key={n}>
                <Link to={i.link} className="block rounded-card border border-line bg-surface p-3 hover:bg-sunken">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{i.title}</span>
                    {i.urgency === 0 ? <Badge tone="bad">دیرکرد</Badge> : i.urgency === 1 ? <Badge tone="warn">نزدیک مهلت</Badge> : null}
                  </div>
                  <p className="mt-1 text-sm text-muted">{i.because}</p>
                  {i.dueDay && <p className="mt-1 text-xs text-muted">مهلت: {showDay(i.dueDay)}</p>}
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
