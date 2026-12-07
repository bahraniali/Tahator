/**
 * The board: one column per stage, a card per active case with its progress, owner and warnings.
 *
 * Rules: columns scroll sideways on a phone (one column at a time with snap); a card shows mandatory progress,
 * on-hold, blocked, overdue and dispute marks; opening a case is one tap.
 * Never: lets a card be dragged past a gate (moving happens on the case page, where the gate's reasons are shown).
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Link, navigate } from '../lib/router.tsx';
import { Badge, Button, cx, Dialog, Empty, ErrorBox, Field, FormError, Input, PageHeader, Select, Skeleton, useForm, useLoad } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { BOARD_KIND_LABEL, NAV_LABEL, SIDE_LABEL } from '../../../shared/glossary.ts';
import { usePageData } from '../lib/page.ts';

interface Card { id: number; number: string; title: string; stageKey: string; kind: string; barterType: string | null; progress: { done: number; total: number }; onHold: boolean; disputed: boolean; blocked: boolean; overdue: boolean; ownerName: string | null; parties: { partyId: number; name: string; side: string }[] }
interface BoardData { stages: { key: string; name: string }[]; cards: Card[] }
interface PartyOpt { id: number; name: string; roles: string[] }

export function Board(props: { kind: 'barter' | 'purchase' }) {
  const me = useMe();
  const q = usePageData<BoardData>();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PageHeader title={NAV_LABEL.cases}
        actions={can(me, 'cases.write') ? <Button onClick={() => setOpen(true)}>پرونده تازه</Button> : undefined} />
      <nav className="mb-4 flex gap-1 rounded-xl bg-sunken p-1" aria-label="نوع پرونده">
        {(['barter', 'purchase'] as const).map((k) => (
          <Link key={k} to={`/board/${k}`} aria-current={props.kind === k ? 'page' : undefined}
            className={cx('flex min-h-11 flex-1 items-center justify-center rounded-lg text-sm', props.kind === k ? 'bg-surface font-semibold text-brand shadow-sm' : 'text-muted')}>
            {BOARD_KIND_LABEL[k]}
          </Link>
        ))}
      </nav>
      {q.loading && !q.data && <Skeleton lines={4} />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.cards.length === 0
        ? <Empty title="هنوز پرونده فعالی نیست" text={props.kind === 'purchase' ? 'با «پرونده تازه» یک خرید نقدی را شروع کنید.' : 'از «درخواست‌های تازه» یا «پرونده تازه» شروع کنید.'} />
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
                        <Link to={`/cases/${c.id}`} className="block rounded-lg border border-line bg-surface p-3 hover:border-brand">
                          <div className="flex items-center justify-between gap-2 text-xs text-muted">
                            <span className="num">{c.number}</span>
                            <span>{c.progress.done.toLocaleString('fa-IR')} از {c.progress.total.toLocaleString('fa-IR')} کار اجباری</span>
                          </div>
                          <p className="mt-1 font-medium">{c.title}</p>
                          <p className="mt-1 text-xs text-muted">{c.parties.map((p) => `${SIDE_LABEL[p.side] ?? p.side}: ${p.name}`).join('، ') || 'طرفی ثبت نشده'}</p>
                          <div className="mt-2 flex flex-wrap gap-1">
                            {c.overdue && <Badge tone="bad">دیرکرد</Badge>}
                            {c.disputed && <Badge tone="bad">در اختلاف</Badge>}
                            {c.blocked && <Badge tone="warn">مسدود</Badge>}
                            {c.onHold && <Badge tone="warn">در انتظار</Badge>}
                            {c.kind === 'fractional' && <Badge tone="brand">چندطرفه</Badge>}
                            {c.kind === 'intermediary' && <Badge tone="brand">با واسط مالی</Badge>}
                            {c.ownerName && <Badge>{c.ownerName}</Badge>}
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
        <Field label="عنوان پرونده" error={f.errors.title} id="nc-title">
          <Input id="nc-title" value={f.values.title} onChange={(v) => f.set('title', v)} placeholder="مثلاً آسانسور برج نارون در برابر یک واحد" />
        </Field>
        <Field label="طرف اول" error={f.errors.parties} id="nc-party" hint="بعداً می‌توانید طرف‌های دیگر را اضافه کنید.">
          <Select id="nc-party" value={f.values.partyId} onChange={(v) => f.set('partyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => !('isPlatform' in p && (p as { isPlatform: boolean }).isPlatform)).map((p) => ({ value: String(p.id), label: p.name }))} />
        </Field>
        <Field label="این طرف در پرونده" id="nc-side">
          <Select id="nc-side" value={f.values.side} onChange={(v) => f.set('side', v)} options={sides.map((s) => ({ value: s, label: SIDE_LABEL[s]! }))} />
        </Field>
        {props.kind === 'barter' && (
          <Field label="نوع تهاتر" id="nc-type" hint="اگر هنوز معلوم نیست خالی بگذارید؛ در مرحله پذیرش تعیین می‌شود.">
            <Select id="nc-type" value={f.values.barterType} onChange={(v) => f.set('barterType', v)} placeholder="هنوز معلوم نیست" options={me.barterTypes.map((t) => ({ value: t.key, label: t.label }))} />
          </Field>
        )}
        <FormError message={f.errors.form} />
        <div className="flex gap-2">
          <Button type="submit" busy={f.busy}>باز کردن پرونده</Button>
          <Button variant="secondary" onClick={props.onClose}>بستن</Button>
        </div>
      </form>
    </Dialog>
  );
}
