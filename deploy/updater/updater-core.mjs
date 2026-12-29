/**
 * The updater's decisions, separate from the machine: fetch signed releases (GitHub or an uploaded file), and install or roll back
 * on request with a backup, a blue/green switch that needs three good /up answers, and automatic return to the old slot on failure.
 * Every outside effect goes through `sys` (commands, HTTP, messages, time), so the tests drive it with fakes.
 *
 * Rules: the web app only drops request files and uploaded bundles in UPDATE_DIR; this code re-verifies a release right before
 * installing it; the old slot keeps serving until the new one has answered /up three times in a row with the new version;
 * the old slot's files stay for one-tap rollback; every result goes to state.json (the settings page) and to Bale;
 * after a healthy switch the root tools (this updater, the bin scripts) and the trusted keys follow the release just installed
 * (it was verified with a key trusted before; the slot is root-owned, so the web app cannot change what is copied) — decision 0022;
 * a «domain» request runs the root script tahator-domain with a name that matches DOMAIN_RE, as an argument, never through a shell (decision 0049).
 * Never: installs anything whose signature or hashes do not check out; deletes a backup; runs code from an uploaded file before verifying it.
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { RELEASE_FILES, VERSION_RE, compareVersions, publicKeys, verifyRelease } from './release-lib.mjs';

export const SLOTS = ['blue', 'green'];
const HISTORY_MAX = 30;

export function emptyState() {
  return { checkedAt: null, running: null, previous: null, available: [], rejected: [], current: null, history: [], github: null };
}

export function loadState(cfg) {
  const f = join(cfg.updateDir, 'state.json');
  if (!existsSync(f)) return emptyState();
  try { return { ...emptyState(), ...JSON.parse(readFileSync(f, 'utf8')) }; } catch { return emptyState(); }
}

/** Writes state.json atomically (the page may read it at any moment). */
export function saveState(cfg, state) {
  mkdirSync(cfg.updateDir, { recursive: true });
  const tmp = join(cfg.updateDir, `.state-${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o644 });
  renameSync(tmp, join(cfg.updateDir, 'state.json'));
}

function addHistory(state, entry) {
  state.history = [entry, ...state.history].slice(0, HISTORY_MAX);
}

function addRejected(state, name, reason, at, keys) {
  state.rejected = [{ name, reason, at, ...(keys ? { keys } : {}) }, ...state.rejected.filter((r) => r.name !== name)].slice(0, 20);
}

/** A short fingerprint of the trusted keys file, so a release refused under old keys is checked again once the keys change. */
function keysPrint(pem) {
  return createHash('sha256').update(pem).digest('hex').slice(0, 16);
}

/** Moves a verified release folder into the store and lists it as available. */
function accept(cfg, state, dir, result, source, at) {
  const dest = join(cfg.storeDir, 'releases', result.version);
  if (!existsSync(dest)) {
    mkdirSync(join(cfg.storeDir, 'releases'), { recursive: true });
    renameSync(dir, dest);
  } else rmSync(dir, { recursive: true, force: true });
  if (!state.available.some((a) => a.version === result.version)) {
    state.available.push({ version: result.version, notes: result.notes.slice(0, 4000), source, verifiedAt: at, migrations: result.requires.migrations ?? [] });
    state.available.sort((a, b) => compareVersions(b.version, a.version));
  }
}

/** Reads new version folders from the releases branch mirror and keeps the ones whose signature checks out. */
export async function fetchFromGithub(sys, cfg, state) {
  const at = sys.now();
  try {
    const mirror = join(cfg.storeDir, 'mirror.git');
    if (!existsSync(mirror)) await sys.run('git', ['clone', '--quiet', '--bare', '--single-branch', '--branch', 'releases', cfg.gitUrl, mirror]);
    else await sys.run('git', ['--git-dir', mirror, 'fetch', '--quiet', 'origin', '+refs/heads/releases:refs/heads/releases']);
    const names = (await sys.run('git', ['--git-dir', mirror, 'ls-tree', '--name-only', 'releases'])).split('\n').filter((n) => VERSION_RE.test(n));
    const pem = readFileSync(cfg.keysFile, 'utf8');
    const print = keysPrint(pem);
    for (const v of names) {
      if (state.available.some((a) => a.version === v) || state.rejected.some((r) => r.name === `github:${v}` && r.keys === print)) continue;
      const tmp = mkdtempSync(join(cfg.storeDir, 'in-'));
      await sys.run('sh', ['-c', `git --git-dir "$1" archive releases "$2" | tar -x -C "$3" --strip-components=1 --no-same-owner`, 'sh', mirror, v, tmp]);
      const r = verifyRelease(tmp, pem, v);
      if (r.ok) { accept(cfg, state, tmp, r, 'github', at); state.rejected = state.rejected.filter((x) => x.name !== `github:${v}`); }
      else { rmSync(tmp, { recursive: true, force: true }); addRejected(state, `github:${v}`, r.reason, at, print); }
    }
    state.github = { ok: true, at };
  } catch (e) {
    state.github = { ok: false, at, error: String(e.message ?? e).slice(0, 300) };
  }
}

/** Checks bundles uploaded on the settings page: only the five expected flat names, then the same signature check. */
export async function takeUploads(sys, cfg, state) {
  const inbox = join(cfg.updateDir, 'inbox');
  if (!existsSync(inbox)) return;
  for (const name of readdirSync(inbox).filter((f) => f.endsWith('.release')).sort()) {
    const file = join(inbox, name);
    const at = sys.now();
    const tmp = mkdtempSync(join(cfg.storeDir, 'up-'));
    try {
      const entries = (await sys.run('tar', ['-tf', file])).split('\n').map((s) => s.trim()).filter(Boolean);
      const m = entries.map((e) => /^tahator-(\d{1,4}\.\d{1,4}\.\d{1,4})\.tar\.gz$/.exec(e)).find(Boolean);
      const version = m?.[1];
      if (!version || entries.length !== 5 || !entries.every((e) => RELEASE_FILES(version).includes(e))) throw new Error('فایل بارگذاری‌شده بستهٔ نسخهٔ تهاتر نیست');
      await sys.run('tar', ['-xf', file, '-C', tmp, '--no-same-owner', '--no-same-permissions', ...RELEASE_FILES(version)]);
      const r = verifyRelease(tmp, readFileSync(cfg.keysFile, 'utf8'), version);
      if (!r.ok) throw new Error(r.reason);
      accept(cfg, state, tmp, r, 'upload', at);
      await sys.notify(`نسخهٔ ${version} از فایل بارگذاری‌شده بررسی شد و آمادهٔ نصب است.`);
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      addRejected(state, `upload:${name}`, String(e.message ?? e).slice(0, 300), at);
      await sys.notify(`فایل نسخهٔ بارگذاری‌شده پذیرفته نشد: ${String(e.message ?? e).slice(0, 200)}`);
    } finally {
      rmSync(file, { force: true });
    }
  }
}

/** Takes the oldest request file (deleting it, so it runs once). */
export function nextRequest(cfg) {
  const dir = join(cfg.updateDir, 'requests');
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const file = join(dir, name);
    let req = null;
    try { req = JSON.parse(readFileSync(file, 'utf8')); } catch { /* broken request: dropped below */ }
    rmSync(file, { force: true });
    if (req && (req.action === 'install' || req.action === 'rollback' || req.action === 'domain')) return req;
  }
  return null;
}

/** Asks a slot's /up until it answers `version` three times in a row, or the time runs out. */
export async function waitHealthy(sys, cfg, port, version) {
  let good = 0;
  const deadline = sys.clock() + cfg.upTimeoutMs;
  while (sys.clock() < deadline) {
    const r = await sys.up(port);
    good = r.ok && r.version === version ? good + 1 : 0;
    if (good >= 3) return true;
    await sys.sleep(cfg.upIntervalMs);
  }
  return false;
}

async function switchTraffic(sys, cfg, slot) {
  const port = cfg.ports[slot];
  writeFileSync(`${cfg.nginxUpstream}.new`, `# written by tahator-updater\nupstream tahator_app { server 127.0.0.1:${port}; keepalive 16; }\n`);
  renameSync(`${cfg.nginxUpstream}.new`, cfg.nginxUpstream);
  await sys.run('nginx', ['-t', '-q']);
  await sys.run('systemctl', ['reload', 'nginx']);
}

/** Makes the live slot the one that starts after a reboot (enable) and the other one not; a failure here never undoes a good switch. */
async function bootSlot(sys, live) {
  await sys.run('systemctl', ['enable', `tahator@${live}`]).catch(() => {});
  await sys.run('systemctl', ['disable', `tahator@${otherSlot(live)}`]).catch(() => {});
}

/** Copies a file into place atomically (a half-written updater or key file must never be seen). */
function placeFile(from, to, mode) {
  const tmp = `${to}.new-${process.pid}`;
  copyFileSync(from, tmp);
  chmodSync(tmp, mode);
  renameSync(tmp, to);
}

/**
 * The root tools and the trusted keys follow the installed release: deploy/release-keys.pem (only when it holds a key, so a broken file
 * cannot lock the server out; a key left out is no longer trusted), deploy/updater/*.mjs and deploy/bin/tahator-*.
 * Returns a short note for the message, or null when the config has no tool folders (tests of other things, very old servers).
 */
export function refreshRootTools(cfg, slotDir) {
  if (!cfg.updaterDir || !cfg.binDir) return null;
  const dep = join(slotDir, 'deploy');
  if (!existsSync(join(dep, 'updater', 'tahator-updater.mjs'))) return null;
  const keys = join(dep, 'release-keys.pem');
  let n = 0;
  if (existsSync(keys)) {
    n = publicKeys(readFileSync(keys, 'utf8')).length;
    if (n) placeFile(keys, cfg.keysFile, 0o644);
  }
  for (const f of ['release-lib.mjs', 'updater-core.mjs', 'tahator-updater.mjs']) placeFile(join(dep, 'updater', f), join(cfg.updaterDir, f), 0o644);
  if (existsSync(join(dep, 'bin'))) for (const f of readdirSync(join(dep, 'bin'))) if (/^tahator-[a-z-]+$/.test(f)) placeFile(join(dep, 'bin', f), join(cfg.binDir, f), 0o755);
  return n ? `کلیدهای مورد اعتماد: ${n.toLocaleString('fa-IR')}` : null;
}

function otherSlot(slot) {
  return slot === 'blue' ? 'green' : 'blue';
}

async function install(sys, cfg, state, req) {
  const v = req.version;
  const dir = join(cfg.storeDir, 'releases', String(v));
  if (!VERSION_RE.test(String(v)) || !existsSync(dir)) throw new Error(`نسخهٔ ${v} روی سرور نیست`);
  const r = verifyRelease(dir, readFileSync(cfg.keysFile, 'utf8'), v);
  if (!r.ok) throw new Error(`بررسی دوباره رد شد: ${r.reason}`);
  const from = state.running;
  const slot = from ? otherSlot(from.slot) : 'blue';
  state.current.step = 'backup';
  await sys.run(cfg.backupScript, ['--reason', `before-${v}`]);
  state.current.step = 'unpack';
  const slotDir = join(cfg.appRoot, slot);
  await sys.run('systemctl', ['stop', `tahator@${slot}`]).catch(() => {});
  rmSync(slotDir, { recursive: true, force: true });
  mkdirSync(slotDir, { recursive: true });
  await sys.run('tar', ['-xzf', join(dir, `tahator-${v}.tar.gz`), '-C', slotDir, '--no-same-owner']);
  // The archive's top folder may carry 0700 (0.1.0 was packed from a private temp folder); the app user must be able to enter it.
  chmodSync(slotDir, 0o755);
  state.current.step = 'start';
  await sys.run('systemctl', ['start', `tahator@${slot}`]);
  if (!(await waitHealthy(sys, cfg, cfg.ports[slot], v))) {
    await sys.run('systemctl', ['stop', `tahator@${slot}`]).catch(() => {});
    return { result: 'rolled_back', message: `نسخهٔ ${v} سالم بالا نیامد؛ نسخهٔ ${from?.version ?? 'قبلی'} همچنان کار می‌کند.` };
  }
  state.current.step = 'switch';
  try {
    await switchTraffic(sys, cfg, slot);
  } catch (e) {
    if (from) await switchTraffic(sys, cfg, from.slot).catch(() => {});
    await sys.run('systemctl', ['stop', `tahator@${slot}`]).catch(() => {});
    return { result: 'rolled_back', message: `جابه‌جایی Nginx انجام نشد (${String(e.message ?? e).slice(0, 120)})؛ نسخهٔ قبلی همچنان کار می‌کند.` };
  }
  if (from) await sys.run('systemctl', ['stop', `tahator@${from.slot}`]).catch(() => {});
  await bootSlot(sys, slot);
  state.previous = from;
  state.running = { version: v, slot, since: sys.now() };
  let tools = null;
  try { tools = refreshRootTools(cfg, slotDir); } catch (e) { tools = `ابزارهای سرور به‌روز نشد (${String(e.message ?? e).slice(0, 120)})`; }
  return { result: 'installed', message: `نسخهٔ ${v} نصب شد و کار می‌کند.${tools ? ` ${tools}.` : ''}` };
}

async function rollback(sys, cfg, state) {
  const prev = state.previous;
  const cur = state.running;
  if (!prev || !cur) throw new Error('نسخهٔ قبلی‌ای برای برگشت نیست');
  if (!existsSync(join(cfg.appRoot, prev.slot, 'package.json'))) throw new Error('فایل‌های نسخهٔ قبلی روی سرور نیست');
  state.current.step = 'start';
  await sys.run('systemctl', ['start', `tahator@${prev.slot}`]);
  if (!(await waitHealthy(sys, cfg, cfg.ports[prev.slot], prev.version))) {
    await sys.run('systemctl', ['stop', `tahator@${prev.slot}`]).catch(() => {});
    return { result: 'failed', message: `نسخهٔ ${prev.version} سالم بالا نیامد؛ نسخهٔ ${cur.version} همچنان کار می‌کند.` };
  }
  state.current.step = 'switch';
  await switchTraffic(sys, cfg, prev.slot);
  await sys.run('systemctl', ['stop', `tahator@${cur.slot}`]).catch(() => {});
  await bootSlot(sys, prev.slot);
  state.running = { ...prev, since: sys.now() };
  state.previous = cur;
  return { result: 'rolled_back', message: `به نسخهٔ ${prev.version} برگشت.` };
}

export const DOMAIN_RE = /^(?=.{4,200}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** Runs tahator-domain (root script in binDir) for a «وصل کن» request; the script checks DNS, gets the certificate and reports domain.json. */
async function connectDomain(sys, cfg, req) {
  const d = String(req.domain ?? '').toLowerCase();
  if (!DOMAIN_RE.test(d)) return { result: 'failed', message: 'نام دامنه درست نیست' };
  if (!cfg.binDir) return { result: 'failed', message: 'ابزار دامنه روی این سرور نیست' };
  const script = join(cfg.binDir, 'tahator-domain');
  if (!existsSync(script)) return { result: 'failed', message: 'ابزار دامنه روی این سرور نیست؛ اول نسخهٔ تازه را نصب کنید' };
  await sys.run(script, [d]);
  return { result: 'done', message: `دامنهٔ ${d} وصل شد: https://${d}` };
}

/** One run of the timer: fetch, take uploads, carry out at most one request, report. */
export async function runOnce(sys, cfg) {
  mkdirSync(cfg.storeDir, { recursive: true });
  const state = loadState(cfg);
  state.checkedAt = sys.now();
  if (cfg.gitUrl) await fetchFromGithub(sys, cfg, state);
  await takeUploads(sys, cfg, state);
  const req = nextRequest(cfg);
  if (req) {
    state.current = { id: req.id, action: req.action, version: req.version ?? null, by: req.by ?? null, step: 'start', startedAt: sys.now() };
    saveState(cfg, state);
    let outcome;
    try {
      outcome = req.action === 'install' ? await install(sys, cfg, state, req)
        : req.action === 'domain' ? await connectDomain(sys, cfg, req)
        : await rollback(sys, cfg, state);
    } catch (e) {
      outcome = { result: 'failed', message: String(e.message ?? e).slice(0, 300) };
    }
    addHistory(state, { id: req.id, action: req.action, version: req.action === 'domain' ? null : req.version ?? state.running?.version ?? null, ...(req.action === 'domain' ? { domain: String(req.domain ?? '') } : {}), by: req.by ?? null, result: outcome.result, message: outcome.message, at: sys.now() });
    state.current = null;
    saveState(cfg, state);
    if (req.action !== 'domain') await sys.notify(`به‌روزرسانی تهاتر: ${outcome.message}`); // tahator-domain sends its own message
    return state;
  }
  saveState(cfg, state);
  return state;
}
