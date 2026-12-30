import assert from 'node:assert/strict';
import {
  evaluateExtensionAiQuota,
  resolveExtensionAiMonthlyUsage,
  resolveExtensionPlanEligibility,
} from '../src/lib/jobs/extensionPlanStatus';
import { sanitizeAnswerBank } from '../src/lib/jobs/extensionProfileSync';
import {
  mergeAnswerBankEntries,
  mergeScreeningAnswerRecords,
  normalizeAnswerBankArray,
} from '../src/lib/jobs/extensionAnswerBank';
import {
  normalizeExtensionQuestions,
  normalizeJobContext,
  parseAndNormalizeAnswers,
} from '../src/lib/jobs/extensionAnswerQuestions';
import { isAllowedExtensionOrigin } from '../src/lib/utils/cors-helpers';

async function main() {
  const now = new Date('2026-12-30T12:00:00.000Z');
  const future = new Date('2027-01-30T12:00:00.000Z');
  const past = new Date('2026-11-30T12:00:00.000Z');

  // 1. Plan eligibility tests
  assert.equal(
    resolveExtensionPlanEligibility({ currentPlanKey: 'free', subscription: { planKey: 'free', status: 'inactive' } }, now).isPaidAiPlan,
    false,
    'free plan must not allow AI question answering'
  );

  assert.equal(
    resolveExtensionPlanEligibility(
      { currentPlanKey: 'starter_monthly', subscription: { planKey: 'starter_monthly', status: 'active', currentPeriodEnd: future } },
      now
    ).isPaidAiPlan,
    false,
    'starter_monthly ($0 tier) must not allow AI question answering'
  );

  const starterYearly = resolveExtensionPlanEligibility(
    { currentPlanKey: 'starter_yearly', subscription: { planKey: 'starter_yearly', status: 'active', interval: 'yearly', currentPeriodEnd: future } },
    now
  );
  assert.equal(starterYearly.isPaidAiPlan, true, 'active starter_yearly must allow AI question answering');
  assert.equal(starterYearly.planKey, 'starter_yearly');

  const focusedMonthly = resolveExtensionPlanEligibility(
    { currentPlanKey: 'focused_monthly', subscription: { planKey: 'focused_monthly', status: 'active', interval: 'monthly', currentPeriodEnd: future } },
    now
  );
  assert.equal(focusedMonthly.isPaidAiPlan, true, 'active focused_monthly must allow AI question answering');

  const focusedYearly = resolveExtensionPlanEligibility(
    { currentPlanKey: 'focused_yearly', subscription: { planKey: 'focused_yearly', status: 'trialing', interval: 'yearly', currentPeriodEnd: future } },
    now
  );
  assert.equal(focusedYearly.isPaidAiPlan, true, 'trialing focused_yearly must allow AI question answering');

  const expiredSub = resolveExtensionPlanEligibility(
    { currentPlanKey: 'focused_yearly', subscription: { planKey: 'focused_yearly', status: 'active', currentPeriodEnd: past, autoRenew: false } },
    now
  );
  assert.equal(expiredSub.isPaidAiPlan, false, 'expired subscription past period end without autoRenew must be denied');
  assert.equal(expiredSub.status, 'expired');

  const canceledActive = resolveExtensionPlanEligibility(
    { currentPlanKey: 'focused_monthly', subscription: { planKey: 'focused_monthly', status: 'cancelled', currentPeriodEnd: future } },
    now
  );
  assert.equal(canceledActive.isPaidAiPlan, true, 'canceled subscription within remaining paid period keeps access');

  const canceledPast = resolveExtensionPlanEligibility(
    { currentPlanKey: 'focused_monthly', subscription: { planKey: 'focused_monthly', status: 'cancelled', currentPeriodEnd: past } },
    now
  );
  assert.equal(canceledPast.isPaidAiPlan, false, 'canceled subscription past period end must be denied');

  const inactivePaid = resolveExtensionPlanEligibility(
    { currentPlanKey: 'starter_yearly', subscription: { planKey: 'starter_yearly', status: 'inactive' } },
    now
  );
  assert.equal(inactivePaid.isPaidAiPlan, false, 'inactive starter_yearly subscription must be denied');

  const adminUser = resolveExtensionPlanEligibility({ role: 'admin', currentPlanKey: 'free' }, now);
  assert.equal(adminUser.isPaidAiPlan, true, 'admin must be eligible');

  // 1b. Quota evaluation checks
  const freeQuota = evaluateExtensionAiQuota(
    resolveExtensionPlanEligibility({ currentPlanKey: 'free' }, now),
    0,
    10
  );
  assert.equal(freeQuota.aiAllowed, false);
  assert.equal(freeQuota.limit, 0);
  assert.ok(freeQuota.denialReason?.includes('Starter Yearly or Focused'));

  const unlimitedQuota = evaluateExtensionAiQuota(starterYearly, 42, -1);
  assert.equal(unlimitedQuota.aiAllowed, true);
  assert.equal(unlimitedQuota.limit, -1);
  assert.equal(unlimitedQuota.remaining, -1);

  const finiteRemaining = evaluateExtensionAiQuota(starterYearly, 4, 10);
  assert.equal(finiteRemaining.aiAllowed, true);
  assert.equal(finiteRemaining.remaining, 6);

  const finiteExhausted = evaluateExtensionAiQuota(starterYearly, 10, 10);
  assert.equal(finiteExhausted.aiAllowed, false);
  assert.equal(finiteExhausted.remaining, 0);
  assert.ok(finiteExhausted.denialReason?.includes('10/10'));

  // 2. Monthly AI usage reset checks
  const resetElapsed = resolveExtensionAiMonthlyUsage(
    { extensionAiUsage: { monthlyCount: 15, totalCount: 40, resetAt: past } },
    now
  );
  assert.equal(resetElapsed.monthlyCount, 0, 'monthlyCount resets to 0 after resetAt passes');
  assert.equal(resetElapsed.totalCount, 40, 'totalCount is preserved across resets');

  const activeWindow = resolveExtensionAiMonthlyUsage(
    { extensionAiUsage: { monthlyCount: 7, totalCount: 40, resetAt: future } },
    now
  );
  assert.equal(activeWindow.monthlyCount, 7);

  // 3. Answer bank normalization, merging, and sanitization
  const maliciousPayload = JSON.parse('{"__proto__":{"polluted":true},"work_auth":"  Yes  ","nested":{"constructor":"bad","ok":true}}');
  const sanitizedDict = sanitizeAnswerBank(maliciousPayload);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitizedDict, '__proto__'), false);
  assert.equal(sanitizedDict.work_auth, 'Yes');
  assert.equal(sanitizedDict.nested.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitizedDict.nested, 'constructor'), false);
  assert.equal(({} as any).polluted, undefined);

  const fromDict = normalizeAnswerBankArray({ 'Are you authorized to work?': ' Yes ' });
  assert.deepEqual(fromDict, [{ question: 'Are you authorized to work?', answer: 'Yes', source: 'manual' }]);

  const fromArray = normalizeAnswerBankArray([
    { id: 'q1', question: ' Why this role? ', answer: ' Great fit ', source: 'ai' },
    { id: 'q1_dup', question: 'why this role?', answer: 'Updated fit', source: 'copied' },
  ]);
  assert.equal(fromArray.length, 1);
  assert.equal(fromArray[0].answer, 'Updated fit');
  assert.equal(fromArray[0].source, 'copied');

  const mergedBank = mergeAnswerBankEntries(fromDict, [
    { question: 'Notice period?', answer: '30 days', source: 'auto_apply' },
  ]);
  assert.equal(mergedBank.length, 2);

  const mergedAppAnswers = mergeScreeningAnswerRecords(
    [{ question: 'Notice period?', answer: '30 days', source: 'auto_apply' }],
    [
      { question: 'Notice period?', answer: '30 days', source: 'copied', copiedAt: now },
      { question: 'Why us?', answer: 'Strong alignment', source: 'ai', confidence: 0.9 },
    ]
  );
  assert.equal(mergedAppAnswers.length, 2);
  assert.equal(mergedAppAnswers[0].source, 'copied');
  assert.ok(mergedAppAnswers[0].copiedAt instanceof Date);

  // 4. Question normalization (including `kind` and `jobContext`) & AI response parsing
  const questions = normalizeExtensionQuestions([
    {
      fieldId: 'auth_q',
      label: 'Are you authorized to work in the US?',
      kind: 'select',
      required: true,
      options: [
        { value: 'yes_auth', label: 'Yes' },
        { value: 'no_auth', label: 'No' },
      ],
    },
    {
      id: 'why_q',
      question: 'Why do you want to work here?',
      fieldType: 'textarea',
      maxLength: 40,
    },
    {
      fieldId: 'missing_q',
      label: 'Security clearance number',
    },
  ]);

  assert.equal(questions.length, 3);
  assert.equal(questions[0].type, 'select');
  assert.equal(questions[1].fieldId, 'why_q');

  const jobCtx = normalizeJobContext({
    jobContext: {
      title: 'Senior Engineer',
      company: 'Acme Corp',
      location: 'Remote',
      description: 'Build reliable APIs',
      url: 'https://boards.greenhouse.io/acme/jobs/123',
    },
  });
  assert.equal(jobCtx.title, 'Senior Engineer');
  assert.equal(jobCtx.company, 'Acme Corp');
  assert.equal(jobCtx.location, 'Remote');
  assert.equal(jobCtx.url, 'https://boards.greenhouse.io/acme/jobs/123');

  const rawAiJson = `\`\`\`json
  {
    "answers": [
      { "fieldId": "auth_q", "answer": "yes", "confidence": 1.4 },
      { "fieldId": "why_q", "answer": "I have built distributed systems at scale for Acme Corp and love the mission.", "confidence": 0.91 }
    ]
  }
  \`\`\``;

  const parsed = parseAndNormalizeAnswers(rawAiJson, questions);
  assert.ok(parsed);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0], {
    fieldId: 'auth_q',
    answer: 'yes_auth',
    source: 'ai',
    confidence: 1,
  });
  assert.equal(parsed[1].source, 'ai');
  assert.ok(parsed[1].answer.length <= 40, 'maxLength enforced');
  assert.equal(parsed[1].confidence, 0.91);
  assert.deepEqual(parsed[2], {
    fieldId: 'missing_q',
    answer: '',
    source: 'ai',
    confidence: 0,
  });

  // 5. Extension CORS origin check
  assert.equal(isAllowedExtensionOrigin('chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef'), true);
  assert.equal(isAllowedExtensionOrigin('https://evil.example.com'), false);

  console.log('ALL_EXTENSION_ENDPOINT_CHECKS_PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
