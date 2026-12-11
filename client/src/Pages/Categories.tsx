/**
 * Settings → «دسته‌بندی‌ها»: the fixed tree of goods and services; the manager adds a category or subcategory and switches one off or on.
 *
 * Rules: nothing is deleted or renamed (old offerings and requests keep their category); switching off hides a node from pickers,
 *        with «برگرداندن» in the toast; every change goes through the server, which checks settings.write.
 * Never: decides a permission here; free-text categories.
 */
import { useState } from 'react';
import { usePageData } from '../lib/page.ts';
import { post } from '../lib/api.ts';
import { Button, Card, cx, Dialog, ErrorBox, Field, FormError, Input, PageHeader, Segmented, Skeleton, useForm, useToast } from '../Components/ui.tsx';
import { loadCategories, type CategoryNode } from '../Components/CategoryPicker.tsx';
import { NAV_LABEL, UI_LABEL } from '../../../shared/glossary.ts';

export function Categories() {
  const q = usePageData<CategoryNode[]>();
  const [kind, setKind] = useState<'goods' | 'service'>('goods');
  const [adding, setAdding] = useState(false);
  const reload = () => { void loadCategories(true); q.reload(); };
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  const tops = (q.data ?? []).filter((t) => t.kind === kind);
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.categories} subtitle="دستهٔ به‌کاررفته پاک نمی‌شود؛ خاموش کنید تا در فرم‌ها دیده نشود." actions={<Button onClick={() => setAdding(true)}>دستهٔ تازه</Button>} />
      <Segmented label="کالا یا خدمات" active={kind} onChange={(k) => setKind(k as 'goods')} options={[{ key: 'goods', label: 'کالا' }, { key: 'service', label: 'خدمات' }]} />
      {adding && <AddForm kind={kind} onDone={() => { setAdding(false); reload(); }} onClose={() => setAdding(false)} />}
      {!q.data ? <Skeleton lines={6} /> : (
        <div className="grid gap-3 md:grid-cols-2">
          {tops.map((t) => <TopCard key={t.id} top={t} onChange={reload} />)}
        </div>
      )}
    </div>
  );
}

function TopCard(props: { top: CategoryNode; onChange: () => void }) {
  const t = props.top;
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [units, setUnits] = useState(false);
  const toggle = async (n: CategoryNode) => {
    await post('categories.active', { id: n.id }, { active: !n.active });
    toast(n.active
      ? { tone: 'ok', text: `«${n.name}» خاموش شد.`, undo: () => void post('categories.active', { id: n.id }, { active: true }).then(props.onChange) }
      : { tone: 'ok', text: `«${n.name}» روشن شد.` });
    props.onChange();
  };
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h2 className={cx('font-bold', !t.active && 'text-muted line-through')}>{t.name}</h2>
          {t.units.length > 0 && <p className="text-xs text-muted">واحد پیش‌فرض: {t.units[0]}{t.units.length > 1 ? ` (و ${t.units.slice(1).join('، ')})` : ''}</p>}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button variant="quiet" icon="unit" onClick={() => setUnits(true)}>واحدها</Button>
          <Button variant="ghost" onClick={() => void toggle(t)}>{t.active ? 'خاموش کردن' : 'روشن کردن'}</Button>
        </div>
      </div>
      {units && <UnitsDialog top={t} onClose={() => setUnits(false)} onDone={() => { setUnits(false); props.onChange(); }} />}
      <div className="flex flex-wrap gap-2" role="list" aria-label={`زیردسته‌های ${t.name}`}>
        {t.children.map((c) => (
          <button key={c.id} type="button" role="listitem" aria-pressed={c.active} title={c.active ? 'لمس برای خاموش کردن' : 'لمس برای روشن کردن'} onClick={() => void toggle(c)}
            className={cx('press min-h-11 rounded-ctl border px-3 text-sm', c.active ? 'border-line bg-surface text-ink' : 'border-dashed border-line text-muted line-through')}>
            {c.name}
          </button>
        ))}
        {!adding && <button type="button" className="press min-h-11 rounded-ctl border border-dashed border-brand px-3 text-sm font-semibold text-brand" onClick={() => setAdding(true)}>+ زیردسته</button>}
      </div>
      {adding && <div className="mt-3"><AddForm parent={t} onDone={() => { setAdding(false); props.onChange(); }} onClose={() => setAdding(false)} /></div>}
    </Card>
  );
}

/** The units of a group and each of its items; the first unit of each is its default (a need's amount starts in it). */
function UnitsDialog(props: { top: CategoryNode; onClose: () => void; onDone: () => void }) {
  const nodes = [props.top, ...props.top.children];
  const f = useForm(Object.fromEntries(nodes.map((n) => [String(n.id), n.units.join('، ')])) as Record<string, string>);
  return (
    <Dialog open onClose={props.onClose} title={`واحدهای «${props.top.name}»`}>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        for (const n of nodes) {
          const next = (v[String(n.id)] ?? '').split(/[،,]/).map((x) => x.trim()).filter(Boolean);
          if (next.join('، ') !== n.units.join('، ')) await post('categories.units', { id: n.id }, { units: next }, `${key}-${n.id}`);
        }
        props.onDone();
      })}>
        <p className="text-sm text-muted">با «،» جدا کنید؛ واحد اول، واحد پیش‌فرض است.</p>
        {nodes.map((n) => (
          <Field key={n.id} label={n.id === props.top.id ? `همهٔ ${n.name}` : n.name} error={f.errors[String(n.id)]}>
            <Input value={f.values[String(n.id)] ?? ''} onChange={(x) => f.set(String(n.id), x)} />
          </Field>
        ))}
        <FormError message={f.errors.form || f.errors.units} />
        <div className="flex gap-2"><Button type="submit" icon="selected" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function AddForm(props: { parent?: CategoryNode; kind?: 'goods' | 'service'; onDone: () => void; onClose: () => void }) {
  const f = useForm({ name: '', units: '' });
  return (
    <form className="space-y-2 rounded-card border border-line bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
      await post('categories.add', {}, { name: v.name, units: v.units || undefined, parentId: props.parent?.id, kind: props.parent ? undefined : props.kind }, key);
      f.reset(); props.onDone();
    })}>
      <p className="text-sm font-semibold">{props.parent ? `زیردستهٔ تازه در «${props.parent.name}»` : props.kind === 'service' ? 'دستهٔ تازهٔ خدمات' : 'دستهٔ تازهٔ کالا'}</p>
      <Input value={f.values.name} onChange={(v) => f.set('name', v)} placeholder="نام" />
      {f.errors.name && <p className="text-sm text-bad" role="alert">{f.errors.name}</p>}
      {!props.parent && <Input value={f.values.units} onChange={(v) => f.set('units', v)} placeholder="واحدها، مثل: تن، کیسه" />}
      <FormError message={f.errors.form} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.add}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
    </form>
  );
}
