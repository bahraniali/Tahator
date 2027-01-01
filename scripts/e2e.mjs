/**
 * Browser test on a phone-sized screen (390×844) and a desktop, then the main pages again by day and by night at 320, 390, 768, 1366 and
 * 1920 px (nothing may scroll sideways or stick out of the screen): seeds a temporary installation, starts the real server,
 * and walks the main jobs the way people do them, counting taps; saves a screenshot of every page; fails on a console error,
 * a sideways scroll, a banned word on screen, a serious accessibility finding (axe, WCAG 2.2 AA), or a screenshot that
 * differs from its approved copy in e2e/screens by more than 0.2 % of its pixels (E2E_UPDATE_SCREENS=1 approves the new ones; pixels
 * count only on the same browser build, system and fonts that approved them, see RENDERER.txt).
 * The server, the seed and the browser all run on one fixed day (E2E_NOW), so dates on screen do not change from run to run.
 *
 * Rules: runs on a temporary folder, a free port and its own database whose name ends in «_e2e» (E2E_DB_DATABASE, default tahator_e2e);
 * the server is the same one that runs in production, serving the built client (npm run build first).
 * Never: touches a real installation or a database whose name does not end in «_e2e».
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shots = join(root, 'test-results/screens');
rmSync(join(root, 'test-results'), { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const BANNED = ['کوالیفیکیشن', 'تسک', 'terms', 'Terms', 'undefined', 'NaN', 'null', '[object Object]', 'Error:'];
const PASS = 'e2e-password-1';

const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const data = mkdtempSync(join(tmpdir(), 'tahator-e2e-'));
const database = process.env.E2E_DB_DATABASE ?? 'tahator_e2e';
if (!/_e2e$/.test(database)) throw new Error('the e2e database name must end in _e2e');
if (!existsSync(join(root, 'dist/client/index.html'))) throw new Error('build the client first: npm run build');
const E2E_NOW = '2026-12-16T06:30:00Z'; // a Wednesday, 10:00 in Tehran, not a holiday
const E2E_START = Date.now();
const env = { ...process.env, E2E_NOW, E2E_START: String(E2E_START), DATA_DIR: data, E2E_SEED: '1', NO_WORKER: '1', NODE_NO_WARNINGS: '1', DB_DATABASE: database, DB_PASSWORD: process.env.DB_PASSWORD ?? 'tahator-dev' };
const run = (args) => new Promise((res, rej) => { const p = spawn(process.execPath, ['--import', 'tsx', ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('exit', (c) => (c === 0 ? res(out) : rej(new Error(`${args.join(' ')} exited ${c}`)))); });
const seed = JSON.parse((await run(['scripts/e2e-seed.ts'])).trim().split('\n').pop());
const port = await freePort();
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/main.ts'], { cwd: root, env: { ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}/up`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }

const results = [];
let lastPage = null;
let stepName = '';
const step = (n) => { stepName = n; };
const problems = [];
const browser = await chromium.launch();
const browserVersion = browser.version();

async function session(username, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, locale: 'fa-IR', hasTouch: viewport.width < 600, isMobile: viewport.width < 600, permissions: ['geolocation'], geolocation: { latitude: 35.7, longitude: 51.4 } });
  // the browser's clock starts on the same fixed day as the server and then runs normally
  await ctx.clock.install({ time: new Date(Date.parse(E2E_NOW) + (Date.now() - E2E_START)) });
  await ctx.clock.resume();
  const page = await ctx.newPage();
  lastPage = page;
  page.on('console', (m) => {
    if (m.type() !== 'error' || m.text().includes('ERR_INTERNET_DISCONNECTED')) return;
    // the accessibility checker injects its own styles while it runs; the page's CSP refusing them is expected
    if (axeRunning && m.text().includes('inline style')) return;
    // the «not found» page answers with HTTP 404 on purpose; the browser logs that status
    if (stepName === 'portal 404' && m.text().includes('status of 404')) return;
    problems.push(`${username}: console error ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`${username}: page error ${e.message}`));
  let taps = 0;
  const tap = async (locator) => { await locator.first().click(); taps++; };
  await page.goto(`${base}/login`);
  await page.fill('#username', username);
  await page.fill('#password', PASS);
  await page.getByRole('button', { name: 'ورود' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return { ctx, page, tap, taps: () => taps, reset: () => { taps = 0; } };
}

/** Waits until the page has stopped changing: no request, no loading placeholder, no entrance animation, and the same height three times. */
async function settle(page) {
  await page.waitForLoadState('networkidle');
  let same = 0;
  let last = -1;
  for (let i = 0; i < 60 && same < 3; i++) {
    const h = await page.evaluate(() => (document.querySelector('.animate-pulse')
      || document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity) ? -1 : document.documentElement.scrollHeight));
    same = h >= 0 && h === last ? same + 1 : 0;
    last = h;
    await page.waitForTimeout(60);
  }
}

async function check(page, name) {
  await settle(page);
  const text = await page.evaluate(() => document.body.innerText);
  for (const w of BANNED) if (text.includes(w)) problems.push(`${name}: banned word «${w}» on screen`);
  await checkFit(page, name);
  // from the top, so fixed bars sit in the same place; toasts come and go with timing and are covered like other [data-volatile] values
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true, animations: 'disabled', caret: 'hide', mask: [page.locator('[data-volatile]')] });
  // [data-volatile] marks values that are random by design (verify codes, hashes); they are covered so screenshots compare
  await compareShot(name);
  await checkAxe(page, name);
}

/** Nothing scrolls the page sideways, and no control or its text is cut by the edge of the screen or of the side menu (a sideways-scrolling row is fine). */
async function checkFit(page, name) {
  const r = await page.evaluate(() => {
    const cut = [];
    for (const el of document.querySelectorAll('button, a, input, textarea, select, h1, h2')) {
      const b = el.getBoundingClientRect();
      if (b.width < 2 || b.height < 2 || el.closest('.sr-only') || !el.checkVisibility()) continue;
      let left = 0; let right = document.documentElement.clientWidth; let rolls = false;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) { rolls = true; break; }
        if (p.tagName === 'ASIDE') { const a = p.getBoundingClientRect(); left = Math.max(left, a.left); right = Math.min(right, a.right); }
      }
      if (!rolls && (b.left < left - 1 || b.right > right + 1)) cut.push((el.getAttribute('aria-label') || el.textContent || el.id).trim().slice(0, 40));
    }
    return { overflow: document.documentElement.scrollWidth - window.innerWidth, cut };
  });
  if (r.overflow > 1) problems.push(`${name}: sideways scroll of ${r.overflow}px`);
  if (r.cut.length) problems.push(`${name}: cut by the edge: ${r.cut.slice(0, 4).join(' | ')}`);
}

