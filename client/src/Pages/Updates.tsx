/**
 * Settings → «به‌روزرسانی»: the running version, the signed versions ready to install with their notes, one tap to install or go back,
 * a file upload for when GitHub is cut off, and the results the server's updater reported.
 *
 * Rules: only the system manager sees it; a tap only records a request (the updater on the server does the work within a minute);
 * a queued request can be taken back («لغو») instead of an «are you sure»; while something is queued or running the page refreshes itself.
 * Never: says «done» before the updater reports it; shows a version the updater has not verified as installable.
 */
import { useEffect, useRef, useState } from 'react';
import { post, postFile } from '../lib/api.ts';
import { usePageData } from '../lib/page.ts';
import { Badge, Button, Card, Empty, ErrorBox, FormError, PageHeader, useToast } from '../Components/ui.tsx';
import { showInstant } from '../../../shared/time.ts';

interface Overview {
  runningVersion: string;
  configured: boolean;
  checkedAt: string | null;
  github: { ok: boolean; at: string; error?: string } | null;
  running: { version: string; slot: string; since: string } | null;
  previous: { version: string; slot: string; since: string } | null;
  available: { version: string; notes: string; source: 'github' | 'upload'; verifiedAt: string; migrations: number }[];
  rejected: { name: string; reason: string; at: string }[];
  current: { action: string; version: string | null; step: string; startedAt: string } | null;
  pending: { id: string; action: 'install' | 'rollback'; version: string | null; by: string; at: string }[];
  checks: {
    backup: { ok: boolean; at: string; reason?: string; kb?: number; error?: string } | null;
    drill: { ok: boolean; at: string; detail?: string } | null;
    heartbeat: { ok: boolean; at: string; freePct?: number; problems?: string } | null;
  };
  history: { id: string; action: string; version: string | null; by: string | null; result: 'installed' | 'rolled_back' | 'failed'; message: string; at: string }[];
}

const STEP: Record<string, string> = { start: 'شروع', backup: 'پشتیبان‌گیری', unpack: 'باز کردن نسخه', switch: 'جابه‌جایی' };
const RESULT: Record<string, { text: string; tone: 'ok' | 'warn' | 'bad' }> = {
  installed: { text: 'نصب شد', tone: 'ok' },
  rolled_back: { text: 'برگشت خورد', tone: 'warn' },
  failed: { text: 'انجام نشد', tone: 'bad' },
};

