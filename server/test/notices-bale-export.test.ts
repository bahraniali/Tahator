/**
 * Phase 7: the notifications page (own rows only, mark read), linking Bale with a short code (hashed, expiring, guessing stops),
 * and the Excel export (a real .xlsx, sheets by permission, nothing sealed).
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { caught, world } from './helpers.ts';
import { notify } from '../src/domain/context.ts';
import { listNotifications, markRead, unreadCount } from '../src/domain/notifications/notifications.ts';
import { baleStatus, linkFromMessage, pollBale, startLink, unlink } from '../src/domain/notifications/bale.ts';
import { exportReport } from '../src/domain/reports/export.ts';
import { xlsx } from '../src/lib/xlsx.ts';
import { createParty } from '../src/domain/parties/parties.ts';
import { navCounts } from '../src/domain/board/navCounts.ts';

/** Reads the files of a STORE zip (what xlsx() writes). */
function unzip(b: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let p = 0;
  while (b.readUInt32LE(p) === 0x04034b50) {
    const method = b.readUInt16LE(p + 8); const size = b.readUInt32LE(p + 18); const n = b.readUInt16LE(p + 26); const x = b.readUInt16LE(p + 28);
    const name = b.subarray(p + 30, p + 30 + n).toString('utf8');
    const data = b.subarray(p + 30 + n + x, p + 30 + n + x + size);
    out.set(name, (method === 8 ? inflateRawSync(data) : data).toString('utf8'));
    p += 30 + n + x + size;
  }
  return out;
}

test('notices: a person sees only their own (a party user also the party’s); reading one or all clears the count', async () => {
  const w = await world();
  const a = await w.staff(['broker'], 'الف');
  const bb = await w.staff(['broker'], 'ب');
  const party = await createParty(w.deps, w.admin, { kind: 'company', name: 'شرکت', roles: ['supplier'] });
  const other = await createParty(w.deps, w.admin, { kind: 'company', name: 'دیگری', roles: ['supplier'] });
  const pu = await w.portal(party);
  await notify(w.deps, { userId: a.userId }, 'یک', 'متن', '/today');
  await notify(w.deps, { userId: a.userId }, 'دو', 'متن');
  await notify(w.deps, { userId: bb.userId }, 'مال ب', 'متن');
  await notify(w.deps, { partyId: party }, 'برای شرکت', 'متن');
  await notify(w.deps, { partyId: other }, 'برای دیگری', 'متن');
  assert.deepEqual((await listNotifications(w.deps, a)).map((n) => n.title), ['دو', 'یک']);
  assert.deepEqual((await listNotifications(w.deps, pu)).map((n) => n.title), ['برای شرکت']);
  assert.equal((await navCounts(w.deps, pu)).notifications, 1);
  assert.equal(await unreadCount(w.deps, a), 2);
  const mine = await listNotifications(w.deps, a);
  assert.equal(await markRead(w.deps, bb, mine[0]!.id), 0, 'another person cannot mark mine');
  assert.equal(await markRead(w.deps, a, mine[0]!.id), 1);
  assert.equal(await unreadCount(w.deps, a), 1);
  await markRead(w.deps, a);
  assert.equal(await unreadCount(w.deps, a), 0);
  assert.equal(await unreadCount(w.deps, bb), 1);
});

