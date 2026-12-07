/**
 * The obligations tab of a case: a health summary, every obligation with its evidence and actions, and retention release at settlement.
 *
 * Rules: red first; the summary counts come from the same list; retention release is offered only at settlement.
 * Never: shows an action the person's role cannot do.
 */
import { useState } from 'react';
import { get, post } from '../../lib/api.ts';
import { Badge, Button, Card, Empty, ErrorBox, Skeleton, useLoad, useToast } from '../../Components/ui.tsx';
import { ObligationCard, type Obligation } from '../../Components/Obligation.tsx';
import { can, useMe } from '../../main.tsx';
import type { CaseData } from '../CaseShow.tsx';

interface Data { obligations: Obligation[]; summary: { total: number; accepted: number; red: number; yellow: number }; dealId: number | null; dealStatus: string | null; stageKey: string }

export function ObligationsPanel(props: { c: CaseData; onChange: () => void }) {
  const me = useMe();
  const toast = useToast();
  const q = useLoad(() => get<Data>('obligations.forCase', { id: props.c.id }), [props.c.id]);
  const [busy, setBusy] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={4} />;
  const d = q.data;
  const reload = () => { q.reload(); props.onChange(); };
  if (!d.obligations.length) return <Empty title="هنوز تعهدی نیست" text="وقتی پرونده به «اجرا و پایش» برسد، هر قلم قرارداد یک تعهد با مهلت و مسئول تأیید می‌شود." />;
  const rank = { red: 0, yellow: 1, green: 2 } as const;
  const list = [...d.obligations].sort((a, b) => (a.state === 'accepted' ? 1 : 0) - (b.state === 'accepted' ? 1 : 0) || rank[a.health] - rank[b.health] || a.dueDay.localeCompare(b.dueDay));
  const reviewer = (o: Obligation) => me.roles.includes('admin') || me.roles.includes(o.approverRole);
  const releaseRetention = async () => {
    setBusy(true);
    try { const r = await post<{ releasedRials: number }>('deals.retention', { id: d.dealId! }, {}); toast({ tone: 'ok', text: `حسن انجام کار آزاد شد (${(r.releasedRials / 10).toLocaleString('fa-IR')} تومان).` }); reload(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap gap-2 text-sm">
          <Badge tone="ok">{d.summary.accepted.toLocaleString('fa-IR')} از {d.summary.total.toLocaleString('fa-IR')} انجام شد</Badge>
          {d.summary.red > 0 && <Badge tone="bad">{d.summary.red.toLocaleString('fa-IR')} دیرکرد یا رد</Badge>}
          {d.summary.yellow > 0 && <Badge tone="warn">{d.summary.yellow.toLocaleString('fa-IR')} نزدیک مهلت</Badge>}
        </div>
        {d.stageKey === 'settlement' && d.dealId && can(me, 'ledger.write') && <Button className="mt-3" variant="secondary" busy={busy} onClick={releaseRetention}>آزادسازی حسن انجام کار</Button>}
      </Card>
      <ul className="space-y-2">
        {list.map((o) => (
          <ObligationCard key={o.id} o={o} myName={me.name} onChange={reload}
            canSend={can(me, 'evidence.write') && props.c.status === 'active'} canReview={can(me, 'obligations.review') && reviewer(o)} canDispute={can(me, 'disputes.write') && props.c.status === 'active'} />
        ))}
      </ul>
    </div>
  );
}
