import mongoose from 'mongoose';
import { getConnection } from '@/lib/database';
import User from '@/models/User';
import { getAdminPricingPlan } from '@/models/admin-models';
import { AutoApplyQuotaService } from '@/lib/services/autoApplyQuotaService';
import { getDefaultLimit } from '@/lib/entitlements/limits';
import { getPeriodBounds } from '@/lib/entitlements/usage';
import type { PlanKey } from '@/lib/entitlements/plans';

export interface ExtensionPlanEligibility {
  plan: string;
  planKey: string;
  planName: string;
  tier: 'free' | 'starter' | 'focused' | 'admin';
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired' | 'inactive';
  billingInterval: 'monthly' | 'quarterly' | 'yearly' | 'one-time';
  isPaid: boolean;
  isPaidAiPlan: boolean;
  currentPeriodEnd: string | null;
}

export interface ExtensionPlanStatus {
  plan: string;
  planKey: string;
  planName: string;
  tier: 'free' | 'starter' | 'focused' | 'admin';
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired' | 'inactive';
  billingInterval: 'monthly' | 'quarterly' | 'yearly' | 'one-time';
  isPaid: boolean;
  aiAllowed: boolean;
  limit: number;
  currentUsage: number;
  remaining: number;
  limits: {
    aiQuestions: number;
    aiCredits: number;
    autoApplyDaily: number;
    autoApplyMonthly: number;
    activeJobs: number;
  };
  usage: {
    aiQuestions: number;
    aiQuestionsTotal: number;
    aiGenerations: number;
    autoApplyUsed: number;
    autoApplyRemaining: number | null;
    aiQuestionsRemaining: number;
  };
  currentPeriodEnd: string | null;
  resetAt: string | null;
  denialReason?: string;
}

const PAID_AI_PLAN_PREFIXES = ['focused'];
const PAID_AI_EXACT_PLANS = new Set(['starter_yearly']);

const PLAN_DISPLAY_NAMES: Record<string, string> = {
  free: 'Free',
  starter_monthly: 'Starter Monthly',
  starter_yearly: 'Starter Yearly',
  focused_monthly: 'Focused Monthly',
  focused_quarterly: 'Focused Quarterly',
  focused_yearly: 'Focused Yearly',
  admin: 'Admin',
};

function normalizePlanKeyString(raw: unknown, interval?: unknown): string {
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!key) return 'free';
  if (key === 'starter') {
    return interval === 'yearly' ? 'starter_yearly' : 'starter_monthly';
  }
  if (key === 'focused') {
    if (interval === 'yearly') return 'focused_yearly';
    if (interval === 'quarterly') return 'focused_quarterly';
    return 'focused_monthly';
  }
  return key;
}

function isPaidAiPlanKey(planKey: string): boolean {
  if (PAID_AI_EXACT_PLANS.has(planKey)) return true;
  return PAID_AI_PLAN_PREFIXES.some((prefix) => planKey.startsWith(prefix));
}

function toEntitlementTier(planKey: string): 'free' | 'starter' | 'focused' | 'admin' {
  if (planKey === 'admin') return 'admin';
  if (planKey.startsWith('focused')) return 'focused';
  if (planKey.startsWith('starter')) return 'starter';
  return 'free';
}

function toBillingInterval(
  planKey: string,
  subInterval?: unknown
): 'monthly' | 'quarterly' | 'yearly' | 'one-time' {
  if (
    subInterval === 'monthly' ||
    subInterval === 'quarterly' ||
    subInterval === 'yearly' ||
    subInterval === 'one-time'
  ) {
    return subInterval;
  }
  if (planKey.includes('yearly')) return 'yearly';
  if (planKey.includes('quarterly')) return 'quarterly';
  return 'monthly';
}

/**
 * Pure plan & subscription eligibility resolver for extension features.
 *
 * Paid AI question answering is granted only for active Starter Yearly,
 * Focused (monthly/quarterly/yearly), admin users, or active paid grace/day-pass
 * windows. Free and $0 Starter Monthly users are not eligible.
 */
