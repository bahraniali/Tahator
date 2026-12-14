/**
 * The arithmetic of the floor plan: how wide each unit is drawn, as a share of the floor with the largest total area.
 *
 * Rules: a unit without an area counts as the average known unit (100 m² when none is known); shares on the widest floor add up to 1.
 * Never: returns a share above 1 or a NaN.
 */
/** The width of each unit as a share (0–1) of the widest floor; exported for the test. */
export function unitShares(floors: { units: { areaM2: number | null }[] }[]): number[][] {
  const known = floors.flatMap((f) => f.units.map((u) => u.areaM2).filter((a): a is number => a != null && a > 0));
  const avg = known.length ? known.reduce((s, a) => s + a, 0) / known.length : 100;
  const area = (a: number | null) => (a != null && a > 0 ? a : avg);
  const widest = Math.max(1, ...floors.map((f) => f.units.reduce((s, u) => s + area(u.areaM2), 0)));
  return floors.map((f) => f.units.map((u) => area(u.areaM2) / widest));
}
