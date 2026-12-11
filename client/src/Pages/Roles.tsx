/**
 * Settings → «نقش‌ها»: each role with how many people hold it and what it may do; «نقش تازه» by ticking permissions (optionally copied
 * from a ready role, whose tasks it then takes); a ready role's permissions can be changed and put back; and the risk committee's limit
 * (a deal below it is approved without the committee, decision 0034).
 *
 * Rules: built from the server's own permission table (the same one that guards every route), so it cannot disagree; sensitive
 *        permissions carry a warning; the system manager is locked; «پیش‌فرض» offers «برگرداندن» instead of a question.
 * Never: decides a permission here; shows permissions a role does not have as if it had them.
 */
import { useState } from 'react';
import { usePageData } from '../lib/page.ts';
import { get, post } from '../lib/api.ts';
import { can, useMe } from '../main.tsx';
import { Icon } from '../lib/icons.tsx';
import { Badge, Button, Card, cx, Dialog, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { Link } from '../lib/router.tsx';
import { NAV_LABEL, PERMISSION_GROUPS, PERMISSION_LABEL, STAFF_ROLE_LABEL, UI_LABEL } from '../../../shared/glossary.ts';

export interface RoleInfo { role: string; name: string | null; builtin: boolean; changed: boolean; baseRole: string | null; active: boolean; locked: boolean; people: number; permissions: string[] }
interface Data { roles: RoleInfo[]; portal: { people: number }; all: string[]; sensitive: string[]; defaults: Record<string, string[]> }

export const roleLabel = (r: Pick<RoleInfo, 'role' | 'name'>) => r.name ?? STAFF_ROLE_LABEL[r.role] ?? r.role;

function People(props: { n: number }) {
  return (
    <span className={cx('flex items-center gap-1 text-sm', props.n ? 'text-muted' : 'text-muted opacity-60')}>
      <Icon of="users" size="badge" /> <span className="num-tab">{props.n.toLocaleString('fa-IR')}</span>
    </span>
  );
}

/** The committee limit: a deal whose biggest side is below it skips the risk committee (0 = every deal goes to the committee). */
function CommitteeLimit() {
  const me = useMe();
  const toast = useToast();
  const cur = useLoad(() => get<{ limitRials: number }>('settings.committeeLimit'));
  const [v, setV] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  if (!cur.data) return null;
  const value = v ?? cur.data.limitRials;
  const save = async () => {
    setBusy(true);
    try { await post('settings.setCommitteeLimit', {}, { limitRials: value ?? 0 }); toast({ tone: 'ok', text: 'سقف کمیته ثبت شد.' }); cur.reload(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Card title="سقف کمیته ریسک">
      <p className="mb-2 text-sm text-muted">معاملهٔ کوچک‌تر از این سقف بدون کمیته و خودکار تأیید می‌شود (اگر هیچ طرفی از سقف اعتبارش بیشتر نگیرد). صفر یعنی همه به کمیته می‌روند.</p>
      {can(me, 'settings.write') ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Field label="سقف"><MoneyInput id="committee-limit" rials={value} onChange={setV} /></Field></div>
          <Button busy={busy} onClick={save}>{UI_LABEL.save}</Button>
        </div>
      ) : <p className="text-sm">{value ? <Money rials={value} /> : 'همه به کمیته می‌روند'}</p>}
    </Card>
  );
}

const FEATURE_TEXT: Record<string, [string, string]> = {
  liquidity: ['نقدشوندگی', 'بازخرید، انتقال و خرید سهم تأمین‌کننده'],
  investors: ['سرمایه‌گذاران', 'حساب سرمایه، سقف ریسک و واسطه‌گری مالی'],
  dispute_ladder: ['نردبان اختلاف', 'پله‌های بعد از ثبت مشکل روی تعهد، با مهلت و جریمه'],
};

/** Parts of the product the pilot keeps off (decision 0037); turning one on shows its menu and pages again. */
function Features() {
  const me = useMe();
  const toast = useToast();
  const cur = useLoad(() => get<{ on: string[]; all: string[] }>('settings.features'));
  const [busy, setBusy] = useState('');
  if (!cur.data) return null;
  const flip = async (f: string) => {
    const next = cur.data!.on.includes(f) ? cur.data!.on.filter((x) => x !== f) : [...cur.data!.on, f];
    setBusy(f);
    try { await post('settings.setFeatures', {}, { on: next }); toast({ tone: 'ok', text: 'ثبت شد. صفحه را دوباره باز کنید تا منو عوض شود.' }); cur.reload(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(''); }
  };
  return (
    <Card title="بخش‌های اضافه">
      <ul className="divide-y divide-line">
        {cur.data.all.map((f) => {
          const on = cur.data!.on.includes(f);
          return (
            <li key={f} className="flex min-h-11 items-center gap-2 py-1">
              <span className="flex-1"><span className="block font-semibold">{FEATURE_TEXT[f]?.[0] ?? f}</span><span className="block text-xs text-muted">{FEATURE_TEXT[f]?.[1]}</span></span>
              {can(me, 'settings.write')
                ? <Button variant={on ? 'primary' : 'secondary'} busy={busy === f} onClick={() => flip(f)}>{on ? 'روشن' : 'خاموش'}</Button>
                : <Badge>{on ? 'روشن' : 'خاموش'}</Badge>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function Roles() {
  const q = usePageData<Data>();
  const [edit, setEdit] = useState<RoleInfo | 'new' | null>(null);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.roles} actions={<>
        <Button onClick={() => setEdit('new')}>نقش تازه</Button>
        <Link to="/users" className="flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-brand"><Icon of="users" /> {NAV_LABEL.users}</Link>
      </>} />
      <CommitteeLimit />
      <Features />
      {!q.data ? <Skeleton lines={6} /> : (
        <div className="grid gap-3 md:grid-cols-2">
          {q.data.roles.map((r) => <RoleCard key={r.role} r={r} data={q.data!} onEdit={() => setEdit(r)} onChange={q.reload} />)}
          <Card>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-bold">درگاه طرف‌ها</h2>
              <People n={q.data.portal.people} />
            </div>
            <p className="flex items-center gap-2 text-sm"><Icon of="cases" size="badge" /> فقط پرونده‌های خودش</p>
            <p className="mt-1 flex items-center gap-2 text-sm"><Icon of="camera" size="badge" /> {PERMISSION_LABEL['evidence.write']}</p>
          </Card>
        </div>
      )}
      {q.data && edit && <RoleEditor data={q.data} r={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); q.reload(); }} />}
    </div>
  );
}

function RoleCard(props: { r: RoleInfo; data: Data; onEdit: () => void; onChange: () => void }) {
  const toast = useToast();
  const r = props.r;
  const reset = async () => {
    const before = r.permissions;
    await post('roles.reset', { key: r.role }, {});
    toast({ tone: 'ok', text: `«${roleLabel(r)}» به پیش‌فرض برگشت.`, undo: () => void post('roles.save', { key: r.role }, { permissions: before }).then(props.onChange) });
    props.onChange();
  };
  const toggle = async () => {
    try { await post('roles.active', { key: r.role }, { active: !r.active }); props.onChange(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className={cx('font-bold', !r.active && 'text-muted line-through')}>{roleLabel(r)}</h2>
          <div className="flex flex-wrap gap-1">
            {!r.builtin && <Badge tone="brand">نقش تازه</Badge>}
            {r.changed && <Badge tone="warn">تغییر داده‌شده</Badge>}
            {r.baseRole && <Badge>کارهای {STAFF_ROLE_LABEL[r.baseRole]}</Badge>}
          </div>
        </div>
        <People n={r.people} />
      </div>
      {r.locked ? <p className="flex items-center gap-2 text-sm"><Icon of="locked" size="badge" /> همهٔ کارها (قفل)</p> : (
        <div className="space-y-2">
          {PERMISSION_GROUPS.map((g) => {
            const has = g.perms.filter((p) => r.permissions.includes(p));
            if (!has.length) return null;
            return (
              <div key={g.label} className="flex gap-2 text-sm">
                <span className="w-24 shrink-0 text-muted">{g.label}</span>
                <span className="flex flex-wrap content-start items-start gap-1">
                  {has.map((p) => <span key={p} className={cx('rounded-full px-2 py-0.5 text-xs', props.data.sensitive.includes(p) ? 'bg-warn-soft text-warn' : 'bg-sunken')}>{PERMISSION_LABEL[p] ?? p}</span>)}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {!r.locked && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={props.onEdit}>ویرایش</Button>
          {r.changed && <Button variant="ghost" onClick={() => void reset()}>پیش‌فرض</Button>}
          {!r.builtin && <Button variant="ghost" onClick={() => void toggle()}>{r.active ? 'خاموش کردن' : 'روشن کردن'}</Button>}
        </div>
      )}
    </Card>
  );
}

function RoleEditor(props: { data: Data; r: RoleInfo | null; onClose: () => void; onDone: () => void }) {
  const r = props.r;
  const f = useForm({ name: r?.name ?? '', baseRole: r?.baseRole ?? '', permissions: r?.permissions ?? ([] as string[]) });
  const toggle = (p: string) => f.set('permissions', f.values.permissions.includes(p) ? f.values.permissions.filter((x) => x !== p) : [...f.values.permissions, p]);
  const custom = !r || !r.builtin;
  const ready = props.data.roles.filter((x) => x.builtin && !x.locked);
  return (
    <Dialog open onClose={props.onClose} title={r ? `ویرایش «${roleLabel(r)}»` : 'نقش تازه'}>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        const body = { name: custom ? v.name : undefined, baseRole: custom ? v.baseRole || null : undefined, permissions: v.permissions };
        if (r) await post('roles.save', { key: r.role }, body, key); else await post('roles.create', {}, body, key);
        props.onDone();
      })}>
        {custom && <Field label="نام" error={f.errors.name}><Input id="role-name" value={f.values.name} onChange={(v) => f.set('name', v)} placeholder="مثل: حقوقی ارشد" /></Field>}
        {custom && (
          <Field label="کپی از (کارها و تأییدهای همین نقش را هم می‌گیرد)" error={f.errors.baseRole}>
            <Select value={f.values.baseRole} placeholder="هیچ‌کدام" onChange={(v) => { f.set('baseRole', v); if (v) f.set('permissions', [...(props.data.defaults[v] ?? [])]); }}
              options={ready.map((x) => ({ value: x.role, label: roleLabel(x) }))} />
          </Field>
        )}
        <fieldset className="space-y-3">
          <legend className="mb-1 text-sm font-medium">دسترسی‌ها</legend>
          {PERMISSION_GROUPS.map((g) => (
            <div key={g.label}>
              <p className="mb-1 text-xs font-bold text-muted">{g.label}</p>
              <div className="flex flex-wrap gap-2">
                {g.perms.map((p) => {
                  const warn = props.data.sensitive.includes(p);
                  return (
                    <label key={p} className={cx('flex min-h-11 items-center gap-2 rounded-ctl border px-3 text-sm', warn ? 'border-warn' : 'border-line')}>
                      <input type="checkbox" checked={f.values.permissions.includes(p)} onChange={() => toggle(p)} />
                      {PERMISSION_LABEL[p] ?? p}{warn && <span className="text-xs text-warn">حساس</span>}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
          {f.errors.permissions && <p className="text-sm text-bad" role="alert">{f.errors.permissions}</p>}
        </fieldset>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}
