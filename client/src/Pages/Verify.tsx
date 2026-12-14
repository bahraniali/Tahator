/**
 * «استعلام قرارداد» (/verify/:code): anyone holding a printed contract checks that its text is the one in the system —
 * case number, version, status, dates and the fingerprint, never names or amounts.
 *
 * Rules: public; a wrong code says so plainly; the fingerprint is shown so it can be compared with the printed one.
 * Never: shows who the parties are or what they exchange.
 */
import { Badge, Card, Empty, MetaRow } from '../Components/ui.tsx';
import { CONTRACT_STATUS_LABEL } from '../../../shared/glossary.ts';
import { showInstant } from '../../../shared/time.ts';

interface Verified { version: number; status: string; sha256: string; signedAt: string | null; createdAt: string; number: string; registered: boolean }

export function Verify(props: { code: string; data: Verified | null }) {
  const d = props.data;
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-md">
        {!d ? <Empty icon="warning" title="قراردادی با این کد نیست" text={`کد «${props.code}» در سامانه پیدا نشد. کد روی برگهٔ قرارداد را دوباره بخوانید.`} /> : (
          <Card title="استعلام قرارداد" actions={<Badge tone={d.status === 'void' ? 'neutral' : d.status === 'draft' ? 'warn' : 'ok'}>{CONTRACT_STATUS_LABEL[d.status] ?? d.status}</Badge>}>
            <p className="mb-2 text-sm">این متن در سامانه ثبت شده است.</p>
            <MetaRow items={[
              { icon: 'regNo', label: 'پرونده', text: <bdi className="num">{d.number}</bdi> },
              { icon: 'contracts', label: 'نسخه', text: d.version.toLocaleString('fa-IR') },
              { icon: 'when', label: 'تنظیم', text: showInstant(d.createdAt) },
              !!d.signedAt && { icon: 'signed', label: 'امضا', text: showInstant(d.signedAt) },
              d.registered && { icon: 'regNo', text: 'ثبت در دفترخانه' },
            ]} />
            <p className="mt-3 text-xs text-muted">اثر انگشت متن (SHA-256):</p>
            <p className="num break-all text-xs" dir="ltr" data-volatile>{d.sha256}</p>
            {d.status === 'void' && <p className="mt-2 text-sm text-warn">این نسخه کنار گذاشته شده؛ نسخهٔ تازه‌تر معتبر است.</p>}
          </Card>
        )}
      </div>
    </div>
  );
}
