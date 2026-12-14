import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { User } from '../models/User.js';
import {
  AppleIapError,
  appleIapCredentialsConfigured,
  appleIapDevGrantEnabled,
  verifyApplePurchase,
} from '../services/appleIap.js';
import { handleAppleNotification } from '../services/appleNotifications.js';
import { publicUser } from '../utils/publicUser.js';
import { userIsPremium } from '../utils/premium.js';
import { parseBody } from '../utils/schemas.js';

const verifyBodySchema = z
  .object({
    signedTransactionInfo: z.string().min(1).optional(),
    transactionId: z.string().min(1).optional(),
    productId: z.string().min(1).optional(),
    /** Dev-only flag — ignored unless APPLE_IAP_DEV_GRANT is enabled in development. */
    devGrant: z.boolean().optional(),
  })
  .refine(
    (body) => Boolean(body.signedTransactionInfo || body.transactionId || (body.devGrant && body.productId)),
    { message: 'signedTransactionInfo or transactionId is required' },
  );

async function applyEntitlement(userId: string, verified: Awaited<ReturnType<typeof verifyApplePurchase>>) {
  const user = await User.findByIdAndUpdate(
    userId,
    {
      subscriptionStatus: verified.status === 'expired' ? 'expired' : verified.status,
      subscriptionProductId: verified.productId,
      subscriptionExpiresAt: verified.expiresAt,
      subscriptionOriginalTransactionId: verified.originalTransactionId,
    },
    { new: true },
  );
  if (!user) throw new AppleIapError('User not found', 404, 'USER_NOT_FOUND');
  return user;
}

function entitlementPayload(user: any) {
  return {
    isPremium: userIsPremium(user),
    status: (user.subscriptionStatus as string | undefined) ?? 'none',
    productId: user.subscriptionProductId ?? undefined,
    expiresAt: user.subscriptionExpiresAt ? new Date(user.subscriptionExpiresAt).toISOString() : null,
    originalTransactionId: user.subscriptionOriginalTransactionId ?? undefined,
    user: publicUser(user),
  };
}

async function verifyHandler(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(verifyBodySchema, request.body);

  try {
    const verified = await verifyApplePurchase(body);
    const user = await applyEntitlement(request.user.sub, verified);
    return {
      ok: true,
      verified: {
        productId: verified.productId,
        transactionId: verified.transactionId,
        originalTransactionId: verified.originalTransactionId,
        expiresAt: verified.expiresAt.toISOString(),
        status: verified.status,
        environment: verified.environment,
      },
      ...entitlementPayload(user),
    };
  } catch (error) {
    if (error instanceof AppleIapError) {
      return reply.code(error.status).send({ message: error.message, code: error.code });
    }
    throw error;
  }
}

export const billingRoutes: FastifyPluginAsync = async (app) => {
  app.get('/billing/status', { preHandler: [app.authenticate] }, async (request, reply) => {
    const user = await User.findById(request.user.sub);
    if (!user) return reply.code(404).send({ message: 'User not found' });
    return {
      ...entitlementPayload(user),
      configured: appleIapCredentialsConfigured() || appleIapDevGrantEnabled(),
      /** App Store Server Notifications V2 endpoint (configure in App Store Connect). */
      notificationsWebhook: '/api/v1/billing/apple/notifications',
    };
  });

  app.get('/subscriptions/status', { preHandler: [app.authenticate] }, async (request, reply) => {
    const user = await User.findById(request.user.sub);
    if (!user) return reply.code(404).send({ message: 'User not found' });
    return entitlementPayload(user);
  });

  app.post('/billing/apple/verify', { preHandler: [app.authenticate] }, verifyHandler);
  app.post('/billing/apple/restore', { preHandler: [app.authenticate] }, verifyHandler);
  app.post('/subscriptions/apple/verify', { preHandler: [app.authenticate] }, verifyHandler);
  app.post('/subscriptions/apple/restore', { preHandler: [app.authenticate] }, verifyHandler);

  // App Store Server Notifications V2. Configure this URL in App Store Connect:
  //   https://<host>/api/v1/billing/apple/notifications
  // Unauthenticated by design: trust comes from Apple's signature on signedPayload.
  app.post(
    '/billing/apple/notifications',
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = parseBody(z.object({ signedPayload: z.string().min(1).max(100_000) }), request.body);
      try {
        const outcome = await handleAppleNotification(body.signedPayload);
        request.log.info({ outcome }, 'Apple server notification processed');
        return reply.code(200).send({ ok: true, result: outcome.result });
      } catch (error) {
        if (error instanceof AppleIapError) {
          request.log.warn({ code: error.code, message: error.message }, 'Apple server notification rejected');
          return reply.code(error.status).send({ message: error.message, code: error.code });
        }
        throw error;
      }
    },
  );
};
