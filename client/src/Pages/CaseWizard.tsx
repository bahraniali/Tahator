/**
 * «پروندهٔ تازه» in three steps on the phone (decision 0036): 1) the builder and the project, 2) the need cards as tabs
 * [نیاز ۱] [نیاز ۲] [+], 3) the documents (deed, permit, id card); then one tap builds the case with all of it.
 *
 * Rules: the builder's projects come first and a builder with one project gets it chosen; every card needs a title;
 *        documents are optional here and a missing one stays visible on the case; a deed or permit is kept on the project,
 *        an id card on the builder, so the next case finds them; the unfinished guide (without files) is kept on this device.
 * Never: builds a case before the last step; keeps a file anywhere but the server; asks for a counterparty (the cards find them).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { get, post, postFile } from '../lib/api.ts';
import { navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Card, cx, Field, FormError, Input, PageHeader, Segmented, useLoad, useToast } from '../Components/ui.tsx';
import { emptyNeed, ExpertsPicker, needBody, NeedFields, type NeedForm } from '../Components/RequestParts.tsx';
import { PartyPicker, ProjectPicker } from '../Components/QuickCreate.tsx';
import { Icon } from '../lib/icons.tsx';
import { BOARD_KIND_LABEL, CASE_DOCUMENTS, UI_LABEL } from '../../../shared/glossary.ts';

type Kind = 'barter' | 'purchase';
interface Draft { kind: Kind; partyId: string; projectId: string; experts: number[]; needs: NeedForm[]; title: string }
const KEY = 'tahator.caseWizard';
const STEPS = ['سازنده و پروژه', 'نیازها', 'مدارک'];
const fa = (n: number) => n.toLocaleString('fa-IR');
const blank = (kind: Kind): Draft => ({ kind, partyId: '', projectId: '', experts: [], needs: [emptyNeed(kind === 'purchase' ? 'cash' : 'barter')], title: '' });

export function CaseWizard() {
  const asked = useQuery('kind') === 'purchase' ? 'purchase' : 'barter';
  const [d, setD] = useState<Draft>(() => {
    try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Draft | null; return s && s.kind === asked && s.needs?.length ? s : blank(asked); } catch { return blank(asked); }
  });
  const [step, setStep] = useState(0);
  const [card, setCard] = useState(0);
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});
  const toast = useToast();
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(d)); }, [d]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const purchase = d.kind === 'purchase';
  const projects = useLoad(() => get<{ id: number; name: string; builderPartyId: number }[]>('projects.list'), []);
  const mine = useMemo(() => (projects.data ?? []).filter((p) => String(p.builderPartyId) === d.partyId), [projects.data, d.partyId]);
  // a builder with exactly one project gets it chosen
  useEffect(() => { if (!purchase && d.partyId && mine.length === 1 && !d.projectId) set('projectId', String(mine[0]!.id)); }, [d.partyId, mine.length]);
  const needs = d.needs;
  const setNeed = (i: number, n: NeedForm) => set('needs', needs.map((x, j) => (j === i ? n : x)));
  const addNeed = () => { set('needs', [...needs, emptyNeed(purchase ? 'cash' : 'barter')]); setCard(needs.length); };
  const removeNeed = (i: number) => {
    const gone = needs[i]!;
    set('needs', needs.filter((_, j) => j !== i));
    setCard(Math.max(0, Math.min(card, needs.length - 2)));
    toast({ tone: 'ok', text: `«${gone.title || `نیاز ${fa(i + 1)}`}» حذف شد.`, undo: () => setD((x) => ({ ...x, needs: [...x.needs.slice(0, i), gone, ...x.needs.slice(i)] })) });
  };
  const titled = needs.filter((n) => n.title.trim().length >= 2);
  const ready = [purchase || (!!d.partyId && !!d.projectId), titled.length > 0 && titled.length === needs.length, true];
  const docs = CASE_DOCUMENTS[d.kind] ?? [];

  const build = async () => {
    setBusy(true); setErr({});
    try {
      const r = await post<{ id: number }>('cases.create', {}, {
        kind: d.kind, title: d.title || undefined, projectId: d.projectId ? Number(d.projectId) : undefined,
        parties: d.partyId ? [{ partyId: Number(d.partyId), side: purchase ? 'buyer' : 'builder' }] : [],
        experts: d.experts, needs: needs.map(needBody),
      });
      localStorage.removeItem(KEY);
      const failed: string[] = [];
      for (const doc of docs) {
        const file = files[doc.kind];
        if (!file) continue;
        const owner = doc.owner === 'project' && d.projectId ? { ownerType: 'project', ownerId: Number(d.projectId) }
          : doc.owner === 'builder' && d.partyId ? { ownerType: 'party', ownerId: Number(d.partyId) } : { ownerType: 'case', ownerId: r.id };
        try { await postFile('documents.put', { ...owner, name: file.name, kind: doc.kind }, file); } catch { failed.push(doc.label); }
      }
      if (failed.length) toast({ tone: 'bad', text: `پرونده ساخته شد، اما ${failed.join('، ')} بالا نرفت؛ از برگهٔ «طرف‌ها و فایل» دوباره بگذارید.` });
      navigate(`/cases/${r.id}`);
    } catch (e) {
      const x = e as Error & { errors?: Record<string, string> };
      setErr({ ...(x.errors ?? {}), form: x.message });
      if (x.errors?.projectId || x.errors?.parties) setStep(0);
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <PageHeader title={purchase ? 'نیاز خرید تازه' : 'پروندهٔ تازه'} />
      <ol className="flex gap-1" aria-label="قدم‌ها">
        {STEPS.map((w, i) => (
          <li key={w} aria-current={i === step ? 'step' : undefined} className={cx('flex-1 rounded-full py-1 text-center text-xs font-bold', i === step ? 'bg-brand text-on-brand' : i < step ? 'bg-brand-soft text-brand' : 'bg-sunken text-muted')}>
            {fa(i + 1)}. {w}
          </li>
        ))}
      </ol>
      <Card>
        <div className="space-y-4">
          {step === 0 && <>
            <Segmented label="نوع پرونده" active={d.kind} options={(['barter', 'purchase'] as const).map((k) => ({ key: k, label: BOARD_KIND_LABEL[k]! }))}
              onChange={(k) => setD({ ...blank(k as Kind), partyId: d.partyId, projectId: d.projectId, experts: d.experts })} />
            <Field label={purchase ? 'درخواست‌دهنده (اختیاری)' : 'سازنده'} id="cw-party" error={err.parties}>
              <PartyPicker id="cw-party" roles={purchase ? undefined : ['builder']} placeholder={purchase ? 'ندارد' : undefined} value={d.partyId}
                onChange={(v) => setD((x) => ({ ...x, partyId: v, projectId: '' }))} />
            </Field>
            {!purchase && (
              <Field label="پروژه" id="cw-project" error={err.projectId} hint={d.partyId && !mine.length && projects.data ? 'این سازنده هنوز پروژه‌ای ندارد؛ «پروژه تازه» را بزنید.' : undefined}>
                <ProjectPicker id="cw-project" value={d.projectId} onChange={(v) => set('projectId', v)} onCreated={projects.reload} only={d.partyId ? mine.map((p) => p.id) : undefined} />
              </Field>
            )}
            <ExpertsPicker value={d.experts} onChange={(ids) => set('experts', ids)} error={err.experts} />
          </>}
          {step === 1 && <>
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="کارت‌های نیاز">
              {needs.map((n, i) => (
                <button key={i} type="button" role="tab" aria-selected={i === card} onClick={() => setCard(i)}
                  className={cx('press min-h-11 max-w-[10rem] truncate rounded-ctl border px-3 text-sm', i === card ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line bg-surface')}>
                  {n.title.trim() || `نیاز ${fa(i + 1)}`}
                </button>
              ))}
              <button type="button" onClick={addNeed} aria-label="نیاز تازه" className="press min-h-11 min-w-11 rounded-ctl border border-dashed border-brand px-3 text-brand"><Icon of="add" size="badge" /></button>
            </div>
            {needs[card] && <NeedFields full idPrefix={`cw-need-${card}`} value={needs[card]!} onChange={(n) => setNeed(card, n)} errors={card === 0 ? err : {}} />}
            {needs.length > 1 && <Button variant="ghost" onClick={() => removeNeed(card)}>حذف این نیاز</Button>}
            <p className="text-sm text-muted">{fa(titled.length)} کارت نیاز آماده است. هر کارت جدا استعلام، برنده و قرارداد می‌گیرد.</p>
          </>}
          {step === 2 && <>
            <p className="text-sm text-muted">عکس یا PDF هر مدرک را بگذارید. اگر الان ندارید رد شوید؛ روی پرونده «کم است» می‌ماند.</p>
            <ul className="space-y-2">{docs.map((doc) => <DocRow key={doc.kind} label={doc.label} file={files[doc.kind] ?? null} onPick={(f) => setFiles((x) => ({ ...x, [doc.kind]: f }))} />)}</ul>
            <Field label="عنوان پرونده (اختیاری)" id="cw-title" hint={purchase ? undefined : 'خالی بماند: «درخواست» و نام پروژه.'}><Input id="cw-title" value={d.title} onChange={(v) => set('title', v)} /></Field>
          </>}
          <FormError message={err.form} />
          <div className="flex gap-2">
            {step < 2 ? <Button onClick={() => setStep(step + 1)} disabled={!ready[step]}>بعدی</Button>
              : <Button busy={busy} onClick={() => void build()}>{purchase ? 'ثبت نیاز خرید' : 'ساختن پرونده'}</Button>}
            {step > 0 ? <Button variant="secondary" onClick={() => setStep(step - 1)}>{UI_LABEL.back}</Button>
              : <Button variant="secondary" onClick={() => navigate(`/board/${d.kind}`)}>{UI_LABEL.close}</Button>}
          </div>
          {step === 0 && (d.partyId || titled.length > 0) && <button type="button" className="min-h-11 text-sm text-muted underline" onClick={() => { setD(blank(d.kind)); setCard(0); localStorage.removeItem(KEY); }}>شروع از اول</button>}
        </div>
      </Card>
    </div>
  );
}

/** One document of the last step: its name, the picked file, and a button to pick or change it. */
function DocRow(props: { label: string; file: File | null; onPick: (f: File | null) => void }) {
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-surface p-3">
      <div className="min-w-0">
        <p className="font-medium">{props.label}</p>
        {props.file ? <p className="truncate text-xs text-ok"><Icon of="done" size="badge" />{props.file.name}</p> : <Badge tone="warn">هنوز نیست</Badge>}
      </div>
      <div className="flex gap-1">
        {props.file && <Button variant="ghost" onClick={() => props.onPick(null)}>{UI_LABEL.remove}</Button>}
        <Button variant="secondary" onClick={() => input.current?.click()}><Icon of="upload" />{props.file ? 'عوض کردن' : 'عکس یا فایل'}</Button>
      </div>
      <input ref={input} type="file" accept="image/*,application/pdf" className="hidden" aria-label={props.label}
        onChange={(e: { target: HTMLInputElement }) => { props.onPick(e.target.files?.[0] ?? null); e.target.value = ''; }} />
    </li>
  );
}
