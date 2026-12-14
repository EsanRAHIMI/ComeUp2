import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { isZodError } from './utils/zodError.js';
import { corsOrigins, env } from './config/env.js';
import { authPlugin } from './plugins/auth.js';
import { adminRoutes } from './routes/admin.js';
import { aiRoutes } from './routes/ai.js';
import { authRoutes } from './routes/auth.js';
import { billingRoutes } from './routes/billing.js';
import { exerciseMediaRoutes } from './routes/exerciseMedia.js';
import { healthRoutes } from './routes/health.js';
import { measurementRoutes } from './routes/measurements.js';
import { nutritionRoutes } from './routes/nutrition.js';
import { profileRoutes } from './routes/profile.js';
import { programChatRoutes } from './routes/programChat.js';
import { programRoutes } from './routes/programs.js';
import { reportRoutes } from './routes/reports.js';
import { sessionRoutes } from './routes/sessions.js';

export async function buildApp() {
  const app = Fastify({
    logger: env.NODE_ENV !== 'test',
    // Behind Traefik/Dokploy the socket address is the proxy, so without this every
    // user shares one rate-limit bucket. TRUST_PROXY controls how many hops to trust.
    trustProxy: env.TRUST_PROXY,
  });

  await app.register(helmet);
  await app.register(cors, {
    origin: corsOrigins,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  await app.register(authPlugin);

  // Must be registered BEFORE the route plugins: Fastify copies the error handler
  // into each encapsulated child context at registration time. Registering it
  // afterwards left every route on Fastify's default handler (validation errors
  // became 500s and raw internal error messages were sent to clients).
  app.setErrorHandler((error, request, reply) => {
    if (isZodError(error)) {
      return reply.code(400).send({ message: 'Validation failed', issues: error.issues });
    }
    const err = error as { code?: string; statusCode?: number; message?: string };
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ message: 'File too large — maximum 8 MB.' });
    }
    // Client errors raised by Fastify itself (bad JSON, rate limit, payload too large…)
    // keep their status and safe message.
    if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ message: err.message ?? 'Bad request', code: err.code });
    }
    request.log.error(error);
    return reply.code(500).send({ message: 'Internal server error' });
  });


  await app.register(healthRoutes);
  await app.register(healthRoutes, { prefix: '/api' });
  await app.register(authRoutes, { prefix: '/api/v1' });
  await app.register(billingRoutes, { prefix: '/api/v1' });
  await app.register(exerciseMediaRoutes, { prefix: '/api/v1' });
  await app.register(profileRoutes, { prefix: '/api/v1' });
  await app.register(programRoutes, { prefix: '/api/v1' });
  await app.register(programChatRoutes, { prefix: '/api/v1' });
  await app.register(reportRoutes, { prefix: '/api/v1' });
  await app.register(measurementRoutes, { prefix: '/api/v1' });
  await app.register(nutritionRoutes, { prefix: '/api/v1' });
  await app.register(sessionRoutes, { prefix: '/api/v1' });
  await app.register(aiRoutes, { prefix: '/api/v1' });
  await app.register(adminRoutes, { prefix: '/api/v1' });

  return app;
}
