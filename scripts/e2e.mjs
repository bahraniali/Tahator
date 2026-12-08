/**
 * Browser test on a phone-sized screen (390×844) and a desktop: seeds a temporary installation, starts the real server,
 * and walks the main jobs the way people do them, counting taps; saves a screenshot of every page; fails on a console error,
 * a sideways scroll on the phone, or a banned word on screen.
 *
 * Rules: runs on a temporary folder, a free port and its own database whose name ends in «_e2e» (E2E_DB_DATABASE, default tahator_e2e);
 * the server is the same one that runs in production, serving the built client (npm run build first).
 * Never: touches a real installation or a database whose name does not end in «_e2e».
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shots = join(root, 'test-results/screens');
rmSync(join(root, 'test-results'), { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const BANNED = ['کوالیفیکیشن', 'تسک', 'undefined', 'NaN', 'null', '[object Object]', 'Error:'];
const PASS = 'e2e-password-1';

const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const data = mkdtempSync(join(tmpdir(), 'tahator-e2e-'));
const database = process.env.E2E_DB_DATABASE ?? 'tahator_e2e';
if (!/_e2e$/.test(database)) throw new Error('the e2e database name must end in _e2e');
if (!existsSync(join(root, 'dist/client/index.html'))) throw new Error('build the client first: npm run build');
const env = { ...process.env, DATA_DIR: data, E2E_SEED: '1', NO_WORKER: '1', NODE_NO_WARNINGS: '1', DB_DATABASE: database, DB_PASSWORD: process.env.DB_PASSWORD ?? 'tahator-dev' };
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

async function session(username, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, locale: 'fa-IR', hasTouch: viewport.width < 600, isMobile: viewport.width < 600, permissions: ['geolocation'], geolocation: { latitude: 35.7, longitude: 51.4 } });
  const page = await ctx.newPage();
  lastPage = page;
  page.on('console', (m) => {
    if (m.type() !== 'error' || m.text().includes('ERR_INTERNET_DISCONNECTED')) return;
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

async function check(page, name) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(150);
  const text = await page.evaluate(() => document.body.innerText);
  for (const w of BANNED) if (text.includes(w)) problems.push(`${name}: banned word «${w}» on screen`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1 && (page.viewportSize()?.width ?? 0) < 600) problems.push(`${name}: sideways scroll of ${overflow}px on the phone`);
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
}

function record(job, taps, note) {
  results.push({ job, taps, note });
}

/** Picks an option in a Select (decision 0020): inline cards are radios; a sheet opens and lists options. `want` is a label or an index. */
async function choose(page, picker, want) {
  const kind = await picker.getAttribute('data-picker');
  const of = (scope, role) => typeof want === 'number' ? scope.getByRole(role).nth(want) : scope.getByRole(role, { name: want, exact: true });
  if (kind === 'cards') return of(picker, 'radio').click();
  await picker.click();
  await of(page.locator('dialog[open]'), 'option').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' }).catch(() => {});
}

