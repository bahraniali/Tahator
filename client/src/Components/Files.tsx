/**
 * Files of one record: a photo gallery on top, then plans, receipts and the rest with their labels; upload with a label (and a floor
 * for a project plan), up to 85 MB, photos straight from the camera.
 *
 * Rules: files go through the server (encrypted at rest, type read from the first bytes, access checked on every download);
 *        CAD and ZIP files are only downloaded, never opened here; a unit shows its project's plans for its floor as «از پروژه».
 * Never: links a file by a public address.
 */
import { useRef, useState } from 'react';
import { get, href, postFile } from '../lib/api.ts';
import { Badge, Button, Card, cx, Empty, Field, Input, Select, useLoad, useToast } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { DOC_KIND_LABEL } from '../../../shared/glossary.ts';
import { DocActions } from './Attach.tsx';
import { showInstant } from '../../../shared/time.ts';

interface Doc { id: number; name: string; mime: string; kind: string; floor: number | null; size: number; createdAt: string; inherited?: boolean; removable?: boolean }

export async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

const MAX = 85 * 1024 * 1024;
const SHOWABLE = ['image/jpeg', 'image/png', 'image/webp'];
const ACCEPT = 'image/*,application/pdf,application/zip,.dwg,.dxf,.dwf,.ifc,.skp,.rvt,.txt';
const size = (n: number) => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} مگابایت` : `${Math.max(1, Math.round(n / 1024)).toLocaleString('fa-IR')} کیلوبایت`;

export function Files(props: { ownerType: string; ownerId: number; title?: string; canUpload?: boolean }) {
  const q = useLoad(() => get<Doc[]>('documents.list', { ownerType: props.ownerType, ownerId: props.ownerId }), [props.ownerType, props.ownerId]);
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState('photo');
  const [floor, setFloor] = useState('');
  const toast = useToast();
  const upload = async (files: FileList | null) => {
    const list = [...(files ?? [])];
    if (!list.length) return;
    setBusy(true); setErr(null);
    try {
      for (const file of list) {
        if (file.size > MAX) throw new Error(`«${file.name}» بیشتر از ۸۵ مگابایت است.`);
        await postFile('documents.put', { ownerType: props.ownerType, ownerId: props.ownerId, name: file.name, kind, floor: kind.startsWith('plan_') && floor ? floor : undefined }, file);
      }
      toast({ tone: 'ok', text: list.length > 1 ? `${list.length.toLocaleString('fa-IR')} فایل ثبت شد.` : 'فایل ثبت شد.' });
      q.reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  const docs = q.data ?? [];
  const gallery = docs.filter((d) => SHOWABLE.includes(d.mime));
  const rest = docs.filter((d) => !SHOWABLE.includes(d.mime));
  return (
    <Card title={props.title ?? 'فایل‌ها'}>
      {props.canUpload !== false && (
        <div className="mb-3 space-y-2 rounded-ctl bg-sunken p-3">
          <Field label="برچسب"><Select value={kind} onChange={setKind} options={Object.entries(DOC_KIND_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
          {props.ownerType === 'project' && kind.startsWith('plan_') && <Field label="طبقه (خالی = همهٔ طبقه‌ها)"><Input value={floor} onChange={setFloor} inputMode="numeric" dir="ltr" /></Field>}
          <Button variant="secondary" busy={busy} onClick={() => input.current?.click()}><Icon of="upload" />افزودن فایل</Button>
          <p className="text-xs text-muted">عکس، PDF، نقشه (DWG، DXF، DWF، IFC، SKP، RVT) یا ZIP · تا ۸۵ مگابایت</p>
          <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e: { target: HTMLInputElement }) => upload(e.target.files)} />
        </div>
      )}
      {err && <p className="mb-2 text-sm text-bad" role="alert">{err}</p>}
      {q.data && (docs.length === 0 ? <Empty icon="open" title="فایلی نیست" /> : (
        <>
          {gallery.length > 0 && (
            <div className="mb-3 grid grid-cols-3 gap-2" role="list" aria-label="گالری">
              {gallery.map((d) => (
                <div key={d.id} role="listitem">
                  <a href={href('documents.download', { id: d.id })} target="_blank" rel="noopener" className="relative block aspect-square overflow-hidden rounded-ctl bg-sunken">
                    <img src={href('documents.download', { id: d.id })} alt={d.name} loading="lazy" className="size-full object-cover" />
                    <span className="absolute bottom-1 start-1 rounded bg-black/60 px-1 text-[11px] text-white">{DOC_KIND_LABEL[d.kind] ?? d.kind}</span>
                  </a>
                  {d.removable && <DocActions doc={d} ownerType={props.ownerType} ownerId={props.ownerId} onChange={q.reload} />}
                </div>
              ))}
            </div>
          )}
          <ul className="divide-y divide-line text-sm">
            {rest.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <a className={cx('block truncate text-brand')} href={href('documents.download', { id: d.id })} target="_blank" rel="noopener">{d.name}</a>
                  <span className="flex flex-wrap gap-1 text-xs text-muted">
                    <Badge>{DOC_KIND_LABEL[d.kind] ?? d.kind}</Badge>
                    {d.floor != null && <Badge>طبقهٔ {d.floor.toLocaleString('fa-IR')}</Badge>}
                    {d.inherited && <Badge tone="brand">از پروژه</Badge>}
                    <span>{size(d.size)}</span>
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end text-xs text-muted">{showInstant(d.createdAt)}{d.removable && <DocActions doc={d} ownerType={props.ownerType} ownerId={props.ownerId} onChange={q.reload} />}</span>
              </li>
            ))}
          </ul>
        </>
      ))}
    </Card>
  );
}