export function resolveExtensionPlanEligibility(
  userDoc: any,
  now: Date = new Date()
): ExtensionPlanEligibility {
  const role = String(userDoc?.role || '').toLowerCase();
  if (role === 'admin' || role === 'superadmin') {
    return {
      plan: 'focused_yearly',
      planKey: 'focused_yearly',
      planName: 'Admin',
      tier: 'admin',
      status: 'active',
      billingInterval: 'yearly',
      isPaid: true,
      isPaidAiPlan: true,
      currentPeriodEnd: null,
    };
  }

  const sub = userDoc?.subscription;
  const subInterval = sub?.interval;
  const subPlanKey = sub?.planKey ? normalizePlanKeyString(sub.planKey, subInterval) : '';
  const currentPlanKey = userDoc?.currentPlanKey
    ? normalizePlanKeyString(userDoc.currentPlanKey, subInterval)
    : '';
  const rawStatus = String(sub?.status || 'inactive').toLowerCase();

  const periodEndDate = sub?.accessExpiresAt || sub?.currentPeriodEnd || sub?.endDate;
  const parsedPeriodEnd = periodEndDate ? new Date(periodEndDate) : null;
  const hasFuturePeriodEnd = Boolean(parsedPeriodEnd && parsedPeriodEnd > now);
  const currentPeriodEnd = parsedPeriodEnd ? parsedPeriodEnd.toISOString() : null;

  const hasValidLaunchTrial =
    subPlanKey === 'starter_monthly' &&
    (rawStatus === 'active' || rawStatus === 'inactive') &&
    Boolean(sub?.trialEnd && new Date(sub.trialEnd) > now);

  const hasCanceledRemainingPeriod =
    (rawStatus === 'cancelled' || rawStatus === 'canceled') && hasFuturePeriodEnd;

  const isExpiredByDate =
    Boolean(parsedPeriodEnd && parsedPeriodEnd <= now) &&
    !sub?.autoRenew &&
    (rawStatus === 'active' || rawStatus === 'trialing' || rawStatus === 'past_due');

  const isActiveSubStatus =
    !isExpiredByDate &&
    (rawStatus === 'active' ||
      rawStatus === 'trialing' ||
      rawStatus === 'past_due' ||
      hasValidLaunchTrial ||
      hasCanceledRemainingPeriod);

  const hasExplicitEndedSub =
    Boolean(subPlanKey) &&
    !isActiveSubStatus &&
    ['cancelled', 'canceled', 'expired', 'inactive', 'unpaid', 'incomplete', 'incomplete_expired'].includes(
      rawStatus
    );

  const hasActiveDayPass =
    Array.isArray(userDoc?.dayPassPurchases) &&
    userDoc.dayPassPurchases.some((p: any) => p?.expiresAt && new Date(p.expiresAt) > now);

  const hasActiveGracePeriod = Boolean(
    userDoc?.gracePeriod?.isActive &&
      (!userDoc.gracePeriod.expiresAt || new Date(userDoc.gracePeriod.expiresAt) > now)
  );

  let effectivePlan = 'free';
  let status: ExtensionPlanEligibility['status'] = 'inactive';

  if (subPlanKey && subPlanKey !== 'free' && isActiveSubStatus) {
    effectivePlan = subPlanKey;
    if (hasCanceledRemainingPeriod) status = 'canceled';
    else if (hasValidLaunchTrial || rawStatus === 'trialing') status = 'trialing';
    else if (rawStatus === 'past_due') status = 'past_due';
    else status = 'active';
  } else if (hasActiveDayPass) {
    effectivePlan = currentPlanKey && isPaidAiPlanKey(currentPlanKey) ? currentPlanKey : 'focused_monthly';
    status = 'active';
  } else if (hasActiveGracePeriod) {
    const gracePlan = normalizePlanKeyString(userDoc.gracePeriod.originalPlan || currentPlanKey, subInterval);
    effectivePlan = gracePlan || 'free';
    status = 'active';
  } else if (currentPlanKey && !(hasExplicitEndedSub && currentPlanKey === subPlanKey)) {
    effectivePlan = currentPlanKey;
    if (isExpiredByDate || rawStatus === 'expired') status = 'expired';
    else if (rawStatus === 'cancelled' || rawStatus === 'canceled') status = 'canceled';
    else if (effectivePlan === 'free' || effectivePlan === 'starter_monthly') {
      status = rawStatus === 'active' ? 'active' : 'inactive';
    } else {
      status = rawStatus === 'active' ? 'active' : 'inactive';
    }
  } else {
    effectivePlan = 'free';
    if (isExpiredByDate || rawStatus === 'expired') status = 'expired';
    else if (rawStatus === 'cancelled' || rawStatus === 'canceled') status = 'canceled';
    else status = 'inactive';
  }

  // Only treat as an eligible paid AI plan when subscription access is genuinely active
  // (or admin-assigned currentPlanKey without an ended subscription record).
  const isPaidAiPlan =
    isPaidAiPlanKey(effectivePlan) &&
    (status === 'active' || status === 'trialing' || status === 'past_due' || hasCanceledRemainingPeriod);

  const isPaid =
    isPaidAiPlan ||
    (effectivePlan !== 'free' &&
      effectivePlan !== 'starter_monthly' &&
      (status === 'active' || status === 'trialing' || status === 'past_due'));

  return {
    plan: effectivePlan,
    planKey: effectivePlan,
    planName: PLAN_DISPLAY_NAMES[effectivePlan] || effectivePlan,
    tier: toEntitlementTier(effectivePlan),
    status,
    billingInterval: toBillingInterval(effectivePlan, subInterval),
    isPaid,
    isPaidAiPlan,
    currentPeriodEnd,
  };
}

