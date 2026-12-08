/**
 * Settings → «قراردادها»: the contract and quote templates and the clause library; an edit is sent for a second person's approval.
 *
 * Rules: placeholders and clauses are inserted with a tap (no typing of {{…}}); a clause's numbers are fields of their own;
 *        a waiting change shows «تأیید» and «رد» to everyone with the permission except its author (the server checks again).
 * Never: decides who may approve here; changes a version in place.
 */
import { useRef, useState } from 'react';
import { usePageData } from '../lib/page.ts';
import { post } from '../lib/api.ts';
import { Badge, Button, Card, cx, ErrorBox, Field, FormError, Input, PageHeader, Segmented, Skeleton, useForm, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, UI_LABEL } from '../../../shared/glossary.ts';

interface Param { name: string; label: string; value: string }
interface Clause { id: number; key: string; version: number; title: string; body: string; params: Param[]; defaultOn: boolean; note?: string | null; mine?: boolean }
interface TemplateV { id: number; version: number; name: string; body: string; note?: string | null; mine?: boolean }
interface Library {
  placeholders: { key: string; label: string }[];
  templates: { key: string; label: string; current: TemplateV | null; pending: TemplateV | null; pendingBy: string | null; versions: number }[];
  clauses: { key: string; current: Clause | null; pending: Clause | null; pendingBy: string | null; versions: number }[];
}

const fa = (n: number) => n.toLocaleString('fa-IR');

export function ContractLibrary() {
  const q = usePageData<Library>();
  const [tab, setTab] = useState<'templates' | 'clauses'>('templates');
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.contracts} subtitle="هر تغییر نسخهٔ تازه است و با تأیید نفر دوم به کار می‌رود." />
      <Segmented label="قالب یا بند" active={tab} onChange={(k) => setTab(k as 'templates')} options={[{ key: 'templates', label: 'قالب‌ها' }, { key: 'clauses', label: 'بندها' }]} />
      {!q.data ? <Skeleton lines={6} /> : tab === 'templates'
        ? <div className="space-y-3">{q.data.templates.map((t) => <TemplateCard key={t.key} t={t} lib={q.data!} onChange={q.reload} />)}</div>
        : <Clauses lib={q.data} onChange={q.reload} />}
    </div>
  );
}

function Pending(props: { kind: 'template' | 'clause'; id: number; mine?: boolean; by: string | null; onChange: () => void }) {
  const me = useMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const decide = async (approve: boolean) => {
    setBusy(true);
    try { await post('library.decide', { kind: props.kind, id: props.id }, { approve }); toast({ tone: 'ok', text: approve ? 'تأیید شد و از این پس به کار می‌رود.' : 'رد شد.' }); props.onChange(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-ctl bg-warn-soft p-2 text-sm">
      <Badge tone="warn">منتظر تأیید</Badge>
      <span className="text-muted">{props.mine ? 'نفر دیگری باید تأیید کند.' : props.by ? `پیشنهاد ${props.by}` : ''}</span>
      {!props.mine && can(me, 'contracts.write') && (
        <span className="ms-auto flex gap-2">
          <Button busy={busy} onClick={() => void decide(true)}>تأیید</Button>
          <Button variant="secondary" disabled={busy} onClick={() => void decide(false)}>رد</Button>
        </span>
      )}
    </div>
  );
}

function TemplateCard(props: { t: Library['templates'][number]; lib: Library; onChange: () => void }) {
  const me = useMe();
  const [edit, setEdit] = useState(false);
  const [full, setFull] = useState(false);
  const t = props.t;
  const shown = t.pending ?? t.current;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-bold">{t.label}</h2>
          <p className="text-xs text-muted">{t.current ? `نسخهٔ ${fa(t.current.version)} در کار` : 'هنوز نسخهٔ تأییدشده ندارد'}</p>
        </div>
        {can(me, 'contracts.write') && !edit && <Button variant="secondary" onClick={() => setEdit(true)}>ویرایش</Button>}
      </div>
      {t.pending && <Pending kind="template" id={t.pending.id} mine={t.pending.mine} by={t.pendingBy} onChange={props.onChange} />}
      {edit
        ? <TemplateEditor tkey={t.key} start={shown} lib={props.lib} onClose={() => setEdit(false)} onDone={() => { setEdit(false); props.onChange(); }} />
        : shown && (
          <>
            <pre className={cx('mt-3 whitespace-pre-wrap rounded-ctl bg-sunken p-3 font-sans text-sm leading-7', !full && 'max-h-40 overflow-hidden')}>{shown.body}</pre>
            <button type="button" className="min-h-11 text-sm text-brand" onClick={() => setFull(!full)}>{full ? 'کوتاه‌تر' : 'متن کامل'}</button>
          </>
        )}
    </Card>
  );
}

/** A textarea that takes a tapped chip at the cursor. */
function useInsertable(value: string, set: (v: string) => void) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const insert = (text: string) => {
    const el = ref.current;
    const at = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    set(value.slice(0, at) + text + value.slice(end));
    requestAnimationFrame(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = at + text.length; } });
  };
  return { ref, insert };
}

