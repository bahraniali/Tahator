/**
 * Small attachments beside a form (decision 0047): pick a proforma, a plan or a source before saving, upload them once the record exists,
 * and show a record's files as a short list of links (a supplier's proforma on its offer, an appraiser's report, a rate's source).
 *
 * Rules: files go through the access-checked route like every other file (encrypted at rest, type read from the first bytes);
 *        nothing is uploaded until the record is saved; a list with no file shows nothing.
 * Never: links a file by a public address; keeps picked files in local storage.
 */
import { useRef } from 'react';
import { get, href, postFile } from '../lib/api.ts';
import { useLoad } from './ui.tsx';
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

interface Doc { id: number; name: string; kind: string }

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
          <li key={d.id}><a className="flex min-h-11 items-center gap-1 text-brand underline" href={href('documents.download', { id: d.id })} target="_blank" rel="noopener">
            <Icon of="attachment" size="badge" />{DOC_KIND_LABEL[d.kind] ?? d.name}{docs.filter((x) => x.kind === d.kind).length > 1 ? `: ${d.name}` : ''}
          </a></li>
        ))}
      </ul>
    </div>
  );
}
