// End-to-end API tests: the real Fastify app + a real MongoDB.
// Opt-in, because they need a database:
//   TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm run test:integration
// Each run uses a fresh, uniquely named database and drops it afterwards.
// Refuses to run against anything but a database whose name starts with "comeup_it_".
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import * as jose from 'jose';

const baseUri = process.env.TEST_MONGODB_URI;
const skip = baseUri ? false : 'set TEST_MONGODB_URI to run integration tests';

describe('API integration', { skip }, () => {
  let app: FastifyInstance;
  let mongoose: typeof import('mongoose').default;
  let consumeQuota: typeof import('../services/gptQuota.js').consumeQuota;
  let User: typeof import('../models/User.js').User;
  const dbName = `comeup_it_${Date.now()}_${process.pid}`;

  before(async () => {
    const url = new URL(baseUri!);
    url.pathname = `/${dbName}`;
    Object.assign(process.env, {
      NODE_ENV: 'test',
      MONGODB_URI: url.toString(),
      JWT_SECRET: 'integration-test-secret-0123456789abcdef',
      AI_SERVICE_URL: 'http://127.0.0.1:9', // nothing listens: AI calls must fail cleanly
      AI_SERVICE_TOKEN: 'integration-ai-token-0123',
      ADMIN_EMAILS: 'admin@it.example',
    });
    mongoose = (await import('mongoose')).default;
    const { connectDatabase } = await import('../config/database.js');
    const { buildApp } = await import('../app.js');
    ({ consumeQuota } = await import('../services/gptQuota.js'));
    ({ User } = await import('../models/User.js'));
    const { setAppleTrustedRootForTests } = await import('../services/appleIap.js');
    setAppleTrustedRootForTests(testRootSha256);
    await connectDatabase();
    assert.ok(mongoose.connection.name.startsWith('comeup_it_'), 'refusing to use a non-test database');
    await mongoose.connection.syncIndexes();
    app = await buildApp();
    await app.ready();
  });

  after(async () => {
    if (mongoose?.connection.readyState === 1 && mongoose.connection.name.startsWith('comeup_it_')) {
      await mongoose.connection.dropDatabase();
    }
    await app?.close();
    await mongoose?.disconnect();
  });

  let clientCounter = 0;
  async function register(email: string) {
    clientCounter += 1;
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      // Distinct client per account so the per-IP register limit (10/hour) isn't hit.
      remoteAddress: `198.18.0.${clientCounter}`,
      payload: { name: 'Integration User', email, password: 'password123', goal: 'Muscle Gain' },
    });
    assert.equal(res.statusCode, 201, res.body);
    return res.json() as { token: string; user: { id: string } };
  }

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  // Throwaway signing chain (test/fixtures/apple-test-pki) standing in for Apple's.
  const pkiDir = new URL('../../test/fixtures/apple-test-pki/', import.meta.url);
  const pkiPem = (name: string) => readFileSync(new URL(name, pkiDir), 'utf8');
  const x5c = ['leaf.pem', 'inter.pem', 'root.pem'].map((n) => new X509Certificate(pkiPem(n)).raw.toString('base64'));
  const testRootSha256 = new X509Certificate(pkiPem('root.pem')).fingerprint256;
  const leafKey = createPrivateKey(pkiPem('leaf.key'));
  const appleSign = (payload: Record<string, unknown>) =>
    new jose.CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
      .setProtectedHeader({ alg: 'ES256', x5c })
      .sign(leafKey);

  async function notify(
    type: string,
    signedDate: number,
    tx: Record<string, unknown>,
    subtype?: string,
    renewal?: Record<string, unknown>,
  ) {
    const signedTransactionInfo = await appleSign(tx);
    const signedRenewalInfo = renewal ? await appleSign(renewal) : undefined;
    const signedPayload = await appleSign({
      notificationType: type,
      subtype,
      notificationUUID: `${type}-${signedDate}`,
      signedDate,
      data: { bundleId: 'com.najahai.comeup', environment: 'Sandbox', signedTransactionInfo, signedRenewalInfo },
    });
    return app.inject({ method: 'POST', url: '/api/v1/billing/apple/notifications', payload: { signedPayload } });
  }

  test('health reports the release version and Mongo state', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.match(body.version, /^\d+\.\d+\.\d+/);
    assert.equal(body.mongo, 'connected');
  });

  test('auth: register, login, me; wrong password is 401', async () => {
    const { token } = await register('auth@it.example');
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(token) });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().user.email, 'auth@it.example');
    assert.equal(me.json().user.passwordHash, undefined);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'AUTH@it.example', password: 'password123' },
    });
    assert.equal(ok.statusCode, 200);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'auth@it.example', password: 'nope-nope' },
    });
    assert.equal(bad.statusCode, 401);
    const anon = await app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    assert.equal(anon.statusCode, 401);
  });

  test('validation errors are 400 with issues, not 500 (body and query)', async () => {
    const body = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: 'x' } });
    assert.equal(body.statusCode, 400);
    assert.ok(Array.isArray(body.json().issues));

    const { token } = await register('validation@it.example');
    const query = await app.inject({ method: 'GET', url: '/api/v1/nutrition/meal-logs', headers: auth(token) });
    assert.equal(query.statusCode, 400);
    assert.equal(query.json().message, 'Validation failed');
  });

  test('programs: create, activate, share and import keep the day schedule', async () => {
    const owner = await register('owner@it.example');
    const other = await register('other@it.example');
    const create = await app.inject({
      method: 'POST',
      url: '/api/v1/programs',
      headers: auth(owner.token),
      payload: {
        name: 'Push Pull Legs',
        duration: 60,
        daysPerWeek: 3,
        exercises: [{ name: 'Bench Press', sets: 3, reps: 8, restTime: 120 }],
        schedule: [
          {
            week: 1,
            day: 1,
            title: 'Push',
            startsAt: new Date().toISOString(),
            duration: 60,
            exerciseNames: ['Bench Press'],
          },
        ],
      },
    });
    assert.equal(create.statusCode, 201, create.body);
    const programId = create.json().program._id as string;

    const foreign = await app.inject({
      method: 'POST',
      url: `/api/v1/programs/${programId}/activate`,
      headers: auth(other.token),
    });
    assert.equal(foreign.statusCode, 404, 'users cannot touch programs they do not own');

    const activate = await app.inject({
      method: 'POST',
      url: `/api/v1/programs/${programId}/activate`,
      headers: auth(owner.token),
    });
    assert.equal(activate.statusCode, 200);

    const share = await app.inject({
      method: 'POST',
      url: `/api/v1/programs/${programId}/share`,
      headers: auth(owner.token),
    });
    assert.equal(share.statusCode, 200);
    const { shareCode } = share.json() as { shareCode: string };
    assert.match(shareCode, /^[0-9A-Z]+-[0-9A-Z]{6}$/);

    const imported = await app.inject({
      method: 'POST',
      url: `/api/v1/programs/import/${shareCode}`,
      headers: auth(other.token),
    });
    assert.equal(imported.statusCode, 201);
    const copy = imported.json().program;
    assert.equal(copy.schedule.length, 1);
    assert.equal(copy.schedule[0].title, 'Push');
    assert.equal(copy.isActive, false);

    // A partial PATCH must only touch the fields sent (no defaults filled in).
    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/programs/${programId}`,
      headers: auth(owner.token),
      payload: { name: 'PPL renamed' },
    });
    assert.equal(patch.statusCode, 200, patch.body);
    const patched = patch.json().program;
    assert.equal(patched.name, 'PPL renamed');
    assert.equal(patched.schedule.length, 1, 'schedule must survive a partial update');
    assert.equal(patched.daysPerWeek, 3);
    assert.equal(patched.exercises.length, 1);
  });

  test('Dubai offline replay advances only the active schedule, preserving intentional repeats', async () => {
    const { token } = await register('daily@it.example');
    const headers = auth(token);
    const plan = async (name: string) => {
      const res = await app.inject({ method: 'POST', url: '/api/v1/programs', headers, payload: {
        name, duration: 45, daysPerWeek: 2,
        exercises: [{ name: 'Squat', sets: 2, reps: 8, restTime: 60 }],
        schedule: ['Push', 'Pull', 'Push'].map((title, i) => ({
          title, day: i % 2 + 1, week: i === 2 ? 2 : 1, duration: 45, exerciseNames: ['Squat'],
          startsAt: '2024-01-0' + [1, 2, 8][i] + 'T08:00:00.000Z',
        })),
      } });
      assert.equal(res.statusCode, 201, res.body);
      const id = res.json().program._id;
      await app.inject({ method: 'POST', url: '/api/v1/programs/' + id + '/activate', headers });
      return id;
    };
    const finish = async (programId: string, startTime: string) => {
      const start = await app.inject({ method: 'POST', url: '/api/v1/sessions/start', headers,
        payload: { programId, startTime } });
      assert.equal(start.statusCode, 201, start.body);
      for (let retry = 0; retry < 2; retry++) {
        const done = await app.inject({ method: 'PATCH', headers, payload: { totalDuration: retry ? 0 : 90 },
          url: '/api/v1/sessions/' + start.json().session._id + '/complete' });
        assert.equal(done.statusCode, 200, done.body);
        assert.equal(done.json().session.totalDuration, 90);
      }
    };
    const daily = async (date: string) => {
      const res = await app.inject({ method: 'GET', headers,
        url: '/api/v1/reports/daily?tzOffset=-240&date=' + date });
      assert.equal(res.statusCode, 200, res.body);
      return res.json();
    };
    await finish(await plan('Old plan'), '2023-12-30T20:01:00.000Z');
    const id = await plan('New plan');
    assert.equal((await daily('2024-01-02')).focusSession.title, 'Push');
    await finish(id, '2024-01-01T20:01:00.000Z');
    const today = await daily('2024-01-02');
    assert.equal(today.completedToday, true);
    assert.equal(today.todayStats.sessions, 1);
    assert.equal(today.focusSession.title, 'Push');
    assert.equal((await daily('2024-01-03')).focusSession.title, 'Pull');
    await finish(id, '2024-01-03T10:00:00.000Z');
    assert.equal((await daily('2024-01-08')).focusSession.title, 'Push');
    await finish(id, '2024-01-08T10:00:00.000Z');
    assert.equal((await daily('2024-01-09')).focusSession, null);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/sessions', headers })).json().sessions.length, 4);
  });

  test('workout session: start and complete', async () => {
    const { token } = await register('session@it.example');
    const program = await app.inject({
      method: 'POST',
      url: '/api/v1/programs',
      headers: auth(token),
      payload: { name: 'Full body', duration: 45, exercises: [{ name: 'Squat', sets: 3, reps: 5, restTime: 180 }] },
    });
    const programId = program.json().program._id as string;
    const start = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions/start',
      headers: auth(token),
      payload: { programId },
    });
    assert.equal(start.statusCode, 201);
    const sessionId = start.json().session._id as string;
    const done = await app.inject({
      method: 'PATCH',
      url: `/api/v1/sessions/${sessionId}/complete`,
      headers: auth(token),
      payload: {
        totalDuration: 1800,
        exercises: [{ exerciseName: 'Squat', sets: [{ setNumber: 1, repsCompleted: 5, weight: 100, completed: true }] }],
      },
    });
    assert.equal(done.statusCode, 200, done.body);
    assert.equal(done.json().session.status, 'completed');
    const list = await app.inject({ method: 'GET', url: '/api/v1/sessions', headers: auth(token) });
    assert.equal(list.json().sessions.length, 1);
  });

  test('AI generation fails cleanly when the AI service is unreachable and does not consume quota', async () => {
    const { token } = await register('ai@it.example');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/ai/workouts/generate',
      headers: auth(token),
      payload: {},
    });
    assert.equal(res.statusCode, 502);
    const quota = await app.inject({ method: 'GET', url: '/api/v1/ai/program-chat/quota', headers: auth(token) });
    assert.equal(quota.json().quota.used, 0);
  });

  test('GPT quota: concurrent consumption never exceeds the weekly limit', async () => {
    const { user } = await register('quota@it.example');
    const results = await Promise.all(Array.from({ length: 12 }, () => consumeQuota(user.id)));
    const granted = results.filter((r) => r.ok).length;
    const limit = results[0]!.quota.limit;
    assert.equal(granted, limit);
    const final = await consumeQuota(user.id);
    assert.equal(final.ok, false);
    assert.equal(final.quota.used, limit);
  });

  test('account deletion requires the password and removes the user', async () => {
    const { token } = await register('delete@it.example');
    const wrong = await app.inject({
      method: 'DELETE',
      url: '/api/v1/account',
      headers: auth(token),
      payload: { confirm: 'DELETE', password: 'wrong-password' },
    });
    assert.equal(wrong.statusCode, 401);
    const ok = await app.inject({
      method: 'DELETE',
      url: '/api/v1/account',
      headers: auth(token),
      payload: { confirm: 'DELETE', password: 'password123' },
    });
    assert.equal(ok.statusCode, 204);
    // The deleted account's token is no longer accepted at all.
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(token) });
    assert.equal(me.statusCode, 401);
  });

  test('password reset signs out existing sessions; new login works', async () => {
    const { token, user } = await register('reset@it.example');
    const rawResetToken = 'reset-token-for-integration-test';
    await User.updateOne(
      { _id: user.id },
      {
        passwordResetTokenHash: createHash('sha256').update(rawResetToken).digest('hex'),
        passwordResetExpires: new Date(Date.now() + 60_000),
      },
    );
    // The token above was issued in an earlier second than the reset below.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const reset = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      payload: { token: rawResetToken, password: 'new-password-456' },
    });
    assert.equal(reset.statusCode, 200, reset.body);
    const old = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(token) });
    assert.equal(old.statusCode, 401, 'old session must be revoked');
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'reset@it.example', password: 'new-password-456' },
    });
    assert.equal(login.statusCode, 200);
    const fresh = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(login.json().token) });
    assert.equal(fresh.statusCode, 200);
  });

  test('App Store grace period, shared subscriptions and in-app verify ordering', async () => {
    const a = await register('grace-a@it.example');
    const b = await register('grace-b@it.example');
    await User.updateMany({ _id: { $in: [a.user.id, b.user.id] } }, { subscriptionOriginalTransactionId: 'orig-g' });
    const now = Date.now();
    const tx = (expiresDate: number, signedDate = now) => ({
      transactionId: `g-${expiresDate}`,
      originalTransactionId: 'orig-g',
      productId: 'comeup_premium_monthly',
      bundleId: 'com.najahai.comeup',
      expiresDate,
      signedDate,
      environment: 'Sandbox',
    });
    const status = async (token: string) =>
      (await app.inject({ method: 'GET', url: '/api/v1/subscriptions/status', headers: auth(token) })).json();
    const graceEnd = now + 6 * 86_400_000;
    const renewal = { originalTransactionId: 'orig-g', gracePeriodExpiresDate: graceEnd, signedDate: now };

    // Billing failed: grace period starts; both linked accounts keep Premium.
    const fail = await notify('DID_FAIL_TO_RENEW', now, tx(now - 1000), 'GRACE_PERIOD', renewal);
    assert.equal(fail.json().result, 'applied', fail.body);
    for (const t of [a.token, b.token]) {
      const s = await status(t);
      assert.equal(s.status, 'grace');
      assert.equal(s.isPremium, true);
    }

    // A later non-terminal notification during grace must not end access.
    const pref = await notify('DID_CHANGE_RENEWAL_STATUS', now + 1000, tx(now - 1000), 'AUTO_RENEW_DISABLED', renewal);
    assert.equal(pref.json().result, 'applied');
    assert.equal((await status(a.token)).status, 'grace');
    assert.equal((await status(a.token)).isPremium, true);

    // An in-app verify of the (expired) transaction during grace keeps grace too.
    const verify = await app.inject({
      method: 'POST',
      url: '/api/v1/billing/apple/verify',
      headers: auth(a.token),
      payload: { signedTransactionInfo: await appleSign(tx(now - 1000, now + 2000)) },
    });
    assert.equal(verify.statusCode, 200, verify.body);
    assert.equal(verify.json().status, 'grace');

    // A notification signed before that verify is stale for that account only.
    const late = await notify('EXPIRED', now + 1500, tx(now - 1000));
    assert.equal(late.json().result, 'applied');
    assert.equal((await status(a.token)).isPremium, true);
    assert.equal((await status(b.token)).status, 'expired');

    // Grace period ends: terminal for everyone, even with renewal info present.
    const over = await notify('GRACE_PERIOD_EXPIRED', now + 3000, tx(now - 1000), undefined, renewal);
    assert.equal(over.json().result, 'applied');
    assert.equal((await status(b.token)).status, 'expired');
    assert.equal((await status(a.token)).isPremium, false);

    // First purchase on a fresh account (no subscription fields yet).
    const c = await register('grace-c@it.example');
    const fresh = await app.inject({
      method: 'POST',
      url: '/api/v1/billing/apple/verify',
      headers: auth(c.token),
      payload: {
        signedTransactionInfo: await appleSign({ ...tx(now + 30 * 86_400_000, now + 4000), originalTransactionId: 'orig-c' }),
      },
    });
    assert.equal(fresh.statusCode, 200, fresh.body);
    assert.equal((await status(c.token)).isPremium, true);
  });

  test('App Store notifications update Premium; stale, forged and foreign ones do not', async () => {
    const { token, user } = await register('premium@it.example');
    await User.updateOne({ _id: user.id }, { subscriptionOriginalTransactionId: 'orig-1' });
    const now = Date.now();
    const tx = (expiresDate: number, extra: Record<string, unknown> = {}) => ({
      transactionId: `t-${expiresDate}`,
      originalTransactionId: 'orig-1',
      productId: 'comeup_premium_monthly',
      bundleId: 'com.najahai.comeup',
      expiresDate,
      environment: 'Sandbox',
      ...extra,
    });
    const status = async () =>
      (await app.inject({ method: 'GET', url: '/api/v1/subscriptions/status', headers: auth(token) })).json();

    const renew = await notify('DID_RENEW', now, tx(now + 30 * 86_400_000));
    assert.equal(renew.statusCode, 200, renew.body);
    assert.equal(renew.json().result, 'applied');
    assert.equal((await status()).isPremium, true);

    const stale = await notify('EXPIRED', now - 60_000, tx(now - 1000));
    assert.equal(stale.json().result, 'ignored', 'older notification must not overwrite newer state');
    assert.equal((await status()).isPremium, true);

    const refund = await notify('REFUND', now + 1000, tx(now + 30 * 86_400_000, { revocationDate: now }));
    assert.equal(refund.json().result, 'applied');
    const after = await status();
    assert.equal(after.isPremium, false);
    assert.equal(after.status, 'revoked');

    const other = await notify('DID_RENEW', now + 2000, { ...tx(now + 86_400_000), originalTransactionId: 'unknown' });
    assert.equal(other.json().result, 'ignored');

    const garbage = await app.inject({
      method: 'POST',
      url: '/api/v1/billing/apple/notifications',
      payload: { signedPayload: 'a.b.c' },
    });
    assert.equal(garbage.statusCode, 400);
  });

  test('login is rate limited per client', async () => {
    let last = 0;
    for (let i = 0; i < 12; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        remoteAddress: '203.0.113.7',
        payload: { email: 'nobody@it.example', password: 'whatever1' },
      });
      last = res.statusCode;
    }
    assert.equal(last, 429);
  });
});
