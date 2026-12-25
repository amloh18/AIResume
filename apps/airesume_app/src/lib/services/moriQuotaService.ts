import { getConnection } from '@/lib/database';
import MoriChat from '@/models/MoriChat';
import User from '@/models/User';
import { isFreeTierPlan } from '@/lib/utils/subscription-helpers';
import { mixedIdFilter } from '@/lib/utils/mixed-id';

export const MORI_FREE_MESSAGE_LIMIT = 5;

export interface UnifiedMoriQuota {
  used: number;
  limit: number; // -1 = unlimited
  remaining: number; // -1 = unlimited
  limitExhausted: boolean;
  isUnlimited: boolean;
  planKey: string;
}

/**
 * Pure account-quota resolver shared across Mori services and unit tests.
 */
export function resolveMoriAccountPlan(
  userDoc: any,
  now: Date = new Date()
): { effectivePlanKey: string; isUnlimited: boolean } {
  const role = String(userDoc?.role || '').toLowerCase();
  const isAdmin = role === 'admin' || role === 'superadmin';

  const sub = userDoc?.subscription;
  const subPlanKey = sub?.planKey ? String(sub.planKey) : '';
  const subStatus = String(sub?.status || '').toLowerCase();
  const subPeriodEnd = sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : null;
  const subTrialEnd = sub?.trialEnd ? new Date(sub.trialEnd) : null;
  const subAccessExpiresAt = sub?.accessExpiresAt ? new Date(sub.accessExpiresAt) : null;

  const hasValidLaunchTrial =
    subPlanKey === 'starter_monthly' &&
    (subStatus === 'active' || subStatus === 'inactive') &&
    Boolean(subTrialEnd && subTrialEnd > now);

  const hasCanceledRemainingPeriod =
    (subStatus === 'cancelled' || subStatus === 'canceled') &&
    Boolean(subPeriodEnd && subPeriodEnd > now);

  const hasActiveAccessWindow = Boolean(subAccessExpiresAt && subAccessExpiresAt > now);

  const hasActiveSubStatus =
    subStatus === 'active' ||
    subStatus === 'trialing' ||
    subStatus === 'past_due' ||
    hasValidLaunchTrial ||
    hasCanceledRemainingPeriod ||
    hasActiveAccessWindow;

  const hasExplicitEndedSub =
    Boolean(subPlanKey) &&
    !hasActiveSubStatus &&
    ['cancelled', 'canceled', 'expired', 'inactive', 'unpaid', 'incomplete_expired'].includes(
      subStatus
    );

  const hasActivePaidSub = Boolean(subPlanKey) && !isFreeTierPlan(subPlanKey) && hasActiveSubStatus;

  const hasActiveGracePeriod = Boolean(
    userDoc?.gracePeriod?.isActive &&
      (!userDoc.gracePeriod.expiresAt || new Date(userDoc.gracePeriod.expiresAt) > now)
  );

  const hasActiveDayPass =
    Array.isArray(userDoc?.dayPassPurchases) &&
    userDoc.dayPassPurchases.some(
      (p: any) => p?.expiresAt && new Date(p.expiresAt) > now
    );

  const currentPlan = userDoc?.currentPlanKey ? String(userDoc.currentPlanKey) : '';
  const effectivePlanKey = isAdmin
    ? 'admin'
    : hasActivePaidSub
      ? subPlanKey
      : hasActiveDayPass
        ? 'day_pass'
        : hasActiveGracePeriod
          ? userDoc?.gracePeriod?.originalPlan || currentPlan || 'grace'
          : currentPlan && !(hasExplicitEndedSub && currentPlan === subPlanKey)
            ? currentPlan
            : 'free';

  const isUnlimited =
    isAdmin ||
    hasActivePaidSub ||
    hasActiveGracePeriod ||
    hasActiveDayPass ||
    !isFreeTierPlan(effectivePlanKey);

  return { effectivePlanKey, isUnlimited };
}

/**
 * Single source of truth for Mori AI quota across both the Dashboard Copilot
 * (`/api/ai/mori-assistant`) and the Resume/Cover-Letter Editor chat
 * (`/api/ai/mori-chat` & `/api/ai/mori-chat/history`).
 */
export async function getUnifiedMoriQuota(userId: string): Promise<{
  quota: UnifiedMoriQuota;
  userDoc: any;
}> {
  await getConnection();

  const userDoc = (await User.findOne({ _id: mixedIdFilter(userId) })
    .select(
      'name email role currentPlanKey subscription credits.lastResetDate usage.lastResetDate gracePeriod dayPassPurchases'
    )
    .lean()) as any;

  const { effectivePlanKey, isUnlimited } = resolveMoriAccountPlan(userDoc);

  if (isUnlimited) {
    return {
      userDoc,
      quota: {
        used: 0,
        limit: -1,
        remaining: -1,
        limitExhausted: false,
        isUnlimited: true,
        planKey: effectivePlanKey,
      },
    };
  }

  const lastResetDate =
    userDoc?.credits?.lastResetDate ||
    userDoc?.subscription?.usageResetDate ||
    userDoc?.usage?.lastResetDate ||
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const userChats = await MoriChat.find({
    userId: mixedIdFilter(userId),
    updatedAt: { $gte: lastResetDate },
  })
    .select('messages.id messages.role')
    .lean();

  let inwardCount = 0;
  let outwardCount = 0;

  for (const chat of userChats as any[]) {
    if (!Array.isArray(chat.messages)) continue;
    for (const msg of chat.messages) {
      if (msg.id === 'welcome') continue;
      if (msg.role === 'user') inwardCount++;
      else if (msg.role === 'assistant') outwardCount++;
    }
  }

  const used = Math.max(inwardCount, outwardCount);
  const limitExhausted =
    inwardCount >= MORI_FREE_MESSAGE_LIMIT || outwardCount >= MORI_FREE_MESSAGE_LIMIT;

  return {
    userDoc,
    quota: {
      used,
      limit: MORI_FREE_MESSAGE_LIMIT,
      remaining: Math.max(0, MORI_FREE_MESSAGE_LIMIT - used),
      limitExhausted,
      isUnlimited: false,
      planKey: effectivePlanKey,
    },
  };
}
