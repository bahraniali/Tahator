/**
 * The board: one column per phase (درخواست، ارزیابی، توافق، پایش), a card per active case with its step, experts and warnings.
 *
 * Rules: columns scroll sideways on a phone (one column at a time with snap); a card shows its step, mandatory progress, its experts,
 * on-hold, blocked, overdue and dispute marks; opening a case is one tap; «درخواست تازه» opens the three-step case wizard.
 * Never: lets a card be dragged past a gate (moving happens on the case page, where the gate's reasons are shown).
 */
import { useEffect } from 'react';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Segmented, Empty, ErrorBox, MetaRow, PageHeader, Skeleton, StatusPill } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { BOARD_KIND_LABEL, NAV_LABEL, SIDE_LABEL } from '../../../shared/glossary.ts';
import { Icon } from '../lib/icons.tsx';
import { usePageData } from '../lib/page.ts';

interface Card { id: number; number: string; title: string; stageKey: string; stageName: string; phase: string; kind: string; barterType: string | null; progress: { done: number; total: number }; onHold: boolean; disputed: boolean; blocked: boolean; overdue: boolean; experts: string[]; parties: { partyId: number; name: string; side: string }[] }
interface BoardData { phases: { key: string; name: string }[]; cards: Card[] }

export function Board(props: { kind: 'barter' | 'purchase' }) {
  const me = useMe();
  const q = usePageData<BoardData>();
  const wizard = `/case-wizard?kind=${props.kind}`;
  const asked = useQuery('new') === '1';
  useEffect(() => { if (asked) navigate(wizard, true); }, [asked]);
  return (
    <div>
      <PageHeader title={NAV_LABEL.cases}
        actions={can(me, 'cases.write') ? <Button onClick={() => navigate(wizard)}>{props.kind === 'purchase' ? 'نیاز خرید تازه' : 'درخواست تازه'}</Button> : undefined} />
      <div className="mb-4"><Segmented label="نوع پرونده" active={props.kind} options={(['barter', 'purchase'] as const).map((k) => ({ key: k, label: BOARD_KIND_LABEL[k]!, to: `/board/${k}` }))} /></div>
      {q.loading && !q.data && <Skeleton lines={4} />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.cards.length === 0
        ? <Empty icon="cases" title="پرونده فعالی نیست" />
        : (
          <div className="-mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-3 md:mx-0 md:px-0">
            {q.data.phases.map((s) => {
              const cards = q.data!.cards.filter((c) => c.phase === s.key);
              return (
                <section key={s.key} className="w-[85vw] shrink-0 snap-start rounded-card bg-sunken p-2 md:w-72">
                  <h2 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold">
                    <span>{s.name}</span><span className="text-muted">{cards.length.toLocaleString('fa-IR')}</span>
                  </h2>
                  <ul className="space-y-2">
                    {cards.map((c) => (
                      <li key={c.id}>
                        <Link to={`/cases/${c.id}`} className="block rounded-ctl border border-line bg-surface p-3 hover:border-brand">
                          <div className="flex items-center justify-between gap-2 text-xs text-muted">
                            <span className="num">{c.number}</span>
                            <span className="flex items-center gap-1" aria-label={`کار اجباری ${c.progress.done.toLocaleString('fa-IR')} از ${c.progress.total.toLocaleString('fa-IR')}`}><Icon of="required" size="badge" />{c.progress.done.toLocaleString('fa-IR')}/{c.progress.total.toLocaleString('fa-IR')}</span>
                          </div>
                          <p className="mt-1 font-medium">{c.title}</p>
                          <p className="mt-0.5 text-xs text-muted">{c.stageName}</p>
                          {c.parties.length > 0 && <MetaRow className="mt-1" items={[{ icon: 'parties', label: 'طرف‌ها', text: c.parties.map((p) => `${p.name} (${SIDE_LABEL[p.side] ?? p.side})`).join('، ') }]} />}
                          <div className="mt-2 flex flex-wrap gap-1">
                            {c.overdue && <StatusPill status="late" />}
                            {c.disputed && <StatusPill status="disputes" />}
                            {c.blocked && <StatusPill status="blocked" />}
                            {c.onHold && <StatusPill status="onHold" />}
                            {c.kind === 'fractional' && <Badge tone="brand">چندطرفه</Badge>}
                            {c.kind === 'intermediary' && <Badge tone="brand">واسط مالی</Badge>}
                            {c.experts.length > 0 ? <Badge><Icon of="person" size="badge" />{c.experts.join('، ')}</Badge> : <Badge tone="warn">بی‌کارشناس</Badge>}
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ))}
    </div>
  );
}