try {
  // 1. broker: today, board, open a new request (project, expert, first need; no counterparty), finish a task with a note, undo it
  const b = await session('broker');
  await check(b.page, '01-broker-today');
  b.reset();
  await b.tap(b.page.getByRole('link', { name: /^پرونده‌ها/ }));
  await b.page.waitForURL(/\/board\/barter/); // an Inertia visit swaps the page when the server answers
  await b.page.getByText('آسانسور در برابر سهم واحد ۸').waitFor();
  await check(b.page, '02-board-mobile');
  // 0.5: a new case is a three-step guide: builder and project, need cards as tabs [نیاز ۱][نیاز ۲][+], documents
  await b.tap(b.page.getByRole('button', { name: 'درخواست تازه' }));
  await b.page.waitForURL(/\/case-wizard/);
  // 0.3: a party that is not in the list yet is made from inside the form, and comes back selected
  const cwParty = b.page.locator('#cw-party');
  if ((await cwParty.getAttribute('data-picker')) === 'sheet') await cwParty.click();
  await b.tap(b.page.locator('[data-create]:visible').filter({ hasText: 'طرف تازه' }).first());
  await b.page.locator('#np-name:visible').fill('سنگ‌بری زاگرس');
  await b.page.getByRole('checkbox', { name: 'سازنده' }).check();
  await check(b.page, '02b-new-party-inside-case');
  await b.page.getByRole('dialog', { name: 'طرف تازه', exact: true }).getByRole('button', { name: 'ثبت' }).click();
  await b.page.getByRole('dialog', { name: 'طرف تازه', exact: true }).waitFor({ state: 'detached' });
  const picked = await b.page.locator('#cw-party').evaluate((el) => (el.getAttribute('data-picker') === 'sheet' ? el.textContent : el.querySelector('[aria-checked="true"]')?.textContent) ?? '');
  if (!picked.includes('سنگ‌بری زاگرس')) throw new Error(`new party not selected: ${picked}`);
  record('کارشناس: طرف تازه از داخل ویزارد پرونده', b.taps(), 'سازنده → طرف تازه → نام و نقش → ذخیره؛ همان طرف انتخاب می‌شود');
  b.reset();
  await choose(b.page, b.page.locator('#cw-party'), 'ساختمان‌سازی نارون');
  await b.page.locator('#cw-project').getByText('برج نارون').first().waitFor(); // a builder with one project gets it chosen
  await b.tap(b.page.getByRole('button', { name: 'سارا کارشناس' }));
  await b.tap(b.page.getByRole('button', { name: 'بعدی' }));
  await b.page.fill('#cw-need-0-title', 'نمای سنگی ۸۰۰ متر');
  await b.tap(b.page.getByRole('button', { name: 'نیاز تازه' }));
  await b.page.fill('#cw-need-1-title', 'آسانسور ۸ نفره');
  await check(b.page, '02c-case-wizard-needs');
  await b.tap(b.page.getByRole('button', { name: 'بعدی' }));
  await b.page.getByLabel('پروانهٔ ساخت').setInputFiles({ name: 'permit.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 permit') });
  await b.page.fill('#cw-title', 'نمای سنگی برج نارون');
  await check(b.page, '02d-case-wizard-documents');
  await b.tap(b.page.getByRole('button', { name: 'ساختن پرونده' }));
  await b.page.waitForURL(/\/cases\/\d+/);
  await b.page.getByText('مسیر پرونده').waitFor();
  await b.page.getByText('مدارک: ۲ کم است').waitFor();
  record('کارشناس: پروندهٔ تازه با ویزارد (دو نیاز و یک مدرک)', b.taps(), 'درخواست تازه → سازنده (پروژه خودش) → کارشناس → بعدی → دو کارت نیاز → بعدی → پروانه → ساختن');
  await check(b.page, '03-new-case');
  // a tab of a later phase is closed and says when it opens
  await b.tap(b.page.getByRole('tab', { name: /^معامله/ }));
  await b.page.getByText('این بخش در مرحلهٔ «توافق» باز می‌شود').waitFor();
  await check(b.page, '03b-locked-tab');
  await b.tap(b.page.getByRole('tab', { name: /^نیازها/ }));
  await b.page.getByText('نمای سنگی ۸۰۰ متر').waitFor();
  await check(b.page, '03c-needs');
  await b.tap(b.page.getByRole('tab', { name: /^کارها/ }));
  b.reset();
  await b.tap(b.page.getByRole('button', { name: 'انجام شد، با یادداشت' }).first());
  await b.page.getByLabel('چه کردید؟ (یک خط)').fill('با سازنده تماس گرفتم');
  await b.tap(b.page.getByRole('button', { name: 'ثبت' }).first());
  await b.page.getByText('برگرداندن').waitFor();
  record('کارشناس: انجام یک کار با یادداشت', b.taps(), 'یک لمس، یک خط یادداشت، ثبت؛ ۱۰ ثانیه «برگرداندن» دارد');
  await b.tap(b.page.getByText('برگرداندن'));
  await b.page.waitForTimeout(300);

  step('deal');
  // 2. broker: build the deal of the waiting case (elevators for 40 % of unit 8)
  b.reset();
  await b.page.goto(`${base}/cases/${seed.waiting}?tab=deal`);
  await b.tap(b.page.getByRole('button', { name: 'ساختن معامله' }));
  await b.page.getByText('افزودن قلم').first().waitFor();
  const form = b.page.locator('form').filter({ hasText: 'افزودن قلم' });
  const pickerAt = (n) => form.locator('[data-picker]').nth(n);
  await choose(b.page, pickerAt(0), 'آسانسور البرز (تأمین‌کننده)');
  await choose(b.page, pickerAt(1), 'ساختمان‌سازی نارون');
  await choose(b.page, pickerAt(3), 'دو دستگاه آسانسور ۸ نفره');
  await b.tap(form.getByRole('button', { name: 'افزودن' }));
  step('deal: first leg added');
  await b.page.getByText('آسانسور البرز ← ساختمان‌سازی نارون').waitFor();
  await choose(b.page, pickerAt(0), 'ساختمان‌سازی نارون (سازنده)');
  await choose(b.page, pickerAt(1), 'آسانسور البرز');
  await choose(b.page, pickerAt(2), 'سهم از دارایی');
  await choose(b.page, pickerAt(3), 1); // the second asset; «انتخاب کنید» is a prompt, not an option
  await form.locator('input[inputmode="decimal"]').first().fill('40');
  await form.locator('input[inputmode="numeric"]').first().fill('3500000000');
  await b.tap(form.getByRole('button', { name: 'افزودن' }));
  step('deal: second leg');
  await b.page.getByText('تراز نیست').waitFor();
  await b.tap(b.page.getByRole('button', { name: 'تراز با مابه‌التفاوت نقدی' }));
  await b.page.getByText('تراز است').waitFor();
  record('کارشناس: ساختن معامله دوقلمی و تراز کردن', b.taps(), 'شامل انتخاب‌ها در فرم نیست؛ فقط لمس دکمه‌ها');
  await check(b.page, '04-deal-balanced');
  await b.page.goto(`${base}/cases/${seed.live}?tab=contract`);
  await check(b.page, '05-contract');
  await b.page.goto(`${base}/cases/${seed.live}?tab=obligations`);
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
  const card = s.page.locator('li').filter({ hasText: 'چیلر و پمپ‌ها' }).filter({ has: s.page.getByRole('button', { name: 'فرستادن مدرک' }) }).first();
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
  const prog = s.page.locator('li').filter({ hasText: 'چیلر و پمپ‌ها' }).filter({ has: s.page.getByRole('button', { name: 'گزارش پیشرفت' }) }).first();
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

  step('proforma');
  // 0.3: a quote from the menu (tap + on a card, the cart bar shows the total), sent; the builder accepts it in the portal
  b.reset();
  await b.page.goto(`${base}/cases/${seed.waiting}?tab=proforma`);
  await b.tap(b.page.getByRole('button', { name: 'پیش‌فاکتور تازه' }));
  await choose(b.page, b.page.locator('form').filter({ hasText: 'باز کردن منو' }).locator('[data-picker]').first(), 'ساختمان‌سازی نارون (سازنده)');
  await b.tap(b.page.getByRole('button', { name: 'باز کردن منو' }));
  await b.tap(b.page.getByRole('button', { name: 'افزودن دو دستگاه آسانسور ۸ نفره' }));
  await b.page.locator('[data-menu-item="دو دستگاه آسانسور ۸ نفره"]').getByRole('button', { name: 'یکی بیشتر' }).waitFor();
  await check(b.page, '04b-proforma-menu');
  await b.tap(b.page.getByRole('button', { name: 'فرستادن' }));
  await b.page.getByText('پیش‌فاکتور برای طرف فرستاده شد.').waitFor();
  record('کارشناس: پیش‌فاکتور از منو', b.taps(), 'پیش‌فاکتور تازه → طرف → منو → + → فرستادن');
  const bu = await session('builder');
  await bu.page.goto(`${base}/portal/cases/${seed.waiting}`);
  await bu.page.getByText('پیش‌فاکتورها').waitFor();
  await check(bu.page, '08b-portal-proforma');
  await bu.page.getByRole('button', { name: 'می‌پذیرم', exact: true }).click();
  await bu.page.getByText('پذیرفتید؛', { exact: false }).first().waitFor();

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
  for (const [path, name] of [['/', '13b-admin-dashboard-home'], ['/today', '13c-admin-today'], ['/reports', '14-reports'], ['/investors', '15-investors'], ['/liquidity', '16-liquidity'], ['/disputes', '17-disputes'], ['/parties', '18-parties'], ['/projects', '19-projects'], ['/catalog', '20-catalog'], ['/requests', '21-requests'], ['/users', '22-users'], ['/settings/updates', '23-updates']]) {
    await a.page.goto(base + path);
    await check(a.page, name);
  }
  // «+ جدید» on the dashboard: one tap opens the cards, a second opens the request form on its own page
  await a.page.goto(base + '/');
  await a.page.getByRole('button', { name: 'جدید' }).first().click();
  await a.page.locator('dialog[open]').getByText('چه چیزی شروع کنیم؟').waitFor();
  await check(a.page, '13d-new-menu');
  await a.page.locator('dialog[open]').getByRole('button', { name: /^درخواست/ }).click();
  await a.page.waitForURL(/\/requests/);
  await a.page.locator('dialog[open]').getByText('درخواست تازه').waitFor();
  const d = await session('admin2', { width: 1366, height: 900 });
  for (const [path, name] of [['/board/barter', '30-desktop-board'], [`/cases/${seed.live}?tab=deal`, '31-desktop-deal'], ['/reports', '32-desktop-reports'], [`/cases/${seed.live}?tab=obligations`, '33-desktop-obligations']]) {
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
  await a.page.goto(`${base}/cases/${seed.live}?tab=contract`);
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
  await a.page.goto(`${base}/settings/roles`);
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
  await a.page.getByRole('listitem').filter({ hasText: /^میلگرد$/ }).click();
  await a.page.getByText('«میلگرد» خاموش شد.').waitFor();
  await a.page.getByText('برگرداندن').click();
  await a.page.waitForTimeout(300);
  await a.page.goto(`${base}/catalog`);
  await a.page.getByRole('button', { name: /تازه/ }).first().click();
  await a.page.locator('[data-picker="category"]').click();
  await a.page.locator('dialog[open]').getByRole('option', { name: /آهن‌آلات/ }).click();
  await check(a.page, '29-category-picker');
  await a.page.locator('dialog[open]').getByRole('option', { name: 'میلگرد', exact: true }).click();
  await a.page.locator('[data-picker="category"]', { hasText: 'آهن‌آلات › میلگرد' }).waitFor();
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
  await a.page.getByRole('button', { name: 'بعدی' }).click();
  await a.page.getByRole('button', { name: /^واحد ۳/ }).first().click();
  await check(a.page, '19b-project-wizard-floors');
  await a.page.getByRole('button', { name: 'بعدی' }).click();
  await a.page.getByRole('button', { name: 'ثبت پروژه' }).click();
  await a.page.waitForURL(/\/projects\/\d+/);
  await a.page.getByText('طبقهٔ ۳').first().waitFor();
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
  await a.page.goto(`${base}/settings/appearance`);
  await a.tap(a.page.getByRole('radio', { name: /وزیرمتن/ }));
  await a.page.getByText('فونت عوض شد.').waitFor();

  step('rfq per need card');
  // 0.4 phase 3: the expert asks for quotes for a need card; the supplier answers with a technical offer; the builder compares by number
  b.reset();
  await b.page.goto(`${base}/cases/${seed.assessing}?tab=rfq`);
  await b.tap(b.page.getByRole('button', { name: 'استعلام تازه' }));
  await b.page.getByRole('checkbox', { name: 'تأسیسات پارس' }).check();
  await check(b.page, '40-rfq-for-need');
  await b.tap(b.page.getByRole('button', { name: 'فرستادن استعلام' }));
  await b.page.getByRole('link', { name: /نمای کامپوزیت/ }).first().waitFor();
  record('کارشناس: استعلام برای یک کارت نیاز', b.taps(), 'استعلام تازه → کارت و قلم از روی نیاز پر است → دعوت → فرستادن');
  s.reset();
  await s.page.goto(`${base}/portal`);
  await s.tap(s.page.locator('li').filter({ hasText: 'نمای کامپوزیت' }).getByRole('button', { name: 'دادن قیمت' }));
  await s.page.getByLabel('مبلغ کالا').fill('5000000000');
  await s.page.getByLabel('مدت تحویل (روز)').fill('45');
  await s.page.locator('#q-tech').fill('کامپوزیت آلمانی، ضمانت پنج ساله');
  await s.tap(s.page.getByRole('button', { name: 'فرستادن قیمت' }));
  await s.page.getByRole('button', { name: 'تغییر قیمت' }).first().waitFor();
  record('تأمین‌کننده: قیمت و پیشنهاد فنی از درگاه', s.taps(), 'دادن قیمت → مبلغ، روز، پیشنهاد فنی → فرستادن');
  await bu.page.goto(`${base}/portal`);
  await bu.page.getByText('پیشنهادها برای نیازهای شما').waitFor();
  await bu.page.getByText('پیشنهاد ۱').first().waitFor();
  if (await bu.page.getByText('تأسیسات پارس').count()) throw new Error('the builder sees a supplier name before the mandate');
  await check(bu.page, '41-builder-compares-quotes');
  // 0.4 phase 4: the expert drafts the brokerage contract, legal records the builder's signature; then the builder sees the names
  await b.page.goto(`${base}/cases/${seed.assessing}?tab=needs`);
  await b.tap(b.page.getByRole('button', { name: 'تنظیم قرارداد' }));
  await b.page.locator('#md-fee:visible').fill('3');
  await b.page.getByRole('dialog', { name: 'قرارداد کارگزاری' }).getByRole('button', { name: 'ثبت' }).click();
  await b.page.getByText('منتظر امضای سازنده').waitFor();
  const lg = await session('legal1');
  await lg.page.goto(`${base}/cases/${seed.assessing}?tab=needs`);
  await lg.tap(lg.page.getByRole('button', { name: 'ثبت امضای سازنده' }));
  await lg.page.locator('#ms-file:visible').setInputFiles({ name: 'mandate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 signed mandate') });
  await lg.tap(lg.page.getByRole('dialog', { name: 'ثبت امضای سازنده' }).getByRole('button', { name: 'ثبت امضا' }));
  await lg.page.getByText('امضا شد', { exact: true }).waitFor();
  await lg.page.getByRole('link', { name: 'فایل امضاشده' }).waitFor();
  await check(lg.page, '42-mandate-signed');
  await bu.page.reload();
  await bu.page.locator('text=تأسیسات پارس >> visible=true').first().waitFor();

  step('one request, several deals');
  // 0.4 phase 5: the expert picks the winner of the card, then opens that supplier's deal case in one tap; admin sets the committee limit
  b.reset();
  await b.page.goto(`${base}/cases/${seed.assessing}?tab=needs`);
  await b.tap(b.page.getByRole('link', { name: 'استعلام و پیشنهادها' }));
  await b.page.waitForURL(/\/rfqs\/\d+/);
  await b.tap(b.page.getByRole('button', { name: 'انتخاب' }).first());
  await b.page.waitForURL(/tab=needs/);
  await b.page.getByText('قدم بعد: ساختن قرارداد با تأسیسات پارس').first().waitFor(); // the card's own flowchart
  await b.tap(b.page.getByRole('button', { name: 'قرارداد با تأسیسات پارس' }));
  await b.page.waitForURL((u) => /\/cases\/\d+/.test(u.pathname) && !u.pathname.endsWith(`/${seed.assessing}`));
  await b.page.getByText('مسیر این قرارداد').waitFor();
  record('کارشناس: برندهٔ کارت و ساختن قراردادش', b.taps(), 'استعلام و پیشنهادها → انتخاب → قرارداد با برنده');
  await check(b.page, '43-deal-case-from-winner');
  await a.page.goto(`${base}/settings/roles`);
  await a.page.locator('#committee-limit').fill('20000000000');
  await a.tap(a.page.getByRole('button', { name: 'ثبت' }).first());
  await a.page.getByText('سقف کمیته ثبت شد.').waitFor();

  step('portal 404');
  // 7. a portal user typing a staff address sees «not found», never staff data
  await s.page.goto(`${base}/board/barter`);
  await s.page.getByText('این صفحه پیدا نشد').waitFor();
} catch (e) {
  problems.push(`flow failed at «${stepName}»: ${e.message.split('\n')[0]}`); if (process.env.E2E_DEBUG) console.error(e.stack);
  if (lastPage) await lastPage.screenshot({ path: join(shots, 'failure.png'), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

writeFileSync(join(root, 'test-results/e2e-report.json'), JSON.stringify({ taps: results, problems }, null, 2));
for (const r of results) console.log(`${String(r.taps).padStart(2)} لمس — ${r.job} (${r.note})`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`e2e ok: ${results.length} jobs, screenshots in test-results/screens`);
rmSync(data, { recursive: true, force: true });
