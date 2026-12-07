/**
 * Small helpers for running async callbacks over arrays one after another.
 *
 * Rules: callbacks run in order, never in parallel, so they share one transaction connection safely.
 * Never: hands an async callback to Array.map/filter/every/forEach directly (a Promise is always truthy).
 */

/** Maps xs through an async function, in order. */
export async function mapAsync<T, R>(xs: readonly T[], f: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < xs.length; i++) out.push(await f(xs[i]!, i));
  return out;
}

/** Keeps the items for which the async predicate is true, in order. */
export async function filterAsync<T>(xs: readonly T[], f: (x: T) => Promise<boolean>): Promise<T[]> {
  const out: T[] = [];
  for (const x of xs) if (await f(x)) out.push(x);
  return out;
}

/** True when the async predicate holds for every item (stops at the first false). */
export async function everyAsync<T>(xs: readonly T[], f: (x: T) => Promise<boolean>): Promise<boolean> {
  for (const x of xs) if (!(await f(x))) return false;
  return true;
}
