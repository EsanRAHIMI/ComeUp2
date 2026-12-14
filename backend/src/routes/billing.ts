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
  const signedMs = Number(verified.raw?.signedDate ?? 0);
  const signedAt = signedMs > 0 ? new Date(signedMs) : new Date();

  // Optimistic concurrency: the write only lands if the subscription fields are still
  // what we read, so a server notification arriving in between is never overwritten.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await User.findById(userId)
      .select('subscriptionStatus subscriptionExpiresAt subscriptionOriginalTransactionId subscriptionLastEventAt')
      .lean();
    if (!current) throw new AppleIapError('User not found', 404, 'USER_NOT_FOUND');

    const sameSubscription = current.subscriptionOriginalTransactionId === verified.originalTransactionId;
    const lastEventAt = current.subscriptionLastEventAt ? new Date(current.subscriptionLastEventAt) : null;

    // A server notification already recorded a newer state for this subscription:
    // an older signed transaction (e.g. a restore) must not overwrite it.
    if (sameSubscription && lastEventAt && lastEventAt > signedAt) {
      const user = await User.findById(userId);
      if (!user) throw new AppleIapError('User not found', 404, 'USER_NOT_FOUND');
      return user;
    }

    let status = verified.status;
    let expiresAt = verified.expiresAt;
    // In Apple's billing grace period the transaction is past its expiresDate, but the
    // webhook granted access until the grace end. Keep it until then.
    const graceEnd = current.subscriptionExpiresAt ? new Date(current.subscriptionExpiresAt) : null;
    if (
      sameSubscription &&
      status === 'expired' &&
      current.subscriptionStatus === 'grace' &&
      graceEnd &&
      graceEnd.getTime() > Date.now()
    ) {
      status = 'grace';
      expiresAt = graceEnd;
    }

    const unchanged = {
      _id: userId,
      subscriptionStatus: current.subscriptionStatus ?? { $exists: false },
      subscriptionOriginalTransactionId: current.subscriptionOriginalTransactionId ?? { $exists: false },
      subscriptionLastEventAt: current.subscriptionLastEventAt ?? { $exists: false },
    };
    const user = await User.findOneAndUpdate(
      unchanged,
      {
        $set: {
          subscriptionStatus: status,
          subscriptionProductId: verified.productId,
          subscriptionExpiresAt: expiresAt,
          subscriptionOriginalTransactionId: verified.originalTransactionId,
          // Notifications signed before this transaction are now stale for this account.
          subscriptionLastEventAt: lastEventAt && lastEventAt > signedAt ? lastEventAt : signedAt,
        },
      },
      { new: true },
    );
    if (user) return user;
  }
  throw new AppleIapError('Subscription changed concurrently, try again', 409, 'CONCURRENT_UPDATE');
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
