/**
 * Settings → «اتصال بله»: link this account to Bale so alerts also arrive there — tap «گرفتن کد», send the eight digits to the company's bot,
 * and the page shows «وصل است». One tap unlinks.
 *
 * Rules: the code is shown only here, once, for 15 minutes; the page checks again every few seconds while a code waits;
 *        if the server cannot read the bot (no token), it says so instead of offering a code that cannot work.
 * Never: shows or stores the chat id; asks for a Bale password or anything else from Bale.
 */
import { useEffect, useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Badge, Button, Card, ErrorBox, PageHeader, Skeleton, useToast } from '../Components/ui.tsx';
import { usePageData } from '../lib/page.ts';
import { NAV_LABEL } from '../../../shared/glossary.ts';
import { Icon } from '../lib/icons.tsx';

interface Status { linked: boolean; waiting: boolean; expiresAt: string | null; bot: string | null; canPoll: boolean }

export function Bale() {
  const q = usePageData<Status>();
  const toast = useToast();
  const [s, setS] = useState<Status | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const st = s ?? q.data;
  useEffect(() => {
    if (!code || st?.linked) return;
    const t = setInterval(() => { get<Status>('bale.status').then((x) => { setS(x); if (x.linked) { setCode(null); toast({ tone: 'ok', text: 'بله وصل شد.' }); } }).catch(() => undefined); }, 4000);
    return () => clearInterval(t);
  }, [code, st?.linked]);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!st) return <Skeleton lines={3} />;
  const start = async () => {
    setBusy(true);
    try { const r = await post<{ code: string }>('bale.start', {}, {}); setCode(r.code); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const unlink = async () => {
    setBusy(true);
    try { await post('bale.unlink', {}, {}); setS({ ...st, linked: false }); toast({ tone: 'ok', text: 'اتصال بله قطع شد.' }); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.bale} subtitle="هشدار مهلت‌ها و کارها، جز داخل برنامه، در بله هم می‌آید." />
      <Card actions={st.linked ? <Badge tone="ok">وصل است</Badge> : <Badge tone="neutral">وصل نیست</Badge>}>
        {st.linked ? (
          <div className="space-y-2">
            <p className="flex items-center gap-1 text-sm"><Icon of="bale" size="badge" />پیام‌ها به بلهٔ شما می‌رسد.</p>
            <Button variant="secondary" busy={busy} onClick={() => void unlink()}>قطع اتصال</Button>
          </div>
        ) : !st.canPoll ? (
          <p className="text-sm text-warn">ربات بلهٔ مجموعه هنوز روی سرور تنظیم نشده؛ مدیر سامانه باید آن را راه بیندازد.</p>
        ) : code ? (
          <div className="space-y-3">
            <p className="text-sm">این عدد را در بله برای {st.bot ? <a className="text-brand underline" href={`https://ble.ir/${st.bot}`} target="_blank" rel="noreferrer">ربات مجموعه</a> : 'ربات مجموعه'} بفرستید:</p>
            <p className="num text-center text-3xl font-bold tracking-widest" dir="ltr" aria-label="کد اتصال">{code}</p>
            <p className="text-xs text-muted">تا ۱۵ دقیقه کار می‌کند. همین صفحه وقتی وصل شد خبر می‌دهد.</p>
          </div>
        ) : (
          <div className="space-y-2">
            <ol className="list-inside list-decimal space-y-1 text-sm">
              <li>«گرفتن کد» را بزنید.</li>
              <li>ربات مجموعه را در بله باز کنید{st.bot ? <> (<a className="text-brand underline" href={`https://ble.ir/${st.bot}`} target="_blank" rel="noreferrer">باز کردن</a>)</> : null}.</li>
              <li>کد هشت‌رقمی را بفرستید.</li>
            </ol>
            <Button busy={busy} onClick={() => void start()}>گرفتن کد</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
