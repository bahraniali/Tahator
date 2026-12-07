/**
 * The board: one column per stage, a card per active case with its progress, owner and warnings.
 *
 * Rules: columns scroll sideways on a phone (one column at a time with snap); a card shows mandatory progress,
 * on-hold, blocked, overdue and dispute marks; opening a case is one tap.
 * Never: lets a card be dragged past a gate (moving happens on the case page, where the gate's reasons are shown).
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Dialog, Segmented, Empty, ErrorBox, Field, FormError, Input, MetaRow, PageHeader, Select, Skeleton, StatusPill, useForm, useLoad } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { BOARD_KIND_LABEL, NAV_LABEL, SIDE_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { Icon } from '../lib/icons.tsx';
import { usePageData } from '../lib/page.ts';

interface Card { id: number; number: string; title: string; stageKey: string; kind: string; barterType: string | null; progress: { done: number; total: number }; onHold: boolean; disputed: boolean; blocked: boolean; overdue: boolean; ownerName: string | null; parties: { partyId: number; name: string; side: string }[] }
interface BoardData { stages: { key: string; name: string }[]; cards: Card[] }
interface PartyOpt { id: number; name: string; roles: string[] }

export function Board(props: { kind: 'barter' | 'purchase' }) {
  const me = useMe();
  const q = usePageData<BoardData>();
  const [open, setOpen] = useState(useQuery('new') === '1');
  return (
    <div>
      <PageHeader title={NAV_LABEL.cases}
        actions={can(me, 'cases.write') ? <Button onClick={() => setOpen(true)}>پرونده تازه</Button> : undefined} />
      <div className="mb-4"><Segmented label="نوع پرونده" active={props.kind} options={(['barter', 'purchase'] as const).map((k) => ({ key: k, label: BOARD_KIND_LABEL[k]!, to: `/board/${k}` }))} /></div>
      {q.loading && !q.data && <Skeleton lines={4} />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.cards.length === 0
        ? <Empty icon="cases" title="پرونده فعالی نیست" />
        : (
          <div className="-mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-3 md:mx-0 md:px-0">
            {q.data.stages.map((s) => {
              const cards = q.data!.cards.filter((c) => c.stageKey === s.key);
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
                          {c.parties.length > 0 && <MetaRow className="mt-1" items={[{ icon: 'parties', label: 'طرف‌ها', text: c.parties.map((p) => `${p.name} (${SIDE_LABEL[p.side] ?? p.side})`).join('، ') }]} />}
                          <div className="mt-2 flex flex-wrap gap-1">
                            {c.overdue && <StatusPill status="late" />}
                            {c.disputed && <StatusPill status="disputes" />}
                            {c.blocked && <StatusPill status="blocked" />}
                            {c.onHold && <StatusPill status="onHold" />}
                            {c.kind === 'fractional' && <Badge tone="brand">چندطرفه</Badge>}
                            {c.kind === 'intermediary' && <Badge tone="brand">واسط مالی</Badge>}
                            {c.ownerName && <Badge><Icon of="person" size="badge" />{c.ownerName}</Badge>}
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
      <NewCaseDialog open={open} onClose={() => setOpen(false)} kind={props.kind} />
    </div>
  );
}

function NewCaseDialog(props: { open: boolean; onClose: () => void; kind: 'barter' | 'purchase' }) {
  const me = useMe();
  const parties = useLoad(() => (props.open ? get<PartyOpt[]>('parties.list') : Promise.resolve([] as PartyOpt[])), [props.open]);
  const f = useForm({ title: '', partyId: '', side: props.kind === 'purchase' ? 'buyer' : 'builder', barterType: '' });
  const submit = f.submit(async (v, key) => {
    const r = await post<{ id: number }>('cases.create', {}, {
      kind: props.kind, title: v.title, parties: v.partyId ? [{ partyId: Number(v.partyId), side: v.side }] : [], barterType: v.barterType || undefined,
    }, key);
    navigate(`/cases/${r.id}`);
  });
  const sides = props.kind === 'purchase' ? ['buyer', 'supplier'] : ['builder', 'supplier', 'landowner'];
  return (
    <Dialog open={props.open} onClose={props.onClose} title={props.kind === 'purchase' ? 'خرید نقدی تازه' : 'پرونده تهاتر تازه'}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="عنوان" error={f.errors.title} id="nc-title">
          <Input id="nc-title" value={f.values.title} onChange={(v) => f.set('title', v)} placeholder="آسانسور برج نارون در برابر یک واحد" />
        </Field>
        <Field label="طرف اول" error={f.errors.parties} id="nc-party">
          <Select id="nc-party" value={f.values.partyId} onChange={(v) => f.set('partyId', v)} placeholder={UI_LABEL.choose} options={(parties.data ?? []).filter((p) => !('isPlatform' in p && (p as { isPlatform: boolean }).isPlatform)).map((p) => ({ value: String(p.id), label: p.name }))} />
        </Field>
        <Field label="نقش" id="nc-side">
          <Select id="nc-side" value={f.values.side} onChange={(v) => f.set('side', v)} options={sides.map((s) => ({ value: s, label: SIDE_LABEL[s]! }))} />
        </Field>
        {props.kind === 'barter' && (
          <Field label="نوع تهاتر" id="nc-type">
            <Select id="nc-type" value={f.values.barterType} onChange={(v) => f.set('barterType', v)} placeholder="هنوز معلوم نیست" options={me.barterTypes.map((t) => ({ value: t.key, label: t.label }))} />
          </Field>
        )}
        <FormError message={f.errors.form} />
        <div className="flex gap-2">
          <Button type="submit" busy={f.busy}>باز کردن پرونده</Button>
          <Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button>
        </div>
      </form>
    </Dialog>
  );
}
