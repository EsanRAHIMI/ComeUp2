import { env } from '../config/env.js';
import { GptUsage } from '../models/GptUsage.js';
import { User } from '../models/User.js';
import { FREE_WEEKLY_GPT_LIMIT, selectWeeklyGptLimit, userIsPremium } from '../utils/premium.js';

/** @deprecated Prefer FREE_WEEKLY_GPT_LIMIT / weeklyLimitForUser */
export const WEEKLY_GPT_LIMIT = FREE_WEEKLY_GPT_LIMIT;

export type QuotaStatus = {
  limit: number;
  used: number;
  remaining: number;
  weekStartDate: string;
  isPremium: boolean;
};

/** Monday 00:00 UTC of the week containing `date` (ISO week start). */
export function startOfWeek(date = new Date()): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = d.getUTCDay(); // 0 = Sunday
  const shiftToMonday = (weekday === 0 ? -6 : 1) - weekday;
  d.setUTCDate(d.getUTCDate() + shiftToMonday);
  return d;
}

export { FREE_WEEKLY_GPT_LIMIT, selectWeeklyGptLimit } from '../utils/premium.js';

export function weeklyLimitForPremium(isPremium: boolean): number {
  return selectWeeklyGptLimit(isPremium, env.PREMIUM_GPT_WEEKLY_LIMIT, FREE_WEEKLY_GPT_LIMIT);
}

export async function resolveIsPremium(userId: string): Promise<boolean> {
  const user = await User.findById(userId).select(
    'subscriptionStatus subscriptionExpiresAt subscriptionProductId',
  );
  return userIsPremium(user);
}

function toStatus(weekStart: Date, used: number, isPremium: boolean): QuotaStatus {
  const limit = weeklyLimitForPremium(isPremium);
  return {
    limit,
    used,
    remaining: Math.max(0, limit - used),
    weekStartDate: weekStart.toISOString(),
    isPremium,
  };
}

export async function getQuota(userId: string): Promise<QuotaStatus> {
  const weekStart = startOfWeek();
  const isPremium = await resolveIsPremium(userId);
  const usage = await GptUsage.findOne({ userId });
  const used = usage && usage.weekStartDate.getTime() === weekStart.getTime() ? usage.messageCount : 0;
  return toStatus(weekStart, used, isPremium);
}

/**
 * Atomically consume one weekly GPT message for the user.
 * Resets the counter when a new ISO week has started. Returns ok:false when the
 * weekly limit is already reached.
 *
 * Each step is a single conditional MongoDB update, so concurrent requests can
 * never push the counter past the limit (the previous read-modify-write could).
 */
export async function consumeQuota(userId: string): Promise<{ ok: boolean; quota: QuotaStatus }> {
  const weekStart = startOfWeek();
  const isPremium = await resolveIsPremium(userId);
  const limit = weeklyLimitForPremium(isPremium);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    // 1. Same week, still under the limit → increment.
    const incremented = await GptUsage.findOneAndUpdate(
      { userId, weekStartDate: weekStart, messageCount: { $lt: limit } },
      { $inc: { messageCount: 1 } },
      { new: true },
    );
    if (incremented) return { ok: true, quota: toStatus(weekStart, incremented.messageCount, isPremium) };

    // 2. Counter belongs to an older week → reset and count this message.
    const reset = await GptUsage.findOneAndUpdate(
      { userId, weekStartDate: { $ne: weekStart } },
      { $set: { weekStartDate: weekStart, messageCount: 1 } },
      { new: true },
    );
    if (reset) return { ok: true, quota: toStatus(weekStart, reset.messageCount, isPremium) };

    // 3. No document yet → create it with this message counted. Two first-ever
    // requests can race on the unique userId index: the loser retries the steps above.
    let existing;
    try {
      existing = await GptUsage.findOneAndUpdate(
        { userId },
        { $setOnInsert: { weekStartDate: weekStart, messageCount: 1 } },
        { upsert: true, new: false },
      );
    } catch (error) {
      if ((error as { code?: number }).code === 11000) continue;
      throw error;
    }
    if (!existing) return { ok: true, quota: toStatus(weekStart, 1, isPremium) };

    // A document exists for this week: limit reached, unless it changed under us.
    if (
      existing.weekStartDate.getTime() === weekStart.getTime() &&
      existing.messageCount >= limit
    ) {
      return { ok: false, quota: toStatus(weekStart, existing.messageCount, isPremium) };
    }
  }

  // Could not record the message after repeated contention: report it as not
  // consumed rather than claiming success without counting it.
  return { ok: false, quota: await getQuota(userId) };
}