const areaCls = 'block w-full rounded-ctl border border-line bg-surface p-3 text-base leading-7 text-ink';

function TemplateEditor(props: { tkey: string; start: TemplateV | null; lib: Library; onClose: () => void; onDone: () => void }) {
  const f = useForm({ name: props.start?.name ?? '', body: props.start?.body ?? '', note: '' });
  const ins = useInsertable(f.values.body, (v) => f.set('body', v));
  const clauses = props.lib.clauses.filter((c) => c.current);
  return (
    <form className="mt-3 space-y-3" onSubmit={f.submit(async (v, key) => { await post('library.template', { key: props.tkey }, v, key); props.onDone(); })}>
      <Field label="نام" error={f.errors.name}><Input value={f.values.name} onChange={(v) => f.set('name', v)} /></Field>
      <div>
        <p className="mb-1 text-sm font-medium">جای‌خالی‌ها (لمس کنید تا در متن بنشیند)</p>
        <div className="flex flex-wrap gap-2">
          {props.lib.placeholders.map((p) => <Chip key={p.key} onClick={() => ins.insert(`{{${p.key}}}`)}>{p.label}</Chip>)}
          {clauses.map((c) => <Chip key={c.key} onClick={() => ins.insert(`{{clause:${c.key}}}`)}>بند: {c.current!.title}</Chip>)}
        </div>
      </div>
      <Field label="متن" error={f.errors.body}>
        <textarea ref={ins.ref} id="tpl-body" className={areaCls} rows={14} value={f.values.body} onChange={(e: { target: HTMLTextAreaElement }) => f.set('body', e.target.value)} />
      </Field>
      <Field label="چه چیزی عوض شد؟"><Input value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
      <FormError message={f.errors.form} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>فرستادن برای تأیید</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
    </form>
  );
}

function Chip(props: { children?: React.ReactNode; onClick: () => void }) {
  return <button type="button" onClick={props.onClick} className="press min-h-11 rounded-ctl border border-line bg-surface px-3 text-sm">{props.children}</button>;
}

function Clauses(props: { lib: Library; onChange: () => void }) {
  const me = useMe();
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-3">
      {can(me, 'contracts.write') && !adding && <Button onClick={() => setAdding(true)}>بند تازه</Button>}
      {adding && <Card><ClauseEditor onClose={() => setAdding(false)} onDone={() => { setAdding(false); props.onChange(); }} /></Card>}
      <div className="grid gap-3 md:grid-cols-2">
        {props.lib.clauses.map((c) => <ClauseCard key={c.key} c={c} onChange={props.onChange} />)}
      </div>
    </div>
  );
}

