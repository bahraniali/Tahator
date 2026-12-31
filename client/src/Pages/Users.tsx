/**
 * Staff and portal users: roles, turning an account off or on, and a new password. Only the system manager sees this page.
 *
 * Rules: a person cannot change their own roles, account or password here; there is always at least one active system manager;
 *        turning someone off takes effect at once (with «برگرداندن»), not after a question.
 * Never: shows a password or lets one be read back.
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Badge, Button, cx, DataList, Dialog, Empty, ErrorBox, Field, FormError, Input, PageHeader, Skeleton, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { NAV_LABEL, STAFF_ROLE_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { useMe } from '../main.tsx';
import { usePageData } from '../lib/page.ts';

interface U { id: number; username: string; display_name: string; kind: string; party_id: number | null; active: number; roles: string[] }
const STAFF = ['admin', 'broker', 'intake', 'risk', 'appraiser', 'committee', 'commercial', 'legal', 'finance', 'inspector', 'viewer'];

/** Ready roles and the active new roles from Settings → «نقش‌ها». */
function useRoleOptions() {
  const q = useLoad(() => get<{ roles: { role: string; name: string | null; builtin: boolean; active: boolean }[] }>('roles.show'));
  const custom = (q.data?.roles ?? []).filter((r) => !r.builtin && r.active);
  return { keys: [...STAFF, ...custom.map((r) => r.role)], label: (k: string) => custom.find((r) => r.role === k)?.name ?? STAFF_ROLE_LABEL[k] ?? k };
}

function RolePicker(props: { value: string[]; onChange: (v: string[]) => void }) {
  const roles = useRoleOptions();
  return (
    <div className="flex flex-wrap gap-2">
      {roles.keys.map((r) => (
        <label key={r} className="flex min-h-11 items-center gap-2 rounded-ctl border border-line px-3 text-sm">
          <input type="checkbox" checked={props.value.includes(r)} onChange={() => props.onChange(props.value.includes(r) ? props.value.filter((x) => x !== r) : [...props.value, r])} />
          {roles.label(r)}
        </label>
      ))}
    </div>
  );
}

export function Users() {
  const me = useMe();
  const roles = useRoleOptions();
  const q = usePageData<U[]>();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<U | null>(null);
  return (
    <div>
      <PageHeader title={NAV_LABEL.users} actions={<Button onClick={() => setOpen(true)}>کاربر تازه</Button>} />
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {!q.data && !q.error && <Skeleton />}
      {q.data && (
        <DataList rows={q.data} rowKey={(u) => u.id} canOpen={(u) => u.id !== me.userId} onRow={setEdit} empty={<Empty icon="users" title="کاربری نیست" />}
          columns={[
            { label: 'نام', primary: true, cell: (u) => <span className={cx(!u.active && 'text-muted line-through')}>{u.display_name}</span> },
            { label: 'نام کاربری', cell: (u) => <span className="num">{u.username}</span> },
            { label: NAV_LABEL.roles, cell: (u) => <>{!u.active && <Badge tone="bad">خاموش</Badge>} {u.kind === 'party' ? <Badge>درگاه طرف</Badge> : u.roles.map(roles.label).join('، ')}</> },
          ]} />
      )}
      <NewUser open={open} onClose={() => setOpen(false)} onDone={() => { setOpen(false); q.reload(); }} />
      {edit && <EditUser u={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); q.reload(); }} />}
    </div>
  );
}

function NewUser(props: { open: boolean; onClose: () => void; onDone: () => void }) {
  const f = useForm({ username: '', displayName: '', password: '', roles: [] as string[] });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="کاربر تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('users.create', {}, v, key); f.reset(); props.onDone(); })}>
        <Field label="نام" error={f.errors.displayName}><Input value={f.values.displayName} onChange={(v) => f.set('displayName', v)} /></Field>
        <Field label="نام کاربری" error={f.errors.username}><Input value={f.values.username} onChange={(v) => f.set('username', v)} dir="ltr" autoComplete="off" /></Field>
        <Field label="رمز" hint="دست‌کم ۱۰ نویسه" error={f.errors.password}><Input type="password" value={f.values.password} onChange={(v) => f.set('password', v)} dir="ltr" autoComplete="new-password" /></Field>
        <Field label={NAV_LABEL.roles} error={f.errors.roles}><RolePicker value={f.values.roles} onChange={(v) => f.set('roles', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ساختن</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function EditUser(props: { u: U; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const u = props.u;
  const f = useForm({ roles: u.roles });
  const pw = useForm({ password: '' });
  const [err, setErr] = useState<string | undefined>();
  const setActive = async (active: boolean) => {
    setErr(undefined);
    try { await post('users.active', { id: u.id }, { active }); } catch (e) { setErr((e as Error).message); return; }
    props.onDone();
    if (!active) toast({ tone: 'ok', text: `${u.display_name} خاموش شد.`, undo: () => void post('users.active', { id: u.id }, { active: true }).then(props.onDone) });
  };
  return (
    <Dialog open onClose={props.onClose} title={u.display_name}>
      <div className="space-y-5">
        {u.kind === 'staff' && (
          <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('users.roles', { id: u.id }, v, key); toast({ tone: 'ok', text: 'نقش‌ها ذخیره شد.' }); props.onDone(); })}>
            <RolePicker value={f.values.roles} onChange={(v) => f.set('roles', v)} />
            {f.errors.roles && <p className="text-sm text-bad">{f.errors.roles}</p>}
            <FormError message={f.errors.form} />
            <Button type="submit" busy={f.busy}>ثبت نقش‌ها</Button>
          </form>
        )}
        <form className="space-y-3 border-t border-line pt-4" onSubmit={pw.submit(async (v, key) => { await post('users.password', { id: u.id }, v, key); pw.reset(); toast({ tone: 'ok', text: 'رمز تازه ثبت شد.' }); })}>
          <Field label="رمز تازه" hint="دست‌کم ۱۰ نویسه" error={pw.errors.password}>
            <Input type="password" value={pw.values.password} onChange={(v) => pw.set('password', v)} dir="ltr" autoComplete="new-password" />
          </Field>
          <FormError message={pw.errors.form} />
          <Button type="submit" variant="secondary" busy={pw.busy}>{UI_LABEL.save}</Button>
        </form>
        <div className="border-t border-line pt-4">
          {u.active
            ? <Button variant="danger" onClick={() => void setActive(false)}>خاموش کردن</Button>
            : <Button variant="secondary" onClick={() => void setActive(true)}>روشن کردن</Button>}
          <FormError message={err} />
        </div>
      </div>
    </Dialog>
  );
}
