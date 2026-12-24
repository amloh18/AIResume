import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveAppliedStageDate,
  AUTO_ARCHIVE_AFTER_DAYS,
} from '../src/lib/services/autoArchiveAppliedJobsService';
import {
  resolveOrCreateStripePriceId,
  buildStripeCheckoutLineItem,
} from '../src/lib/payment/stripe-price-resolver';
import {
  detectRegion,
  getStripeLookupKey,
  resolveStripePrice,
  resolvePriceToPlan,
} from '../src/lib/billing/stripe-price-map';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL ${name}:`, err);
  }
}

async function run() {
  const now = new Date('2026-12-24T00:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;
  const cutoff = new Date(now.getTime() - AUTO_ARCHIVE_AFTER_DAYS * dayMs);

  await test('resolveAppliedStageDate prefers explicit appliedAt over updatedAt', () => {
    const applied = new Date(now.getTime() - 31 * dayMs);
    const updated = new Date(now.getTime() - 2 * dayMs);
    const resolved = resolveAppliedStageDate({ appliedAt: applied, updatedAt: updated });
    assert.equal(resolved?.toISOString(), applied.toISOString());
    assert.ok(resolved!.getTime() <= cutoff.getTime());
  });

  await test('resolveAppliedStageDate falls back to latest statusHistory applied entry', () => {
    const appliedEntryDate = new Date(now.getTime() - 30 * dayMs);
    const resolved = resolveAppliedStageDate({
      statusHistory: [
        { status: 'created', changedAt: new Date(now.getTime() - 40 * dayMs) },
        { status: 'applied', changedAt: appliedEntryDate },
      ],
      updatedAt: new Date(now.getTime() - 1 * dayMs),
    });
    assert.equal(resolved?.toISOString(), appliedEntryDate.toISOString());
    assert.ok(resolved!.getTime() <= cutoff.getTime());
  });

  await test('resolveAppliedStageDate does not mark 29-day applied job as stale', () => {
    const recent = new Date(now.getTime() - 29 * dayMs);
    const resolved = resolveAppliedStageDate({ appliedAt: recent });
    assert.ok(resolved!.getTime() > cutoff.getTime());
  });

  await test('resolveOrCreateStripePriceId uses active configured priceId when present', async () => {
    const mockStripe: any = {
      prices: {
        retrieve: async (id: string) => ({ id, active: true, currency: 'usd' }),
        list: async () => ({ data: [] }),
        create: async () => {
          throw new Error('should not create');
        },
      },
      products: { list: async () => ({ data: [] }), create: async () => ({ id: 'prod_1' }) },
    };
    const id = await resolveOrCreateStripePriceId(mockStripe, {
      plan: 'focused',
      interval: 'yearly',
      region: 'ROW',
      priceEntry: {
        priceId: 'price_existing_ok',
        amount: 7999,
        currency: 'USD',
        display: '$79.99/yr',
        interval: 'yearly',
      },
    });
    assert.equal(id, 'price_existing_ok');
  });

  await test('resolveOrCreateStripePriceId recovers from No such price by creating product+price', async () => {
    let createdProduct = false;
    let createdPrice = false;
    const mockStripe: any = {
      prices: {
        retrieve: async () => {
          const err: any = new Error("No such price: 'price_1UHKPpBNLqQlVWbOv3maW8Xg'");
          err.code = 'resource_missing';
          throw err;
        },
        list: async () => ({ data: [] }),
        create: async (payload: any) => {
          createdPrice = true;
          assert.equal(payload.currency, 'usd');
          assert.equal(payload.unit_amount, 7999);
          assert.equal(payload.recurring.interval, 'year');
          assert.equal(payload.lookup_key, 'focused_yearly');
          return { id: 'price_created_live' };
        },
      },
      products: {
        list: async () => ({ data: [] }),
        create: async () => {
          createdProduct = true;
          return { id: 'prod_created' };
        },
      },
    };
    const id = await resolveOrCreateStripePriceId(mockStripe, {
      plan: 'focused',
      interval: 'yearly',
      region: 'ROW',
      priceEntry: {
        priceId: 'price_1UHKPpBNLqQlVWbOv3maW8Xg',
        lookupKey: 'focused_yearly',
        amount: 7999,
        currency: 'USD',
        display: '$79.99/yr',
        interval: 'yearly',
      },
    });
    assert.equal(createdProduct, true);
    assert.equal(createdPrice, true);
    assert.equal(id, 'price_created_live');
  });

  await test('detectRegion maps India to IN, UK/Europe to UK_EU, rest to ROW', () => {
    assert.equal(detectRegion('IN'), 'IN');
    assert.equal(detectRegion('India'), 'IN');
    for (const euro of ['GB', 'UK', 'DE', 'FR', 'IT', 'ES', 'NL', 'IE', 'SE', 'PL', 'CH', 'EU']) {
      assert.equal(detectRegion(euro), 'UK_EU', `Expected ${euro} -> UK_EU`);
    }
    for (const row of ['US', 'CA', 'AU', 'SG', 'JP', undefined]) {
      assert.equal(detectRegion(row), 'ROW', `Expected ${row} -> ROW`);
    }
  });

  await test('STRIPE_PRICE_MAP matches screenshot IDs and lookup keys (GBP/INR/USD, ignoring £0.00)', () => {
    const expected = [
      // India (_inr)
      ['IN', 'starter', 'monthly', 'price_1UHr1WBlxYua9Ou2tegB9B4d', 'starter_monthly_inr', 'inr', 19900],
      ['IN', 'starter', 'yearly', 'price_1UHr1VBlxYua9Ou2vEoiYEEa', 'starter_yearly_inr', 'inr', 149900],
      ['IN', 'focused', 'monthly', 'price_1UHr1UBlxYua9Ou29drWNu77', 'focused_monthly_inr', 'inr', 49900],
      ['IN', 'focused', 'yearly', 'price_1UHr1SBlxYua9Ou2xBPbXHCR', 'focused_yearly_inr', 'inr', 399900],
      // UK & Europe (_gbp)
      ['UK_EU', 'starter', 'monthly', 'price_1UqD2YBlxYua9Ou2sW4je7ZL', 'starter_monthly_gbp', 'gbp', 499],
      ['UK_EU', 'starter', 'yearly', 'price_1UqD2YBlxYua9Ou2Ccu64jn5', 'starter_yearly_gbp', 'gbp', 1999],
      ['UK_EU', 'focused', 'monthly', 'price_1UqD2YBlxYua9Ou2TBYHJIsD', 'focused_monthly_gbp', 'gbp', 999],
      ['UK_EU', 'focused', 'yearly', 'price_1UqD2YBlxYua9Ou2C8dQso5n', 'focused_yearly_gbp', 'gbp', 7999],
      // Rest of World (USD base)
      ['ROW', 'starter', 'monthly', 'price_1UHr1XBlxYua9Ou2HwASPfEV', 'starter_monthly', 'usd', 499],
      ['ROW', 'starter', 'yearly', 'price_1UHr1WBlxYua9Ou2vvGXusAD', 'starter_yearly', 'usd', 1999],
      ['ROW', 'focused', 'monthly', 'price_1UHr1UBlxYua9Ou2Y2kkbIVa', 'focused_monthly', 'usd', 999],
      ['ROW', 'focused', 'yearly', 'price_1UHr1TBlxYua9Ou2YNJ4bjfO', 'focused_yearly', 'usd', 7999],
    ] as const;

    for (const [region, plan, interval, priceId, lookupKey, currency, amount] of expected) {
      const resolved = resolveStripePrice(plan, interval, region);
      assert.ok(resolved, `Missing price for ${region} ${plan} ${interval}`);
      assert.equal(resolved.priceId, priceId);
      assert.equal(resolved.lookupKey, lookupKey);
      assert.equal(resolved.currency, currency);
      assert.equal(resolved.amount, amount);
      assert.equal(getStripeLookupKey(plan, interval, region), lookupKey);
      assert.deepEqual(resolvePriceToPlan(priceId), { plan, interval });
      assert.deepEqual(resolvePriceToPlan(lookupKey), { plan, interval });
    }
    // Ignored GBP £0.00/week plan must not map
    assert.equal(resolvePriceToPlan('price_1UqD62BlxYua9Ou2b9pL0qX9'), null);
  });

  await test('Comms and Settings UI do not expose internal Stalwart address or label', () => {
    const settingsSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/app/dashboard/settings/page.tsx'),
      'utf8'
    );
    const commsSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/dashboard/jobs/CommsPanel.tsx'),
      'utf8'
    );
    const sidebarCommsSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/dashboard/jobs/JobSidebarCommsTab.tsx'),
      'utf8'
    );
    assert.ok(settingsSrc.includes("emailSyncProvider?.toLowerCase() === 'stalwart'"));
    assert.ok(!commsSrc.includes('Suggested address:'));
    assert.ok(!/^\s*\{assignedEmail\}\s*$/m.test(commsSrc));
    assert.ok(!/^\s*\{assignedEmail\}\s*$/m.test(sidebarCommsSrc));
    assert.ok(!commsSrc.includes('Application email created:'));
    assert.ok(!sidebarCommsSrc.includes('Application email created:'));
  });

  await test('buildStripeCheckoutLineItem falls back to inline price_data when Stripe API fails', async () => {
    const mockStripe: any = {
      prices: {
        retrieve: async () => {
          const err: any = new Error("No such price: 'price_1UHKP5BNLqQlVWbOboWThP4E'");
          err.code = 'resource_missing';
          throw err;
        },
        list: async () => ({ data: [] }),
        create: async () => {
          throw new Error('rate limit');
        },
      },
      products: {
        list: async () => ({ data: [] }),
        create: async () => {
          throw new Error('rate limit');
        },
      },
    };
    const lineItem = await buildStripeCheckoutLineItem(mockStripe, {
      plan: 'focused',
      interval: 'monthly',
      region: 'ROW',
      priceEntry: {
        priceId: 'price_1UHKP5BNLqQlVWbOboWThP4E',
        amount: 999,
        currency: 'USD',
        display: '$9.99/mo',
        interval: 'monthly',
      },
    });
    assert.ok('price_data' in lineItem && lineItem.price_data);
    assert.equal(lineItem.price_data.unit_amount, 999);
    assert.equal(lineItem.price_data.currency, 'usd');
    assert.equal(lineItem.price_data.recurring?.interval, 'month');
  });

  await test('UniversalPaymentModal dimensions increased by 10%', () => {
    const modalSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/payment/UniversalPaymentModal.tsx'),
      'utf8'
    );
    assert.ok(modalSrc.includes('sm:h-[min(748px,94vh)]'));
    assert.ok(modalSrc.includes('sm:max-w-[min(1144px,95vw)]'));
  });

  await test('consumeForApplication is wired in journeyDocumentService and auto-apply', () => {
    const journeySrc = fs.readFileSync(
      path.join(process.cwd(), 'src/lib/services/journeyDocumentService.ts'),
      'utf8'
    );
    const autoApplySrc = fs.readFileSync(
      path.join(process.cwd(), 'src/app/api/jobs/auto-apply/route.ts'),
      'utf8'
    );
    assert.ok(journeySrc.includes('AutoApplyQuotaService.consumeForApplication'));
    assert.ok(autoApplySrc.includes('AutoApplyQuotaService.consumeForApplication'));
  });

  await test('JobsDashboard honors tab=comms even when jobId param is present', () => {
    const dashSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/dashboard/JobsDashboard.tsx'),
      'utf8'
    );
    assert.ok(dashSrc.includes("const isCommsTab = tabParam === 'comms' || tabParam === 'communications';"));
    assert.ok(dashSrc.includes('if (isCommsTab) {'));
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void run();