/** Accessibility (WCAG 2.2 A and AA, as Kashi checks its components): a serious or critical finding fails the run. */
async function checkAxe(page, name) {
  axeRunning++;
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze().finally(() => { axeRunning--; });
  for (const v of axe.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) {
    a11y.push(`${name}: ${v.id} (${v.impact}) × ${v.nodes.length} — ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
  }
}
const a11y = [];
let axeRunning = 0; // how many pages are being checked right now (sizes run side by side)

/** Compares a screenshot with its approved copy (e2e/screens) in a blank page's canvas; more than 0.2 % changed pixels is a problem. */
const approved = join(root, 'e2e/screens');
let cmpPage = null;
async function compareShot(name) {
  const now = join(shots, `${name}.png`);
  const ref = join(approved, `${name}.png`);
  if (process.env.E2E_UPDATE_SCREENS === '1') { mkdirSync(approved, { recursive: true }); copyFileSync(now, ref); return; }
  if (!existsSync(ref)) { problems.push(`${name}: no approved screenshot (run with E2E_UPDATE_SCREENS=1 and look at it)`); return; }
  cmpPage ??= await (await browser.newContext()).newPage();
  const r = await cmpPage.evaluate(async ([a, b]) => {
    const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const [x, y] = await Promise.all([load(a), load(b)]);
    if (x.width !== y.width || x.height !== y.height) return { size: `${y.width}×${y.height} → ${x.width}×${x.height}` };
    const px = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const p = px(x); const q = px(y);
    let diff = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 48) diff++;
    return { ratio: diff / (p.length / 4) };
  }, [`data:image/png;base64,${readFileSync(now).toString('base64')}`, `data:image/png;base64,${readFileSync(ref).toString('base64')}`]);
  if (r.size) visual.push(`${name}: screenshot size changed ${r.size}`);
  else if (r.ratio > 0.002) visual.push(`${name}: ${(r.ratio * 100).toFixed(2)} % of the screenshot changed`);
}
const visual = [];
/** Pixels only compare on the machine kind that approved them: browser build, system and installed fonts (e2e/screens/RENDERER.txt). */
function rendererStamp() {
  let os = process.platform;
  try { os = /PRETTY_NAME="?([^"\n]*)/.exec(readFileSync('/etc/os-release', 'utf8'))?.[1] ?? os; } catch { /* not linux */ }
  let fonts = '';
  try { fonts = execFileSync('fc-list', [':', 'family'], { encoding: 'utf8' }).split('\n').sort().join('\n'); } catch { /* no fontconfig */ }
  return `chromium ${browserVersion} · ${os} · fonts ${createHash('sha256').update(fonts).digest('hex').slice(0, 12)}`;
}
const stampFile = join(approved, 'RENDERER.txt');

function record(job, taps, note) {
  results.push({ job, taps, note });
}

/** Picks an option in a Select (decision 0020): inline cards are radios; a sheet opens and lists options. `want` is a label or an index. */
async function choose(page, picker, want) {
  // a picker that is still loading its list shows as empty cards; wait for a choice (or for it to turn into a sheet) first
  await picker.locator('[role=radio]').first().or(page.locator('[data-picker="sheet"]')).first().waitFor({ timeout: 5000 }).catch(() => {});
  const kind = await picker.getAttribute('data-picker');
  const of = (scope, role) => typeof want === 'number' ? scope.getByRole(role).nth(want) : scope.getByRole(role, { name: want, exact: true });
  if (kind === 'cards') return of(picker, 'radio').click();
  await picker.click();
  await of(page.locator('dialog[open]'), 'option').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' }).catch(() => {});
}

try {
  // 1. broker: my work, agreements, a new need (with a new party made inside the form), ask a supplier for a price
  const b = await session('broker');
  await check(b.page, '01-broker-today');
  b.reset();
  await b.tap(b.page.getByRole('link', { name: /^توافق‌ها/ }));
  await b.page.waitForURL(/\/agreements/); // an Inertia visit swaps the page when the server answers
  await b.page.getByText('آسانسور در برابر سهم واحد ۸').waitFor();
  await check(b.page, '02-agreements-mobile');
  // 0.6.5: a request is one wizard of big cards (decision 0043): kind → builder and project → items (+ قلم دیگر, ready bundles) → payment;
  // a party that is not in the list yet is made from inside it and comes back selected
  await b.tap(b.page.getByRole('navigation', { name: 'منوی پایین' }).getByRole('link', { name: /درخواست‌ها/ }));
  await b.page.waitForURL(/\/(requests|needs)/);
  b.reset();
  await b.tap(b.page.getByRole('link', { name: /درخواست تازه/ }).first());
  await b.page.waitForURL(/\/requests\/new/);
  await b.page.getByText('چه می‌خواهید ثبت کنید؟').waitFor();
  await check(b.page, '02a-request-kind');
  await b.tap(b.page.locator('#rw-kind-need'));
  const nb = b.page.locator('#rw-party');
  await nb.waitFor();
  if ((await nb.getAttribute('data-picker')) === 'sheet') await nb.click();
  await b.tap(b.page.locator('[data-create]:visible').filter({ hasText: 'طرف تازه' }).first());
  await b.page.locator('#np-name:visible').fill('سنگ‌بری زاگرس');
  await b.page.getByRole('checkbox', { name: 'سازنده' }).check();
  await check(b.page, '02b-new-party-inside-need');
  await b.page.getByRole('dialog', { name: 'طرف تازه', exact: true }).getByRole('button', { name: 'ثبت' }).click();
  await b.page.getByRole('dialog', { name: 'طرف تازه', exact: true }).waitFor({ state: 'detached' });
  const picked = await b.page.locator('#rw-party').evaluate((el) => (el.getAttribute('data-picker') === 'sheet' ? el.textContent : el.querySelector('[aria-checked="true"]')?.textContent) ?? '');
  if (!picked.includes('سنگ‌بری زاگرس')) throw new Error(`new party not selected: ${picked}`);
  record('کارشناس: طرف تازه از داخل فرم درخواست', b.taps(), 'سازنده → طرف تازه → نام و نقش → ذخیره؛ همان طرف انتخاب می‌شود');
  b.reset();
  await choose(b.page, b.page.locator('#rw-party'), 'ساختمان‌سازی سپیدار');
  await b.tap(b.page.getByRole('button', { name: 'بعدی' }));
  // leaving the basket empty says why, in view
  await b.tap(b.page.getByRole('button', { name: 'بعدی' }));
  await b.page.getByRole('alert').filter({ hasText: 'دست‌کم یک قلم' }).first().waitFor();
  // an item: its group and the item as big tiles, then what exactly and how much; the title is made from the item
  await b.tap(b.page.locator('#rw-add-item'));
  await b.tap(b.page.locator('dialog[open]').getByRole('button', { name: /^تأسیسات مکانیکی/ }));
  await b.tap(b.page.locator('dialog[open]').getByRole('button', { name: /^موتورخانه/ }));
  await b.page.fill('#rw-spec', 'برج سپیدار');
  await b.page.getByText('عنوان: موتورخانه برج سپیدار').waitFor();
  await b.page.fill('#rw-qty', '1');
  await check(b.page, '02c-new-need');
  await b.tap(b.page.locator('dialog[open]').getByRole('button', { name: 'افزودن به درخواست' }));
  // a ready bundle adds the usual items of a stage; one is left out
  await b.tap(b.page.getByRole('button', { name: /^آسانسور/ }));
  await b.tap(b.page.locator('dialog[open]').getByRole('checkbox', { name: 'آسانسور خودرو' }));
  await check(b.page, '02c2-request-bundle');
  await b.tap(b.page.locator('dialog[open]').getByRole('button', { name: /^افزودن ۱ قلم/ }));
  await b.page.getByRole('list', { name: 'اقلام این درخواست' }).getByRole('listitem').nth(1).waitFor();
  await check(b.page, '02c3-request-basket');
  await b.tap(b.page.getByRole('button', { name: 'بعدی' }));
  await b.tap(b.page.locator('#rw-pay-both'));
  await check(b.page, '02c4-request-review');
  await b.tap(b.page.getByRole('button', { name: 'ثبت درخواست' }));
  await b.page.waitForURL(/\/needs$/);
  await b.tap(b.page.getByRole('link', { name: /موتورخانه برج سپیدار/ }).first());
  await b.page.waitForURL(/\/needs\/\d+/);
  await b.page.getByText('از تأمین‌کننده قیمت بخواهید').first().waitFor(); // the need's one next step
  await b.tap(b.page.getByRole('button', { name: 'قیمت بخواهید' }).first());
  // only the suppliers that fit (scope and city) are suggested, with why; any other is found by search
  await b.page.locator('[data-suggest]').first().waitFor();
  await check(b.page, '03a-ask-suggested');
  await b.tap(b.page.getByRole('checkbox', { name: /تأسیسات پارس/ }));
  await b.tap(b.page.getByRole('dialog', { name: 'از چه کسانی قیمت بخواهیم؟' }).getByRole('button', { name: /^فرستادن/ }));
  await b.page.getByText('منتظر پیشنهاد تأمین‌کننده').first().waitFor();
  record('کارشناس: درخواست دوقلمی و قیمت‌خواهی از تأمین‌کننده', b.taps(), 'درخواست تازه → نیاز → سازنده → قلم با کارت‌ها، مشخصات، مقدار → بستهٔ آسانسور → پرداخت → ثبت → قیمت بخواهید → فرستادن');
  await check(b.page, '03-need-asked');
  const needUrl = b.page.url();

  step('deal');
  // 2. broker: the «معامله» step of the waiting agreement (elevators 4,000 million toman): the builder pays with 35 metres of unit 8,
  // the difference is covered with cash in one tap, and the amount and terms are approved (0041)
  b.reset();
  await b.page.goto(`${base}/agreements/${seed.waiting}?tab=deal`);
  await b.page.locator('[data-deal-simple]').waitFor();
  if (await b.page.getByText('دهنده', { exact: true }).count()) throw new Error('the deal step must not ask for a giver and a receiver');
  await b.tap(b.page.getByRole('button', { name: 'افزودن پرداخت' }));
  const pay = b.page.getByRole('dialog', { name: 'افزودن پرداخت سازنده' });
  await b.tap(pay.getByRole('radio', { name: /واحد ۸/ }));
  await pay.locator('input[inputmode="decimal"]').first().fill('35');
  await pay.locator('input[inputmode="numeric"]').first().fill('100000000');
  await pay.getByText('۳٬۵۰۰٬۰۰۰٬۰۰۰').first().waitFor(); // area × price per metre, shown before saving
  await check(b.page, '04a-pay-with-property');
  await b.tap(pay.getByRole('button', { name: 'افزودن به پرداخت‌ها' }));
  step('deal: cover the difference');
  await b.page.locator('[data-diff]').getByText(/کمتر می‌پردازد/).waitFor();
  await check(b.page, '04b-deal-not-balanced');
  await b.tap(b.page.getByRole('button', { name: /^نقد از سازنده/ }));
  await b.page.getByText('تراز است').first().waitFor();
  record('کارشناس: پرداخت سازنده با ملک و تراز کردن معامله', b.taps(), 'افزودن پرداخت → ملک، متراژ، قیمت هر متر → افزودن → نقد از سازنده');
  await check(b.page, '04-deal-balanced');
  // the case expert may approve the amount and terms too; the agreement goes straight to «قرارداد و تضامین»
  await b.tap(b.page.getByRole('button', { name: 'تأیید مبلغ و مفاد، رفتن به قرارداد' }));
  await b.page.getByText('مرحلهٔ «قرارداد و تضامین»').waitFor();
  await check(b.page, '04c-terms-approved');
  await b.page.goto(`${base}/agreements/${seed.live}?tab=contract`);
  const flow = b.page.getByRole('list', { name: 'مسیر توافق', exact: true });
  await flow.waitFor();
  if (await flow.count() !== 1 || await b.page.getByRole('tab', { name: /^مسیر/ }).count()) {
    throw new Error('the agreement header must show one progress strip without a path tab');
  }
  const stageRows = await flow.locator('li').evaluateAll((steps) => new Set(steps.map((s) => s.offsetTop)).size);
  if (stageRows !== 1) throw new Error('the agreement stages must fit in one row on a phone');
  const contractSection = b.page.getByRole('button', { name: 'سند قرارداد', exact: true });
  const obligationsSection = b.page.getByRole('button', { name: 'تعهدها', exact: true });
  await contractSection.and(b.page.locator('[aria-expanded="true"]')).waitFor();
  await check(b.page, '05-contract');
  await obligationsSection.click();
  await obligationsSection.and(b.page.locator('[aria-expanded="true"]')).waitFor();
  await contractSection.and(b.page.locator('[aria-expanded="false"]')).waitFor();
  if (!b.page.url().endsWith('?tab=contract')) throw new Error('expanding agreement details should stay on the same page');
  await b.page.goto(`${base}/agreements/${seed.live}?tab=obligations`);
  await obligationsSection.and(b.page.locator('[aria-expanded="true"]')).waitFor();
  await check(b.page, '06-obligations-broker');

  step('portal');
  // 3. supplier on the portal: send proof with a photo, offline first, then back online
  const s = await session('supplier');
  await check(s.page, '07-portal-home');
  s.reset();
  await s.tap(s.page.getByRole('link', { name: /موتورخانه برج نارون/ }).first());
  await s.page.waitForURL(/\/portal\/cases\/\d+/);
  await s.page.getByText('تعهدها').waitFor();
  await check(s.page, '08-portal-case');
  const card = s.page.locator('li').filter({ hasText: 'کالای موتورخانه' }).filter({ has: s.page.getByRole('button', { name: 'فرستادن مدرک' }) }).first();
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
  // the button opens the camera directly; the chosen photo opens the send panel
  const chooser = s.page.waitForEvent('filechooser');
  await s.tap(card.getByRole('button', { name: 'فرستادن مدرک' }));
  await (await chooser).setFiles({ name: 'chiller.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await s.ctx.setOffline(true);
  await s.tap(card.getByRole('button', { name: 'فرستادن', exact: true }));
  await s.page.getByText('منتظر اینترنت').first().waitFor();
  record('تأمین‌کننده: فرستادن عکس تحویل از درگاه (بدون اینترنت)', s.taps(), 'پرونده → فرستادن مدرک → (گرفتن عکس با دوربین) → فرستادن');
  await check(s.page, '09-portal-offline-queued');
  await s.ctx.setOffline(false);
  await s.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await s.page.waitForTimeout(1500);
  await s.page.reload();
  await s.page.getByText('منتظر تأیید').first().waitFor();
  await check(s.page, '10-portal-sent-after-online');
  // 0.3: the giver reports progress; the receiver (builder) confirms «دریافت شد»; health and the monthly report
  const prog = s.page.locator('li').filter({ hasText: 'کالای موتورخانه' }).filter({ has: s.page.getByRole('button', { name: 'گزارش پیشرفت' }) }).first();
  await s.tap(prog.getByRole('button', { name: 'گزارش پیشرفت' }));
  const progForm = s.page.locator('li').filter({ has: s.page.getByRole('button', { name: 'ثبت گزارش' }) }).last();
  await progForm.locator('input[inputmode="numeric"]').fill('60');
  await s.tap(progForm.getByRole('button', { name: 'ثبت گزارش' }));
  await s.page.getByText('پیشرفت ۶۰٪').first().waitFor();
  record('تأمین‌کننده: گزارش پیشرفت', s.taps(), 'گزارش پیشرفت → درصد → ثبت');
  const bl = await session('builder');
  await bl.page.goto(`${base}/portal/cases/${seed.live}`);
  bl.reset();
  await bl.tap(bl.page.getByRole('button', { name: 'دریافت شد' }).first());
  await bl.page.getByText('گیرنده دریافت را تأیید کرد').first().waitFor();
  record('سازنده: «دریافت شد»', bl.taps(), 'یک لمس روی تعهدی که به او می‌رسد');
  await bl.page.getByText('سلامت قرارداد').waitFor();
  await check(bl.page, '10b-portal-received-health');
  await bl.page.getByRole('link', { name: 'گزارش ماهانه' }).click();
  await bl.page.getByRole('button', { name: 'چاپ یا PDF' }).waitFor();
  await check(bl.page, '10c-monthly-report');

  step('inspector');
  // 4. inspector: accept the proof in one tap
  const i = await session('inspector');
  i.reset();
  await i.tap(i.page.getByRole('link', { name: /^تأیید مدرک/ }));
  await i.page.waitForURL(/\/inspect/);
  await i.page.getByRole('button', { name: 'تأیید', exact: true }).first().waitFor();
  await check(i.page, '11-inspector-queue');
  // «تأیید» is sent after the undo window (a few seconds)
  const reviewed = i.page.waitForResponse((r) => /\/api\/obligations\/\d+\/review$/.test(r.url()) && r.request().method() === 'POST', { timeout: 20000 });
  await i.tap(i.page.getByRole('button', { name: 'تأیید', exact: true }));
  await i.page.getByText('تأیید شد.').waitFor();
  await check(i.page, '11b-inspector-undo');
  await reviewed;
  record('ناظر: تأیید مدرک رسیده', i.taps(), 'منوی پایین → تأیید');
  await check(i.page, '12-inspector-after');

  // 5. the share release is visible to the supplier
  await s.page.goto(`${base}/portal`);
  await s.page.getByText('آزادشده:').first().waitFor();
  await check(s.page, '13-portal-share-released');

  step('free task');
  await b.page.goto(`${base}/today`);
  await b.tap(b.page.getByRole('button', { name: 'کار تازه' }));
  const td = b.page.getByRole('dialog', { name: 'کار تازه' });
  await td.locator('#todo-title').fill('تماس با تأمین‌کننده');
  await td.locator('textarea').first().fill('گرفتن پیش‌فاکتور\nفرستادن برای مالی');
  await b.tap(td.getByRole('button', { name: 'ثبت' }));
  await b.page.locator('[data-todo="تماس با تأمین‌کننده"]').waitFor();
  await check(b.page, '04c-my-tasks');
  await b.tap(b.page.getByRole('button', { name: 'انجام شد: تماس با تأمین‌کننده' }));
  await b.page.getByText('«تماس با تأمین‌کننده» انجام شد.').waitFor();
  record('کارشناس: کار آزاد تازه و انجام آن', b.taps(), 'کار تازه → عنوان → ثبت → انجام شد');

  step('owner pages');
  // 6. owner pages, phone and desktop
  const a = await session('admin');
  for (const [path, name] of [['/', '13b-admin-dashboard-home'], ['/today', '13c-admin-today'], ['/reports', '14-reports'], ['/investors', '15-investors'], ['/liquidity', '16-liquidity'], ['/disputes', '17-disputes'], ['/parties', '18-parties'], ['/projects', '19-projects'], ['/catalog', '20-catalog'], ['/requests', '21-requests'], ['/needs', '21b-needs'], ['/users', '22-users'], ['/settings/updates', '23-updates']]) {
    await a.page.goto(base + path);
    await check(a.page, name);
  }
  // «+ جدید» on the dashboard: one tap opens the cards, a second opens the request form on its own page
  await a.page.goto(base + '/');
  await a.page.getByRole('button', { name: 'جدید' }).first().click();
  await a.page.locator('dialog[open]').getByText('چه چیزی شروع کنیم؟').waitFor();
  await check(a.page, '13d-new-menu');
  await a.page.locator('dialog[open]').getByRole('button', { name: /^درخواست/ }).click();
  await a.page.waitForURL(/\/requests\/new/);
  await a.page.getByText('چه می‌خواهید ثبت کنید؟').waitFor();
  const d = await session('admin2', { width: 1366, height: 900 });
  for (const [path, name] of [['/agreements', '30-desktop-agreements'], ['/needs', '30b-desktop-needs'], [`/agreements/${seed.live}?tab=deal`, '31-desktop-deal'], ['/reports', '32-desktop-reports'], [`/agreements/${seed.live}?tab=obligations`, '33-desktop-obligations']]) {
    await d.page.goto(base + path);
    await check(d.page, name);
  }

  step('appearance');
  // 7. appearance: night mode for this person, a company colour with undo, then back to the default
  await a.page.goto(`${base}/settings/appearance`);
  await a.tap(a.page.getByRole('radio', { name: 'شب' }));
  await a.page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await a.tap(a.page.getByRole('radio', { name: 'فیروزه‌ای' }));
  await a.page.getByText('رنگ عوض شد.').waitFor();
  await check(a.page, '24-appearance-night-teal');
  await a.page.goto(`${base}/`);
  await check(a.page, '25-dashboard-night-teal');
  await a.page.goto(`${base}/settings/appearance`);
  await a.tap(a.page.getByRole('radio', { name: 'لیمویی', exact: true }));
  await a.page.getByText('رنگ عوض شد.').waitFor();
  await a.tap(a.page.getByRole('radio', { name: 'مثل گوشی' }));

  step('identity');
  // 8. identity: a ready font for everyone, a logo, then the roles page; back to the default font after
  await a.tap(a.page.getByRole('radio', { name: /استعداد/ }));
  await a.page.getByText('فونت عوض شد.').waitFor();
  await a.page.waitForFunction(() => getComputedStyle(document.body).fontFamily.includes('Estedad'));
  const logoPage = await a.ctx.newPage();
  await logoPage.setContent('<div id="l" style="width:96px;height:96px;background:#0a6f62;border-radius:22px;color:#fff;font:bold 60px sans-serif;display:flex;align-items:center;justify-content:center">ت</div>');
  const logoPng = await logoPage.locator('#l').screenshot();
  await logoPage.close();
  const logoChooser = a.page.waitForEvent('filechooser');
  await a.tap(a.page.getByRole('button', { name: 'گذاشتن لوگو' }));
  await (await logoChooser).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logoPng });
  await a.page.getByText('لوگو گذاشته شد.').waitFor();
  await a.page.getByRole('img', { name: 'لوگوی فعلی' }).waitFor();
  await check(a.page, '26-identity-font-logo');
  await a.page.goto(`${base}/settings/contracts`);
  await a.page.getByRole('heading', { name: 'قرارداد تهاتر' }).waitFor();
  await check(a.page, '27b-contract-library');
  await a.page.getByRole('radio', { name: 'بندها' }).or(a.page.getByRole('tab', { name: 'بندها' })).or(a.page.getByRole('link', { name: 'بندها' })).or(a.page.getByRole('button', { name: 'بندها' })).first().click();
  await a.page.getByRole('heading', { name: 'حسن انجام کار' }).waitFor();
  await check(a.page, '27c-clauses');
  // 0.3: the builder makes an amendment of the signed contract in eight steps; the parties then accept it in the portal
  await a.page.goto(`${base}/agreements/${seed.live}?tab=contract`);
  await a.tap(a.page.getByRole('button', { name: 'الحاقیه' }));
  const cb = a.page.getByRole('dialog', { name: 'الحاقیه' });
  await cb.getByRole('heading', { name: 'نوع قرارداد' }).waitFor();
  await check(a.page, '05b-builder-type');
  for (let i = 0; i < 5; i++) await cb.getByRole('button', { name: 'بعدی' }).click();
  await cb.getByRole('heading', { name: 'بندها' }).waitFor();
  await check(a.page, '05c-builder-clauses');
  await cb.getByRole('button', { name: 'بعدی' }).click();
  await cb.getByRole('button', { name: 'بعدی' }).click();
  await cb.getByText('کد استعلام اصالت').waitFor();
  await cb.locator('input').first().fill('تغییر سررسید تحویل');
  await check(a.page, '05d-builder-preview');
  await a.tap(cb.getByRole('button', { name: 'ساختن الحاقیه' }));
  await a.page.getByText('منتظر پذیرش:').waitFor();
  await check(a.page, '05e-amendment-waiting');
  record('حقوقی: الحاقیه با قراردادساز', a.taps(), 'الحاقیه → بعدی ×۷ → دلیل → ساختن الحاقیه');
  const code = (await a.page.locator('a[href^="/verify/"]').first().getAttribute('href'));
  await a.page.goto(`${base}${code}`);
  await a.page.getByText('این متن در سامانه ثبت شده است.').waitFor();
  await check(a.page, '05f-verify');
  await a.page.goto(`${base}/settings/prices`);
  await a.page.getByRole('heading', { name: 'موتورخانه و چیلر' }).waitFor();
  await check(a.page, '27d-prices');
  // 0.3: switch the dollar on, enter today's rate, then give an item a colour option
  await a.page.goto(`${base}/settings/currencies`);
  const usd = a.page.locator('[data-currency="USD"]');
  await a.tap(usd.getByRole('button', { name: 'روشن کن' }));
  await a.page.getByText('«دلار آمریکا» روشن شد.').waitFor();
  await a.tap(usd.getByRole('button', { name: 'نرخ امروز' }));
  const rf = a.page.getByRole('form', { name: 'نرخ دلار آمریکا' });
  await rf.locator('input[inputmode="numeric"]').fill('70000');
  await a.tap(rf.getByRole('button', { name: 'ثبت' }));
  await usd.getByText(/۷۰٬۰۰۰ تومان/).first().waitFor();
  await check(a.page, '27f-currencies');
  record('مالی: روشن کردن دلار و نرخ امروز', a.taps(), 'روشن کن → نرخ امروز → ثبت');
  await a.page.goto(`${base}/catalog`);
  const fold = a.page.getByText('گزینه‌ها (رنگ، ابعاد…)').first();
  await fold.click();
  const of = a.page.getByRole('form', { name: 'گزینهٔ تازه' });
  await of.getByPlaceholder('رنگ').fill('رنگ');
  await of.getByPlaceholder('سفید').fill('مشکی');
  await of.locator('input[dir="ltr"]').fill('10');
  await of.getByRole('button', { name: 'افزودن' }).click();
  await a.page.getByText('رنگ: مشکی').waitFor();
  await check(a.page, '27g-item-options');
  // 0.3 phase 7: notices, Bale linking page, Excel export from the dashboard
  await a.page.goto(`${base}/notifications`);
  await a.page.getByRole('heading', { name: 'اعلان‌ها' }).waitFor();
  await check(a.page, '27h-notifications');
  await a.page.goto(`${base}/settings/bale`);
  await a.page.getByRole('heading', { name: 'اتصال بله' }).waitFor();
  await check(a.page, '27i-bale');
  await a.page.goto(`${base}/`);
  const dl = a.page.waitForEvent('download');
  await a.page.getByRole('link', { name: /خروجی اکسل/ }).click();
  const file = await (await dl).path();
  const head = (await import('node:fs')).readFileSync(file).subarray(0, 2).toString('latin1');
  if (head !== 'PK') problems.push('excel export: not a workbook');
  await a.page.goto(`${base}/settings`);
  await a.page.getByRole('link', { name: 'فهرست قیمت' }).waitFor();
  await check(a.page, '27-settings');
  await a.tap(a.page.getByRole('link', { name: 'نقش‌ها' }));
  await a.page.getByText('مدیرعامل (فقط دیدن)').waitFor();
  await check(a.page, '27-roles');
  // 0.3: a new role by copying a ready one and ticking permissions
  await a.page.getByRole('button', { name: 'نقش تازه' }).click();
  const rd = a.page.getByRole('dialog', { name: 'نقش تازه' });
  await rd.locator('#role-name').fill('حقوقی ارشد');
  await choose(a.page, rd.locator('[data-picker]').first(), 'حقوقی');
  await rd.getByRole('checkbox', { name: /دیدن کد ملی/ }).waitFor();
  await check(a.page, '27e-new-role');
  await rd.getByRole('button', { name: 'ثبت' }).click();
  await a.page.getByRole('heading', { name: 'حقوقی ارشد' }).waitFor();
  // the fixed category tree: switch a subcategory off and back with undo, then pick one in two taps on «کالا و خدمات»
  await a.page.goto(`${base}/settings/categories`);
  await a.page.getByRole('heading', { name: 'آهن‌آلات' }).waitFor();
  await check(a.page, '28-categories');
  await a.page.getByRole('button', { name: 'میلگرد', exact: true }).click();
  await a.page.getByText('«میلگرد» خاموش شد.').waitFor();
  await a.page.getByText('برگرداندن').click();
  await a.page.waitForTimeout(300);
  // 0.6.6 asset types: the settings list, then a car as an asset from big type cards (no area asked), shown with its quantity
  await a.page.goto(`${base}/settings/asset-types`);
  await a.page.getByRole('heading', { name: 'خودرو', exact: true }).waitFor();
  await check(a.page, '28b-asset-types');
  await a.page.goto(`${base}/projects`);
  await a.page.getByRole('button', { name: 'دارایی تازه' }).click();
  const ad = a.page.locator('dialog[open]');
  await ad.locator('#asset-type-car').waitFor();
  await check(a.page, '19b-asset-type-cards');
  await ad.locator('#asset-type-car').click();
  await choose(a.page, ad.locator('[data-picker]').first(), /ساختمان‌سازی نارون/);
  await ad.getByLabel('عنوان').fill('پژو ۲۰۷ سفید');
  await ad.getByLabel('سازنده', { exact: true }).fill('ایران‌خودرو');
  await ad.getByLabel('مدل', { exact: true }).fill('۲۰۷');
  await ad.getByLabel('سال ساخت', { exact: true }).fill('1402');
  await ad.getByLabel('ارزش کل').fill('80000000');
  if (await ad.getByText('متراژ').count()) problems.push('asset form: a car is asked for an area');
  await check(a.page, '19c-asset-car-form');
  await ad.getByRole('button', { name: 'ثبت' }).click();
  await ad.waitFor({ state: 'detached' });
  await a.page.getByRole('tab', { name: /دارایی‌ها/ }).click();
  await a.page.getByText('پژو ۲۰۷ سفید').locator('visible=true').first().waitFor();
  await a.page.getByText('۱ دستگاه').locator('visible=true').first().waitFor();
  await check(a.page, '19d-asset-list-types');
  await a.page.goto(`${base}/catalog`);
  await a.page.getByRole('button', { name: /تازه/ }).first().click();
  await a.page.locator('[data-picker="category"]:visible').click();
  await a.page.locator('dialog[open]').getByRole('option', { name: /آهن‌آلات/ }).click();
  await check(a.page, '29-category-picker');
  await a.page.locator('dialog[open]').getByRole('option', { name: 'میلگرد', exact: true }).click();
  await a.page.locator('[data-picker="category"]:visible', { hasText: 'آهن‌آلات › میلگرد' }).waitFor();
  // 0.6.7: the supplier's own catalog on its page: add an item named from the category table, take it off and undo
  await a.page.keyboard.press('Escape');
  await a.page.goto(`${base}/parties`);
  await a.page.getByText('تأسیسات پارس').locator('visible=true').first().click();
  await a.page.waitForURL(/\/parties\/\d+/);
  const sc = a.page.locator('section', { has: a.page.getByRole('heading', { name: 'کاتالوگ', exact: true }) });
  await sc.getByRole('button', { name: 'قلم تازه' }).click();
  const od = a.page.getByRole('dialog', { name: 'قلم تازهٔ کاتالوگ' });
  await od.locator('[data-picker="category"]').click();
  await a.page.locator('dialog[open]').getByRole('option', { name: /آهن‌آلات/ }).click();
  await a.page.locator('dialog[open]').getByRole('option', { name: 'میلگرد', exact: true }).click();
  await od.getByLabel('مشخصات (اختیاری)').fill('سایز ۱۴');
  await od.getByRole('button', { name: 'ثبت' }).click();
  await od.waitFor({ state: 'hidden' });
  await sc.getByText('میلگرد، سایز ۱۴').waitFor();
  await check(a.page, '18b-supplier-catalog');
  await sc.locator('li', { hasText: 'میلگرد، سایز ۱۴' }).getByRole('button', { name: 'برداشتن از کاتالوگ' }).click();
  const toastMsg = a.page.getByText('«میلگرد، سایز ۱۴» از کاتالوگ برداشته شد.');
  await toastMsg.waitFor();
  await toastMsg.locator('..').getByRole('button', { name: 'برگرداندن' }).click();
  await sc.locator('li', { hasText: 'میلگرد، سایز ۱۴' }).getByRole('button', { name: 'برداشتن از کاتالوگ' }).waitFor();
  // manual dispute from a phone call: «+ جدید» → «اختلاف» → case → obligation → against → channel and text → its own page
  await a.page.goto(`${base}/`);
  await a.page.getByRole('button', { name: 'جدید' }).first().click();
  await a.page.locator('dialog[open]').getByRole('button', { name: /^اختلاف/ }).click();
  await a.page.waitForURL(/\/disputes/);
  const wiz = a.page.locator('dialog[open]');
  await wiz.getByText('پرونده', { exact: true }).first().waitFor();
  await choose(a.page, wiz.locator('[data-picker]').first(), 0);
  await wiz.getByRole('button', { name: 'بعدی' }).click();
  await wiz.getByRole('radio').first().click();
  await wiz.getByRole('button', { name: 'بعدی' }).click();
  await wiz.getByRole('button', { name: 'بعدی' }).click();
  await wiz.locator('textarea').fill('سازنده تلفنی خبر داد که تحویل عقب افتاده است');
  await check(a.page, '30-manual-dispute');
  await wiz.getByRole('button', { name: 'ثبت و فرستادن اخطار' }).click();
  await a.page.waitForURL(/\/disputes\/\d+/);
  await a.page.getByText(/ثبت دستی \(از راه تماس تلفنی\)/).first().waitFor();
  // 0.3: the project wizard (one question per screen, floor table by tap) and the project page with a plan upload
  await a.page.goto(`${base}/project-wizard`);
  await a.page.locator('#pw-name').fill('برج سرو');
  await a.page.getByRole('button', { name: 'بعدی' }).click();
  await choose(a.page, a.page.locator('#pw-builder'), 'ساختمان‌سازی نارون');
  await a.page.getByRole('button', { name: 'بعدی' }).click();
  await a.page.getByRole('button', { name: 'بعدی' }).click();
  await a.page.locator('#pw-to').fill('3');
  await a.page.locator('#pw-parking').fill('1');
  await a.page.locator('#pw-storage').fill('1');
  await check(a.page, '19a-project-wizard-prices');
  await a.page.getByRole('button', { name: 'بعدی' }).click();
  // 0.6.4: a floor is added on top; a unit's area changes its width; parking spaces and storerooms per unit
  await a.page.getByRole('button', { name: 'طبقهٔ بالاتر' }).click();
  await a.page.locator('#pw-unit-area').fill('200');
  await a.page.locator('#pw-unit-parking').fill('2');
  const [w1, w2] = await Promise.all([a.page.getByRole('button', { name: /^واحد ۷/ }), a.page.getByRole('button', { name: /^واحد ۱(?!\d)/ })].map(async (l) => (await l.first().boundingBox()).width));
  if (!(w1 > w2 * 1.6)) throw new Error(`a 200 m² unit should be about twice as wide as a 100 m² one: ${w1} vs ${w2}`);
  await a.page.getByRole('button', { name: /^واحد ۳/ }).first().click();
  await check(a.page, '19b-project-wizard-floors');
  await a.page.getByRole('button', { name: 'بعدی' }).click();
  await a.page.locator('[data-value="استخر"]').click();
  await a.page.locator('#pw-amenity').fill('زمین بازی کودک');
  await a.page.getByRole('button', { name: 'افزودن' }).click();
  await check(a.page, '19b2-project-wizard-amenities');
  await a.page.getByRole('button', { name: 'بعدی' }).click();
  await a.page.getByRole('button', { name: 'ثبت پروژه' }).click();
  await a.page.waitForURL(/\/projects\/\d+/);
  await a.page.getByText('طبقهٔ ۴').first().waitFor();
  await a.page.getByText('زمین بازی کودک').first().waitFor();
  await a.page.locator('input[type=file]').last().setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 e2e plan') });
  await a.page.getByRole('link', { name: 'plan.pdf' }).waitFor();
  await check(a.page, '19c-project-page');
  step('project facts and party profile');
  // 0.4 phase 2: the project's facts, then a party's profile and a contact person
  await a.tap(a.page.getByRole('button', { name: 'ویرایش' }).first());
  await choose(a.page, a.page.locator('#pf-usage'), 'مسکونی');
  await a.page.getByRole('dialog', { name: 'مشخصات پروژه' }).getByRole('button', { name: 'ثبت' }).click();
  await a.page.getByRole('dialog', { name: 'مشخصات پروژه' }).waitFor({ state: 'detached' });
  await a.page.getByText('مسکونی').first().waitFor();
  await check(a.page, '19d-project-facts');
  await a.page.goto(`${base}/parties`);
  await a.tap(a.page.locator('text=ساختمان‌سازی نارون >> visible=true').first());
  await a.page.waitForURL(/\/parties\/\d+/);
  await a.tap(a.page.getByRole('button', { name: 'فرد تازه' }));
  await a.page.locator('#pc-name:visible').fill('مهندس کاری');
  await a.page.getByRole('dialog', { name: 'فرد تازه' }).getByRole('button', { name: 'ثبت' }).click();
  await a.page.getByText('مهندس کاری').waitFor();
  await check(a.page, '19e-party-profile');
  await d.page.goto(`${base}/`);
  await check(d.page, '34-desktop-dashboard-identity');
  // the side menu keeps its place after a tap (it used to jump back to the top on every page)
  await d.page.setViewportSize({ width: 1366, height: 500 });
  const side = d.page.getByRole('navigation', { name: 'منوی اصلی' });
  const scrolled = await side.evaluate((el) => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); return el.scrollTop; });
  await side.getByRole('link', { name: 'تنظیمات' }).click();
  await d.page.waitForURL(/\/settings$/);
  await d.page.getByRole('link', { name: 'فهرست قیمت' }).waitFor();
  const kept = await side.evaluate((el) => el.scrollTop);
  if (scrolled > 0 && Math.abs(kept - scrolled) > 2) problems.push(`side menu jumped from ${scrolled} to ${kept} after a tap`);
  if (scrolled === 0) problems.push('side menu does not scroll at 500 px; the scroll test checks nothing');
  await d.page.setViewportSize({ width: 1366, height: 924 });
  await a.page.goto(`${base}/settings/appearance`);
  await a.tap(a.page.getByRole('radio', { name: /وزیرمتن/ }));
  await a.page.getByText('فونت عوض شد.').waitFor();

  step('need to agreement');
  // 0.6: the supplier prices the need from its portal; the expert sends it to the builder; the builder likes it without seeing the name;
  // the builder's brokerage contract is signed on its party page; then the name shows and the expert makes the agreement in one tap
  s.reset();
  await s.page.goto(`${base}/portal`);
  await s.tap(s.page.locator('li').filter({ hasText: 'موتورخانه برج سپیدار' }).getByRole('button', { name: 'دادن قیمت' }));
  await s.page.getByLabel('مبلغ کالا').fill('5000000000');
  await s.page.getByLabel('چند درصد با ملک (تهاتر)').fill('100');
  await s.page.getByLabel('مدت تحویل (روز)').fill('45');
  await s.page.getByLabel('شرح و شرایط (اختیاری)').fill('سنگ تراورتن، ضمانت پنج ساله');
  await s.tap(s.page.getByRole('button', { name: 'ثبت' }));
  await s.page.getByRole('button', { name: 'تغییر قیمت' }).first().waitFor();
  record('تأمین‌کننده: قیمت از درگاه', s.taps(), 'دادن قیمت → مبلغ، درصد ملک، روز، شرح → ثبت');
  await check(s.page, '40-supplier-priced');
  b.reset();
  await b.page.goto(needUrl);
  // one short row per supplier; tapping it opens the sheet with every detail and action (design ج, 0040)
  await b.page.locator('[data-offer-row]').first().waitFor();
  await check(b.page, '40a-offer-rows');
  await b.tap(b.page.locator('[data-offer-row]').first());
  await b.page.locator('[data-offer-more]:visible').first().waitFor();
  await check(b.page, '40b-offer-sheet');
  await b.page.getByRole('dialog').getByRole('button', { name: 'بستن' }).first().click();
  await b.tap(b.page.getByRole('button', { name: /^فرستادن .* پیشنهاد برای سازنده/ }));
  await b.page.getByText('منتظر سازنده', { exact: true }).first().waitFor();
  record('کارشناس: فرستادن پیشنهاد برای سازنده', b.taps(), 'یک لمس روی «کار بعدی»');
  const bu2 = await session('builder2');
  await bu2.page.getByText('پیشنهادهای رسیده').waitFor();
  await bu2.page.getByText('پیشنهاددهندهٔ ۱').first().waitFor();
  if (await bu2.page.getByText('تأسیسات پارس').count()) throw new Error('the builder sees a supplier name before its brokerage contract');
  await check(bu2.page, '41-builder-sees-offer');
  await bu2.tap(bu2.page.getByRole('button', { name: 'می‌پسندم' }));
  await bu2.page.getByText('پسندیدید', { exact: true }).waitFor();
  await b.page.goto(needUrl);
  await b.tap(b.page.getByRole('link', { name: 'ساختمان‌سازی سپیدار' }).first());
  await b.page.waitForURL(/\/parties\/\d+/);
  await b.tap(b.page.getByRole('button', { name: 'تنظیم قرارداد' }));
  await b.page.locator('#md-fee:visible').fill('3');
  await b.page.getByRole('dialog', { name: 'قرارداد کارگزاری' }).getByRole('button', { name: 'ثبت' }).click();
  await b.page.getByText('منتظر امضا').first().waitFor();
  const partyUrl = b.page.url();
  // the expert who drafted it records the builder's signature with the signed scan (the builder signed in person; 0039)
  void partyUrl;
  await b.tap(b.page.getByRole('button', { name: 'ثبت امضای طرف' }));
  await b.page.locator('#ms-file:visible').setInputFiles({ name: 'mandate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 signed mandate') });
  await b.tap(b.page.getByRole('dialog', { name: 'ثبت امضای قرارداد کارگزاری' }).getByRole('button', { name: 'ثبت امضا' }));
  await b.page.getByText('امضا شد', { exact: true }).waitFor();
  await check(b.page, '42-mandate-signed');
  await bu2.page.reload();
  await bu2.page.locator('text=تأسیسات پارس >> visible=true').first().waitFor();
  b.reset();
  await b.page.goto(needUrl);
  await b.tap(b.page.getByRole('button', { name: 'ساختن توافق با تأسیسات پارس' }));
  await b.page.waitForURL(/\/agreements\/\d+/);
  await b.page.getByText('مرحلهٔ «معامله»').waitFor();
  // one line says whose turn it is; each row of the stage says whose job it is (the same rows as «کارهای من»)
  await b.page.locator('[data-next]').getByText(/^نوبت شما: /).waitFor();
  await b.page.locator('[data-work="balance"]').waitFor();
  await b.page.locator('[data-work="approve-terms"]').getByText('با: کارشناس قیمت‌گذاری').waitFor();
  await b.page.getByRole('button', { name: 'معامله و تضامین', exact: true })
    .and(b.page.locator('[aria-expanded="true"]')).waitFor();
  record('کارشناس: ساختن توافق از پیشنهاد پسندیده', b.taps(), 'یک لمس روی «کار بعدی»؛ معامله با قلم‌های پیشنهاد ساخته می‌شود');
  await check(b.page, '43-agreement-from-offer');
  await a.page.goto(`${base}/settings/roles`);
  await a.page.locator('#committee-limit').fill('20000000000');
  await a.tap(a.page.getByRole('button', { name: 'ثبت' }).first());
  await a.page.getByText('سقف کمیته ثبت شد.').waitFor();

  step('portal 404');
  // 7. a portal user typing a staff address sees «not found», never staff data
  await s.page.goto(`${base}/needs`);
  await s.page.getByText('این صفحه پیدا نشد').waitFor();

  step('keyboard');
  // 8. a row of a list opens with the keyboard, not only with a tap
  await d.page.goto(`${base}/parties`);
  await d.page.getByRole('row').getByRole('button', { name: 'ساختمان‌سازی نارون' }).focus();
  await d.page.keyboard.press('Enter');
  await d.page.waitForURL(/\/parties\/\d+/);

  step('sizes');
  // 9. the main pages at every width people use, by day and by night; one session per person, the sizes side by side
  const staffPages = [['/', 'dashboard'], ['/today', 'today'], ['/requests', 'requests'], ['/requests/new', 'request-new'], ['/agreements', 'agreements'], [`/agreements/${seed.live}?tab=deal`, 'deal'], ['/parties', 'parties'], ['/projects', 'projects'], ['/users', 'users'], ['/settings', 'settings'], ['/settings/appearance', 'appearance']];
  const partyPages = [['/', 'portal'], ['/portal/own', 'portal-own'], ['/notifications', 'portal-notices']];
  const states = { staff: await d.ctx.storageState(), party: await s.ctx.storageState() };
  // [width, height, mode]: 390 and 1366 by night are the flows above; the smallest and largest are seen in both modes
  const sizes = [[320, 640, 'dark'], [320, 640, 'light'], [390, 844, 'light'], [768, 1024, 'light'], [768, 1024, 'dark'], [1366, 900, 'light'], [1920, 1080, 'light'], [1920, 1080, 'dark']];
  const keep = new Set(['light-390-dashboard', 'light-390-portal', 'dark-320-deal', 'light-768-deal', 'light-1366-deal', 'light-1920-dashboard']);
  const queue = [...sizes];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let size = queue.shift(); size; size = queue.shift()) {
      const [width, height, mode] = size;
      for (const [who, pages] of [['staff', staffPages], ['party', partyPages]]) {
        const ctx = await browser.newContext({ viewport: { width, height }, locale: 'fa-IR', hasTouch: width < 1000, isMobile: width < 1000, storageState: states[who] });
        await ctx.clock.install({ time: new Date(Date.parse(E2E_NOW) + (Date.now() - E2E_START)) });
        await ctx.clock.resume();
        await ctx.addCookies([{ name: 'tahator_theme', value: mode, url: base }]);
        const page = await ctx.newPage();
        page.on('pageerror', (e) => problems.push(`${mode} ${width}: page error ${e.message}`));
        for (const [path, key] of pages) {
          const name = `${mode}-${width}-${key}`;
          await page.goto(base + path);
          if (keep.has(name)) { await check(page, `50-${name}`); continue; }
          await settle(page);
          await checkFit(page, name);
          await checkAxe(page, name);
        }
        await ctx.close();
      }
    }
  }));
} catch (e) {
  problems.push(`flow failed at «${stepName}»: ${e.message.split('\n')[0]}`); if (process.env.E2E_DEBUG) console.error(e.stack);
  if (lastPage) await lastPage.screenshot({ path: join(shots, 'failure.png'), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

const stamp = rendererStamp();
if (process.env.E2E_UPDATE_SCREENS === '1') writeFileSync(stampFile, `${stamp}\n`);
const approvedOn = existsSync(stampFile) ? readFileSync(stampFile, 'utf8').trim() : '';
if (approvedOn === stamp) problems.push(...visual);
else if (visual.length) console.log(`screenshots were approved on «${approvedOn || 'unknown'}», this is «${stamp}»: ${visual.length} pixel differences listed in test-results/e2e-report.json, not counted`);
problems.push(...a11y);
writeFileSync(join(root, 'test-results/e2e-report.json'), JSON.stringify({ taps: results, problems, a11y, visual }, null, 2));
for (const r of results) console.log(`${String(r.taps).padStart(2)} لمس — ${r.job} (${r.note})`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`e2e ok: ${results.length} jobs, screenshots in test-results/screens`);
rmSync(data, { recursive: true, force: true });
