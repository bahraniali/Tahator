/**
 * Builds the phone server-setup page (deploy/setup/server-setup.html) from its template, the user-data maker, the first-boot script
 * and the trusted release keys, so the page always carries the current script and keys.
 *
 * Rules: one self-contained HTML file with no network; `--check` fails when the built page is not current (run by the tests).
 * Never: puts a token, a password or a private key into the page.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(root, p);

export function buildSetupPage() {
  const tpl = readFileSync(at('deploy/setup/server-setup.template.html'), 'utf8');
  const js = readFileSync(at('deploy/setup/user-data.mjs'), 'utf8').replace(/^export /gm, '');
  const keys = readFileSync(at('deploy/release-keys.pem'), 'utf8');
  if (/PRIVATE/.test(keys)) throw new Error('release-keys.pem must hold public keys only');
  const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
  const parts = { '/*FIRST_BOOT*/': json(readFileSync(at('deploy/setup/first-boot.sh'), 'utf8')), '/*KEYS*/': json(keys), '/*REPO*/': json('bahraniali/tahator'), '/*USER_DATA_JS*/': js };
  let out = tpl;
  for (const [k, v] of Object.entries(parts)) {
    if (out.split(k).length !== 2) throw new Error(`template must hold ${k} once`);
    out = out.replace(k, () => v);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = buildSetupPage();
  const target = at('deploy/setup/server-setup.html');
  if (process.argv.includes('--check')) {
    let cur = '';
    try { cur = readFileSync(target, 'utf8'); } catch { /* missing */ }
    if (cur !== out) { console.error('deploy/setup/server-setup.html is not current: run npm run setup-page'); process.exit(1); }
    console.log('setup page is current');
  } else {
    writeFileSync(target, out);
    console.log(`written ${target} (${out.length} bytes)`);
  }
}
