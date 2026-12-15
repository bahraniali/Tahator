/**
 * «ثبت‌شده‌های من» on the portal (owner 2026-12-15, decision 0048): a builder's projects and assets, a supplier's goods and services,
 * each as a card with its review state («منتظر بررسی», «تأیید شد», «نیاز به اصلاح» with the expert's reason), and an add button
 * wherever a list is empty. ?new=asset or ?new=offering opens that form at once (from «+ جدید»).
 *
 * Rules: the server lists only this party's rows and checks every write; what a party adds waits for an expert before it goes into a deal;
 *        taking a catalog item off has «برگرداندن» instead of «are you sure».
 * Never: decides who may add what (the server does); shows another party's rows.
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { Link, useQuery } from '../lib/router.tsx';
import { Badge, Button, cx, Empty, ErrorBox, Money, PageHeader, Skeleton, useToast } from '../Components/ui.tsx';
import { Icon, type IconName } from '../lib/icons.tsx';
import { NewOffering } from '../Components/Offerings.tsx';
import { NewAsset } from './Projects.tsx';
import { FAMILY_ICON } from '../Components/AssetTypes.ts';
import { useMe } from '../main.tsx';
import { NAV_LABEL, OFFERING_KIND_LABEL, REVIEW_STATUS_LABEL } from '../../../shared/glossary.ts';
import { usePageData } from '../lib/page.ts';

interface Own {
  roles: string[];
  projects: { id: number; name: string; city: string | null; province: string | null; progressPct: number; reviewStatus: string; reviewNote: string | null; unitCount: number }[];
  assets: { id: number; title: string; typeName: string | null; family: string | null; baseValueRials: number; status: string; reviewStatus: string; reviewNote: string | null }[];
  offerings: { id: number; title: string; kind: string; unit: string | null; cashPriceRials: number | null; barterPriceRials: number | null; active: number; reviewStatus: string; reviewNote: string | null; groupName: string }[];
}
const fa = (n: number) => n.toLocaleString('fa-IR');

function Review(props: { status: string; note: string | null }) {
  if (props.status === 'ok') return <Badge tone="ok"><Icon of="done" size="badge" />{REVIEW_STATUS_LABEL.ok}</Badge>;
  return (
    <span className="flex flex-col items-end gap-0.5">
      <Badge tone={props.status === 'rejected' ? 'bad' : 'warn'}><Icon of={props.status === 'rejected' ? 'warning' : 'waiting'} size="badge" />{REVIEW_STATUS_LABEL[props.status]}</Badge>
      {props.status === 'rejected' && props.note && <span className="text-xs text-bad">{props.note}</span>}
    </span>
  );
}

function Row(props: { icon: IconName; title: string; meta: string; end: React.ReactNode; to?: string; dim?: boolean; children?: React.ReactNode }) {
  return (
    <li className={cx('flex items-start gap-3 rounded-card border border-line bg-surface p-3', props.dim && 'opacity-60')}>
      <span className="grid size-11 shrink-0 place-items-center rounded-ctl bg-brand-soft text-brand"><Icon of={props.icon} /></span>
      <span className="min-w-0 flex-1"><span className="block font-bold">{props.title}</span><span className="block text-sm text-muted">{props.meta}</span>{props.children}</span>
      {props.end}
    </li>
  );
}

function Section(props: { icon: IconName; title: string; add: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-2" aria-label={props.title}>
      <div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-lg font-black"><Icon of={props.icon} />{props.title}</h2>{props.add}</div>
      {props.children}
    </section>
  );
}

export function PortalOwn() {
  const me = useMe();
  const toast = useToast();
  const q = usePageData<Own>();
  const want = useQuery('new');
  const [asset, setAsset] = useState(want === 'asset');
  const [offering, setOffering] = useState(want === 'offering');
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const d = q.data;
  const builds = d.roles.includes('builder');
  const owns = builds || d.roles.some((r) => ['landowner', 'investor', 'buyer'].includes(r));
  const sells = d.roles.some((r) => r === 'supplier' || r === 'service_provider');
  const title = builds && sells ? NAV_LABEL.myOwn : sells ? NAV_LABEL.myCatalog : NAV_LABEL.myProjects;
  const setActive = async (id: number, active: boolean, undo = false) => {
    try {
      await post('offerings.active', { id }, { active });
      q.reload();
      if (!undo) toast({ tone: 'ok', text: active ? 'دوباره در فهرست شماست.' : 'از فهرست برداشته شد.', undo: () => void setActive(id, !active, true) });
    } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  const addCls = 'press inline-flex min-h-11 items-center gap-1 rounded-ctl px-3 text-sm font-bold text-brand hover:bg-brand-soft';
  return (
    <div className="space-y-6">
      <PageHeader title={title} subtitle="آنچه خودتان ثبت می‌کنید، پیش از رفتن به معامله یک بار کارشناس بررسی می‌کند." />
      {builds && (
        <Section icon="projects" title="پروژه‌ها" add={<Link to="/project-wizard" className={addCls}><Icon of="add" size="badge" />افزودن پروژه</Link>}>
          {d.projects.length === 0 ? <Empty icon="projects" title="هنوز پروژه‌ای ثبت نکرده‌اید" action={<Link to="/project-wizard" className="press inline-flex min-h-11 items-center gap-2 rounded-ctl bg-brand px-4 font-bold text-on-brand"><Icon of="add" />افزودن پروژه</Link>} /> : (
            <ul className="grid gap-2 md:grid-cols-2">{d.projects.map((p) => (
              <Row key={p.id} icon="projects" title={p.name} meta={[p.city, p.province].filter(Boolean).join('، ') + (p.unitCount ? ` · ${fa(p.unitCount)} واحد` : '') + ` · پیشرفت ${fa(p.progressPct)}٪`}
                end={<Review status={p.reviewStatus} note={p.reviewNote} />} />
            ))}</ul>
          )}
        </Section>
      )}
      {owns && (
        <Section icon="assetOffer" title="دارایی‌ها" add={<button type="button" className={addCls} onClick={() => setAsset(true)}><Icon of="add" size="badge" />افزودن دارایی</button>}>
          {d.assets.length === 0 ? <Empty icon="assetOffer" title="دارایی جدا از پروژه ثبت نکرده‌اید" text="ملک آماده، زمین، خودرو، سکه و هر دارایی دیگری که برای تهاتر می‌دهید." action={<Button icon="add" onClick={() => setAsset(true)}>افزودن دارایی</Button>} /> : (
            <ul className="grid gap-2 md:grid-cols-2">{d.assets.map((a) => (
              <Row key={a.id} icon={(a.family && FAMILY_ICON[a.family]) || 'assetOffer'} title={a.title} meta={a.typeName ?? ''} end={<Review status={a.reviewStatus} note={a.reviewNote} />}>
                <span className="block text-sm"><Money rials={a.baseValueRials} /></span>
              </Row>
            ))}</ul>
          )}
        </Section>
      )}
      {sells && (
        <Section icon="catalog" title="کالا و خدمات" add={<button type="button" className={addCls} onClick={() => setOffering(true)}><Icon of="add" size="badge" />افزودن کالا یا خدمت</button>}>
          {d.offerings.length === 0 ? <Empty icon="catalog" title="هنوز کالا یا خدمتی در فهرست شما نیست" text="با فهرست کالاها، برای نیازهای مناسب از شما قیمت می‌خواهند." action={<Button icon="add" onClick={() => setOffering(true)}>افزودن کالا یا خدمت</Button>} /> : (
            <ul className="grid gap-2 md:grid-cols-2">{d.offerings.map((o) => (
              <Row key={o.id} icon={o.kind === 'service' ? 'kindService' : 'kindGoods'} title={o.title} meta={`${o.groupName} · ${OFFERING_KIND_LABEL[o.kind] ?? o.kind}${o.unit ? ` · هر ${o.unit}` : ''}`} dim={!o.active}
                end={<Review status={o.reviewStatus} note={o.reviewNote} />}>
                <span className="flex flex-wrap gap-x-3 text-sm">
                  {o.cashPriceRials != null && <span className="flex items-center gap-1"><Icon of="payCash" size="badge" /><Money rials={o.cashPriceRials} /></span>}
                  {o.barterPriceRials != null && <span className="flex items-center gap-1"><Icon of="payBarter" size="badge" /><Money rials={o.barterPriceRials} /></span>}
                </span>
                <button type="button" className="press mt-1 flex min-h-11 items-center gap-1 text-sm font-semibold text-muted" onClick={() => void setActive(o.id, !o.active)}>
                  <Icon of={o.active ? 'remove' : 'undo'} size="badge" />{o.active ? 'برداشتن از فهرست' : 'برگرداندن به فهرست'}
                </button>
              </Row>
            ))}</ul>
          )}
        </Section>
      )}
      {!owns && !sells && <Empty icon="home" title="برای نقش شما فهرستی نیست" />}
      {asset && <NewAsset open own={d.projects.filter((p) => p.reviewStatus !== 'rejected').map((p) => ({ id: p.id, name: p.name }))} onClose={() => setAsset(false)} onDone={() => { setAsset(false); q.reload(); toast({ tone: 'ok', text: 'دارایی ثبت شد؛ کارشناس بررسی می‌کند.' }); }} />}
      {offering && me.partyId && <NewOffering open supplierPartyId={me.partyId} onClose={() => setOffering(false)} onDone={() => { setOffering(false); q.reload(); toast({ tone: 'ok', text: 'به فهرست شما اضافه شد؛ کارشناس بررسی می‌کند.' }); }} />}
    </div>
  );
}
