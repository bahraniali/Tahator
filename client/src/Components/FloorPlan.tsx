/**
 * A building drawn floor by floor (top floor first): each unit is a cell whose width follows its area, so a 200 m² unit is twice a
 * 100 m² one; under the title it shows the area and its parking spaces and storerooms. Used by the project wizard and the project page.
 *
 * Rules: widths are relative to the floor with the largest total area, so floors line up like the real building; a unit without an area
 *        is drawn as wide as the average unit; a cell never shrinks below a 44 px tap target.
 * Never: decides colours by itself (the page passes the tone: free, partly in a deal, landowner's share…).
 */
import type { ReactNode } from 'react';
import { cx } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { UNIT_EXTRA_LABEL } from '../../../shared/glossary.ts';
import { unitShares } from '../lib/plan.ts';

export interface PlanUnit {
  key: string | number; title: string; areaM2: number | null; parkingCount: number; storageCount: number;
  tone?: 'plain' | 'ok' | 'warn' | 'bad' | 'owner'; selected?: boolean; badge?: ReactNode; extra?: string; onClick?: () => void;
}

const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });
const TONE = { plain: 'border-line bg-surface', ok: 'border-ok bg-ok-soft', warn: 'border-warn bg-warn-soft', bad: 'border-bad bg-bad-soft', owner: 'border-warn bg-warn-soft' } as const;

export function FloorPlan(props: {
  floors: { floor: number; units: PlanUnit[] }[];
  onAddUnit?: (floor: number) => void;
  onAddFloor?: (where: 'above' | 'below') => void;
}) {
  const shares = unitShares(props.floors);
  return (
    <div className="space-y-1.5">
      {props.onAddFloor && <AddFloor label="طبقهٔ بالاتر" onClick={() => props.onAddFloor!('above')} />}
      {props.floors.map((f, fi) => (
        <div key={f.floor} className="flex items-stretch gap-1.5">
          <span className="w-12 shrink-0 self-center text-xs text-muted">طبقهٔ {fa(f.floor)}</span>
          <div className="flex min-w-0 flex-1 gap-1">
            {f.units.map((u, ui) => (
              <button key={u.key} type="button" onClick={u.onClick} aria-pressed={u.selected}
                style={{ width: `calc(${(shares[fi][ui] * 100).toFixed(2)}% - 0.25rem)` }}
                className={cx('press min-h-14 min-w-11 overflow-hidden rounded-ctl border px-1.5 py-1 text-start text-xs', TONE[u.tone ?? 'plain'], u.selected && 'ring-2 ring-brand')}>
                <b className="block truncate">{u.title}{u.badge}</b>
                <span className="block truncate text-muted">{u.areaM2 ? `${fa(u.areaM2)} م²` : 'بی‌متراژ'}{u.extra ? ` · ${u.extra}` : ''}</span>
                {(u.parkingCount > 0 || u.storageCount > 0) && (
                  <span className="flex gap-1.5 text-muted">
                    {u.parkingCount > 0 && <span className="inline-flex items-center gap-0.5"><Icon of="parking" size="badge" /><span className="sr-only">{UNIT_EXTRA_LABEL.parking}</span>{fa(u.parkingCount)}</span>}
                    {u.storageCount > 0 && <span className="inline-flex items-center gap-0.5"><Icon of="storage" size="badge" /><span className="sr-only">{UNIT_EXTRA_LABEL.storage}</span>{fa(u.storageCount)}</span>}
                  </span>
                )}
              </button>
            ))}
          </div>
          {props.onAddUnit && (
            <button type="button" aria-label={`واحد تازه در طبقهٔ ${fa(f.floor)}`} onClick={() => props.onAddUnit!(f.floor)}
              className="press min-h-11 w-11 shrink-0 rounded-ctl border border-dashed border-brand text-brand"><Icon of="add" size="badge" className="mx-auto" /></button>
          )}
        </div>
      ))}
      {props.onAddFloor && <AddFloor label="طبقهٔ پایین‌تر (زیرزمین)" onClick={() => props.onAddFloor!('below')} />}
    </div>
  );
}

function AddFloor(props: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={props.onClick} className="press flex min-h-11 w-full items-center justify-center gap-1 rounded-ctl border border-dashed border-line text-sm text-brand">
      <Icon of="floor" size="badge" />{props.label}
    </button>
  );
}
