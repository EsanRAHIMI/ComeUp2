import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.AI_SERVICE_TOKEN ??= 'unit-test-token-0123456789';
process.env.JWT_SECRET ??= 'unit-test-secret-0123456789abcdefghijkl';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/unused';
const { statusForNotification } = await import('./appleNotifications.ts');

test('refunds and revocations remove access', () => {
  assert.equal(statusForNotification('REFUND', undefined, 'active'), 'revoked');
  assert.equal(statusForNotification('REVOKE', undefined, 'active'), 'revoked');
});

test('expiry notifications expire the subscription', () => {
  assert.equal(statusForNotification('EXPIRED', 'VOLUNTARY', 'active'), 'expired');
  assert.equal(statusForNotification('GRACE_PERIOD_EXPIRED', undefined, 'active'), 'expired');
});

test('billing retry with grace period keeps access in grace', () => {
  assert.equal(statusForNotification('DID_FAIL_TO_RENEW', 'GRACE_PERIOD', 'expired'), 'grace');
  assert.equal(statusForNotification('DID_FAIL_TO_RENEW', undefined, 'expired'), 'expired');
});

test('renewals follow the signed transaction state', () => {
  assert.equal(statusForNotification('DID_RENEW', undefined, 'active'), 'active');
  assert.equal(statusForNotification('SUBSCRIBED', 'INITIAL_BUY', 'active'), 'active');
});

test('informational notifications change nothing', () => {
  assert.equal(statusForNotification('TEST', undefined, 'active'), null);
  assert.equal(statusForNotification('PRICE_INCREASE', 'PENDING', 'active'), null);
});
