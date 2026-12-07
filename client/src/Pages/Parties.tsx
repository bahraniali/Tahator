/**
 * Parties (builders, suppliers, service providers, landowners, investors, buyers): list, add, and one party's page with
 * its qualification score, its cases and its files.
 *
 * Rules: sealed fields (national id, bank account) show only «ثبت شده» until someone with the right role taps «نمایش», which is audited;
 * the national id is checked for a valid check digit before saving.
 * Never: shows a sealed value in a list.
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Link, navigate } from '../lib/router.tsx';
import { Badge, Button, Card, DataList, Dialog, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, Textarea, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { PARTY_ROLE_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import { Files } from '../Components/Files.tsx';

interface Party { id: number; kind: string; name: string; phone: string | null; city: string | null; notes: string | null; isPlatform: boolean; roles: string[]; hasNationalId: boolean; hasBankAccount: boolean }
interface Score { score: number; tier: string; limitRials: number; validUntil: string; axes: Record<string, number>; penalty: number }
interface PartyFull extends Party { score: Score | null; cases: { id: number; number: string; title: string; side: string; status: string }[]; hasPortalUser: boolean }

export function Parties() {
  const me = useMe();
  const [role, setRole] = useState('');
  const [text, setText] = useState('');
  const q = useLoad(() => get<Party[]>('parties.list', { role: role || undefined, q: text || undefined }), [role, text]);
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PageHeader title="طرف‌ها" subtitle="سازنده‌ها، تأمین‌کننده‌ها، پیمانکاران خدمات، مالکان، سرمایه‌گذاران و خریداران."
        actions={can(me, 'parties.write') ? <Button onClick={() => setOpen(true)}>طرف تازه</Button> : undefined} />
      <div className="mb-3 grid gap-2 md:grid-cols-2">
        <Input value={text} onChange={setText} placeholder="جستجوی نام" />
        <Select value={role} onChange={setRole} placeholder="همه نقش‌ها" options={Object.entries(PARTY_ROLE_LABEL).map(([value, label]) => ({ value, label }))} />
      </div>
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.loading && !q.data && <Skeleton />}
      {q.data && (
        <DataList rows={q.data.filter((p) => !p.isPlatform)} rowKey={(p) => p.id} onRow={(p) => navigate(`/parties/${p.id}`)}
          empty={<Empty title="هنوز طرفی ثبت نشده" text="اولین سازنده یا تأمین‌کننده را با «طرف تازه» ثبت کنید." />}
          columns={[
            { label: 'نام', primary: true, cell: (p) => p.name },
            { label: 'نقش', cell: (p) => p.roles.map((r) => PARTY_ROLE_LABEL[r] ?? r).join('، ') },
            { label: 'شهر', cell: (p) => p.city ?? '—' },
            { label: 'شناسه ملی', cell: (p) => (p.hasNationalId ? 'ثبت شده' : '—') },
          ]} />
      )}
      <NewParty open={open} onClose={() => setOpen(false)} onDone={(id) => navigate(`/parties/${id}`)} />
    </div>
  );
}

function NewParty(props: { open: boolean; onClose: () => void; onDone: (id: number) => void }) {
  const f = useForm({ kind: 'company', name: '', nationalId: '', phone: '', bankAccount: '', city: '', notes: '', roles: [] as string[] });
  const toggle = (r: string) => f.set('roles', f.values.roles.includes(r) ? f.values.roles.filter((x) => x !== r) : [...f.values.roles, r]);
  return (
    <Dialog open={props.open} onClose={props.onClose} title="طرف تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { const r = await post<{ id: number }>('parties.create', {}, v, key); props.onDone(r.id); })}>
        <Field label="حقیقی یا حقوقی"><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={[{ value: 'company', label: 'شرکت (حقوقی)' }, { value: 'person', label: 'شخص (حقیقی)' }]} /></Field>
        <Field label="نام" error={f.errors.name}><Input value={f.values.name} onChange={(v) => f.set('name', v)} /></Field>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">نقش‌ها</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries(PARTY_ROLE_LABEL).map(([r, label]) => (
              <label key={r} className="flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm">
                <input type="checkbox" checked={f.values.roles.includes(r)} onChange={() => toggle(r)} />{label}
              </label>
            ))}
          </div>
          {f.errors.roles && <p className="mt-1 text-sm text-bad">{f.errors.roles}</p>}
        </fieldset>
        <Field label={f.values.kind === 'person' ? 'کد ملی' : 'شناسه ملی'} error={f.errors.nationalId} hint="رمزنگاری می‌شود و در فهرست‌ها دیده نمی‌شود."><Input value={f.values.nationalId} onChange={(v) => f.set('nationalId', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="تلفن" error={f.errors.phone}><Input value={f.values.phone} onChange={(v) => f.set('phone', v)} inputMode="tel" dir="ltr" /></Field>
        <Field label="شماره شبا" error={f.errors.bankAccount} hint="رمزنگاری می‌شود."><Input value={f.values.bankAccount} onChange={(v) => f.set('bankAccount', v)} dir="ltr" /></Field>
        <Field label="شهر"><Input value={f.values.city} onChange={(v) => f.set('city', v)} /></Field>
        <Field label="یادداشت"><Textarea value={f.values.notes} onChange={(v) => f.set('notes', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}

const AXES: { key: string; label: string }[] = [
  { key: 'legal', label: 'مدارک و وضعیت حقوقی' }, { key: 'financial', label: 'توان مالی و چک برگشتی' }, { key: 'technical', label: 'توان فنی و ظرفیت' },
  { key: 'history', label: 'سابقه کار و تحویل' }, { key: 'project', label: 'وضعیت پروژه و پروانه' },
];

export function PartyShow(props: { id: number }) {
  const me = useMe();
  const q = useLoad(() => get<PartyFull>('parties.show', { id: props.id }), [props.id]);
  const [revealed, setRevealed] = useState<Record<string, string | null>>({});
  const [scoreOpen, setScoreOpen] = useState(false);
  const [portalOpen, setPortalOpen] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const p = q.data;
  const reveal = async (field: string) => {
    const r = await post<{ value: string | null }>('parties.reveal', { id: p.id }, { field });
    setRevealed((x) => ({ ...x, [field]: r.value }));
  };
  return (
    <div className="space-y-4">
      <PageHeader title={p.name} subtitle={p.roles.map((r) => PARTY_ROLE_LABEL[r] ?? r).join('، ')} actions={<Link to="/parties" className="text-sm text-brand">همه طرف‌ها</Link>} />
      <Card title="مشخصات">
        <dl className="grid gap-2 text-sm md:grid-cols-2">
          <div><dt className="text-muted">تلفن</dt><dd className="num">{p.phone ?? '—'}</dd></div>
          <div><dt className="text-muted">شهر</dt><dd>{p.city ?? '—'}</dd></div>
          <div><dt className="text-muted">شناسه ملی</dt><dd>{revealed.nationalId !== undefined ? <span className="num">{revealed.nationalId ?? '—'}</span> : p.hasNationalId ? <>ثبت شده {can(me, 'sealed.read') && <button className="ms-2 text-brand underline" onClick={() => reveal('nationalId')}>نمایش</button>}</> : '—'}</dd></div>
          <div><dt className="text-muted">شبا</dt><dd>{revealed.bankAccount !== undefined ? <span className="num">{revealed.bankAccount ?? '—'}</span> : p.hasBankAccount ? <>ثبت شده {can(me, 'sealed.read') && <button className="ms-2 text-brand underline" onClick={() => reveal('bankAccount')}>نمایش</button>}</> : '—'}</dd></div>
        </dl>
        {p.notes && <p className="mt-2 text-sm">{p.notes}</p>}
        {can(me, 'parties.write') && !p.hasPortalUser && <Button variant="secondary" className="mt-3" onClick={() => setPortalOpen(true)}>ساخت دسترسی درگاه برای این طرف</Button>}
        {p.hasPortalUser && <p className="mt-3 text-sm text-ok">این طرف به درگاه دسترسی دارد.</p>}
      </Card>
      <Card title="اعتبارسنجی" actions={can(me, 'qualification.write') ? <Button variant="secondary" onClick={() => setScoreOpen(true)}>ثبت امتیاز تازه</Button> : undefined}>
        {p.score ? (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={p.score.tier === 'A' ? 'ok' : p.score.tier === 'B' ? 'brand' : p.score.tier === 'C' ? 'warn' : 'bad'}>رتبه {p.score.tier}</Badge>
              <span>امتیاز {p.score.score.toLocaleString('fa-IR')} از ۱۰۰</span>
              {p.score.penalty > 0 && <span className="text-bad">(کسر {p.score.penalty.toLocaleString('fa-IR')} به خاطر تخلف)</span>}
            </div>
            <p>سقف معامله: <Money rials={p.score.limitRials} /></p>
            <p className={p.score.validUntil < new Date().toISOString().slice(0, 10) ? 'text-bad' : 'text-muted'}>اعتبار تا {showDay(p.score.validUntil)}</p>
            <ul className="grid gap-1 md:grid-cols-2">{AXES.map((a) => <li key={a.key} className="flex justify-between"><span className="text-muted">{a.label}</span><span>{(p.score!.axes[a.key] ?? 0).toLocaleString('fa-IR')}</span></li>)}</ul>
          </div>
        ) : <p className="text-sm text-muted">هنوز اعتبارسنجی نشده است. تا رتبه نگیرد، پرونده‌اش از مرحله اعتبارسنجی رد نمی‌شود.</p>}
      </Card>
      <Card title="پرونده‌ها">
        {p.cases.length === 0 ? <p className="text-sm text-muted">در پرونده‌ای نیست.</p> : (
          <ul className="space-y-1 text-sm">{p.cases.map((c) => <li key={`${c.id}-${c.side}`}><Link to={`/cases/${c.id}`} className="text-brand">{c.number} — {c.title}</Link></li>)}</ul>
        )}
      </Card>
      <Files ownerType="party" ownerId={p.id} title="مدارک طرف" />
      <ScoreDialog open={scoreOpen} partyId={p.id} onClose={() => setScoreOpen(false)} onDone={() => { setScoreOpen(false); q.reload(); }} />
      <PortalUserDialog open={portalOpen} party={p} onClose={() => setPortalOpen(false)} onDone={() => { setPortalOpen(false); q.reload(); }} />
    </div>
  );
}

function ScoreDialog(props: { open: boolean; partyId: number; onClose: () => void; onDone: () => void }) {
  const f = useForm({ legal: '', financial: '', technical: '', history: '', project: '', limitRials: null as number | null, note: '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="امتیاز اعتبارسنجی">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('parties.score', { id: props.partyId }, { axes: Object.fromEntries(AXES.map((a) => [a.key, Number(v[a.key as 'legal'] || 0)])), limitRials: v.limitRials ?? undefined, note: v.note }, key);
        props.onDone();
      })}>
        <p className="text-sm text-muted">هر محور از ۰ تا ۲۰. جمع، امتیاز از ۱۰۰ است؛ رتبه و سقف پیشنهادی خودکار حساب می‌شود.</p>
        {AXES.map((a) => (
          <Field key={a.key} label={a.label} error={f.errors[a.key]}><Input value={String(f.values[a.key as 'legal'])} onChange={(v) => f.set(a.key as 'legal', v)} inputMode="numeric" dir="ltr" /></Field>
        ))}
        <Field label="سقف معامله (اختیاری؛ خالی = پیشنهاد سامانه)" error={f.errors.limitRials}><MoneyInput rials={f.values.limitRials} onChange={(v) => f.set('limitRials', v)} /></Field>
        <Field label="یادداشت"><Textarea value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}

function PortalUserDialog(props: { open: boolean; party: Party; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const f = useForm({ username: '', displayName: props.party.name, password: '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="دسترسی درگاه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('parties.portalUser', { id: props.party.id }, v, key); toast({ tone: 'ok', text: 'دسترسی ساخته شد. نام کاربری و رمز را حضوری یا تلفنی بدهید.' }); props.onDone(); })}>
        <Field label="نام کاربری" error={f.errors.username}><Input value={f.values.username} onChange={(v) => f.set('username', v)} dir="ltr" autoComplete="off" /></Field>
        <Field label="نام نمایشی" error={f.errors.displayName}><Input value={f.values.displayName} onChange={(v) => f.set('displayName', v)} /></Field>
        <Field label="رمز اولیه (دست‌کم ۱۰ نویسه)" error={f.errors.password}><Input type="password" value={f.values.password} onChange={(v) => f.set('password', v)} dir="ltr" autoComplete="new-password" /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ساختن</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}
