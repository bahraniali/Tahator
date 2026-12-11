/**
 * Free tasks on a phone: a list for one view (mine, given to others, team, or one case) with a one-tap done and undo,
 * a checklist that opens under the task, and «کار تازه» in a sheet (title first; the rest optional).
 *
 * Rules: done has a ten-second undo instead of a question; late tasks are marked; only people who may change a task see its buttons
 *        (the server checks again); labels from the glossary.
 * Never: deletes a task; shows another person's task in «کارهای من».
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Badge, Button, Dialog, Empty, ErrorBox, Field, FormError, Input, MetaRow, Select, Skeleton, StatusPill, Textarea, DateField, cx, useForm, useLoad, useToast } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { Link } from '../lib/router.tsx';
import { showDay } from '../../../shared/time.ts';
import { TODO_PRIORITY_LABEL, TODO_RECUR_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { useMe } from '../main.tsx';

export interface Todo {
  id: number; title: string; note: string | null; dueDay: string | null; priority: number; state: string; recur: string | null;
  linkType: 'case' | 'party' | 'project' | 'deal' | null; linkId: number | null; linkLabel: string | null;
  assigneeUserId: number; assigneeName: string; createdBy: number; creatorName: string; late: boolean; mine: boolean; canChange: boolean;
  checks: { id: number; label: string; done: boolean }[];
}

const LINK_TO = { case: (id: number) => `/agreements/${id}`, party: (id: number) => `/parties/${id}`, project: (id: number) => `/projects/${id}`, deal: () => '' };
const fa = (n: number) => n.toLocaleString('fa-IR');

export function TodoList(props: { view: 'mine' | 'created' | 'team' | 'link'; linkType?: Todo['linkType']; linkId?: number; empty: string; reloadKey?: number }) {
  const q = useLoad(() => get<Todo[]>('todos.list', { view: props.view, linkType: props.linkType ?? undefined, linkId: props.linkId }), [props.view, props.linkId, props.reloadKey]);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={3} />;
  if (!q.data.length) return <Empty icon="done" title={props.empty} />;
  return <ul className="space-y-2">{q.data.map((t) => <TodoRow key={t.id} t={t} showPerson={props.view !== 'mine'} onChange={q.reload} />)}</ul>;
}

function TodoRow(props: { t: Todo; showPerson: boolean; onChange: () => void }) {
  const t = props.t;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const done = t.checks.filter((c) => c.done).length;
  const finish = async () => {
    setBusy(true);
    try {
      const r = await post<{ nextId: number | null }>('todos.state', { id: t.id }, { state: 'done' });
      props.onChange();
      toast({ tone: 'ok', text: r.nextId ? `«${t.title}» انجام شد؛ نوبت بعدی ساخته شد.` : `«${t.title}» انجام شد.`, undo: async () => { await post('todos.state', { id: t.id }, { state: 'open' }); props.onChange(); } });
    } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const tick = async (id: number, v: boolean) => { try { await post('todos.tick', { id }, { done: v }); props.onChange(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } };
  const href = t.linkType && t.linkId && t.linkType !== 'deal' ? LINK_TO[t.linkType](t.linkId) : null;
  return (
    <li data-todo={t.title} className={cx('rounded-card border bg-surface p-3', t.late ? 'border-bad' : 'border-line')}>
      <div className="flex items-start gap-2">
        {t.canChange && (
          <button type="button" aria-label={`انجام شد: ${t.title}`} disabled={busy} onClick={() => void finish()}
            className="press grid size-11 shrink-0 place-items-center rounded-ctl border border-line text-muted hover:text-ok"><Icon of="done" /></button>
        )}
        <button type="button" className="min-h-11 min-w-0 flex-1 text-start" onClick={() => setOpen((x) => !x)} aria-expanded={open}>
          <span className="font-medium">{t.title}</span>
          {t.priority === 1 && <> <Badge tone="bad">{TODO_PRIORITY_LABEL[1]}</Badge></>}
          {t.recur && <> <Badge tone="neutral">{TODO_RECUR_LABEL[t.recur]}</Badge></>}
          <MetaRow className="mt-1" items={[
            !!t.dueDay && { icon: 'due', label: 'مهلت', text: showDay(t.dueDay) },
            props.showPerson && { icon: 'person', label: 'با', text: t.assigneeName },
            !!t.linkLabel && { icon: 'category', label: 'پیوند', text: t.linkLabel },
            t.checks.length > 0 && { icon: 'done', label: 'بررسی', text: `${fa(done)} از ${fa(t.checks.length)}` },
          ]} />
        </button>
        {t.late && <StatusPill status="late" />}
      </div>
      {open && (
        <div className="mt-2 space-y-2 border-t border-line pt-2 text-sm">
          {t.note && <p className="whitespace-pre-line text-muted">{t.note}</p>}
          {t.checks.length > 0 && (
            <ul>{t.checks.map((c) => (
              <li key={c.id}>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="size-5" checked={c.done} disabled={!t.canChange} onChange={(e) => void tick(c.id, e.target.checked)} />
                  <span className={c.done ? 'text-muted line-through' : ''}>{c.label}</span>
                </label>
              </li>
            ))}</ul>
          )}
          {t.canChange && <AddCheck todoId={t.id} onDone={props.onChange} />}
          <div className="flex flex-wrap items-center gap-2">
            {href && <Link to={href} className="flex min-h-11 items-center px-1 text-brand">رفتن به {t.linkLabel}</Link>}
            {t.canChange && <Button variant="ghost" onClick={() => setEdit(true)}>ویرایش</Button>}
            {t.canChange && <Button variant="ghost" onClick={async () => {
              await post('todos.state', { id: t.id }, { state: 'cancelled' }); props.onChange();
              toast({ tone: 'ok', text: `«${t.title}» کنار گذاشته شد.`, undo: async () => { await post('todos.state', { id: t.id }, { state: 'open' }); props.onChange(); } });
            }}>کنار گذاشتن</Button>}
          </div>
          <p className="text-xs text-muted">سپارنده: {t.creatorName}</p>
        </div>
      )}
      {edit && <TodoForm open todo={t} onClose={() => setEdit(false)} onDone={() => { setEdit(false); props.onChange(); }} />}
    </li>
  );
}

function AddCheck(props: { todoId: number; onDone: () => void }) {
  const f = useForm({ label: '' });
  return (
    <form className="flex gap-2" aria-label="مورد بررسی تازه" onSubmit={f.submit(async (v, key) => { await post('todos.check', { id: props.todoId }, { label: v.label }, key); f.reset(); props.onDone(); })}>
      <div className="flex-1"><Input value={f.values.label} onChange={(v) => f.set('label', v)} placeholder="مورد تازه در فهرست بررسی" /></div>
      <Button type="submit" variant="secondary" busy={f.busy} disabled={!f.values.label.trim()}>{UI_LABEL.add}</Button>
    </form>
  );
}

/** New task or edit; the link is fixed when the task is made from a case page. */
export function TodoForm(props: { open: boolean; todo?: Todo; link?: { type: NonNullable<Todo['linkType']>; id: number; label: string }; onClose: () => void; onDone: () => void }) {
  const me = useMe();
  const t = props.todo;
  const people = useLoad(() => get<{ id: number; name: string }[]>('todos.people'), []);
  const f = useForm({
    title: t?.title ?? '', note: t?.note ?? '', assignee: String(t?.assigneeUserId ?? me.userId), dueDay: t?.dueDay ?? '', priority: String(t?.priority ?? 2),
    recur: t?.recur ?? '', checks: '',
  });
  return (
    <Dialog open={props.open} title={t ? 'ویرایش کار' : 'کار تازه'} onClose={props.onClose}>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        const body = {
          title: v.title, note: v.note || undefined, assigneeUserId: Number(v.assignee), dueDay: v.dueDay || undefined, priority: Number(v.priority), recur: v.recur || undefined,
          ...(t ? {} : { checks: v.checks.split('\n').map((x) => x.trim()).filter(Boolean), linkType: props.link?.type, linkId: props.link?.id }),
        };
        if (t) await post('todos.update', { id: t.id }, body, key); else await post('todos.create', {}, body, key);
        props.onDone();
      })}>
        <Field label="چه کاری؟" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} id="todo-title" /></Field>
        {props.link && <p className="text-sm text-muted">پیوند: {props.link.label}</p>}
        <Field label="به چه کسی" error={f.errors.assigneeUserId}>
          <Select value={f.values.assignee} onChange={(v) => f.set('assignee', v)} options={(people.data ?? [{ id: me.userId, name: me.name }]).map((p) => ({ value: String(p.id), label: p.id === me.userId ? `خودم (${p.name})` : p.name }))} />
        </Field>
        <Field label="مهلت" error={f.errors.dueDay}><DateField optional value={f.values.dueDay} onChange={(v) => f.set('dueDay', v)} /></Field>
        <Field label="اولویت"><Select value={f.values.priority} onChange={(v) => f.set('priority', v)} options={[1, 2, 3].map((p) => ({ value: String(p), label: TODO_PRIORITY_LABEL[p]! }))} /></Field>
        <Field label="تکرار"><Select value={f.values.recur} onChange={(v) => f.set('recur', v)} options={[{ value: '', label: 'یک‌بار' }, ...Object.entries(TODO_RECUR_LABEL).map(([k, l]) => ({ value: k, label: l }))]} /></Field>
        {!t && <Field label="فهرست بررسی (هر خط یک مورد)"><Textarea rows={3} value={f.values.checks} onChange={(v) => f.set('checks', v)} /></Field>}
        <Field label="توضیح"><Textarea rows={2} value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form} />
        <Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button>
      </form>
    </Dialog>
  );
}
