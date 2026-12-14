// End-to-end API tests: the real Fastify app + a real MongoDB.
// Opt-in, because they need a database:
//   TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm run test:integration
// Each run uses a fresh, uniquely named database and drops it afterwards.
// Refuses to run against anything but a database whose name starts with "comeup_it_".
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';

const baseUri = process.env.TEST_MONGODB_URI;
const skip = baseUri ? false : 'set TEST_MONGODB_URI to run integration tests';

describe('API integration', { skip }, () => {
  let app: FastifyInstance;
  let mongoose: typeof import('mongoose').default;
  let consumeQuota: typeof import('../services/gptQuota.js').consumeQuota;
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

  async function register(email: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { name: 'Integration User', email, password: 'password123', goal: 'Muscle Gain' },
    });
    assert.equal(res.statusCode, 201, res.body);
    return res.json() as { token: string; user: { id: string } };
  }

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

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
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(token) });
    assert.equal(me.statusCode, 404);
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
