/**
 * Motion helpers (decision 0018): a number that counts up once when a page first appears.
 *
 * Rules: counts only on the first value a component gets (later values jump, so a reload never replays it); under «reduce motion»
 *        it shows the final value at once; at most 0.9 s, easing out.
 * Never: delays what a screen reader reads (the final value is the accessible text).
 */
import { useEffect, useRef, useState } from 'react';

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function useCountUp(target: number, ms = 900): number {
  const first = useRef(true);
  const [v, setV] = useState(() => (reduced() ? target : 0));
  useEffect(() => {
    if (!first.current || reduced()) { setV(target); return; }
    first.current = false;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setV(target * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}
