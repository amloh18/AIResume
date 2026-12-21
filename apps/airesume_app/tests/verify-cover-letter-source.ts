/**
 * Cover letter single-source wiring checks — run with `npm run verify:cover-letter-source`.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every defect in this subsystem had the same shape: the mechanism existed and nothing called it.
 *
 *   - `JobApplication.cvId` / `.coverLetterId` were on the schema; 0 of 48 applications had them set.
 *   - `atsPlaywrightService` accepted `coverLetterPdf`; nothing ever passed it.
 *   - `ApplicationJourney.coverLetterId` recorded the letter; the editor never read it, so editing a
 *     journey letter created a duplicate.
 *   - The journey sidebar had its own generation path that bypassed the server generator.
 *
 * None of those would have failed a type-check, a build, or a normal test — the code was valid, it
 * just was not wired. So this asserts the wiring itself.
 *
 * This is deliberately a source-level guard, not a behaviour test. Behaviour for the renderer is
 * covered by `verify:cover-letter-attachment`; the write paths here need a database and a browser,
 * which is not what this test is for. It fails loudly if someone reintroduces a second pipeline.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let checks = 0;
const ok = (label: string) => {
  checks += 1;
  console.log(`  ok  ${label}`);
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

// ---------------------------------------------------------------------------
// 1. The journey sidebar must generate through the server generator.
//
// It used to fetch the CV and job itself, POST to /api/ai/cover-letter-generate,
// save the text via /api/cover-letters and then link it by hand — a second
// pipeline with a different prompt, no cvId, and three independent failure points.
// ---------------------------------------------------------------------------
{
  const source = read('src/components/dashboard/JourneyTimelineCard.tsx');

  assert.ok(
    source.includes('/api/journey-documents/create'),
    'the journey sidebar must generate documents through /api/journey-documents/create'
  );
  assert.ok(
    !source.includes("'/api/ai/cover-letter-generate'"),
    'the journey sidebar must not run its own cover letter generation pipeline'
  );
  ok('journey sidebar generates through the single server-side generator');
}

// ---------------------------------------------------------------------------
// 2. The editor must adopt the journey's letter instead of creating another.
// ---------------------------------------------------------------------------
{
  const source = read('src/components/resume-enhancer/ResumeEnhancerContainer.tsx');

  assert.ok(
    source.includes('/api/application-journey/'),
    'the editor must look up the journey to find its existing cover letter'
  );
  assert.ok(
    /journeyClId|journey\?\.coverLetterId|journey\.coverLetterId/.test(source),
    'the editor must read coverLetterId off the journey'
  );
  ok('editor adopts the journey cover letter id rather than duplicating it');
}

// ---------------------------------------------------------------------------
// 3. The download route must use the shared renderer.
//
// Two copies drift: the candidate downloads one letter and the employer receives
// another.
// ---------------------------------------------------------------------------
{
  const route = read('src/app/api/cover-letters/[id]/download/route.ts');

  assert.ok(
    route.includes('renderCoverLetterPdf'),
    'the download route must use the shared renderer'
  );
  assert.ok(
    !route.includes('async function generateCoverLetterPDF'),
    'the download route must not keep a private PDF implementation'
  );
  ok('download route and automation share a single renderer');
}

console.log(`\nverify-cover-letter-source: ${checks} checks passed`);
