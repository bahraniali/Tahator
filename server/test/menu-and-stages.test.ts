/**
 * 0.6.5 (owner's notes on the dashboard and the menu): every stage of an agreement has a Persian name on the dashboard (no raw key
 * such as «terms»), and the settings page is a signed-in page.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { AGREEMENT_LIFECYCLE } from '../src/domain/board/templates.ts';
import { AGREEMENT_STAGE_LABEL } from '../../shared/glossary.ts';
import { ROUTES } from '../../shared/routes.ts';

test('every agreement stage has a Persian label', () => {
  for (const s of AGREEMENT_LIFECYCLE.stages) {
    const label = AGREEMENT_STAGE_LABEL[s.key];
    assert.ok(label, `no label for ${s.key}`);
    assert.doesNotMatch(label, /[A-Za-z]/);
  }
});

test('settings has its own page', () => {
  assert.deepEqual(ROUTES['page.settings'], ['GET', '/settings']);
});
