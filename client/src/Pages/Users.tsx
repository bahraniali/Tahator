/**
 * Staff users and their roles. Only the system manager sees this page.
 *
 * Rules: a person cannot change their own roles; there is always at least one system manager.
 * Never: shows a password or lets one be read back.
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { Badge, Button, DataList, Dialog, Empty, ErrorBox, Field, FormError, Input, PageHeader, Skeleton, useForm, useToast } from '../Components/ui.tsx';
import { STAFF_ROLE_LABEL } from '../../../shared/glossary.ts';
import { useMe } from '../main.tsx';
import { usePageData } from '../lib/page.ts';

interface U { id: number; username: string; display_name: string; kind: string; party_id: number | null; active: number; roles: string[] }
const STAFF = ['admin', 'broker', 'risk', 'appraiser', 'committee', 'legal', 'finance', 'inspector'];

function RolePicker(props: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {STAFF.map((r) => (
        <label key={r} className="flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm">
          <input type="checkbox" checked={props.value.includes(r)} onChange={() => props.onChange(props.value.includes(r) ? props.value.filter((x) => x !== r) : [...props.value, r])} />
          {STAFF_ROLE_LABEL[r]}
        </label>
      ))}
    </div>
  );
}

export function Users() {
  const me = useMe();
  const q = usePageData<U[]>();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<U | null>(null);
  return (
    <div>
      <PageHeader title="کاربران" subtitle="کارکنان و نقش‌هایشان. طرف‌ها دسترسی درگاه را از صفحه خودشان می‌گیرند." actions={<Button onClick={() => setOpen(true)}>کاربر تازه</Button>} />
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {!q.data && !q.error && <Skeleton />}
      {q.data && (
        <DataList rows={q.data} rowKey={(u) => u.id} onRow={(u) => u.kind === 'staff' && u.id !== me.userId && setEdit(u)} empty={<Empty title="کاربری نیست" text="" />}
          columns={[
            { label: 'نام', primary: true, cell: (u) => u.display_name },
            { label: 'نام کاربری', cell: (u) => <span className="num">{u.username}</span> },
            { label: 'نقش‌ها', cell: (u) => (u.kind === 'party' ? <Badge>درگاه طرف</Badge> : u.roles.map((r) => STAFF_ROLE_LABEL[r] ?? r).join('، ')) },
          ]} />
      )}
      <NewUser open={open} onClose={() => setOpen(false)} onDone={() => { setOpen(false); q.reload(); }} />
      {edit && <EditRoles u={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); q.reload(); }} />}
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
        <Field label="رمز اولیه (دست‌کم ۱۰ نویسه)" error={f.errors.password}><Input type="password" value={f.values.password} onChange={(v) => f.set('password', v)} dir="ltr" autoComplete="new-password" /></Field>
        <Field label="نقش‌ها" error={f.errors.roles}><RolePicker value={f.values.roles} onChange={(v) => f.set('roles', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}

function EditRoles(props: { u: U; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const f = useForm({ roles: props.u.roles });
  return (
    <Dialog open onClose={props.onClose} title={`نقش‌های ${props.u.display_name}`}>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('users.roles', { id: props.u.id }, v, key); toast({ tone: 'ok', text: 'نقش‌ها ذخیره شد.' }); props.onDone(); })}>
        <RolePicker value={f.values.roles} onChange={(v) => f.set('roles', v)} />
        {f.errors.roles && <p className="text-sm text-bad">{f.errors.roles}</p>}
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ذخیره</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}