export function Updates() {
  const q = usePageData<Overview>();
  const d = q.data;
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | undefined>();
  const fileRef = useRef<HTMLInputElement>(null);
  const waiting = !!d && (d.pending.length > 0 || !!d.current);

  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(q.reload, 10_000);
    return () => clearInterval(t);
  }, [waiting]);

  const act = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setErr(undefined);
    try {
      await fn();
      toast({ tone: 'ok', text: done });
      q.reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    void act('upload', () => postFile('updates.upload', {}, file), 'فایل رسید؛ به‌روزرسان تا یک دقیقه دیگر امضای آن را بررسی می‌کند.');
    if (fileRef.current) fileRef.current.value = '';
  };

  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  return (
    <div className="space-y-4">
      <PageHeader title="به‌روزرسانی" subtitle={`نسخهٔ در حال اجرا: ${d.runningVersion}`} />
      <FormError message={err} />
      {!d.configured && (
        <Empty title="به‌روزرسان هنوز روی این سرور راه نیفتاده" text="بعد از نصب سرور، نسخه‌های امضاشده اینجا دیده می‌شوند." />
      )}

      {(d.current || d.pending.length > 0) && (
        <Card title="در جریان">
          {d.current && (
            <p className="text-sm">
              {d.current.action === 'install' ? `نصب نسخهٔ ${d.current.version}` : 'برگشت به نسخهٔ قبل'} — مرحلهٔ {STEP[d.current.step] ?? d.current.step}
            </p>
          )}
          {d.pending.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 py-2">
              <p className="text-sm">
                {p.action === 'install' ? `نصب نسخهٔ ${p.version}` : `برگشت به نسخهٔ ${p.version}`} در صف است؛ به‌روزرسان تا یک دقیقه دیگر شروع می‌کند.
              </p>
              <Button variant="secondary" busy={busy === p.id} onClick={() => act(p.id, () => post('updates.cancel', { id: p.id }, {}), 'درخواست لغو شد.')}>لغو</Button>
            </div>
          ))}
        </Card>
      )}

      {d.configured && (
        <Card title="نسخه‌های آماده">
          {d.available.length === 0 && <p className="text-sm text-muted">هنوز نسخهٔ امضاشده‌ای نرسیده است.</p>}
          <ul className="divide-y divide-line">
            {d.available.map((a) => {
              const isRunning = d.running?.version === a.version;
              return (
                <li key={a.version} className="py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="num font-semibold">{a.version}</span>
                      {isRunning && <Badge tone="ok">در حال اجرا</Badge>}
                      <Badge>{a.source === 'upload' ? 'از فایل' : 'از گیت‌هاب'}</Badge>
                    </div>
                    {!isRunning && (
                      <Button busy={busy === a.version} disabled={waiting}
                        onClick={() => act(a.version, () => post('updates.install', {}, { version: a.version }), `نصب ${a.version} در صف رفت.`)}>
                        نصب
                      </Button>
                    )}
                  </div>
                  <p className="mt-2 whitespace-pre-line text-sm text-muted">{a.notes}</p>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {d.previous && (
        <Card title="برگشت">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">نسخهٔ قبلی، {d.previous.version}، روی سرور مانده است.</p>
            <Button variant="secondary" busy={busy === 'rollback'} disabled={waiting}
              onClick={() => act('rollback', () => post('updates.rollback', {}, {}), 'برگشت در صف رفت.')}>
              برگشت به {d.previous.version}
            </Button>
          </div>
        </Card>
      )}

      <Card title="بارگذاری فایل نسخه">
        <p className="mb-3 text-sm text-muted">وقتی سرور به گیت‌هاب دسترسی ندارد، فایل .release را که برایتان فرستاده‌اند اینجا بگذارید. همان امضا بررسی می‌شود.</p>
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-line px-4 text-sm font-medium">
          {busy === 'upload' ? 'در حال فرستادن…' : 'انتخاب فایل'}
          <input ref={fileRef} type="file" accept=".release" className="sr-only" onChange={(e) => upload(e.target.files?.[0])} />
        </label>
        {d.rejected.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {d.rejected.map((r) => <li key={r.name + r.at} className="text-bad">پذیرفته نشد ({showInstant(r.at)}): {r.reason}</li>)}
          </ul>
        )}
      </Card>

      {d.history.length > 0 && (
        <Card title="نتیجه‌ها">
          <ul className="divide-y divide-line">
            {d.history.map((h) => (
              <li key={h.id + h.at} className="py-2 text-sm">
                <div className="flex items-center gap-2"><Badge tone={RESULT[h.result]?.tone}>{RESULT[h.result]?.text ?? h.result}</Badge><span className="text-muted">{showInstant(h.at)}{h.by ? ` — ${h.by}` : ''}</span></div>
                <p className="mt-1">{h.message}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {d.configured && <ServerChecks checks={d.checks} />}

      {d.configured && (
        <p className="text-xs text-muted">
          آخرین سر زدن به‌روزرسان: {d.checkedAt ? showInstant(d.checkedAt) : '—'}
          {d.github && !d.github.ok ? ' — گیت‌هاب در دسترس نبود؛ از «بارگذاری فایل نسخه» استفاده کنید.' : ''}
        </p>
      )}
    </div>
  );
}

/** Backup, restore drill and heartbeat as the server's own scripts last reported them; a missing report is shown as missing, not as fine. */
function ServerChecks({ checks }: { checks: Overview['checks'] }) {
  const rows: { label: string; r: { ok: boolean; at: string } | null; text: string }[] = [
    { label: 'پشتیبان شبانه', r: checks.backup, text: checks.backup ? (checks.backup.ok ? `${Math.round((checks.backup.kb ?? 0) / 1024)} مگابایت` : checks.backup.error ?? '') : 'هنوز گرفته نشده' },
    { label: 'تمرین بازگردانی', r: checks.drill, text: checks.drill ? checks.drill.detail ?? '' : 'هنوز انجام نشده' },
    { label: 'سلامت سرور', r: checks.heartbeat, text: checks.heartbeat ? (checks.heartbeat.ok ? `${checks.heartbeat.freePct ?? '—'}٪ دیسک آزاد` : checks.heartbeat.problems ?? '') : 'هنوز گزارشی نیامده' },
  ];
  return (
    <Card title="پشتیبان و سلامت">
      <ul className="divide-y divide-line">
        {rows.map(({ label, r, text }) => (
          <li key={label} className="py-2 text-sm">
            <div className="flex items-center gap-2">
              <Badge tone={!r ? 'warn' : r.ok ? 'ok' : 'bad'}>{!r ? 'نامعلوم' : r.ok ? 'خوب' : 'مشکل'}</Badge>
              <span className="font-medium">{label}</span>
              {r && <span className="text-muted">{showInstant(r.at)}</span>}
            </div>
            {text && <p className="mt-1 text-muted">{text}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
