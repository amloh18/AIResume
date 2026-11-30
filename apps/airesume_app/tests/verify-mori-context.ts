/**
 * Mori chat context + response validation — run with `npm run verify:mori-context`.
 *
 * These are the pure decisions that made the chat feel like it ignored the
 * user: whether a pasted JD is recognised, whether a broad request is treated
 * as whole-CV instead of being turned into "which entry?", and whether a model
 * reply is usable or should be retried on the next provider.
 */
import assert from 'node:assert/strict';
import {
  extractJobDescriptionFromMessage,
  isCvEditRequest,
  isWholeCvRequest,
  parseMoriChatContent,
  resolveMoriEditTarget,
  validateMoriAiResponse,
} from '../src/lib/utils/mori-chat-response';
import { parseJsonObjectLoose } from '../src/lib/utils/json-extract';

let checks = 0;
const ok = (label: string) => {
  checks += 1;
  console.log(`  ok  ${label}`);
};

// ---------------------------------------------------------------------------
// 1. Pasted job description detection
// ---------------------------------------------------------------------------
{
  const pasted = `Job Description: Senior Product Designer at Acme

About the role
We are looking for a product designer to own our B2B onboarding experience.

Responsibilities
- Own end-to-end design for the onboarding squad
- Partner with engineering and product on discovery

Requirements
- 5+ years of product design experience with SaaS products
- Strong Figma and design systems experience
- Experience with user research and usability testing

Nice to have
- Experience in fintech
`;
  const detected = extractJobDescriptionFromMessage(`Please tailor my CV to this:\n\n${pasted}`);
  assert.ok(detected, 'a pasted JD should be detected');
  assert.match(detected!, /onboarding squad/);
  ok('a pasted JD with role/requirements markers is detected');

  const longInstruction = `I want you to rewrite the summary of my CV so it sounds more senior. `.repeat(6);
  assert.equal(extractJobDescriptionFromMessage(longInstruction), null);
  ok('a long instruction without JD markers is not mistaken for a JD');

  assert.equal(extractJobDescriptionFromMessage('Tailor my CV to the job.'), null);
  ok('a short request is not mistaken for a JD');
}

// ---------------------------------------------------------------------------
// 2. Whole-document scope
// ---------------------------------------------------------------------------
{
  assert.equal(isWholeCvRequest('Polish my entire CV — summary, experience, skills, and formatting'), true);
  assert.equal(isWholeCvRequest('Optimize my CV'), true);
  assert.equal(isWholeCvRequest('Tailor my CV to this job description'), true);
  assert.equal(isWholeCvRequest('Improve my summary'), false);
  ok('whole-CV requests are distinguished from a single-section request');
}

// ---------------------------------------------------------------------------
// 3. Ambiguity prompt must not swallow broad requests
// ---------------------------------------------------------------------------
{
  const cv = {
    basics: { summary: 'Old summary' },
    experience: [
      { id: 'w1', role: 'Designer', company: 'Acme' },
      { id: 'w2', role: 'Designer', company: 'Beta' },
    ],
    skills: [],
    languages: [],
  };

  const whole = resolveMoriEditTarget('Polish my entire CV — summary, experience, skills', cv);
  assert.equal(whole.status, 'resolved');
  assert.equal(whole.selection, null);
  ok('an explicit whole-CV request is sent to the model instead of asking "which one?"');

  const ambiguous = resolveMoriEditTarget('improve my work experience', cv);
  assert.equal(ambiguous.status, 'ask');
  ok('a genuinely ambiguous multi-entry edit still asks a grouped question');

  const focused = resolveMoriEditTarget('improve my summary', cv);
  assert.equal(focused.status, 'resolved');
  assert.equal(focused.status === 'resolved' && focused.selection?.path, 'basics.summary');
  ok('a named section still resolves to that section');
}

// ---------------------------------------------------------------------------
// 4. Model reply validation (drives provider fallback)
// ---------------------------------------------------------------------------
{
  const prose = 'Sure! I have improved your CV.';
  assert.notEqual(validateMoriAiResponse(prose, { expectsEdit: true }), true);
  ok('a prose reply is rejected for a structured request');

  const noop = JSON.stringify({ message: 'I updated your CV.', operations: [], patch: null });
  assert.notEqual(validateMoriAiResponse(noop, { expectsEdit: true }), true);
  ok('a valid JSON reply with no edits is rejected when an edit was requested');

  assert.equal(validateMoriAiResponse(noop, { expectsEdit: false }), true);
  ok('a conversational JSON reply is allowed for a question');

  const withOptions = JSON.stringify({
    message: 'Which section should I update?',
    options: [{ label: 'Summary', prompt: 'Update my summary' }],
    operations: [],
  });
  assert.equal(validateMoriAiResponse(withOptions, { expectsEdit: true }), true);
  ok('a clarifying question with options is accepted');

  const withOps = JSON.stringify({
    message: 'Updated the summary.',
    operations: [{ operation: 'update_field', sectionId: 'basics', field: 'summary', value: 'New' }],
  });
  assert.equal(validateMoriAiResponse(withOps, { expectsEdit: true }), true);
  ok('a reply with real operations is accepted');
}

// ---------------------------------------------------------------------------
// 5. Edit-intent detection
// ---------------------------------------------------------------------------
{
  assert.equal(isCvEditRequest('Tailor my CV to this JD'), true);
  assert.equal(isCvEditRequest('What does ATS mean?'), false);
  ok('edit intent is detected without treating every message as an edit');
}

// ---------------------------------------------------------------------------
// 6. JSON extraction tolerates the shapes local models actually produce
// ---------------------------------------------------------------------------
{
  const fenced = 'Here is the result:\n```json\n{"message":"ok","operations":[]}\n```\nHope that helps!';
  assert.deepEqual(parseJsonObjectLoose(fenced), { message: 'ok', operations: [] });
  ok('a fenced object with preamble and trailing prose is parsed');

  const twoObjects = '{"message":"first"}\n\n{"message":"second"}';
  assert.equal(parseJsonObjectLoose(twoObjects)?.message, 'first');
  ok('the first balanced object wins when the model emits two');

  assert.equal(parseJsonObjectLoose('not json at all'), null);
  ok('plain prose returns null instead of throwing');
}

// ---------------------------------------------------------------------------
// 7. Snaky local-model aliases still count as edits
// ---------------------------------------------------------------------------
{
  const aliased = JSON.stringify({
    message: 'Updated the summary.',
    edit_operations: [
      { operation: 'update_field', sectionId: 'basics', field: 'summary', value: 'New' },
    ],
  });
  assert.equal(validateMoriAiResponse(aliased, { expectsEdit: true }), true);
  ok('edit_operations is accepted as operations');

  const aliasedCv = JSON.stringify({
    message: 'Rewrote the document.',
    updated_cv: { basics: { summary: 'Tailored summary' } },
  });
  assert.equal(validateMoriAiResponse(aliasedCv, { expectsEdit: true }), true);
  ok('updated_cv is accepted as updatedCV');

  const parsed = parseMoriChatContent(aliasedCv);
  assert.equal(parsed.updatedCV?.basics?.summary, 'Tailored summary');
  ok('the alias survives parsing so the edit can be applied');
}

console.log(`\n${checks} checks passed`);