/**
 * Compute the current-month AI question usage count for a user, resetting
 * automatically when `extensionAiUsage.resetAt` has elapsed.
 */
export function resolveExtensionAiMonthlyUsage(
  userDoc: any,
  now: Date = new Date()
): { monthlyCount: number; totalCount: number; resetAt: Date } {
  const { end: currentMonthEnd } = getPeriodBounds('monthly', now);
  const usage = userDoc?.extensionAiUsage;
  const totalCount = typeof usage?.totalCount === 'number' && usage.totalCount >= 0 ? usage.totalCount : 0;

  if (!usage || !usage.resetAt || new Date(usage.resetAt) <= now) {
    return { monthlyCount: 0, totalCount, resetAt: currentMonthEnd };
  }

  const monthlyCount =
    typeof usage.monthlyCount === 'number' && usage.monthlyCount >= 0 ? usage.monthlyCount : 0;
  return { monthlyCount, totalCount, resetAt: new Date(usage.resetAt) };
}

export function evaluateExtensionAiQuota(
  eligibility: ExtensionPlanEligibility,
  monthlyCount: number,
  aiQuestionsLimit: number
): {
  aiAllowed: boolean;
  limit: number;
  remaining: number;
  denialReason?: string;
} {
  const effectiveLimit = eligibility.isPaidAiPlan ? aiQuestionsLimit : 0;
  const isUnlimitedAi = effectiveLimit === -1;
  const hasRemainingAiQuota = isUnlimitedAi || (effectiveLimit > 0 && monthlyCount < effectiveLimit);
  const aiAllowed = eligibility.isPaidAiPlan && hasRemainingAiQuota;

  const remaining = !eligibility.isPaidAiPlan
    ? 0
    : isUnlimitedAi
      ? -1
      : Math.max(0, effectiveLimit - monthlyCount);

  let denialReason: string | undefined;
  if (!eligibility.isPaidAiPlan) {
    denialReason =
      eligibility.status === 'expired' || eligibility.status === 'canceled'
        ? 'Your paid subscription is no longer active. Renew Starter Yearly or Focused to use AI question answering.'
        : 'AI question answering requires a paid Starter Yearly or Focused plan. Upgrade to unlock.';
  } else if (!hasRemainingAiQuota) {
    denialReason = `You have reached your AI question quota (${monthlyCount}/${effectiveLimit}). Upgrade to Focused for unlimited AI answers.`;
  }

  return { aiAllowed, limit: effectiveLimit, remaining, denialReason };
}

/**
 * Build the complete extension plan status, limits, and usage summary.
 */
