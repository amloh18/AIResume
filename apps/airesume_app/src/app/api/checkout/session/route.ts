import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getConnection } from '@/lib/database';
import { getAdminPricingPlan } from '@/models/admin-models';
import User from '@/models/User';
import { getActivePaymentProvider, getActiveProviderName } from '@/lib/payment/paymentProvider';
import {
  detectUserRegionFromIpOrNull,
  extractRequestRegionHeaders,
  buildRegionInfoForCountryCode,
} from '@/lib/services/regionDetectionService';
import subscriptionService from '@/lib/services/subscriptionService';
import { detectRegion } from '@/lib/billing/stripe-price-map';
import Coupon from '@/models/Coupon';
import DiscountCode from '@/models/DiscountCode';

type PaidPlanKey =
  | 'starter_monthly'
  | 'starter_yearly'
  | 'focused_monthly'
  | 'focused_yearly';

interface ZeroAmountActivationParams {
  user: any;
  planKey: PaidPlanKey;
  interval?: 'monthly' | 'quarterly' | 'yearly' | 'one-time';
  regionInfo?: any;
  currency?: string;
  couponDiscount?: any;
  priceInMinorUnits?: number;
  returnUrl?: string;
}

async function activatePlanWithCoupon({
  user,
  planKey,
  interval = 'monthly',
  regionInfo,
  currency = 'GBP',
  couponDiscount,
  priceInMinorUnits = 0,
  returnUrl
}: ZeroAmountActivationParams) {
  if (!user?._id) {
    return NextResponse.json(
      { error: 'User not found for zero-amount activation' },
      { status: 400 }
    );
  }

  const regionCode = regionInfo?.countryCode || 'GB';
  const normalizedCurrency = (currency || 'GBP').toUpperCase();
  const paymentReference = `coupon-${couponDiscount?.code || 'zero'}-${Date.now()}`;
  const priceInPrimaryUnits = Math.max(0, priceInMinorUnits) / 100;

  const normalizedInterval: 'monthly' | 'quarterly' | 'yearly' | 'one-time' =
    interval === 'quarterly' ? 'quarterly' :
    interval === 'yearly' ? 'yearly' :
    interval === 'one-time' ? 'one-time' : 'monthly';

  const activationResult = await subscriptionService.activateProPlan(
    user._id.toString(),
    planKey,
    normalizedInterval,
    paymentReference,
    regionCode,
    normalizedCurrency,
    priceInPrimaryUnits
  );

  if (!activationResult.success) {
    return NextResponse.json(
      { error: activationResult.error || 'Failed to activate plan with coupon' },
      { status: 400 }
    );
  }

  const updatedUser = await User.findById(user._id).select('currentPlanKey subscription').lean();

  const successRedirectUrl = constructSuccessUrl(
    returnUrl || `${process.env.NEXTAUTH_URL || ''}/dashboard`,
    { success: 'true', activated: 'true' }
  );

  return NextResponse.json({
    success: true,
    zero_amount: true,
    provider: couponDiscount ? 'coupon' : 'free',
    planKey: (updatedUser as any)?.currentPlanKey || planKey,
    subscription: (updatedUser as any)?.subscription || null,
    url: successRedirectUrl,
    redirect_url: successRedirectUrl,
    message: couponDiscount
      ? `Coupon ${couponDiscount.code} covered the full amount. Plan activated without payment.`
      : 'Plan activated successfully.',
    coupon: couponDiscount ? { code: couponDiscount.code, id: couponDiscount.id } : null
  });
}


