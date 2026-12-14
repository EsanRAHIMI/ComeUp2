import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import { env } from './config/env.js';
import { healthRoutes } from './routes/health.js';
import { nutritionRoutes } from './routes/nutrition.js';
import { programRoutes } from './routes/program.js';

export async function buildApp() {
  const app = Fastify({ logger: true });

  await app.register(helmet);
  await app.register(cors, { origin: false });

  // Registered before the routes so every encapsulated route plugin inherits it.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError || (error as { name?: string }).name === 'ZodError') {
      return reply.code(400).send({ message: 'Validation failed', issues: (error as ZodError).issues });
    }
    const err = error as { statusCode?: number; message?: string; code?: string };
    if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ message: err.message ?? 'Bad request', code: err.code });
    }
    request.log.error(error);
    return reply.code(500).send({ message: 'Internal server error' });
  });

  const expectedToken = Buffer.from(env.AI_SERVICE_TOKEN);

  app.addHook('preHandler', async (request, reply) => {
    const path = request.url.split('?')[0];
    if (path === '/health' || path === '/ai/health') return;
    const token = Buffer.from(request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '');
    // Constant-time comparison so the shared service token can't be probed byte by byte.
    if (token.length !== expectedToken.length || !timingSafeEqual(token, expectedToken)) {
      return reply.code(401).send({ message: 'Unauthorized' });
    }
  });

  await app.register(healthRoutes);
  await app.register(programRoutes);
  await app.register(nutritionRoutes);
  await app.register(healthRoutes, { prefix: '/ai' });
  await app.register(programRoutes, { prefix: '/ai' });
  await app.register(nutritionRoutes, { prefix: '/ai' });

  return app;
}
