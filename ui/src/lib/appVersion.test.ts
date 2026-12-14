import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_VERSION, formatBuildDetails, formatVersionLabel } from './appVersion.ts';

test('falls back to 0.0.0 outside a Vite build', () => {
  assert.equal(APP_VERSION, '0.0.0');
});

test('formats the version label with a v prefix', () => {
  assert.equal(formatVersionLabel('1.2.3'), 'v1.2.3');
});

test('build details include commit and UTC build time when known', () => {
  assert.equal(
    formatBuildDetails('1.2.3', '2026-12-14T15:30:45.000Z', 'abc1234'),
    'v1.2.3 · abc1234 · built 2026-12-14 15:30 UTC',
  );
  assert.equal(formatBuildDetails('1.2.3', '', ''), 'v1.2.3');
  assert.equal(formatBuildDetails('1.2.3', 'not-a-date', ''), 'v1.2.3');
});
