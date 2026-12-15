/**
 * «منتظر بررسی»: what parties added themselves on the portal (decision 0048) — projects, units and assets, catalog items — for an expert
 * to approve («تأیید») or turn back with a reason («نیاز به اصلاح»). Nothing shows when nothing waits.
 *
 * Rules: the server checks the permission and that the reviewer is not the person who added it; an approved row can then go into a deal.
 * Never: decides who may review (the server does).
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Badge, Button, Card, Money, useLoad, useToast } from './ui.tsx';
import { InlineReason } from './InlineReason.tsx';
import { Icon, type IconName } from '../lib/icons.tsx';
import { REVIEW_STATUS_LABEL } from '../../../shared/glossary.ts';

interface Queue {
  projects: { id: number; title: string; partyName: string; city: string | null; province: string | null }[];
  assets: { id: number; title: string; partyName: string; projectName: string | null; baseValueRials: number }[];
  offerings: { id: number; title: string; partyName: string; category: string; cashPriceRials: number | null; barterPriceRials: number | null }[];
}
type Kind = 'project' | 'asset' | 'offering';
interface Row { kind: Kind; id: number; title: string; party: string; meta: React.ReactNode }
const ICON: Record<Kind, IconName> = { project: 'projects', asset: 'assetOffer', offering: 'catalog' };

export function ReviewQueue(props: { kinds: Kind[]; onChange?: () => void }) {
  const q = useLoad(() => get<Queue>('review.queue').catch(() => null), []);
  if (!q.data) return null;
  const rows: Row[] = [
    ...(props.kinds.includes('project') ? q.data.projects.map((p) => ({ kind: 'project' as const, id: p.id, title: p.title, party: p.partyName, meta: [p.city, p.province].filter(Boolean).join('، ') })) : []),
    ...(props.kinds.includes('asset') ? q.data.assets.map((a) => ({ kind: 'asset' as const, id: a.id, title: a.title, party: a.partyName, meta: <>{a.projectName ?? 'بدون پروژه'} · <Money rials={a.baseValueRials} /></> })) : []),
    ...(props.kinds.includes('offering') ? q.data.offerings.map((o) => ({ kind: 'offering' as const, id: o.id, title: o.title, party: o.partyName, meta: <>{o.category}{o.cashPriceRials != null && <> · نقد <Money rials={o.cashPriceRials} /></>}{o.barterPriceRials != null && <> · تهاتر <Money rials={o.barterPriceRials} /></>}</> })) : []),
  ];
  if (!rows.length) return null;
  return (
    <Card className="mb-4 border-warn" title={`${REVIEW_STATUS_LABEL.pending} (${rows.length.toLocaleString('fa-IR')})`}>
      <p className="mb-2 text-sm text-muted">طرف‌ها خودشان ثبت کرده‌اند؛ پس از تأیید، در معامله و پیشنهاد به کار می‌آید.</p>
      <ul className="space-y-2">{rows.map((r) => <ReviewRow key={`${r.kind}${r.id}`} r={r} onDone={() => { q.reload(); props.onChange?.(); }} />)}</ul>
    </Card>
  );
}

function ReviewRow(props: { r: Row; onDone: () => void }) {
  const { r } = props;
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [back, setBack] = useState(false);
  const decide = async (ok: boolean, note?: string) => {
    setBusy(true);
    try { await post('review.decide', { kind: r.kind, id: r.id }, { ok, note }); toast({ tone: 'ok', text: ok ? `«${r.title}» تأیید شد.` : 'برای اصلاح به طرف برگشت.' }); props.onDone(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <li className="rounded-card border border-line p-3">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-ctl bg-warn-soft text-warn"><Icon of={ICON[r.kind]} /></span>
        <div className="min-w-0 flex-1"><p className="font-bold">{r.title}</p><p className="text-sm text-muted"><Badge>{r.party}</Badge> {r.meta}</p></div>
      </div>
      {back ? <div className="mt-2"><InlineReason label="چه چیزی باید اصلاح شود؟" busy={busy} onCancel={() => setBack(false)} onSubmit={(t) => void decide(false, t)} /></div> : (
        <div className="mt-2 flex gap-2"><Button icon="done" busy={busy} onClick={() => void decide(true)}>تأیید</Button><Button variant="secondary" disabled={busy} onClick={() => setBack(true)}>نیاز به اصلاح</Button></div>
      )}
    </li>
  );
}