test('Bale: an eight-digit code links the chat that sends it; wrong codes stop after five an hour; codes expire; unlink', async () => {
  const w = await world();
  const a = await w.staff(['broker'], 'کارگزار');
  assert.equal((await baleStatus(w.deps, a)).canPoll, false, 'without a pollable messenger the page says so');
  const { code } = await startLink(w.deps, a);
  assert.match(code, /^\d{8}$/);
  const stored = await w.deps.db.q.selectFrom('bale_links').select('code_hash').where('user_id', '=', a.userId).executeTakeFirstOrThrow();
  assert.notEqual(stored.code_hash, code, 'only a hash is kept');
  for (let i = 0; i < 5; i++) assert.equal(await linkFromMessage(w.deps, 'evil', String(10_000_000 + i)), false);
  assert.equal(await linkFromMessage(w.deps, 'evil', code), false, 'a chat that guessed five times is ignored for an hour');
  const persian = code.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]!);
  assert.equal(await linkFromMessage(w.deps, '4242', `کد من: ${persian}`), true, 'Persian digits work');
  assert.equal((await w.deps.db.q.selectFrom('users').select('bale_chat_id').where('id', '=', a.userId).executeTakeFirstOrThrow()).bale_chat_id, '4242');
  assert.equal(await linkFromMessage(w.deps, '5555', code), false, 'a code works once');
  assert.ok(w.notifier.sent.some((m) => m.chatId === '4242' && !m.text.includes(code)), 'the confirmation carries no code');
  assert.equal((await baleStatus(w.deps, a)).linked, true);
  await unlink(w.deps, a);
  assert.equal((await baleStatus(w.deps, a)).linked, false);
  const late = await startLink(w.deps, a);
  w.clock.advanceDays(1);
  assert.equal(await linkFromMessage(w.deps, '6666', late.code), false, 'an old code is refused');
});

test('Bale: the worker reads the bot’s new messages once and keeps its place', async () => {
  const w = await world();
  const a = await w.staff(['broker'], 'کارگزار');
  const { code } = await startLink(w.deps, a);
  const asked: number[] = [];
  Object.assign(w.deps.notifier, { updates: async (offset: number) => { asked.push(offset); return offset > 10 ? [] : [{ updateId: 10, chatId: '777', text: 'سلام' }, { updateId: 11, chatId: '777', text: code }]; } });
  assert.equal(await pollBale(w.deps), 1);
  assert.equal(await pollBale(w.deps), 0, 'nothing waits once linked');
  await startLink(w.deps, await w.staff(['finance'], 'مالی'));
  assert.equal(await pollBale(w.deps), 0);
  assert.deepEqual(asked, [0, 12], 'the next read starts after the last message');
  delete (w.deps.notifier as { updates?: unknown }).updates;
});

test('the Excel export is a real workbook, right to left, with sheets by permission and no sealed values', async () => {
  const w = await world();
  const files = unzip(xlsx([{ name: 'آزمون', rows: [['نام', 'مبلغ'], ['=cmd|x', 12], ['a<b&"c"', null]] }]));
  assert.ok(files.has('[Content_Types].xml') && files.has('xl/workbook.xml') && files.has('xl/worksheets/sheet1.xml'));
  const sheet = files.get('xl/worksheets/sheet1.xml')!;
  assert.match(sheet, /rightToLeft="1"/);
  assert.match(sheet, /<v>12<\/v>/);
  assert.match(sheet, /a&lt;b&amp;&quot;c&quot;/);
  assert.doesNotMatch(sheet, /<f>/, 'no formulas, even for text starting with =');
  await createParty(w.deps, w.admin, { kind: 'person', name: 'شخص', roles: ['builder'], nationalId: '0012345679' } as never).catch(() => undefined);
  const inspector = await w.staff(['inspector'], 'بازرس');
  assert.equal((await caught(() => exportReport(w.deps, inspector, 'all')))!.name, 'Forbidden');
  const broker = await w.staff(['broker'], 'کارگزار');
  const b = unzip((await exportReport(w.deps, broker, 'all')).body);
  assert.match(b.get('xl/workbook.xml')!, /پرونده‌ها/);
  assert.doesNotMatch(b.get('xl/workbook.xml')!, /مانده حساب‌ها/, 'no money sheet without ledger.read');
  assert.equal((await caught(() => exportReport(w.deps, broker, 'ledger')))!.name, 'Forbidden');
  const fin = await w.staff(['finance'], 'مالی');
  const f = unzip((await exportReport(w.deps, fin, 'all')).body);
  assert.match(f.get('xl/workbook.xml')!, /مانده حساب‌ها/);
  assert.ok(![...f.values()].some((x) => x.includes('0012345679')), 'a national id never leaves in an export');
  const audits = await w.deps.db.q.selectFrom('audit_log').select('action').where('action', '=', 'report.export').execute();
  assert.equal(audits.length, 2);
});
