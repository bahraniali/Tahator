/**
 * Regenerates shared/places.ts (Iran's provinces and cities in population order) from downloaded sources.
 *
 * Rules: run by hand with: node scripts/places.cjs <joined.json> <provinces.csv> <census.csv> shared/places.ts
 * — joined.json is @code-plate/iran-cities cities joined with GeoNames population, provinces.csv comes from the same package,
 * census.csv holds «city,province,population» rows of the 2016 census (Wikipedia, cities over 100,000).
 * Never: fetches anything itself or runs in the build; the generated file is committed.
 */
const fs = require('fs');
const [joinedPath, provPath, censusPath, outPath] = process.argv.slice(2);
const joined = JSON.parse(fs.readFileSync(joinedPath, 'utf8'));
const prov = fs.readFileSync(provPath, 'utf8').trim().split('\n').slice(1).map((l) => { const p = l.split(','); return { id: +p[0], en: p[2], fa: p[3] }; });
const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[^a-z]/g, '').replace(/^bandare/, 'bandar');
const census = fs.readFileSync(censusPath, 'utf8').trim().split('\n').map((l) => { const [c, p, n] = l.split(','); return { c: norm(c), p, n: +n }; });
const ORDER = ['تهران','خراسان رضوی','اصفهان','فارس','خوزستان','آذربایجان شرقی','مازندران','آذربایجان غربی','کرمان','سیستان و بلوچستان','البرز','گیلان','کرمانشاه','گلستان','هرمزگان','لرستان','همدان','کردستان','مرکزی','قم','قزوین','اردبیل','بوشهر','یزد','زنجان','چهارمحال و بختیاری','خراسان شمالی','خراسان جنوبی','کهگیلویه و بویراحمد','سمنان','ایلام'];
const alias = { eslamshahr: ['islamshahr','eslamshahr'], nishapur: ['neyshabur','nishapur'], qods: ['qods','shahreqods'], khomeynishahr: ['khomeinishahr','khomeynishahr'], qaemshahr: ['qaemshahr','ghaemshahr'], shahrekord: ['shahrekord','shahrkord'], torbateheydarieh: ['torbateheydarieh','torbatheydariyeh','torbateheydariyeh'], gonbadekavus: ['gonbadekavus','gonbadkavus','gonbadeqabus'], masjedsoleyman: ['masjedsoleyman','masjedsoleiman','masjedsolayman'], torbatejam: ['torbatejam','torbatjam'], bandarmahshahr: ['bandarmahshahr','mahshahr'], bandaranzali: ['bandaranzali','anzali'], nasimshahr: ['nasimshahr'] };
let hits = 0; const missed = [];
const out = ORDER.map((fa) => {
  const p = prov.find((x) => x.fa === fa); if (!p) throw new Error('no province ' + fa);
  const cs = joined.filter((c) => c.provinceId === p.id).map((c) => {
    const n = norm(c.en);
    const row = census.find((r) => r.p === p.en && (r.c === n || (alias[r.c] || []).includes(n)));
    if (row) hits++;
    return { fa: c.fa.trim(), pop: row ? row.n : c.pop || 0, cap: c.capital, lat: c.lat, lng: c.lng };
  });
  census.filter((r) => r.p === p.en && !cs.some((c) => c.pop === r.n)).forEach((r) => missed.push(r.c + '/' + p.en));
  cs.sort((a, b) => b.pop - a.pop || a.fa.localeCompare(b.fa, 'fa'));
  const seen = new Set(); const list = cs.filter((c) => !seen.has(c.fa) && seen.add(c.fa));
  const cap = cs.find((c) => c.cap) || cs[0];
  return { fa, lat: +(+cap.lat).toFixed(3), lng: +(+cap.lng).toFixed(3), cities: list.map((c) => c.fa) };
});
console.error('census hits', hits, 'missed', missed);
const lines = out.map((p) => `  [${JSON.stringify(p.fa)}, ${p.lat}, ${p.lng}, ${JSON.stringify(p.cities.join('|'))}],`).join('\n');
fs.writeFileSync(outPath, `/**
 * Iran's provinces and cities in population order, for every place picker.
 *
 * Rules:
 * - Provinces follow the 1395 (2016) census population; cities in a province follow the 2016 census
 *   for cities over 100,000 (Wikipedia, "List of cities in Iran by province"), then GeoNames population, then name.
 * - Names come from @code-plate/iran-cities (MIT); capital coordinates from GeoNames (CC BY 4.0).
 * - Defaults are فارس and شیراز (decision 0048).
 * - Load this module lazily on the client (import('../../shared/places')); it is not in the first-load bundle.
 *
 * Never:
 * - Edit the data by hand; regenerate it with scripts/places.cjs from the sources above.
 */

import { PLACE_DEFAULT } from './glossary.ts';

export const DEFAULT_PROVINCE = PLACE_DEFAULT.province;
export const DEFAULT_CITY = PLACE_DEFAULT.city;

/** [province, capital lat, capital lng, cities joined by «|» in population order] */
const DATA: ReadonlyArray<readonly [string, number, number, string]> = [
${lines}
];

export interface Province { name: string; lat: number; lng: number; cities: string[] }

export const PROVINCES: Province[] = DATA.map(([name, lat, lng, cities]) => ({ name, lat, lng, cities: cities.split('|') }));

export const provinceNames = (): string[] => PROVINCES.map((p) => p.name);

export const citiesOf = (province: string): string[] => PROVINCES.find((p) => p.name === province)?.cities ?? [];

/** The province that holds a city, or undefined. Prefers the given province when a name is in more than one. */
export function provinceOfCity(city: string, prefer?: string): string | undefined {
  if (prefer && citiesOf(prefer).includes(city)) return prefer;
  return PROVINCES.find((p) => p.cities.includes(city))?.name;
}

export const isProvince = (name: string): boolean => PROVINCES.some((p) => p.name === name);
`);
