import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth-helpers';
import { getConnection } from '@/lib/database';
import { StripeProvider } from '@/lib/payment/providers/stripe';

/**
 * POST /api/checkout/verify
 *
 * Verifies a Stripe Checkout Session directly on return from Stripe's hosted
 * checkout page (`?success=true&session_id=...`), activating the subscription
 * idempotently so users never stay on the Free plan if a webhook is delayed.
 */
export async function POST(request: NextRequest) {
  try {
    const authResult = await getAuthenticatedUser();
    if (!authResult) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';

    if (!sessionId || !sessionId.startsWith('cs_')) {
      return NextResponse.json(
        { success: false, error: 'Valid Stripe checkout session_id is required' },
        { status: 400 }
      );
    }

    await getConnection();

    const stripeProvider = new StripeProvider();
    const result = await stripeProvider.verifyCheckoutSession(sessionId, authResult.userId);

    if (!result.handled) {
      return NextResponse.json(
        { success: false, error: result.error || 'Could not verify checkout session' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      action: result.action,
      planKey: result.planKey,
      subscriptionId: result.subscriptionId,
    });
  } catch (error: any) {
    console.error('[Checkout Verify] Error:', error?.message);
    return NextResponse.json(
      { success: false, error: error?.message || 'Verification failed' },
      { status: 500 }
    );
  }
}
