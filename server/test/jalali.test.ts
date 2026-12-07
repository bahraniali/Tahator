/**
 * The Persian calendar conversion used by the date picker: every day for ten years converts both ways, and dates that do not exist are refused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, fromJalali, jalaliMonthLength, toJalali } from '../../shared/time.ts';

test('every day from 2024 to 2034 converts to the Persian calendar and back', () => {
  for (let d = '2024-01-01'; d < '2034-01-01'; d = addDays(d, 1)) {
    const j = toJalali(d);
    assert.equal(fromJalali(j.jy, j.jm, j.jd), d, d);
  }
});

test('known dates and month lengths', () => {
  assert.deepEqual(toJalali('2026-12-07'), { jy: 1405, jm: 9, jd: 16 });
  assert.equal(fromJalali(1405, 1, 1), '2026-03-21');
  assert.equal(fromJalali(1403, 12, 30), '2025-03-20', '1403 is a leap year');
  assert.equal(fromJalali(1404, 12, 30), null, '1404 is not');
  assert.equal(jalaliMonthLength(1403, 12), 30);
  assert.equal(jalaliMonthLength(1404, 12), 29);
  assert.equal(jalaliMonthLength(1405, 7), 30);
  assert.equal(fromJalali(1405, 7, 31), null);
});
