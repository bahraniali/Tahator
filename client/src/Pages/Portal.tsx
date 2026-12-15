/**
 * The party portal (builder, supplier, investor, buyer): my cases and where they stand, what I must deliver (with «send proof»),
 * my shares and liquidity requests, price requests (supplier) and offers for my needs (builder), a new request, messages, and «download all my data».
 *
 * The first page leads with «قدم بعدی شما» (chosen on the server), then offers and agreements as cards with icons, my requests with
 * «ویرایش» while they are new, and shortcuts to my projects or catalog (owner 2026-12-15, decision 0048).
 * Rules: the server filters everything by my party; the case page shows stage names, my legs, the signed contract and my obligations;
 * a proof can be sent from the phone camera, offline too.
 * Never: shows staff tasks, other parties' terms or internal notes.
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Badge, Button, Card, cx, Empty, ErrorBox, Field, MetaRow, Money, PageHeader, Skeleton, StatusPill, Textarea, useToast, type StatusKey } from '../Components/ui.tsx';
import { Icon, type IconName } from '../lib/icons.tsx';
import { ObligationCard, type Obligation } from '../Components/Obligation.tsx';
import { HealthBar, type Health } from '../Components/Health.tsx';
import { OfferDialog } from '../Components/OfferDialog.tsx';
import { InlineReason } from '../Components/InlineReason.tsx';
import { AttachedFiles, AttachPicker, uploadAll } from '../Components/Attach.tsx';
import { Files } from '../Components/Files.tsx';
import { useMe } from '../main.tsx';
import { DIRECTION_LABEL, LEG_KIND_LABEL, LIQUIDITY_STATUS_LABEL, NAV_LABEL, NEXT_STEP_LABEL, PARTY_ROLE_LABEL, REQUEST_STATUS_LABEL, SHARE_STATUS_LABEL, SIDE_LABEL, UI_LABEL, ASSET_KIND_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';

interface Next { kind: string; caseId?: number; id?: number; title?: string; count?: number; late?: boolean }
interface Home {
  roles: string[];
  next: Next;
  own: { projects: number; offerings: number };
  party: { id: number; name: string };
  score: { tier: string; validUntil: string } | null;
  cases: { id: number; number: string; title: string; side: string; status: string; disputed: boolean; stageName: string; stageIndex: number; stageCount: number }[];
  todo: { id: number; caseId: number; caseNumber: string; title: string; dueDay: string; state: string; paused: boolean; health: 'green' | 'yellow' | 'red'; evidenceHint: string | null }[];
  shares: { id: number; assetTitle: string; assetKind: string; shareBp: number; releasedBp: number; status: string; caseId: number | null; liquidityStatus: string | null }[];
  requests: { id: number; direction: string; category: string; title: string; status: string; caseId: number | null; createdAt: string; itemCount: number; editable: boolean }[];
  liquidity: { id: number; expectedRials: number; method: string; status: string; offerRials: number | null }[];
  notifications: { id: number; title: string; body: string; link: string | null; createdAt: string }[];
  referrals: { id: number; name: string; requests: { number: string; status: string; phase: string }[] }[];
  offers: { named: boolean; needs: { id: number; title: string; quantity: string | null; projectName: string | null; agreementId: number | null; offers: BuilderOffer[] }[] };
  priceRequests: { needId: number; title: string; quantity: string | null; categoryName: string | null; open: boolean; askedAt: string; offerId: number | null; version: number | null;
    goodsRials: number | null; servicesRials: number | null; propertyBp: number | null; deliveryDays: number | null; scopeNote: string | null }[];
}
interface BuilderOffer { id: number; supplier: string; version: number; goodsRials: number; servicesRials: number; propertyBp: number; deliveryDays: number; scopeNote: string | null; changeNote: string | null; response: string | null; note: string | null }
const pct = (bp: number) => `${(bp / 100).toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪`;
const fa = (n: number) => n.toLocaleString('fa-IR');
const HEALTH_STATUS: Record<'green' | 'yellow' | 'red', StatusKey> = { green: 'onTrack', yellow: 'nearDue', red: 'late' };
const NEXT_ICON: Record<string, IconName> = { amendment: 'contracts', evidence: 'camera', price: 'prices', offers: 'liked', contract: 'signed', addProject: 'projects', addCatalog: 'catalog', firstRequest: 'needs', waiting: 'waiting', allGood: 'done' };

/** Where the one button of «قدم بعدی شما» goes. */
function nextHref(n: Next): string {
  switch (n.kind) {
    case 'amendment': case 'evidence': case 'contract': return `/portal/cases/${n.caseId}`;
    case 'price': return '#price';
    case 'offers': return '#offers';
    case 'addProject': return '/project-wizard';
    case 'addCatalog': return '/portal/own?new=offering';
    case 'waiting': return `/requests/new?edit=${n.id}`;
    default: return '/requests/new';
  }
}

