import fp from 'fastify-plugin';
import jwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { isAdminEmail } from '../utils/admin.js';
import { isTokenRevoked } from '../utils/tokenRevocation.js';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; email: string };
    user: { sub: string; email: string; iat?: number };
  }
}

/**
 * Verify the JWT signature, then check the account still exists and the token was
 * issued after the last password change. One indexed _id lookup per request.
 */
async function verifySession(request: FastifyRequest): Promise<boolean> {
  try {
    await request.jwtVerify();
  } catch {
    return false;
  }
  const account = await User.findById(request.user.sub).select('+passwordChangedAt').lean();
  if (!account) return false;
  return !isTokenRevoked(request.user.iat, account.passwordChangedAt);
}

export const authPlugin = fp(async (app) => {
  app.register(jwt, {
    secret: env.JWT_SECRET,
    sign: { expiresIn: env.JWT_EXPIRES_IN },
  });

  app.decorate('authenticate', async (request, reply) => {
    if (!(await verifySession(request))) {
      return reply.code(401).send({ message: 'Unauthorized' });
    }
  });

  app.decorate('requireAdmin', async (request, reply) => {
    if (!(await verifySession(request))) {
      return reply.code(401).send({ message: 'Unauthorized' });
    }
    if (!isAdminEmail(request.user.email)) {
      return reply.code(403).send({ message: 'Admin access required' });
    }
  });
});
