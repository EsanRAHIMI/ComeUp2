/**
 * App Store Server Notifications V2 → ComeUp Premium entitlement.
 * https://developer.apple.com/documentation/appstoreservernotifications
 *
 * Apple POSTs { signedPayload }. Everything inside is an Apple-signed JWS (pinned
 * root, see appleJws.ts). The subscription is matched to a user through the
 * originalTransactionId stored when the app verified the purchase.
 */
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import type { SubscriptionStatus } from '../utils/premium.js';
import { AppleIapError, normalizeTransactionPayload, verifyAppleSignedPayload } from './appleIap.js';

type NotificationPayload = {
  notificationType?: string;
  subtype?: string;
  notificationUUID?: string;
  signedDate?: number;
  data?: {
    bundleId?: string;
    environment?: string;
    signedTransactionInfo?: string;
    signedRenewalInfo?: string;
  };
};

export type NotificationOutcome =
  | { result: 'applied'; userId: string; userCount: number; status: SubscriptionStatus; notificationType: string }
  | { result: 'ignored'; reason: string; notificationType?: string };

/** Notifications that end access regardless of a running grace period. */
const TERMINAL_TYPES = new Set(['REFUND', 'REVOKE', 'EXPIRED', 'GRACE_PERIOD_EXPIRED']);

/** Pure mapping from notification type to the resulting entitlement state. */
export function statusForNotification(
  notificationType: string,
  subtype: string | undefined,
  transactionStatus: SubscriptionStatus,
): SubscriptionStatus | null {
  switch (notificationType) {
    case 'REFUND':
    case 'REVOKE':
      return 'revoked';
    case 'EXPIRED':
    case 'GRACE_PERIOD_EXPIRED':
      return 'expired';
    case 'DID_FAIL_TO_RENEW':
      return subtype === 'GRACE_PERIOD' ? 'grace' : transactionStatus;
    case 'SUBSCRIBED':
    case 'DID_RENEW':
    case 'DID_CHANGE_RENEWAL_PREF':
    case 'DID_CHANGE_RENEWAL_STATUS':
    case 'OFFER_REDEEMED':
    case 'RENEWAL_EXTENDED':
    case 'REFUND_REVERSED':
      return transactionStatus;
    default:
      // TEST, CONSUMPTION_REQUEST, PRICE_INCREASE, REFUND_DECLINED, … : no entitlement change.
      return null;
  }
}

export async function handleAppleNotification(signedPayload: string): Promise<NotificationOutcome> {
  const payload = (await verifyAppleSignedPayload(signedPayload, { skipApiFallback: true })) as NotificationPayload;
  const type = payload.notificationType ?? '';
  const data = payload.data ?? {};

  if (data.bundleId && data.bundleId !== env.APPLE_BUNDLE_ID) {
    throw new AppleIapError('bundleId mismatch', 400, 'BUNDLE_MISMATCH');
  }
  if (!data.signedTransactionInfo) {
    return { result: 'ignored', reason: 'no transaction in notification', notificationType: type };
  }

  const transaction = normalizeTransactionPayload(
    await verifyAppleSignedPayload(data.signedTransactionInfo, { skipApiFallback: true }),
  );
  const mapped = statusForNotification(type, payload.subtype, transaction.status);
  if (!mapped) return { result: 'ignored', reason: 'type does not change entitlement', notificationType: type };

  let status: SubscriptionStatus = mapped;
  let expiresAt = transaction.expiresAt;
  // While Apple's billing grace period runs the transaction itself is already past its
  // expiresDate. Keep grace access for any non-terminal notification in that window
  // (e.g. DID_CHANGE_RENEWAL_STATUS), not just DID_FAIL_TO_RENEW/GRACE_PERIOD.
  if ((status === 'grace' || (status === 'expired' && !TERMINAL_TYPES.has(type))) && data.signedRenewalInfo) {
    const renewal = await verifyAppleSignedPayload(data.signedRenewalInfo, { skipApiFallback: true });
    const graceEnd = Number(renewal.gracePeriodExpiresDate ?? 0);
    if (graceEnd > Date.now()) {
      status = 'grace';
      expiresAt = new Date(graceEnd);
    }
  }

  const eventAt = new Date(Number(payload.signedDate ?? Date.now()));
  const filter = {
    subscriptionOriginalTransactionId: transaction.originalTransactionId,
    // Only apply if this notification is newer than the last state written (by a
    // notification or by an in-app verify): Apple can deliver out of order and retries.
    $or: [{ subscriptionLastEventAt: { $exists: false } }, { subscriptionLastEventAt: { $lte: eventAt } }],
  };
  // The same Apple subscription can be linked to more than one ComeUp account (e.g. a
  // restore on a second account), so every linked account gets the new state.
  const matched = await User.find(filter).select('_id').lean();
  if (matched.length === 0) {
    return { result: 'ignored', reason: 'no matching user or stale notification', notificationType: type };
  }
  await User.updateMany(
    { ...filter, _id: { $in: matched.map((u) => u._id) } },
    {
      $set: {
        subscriptionStatus: status,
        subscriptionProductId: transaction.productId,
        subscriptionExpiresAt: expiresAt,
        subscriptionLastEventAt: eventAt,
      },
    },
  );
  return {
    result: 'applied',
    userId: matched[0]._id.toString(),
    userCount: matched.length,
    status,
    notificationType: type,
  };
}
