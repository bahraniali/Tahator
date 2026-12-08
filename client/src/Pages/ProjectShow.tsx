/**
 * One project: its facts, the units floor by floor (colour = how much is already in deals), the project's photos and plans, and one
 * unit's files (with the project's plans for its floor) by tapping it; more units can be added to a floor.
 *
 * Rules: the share in deals comes from the server; adding units goes through the same check as the wizard.
 * Never: shows a unit as free when the server says part of it is committed.
 */
import { useState } from 'react';
import { usePageData } from '../lib/page.ts';
import { post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Badge, Button, Card, cx, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, PageHeader, Skeleton, useForm } from '../Components/ui.tsx';
import { Files } from '../Components/Files.tsx';
import { Icon } from '../lib/icons.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';

interface Unit { id: number; title: string; areaM2x100: number | null; floor: number | null; baseValueRials: number; committedBp: number; ownerName: string; ownerPartyId: number }
interface Detail {
  id: number; name: string; city: string | null; address: string | null; permitNo: string | null; progressPct: number; supervisor: string | null; plannedDeliveryDay: string | null;
  builderName: string; builderPartyId: number; landownerName: string | null; floors: { floor: number; units: Unit[] }[]; unitCount: number; totalValueRials: number; committedCount: number;
}

const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });

export function ProjectShow(props: { id: number }) {
  const me = useMe();
  const q = usePageData<Detail>();
  const [unit, setUnit] = useState<Unit | null>(null);
  const [adding, setAdding] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const p = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={p.name} actions={<Link to="/projects" className="flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="projects" size="badge" />{NAV_LABEL.projects}</Link>} />
      <MetaRow className="-mt-2" items={[
        { icon: 'person', label: 'سازنده', text: p.builderName }, !!p.landownerName && { icon: 'person', label: 'مالک زمین', text: p.landownerName },
        !!p.city && { icon: 'place', text: p.city }, { icon: 'share', label: 'پیشرفت', text: `${fa(p.progressPct)}٪` },
        !!p.plannedDeliveryDay && { icon: 'due', label: 'تحویل', text: showDay(p.plannedDeliveryDay) }, !!p.permitNo && { icon: 'regNo', label: 'پروانه', text: <bdi className="num">{p.permitNo}</bdi> },
      ]} />
      <Card title={`واحدها (${fa(p.unitCount)})`} actions={can(me, 'projects.write') ? <Button variant="secondary" onClick={() => setAdding(!adding)}>افزودن واحد</Button> : undefined}>
        <p className="mb-3 text-sm text-muted">ارزش پایه {<Money rials={p.totalValueRials} />} · {fa(p.committedCount)} واحد در معامله</p>
        {adding && <AddUnits projectId={p.id} onDone={() => { setAdding(false); q.reload(); }} />}
        {p.floors.length === 0 ? <p className="text-sm text-muted">هنوز واحدی ثبت نشده.</p> : (
          <div className="space-y-2">
            {p.floors.map((f) => (
              <div key={f.floor} className="flex items-start gap-2">
                <span className="w-14 shrink-0 pt-3 text-xs text-muted">طبقهٔ {fa(f.floor)}</span>
                <div className="flex flex-wrap gap-1">
                  {f.units.map((u) => (
                    <button key={u.id} type="button" onClick={() => setUnit(unit?.id === u.id ? null : u)} aria-pressed={unit?.id === u.id}
                      className={cx('press min-h-11 rounded-ctl border px-2 text-start text-xs', unit?.id === u.id && 'ring-2 ring-brand', u.committedBp >= 10000 ? 'border-bad bg-bad-soft' : u.committedBp > 0 ? 'border-warn bg-warn-soft' : 'border-ok bg-ok-soft')}>
                      <b className="block">{u.title}</b>{u.areaM2x100 ? `${fa(u.areaM2x100 / 100)} م²` : ''}{u.committedBp > 0 ? ` · ${fa(u.committedBp / 100)}٪` : ''}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <p className="flex flex-wrap gap-1 text-xs"><Badge tone="ok">آزاد</Badge><Badge tone="warn">بخشی در معامله</Badge><Badge tone="bad">کامل</Badge></p>
          </div>
        )}
      </Card>
      {unit && (
        <Card title={unit.title}>
          <MetaRow items={[{ icon: 'person', label: 'مالک', text: unit.ownerName }, { icon: 'share', label: 'در معامله', text: `${fa(unit.committedBp / 100)}٪` }]} />
          <p className="mt-1 text-sm">ارزش پایه <Money rials={unit.baseValueRials} /></p>
          <div className="mt-3"><Files ownerType="asset" ownerId={unit.id} title="عکس و نقشهٔ واحد" /></div>
        </Card>
      )}
      <Files ownerType="project" ownerId={p.id} title="عکس و نقشهٔ پروژه" />
    </div>
  );
}

function AddUnits(props: { projectId: number; onDone: () => void }) {
  const f = useForm({ floor: '', count: '1', areaM2: '', baseValueRials: null as number | null, first: '' });
  return (
    <form className="mb-3 space-y-2 rounded-ctl bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
      const n = Math.max(1, Math.min(50, Number(v.count) || 1));
      const units = Array.from({ length: n }, (_, i) => ({ floor: Number(v.floor), title: `${v.first || 'واحد'} ${fa(i + 1)}`, areaM2: v.areaM2 ? Number(v.areaM2) : undefined, baseValueRials: v.baseValueRials ?? 0 }));
      await post('projects.units', { id: props.projectId }, { units }, key);
      props.onDone();
    })}>
      <div className="grid grid-cols-2 gap-2">
        <Field label="طبقه" error={f.errors.units}><Input value={f.values.floor} onChange={(v) => f.set('floor', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="چند واحد"><Input value={f.values.count} onChange={(v) => f.set('count', v)} inputMode="numeric" dir="ltr" /></Field>
      </div>
      <Field label="نام (مثل: واحد طبقهٔ ۶)"><Input value={f.values.first} onChange={(v) => f.set('first', v)} /></Field>
      <Field label="متراژ هر واحد (م²)"><Input value={f.values.areaM2} onChange={(v) => f.set('areaM2', v)} inputMode="decimal" dir="ltr" /></Field>
      <Field label="ارزش پایه هر واحد"><MoneyInput rials={f.values.baseValueRials} onChange={(v) => f.set('baseValueRials', v)} /></Field>
      <FormError message={f.errors.form} />
      <Button type="submit" busy={f.busy}>{UI_LABEL.add}</Button>
    </form>
  );
}
