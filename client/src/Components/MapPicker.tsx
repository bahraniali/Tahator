/**
 * «جای پروژه روی نقشه»: an optional map from Neshan (decision 0048). Tap the map to move the pin there, search a place, or use
 * «جای فعلی من»; the chosen point fills the province and city from Neshan's answer.
 *
 * Rules: the picture and the answers come through our own server (the service key stays there); the pin is always the middle of
 *        the picture and a tap moves the middle to that point; when the map has no key or does not answer, the picker says so in
 *        one line and the province and city lists are enough; nothing here stops saving.
 * Never: loads a script or a picture from another site; sends the person's location anywhere but our server.
 */
import { useEffect, useRef, useState } from 'react';
import { get, href } from '../lib/api.ts';
import { Button, Input } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { PLACE_DEFAULT } from '../../../shared/glossary.ts';
import { usePlaces } from './PlacePicker.tsx';

export interface PickedPlace { lat: number; lng: number; province: string | null; city: string | null; address: string | null }
interface Hit { title: string; address: string; lat: number; lng: number }

const W = 600; const H = 360;
const TILE = 256;
// Web Mercator: a tap at (dx, dy) pixels from the middle at zoom z
function moveBy(lat: number, lng: number, z: number, dx: number, dy: number): { lat: number; lng: number } {
  const scale = TILE * 2 ** z;
  const x = ((lng + 180) / 360) * scale + dx;
  const s = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale + dy;
  const nlng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const nlat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: Number(nlat.toFixed(6)), lng: Number(nlng.toFixed(6)) };
}

export function MapPicker(props: { lat: number | null; lng: number | null; province: string; onPick: (p: PickedPlace) => void; onClear: () => void }) {
  const places = usePlaces();
  const [on, setOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(props.lat != null ? 16 : 12);
  const [busy, setBusy] = useState(false);
  const [term, setTerm] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [note, setNote] = useState('');
  const img = useRef<HTMLImageElement | null>(null);
  useEffect(() => { get<{ on: boolean }>('map.status').then((s) => setOn(s.on)).catch(() => setOn(false)); }, []);
  const centre = props.province ? places?.find((p) => p.name === props.province) : places?.find((p) => p.name === PLACE_DEFAULT.province);
  const lat = props.lat ?? centre?.lat ?? 29.61; const lng = props.lng ?? centre?.lng ?? 52.53;

  const pick = async (p: { lat: number; lng: number }) => {
    setBusy(true); setNote(''); setHits(null);
    try {
      const r = await get<Omit<PickedPlace, 'lat' | 'lng'>>('map.reverse', { lat: p.lat, lng: p.lng });
      props.onPick({ ...p, ...r });
    } catch (e) {
      props.onPick({ ...p, province: null, city: null, address: null });
      setNote((e as Error).message);
    } finally { setBusy(false); }
  };
  const tap = (e: { clientX: number; clientY: number }) => {
    const r = img.current?.getBoundingClientRect();
    if (!r || !r.width) return;
    const dx = ((e.clientX - r.left) / r.width - 0.5) * W; const dy = ((e.clientY - r.top) / r.height - 0.5) * H;
    void pick(moveBy(lat, lng, zoom, dx, dy));
  };
  const search = async () => {
    if (term.trim().length < 2) return;
    setBusy(true); setNote('');
    try { setHits((await get<{ items: Hit[] }>('map.search', { term: term.trim(), lat, lng })).items); } catch (e) { setNote((e as Error).message); } finally { setBusy(false); }
  };
  const here = () => {
    if (!navigator.geolocation) { setNote('این گوشی جای فعلی را نمی‌دهد.'); return; }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setZoom(16); void pick({ lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }); },
      () => { setBusy(false); setNote('جای فعلی پیدا نشد؛ اجازهٔ مکان را بدهید یا روی نقشه بزنید.'); },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  if (on === null) return <div className="h-12 animate-pulse rounded-ctl bg-sunken" aria-label="در حال بار کردن نقشه" />;
  if (!on || failed) {
    return (
      <p id="map-off" className="flex items-center gap-2 rounded-ctl bg-sunken p-3 text-sm text-muted">
        <Icon of="map" /> نقشه در دسترس نیست؛ استان و شهر را از فهرست انتخاب کنید.
      </p>
    );
  }
  return (
    <div className="space-y-2" id="map-picker">
      <div className="flex gap-2">
        <div className="flex-1"><Input type="search" value={term} onChange={setTerm} placeholder="جست‌وجوی جا، مثلاً «بلوار چمران»" /></div>
        <Button variant="secondary" icon="search" onClick={() => void search()} busy={busy && !!term}>جست‌وجو</Button>
      </div>
      {hits && (
        <ul className="divide-y divide-line rounded-ctl border border-line">
          {!hits.length && <li className="p-3 text-sm text-muted">جایی پیدا نشد.</li>}
          {hits.map((h, i) => (
            <li key={i}><button type="button" className="press flex min-h-11 w-full flex-col items-start px-3 py-2 text-start" onClick={() => { setZoom(16); setTerm(''); void pick(h); }}>
              <span className="text-sm font-medium">{h.title}</span>{h.address && <span className="text-xs text-muted">{h.address}</span>}
            </button></li>
          ))}
        </ul>
      )}
      <div className="relative overflow-hidden rounded-ctl border border-line bg-sunken" style={{ aspectRatio: `${W} / ${H}` }}>
        <img ref={img} alt="نقشه؛ برای جابه‌جایی پین روی جای پروژه بزنید" className="size-full cursor-crosshair select-none object-cover" draggable={false}
          src={href('map.picture', { lat, lng, zoom, w: W, h: H })} onClick={tap} onError={() => setFailed(true)} />
        <span aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center"><span className="-translate-y-1/2 text-bad drop-shadow"><Icon of="place" size="bar" className="size-9" /></span></span>
        <div className="absolute bottom-2 start-2 flex flex-col gap-1">
          <button type="button" aria-label="بزرگ‌تر" className="press grid size-11 place-items-center rounded-ctl bg-surface shadow" onClick={() => setZoom((z) => Math.min(18, z + 1))}><Icon of="zoomIn" /></button>
          <button type="button" aria-label="کوچک‌تر" className="press grid size-11 place-items-center rounded-ctl bg-surface shadow" onClick={() => setZoom((z) => Math.max(5, z - 1))}><Icon of="zoomOut" /></button>
        </div>
        {busy && <div className="absolute inset-0 grid place-items-center bg-surface/40 text-sm">…</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" icon="myLocation" onClick={here}>جای فعلی من</Button>
        {props.lat != null && <Button variant="quiet" onClick={props.onClear}>برداشتن پین</Button>}
        <span className="text-xs text-muted">{props.lat != null ? 'پین گذاشته شد؛ استان و شهر از نقشه آمد.' : 'روی جای پروژه بزنید.'}</span>
      </div>
      {note && <p className="text-sm text-bad" role="alert">{note}</p>}
    </div>
  );
}
