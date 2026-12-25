import Stripe from 'stripe';
import {
  getStripeLookupKey,
  type BillingInterval,
  type PlanKey,
  type Region,
} from '@/lib/billing/stripe-price-map';

export interface StripePriceEntry {
  priceId: string;
  lookupKey?: string;
  amount: number;
  currency: string;
  display?: string;
  interval: BillingInterval;
}

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  starter: 'Starter',
  focused: 'Focused',
};

const INTERVAL_LABELS: Record<BillingInterval, string> = {
  monthly: 'Monthly',
  yearly: 'Yearly',
};

// Cache verified/resolved Stripe Price IDs per account/lookup key so repeated
// checkouts avoid extra Stripe API roundtrips while still isolating keys if
// credentials change at runtime.
const resolvedPriceCache = new Map<string, { priceId: string; expiresAt: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000;

function isMissingStripeResource(err: unknown): boolean {
  const e = err as { code?: string; statusCode?: number; message?: string } | null;
  if (!e) return false;
  return (
    e.code === 'resource_missing' ||
    e.statusCode === 404 ||
    /no such price/i.test(e.message || '') ||
    /no such product/i.test(e.message || '')
  );
}

/**
 * Resolve a valid, active Stripe Price ID in the currently configured Stripe account.
 *
 * 1. Verifies the configured `priceEntry.priceId` exists and is active.
 * 2. If missing, searches by canonical `lookup_key` (USD: starter_monthly/..., INR: *_inr, GBP: *_gbp).
 * 3. Next searches active prices on the account matching currency + amount + recurring interval (excluding £0.00/week).
 * 4. Otherwise creates the Product + Price (with `lookup_key`) on demand.
 */
export async function resolveOrCreateStripePriceId(
  stripe: Stripe,
  params: {
    plan: PlanKey;
    interval: BillingInterval;
    region: Region;
    priceEntry: StripePriceEntry;
  }
): Promise<string> {
  const { plan, interval, region, priceEntry } = params;
  const canonicalPlanKey = `${plan}_${interval}`;
  const lookupKey = priceEntry.lookupKey || getStripeLookupKey(plan, interval, region);
  const expectedRecurringInterval = interval === 'yearly' ? 'year' : 'month';
  const cacheKey = `${lookupKey}:${priceEntry.priceId}:${priceEntry.amount}:${priceEntry.currency}`;

  const cached = resolvedPriceCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.priceId;
  }

  // 1. Check configured Price ID first
  if (priceEntry.priceId) {
    try {
      const existing = await stripe.prices.retrieve(priceEntry.priceId);
      if (
        existing &&
        existing.active &&
        existing.currency.toLowerCase() === priceEntry.currency.toLowerCase() &&
        (typeof existing.unit_amount === 'number' ? existing.unit_amount > 0 : true)
      ) {
        resolvedPriceCache.set(cacheKey, {
          priceId: existing.id,
          expiresAt: Date.now() + CACHE_TTL_MS,
        });
        return existing.id;
      }
    } catch (err) {
      if (!isMissingStripeResource(err)) {
        console.warn('[Stripe] Price retrieve warning:', (err as Error)?.message);
      }
    }
  }

  // 2. Check existing active price by canonical lookup_key (preferring the target currency from Stripe Products)
  try {
    const listed = await stripe.prices.list({
      lookup_keys: [lookupKey],
      active: true,
      limit: 5,
    });
    const currencyMatches = listed.data.filter(
      (p) =>
        p.active &&
        p.currency.toLowerCase() === priceEntry.currency.toLowerCase() &&
        p.recurring?.interval === expectedRecurringInterval &&
        typeof p.unit_amount === 'number' &&
        p.unit_amount > 0
    );
    const matched =
      currencyMatches.find((p) => p.unit_amount === priceEntry.amount) ||
      currencyMatches[0];
    if (matched) {
      resolvedPriceCache.set(cacheKey, {
        priceId: matched.id,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      return matched.id;
    }
  } catch (err) {
    console.warn('[Stripe] Price list lookup warning:', (err as Error)?.message);
  }

  // 3. Check existing active prices matching exact currency + amount + interval (ignoring £0/week)
  try {
    const activePrices = await stripe.prices.list({
      active: true,
      currency: priceEntry.currency.toLowerCase(),
      type: 'recurring',
      limit: 50,
    });
    const matchedByAmount = activePrices.data.find(
      (p) =>
        p.active &&
        p.unit_amount === priceEntry.amount &&
        p.unit_amount !== null &&
        p.unit_amount > 0 &&
        p.recurring?.interval === expectedRecurringInterval
    );
    if (matchedByAmount) {
      resolvedPriceCache.set(cacheKey, {
        priceId: matchedByAmount.id,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      return matchedByAmount.id;
    }
  } catch (err) {
    console.warn('[Stripe] Active price scan warning:', (err as Error)?.message);
  }

  // 3. Ensure Product exists and create active Price in the current Stripe account
  const productName = `BuildAIResume ${PLAN_LABELS[plan]} (${INTERVAL_LABELS[interval]})`;
  let productId: string | undefined;

  try {
    const products = await stripe.products.list({ active: true, limit: 50 });
    const existingProduct = products.data.find(
      (prod) => prod.metadata?.planKey === canonicalPlanKey || prod.name === productName
    );
    if (existingProduct) {
      productId = existingProduct.id;
    }
  } catch {
    // Proceed to product creation
  }

  if (!productId) {
    const createdProduct = await stripe.products.create({
      name: productName,
      description: `BuildAIResume ${PLAN_LABELS[plan]} ${INTERVAL_LABELS[interval]} subscription`,
      metadata: {
        planKey: canonicalPlanKey,
        plan,
        interval,
      },
    });
    productId = createdProduct.id;
  }

  const createdPrice = await stripe.prices.create({
    product: productId,
    currency: priceEntry.currency.toLowerCase(),
    unit_amount: priceEntry.amount,
    recurring: {
      interval: interval === 'yearly' ? 'year' : 'month',
    },
    lookup_key: lookupKey,
    transfer_lookup_key: true,
    metadata: {
      planKey: canonicalPlanKey,
      plan,
      interval,
      region,
    },
  });

  resolvedPriceCache.set(cacheKey, {
    priceId: createdPrice.id,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return createdPrice.id;
}

/**
 * Build a Stripe Checkout line item that never fails with `No such price`.
 */
export async function buildStripeCheckoutLineItem(
  stripe: Stripe,
  params: {
    plan: PlanKey;
    interval: BillingInterval;
    region: Region;
    priceEntry: StripePriceEntry;
  }
): Promise<Stripe.Checkout.SessionCreateParams.LineItem> {
  try {
    const priceId = await resolveOrCreateStripePriceId(stripe, params);
    return { price: priceId, quantity: 1 };
  } catch (err) {
    console.warn(
      '[Stripe] Falling back to inline price_data for checkout session:',
      (err as Error)?.message
    );
    const { plan, interval, region, priceEntry } = params;
    return {
      price_data: {
        currency: priceEntry.currency.toLowerCase(),
        product_data: {
          name: `BuildAIResume ${PLAN_LABELS[plan]} (${INTERVAL_LABELS[interval]})`,
          metadata: {
            planKey: `${plan}_${interval}`,
            plan,
            interval,
            region,
          },
        },
        unit_amount: priceEntry.amount,
        recurring: {
          interval: interval === 'yearly' ? 'year' : 'month',
        },
      },
      quantity: 1,
    };
  }
}