export async function getExtensionPlanStatus(
  userId: string,
  userDoc?: any,
  options?: { aiLimitOverride?: number; now?: Date }
): Promise<ExtensionPlanStatus> {
  await getConnection();
  const now = options?.now ?? new Date();

  const user =
    userDoc ??
    (await User.findById(userId)
      .select('role currentPlanKey subscription credits gracePeriod dayPassPurchases extensionAiUsage')
      .lean());

  const eligibility = resolveExtensionPlanEligibility(user, now);
  const { monthlyCount, totalCount, resetAt } = resolveExtensionAiMonthlyUsage(user, now);

  // Determine AI question quota limit
  let rawAiLimit = 0;
  if (eligibility.isPaidAiPlan) {
    if (typeof options?.aiLimitOverride === 'number') {
      rawAiLimit = options.aiLimitOverride;
    } else {
      rawAiLimit = -1; // Starter Yearly & Focused are unlimited unless configured otherwise in DB
      try {
        const PricingPlan = await getAdminPricingPlan();
        const dbPlan = (await PricingPlan.findOne({ key: eligibility.planKey }).select('credits').lean()) as any;
        if (typeof dbPlan?.credits?.aiCredits === 'number') {
          rawAiLimit = dbPlan.credits.aiCredits;
        }
      } catch {
        // Non-fatal: fall back to canonical unlimited (-1) for paid plans
      }
    }
  }

  const {
    aiAllowed,
    limit: aiQuestionsLimit,
    remaining,
    denialReason,
  } = evaluateExtensionAiQuota(eligibility, monthlyCount, rawAiLimit);

  // Pull Auto-Apply limits & usage from the authoritative AutoApplyQuotaService
  const entitlementTier: PlanKey =
    eligibility.tier === 'admin' || eligibility.tier === 'focused'
      ? 'focused'
      : eligibility.tier === 'starter'
        ? 'starter'
        : 'free';

  let autoApplyDaily = getDefaultLimit(entitlementTier, 'auto_apply_daily');
  let autoApplyMonthly = getDefaultLimit(entitlementTier, 'auto_apply_monthly');
  const activeJobs = getDefaultLimit(entitlementTier, 'active_jobs');
  let autoApplyUsed = 0;
  let autoApplyRemaining: number | null = autoApplyMonthly === -1 ? null : autoApplyMonthly;

  try {
    const summary = await AutoApplyQuotaService.getUsageSummary(userId);
    autoApplyUsed = summary.used;
    autoApplyRemaining = summary.remaining;
    if (eligibility.tier === 'focused' || eligibility.tier === 'admin') {
      autoApplyDaily = summary.limit;
    } else {
      autoApplyMonthly = summary.limit;
    }
  } catch {
    // Keep defaults if quota summary lookup fails
  }

  const aiCreditsLimit = eligibility.isPaidAiPlan
    ? aiQuestionsLimit
    : typeof user?.credits?.aiCredits === 'number'
      ? user.credits.aiCredits
      : 3;

  return {
    plan: eligibility.plan,
    planKey: eligibility.planKey,
    planName: eligibility.planName,
    tier: eligibility.tier,
    status: eligibility.status,
    billingInterval: eligibility.billingInterval,
    isPaid: eligibility.isPaid,
    aiAllowed,
    limit: aiQuestionsLimit,
    currentUsage: monthlyCount,
    remaining,
    limits: {
      aiQuestions: aiQuestionsLimit,
      aiCredits: aiCreditsLimit,
      autoApplyDaily,
      autoApplyMonthly,
      activeJobs,
    },
    usage: {
      aiQuestions: monthlyCount,
      aiQuestionsTotal: totalCount,
      aiGenerations: user?.credits?.totalUsage?.aiGenerations ?? 0,
      autoApplyUsed,
      autoApplyRemaining,
      aiQuestionsRemaining: remaining,
    },
    currentPeriodEnd: eligibility.currentPeriodEnd,
    resetAt: resetAt.toISOString(),
    ...(denialReason ? { denialReason } : {}),
  };
}

/**
 * Increment extension AI question usage for a user, resetting the monthly
 * bucket atomically when the reset window has rolled over.
 */
export async function recordExtensionAiUsage(userId: string, now: Date = new Date()): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return;
  await getConnection();

  const user = await User.findById(userId).select('extensionAiUsage credits').lean<any>();
  if (!user) return;

  const { end: nextReset } = getPeriodBounds('monthly', now);
  const existingReset = user.extensionAiUsage?.resetAt ? new Date(user.extensionAiUsage.resetAt) : null;
  const isNewWindow = !existingReset || existingReset <= now;

  if (isNewWindow) {
    await User.findByIdAndUpdate(userId, {
      $set: {
        'extensionAiUsage.monthlyCount': 1,
        'extensionAiUsage.resetAt': nextReset,
        'extensionAiUsage.lastUsedAt': now,
      },
      $inc: {
        'extensionAiUsage.totalCount': 1,
        'credits.totalUsage.aiGenerations': 1,
      },
    });
  } else {
    await User.findByIdAndUpdate(userId, {
      $set: {
        'extensionAiUsage.lastUsedAt': now,
      },
      $inc: {
        'extensionAiUsage.monthlyCount': 1,
        'extensionAiUsage.totalCount': 1,
        'credits.totalUsage.aiGenerations': 1,
      },
    });
  }
}
