/**
 * The monthly report of a case (Persian calendar month): contract health, obligations with their state, receipts, progress reports
 * and the month's events — one page made to be printed or saved as PDF from the phone's share menu.
 *
 * Rules: the same page for staff and parties (the server filters a party's view to its own obligations); the month is in the address (?month=1405-09);
 *        «چاپ یا PDF» uses the browser's print, so nothing is made on the server.
 * Never: shows amounts or names the server did not send.
 */
import { Link, navigate } from '../lib/router.tsx';
import { Button, Card, ErrorBox, MetaRow, Money, PageHeader, Skeleton, StatusPill } from '../Components/ui.tsx';
import { HealthBar, type Health } from '../Components/Health.tsx';
import { usePageData } from '../lib/page.ts';
import { showDay, showInstant } from '../../../shared/time.ts';
import { OBLIGATION_KIND_LABEL } from '../../../shared/glossary.ts';
import { useMe } from '../main.tsx';

interface Report {
  caseId: number; number: string; title: string; month: string; monthName: string; from: string; to: string;
  contract: { version: number; sha256: string; verifyCode: string | null } | null; health: Health;
  obligations: { id: number; title: string; kind: string; state: string; dueDay: string; valueRials: number; acceptedAt: string | null; receivedAt: string | null; obligor: string; beneficiary: string; inMonth: boolean; progress: number | null }[];
  reports: { obligationId: number; pct: number; note: string | null; at: string }[];
  events: { text: string; at: string }[];
}

const shift = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const n = y * 12 + (m - 1) + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
};

export function MonthlyReport() {
  const q = usePageData<Report>();
  const me = useMe();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={8} />;
  const r = q.data;
  const base = me.kind === 'party' ? `/portal/cases/${r.caseId}` : `/agreements/${r.caseId}`;
  const state = (o: Report['obligations'][number]) => (o.state === 'accepted' ? 'done' : o.state === 'submitted' ? 'waiting' : o.state === 'rejected' ? 'rejected' : o.dueDay < r.to && o.dueDay < new Date().toISOString().slice(0, 10) ? 'late' : 'onTrack') as 'done';
  return (
    <div className="report space-y-4">
      <PageHeader title={`گزارش ${r.monthName}`} subtitle={`${r.number} — ${r.title}`}
        actions={<Link to={base} className="flex min-h-11 items-center text-sm text-brand print:hidden">بازگشت</Link>} />
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button variant="secondary" onClick={() => navigate(`${base}/report?month=${shift(r.month, -1)}`)}>ماه قبل</Button>
        <Button variant="secondary" onClick={() => navigate(`${base}/report?month=${shift(r.month, 1)}`)}>ماه بعد</Button>
        <Button onClick={() => window.print()}>چاپ یا PDF</Button>
      </div>
      <Card>
        <HealthBar h={r.health} />
        {r.contract && <MetaRow items={[{ icon: 'contracts', label: 'قرارداد', text: `نسخه ${r.contract.version.toLocaleString('fa-IR')}` }, !!r.contract.verifyCode && { icon: 'regNo', label: 'کد استعلام', text: <bdi className="num" data-volatile>{r.contract.verifyCode}</bdi> }]} />}
        <p className="mt-1 text-xs text-muted">از {showDay(r.from)} تا {showDay(r.to)}</p>
      </Card>
      <Card title="تعهدها">
        {r.obligations.length === 0 ? <p className="text-sm text-muted">تعهدی نیست.</p> : (
          <ul className="divide-y divide-line text-sm">
            {r.obligations.map((o) => (
              <li key={o.id} className="py-2">
                <div className="flex items-start justify-between gap-2"><span className="font-medium">{o.title}</span><StatusPill status={state(o)} /></div>
                <MetaRow items={[
                  { icon: 'category', text: OBLIGATION_KIND_LABEL[o.kind] ?? o.kind },
                  { icon: 'parties', label: 'از ← به', text: <>{o.obligor} ← {o.beneficiary}</> },
                  { icon: 'due', label: 'مهلت', text: showDay(o.dueDay) },
                  o.progress != null && o.state !== 'accepted' && { icon: 'kindProgress', label: 'پیشرفت', text: `${o.progress.toLocaleString('fa-IR')}٪` },
                  !!o.receivedAt && { icon: 'done', text: `دریافت ${showDay(o.receivedAt.slice(0, 10))}` },
                ]} />
                {o.valueRials > 0 && <p className="text-end"><Money rials={o.valueRials} /></p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="رویدادهای این ماه">
        {r.events.length === 0 ? <p className="text-sm text-muted">رویدادی ثبت نشده.</p> : <ul className="space-y-1 text-sm">{r.events.map((e, i) => <li key={i}><span className="text-xs text-muted">{showInstant(e.at)}</span> · {e.text}</li>)}</ul>}
      </Card>
      {r.contract && <p className="num break-all text-xs text-muted" dir="ltr" data-volatile>SHA-256 {r.contract.sha256}</p>}
    </div>
  );
}