/** The one thing to do now (chosen on the server): a big icon, one sentence, one button. */
function NextStep(props: { n: Next }) {
  const n = props.n;
  const l = NEXT_STEP_LABEL[n.kind] ?? NEXT_STEP_LABEL.allGood!;
  const to = nextHref(n);
  const detail = n.kind === 'price' || n.kind === 'offers' ? `${fa(n.count ?? 0)} مورد · ${n.title}` : n.title;
  const cls = 'press inline-flex min-h-11 items-center justify-center gap-2 rounded-ctl bg-brand px-4 font-bold text-on-brand';
  return (
    <section aria-label="قدم بعدی شما" id="next-step" className={cx('pop flex flex-col gap-3 rounded-card border-2 p-4 md:flex-row md:items-center', n.kind === 'evidence' && n.late ? 'border-bad bg-bad-soft' : 'border-brand bg-brand-soft')}>
      <span className="grid size-14 shrink-0 place-items-center rounded-card bg-brand text-on-brand"><Icon of={NEXT_ICON[n.kind] ?? 'done'} size="bar" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-muted">قدم بعدی شما</p>
        <h2 className="text-lg font-black leading-7">{l.title}</h2>
        <p className="text-sm text-muted">{detail ? <><span className="font-medium text-ink">{detail}</span> · </> : null}{l.text}</p>
      </div>
      {to.startsWith('#') ? <a href={to} className={cls}>{l.action}</a> : <Link to={to} className={cls}>{l.action}</Link>}
    </section>
  );
}

/** A square shortcut with an icon, a word and a count. */
function Tile(props: { to: string; icon: IconName; title: string; text: string }) {
  const cls = 'press flex min-h-24 flex-col justify-between gap-2 rounded-card border border-line bg-surface p-3 hover:bg-sunken';
  const body = <>
    <span className="grid size-10 place-items-center rounded-ctl bg-brand-soft text-brand"><Icon of={props.icon} /></span>
    <span><span className="block font-bold leading-6">{props.title}</span><span className="block text-xs text-muted">{props.text}</span></span>
  </>;
  return props.to.startsWith('#') ? <a href={props.to} className={cls}>{body}</a> : <Link to={props.to} className={cls}>{body}</Link>;
}

