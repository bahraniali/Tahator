/**
 * Small attachments beside a form (decision 0047): pick a proforma, a plan or a source before saving, upload them once the record exists,
 * and show a record's files as a short list of links (a supplier's proforma on its offer, an appraiser's report, a rate's source).
 *
 * Rules: files go through the access-checked route like every other file (encrypted at rest, type read from the first bytes);
 *        nothing is uploaded until the record is saved; a list with no file shows nothing.
 * Never: links a file by a public address; keeps picked files in local storage.
 */
import { useRef, useState } from 'react';
import { get, href, post, postFile } from '../lib/api.ts';
import { useLoad, useToast } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { DOC_KIND_LABEL } from '../../../shared/glossary.ts';

const MAX = 85 * 1024 * 1024;
const ACCEPT = 'image/*,application/pdf,application/zip,.dwg,.dxf,.dwf,.ifc,.skp,.rvt,.txt';

/** Uploads picked files to a saved record, one by one, with a label. */
export async function uploadAll(ownerType: string, ownerId: number, files: File[], kind: string): Promise<void> {
  for (const file of files) {
    if (file.size > MAX) throw new Error(`«${file.name}» بیشتر از ۸۵ مگابایت است.`);
    await postFile('documents.put', { ownerType, ownerId, name: file.name, kind }, file);
  }
}

/** A «پیوست» button that collects files (camera on a phone) and lists them with a remove each; they are sent after saving. */
export function AttachPicker(props: { files: File[]; onChange: (f: File[]) => void; label: string; hint?: string }) {
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <div className="space-y-1">
      <button type="button" className="press flex min-h-11 items-center gap-2 rounded-ctl border border-dashed border-brand px-3 text-sm font-semibold text-brand" onClick={() => input.current?.click()}>
        <Icon of="attachment" />{props.label}
      </button>
      {props.hint && <p className="text-xs text-muted">{props.hint}</p>}
      <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" aria-label={props.label}
        onChange={(e: { target: HTMLInputElement }) => { props.onChange([...props.files, ...(e.target.files ?? [])]); e.target.value = ''; }} />
      {props.files.length > 0 && (
        <ul className="space-y-1 text-sm">
          {props.files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex min-h-11 items-center justify-between gap-2 rounded-ctl bg-sunken px-3">
              <span className="truncate">{f.name}</span>
              <button type="button" className="flex min-h-11 items-center px-1 text-muted" aria-label={`برداشتن ${f.name}`} onClick={() => props.onChange(props.files.filter((_, j) => j !== i))}><Icon of="close" size="badge" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface Doc { id: number; name: string; kind: string; removable?: boolean }

/**
 * «جایگزینی» and «برداشتن» for one file the person may change (the server says which: `removable`), with «برگرداندن» in the toast
 * instead of «are you sure» (decision 0048). The old file is only hidden, never erased.
 */
export function DocActions(props: { doc: { id: number; name: string; kind: string }; ownerType: string; ownerId: number; onChange: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); } };
  const remove = () => run(async () => {
    await post('documents.remove', { id: props.doc.id }, {});
    props.onChange();
    toast({ tone: 'ok', text: 'فایل برداشته شد.', undo: () => void post('documents.restore', { id: props.doc.id }, {}).then(props.onChange) });
  });
  const replace = (file: File | undefined) => file && run(async () => {
    if (file.size > MAX) throw new Error(`«${file.name}» بیشتر از ۸۵ مگابایت است.`);
    const r = await postFile<{ id: number }>('documents.put', { ownerType: props.ownerType, ownerId: props.ownerId, name: file.name, kind: props.doc.kind }, file);
    await post('documents.remove', { id: props.doc.id }, { replacedBy: r.id });
    props.onChange();
    toast({ tone: 'ok', text: 'فایل تازه جای قبلی را گرفت.', undo: () => void post('documents.restore', { id: props.doc.id }, {}).then(() => post('documents.remove', { id: r.id }, {})).then(props.onChange) });
  });
  return (
    <span className="inline-flex shrink-0 items-center">
      <button type="button" disabled={busy} className="press flex min-h-11 items-center gap-1 rounded-ctl px-2 text-xs font-semibold text-brand" aria-label={`جایگزینی ${props.doc.name}`} onClick={() => input.current?.click()}>
        <Icon of="replace" size="badge" />جایگزینی
      </button>
      <button type="button" disabled={busy} className="press flex min-h-11 items-center gap-1 rounded-ctl px-2 text-xs font-semibold text-muted" aria-label={`برداشتن ${props.doc.name}`} onClick={() => void remove()}>
        <Icon of="remove" size="badge" />برداشتن
      </button>
      <input ref={input} type="file" accept={ACCEPT} className="hidden" aria-label={`فایل تازه به جای ${props.doc.name}`}
        onChange={(e: { target: HTMLInputElement }) => { void replace(e.target.files?.[0]); e.target.value = ''; }} />
    </span>
  );
}

/** A record's files as links, with their label; nothing when there is none (or when they cannot be read). */
export function AttachedFiles(props: { ownerType: string; ownerId: number; label?: string }) {
  const q = useLoad(() => get<Doc[]>('documents.list', { ownerType: props.ownerType, ownerId: props.ownerId }).catch(() => [] as Doc[]), [props.ownerType, props.ownerId]);
  const docs = q.data ?? [];
  if (!docs.length) return null;
  return (
    <div className="mt-1 text-sm">
      {props.label && <p className="text-xs text-muted">{props.label}</p>}
      <ul className="flex flex-wrap gap-x-3">
        {docs.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center"><a className="flex min-h-11 items-center gap-1 text-brand underline" href={href('documents.download', { id: d.id })} target="_blank" rel="noopener">
            <Icon of="attachment" size="badge" />{DOC_KIND_LABEL[d.kind] ?? d.name}{docs.filter((x) => x.kind === d.kind).length > 1 ? `: ${d.name}` : ''}
          </a>{d.removable && <DocActions doc={d} ownerType={props.ownerType} ownerId={props.ownerId} onChange={q.reload} />}</li>
        ))}
      </ul>
    </div>
  );
}
