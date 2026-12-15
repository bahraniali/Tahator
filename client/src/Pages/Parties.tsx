/**
 * Parties (builders, suppliers, service providers, landowners, investors, buyers, referrers): list, add, and one party's page with
 * its profile (address, manager, activity, contact people, who introduced it), its score for its role, its cases and its files.
 *
 * Rules: sealed fields (national id, bank account) show only «ثبت شده» until someone with the right role taps «نمایش», which is audited;
 * the national id is checked for a valid check digit before saving.
 * Never: shows a sealed value in a list.
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { MandateCard } from '../Components/Mandate.tsx';
import { SupplierCatalog } from '../Components/SupplierCatalog.tsx';
import { DeletedHistory, ScopeCard, type DeletedLine, type Scope } from '../Components/PartyScope.tsx';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Card, DataList, Dialog, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, StatusPill, Textarea, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { can, useMe } from '../main.tsx';
import { AXIS_LABEL, NAV_LABEL, PARTY_ROLE_LABEL, SCORE_ROLE_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import { Files } from '../Components/Files.tsx';
import { NewParty, PartyPicker } from '../Components/QuickCreate.tsx';
import { usePageData, useQueryState } from '../lib/page.ts';

interface Party {
  id: number; kind: string; name: string; phone: string | null; city: string | null; notes: string | null; isPlatform: boolean; roles: string[]; hasNationalId: boolean; hasBankAccount: boolean;
  address: string | null; managerName: string | null; managerPhone: string | null; activity: string | null; referrerPartyId: number | null; commissionBp: number | null;
}
interface Score { role: string | null; score: number; tier: string; limitRials: number; validUntil: string; axes: Record<string, number>; penalty: number }
interface Contact { id: number; name: string; job: string | null; phone: string | null }
interface PartyFull extends Party {
  score: Score | null; cases: { id: number; number: string; title: string; side: string; status: string }[]; hasPortalUser: boolean;
  contacts: Contact[]; referrerName: string | null; referrals: { id: number; name: string }[]; scoreAxes: Record<string, string[]>; defaultScoreRole: string; accountOwner: { id: number; name: string } | null;
  scope: Scope; deleted: DeletedLine[];
}

export function Parties(props: { role: string; q: string }) {
  const me = useMe();
  const [role, setRole] = useQueryState('role', props.role);
  const [text, setText] = useQueryState('q', props.q);
  const q = usePageData<Party[]>();
  const [open, setOpen] = useState(useQuery('new') === '1');
  return (
    <div>
      <PageHeader title={NAV_LABEL.parties}
        actions={can(me, 'parties.write') ? <Button onClick={() => setOpen(true)}>طرف تازه</Button> : undefined} />
      <div className="mb-3 grid gap-2 md:grid-cols-2">
        <Input value={text} onChange={setText} placeholder="جستجو" />
        <Select value={role} onChange={setRole} placeholder="همه نقش‌ها" options={Object.entries(PARTY_ROLE_LABEL).map(([value, label]) => ({ value, label }))} />
      </div>
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.loading && !q.data && <Skeleton />}
      {q.data && (
        <DataList rows={q.data.filter((p) => !p.isPlatform)} rowKey={(p) => p.id} onRow={(p) => navigate(`/parties/${p.id}`)}
          empty={<Empty icon="parties" title={text || role ? 'طرفی با این جستجو پیدا نشد' : 'هنوز طرفی ثبت نشده'} action={can(me, 'parties.write') ? <Button icon="add" onClick={() => setOpen(true)}>افزودن طرف</Button> : undefined} />}
          columns={[
            { label: 'نام', primary: true, cell: (p) => p.name },
            { label: 'نقش', cell: (p) => p.roles.map((r) => PARTY_ROLE_LABEL[r] ?? r).join('، ') },
            { label: 'شهر', cell: (p) => p.city ?? '—' },
            { label: 'شناسه ملی', cell: (p) => (p.hasNationalId ? <span className="inline-flex items-center gap-1"><Icon of="locked" size="badge" />ثبت شده</span> : '—') },
          ]} />
      )}
      <NewParty open={open} onClose={() => setOpen(false)} onDone={(id) => navigate(`/parties/${id}`)} />
    </div>
  );
}

export function PartyShow(props: { id: number }) {
  const me = useMe();
  const q = usePageData<PartyFull>();
  const [revealed, setRevealed] = useState<Record<string, string | null>>({});
  const [scoreOpen, setScoreOpen] = useState(false);
  const [portalOpen, setPortalOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const toast = useToast();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const p = q.data;
  const reveal = async (field: string) => {
    const r = await post<{ value: string | null }>('parties.reveal', { id: p.id }, { field });
    setRevealed((x) => ({ ...x, [field]: r.value }));
  };
  return (
    <div className="space-y-4">
      <PageHeader title={p.name} subtitle={p.roles.map((r) => PARTY_ROLE_LABEL[r] ?? r).join('، ')} actions={<Link to="/parties" className="flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="parties" size="badge" />{NAV_LABEL.parties}</Link>} />
      <Card title="مشخصات" actions={can(me, 'parties.write') ? <Button variant="secondary" onClick={() => setProfileOpen(true)}>{UI_LABEL.edit}</Button> : undefined}>
        <dl className="grid gap-2 text-sm md:grid-cols-2">
          <div><dt className="text-muted">تلفن</dt><dd className="num">{p.phone ?? '—'}</dd></div>
          <div><dt className="text-muted">شهر</dt><dd>{p.city ?? '—'}</dd></div>
          <div className="md:col-span-2"><dt className="text-muted">نشانی</dt><dd>{p.address ?? '—'}</dd></div>
          <div><dt className="text-muted">مدیر</dt><dd>{p.managerName ?? '—'}{p.managerPhone && <bdi className="num ms-2">{p.managerPhone}</bdi>}</dd></div>
          <div><dt className="text-muted">زمینهٔ کار</dt><dd>{p.activity ?? '—'}</dd></div>
          <div><dt className="text-muted">{PARTY_ROLE_LABEL.referrer}</dt><dd>{p.referrerPartyId ? <Link to={`/parties/${p.referrerPartyId}`} className="text-brand">{p.referrerName}</Link> : '—'}</dd></div>
          {p.roles.includes('referrer') && <div><dt className="text-muted">کمیسیون</dt><dd className="num">{p.commissionBp != null ? `${(p.commissionBp / 100).toLocaleString('fa-IR')}٪` : '—'}</dd></div>}
          <div><dt className="text-muted">شناسه ملی</dt><dd>{revealed.nationalId !== undefined ? <span className="num">{revealed.nationalId ?? '—'}</span> : p.hasNationalId ? <><Icon of="locked" size="badge" className="inline" /> ثبت شده {can(me, 'sealed.read') && <button className="ms-2 min-h-11 text-brand underline" onClick={() => reveal('nationalId')}>نمایش</button>}</> : '—'}</dd></div>
          <div><dt className="text-muted">شبا</dt><dd>{revealed.bankAccount !== undefined ? <span className="num">{revealed.bankAccount ?? '—'}</span> : p.hasBankAccount ? <><Icon of="locked" size="badge" className="inline" /> ثبت شده {can(me, 'sealed.read') && <button className="ms-2 min-h-11 text-brand underline" onClick={() => reveal('bankAccount')}>نمایش</button>}</> : '—'}</dd></div>
        </dl>
        {p.notes && <p className="mt-2 text-sm">{p.notes}</p>}
        {can(me, 'parties.write') && !p.hasPortalUser && <Button variant="secondary" className="mt-3" onClick={() => setPortalOpen(true)}>دسترسی درگاه</Button>}
        {p.hasPortalUser && <p className="mt-3"><StatusPill status="done" label="دسترسی درگاه دارد" /></p>}
      </Card>
      <Card title="افراد" actions={can(me, 'parties.write') ? <Button variant="secondary" onClick={() => setContactOpen(true)}>فرد تازه</Button> : undefined}>
        {p.contacts.length === 0 ? <p className="text-sm text-muted">کسی ثبت نشده</p> : (
          <ul className="divide-y divide-line text-sm">{p.contacts.map((c) => (
            <li key={c.id} className="flex min-h-11 items-center justify-between gap-2">
              <span>{c.name}{c.job && <span className="text-muted"> · {c.job}</span>}</span>
              <span className="flex items-center gap-2">
                {c.phone && <a href={`tel:${c.phone}`} className="num flex min-h-11 items-center text-brand" dir="ltr">{c.phone}</a>}
                {can(me, 'parties.write') && <button className="min-h-11 px-2 text-muted" aria-label="برداشتن" onClick={async () => {
                  await post('parties.contactRemove', { id: c.id }, {}); q.reload();
                  toast({ tone: 'ok', text: 'برداشته شد', undo: async () => { await post('parties.contactAdd', { id: p.id }, { name: c.name, job: c.job ?? undefined, phone: c.phone ?? undefined }); q.reload(); } });
                }}><Icon of="close" size="badge" /></button>}
              </span>
            </li>))}</ul>
        )}
      </Card>
      {p.roles.includes('referrer') && (
        <Card title="معرفی‌شده‌ها">
          {p.referrals.length === 0 ? <p className="text-sm text-muted">هنوز کسی را معرفی نکرده</p> : (
            <ul className="space-y-1 text-sm">{p.referrals.map((r) => <li key={r.id}><Link to={`/parties/${r.id}`} className="flex min-h-11 items-center text-brand">{r.name}</Link></li>)}</ul>
          )}
        </Card>
      )}
      <Card title="اعتبارسنجی" actions={can(me, 'qualification.write') ? <Button variant="secondary" onClick={() => setScoreOpen(true)}>امتیاز تازه</Button> : undefined}>
        {p.score ? (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={p.score.tier === 'A' ? 'ok' : p.score.tier === 'B' ? 'brand' : p.score.tier === 'C' ? 'warn' : 'bad'}><Icon of="tier" size="badge" />رتبه {p.score.tier}</Badge>
              <span>امتیاز {p.score.score.toLocaleString('fa-IR')}/۱۰۰</span>
              {p.score.role && <span className="text-muted">{SCORE_ROLE_LABEL[p.score.role]}</span>}
              {p.score.penalty > 0 && <span className="text-bad">(−{p.score.penalty.toLocaleString('fa-IR')} تخلف)</span>}
            </div>
            <p>سقف معامله: <Money rials={p.score.limitRials} /></p>
            <p className={`flex items-center gap-1 ${p.score.validUntil < new Date().toISOString().slice(0, 10) ? 'text-bad' : 'text-muted'}`}><Icon of="due" size="badge" />اعتبار تا {showDay(p.score.validUntil)}</p>
            <ul className="grid gap-1 md:grid-cols-2">{Object.keys(p.score.axes).map((a) => <li key={a} className="flex justify-between"><span className="text-muted">{AXIS_LABEL[a] ?? a}</span><span>{(p.score!.axes[a] ?? 0).toLocaleString('fa-IR')}</span></li>)}</ul>
          </div>
        ) : <p className="flex items-center gap-1 text-sm text-warn"><Icon of="warning" size="badge" />بدون رتبه؛ پرونده از اعتبارسنجی رد نمی‌شود.</p>}
      </Card>
      <AccountOwner partyId={p.id} owner={p.accountOwner} onDone={q.reload} />
      {p.roles.includes('builder') && <MandateCard partyId={p.id} side="builder" />}
      {!p.roles.includes('builder') && (p.roles.includes('supplier') || p.roles.includes('service_provider')) && <MandateCard partyId={p.id} side="supplier" />}
      {(p.roles.includes('supplier') || p.roles.includes('service_provider')) && <ScopeCard partyId={p.id} scope={p.scope} canEdit={can(me, 'parties.write')} onDone={q.reload} />}
      {(p.roles.includes('supplier') || p.roles.includes('service_provider')) && <SupplierCatalog partyId={p.id} />}
      {p.roles.includes('builder') && <Link to={`/needs?builderPartyId=${p.id}`} className="flex min-h-11 items-center text-sm text-brand">نیازهای این سازنده</Link>}
      <Card title={NAV_LABEL.cases}>
        {p.cases.length === 0 ? <p className="text-sm text-muted">توافقی نیست</p> : (
          <ul className="space-y-1 text-sm">{p.cases.map((c) => <li key={`${c.id}-${c.side}`}><Link to={`/agreements/${c.id}`} className="flex min-h-11 items-center text-brand"><bdi className="num">{c.number}</bdi>&nbsp;· {c.title}</Link></li>)}</ul>
        )}
      </Card>
      <Files ownerType="party" ownerId={p.id} title="مدارک" />
      <DeletedHistory lines={p.deleted} />
      <ProfileDialog open={profileOpen} party={p} onClose={() => setProfileOpen(false)} onDone={() => { setProfileOpen(false); q.reload(); }} />
      <ContactDialog open={contactOpen} partyId={p.id} onClose={() => setContactOpen(false)} onDone={() => { setContactOpen(false); q.reload(); }} />
      <ScoreDialog open={scoreOpen} partyId={p.id} axesOf={p.scoreAxes} defaultRole={p.defaultScoreRole} onClose={() => setScoreOpen(false)} onDone={() => { setScoreOpen(false); q.reload(); }} />
      <PortalUserDialog open={portalOpen} party={p} onClose={() => setPortalOpen(false)} onDone={() => { setPortalOpen(false); q.reload(); }} />
    </div>
  );
}

function ScoreDialog(props: { open: boolean; partyId: number; axesOf: Record<string, string[]>; defaultRole: string; onClose: () => void; onDone: () => void }) {
  const f = useForm({ role: props.defaultRole, axes: {} as Record<string, string>, limitRials: null as number | null, note: '' });
  const axes = props.axesOf[f.values.role] ?? [];
  return (
    <Dialog open={props.open} onClose={props.onClose} title="امتیاز تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('parties.score', { id: props.partyId }, { role: v.role, axes: Object.fromEntries(axes.map((a) => [a, Number(v.axes[a] || 0)])), limitRials: v.limitRials ?? undefined, note: v.note }, key);
        props.onDone();
      })}>
        <Field label="امتیاز برای"><Select value={f.values.role} onChange={(v) => f.set('role', v)} options={Object.keys(props.axesOf).map((r) => ({ value: r, label: SCORE_ROLE_LABEL[r] ?? r }))} /></Field>
        <p className="text-sm text-muted">هر محور ۰ تا ۲۰</p>
        {axes.map((a) => (
          <Field key={a} label={AXIS_LABEL[a] ?? a} error={f.errors[a]}><Input value={f.values.axes[a] ?? ''} onChange={(x) => f.set('axes', { ...f.values.axes, [a]: x })} inputMode="numeric" dir="ltr" /></Field>
        ))}
        <Field label="سقف معامله" hint="خالی = پیشنهاد سامانه" error={f.errors.limitRials}><MoneyInput rials={f.values.limitRials} onChange={(v) => f.set('limitRials', v)} /></Field>
        <Field label="یادداشت"><Textarea value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function ProfileDialog(props: { open: boolean; party: Party; onClose: () => void; onDone: () => void }) {
  const p = props.party;
  const f = useForm({ phone: p.phone ?? '', city: p.city ?? '', address: p.address ?? '', managerName: p.managerName ?? '', managerPhone: p.managerPhone ?? '', activity: p.activity ?? '',
    referrerPartyId: p.referrerPartyId ? String(p.referrerPartyId) : '', commissionPct: p.commissionBp != null ? String(p.commissionBp / 100) : '', notes: p.notes ?? '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="مشخصات">
      <form className="space-y-3" onSubmit={f.submit(async ({ commissionPct, referrerPartyId, ...v }, key) => {
        await post('parties.profile', { id: p.id }, { ...v, referrerPartyId: referrerPartyId ? Number(referrerPartyId) : undefined, commissionBp: commissionPct ? Math.round(Number(commissionPct) * 100) : undefined }, key);
        props.onDone();
      })}>
        <Field label="تلفن" error={f.errors.phone}><Input value={f.values.phone} onChange={(v) => f.set('phone', v)} inputMode="tel" dir="ltr" /></Field>
        <Field label="شهر"><Input value={f.values.city} onChange={(v) => f.set('city', v)} /></Field>
        <Field label="نشانی"><Input id="pp-address" value={f.values.address} onChange={(v) => f.set('address', v)} /></Field>
        <Field label="نام مدیر"><Input value={f.values.managerName} onChange={(v) => f.set('managerName', v)} /></Field>
        <Field label="تلفن مدیر"><Input value={f.values.managerPhone} onChange={(v) => f.set('managerPhone', v)} inputMode="tel" dir="ltr" /></Field>
        <Field label="زمینهٔ کار" hint="مثلاً «میلگرد و تیرآهن» یا «ساخت مسکونی در غرب تهران»"><Input value={f.values.activity} onChange={(v) => f.set('activity', v)} /></Field>
        <Field label={PARTY_ROLE_LABEL.referrer} error={f.errors.referrerPartyId}><PartyPicker active={props.open} roles={['referrer']} exclude={[p.id]} placeholder="بدون معرف" value={f.values.referrerPartyId} onChange={(v) => f.set('referrerPartyId', v)} /></Field>
        {p.roles.includes('referrer') && <Field label="کمیسیون (٪)" error={f.errors.commissionBp}><Input value={f.values.commissionPct} onChange={(v) => f.set('commissionPct', v)} inputMode="decimal" dir="ltr" /></Field>}
        <Field label="یادداشت"><Textarea value={f.values.notes} onChange={(v) => f.set('notes', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function ContactDialog(props: { open: boolean; partyId: number; onClose: () => void; onDone: () => void }) {
  const blank = { name: '', job: '', phone: '' };
  const f = useForm(blank);
  return (
    <Dialog open={props.open} onClose={props.onClose} title="فرد تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('parties.contactAdd', { id: props.partyId }, v, key); f.setValues(blank); props.onDone(); })}>
        <Field label="نام" error={f.errors.name}><Input id="pc-name" value={f.values.name} onChange={(v) => f.set('name', v)} /></Field>
        <Field label="سمت"><Input value={f.values.job} onChange={(v) => f.set('job', v)} /></Field>
        <Field label="تلفن"><Input value={f.values.phone} onChange={(v) => f.set('phone', v)} inputMode="tel" dir="ltr" /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function PortalUserDialog(props: { open: boolean; party: Party; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const f = useForm({ username: '', displayName: props.party.name, password: '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="دسترسی درگاه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('parties.portalUser', { id: props.party.id }, v, key); toast({ tone: 'ok', text: 'ساخته شد؛ رمز را حضوری یا تلفنی بدهید.' }); props.onDone(); })}>
        <Field label="نام کاربری" error={f.errors.username}><Input value={f.values.username} onChange={(v) => f.set('username', v)} dir="ltr" autoComplete="off" /></Field>
        <Field label="نام نمایشی" error={f.errors.displayName}><Input value={f.values.displayName} onChange={(v) => f.set('displayName', v)} /></Field>
        <Field label="رمز" hint="دست‌کم ۱۰ نویسه" error={f.errors.password}><Input type="password" value={f.values.password} onChange={(v) => f.set('password', v)} dir="ltr" autoComplete="new-password" /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ساختن</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

/** «مسئول حساب»: the colleague who looks after this party; its new needs go to them (0037). */
function AccountOwner(props: { partyId: number; owner: { id: number; name: string } | null; onDone: () => void }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const people = useLoad(() => (open ? get<{ id: number; name: string }[]>('todos.people') : Promise.resolve([])), [open]);
  const [pick, setPick] = useState('');
  return (
    <Card title="مسئول حساب" actions={can(me, 'parties.write') && !open ? <Button variant="secondary" onClick={() => setOpen(true)}>{props.owner ? UI_LABEL.edit : 'تعیین'}</Button> : undefined}>
      {!open && <p className="text-sm">{props.owner ? props.owner.name : <span className="text-muted">تعیین نشده؛ نیاز تازه به کسی می‌رسد که آن را ثبت کند.</span>}</p>}
      {open && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-60 flex-1"><Field label="همکار"><Select value={pick || String(props.owner?.id ?? '')} onChange={setPick} options={(people.data ?? []).map((x) => ({ value: String(x.id), label: x.name }))} placeholder="انتخاب کنید" /></Field></div>
          <Button onClick={async () => { await post('parties.accountOwner', { id: props.partyId }, { userId: Number(pick) || undefined }); setOpen(false); props.onDone(); }}>{UI_LABEL.save}</Button>
          <Button variant="secondary" onClick={() => setOpen(false)}>{UI_LABEL.close}</Button>
        </div>
      )}
    </Card>
  );
}
