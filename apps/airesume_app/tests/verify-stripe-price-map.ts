import assert from 'node:assert/strict';
import {
  detectRegion,
  resolveStripePrice,
  resolvePriceToPlan,
  type PlanKey,
  type BillingInterval,
} from '../src/lib/billing/stripe-price-map';

assert.equal(detectRegion('IN'), 'IN');
assert.equal(detectRegion('in'), 'IN');
assert.equal(detectRegion('INDIA'), 'IN');
assert.equal(detectRegion('GB'), 'ROW');
assert.equal(detectRegion('US'), 'ROW');
assert.equal(detectRegion('ROW'), 'ROW');
assert.equal(detectRegion(undefined), 'ROW');

for (const plan of ['starter', 'focused'] as PlanKey[]) {
  for (const interval of ['monthly', 'yearly'] as BillingInterval[]) {
    for (const regionOrCountry of ['IN', 'ROW', 'GB', 'US']) {
      const entry = resolveStripePrice(plan, interval, regionOrCountry);
      assert.ok(entry, `Expected price for ${plan} ${interval} ${regionOrCountry}`);
      assert.ok(entry.priceId.startsWith('price_'));
      const reversed = resolvePriceToPlan(entry.priceId);
      assert.deepEqual(reversed, { plan, interval });
    }
  }
}

assert.equal(resolveStripePrice('free', 'monthly', 'GB'), null);
assert.equal(resolveStripePrice('focused', 'yearly', 'GB')?.currency, 'usd');
assert.equal(resolveStripePrice('focused', 'yearly', 'IN')?.currency, 'inr');

console.log('verify-stripe-price-map: all checks passed');
