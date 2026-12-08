/**
 * «اعلان‌ها»: every in-app notice for this person, newest first, unread marked; tapping one opens its page and marks it read;
 * «همه را خواندم» clears the badge.
 *
 * Rules: the server filters to the signed-in person (and a party user's party); the badge in the menu is the unread count.
 * Never: shows another person's notices.
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Button, Empty, ErrorBox, MetaRow, PageHeader, Skeleton, cx, useToast } from '../Components/ui.tsx';
import { usePageData } from '../lib/page.ts';
import { NAV_LABEL } from '../../../shared/glossary.ts';
import { showInstant } from '../../../shared/time.ts';

interface Notice { id: number; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

export function Notifications() {
  const q = usePageData<Notice[]>();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={5} />;
  const unread = q.data.filter((n) => !n.readAt).length;
  const readAll = async () => {
    setBusy(true);
    try { await post('notifications.read', {}, {}); q.reload(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const open = (n: Notice) => { if (!n.readAt) void post('notifications.read', {}, { id: n.id }).catch(() => undefined); };
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.notifications} subtitle={unread ? `${unread.toLocaleString('fa-IR')} خوانده‌نشده` : undefined}
        actions={unread ? <Button variant="secondary" busy={busy} onClick={() => void readAll()}>همه را خواندم</Button> : undefined} />
      {q.data.length === 0 ? <Empty icon="notifications" title="اعلانی نیست" text="هشدار مهلت‌ها، کارهای سپرده‌شده و پیام‌های پرونده اینجا می‌آید." /> : (
        <ul className="space-y-2">
          {q.data.map((n) => {
            const inner = (
              <>
                <div className="flex items-start justify-between gap-2"><span className={cx(!n.readAt && 'font-bold')}>{n.title}</span>{!n.readAt && <span className="mt-2 size-2 shrink-0 rounded-full bg-brand" aria-label="خوانده‌نشده" />}</div>
                <p className="text-sm text-muted">{n.body}</p>
                <MetaRow className="mt-1" items={[{ icon: 'when', text: showInstant(n.createdAt) }]} />
              </>
            );
            const cls = cx('block rounded-card border bg-surface p-3', n.readAt ? 'border-line' : 'border-brand');
            return <li key={n.id} onClickCapture={() => open(n)}>{n.link ? <Link to={n.link} className={cls}>{inner}</Link> : <div className={cls}>{inner}</div>}</li>;
          })}
        </ul>
      )}
    </div>
  );
}