/** The clause text with its numbers shown as highlighted values. */
function ClauseText(props: { c: Clause }) {
  const parts = props.c.body.split(/(\{\{[a-z][a-z_0-9]*\}\})/g);
  return (
    <p className="text-sm leading-7">
      {parts.map((p, i) => {
        const m = /^\{\{([a-z][a-z_0-9]*)\}\}$/.exec(p);
        const v = m && props.c.params.find((x) => x.name === m[1]);
        return v ? <b key={i} className="rounded bg-brand-soft px-1 text-brand">{v.value}</b> : <span key={i}>{p}</span>;
      })}
    </p>
  );
}

function ClauseCard(props: { c: Library['clauses'][number]; onChange: () => void }) {
  const me = useMe();
  const [edit, setEdit] = useState(false);
  const c = props.c;
  const shown = c.pending ?? c.current;
  if (!shown) return null;
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h2 className="font-bold">{shown.title}</h2>
          <p className="text-xs text-muted">{shown.defaultOn ? 'در قرارداد تازه روشن است' : 'فقط وقتی انتخاب شود'}{c.current ? ` · نسخهٔ ${fa(c.current.version)}` : ''}</p>
        </div>
        {can(me, 'contracts.write') && !edit && <Button variant="ghost" onClick={() => setEdit(true)}>ویرایش</Button>}
      </div>
      {edit ? <ClauseEditor ckey={c.key} start={shown} onClose={() => setEdit(false)} onDone={() => { setEdit(false); props.onChange(); }} /> : <ClauseText c={shown} />}
      {c.pending && <Pending kind="clause" id={c.pending.id} mine={c.pending.mine} by={c.pendingBy} onChange={props.onChange} />}
    </Card>
  );
}

function ClauseEditor(props: { ckey?: string; start?: Clause; onClose: () => void; onDone: () => void }) {
  const f = useForm({ title: props.start?.title ?? '', body: props.start?.body ?? '', defaultOn: props.start?.defaultOn ?? false, note: '', params: props.start?.params ?? ([] as Param[]) });
  const ins = useInsertable(f.values.body, (v) => f.set('body', v));
  const named = [...new Set([...f.values.body.matchAll(/\{\{([a-z][a-z_0-9]*)\}\}/g)].map((m) => m[1]!))];
  const param = (name: string) => f.values.params.find((p) => p.name === name) ?? { name, label: '', value: '' };
  const setParam = (name: string, patch: Partial<Param>) => f.set('params', [...f.values.params.filter((p) => p.name !== name), { ...param(name), ...patch }]);
  const addNumber = () => { let n = 1; while (named.includes(`n${n}`)) n += 1; ins.insert(`{{n${n}}}`); };
  return (
    <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
      const body = { title: v.title, body: v.body, defaultOn: v.defaultOn, note: v.note, params: named.map(param) };
      if (props.ckey) await post('library.clauseVersion', { key: props.ckey }, body, key); else await post('library.clause', {}, body, key);
      props.onDone();
    })}>
      <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
      <Field label="متن" error={f.errors.body}>
        <textarea ref={ins.ref} className={areaCls} rows={5} value={f.values.body} onChange={(e: { target: HTMLTextAreaElement }) => f.set('body', e.target.value)} />
      </Field>
      <Chip onClick={addNumber}>+ عدد قابل تغییر در متن</Chip>
      {named.map((n) => (
        <div key={n} className="grid grid-cols-2 gap-2">
          <Field label={`نام «${n}»`}><Input value={param(n).label} onChange={(v) => setParam(n, { label: v })} placeholder="مثل: درصد" /></Field>
          <Field label="مقدار پیش‌فرض" error={f.errors.params}><Input value={param(n).value} onChange={(v) => setParam(n, { value: v })} /></Field>
        </div>
      ))}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.values.defaultOn} onChange={() => f.set('defaultOn', !f.values.defaultOn)} />در قرارداد تازه روشن باشد</label>
      <Field label="چه چیزی عوض شد؟"><Input value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
      <FormError message={f.errors.form} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>فرستادن برای تأیید</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
    </form>
  );
}