export function PortalHome() {
  const q = usePageData<Home>();
  const [offerFor, setOfferFor] = useState<{ needId: number; revise: boolean } | null>(null);
  const toast = useToast();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const h = q.data;
  const builds = h.roles.includes('builder') || h.roles.includes('landowner');
  const sells = h.roles.includes('supplier') || h.roles.includes('service_provider');
  const askCash = async (shareId: number) => {
    try { await post('liquidity.request', {}, { shareId }); toast({ tone: 'ok', text: 'درخواست نقد ثبت شد.' }); q.reload(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  const asked = h.priceRequests.filter((r) => r.open);
  return (
    <div className="space-y-4">
      <PageHeader title={h.party.name} subtitle={h.roles.map((r) => PARTY_ROLE_LABEL[r] ?? r).join('، ') || undefined} />
      {h.score && <MetaRow className="-mt-3" items={[{ icon: 'tier', text: <>رتبه {h.score.tier}</> }, { icon: 'due', label: 'اعتبار تا', text: showDay(h.score.validUntil) }]} />}
      <NextStep n={h.next} />

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Tile to="/requests/new" icon="needs" title="درخواست تازه" text="آنچه لازم دارید یا عرضه می‌کنید" />
        {builds && <Tile to="/portal/own" icon="projects" title="پروژه‌ها و دارایی‌ها" text={h.own.projects ? `${fa(h.own.projects)} پروژه` : 'هنوز پروژه‌ای ندارید'} />}
        {sells && <Tile to="/portal/own" icon="catalog" title="کالا و خدمات من" text={h.own.offerings ? `${fa(h.own.offerings)} قلم` : 'هنوز کالایی ندارید'} />}
        <Tile to="#agreements" icon="agreement" title="توافق‌ها" text={h.cases.length ? `${fa(h.cases.length)} توافق` : 'هنوز توافقی ندارید'} />
      </div>

      {h.todo.length > 0 && (
        <Card title="کارهای من">
          <ul className="grid gap-2 md:grid-cols-2">
            {h.todo.map((t) => (
              <li key={t.id}><Link to={`/portal/cases/${t.caseId}`} className="press flex gap-3 rounded-card border border-line p-3 hover:bg-sunken">
                <span className="grid size-11 shrink-0 place-items-center rounded-ctl bg-sunken"><Icon of="camera" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-bold">{t.title}</span><StatusPill status={t.paused ? 'disputes' : t.state === 'rejected' ? 'rejected' : HEALTH_STATUS[t.health]} /></span>
                  <MetaRow items={[{ icon: 'due', label: 'مهلت', text: showDay(t.dueDay) }, !!t.evidenceHint && { icon: 'camera', label: 'مدرک', text: t.evidenceHint }]} />
                </span>
              </Link></li>
            ))}
          </ul>
        </Card>
      )}

      {asked.length > 0 && (
        <section id="price" aria-label="منتظر قیمت شما" className="space-y-2">
          <h2 className="flex items-center gap-2 text-lg font-black"><Icon of="prices" />منتظر قیمت شما</h2>
          <ul className="grid gap-2 md:grid-cols-2">{asked.map((r) => (
            <li key={r.needId} className="rounded-card border border-line bg-surface p-3">
              <div className="flex items-start gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-ctl bg-brand-soft text-brand"><Icon of="category" /></span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{r.title}</p>
                  <MetaRow items={[!!r.quantity && { icon: 'unit', text: r.quantity }, !!r.categoryName && { icon: 'category', text: r.categoryName }]} />
                  {r.offerId != null && <p className="mt-1 text-sm">قیمت شما: <strong><Money rials={(r.goodsRials ?? 0) + (r.servicesRials ?? 0)} /></strong> · {fa(r.deliveryDays!)} روز</p>}
                  <AttachedFiles ownerType="need" ownerId={r.needId} label="عکس و نقشهٔ سازنده" />
                  {r.offerId != null && <AttachedFiles ownerType="offer" ownerId={r.offerId} label="پیوست قیمت شما" />}
                </div>
              </div>
              <Button className="mt-2 w-full" icon={r.offerId ? 'newVersion' : 'send'} variant={r.offerId ? 'secondary' : 'primary'} onClick={() => setOfferFor({ needId: r.needId, revise: r.offerId != null })}>{r.offerId ? 'تغییر قیمت' : 'دادن قیمت'}</Button>
            </li>))}</ul>
        </section>
      )}

      {h.offers.needs.length > 0 && <BuilderOffers o={h.offers} onChange={q.reload} />}

      <section id="agreements" aria-label="توافق‌های من" className="space-y-2">
        <h2 className="flex items-center gap-2 text-lg font-black"><Icon of="agreement" />توافق‌های من</h2>
        {h.cases.length === 0 ? <Empty icon="agreement" title="هنوز توافقی ندارید" text="وقتی پیشنهادی را بپسندید، کارشناس توافق را آماده می‌کند." action={<Link to="/requests/new" className="press inline-flex min-h-11 items-center gap-2 rounded-ctl bg-brand px-4 font-bold text-on-brand"><Icon of="add" />درخواست تازه</Link>} /> : (
          <ul className="grid gap-2 md:grid-cols-2">{h.cases.map((c) => <AgreementCard key={c.id} c={c} />)}</ul>
        )}
      </section>

      <section aria-label="درخواست‌های من" className="space-y-2">
        <h2 className="flex items-center gap-2 text-lg font-black"><Icon of="needs" />درخواست‌های من</h2>
        {h.requests.length === 0 ? <Empty icon="needs" title="هنوز درخواستی ثبت نکرده‌اید" action={<Link to="/requests/new" className="press inline-flex min-h-11 items-center gap-2 rounded-ctl bg-brand px-4 font-bold text-on-brand"><Icon of="add" />درخواست تازه</Link>} /> : (
          <ul className="grid gap-2 md:grid-cols-2">{h.requests.map((r) => (
            <li key={r.id} className="flex items-center gap-3 rounded-card border border-line bg-surface p-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-ctl bg-sunken"><Icon of={r.direction === 'need' ? 'needs' : r.direction === 'offer' ? 'catalog' : 'assetOffer'} /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{r.title}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted"><Badge tone={r.status === 'new' ? 'warn' : 'ok'}>{REQUEST_STATUS_LABEL[r.status] ?? r.status}</Badge>{DIRECTION_LABEL[r.direction]}{r.itemCount > 1 ? ` · ${fa(r.itemCount)} قلم` : ''} · {showDay(r.createdAt.slice(0, 10))}</span>
              </span>
              {r.status !== 'closed' && <Link to={`/requests/new?edit=${r.id}`} className="press flex min-h-11 shrink-0 items-center gap-1 rounded-ctl px-2 text-sm font-semibold text-brand"><Icon of={r.editable ? 'openDetail' : 'ask'} size="badge" />{r.editable ? 'ویرایش' : 'درخواست تغییر'}</Link>}
            </li>))}</ul>
        )}
      </section>

      {h.shares.length > 0 && (
        <Card title="سهم‌های من">
          <ul className="grid gap-2 md:grid-cols-2">
            {h.shares.map((s) => (
              <li key={s.id} className="rounded-card border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-2 font-bold"><Icon of="share" />{pct(s.shareBp)} {s.assetTitle}</span><Badge tone={s.status === 'final' ? 'ok' : s.status === 'blocked' ? 'bad' : 'neutral'}>{SHARE_STATUS_LABEL[s.status === 'final' || s.status === 'blocked' ? s.status : 'provisional']}</Badge></div>
                <p className="text-xs text-muted">{ASSET_KIND_LABEL[s.assetKind]}</p>
                <div className="mt-2 h-2 rounded-full bg-sunken" aria-hidden="true"><div className="h-2 rounded-full bg-ok" style={{ width: `${(s.releasedBp / Math.max(1, s.shareBp)) * 100}%` }} /></div>
                <p className="mt-0.5 text-xs text-muted">آزادشده: {pct(s.releasedBp)}</p>
                {s.liquidityStatus ? <Badge tone="warn">{NAV_LABEL.liquidity}: {LIQUIDITY_STATUS_LABEL[s.liquidityStatus]}</Badge> : s.status !== 'blocked' && <Button className="mt-1" variant="ghost" icon="liquidity" onClick={() => askCash(s.id)}>نقد لازم دارم</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {h.liquidity.some((l) => l.status === 'offered') && (
        <Card title="پیشنهاد نقد">
          <ul className="text-sm">{h.liquidity.filter((l) => l.status === 'offered').map((l) => <li key={l.id}><strong><Money rials={l.offerRials} /></strong> <span className="text-muted">برای ارزش</span> <Money rials={l.expectedRials} /></li>)}</ul>
          <p className="mt-1 text-xs text-muted">قبول: تماس با کارشناس پرونده</p>
        </Card>
      )}
      {h.referrals.length > 0 && (
        <Card title="معرفی‌های شما">
          <ul className="space-y-2 text-sm">{h.referrals.map((r) => (
            <li key={r.id}><p className="font-medium">{r.name}</p>
              {r.requests.length === 0 ? <p className="text-muted">هنوز درخواستی ثبت نشده</p> : r.requests.map((c) => <p key={c.number} className="text-muted"><bdi className="num">{c.number}</bdi> · {c.status === 'active' ? c.phase : 'بسته شد'}</p>)}
            </li>))}</ul>
        </Card>
      )}
      {h.notifications.length > 0 && (
        <Card title="پیام‌ها" actions={<Link to="/notifications" className="flex min-h-11 items-center text-sm text-brand">همه</Link>}>
          <ul className="space-y-2 text-sm">{h.notifications.slice(0, 3).map((n) => <li key={n.id}><p className="font-medium">{n.title}</p><p className="text-muted">{n.body}</p><MetaRow items={[{ icon: 'when', text: showInstant(n.createdAt) }]} /></li>)}</ul>
        </Card>
      )}
      {offerFor && <OfferDialog portal needId={offerFor.needId} revise={offerFor.revise} onClose={() => setOfferFor(null)} onDone={() => { setOfferFor(null); toast({ tone: 'ok', text: 'قیمت شما رسید.' }); q.reload(); }} />}
    </div>
  );
}

/** One agreement as a card: its stage as «مرحلهٔ ۳ از ۵» with a dot per stage, which side I am, and a dispute if any. */
function AgreementCard(props: { c: Home['cases'][number] }) {
  const c = props.c;
  const done = c.status === 'closed';
  const at = done ? c.stageCount : c.stageIndex + 1;
  return (
    <li><Link to={`/portal/cases/${c.id}`} className="press block rounded-card border border-line bg-surface p-3 hover:bg-sunken">
      <div className="flex items-start gap-3">
        <span className={cx('grid size-11 shrink-0 place-items-center rounded-ctl', done ? 'bg-ok-soft text-ok' : 'bg-brand-soft text-brand')}><Icon of={done ? 'done' : 'agreement'} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-bold">{c.title}</span><span className="flex gap-1">{c.disputed && <StatusPill status="disputes" />}<Badge>{SIDE_LABEL[c.side] ?? c.side}</Badge></span></div>
          <p className="text-sm text-muted">{done ? 'پایان یافت' : c.status === 'active' ? `مرحلهٔ ${fa(at)} از ${fa(c.stageCount)} · ${c.stageName}` : 'متوقف'}</p>
        </div>
      </div>
      <ol className="mt-3 flex gap-1" aria-hidden="true">
        {Array.from({ length: Math.max(1, c.stageCount) }, (_, i) => <li key={i} className={cx('h-2 flex-1 rounded-full', i < at ? (done ? 'bg-ok' : 'bg-brand') : 'bg-sunken')} />)}
      </ol>
    </Link></li>
  );
}

/** Offers sent for my needs as cards (owner 2026-12-15): amount large, days, cash or property, files; the cheapest and the fastest marked. */
function BuilderOffers(props: { o: Home['offers']; onChange: () => void }) {
  return (
    <section id="offers" aria-label="پیشنهادهای رسیده" className="space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-black"><Icon of="liked" />پیشنهادهای رسیده</h2>
      {!props.o.named && <p className="text-sm text-muted">نام تأمین‌کننده‌ها پس از امضای قرارداد کارگزاری دیده می‌شود.</p>}
      {props.o.needs.map((n) => {
        const live = n.offers.filter((x) => x.response !== 'declined');
        const cheapest = live.length > 1 ? Math.min(...live.map((x) => x.goodsRials + x.servicesRials)) : null;
        const fastest = live.length > 1 ? Math.min(...live.map((x) => x.deliveryDays)) : null;
        return (
          <div key={n.id} className="rounded-card border border-line bg-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">{n.title}{n.quantity ? <span className="text-sm font-normal text-muted"> · {n.quantity}</span> : null}{n.projectName ? <span className="text-sm font-normal text-muted"> · {n.projectName}</span> : null}</p>
              <details className="text-sm"><summary className="flex min-h-11 cursor-pointer items-center gap-1 text-brand"><Icon of="camera" size="badge" />عکس و نقشه</summary><Files ownerType="need" ownerId={n.id} title="عکس و نقشه برای قیمت‌گیری دقیق‌تر" /></details>
            </div>
            {n.agreementId ? <p className="flex items-center gap-1 text-sm text-ok"><Icon of="done" size="badge" />توافق شد؛ کارشناس با شما تماس می‌گیرد.</p>
              : n.offers.length === 0 ? <p className="flex items-center gap-1 text-sm text-muted"><Icon of="waiting" size="badge" />هنوز پیشنهادی برایتان فرستاده نشده</p> : (
              <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{n.offers.map((x) => <OfferCard key={x.id} x={x} cheapest={cheapest === x.goodsRials + x.servicesRials} fastest={fastest === x.deliveryDays} onChange={props.onChange} />)}</ul>
            )}
          </div>
        );
      })}
    </section>
  );
}

function OfferCard(props: { x: BuilderOffer; cheapest: boolean; fastest: boolean; onChange: () => void }) {
  const { x } = props;
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const respond = async (response: 'liked' | 'declined', note?: string) => {
    setBusy(true);
    try {
      await post('portal.offerRespond', { id: x.id }, { response, note });
      await uploadAll('offer_reply', x.id, files, 'proforma');
      toast({ tone: 'ok', text: response === 'liked' ? 'پسندیدید؛ کارشناس توافق را آماده می‌کند.' : 'پاسخ شما رسید.' }); setAsk(false); setFiles([]); props.onChange();
    } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const withProperty = x.propertyBp > 0;
  return (
    <li className={cx('flex flex-col gap-2 rounded-card border-2 p-3', x.response === 'liked' ? 'border-ok bg-ok-soft' : x.response === 'declined' ? 'border-line opacity-70' : 'border-line')}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 font-bold"><Icon of="parties" size="badge" /><span className="truncate">{x.supplier}</span></span>
        {x.response ? <Badge tone={x.response === 'liked' ? 'ok' : 'bad'}>{x.response === 'liked' ? 'پسندیدید' : 'نپسندیدید'}</Badge>
          : <span className="flex gap-1">{props.cheapest && <Badge tone="brand">ارزان‌ترین</Badge>}{props.fastest && <Badge tone="brand">زودترین</Badge>}</span>}
      </div>
      <p className="num text-xl font-black"><Money rials={x.goodsRials + x.servicesRials} /></p>
      <ul className="grid grid-cols-2 gap-1 text-sm">
        <li className="flex items-center gap-1"><Icon of="due" size="badge" />{fa(x.deliveryDays)} روز</li>
        <li className="flex items-center gap-1"><Icon of={withProperty ? 'payBarter' : 'payCash'} size="badge" />{withProperty ? `${pct(x.propertyBp)} با ملک` : 'نقدی'}</li>
      </ul>
      {x.scopeNote && <p className="text-sm text-muted">{x.scopeNote}</p>}
      {x.changeNote && <p className="text-xs text-muted">تغییر: {x.changeNote}</p>}
      <AttachedFiles ownerType="offer" ownerId={x.id} />
      <AttachedFiles ownerType="offer_reply" ownerId={x.id} label="پیوست شما" />
      {!x.response && (ask ? (
        <div className="space-y-2">
          <AttachPicker files={files} onChange={setFiles} label="پیوست (مثلاً پیش‌فاکتور دیگری که دارید)" hint="فقط کارشناس آن را می‌بیند، نه این تأمین‌کننده." />
          <InlineReason label="چرا نه؟ (یک خط)" busy={busy} onCancel={() => setAsk(false)} onSubmit={(r) => void respond('declined', r)} />
        </div>
      ) : (
        <div className="mt-auto flex gap-2"><Button className="flex-1" icon="liked" busy={busy} onClick={() => void respond('liked')}>می‌پسندم</Button><Button variant="secondary" disabled={busy} onClick={() => setAsk(true)}>نمی‌خواهم</Button></div>
      ))}
    </li>
  );
}

interface PortalCaseData {
  id: number; number: string; title: string; status: string; disputed: boolean; stages: { key: string; name: string }[]; stageKey: string; dealStatus: string | null;
  legs: { id: number; kind: string; title: string; valueRials: number; dueDay: string | null; shareBp: number | null; fromName: string; toName: string; gives: number }[];
  contract: { version: number; status: string; sha256: string; body: string; signedAt: string | null; registrationCode: string | null } | null;
  draft: { version: number; body: string; sha256: string; createdAt: string } | null;
  amendment: { id: number; version: number; body: string; sha256: string; reason: string | null; decision: string | null } | null;
  obligations: Obligation[];
  health: Health;
  disputes: { id: number; step: number; stepDueDay: string; status: string; outcome: string | null; summary: string }[];
  events: { text: string; at: string }[];
}

export function PortalCase(props: { id: number }) {
  const me = useMe();
  const q = usePageData<PortalCaseData>();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const c = q.data;
  const idx = c.stages.findIndex((s) => s.key === c.stageKey);
  return (
    <div className="space-y-4">
      <PageHeader title={c.title} actions={<Link to="/" className="flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="home" size="badge" />{NAV_LABEL.portal}</Link>} />
      <MetaRow className="-mt-2" items={[{ icon: 'regNo', label: 'شماره', text: <bdi className="num">{c.number}</bdi> }, c.disputed && { icon: 'disputes', text: 'در اختلاف' }]} />
      <ol className="flex gap-1 overflow-x-auto pb-1 text-xs">{c.stages.map((s, i) => <li key={s.key} className={`whitespace-nowrap rounded-full px-3 py-1 ${i < idx || c.status === 'closed' ? 'bg-ok-soft text-ok' : i === idx ? 'bg-brand text-on-brand' : 'bg-sunken text-muted'}`}>{s.name}</li>)}</ol>
      {c.amendment && <AmendmentCard a={c.amendment} onChange={q.reload} />}
      {c.legs.length > 0 && (
        <Card title="می‌دهید و می‌گیرید">
          <ul className="space-y-1 text-sm">{c.legs.map((l) => <li key={l.id} className="flex flex-wrap justify-between gap-2"><span><Badge tone={l.gives ? 'warn' : 'ok'}>{l.gives ? 'می‌دهید' : 'می‌گیرید'}</Badge> {l.title}<MetaRow items={[{ icon: 'category', text: LEG_KIND_LABEL[l.kind] }, !!l.shareBp && { icon: 'share', label: 'سهم', text: pct(l.shareBp!) }, !!l.dueDay && { icon: 'due', label: 'تا', text: showDay(l.dueDay) }]} /></span><Money rials={l.valueRials} /></li>)}</ul>
        </Card>
      )}
      {c.obligations.length > 0 && (
        <Card title="تعهدها" actions={<Link to={`/portal/cases/${c.id}/report`} className="flex min-h-11 items-center text-sm text-brand">گزارش ماهانه</Link>}>
          <HealthBar h={c.health} />
          <ul className="space-y-2">{c.obligations.map((o) => <ObligationCard key={o.id} o={o} myName={me.name} canSend={o.obligorPartyId === me.partyId && c.status === 'active'} canReview={false} canDispute={c.status === 'active' && !o.paused} onChange={q.reload}
            canReceive={o.beneficiaryPartyId === me.partyId && c.status === 'active'} canReport={o.obligorPartyId === me.partyId && c.status === 'active'} />)}</ul>
        </Card>
      )}
      {c.disputes.length > 0 && <Card title="اختلاف‌ها"><ul className="space-y-1 text-sm">{c.disputes.map((d) => <li key={d.id}>{d.summary} · {d.status === 'open' ? `گام ${d.step.toLocaleString('fa-IR')} · مهلت ${showDay(d.stepDueDay)}` : 'حل شد'}</li>)}</ul></Card>}
      {c.draft && (
        <Card title={`پیش‌نویس قرارداد (نسخه ${c.draft.version.toLocaleString('fa-IR')})`}>
          <p className="text-sm text-muted">هنوز امضا نشده؛ اگر بندی را قبول ندارید به کارشناس پرونده بگویید.</p>
          <details className="mt-2"><summary className="flex min-h-11 cursor-pointer items-center text-sm text-brand">خواندن متن</summary><pre tabIndex={0} className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 text-sm leading-7">{c.draft.body}</pre></details>
        </Card>
      )}
      {c.contract && (
        <Card title={`قرارداد (نسخه ${c.contract.version.toLocaleString('fa-IR')})`}>
          <MetaRow items={[{ icon: 'signed', label: 'امضا', text: showInstant(c.contract.signedAt) }, !!c.contract.registrationCode && { icon: 'regNo', label: 'شماره ثبت', text: <bdi className="num">{c.contract.registrationCode}</bdi> }]} />
          <details className="mt-2"><summary className="cursor-pointer text-sm text-brand">متن قرارداد</summary><pre tabIndex={0} className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 text-sm leading-7">{c.contract.body}</pre></details>
        </Card>
      )}
      <Card title="سابقه"><ul className="space-y-1 text-sm">{c.events.map((e, i) => <li key={i}><span className="text-xs text-muted">{showInstant(e.at)}</span> · {e.text}</li>)}</ul></Card>
    </div>
  );
}

/** An amendment waiting for this party: read the new text, then «می‌پذیرم» or «نمی‌پذیرم» with a reason. */
function AmendmentCard(props: { a: NonNullable<PortalCaseData['amendment']>; onChange: () => void }) {
  const toast = useToast();
  const [reject, setReject] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const a = props.a;
  const decide = async (accept: boolean) => {
    setBusy(true);
    try { await post('portal.amendDecide', { id: a.id }, { accept, reason: accept ? undefined : reason }); toast({ tone: 'ok', text: accept ? 'پذیرفتید؛ کارشناس پرونده خبردار شد.' : 'نپذیرفتید؛ کارشناس پرونده خبردار شد.' }); props.onChange(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Card title={`الحاقیه (نسخه ${a.version.toLocaleString('fa-IR')})`} actions={a.decision ? <Badge tone={a.decision === 'accept' ? 'ok' : 'bad'}>{a.decision === 'accept' ? 'پذیرفتید' : 'نپذیرفتید'}</Badge> : <Badge tone="warn">منتظر شما</Badge>}>
      {a.reason && <p className="text-sm">دلیل: {a.reason}</p>}
      <details className="mt-2"><summary className="min-h-11 cursor-pointer py-2 text-sm text-brand">متن تازه</summary><pre tabIndex={0} className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 text-sm leading-7">{a.body}</pre></details>
      {!a.decision && (reject ? (
        <div className="mt-2 space-y-2">
          <Field label="چرا نمی‌پذیرید؟"><Textarea value={reason} onChange={setReason} rows={2} /></Field>
          <div className="flex gap-2"><Button variant="danger" busy={busy} disabled={!reason.trim()} onClick={() => void decide(false)}>نمی‌پذیرم</Button><Button variant="secondary" onClick={() => setReject(false)}>{UI_LABEL.close}</Button></div>
        </div>
      ) : <div className="mt-2 flex gap-2"><Button busy={busy} onClick={() => void decide(true)}>الحاقیه را می‌پذیرم</Button><Button variant="secondary" disabled={busy} onClick={() => setReject(true)}>نمی‌پذیرم</Button></div>)}
    </Card>
  );
}
