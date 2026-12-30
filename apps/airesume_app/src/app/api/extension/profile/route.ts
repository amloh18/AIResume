import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/database';
import { User } from '@/models';
import { authenticateRequest } from '@/lib/utils/auth-helpers-api';
import { handleCorsPreflight, setCorsHeaders } from '@/lib/utils/cors-helpers';
import { buildAutofillProfile } from '@/lib/jobs/autofillProfile';
import { getExtensionPlanStatus } from '@/lib/jobs/extensionPlanStatus';
import { saveExtensionProfileAndAnswerBank } from '@/lib/jobs/extensionProfileSync';
import { normalizeAnswerBankArray } from '@/lib/jobs/extensionAnswerBank';

export const dynamic = 'force-dynamic';

const PRIVATE_HEADERS = { 'Cache-Control': 'no-store, private' };

function toChecklistPlanName(planStatus: Awaited<ReturnType<typeof getExtensionPlanStatus>>): string {
  if (planStatus.tier === 'focused' || planStatus.tier === 'admin') {
    return 'focused';
  }
  return planStatus.planKey;
}

function buildPlanPayload(planStatus: Awaited<ReturnType<typeof getExtensionPlanStatus>>) {
  const plan = toChecklistPlanName(planStatus);
  const autoApplicationsLimit =
    planStatus.tier === 'focused' || planStatus.tier === 'admin'
      ? planStatus.limits.autoApplyDaily
      : planStatus.limits.autoApplyMonthly;

  const limits = {
    ai: planStatus.limits.aiQuestions,
    autoApplications: autoApplicationsLimit,
    ...planStatus.limits,
  };

  const usage = {
    ai: planStatus.usage.aiQuestions,
    autoApplications: planStatus.usage.autoApplyUsed,
    ...planStatus.usage,
  };

  return {
    plan,
    planKey: planStatus.planKey,
    planName: planStatus.planName,
    subscriptionStatus: planStatus.status,
    aiAllowed: planStatus.aiAllowed,
    limits,
    usage,
    subscription: {
      plan,
      planKey: planStatus.planKey,
      planName: planStatus.planName,
      tier: planStatus.tier,
      status: planStatus.status,
      billingInterval: planStatus.billingInterval,
      isPaid: planStatus.isPaid,
      aiAllowed: planStatus.aiAllowed,
      limit: planStatus.limit,
      currentUsage: planStatus.currentUsage,
      remaining: planStatus.remaining,
      limits,
      usage,
      currentPeriodEnd: planStatus.currentPeriodEnd,
      resetAt: planStatus.resetAt,
    },
  };
}

export async function OPTIONS(req: NextRequest) {
  return handleCorsPreflight(req);
}

/**
 * GET /api/extension/profile
 *
 * Returns the candidate autofill profile (with `skills` and `answerBank`),
 * saved `answerBank`, and current subscription/plan status (`plan`,
 * `subscriptionStatus`, `aiAllowed`, `limits`, `usage`) for the browser
 * extension.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req);
    if (!auth?.userId) {
      return setCorsHeaders(
        NextResponse.json(
          { success: false, error: 'UNAUTHORIZED', message: 'Please sign in to autofill applications.' },
          { status: 401 }
        ),
        req
      );
    }

    await getConnection();
    const user = await User.findById(auth.userId)
      .select('role currentPlanKey subscription credits gracePeriod dayPassPurchases extensionAiUsage answerBank')
      .lean<any>();

    if (!user) {
      return setCorsHeaders(
        NextResponse.json(
          { success: false, error: 'NOT_FOUND', message: 'User not found.' },
          { status: 404 }
        ),
        req
      );
    }

    const [profile, planStatus] = await Promise.all([
      buildAutofillProfile(auth.userId),
      getExtensionPlanStatus(auth.userId, user),
    ]);
    const answerBank = normalizeAnswerBankArray(user.answerBank);

    return setCorsHeaders(
      NextResponse.json(
        {
          success: true,
          profile: {
            ...profile,
            answerBank,
          },
          answerBank,
          ...buildPlanPayload(planStatus),
        },
        { headers: PRIVATE_HEADERS }
      ),
      req
    );
  } catch (err: any) {
    console.error('GET /api/extension/profile Error:', err);
    return setCorsHeaders(
      NextResponse.json(
        { success: false, error: err.message || 'Failed to build profile' },
        { status: 500 }
      ),
      req
    );
  }
}

/**
 * PUT /api/extension/profile
 *
 * Persists edits from the extension's My Account Form tab (`{ profile, answerBank }`)
 * across User, JobSearchProfile, and the Profile CV so changes sync cleanly
 * between the extension and web app.
 */
export async function PUT(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req);
    if (!auth?.userId) {
      return setCorsHeaders(
        NextResponse.json(
          { success: false, error: 'UNAUTHORIZED', message: 'Please sign in to save your profile.' },
          { status: 401 }
        ),
        req
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return setCorsHeaders(
        NextResponse.json(
          { success: false, error: 'INVALID_REQUEST', message: 'Request body must be a JSON object.' },
          { status: 400 }
        ),
        req
      );
    }

    if (body.profile === undefined && body.answerBank === undefined) {
      return setCorsHeaders(
        NextResponse.json(
          { success: false, error: 'INVALID_REQUEST', message: 'Provide profile and/or answerBank to update.' },
          { status: 400 }
        ),
        req
      );
    }

    const { profile, answerBank, user } = await saveExtensionProfileAndAnswerBank(auth.userId, {
      profile: body.profile,
      answerBank: body.answerBank,
    });

    const planStatus = await getExtensionPlanStatus(auth.userId, user);

    return setCorsHeaders(
      NextResponse.json(
        {
          success: true,
          profile: {
            ...profile,
            answerBank,
          },
          answerBank,
          ...buildPlanPayload(planStatus),
        },
        { headers: PRIVATE_HEADERS }
      ),
      req
    );
  } catch (err: any) {
    if (err?.message === 'User not found') {
      return setCorsHeaders(
        NextResponse.json({ success: false, error: 'NOT_FOUND', message: 'User not found.' }, { status: 404 }),
        req
      );
    }
    console.error('PUT /api/extension/profile Error:', err);
    return setCorsHeaders(
      NextResponse.json(
        { success: false, error: err.message || 'Failed to update profile' },
        { status: 500 }
      ),
      req
    );
  }
}
