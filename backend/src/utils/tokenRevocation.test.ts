import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTokenRevoked } from './tokenRevocation.ts';

const changed = new Date('2026-12-14T12:00:00.500Z');
const changedSec = Math.floor(changed.getTime() / 1000);

test('never revoked when the password was never changed', () => {
  assert.equal(isTokenRevoked(1, undefined), false);
  assert.equal(isTokenRevoked(undefined, null), false);
});

test('tokens issued before the change are revoked', () => {
  assert.equal(isTokenRevoked(changedSec - 1, changed), true);
});

test('tokens issued in the same second or later stay valid', () => {
  assert.equal(isTokenRevoked(changedSec, changed), false);
  assert.equal(isTokenRevoked(changedSec + 60, changed.toISOString()), false);
});

test('a token without iat is revoked once the password has changed', () => {
  assert.equal(isTokenRevoked(undefined, changed), true);
});
