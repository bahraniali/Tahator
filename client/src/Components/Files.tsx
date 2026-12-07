/**
 * Files of one record: list, download and upload (photo or PDF), with the size limit stated before choosing.
 *
 * Rules: files go through the server (encrypted at rest, access checked on every download); a phone can take a photo directly.
 * Never: links a file by a public address.
 */
import { useRef, useState } from 'react';
import { get, href, post } from '../lib/api.ts';
import { Button, Card, Empty, useLoad, useToast } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { showInstant } from '../../../shared/time.ts';

interface Doc { id: number; name: string; mime: string; size: number; createdAt: string }

export async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

export function Files(props: { ownerType: string; ownerId: number; title?: string; canUpload?: boolean }) {
  const q = useLoad(() => get<Doc[]>('documents.list', { ownerType: props.ownerType, ownerId: props.ownerId }), [props.ownerType, props.ownerId]);
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const upload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setBusy(true); setErr(null);
    try {
      if (file.size > 15 * 1024 * 1024) throw new Error('حجم فایل بیشتر از ۱۵ مگابایت است.');
      await post('documents.upload', {}, { ownerType: props.ownerType, ownerId: props.ownerId, name: file.name, mime: file.type, base64: await fileToBase64(file) });
      toast({ tone: 'ok', text: 'فایل ثبت شد.' });
      q.reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  return (
    <Card title={props.title ?? 'فایل‌ها'} actions={props.canUpload !== false ? <Button variant="secondary" busy={busy} onClick={() => input.current?.click()}><Icon of="upload" />افزودن فایل</Button> : undefined}>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e: { target: HTMLInputElement }) => upload(e.target.files)} />
      <p className="mb-2 text-xs text-muted">عکس یا PDF · تا ۱۵ مگابایت</p>
      {err && <p className="mb-2 text-sm text-bad" role="alert">{err}</p>}
      {q.data && (q.data.length === 0 ? <Empty icon="open" title="فایلی نیست" /> : (
        <ul className="divide-y divide-line text-sm">
          {q.data.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2 py-2">
              <a className="text-brand" href={href('documents.download', { id: d.id })} target="_blank" rel="noopener">{d.name}</a>
              <span className="text-xs text-muted">{showInstant(d.createdAt)}</span>
            </li>
          ))}
        </ul>
      ))}
    </Card>
  );
}