export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await getConnection();

    let body: any;
    try {
      body = await request.json();
    } catch (e) {
      console.warn('⚠️ Checkout session: Invalid or empty request body received.');
      return NextResponse.json({ error: 'Invalid or empty request body' }, { status: 400 });
    }

    if (!body) {
      return NextResponse.json({ error: 'Request body is required' }, { status: 400 });
    }

    console.log('Checkout session request body:', JSON.stringify(body, null, 2));

    const {
      planKey,
      interval,
      billingDetails,
      discountCode,
      couponCode,
      returnUrl,
      countryCode: clientCountryCode,
      currency: clientCurrency,
    } = body;

    if (!planKey) {
      return NextResponse.json({ error: 'Plan key is required' }, { status: 400 });
    }

    // Handle coupon/discount code
    let couponDiscount = null;
    const code = (couponCode || discountCode)?.toUpperCase();
    if (code) {
      const coupon = await Coupon.findOne({ code });
      if (coupon && coupon.isValid().valid) {
        couponDiscount = { code: coupon.code, type: coupon.type, value: coupon.discountValue || 0, id: coupon._id.toString() };
      } else {
        const discount = await DiscountCode.findOne({ code, isActive: true });
        if (discount && discount.isValid) {
          couponDiscount = { code: discount.code, type: discount.discountType, value: discount.discountValue || 0, id: discount._id.toString() };
        }
      }
    }

    const finalInterval =
      interval ||
      (String(planKey).includes('yearly')
        ? 'yearly'
        : String(planKey).includes('quarterly')
          ? 'quarterly'
          : 'monthly');

    const normalizedPlanKey =
      planKey === 'starter' || planKey === 'focused'
        ? `${planKey}_${finalInterval === 'yearly' ? 'yearly' : 'monthly'}`
        : planKey === 'pro'
          ? `focused_${finalInterval === 'yearly' ? 'yearly' : 'monthly'}`
          : planKey;

    const PricingPlan = await getAdminPricingPlan();
    let plan: any = await PricingPlan.findOne({ key: normalizedPlanKey, status: 'active' }).lean();

    if (!plan) {
      // Fallback to canonical plan definitions so checkout doesn't 404 if PricingPlan isn't seeded
      const fallbackPlans: Record<string, any> = {
        starter_monthly: { _id: 'starter_monthly', key: 'starter_monthly', name: 'Starter Monthly', price_monthly: 0, status: 'active' },
        starter_yearly: { _id: 'starter_yearly', key: 'starter_yearly', name: 'Starter Yearly', price_yearly: 19.99, status: 'active' },
        focused_monthly: { _id: 'focused_monthly', key: 'focused_monthly', name: 'Focused Monthly', price_monthly: 9.99, status: 'active' },
        focused_yearly: { _id: 'focused_yearly', key: 'focused_yearly', name: 'Focused Yearly', price_yearly: 79.99, status: 'active' },
      };
      plan = fallbackPlans[normalizedPlanKey] || null;
    }

    if (!plan) {
      return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
    }

    const user = await User.findOne({ email: session.user.email });
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const { countryCode: headerCountryCode, clientIp } = extractRequestRegionHeaders(request.headers);
    const ipRegionInfo = !headerCountryCode ? await detectUserRegionFromIpOrNull(clientIp) : null;

    // Resolve Indian / regional context reliably so Indian accounts in India get INR prices
    // instead of falling back to GBP when proxy/IP detection is unavailable.
    let resolvedCountryCode = headerCountryCode || ipRegionInfo?.countryCode;

    if (!resolvedCountryCode && typeof clientCountryCode === 'string' && /^[A-Za-z]{2}$/.test(clientCountryCode.trim())) {
      resolvedCountryCode = clientCountryCode.trim().toUpperCase();
    }

    if (!resolvedCountryCode && typeof billingDetails?.country === 'string' && /^[A-Za-z]{2}$/.test(billingDetails.country.trim())) {
      resolvedCountryCode = billingDetails.country.trim().toUpperCase();
    }

    if (!resolvedCountryCode) {
      const userDoc = user as any;
      const phoneStr = typeof userDoc?.phone === 'string' ? userDoc.phone.trim() : '';
      const userCountry = typeof userDoc?.country === 'string' ? userDoc.country.trim().toUpperCase() : '';
      const subCurrency = typeof userDoc?.subscription?.currency === 'string'
        ? userDoc.subscription.currency.trim().toUpperCase()
        : '';
      const reqCurrency = typeof clientCurrency === 'string' ? clientCurrency.trim().toUpperCase() : '';
      const acceptLang = request.headers.get('accept-language') || '';

      if (
        subCurrency === 'INR' ||
        reqCurrency === 'INR' ||
        userCountry === 'IN' ||
        userCountry === 'INDIA' ||
        phoneStr.startsWith('+91') ||
        /\b(?:en|hi|ta|te|mr|bn|gu|kn|ml|pa)-IN\b/i.test(acceptLang)
      ) {
        resolvedCountryCode = 'IN';
      } else {
        try {
          const JobSearchProfile = (await import('@/models/JobSearchProfile')).default;
          const profile = await JobSearchProfile.findOne({ userId: user._id })
            .select('salaryCurrency locations')
            .lean() as any;
          if (
            profile?.salaryCurrency === 'INR_LPA' ||
            (Array.isArray(profile?.locations) &&
              profile.locations.some((loc: unknown) => typeof loc === 'string' && loc.trim().toLowerCase() === 'india'))
          ) {
            resolvedCountryCode = 'IN';
          }
        } catch {
          // Non-fatal
        }
      }
    }

    const regionInfo =
      headerCountryCode
        ? buildRegionInfoForCountryCode(headerCountryCode)
        : ipRegionInfo || buildRegionInfoForCountryCode(resolvedCountryCode || 'US');

    if (normalizedPlanKey === 'free') {
      return NextResponse.json({ success: true, message: 'Free plan activated', planKey: 'free' });
    }

    const requestOrigin = request.nextUrl.origin;

    return await handleProPlanPayment(plan, user, finalInterval, billingDetails, returnUrl, regionInfo, couponDiscount, requestOrigin);

  } catch (error) {
    console.error('Checkout session error:', error);
    return NextResponse.json({
      error: 'Internal server error',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}

async function handleProPlanPayment(
  plan: any,
  user: any,
  interval: string,
  billingDetails: any,
  returnUrl?: string,
  regionInfo?: any,
  couponDiscount?: any,
  requestOrigin?: string
) {
  const planKey = plan.key as PaidPlanKey;
  const countryCode = regionInfo?.countryCode || 'US';

  // Analyze transition type (upgrade, downgrade, cross-cycle, none)
  const transition = subscriptionService.analyzeSubscriptionTransition(
    user.currentPlanKey || 'free',
    planKey,
    user.subscription?.interval,
    interval
  );

  if (transition.isDowngrade) {
    await User.findByIdAndUpdate(user._id, {
      $set: {
        'subscription.downgradeStatus': 'pending',
        'subscription.pendingDowngradePlanKey': planKey
      }
    });

    return NextResponse.json({
      success: true,
      downgrade_scheduled: true,
      planKey: planKey,
      message: `Your subscription has been scheduled to downgrade to ${plan.name} at the end of your current billing cycle.`
    });
  }

  // Calculate proration credit if upgrade/cross-cycle
  const prorationCredit = subscriptionService.calculateProrationCredit(
    user.subscription?.currentPeriodStart,
    user.subscription?.currentPeriodEnd,
    user.subscription?.purchasePrice
  );

  // Compute discount amount (provider-agnostic)
  let amount = 0;
  if (interval === 'monthly') amount = (plan.price_monthly || 0) * 100;
  else if (interval === 'yearly') amount = (plan.price_yearly || 0) * 100;
  else if (interval === 'quarterly') amount = (plan.price_quarterly || 0) * 100;
  else if (interval === 'one-time') amount = (plan.price_one_time || 0) * 100;

  // Apply regional pricing override if available
  const regionalPriceObj = plan.regionalPricing?.find((rp: any) =>
    rp.region?.toUpperCase() === countryCode.toUpperCase()
  ) || plan.regionalPricing?.find((rp: any) =>
    rp.region?.toUpperCase() === 'US'
  ) || plan.regionalPricing?.[0];

  if (regionalPriceObj && regionalPriceObj.price > 0) {
    amount = (regionalPriceObj.price * 100);
  }

  if (couponDiscount) {
    if (couponDiscount.type === 'percentage') amount = Math.round(amount * (1 - couponDiscount.value / 100));
    else if (couponDiscount.type === 'fixed') amount = Math.max(0, amount - (couponDiscount.value * 100));
  }

  if (amount <= 0) {
    return activatePlanWithCoupon({
      user,
      planKey,
      interval: interval as 'monthly' | 'quarterly' | 'yearly' | 'one-time',
      regionInfo,
      currency: regionalPriceObj?.currency || 'USD',
      couponDiscount,
      priceInMinorUnits: amount,
      returnUrl
    });
  }

  // Get active payment provider and create checkout
  try {
    const activeProvider = await getActivePaymentProvider();
    const activeProviderName = await getActiveProviderName();

    const originBase =
      requestOrigin ||
      process.env.NEXTAUTH_URL ||
      'https://buildairesume.com';

    const successUrl = constructSuccessUrl(
      returnUrl || `${originBase}/dashboard?tab=billing`,
      { success: 'true' },
      originBase,
      activeProviderName === 'stripe' ? { session_id: '{CHECKOUT_SESSION_ID}' } : undefined
    );

    const cancelUrl = constructSuccessUrl(
      returnUrl || `${originBase}/dashboard/settings?tab=billing`,
      { cancelled: 'true' },
      originBase
    );

    const result = await activeProvider.createCheckoutSession({
      planKey,
      billingCycle: interval as any,
      userId: user._id.toString(),
      userEmail: billingDetails?.email || user.email,
      userName: billingDetails?.name || `${user.firstName || ''} ${user.lastName || ''}`.trim(),
      successUrl,
      cancelUrl,
      couponCode: couponDiscount?.code,
      metadata: {
        planId: String(plan._id || plan.key),
        region: detectRegion(countryCode),
        billingCountry: countryCode,
        prorationCreditApplied: prorationCredit.toString(),
        transitionType: transition.type,
      },
    });

    if (!result.success || !result.url) {
      throw new Error(result.error || 'Failed to create checkout session');
    }

    return NextResponse.json({
      provider: activeProviderName,
      redirect_url: result.url,
      url: result.url,
    });

  } catch (error) {
    console.error('Checkout Session error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Payment setup failed' },
      { status: 500 }
    );
  }
}

// Helper to construct absolute success/cancel URLs without percent-encoding Stripe template tokens
function constructSuccessUrl(
  base: string,
  params: Record<string, string>,
  fallbackOrigin = 'https://buildairesume.com',
  rawParams?: Record<string, string>
): string {
  try {
    const cleanFallback = fallbackOrigin.replace(/\/+$/, '');
    const isRelative = !base.startsWith('http://') && !base.startsWith('https://');
    const url = new URL(base, cleanFallback);

    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }

    let finalUrl = url.toString();
    if (isRelative && !finalUrl.startsWith('http')) {
      finalUrl = `${cleanFallback}${finalUrl.startsWith('/') ? '' : '/'}${finalUrl}`;
    }

    if (rawParams) {
      for (const [key, rawValue] of Object.entries(rawParams)) {
        const sep = finalUrl.includes('?') ? '&' : '?';
        finalUrl = `${finalUrl}${sep}${encodeURIComponent(key)}=${rawValue}`;
      }
    }

    return finalUrl;
  } catch (e) {
    const separator = base.includes('?') ? '&' : '?';
    const queryStr = Object.entries(params)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    let result = `${base}${separator}${queryStr}`;
    if (rawParams) {
      for (const [k, v] of Object.entries(rawParams)) {
        result += `&${encodeURIComponent(k)}=${v}`;
      }
    }
    return result;
  }
}
