/**
 * The board: one column per phase (درخواست، ارزیابی، توافق، پایش), a card per active case with its step, experts and warnings.
 *
 * Rules: columns scroll sideways on a phone (one column at a time with snap); a card shows its step, mandatory progress, its experts,
 * on-hold, blocked, overdue and dispute marks; opening a case is one tap; a new request asks for project, experts and a first need, never a counterparty.
 * Never: lets a card be dragged past a gate (moving happens on the case page, where the gate's reasons are shown).
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Dialog, Segmented, Empty, ErrorBox, Field, FormError, Input, MetaRow, PageHeader, Skeleton, StatusPill, useForm } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { BOARD_KIND_LABEL, NAV_LABEL, SIDE_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { Icon } from '../lib/icons.tsx';
import { usePageData } from '../lib/page.ts';
import { PartyPicker, ProjectPicker } from '../Components/QuickCreate.tsx';
import { emptyNeed, ExpertsPicker, needBody, NeedFields } from '../Components/RequestParts.tsx';

interface Card { id: number; number: string; title: string; stageKey: string; stageName: string; phase: string; kind: string; barterType: string | null; progress: { done: number; total: number }; onHold: boolean; disputed: boolean; blocked: boolean; overdue: boolean; experts: string[]; parties: { partyId: number; name: string; side: string }[] }
interface BoardData { phases: { key: string; name: string }[]; cards: Card[] }

export function Board(props: { kind: 'barter' | 'purchase' }) {
  const me = useMe();
  const q = usePageData<BoardData>();
  const [open, setOpen] = useState(useQuery('new') === '1');
  return (
    <div>
      <PageHeader title={NAV_LABEL.cases}
        actions={can(me, 'cases.write') ? <Button onClick={() => setOpen(true)}>{props.kind === 'purchase' ? 'نیاز خرید تازه' : 'درخواست تازه'}</Button> : undefined} />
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
      <NewCaseDialog open={open} onClose={() => setOpen(false)} kind={props.kind} />
    </div>
  );
}

function NewCaseDialog(props: { open: boolean; onClose: () => void; kind: 'barter' | 'purchase' }) {
  const purchase = props.kind === 'purchase';
  const f = useForm({ title: '', projectId: '', partyId: '', experts: [] as number[], need: emptyNeed(purchase ? 'cash' : 'barter') });
  const submit = f.submit(async (v, key) => {
    const r = await post<{ id: number }>('cases.create', {}, {
      kind: props.kind, title: v.title || undefined, projectId: v.projectId ? Number(v.projectId) : undefined,
      parties: v.partyId ? [{ partyId: Number(v.partyId), side: purchase ? 'buyer' : 'builder' }] : [],
      experts: v.experts, needs: v.need.title.trim() ? [needBody(v.need)] : [],
    }, key);
    navigate(`/cases/${r.id}`);
  });
  return (
    <Dialog open={props.open} onClose={props.onClose} title={purchase ? 'نیاز خرید تازه' : 'درخواست تازه'}>
      <form onSubmit={submit} className="space-y-4">
        {!purchase && (
          <Field label="پروژه" error={f.errors.projectId} id="nc-project" hint="سازندهٔ پروژه خودش به درخواست اضافه می‌شود.">
            <ProjectPicker id="nc-project" active={props.open} value={f.values.projectId} onChange={(v) => f.set('projectId', v)} />
          </Field>
        )}
        <Field label={purchase ? 'درخواست‌دهنده (اختیاری)' : 'سازنده (اگر در پروژه ثبت نشده)'} error={f.errors.parties} id="nc-party">
          <PartyPicker id="nc-party" active={props.open} roles={purchase ? undefined : ['builder']} placeholder="از پروژه" value={f.values.partyId} onChange={(v) => f.set('partyId', v)} />
        </Field>
        <ExpertsPicker active={props.open} value={f.values.experts} onChange={(ids) => f.set('experts', ids)} error={f.errors.experts} />
        <fieldset className="space-y-3 rounded-card border border-line p-3">
          <legend className="px-1 text-sm font-semibold">نیاز اول (بقیه در صفحهٔ پرونده)</legend>
          <NeedFields idPrefix="nc-need" value={f.values.need} onChange={(n) => f.set('need', n)} errors={f.errors} />
        </fieldset>
        <Field label="عنوان (اختیاری)" error={f.errors.title} id="nc-title" hint={purchase ? undefined : 'خالی بماند: «درخواست» و نام پروژه.'}>
          <Input id="nc-title" value={f.values.title} onChange={(v) => f.set('title', v)} />
        </Field>
        <p className="text-sm text-muted">طرف مقابل لازم نیست؛ در مرحلهٔ «توافق» پیدا می‌شود.</p>
        <FormError message={f.errors.form} />
        <div className="flex gap-2">
          <Button type="submit" busy={f.busy}>{purchase ? 'ثبت نیاز خرید' : 'ثبت درخواست'}</Button>
          <Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button>
        </div>
      </form>
    </Dialog>
  );
}
