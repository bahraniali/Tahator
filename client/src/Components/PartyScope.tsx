/**
 * A supplier's activity scope on its page (decision 0039): the goods and services it works in, picked from the category table group by
 * group, and the cities or provinces where it works; «whom to ask for a price» suggests suppliers by it. Also the party's history of
 * deleted needs and agreements.
 *
 * Rules: a whole group or single items may be picked; no area means everywhere; the server checks every id and the permission.
 * Never: free text in place of an item of the table; decides who may edit (the server refuses without parties.write).
 */
import { useEffect, useState } from 'react';
import { post } from '../lib/api.ts';
import { Icon } from '../lib/icons.tsx';
import { Badge, Button, Card, Chips, Dialog, Field, FormError, Input, Select, useForm } from './ui.tsx';
import { loadCategories, type CategoryNode } from './CategoryPicker.tsx';
import { showInstant } from '../../../shared/time.ts';
import { UI_LABEL } from '../../../shared/glossary.ts';

export interface Scope { categoryIds: number[]; regions: string[] }

function useTree() {
  const [tree, setTree] = useState<CategoryNode[] | null>(null);
  useEffect(() => { loadCategories().then(setTree, () => setTree([])); }, []);
  return tree;
}

/** The names of the picked items, a whole group shown as «همهٔ …». */
function scopeNames(tree: CategoryNode[], ids: number[]): string[] {
  const set = new Set(ids);
  const out: string[] = [];
  for (const t of tree) {
    if (set.has(t.id)) { out.push(`همهٔ ${t.name}`); continue; }
    for (const c of t.children) if (set.has(c.id)) out.push(c.name);
  }
  return out;
}

export function ScopeCard(props: { partyId: number; scope: Scope; canEdit: boolean; onDone: () => void }) {
  const tree = useTree();
  const [open, setOpen] = useState(false);
  const names = tree ? scopeNames(tree, props.scope.categoryIds) : [];
  return (
    <Card title="حوزهٔ کار" actions={props.canEdit ? <Button variant="secondary" icon="category" onClick={() => setOpen(true)}>{UI_LABEL.edit}</Button> : undefined}>
      {props.scope.categoryIds.length === 0
        ? <p className="flex items-center gap-1 text-sm text-warn"><Icon of="warning" size="badge" />حوزهٔ کار ثبت نشده؛ این تأمین‌کننده در پیشنهادهای «از چه کسانی قیمت بخواهیم» نمی‌آید.</p>
        : <div className="flex flex-wrap gap-1">{names.map((n) => <Badge key={n}>{n}</Badge>)}</div>}
      <p className="mt-2 flex items-center gap-1 text-sm text-muted"><Icon of="place" size="badge" />{props.scope.regions.length ? props.scope.regions.join('، ') : 'همه‌جا'}</p>
      {open && tree && <ScopeDialog partyId={props.partyId} scope={props.scope} tree={tree} onClose={() => setOpen(false)} onDone={() => { setOpen(false); props.onDone(); }} />}
    </Card>
  );
}

function ScopeDialog(props: { partyId: number; scope: Scope; tree: CategoryNode[]; onClose: () => void; onDone: () => void }) {
  const f = useForm({ ids: props.scope.categoryIds.map(String), regions: props.scope.regions.join('، ') });
  const [kind, setKind] = useState<'goods' | 'service'>('goods');
  const groups = props.tree.filter((t) => t.kind === kind);
  return (
    <Dialog open onClose={props.onClose} title="حوزهٔ کار">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('parties.scope', { id: props.partyId }, { categoryIds: v.ids.map(Number), regions: v.regions.split(/[،,]/).map((x) => x.trim()).filter(Boolean) }, key);
        props.onDone();
      })}>
        <Select label="کالا یا خدمات" value={kind} onChange={(x) => setKind(x as 'goods')}
          options={[{ value: 'goods', label: 'کالا', icon: 'kindGoods' }, { value: 'service', label: 'خدمات', icon: 'kindService' }]} />
        <div className="space-y-2" data-scope-groups>
          {groups.map((t) => {
            const whole = f.values.ids.includes(String(t.id));
            const picked = t.children.filter((c) => f.values.ids.includes(String(c.id))).length;
            return (
              <details key={t.id} className="rounded-card border border-line" open={whole || picked > 0}>
                <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-3 font-semibold">
                  <span>{t.name}</span>
                  {(whole || picked > 0) && <Badge tone="brand">{whole ? 'همه' : picked.toLocaleString('fa-IR')}</Badge>}
                </summary>
                <div className="p-3 pt-0">
                  <Chips label={t.name} value={f.values.ids.filter((id) => id === String(t.id) || t.children.some((c) => String(c.id) === id))}
                    onChange={(sel) => {
                      const T = String(t.id);
                      const rest = f.values.ids.filter((id) => id !== T && !t.children.some((c) => String(c.id) === id));
                      // «همهٔ …» alone stands for the whole group; picking an item after it narrows the group to the items
                      const next = sel.includes(T) && !whole ? [T] : whole ? sel.filter((id) => id !== T) : sel;
                      f.set('ids', [...rest, ...next]);
                    }}
                    options={[{ value: String(t.id), label: `همهٔ ${t.name}` }, ...t.children.map((c) => ({ value: String(c.id), label: c.name }))]} />
                </div>
              </details>
            );
          })}
        </div>
        {f.errors.categoryIds && <p className="text-sm text-bad" role="alert">{f.errors.categoryIds}</p>}
        <Field label="شهرها یا استان‌ها" hint="با «،» جدا کنید؛ خالی یعنی همه‌جا کار می‌کند." error={f.errors.regions}>
          <Input id="scope-regions" value={f.values.regions} onChange={(x) => f.set('regions', x)} placeholder="مثلاً تهران، کرج" />
        </Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" icon="selected" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

export interface DeletedLine { action: 'need.delete' | 'agreement.delete'; at: string; by: string | null; title: string; number: string | null; reason: string }

/** What was deleted about this party: the only trace left of a deleted need or agreement. */
export function DeletedHistory(props: { lines: DeletedLine[] }) {
  if (!props.lines.length) return null;
  return (
    <Card title="حذف‌شده‌ها">
      <ul className="divide-y divide-line text-sm">
        {props.lines.map((l, i) => (
          <li key={i} className="py-2">
            <p className="flex items-center gap-1.5 font-medium"><Icon of="remove" size="badge" className="text-muted" />
              {l.action === 'need.delete' ? 'نیاز' : 'توافق'} {l.number ? <bdi className="num">{l.number}</bdi> : null} «{l.title}»</p>
            <p className="text-muted">{l.reason}</p>
            <p className="text-xs text-muted">{showInstant(l.at)}{l.by ? ` · ${l.by}` : ''}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
