/**
 * Verification tests for Profile CV intelligent import merge, analysis-to-canvas
 * section targeting, and Docs Grid/List / Editor UI contracts.
 * Run with: npx tsx tests/verify-editor-docs-polish.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  mergeImportedCVData,
  formatImportMergeMessage,
} from '../src/lib/utils/cv-import-merge';
import {
  normalizeCvSectionKey,
  resolveCvSectionTarget,
  getSectionDisplayLabel,
} from '../src/lib/utils/cv-analysis-section';
import { resolveDocumentCategory } from '../src/components/dashboard/DocumentTypeIcon';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..');
const read = (rel: string) => readFileSync(path.join(appRoot, rel), 'utf8');

let checks = 0;
const ok = (label: string) => {
  checks += 1;
  console.log(`  ok  ${label}`);
};

// 1. Profile CV Import Intelligent Merge
{
  const existing = {
    basics: {
      name: 'Alice Doe',
      label: 'Old Title',
      email: 'alice@example.com',
      phone: '111-222',
      summary: 'Original short summary',
      url: '',
      image: '',
      location: { address: '', postalCode: '', city: 'Dublin', countryCode: 'IE', region: '' },
      profiles: [{ network: 'GitHub', username: 'alice', url: 'https://github.com/alice' }],
    },
    work: [
      {
        name: 'Acme Corp',
        position: 'Senior Engineer',
        startDate: '2022-01',
        endDate: '',
        summary: 'Short blurb',
        url: '',
        highlights: ['Built APIs', 'Reduced latency by 25%'],
      },
    ],
    skills: [{ category: 'Backend', skills: ['Node.js', 'PostgreSQL'] }],
    education: [],
    projects: [],
    volunteer: [],
    awards: [],
    certificates: [],
    publications: [],
    languages: [{ language: 'English', fluency: 'Native' }],
    interests: [],
    references: [],
  };

  const imported = {
    basics: {
      name: 'Alice Doe',
      label: 'Staff Platform Engineer',
      email: '', // blank incoming must NOT erase existing email
      summary: 'Comprehensive new Staff Platform Engineer summary with distributed systems impact.',
      profiles: [
        { network: 'LinkedIn', username: 'alicedoe', url: 'https://linkedin.com/in/alicedoe' },
      ],
    },
    work: [
      {
        name: 'Acme Corp',
        position: 'Senior Engineer',
        endDate: '2025-02',
        summary: 'Led core API platform serving 4M daily users with zero-downtime migrations.',
        highlights: ['reduced latency by 25%', 'Scaled event pipeline to 50k msg/s'],
      },
      {
        name: 'Beta Labs',
        position: 'Software Engineer',
        startDate: '2019-06',
        endDate: '2021-12',
        highlights: ['Shipped billing engine'],
      },
    ],
    skills: [
      { category: 'Backend', skills: ['node.js', 'Redis', 'Kafka'] },
      { category: 'Cloud', skills: ['AWS', 'Kubernetes'] },
    ],
    certifications: [{ name: 'AWS Solutions Architect', issuer: 'Amazon', date: '2024' }],
  };

  const { merged, summary } = mergeImportedCVData(existing, imported);

  assert.equal(merged.basics.label, 'Staff Platform Engineer');
  assert.equal(merged.basics.email, 'alice@example.com');
  assert.equal(
    merged.basics.summary,
    'Comprehensive new Staff Platform Engineer summary with distributed systems impact.'
  );
  assert.equal(merged.basics.profiles.length, 2);
  assert.equal(merged.work.length, 2);
  assert.equal(merged.work[0].endDate, '2025-02');
  assert.equal(merged.work[0].highlights.length, 3); // deduplicated "Reduced latency by 25%" + appended new bullet
  assert.equal(merged.skills.length, 2);
  assert.deepEqual(merged.skills[0].skills, ['Node.js', 'PostgreSQL', 'Redis', 'Kafka']);
  assert.equal(merged.certificates.length, 1);
  assert.ok(summary.updatedBasics);
  assert.ok(summary.totalChanges > 0);
  assert.ok(formatImportMergeMessage(summary).includes('Imported & merged into Profile CV'));
  ok('mergeImportedCVData overwrites non-empty basics/summary and intelligently merges & deduplicates lists');
}

// 2. Analysis section resolution for canvas edge highlights & auto-scroll
{
  assert.equal(normalizeCvSectionKey('Professional Summary'), 'basics.summary');
  assert.equal(normalizeCvSectionKey('Experience'), 'experience');
  assert.equal(resolveCvSectionTarget({ title: 'Missing Kubernetes keyword in skills' }), 'skills');
  assert.equal(resolveCvSectionTarget({ title: 'Weak quantification rate across roles', detail: 'Add metrics to bullets' }), 'experience');
  assert.equal(resolveCvSectionTarget({ title: 'Education section missing GPA' }), 'education');
  assert.equal(resolveCvSectionTarget({ title: 'Missing professional summary statement' }), 'basics.summary');
  assert.equal(getSectionDisplayLabel('basics.summary'), 'Profile Summary');
  ok('cv-analysis-section maps analysis findings to canonical CV canvas sections');
}

// 3. UI & integration contracts
{
  assert.equal(resolveDocumentCategory('master'), 'master');
  assert.equal(resolveDocumentCategory('journey'), 'journey');
  assert.equal(resolveDocumentCategory('standalone'), 'standalone');
  assert.equal(resolveDocumentCategory(undefined), 'standalone');

  const uiPrefs = read('src/app/api/user/ui-preferences/route.ts');
  assert.ok(!uiPrefs.includes("'compact'"), 'ui-preferences route removes compact layout');

  const step1 = read('src/components/resume-enhancer/steps/Step1Dashboard.tsx');
  assert.ok(!step1.includes("viewLayout === 'compact'"), 'Step1Dashboard removes compact view checks');
  assert.ok(!step1.includes('Compact</button>'), 'Step1Dashboard removes Compact switcher button');
  assert.ok(!step1.includes('CornerDownRight'), 'Step1Dashboard list view no longer indents linked letters');
  assert.ok(!step1.includes("'Primary' :"), 'Step1Dashboard list view no longer labels master as Primary');
  assert.ok(step1.includes('DocumentTypeIcon'), 'Step1Dashboard uses color-coded DocumentTypeIcon');

  const rail = read('src/components/resume-enhancer/components/UtilityPanelRail.tsx');
  assert.ok(rail.includes('canImportProfileCv'), 'UtilityPanelRail supports Profile-only Import tile');
  assert.ok(rail.includes('data-panel-id={tab.id}'), 'UtilityPanelRail exposes panel ids for tour');

  const atsPanel = read('src/components/resume-enhancer/panels/ATSMeterPanel.tsx');
  assert.ok(!atsPanel.includes("setHoveredIcon('refresh')"), 'Refresh analysis icon no longer triggers legacy card tooltip');
  assert.ok(atsPanel.includes('ATSRadialGauge'), 'ATSMeterPanel uses redesigned ATSRadialGauge');
  assert.ok(atsPanel.includes('run-cv-analysis'), 'ATSMeterPanel listens for onboarding run-cv-analysis event');
  assert.ok(atsPanel.includes('dispatchAnalysisHighlight'), 'ATSMeterPanel dispatches canvas highlights on hover/scroll');

  const canvasEngine = read('src/components/cv-builder-pro/CVCanvasEngine.tsx');
  assert.ok(canvasEngine.includes('AnalysisHighlightOverlay'), 'CVCanvasEngine mounts AnalysisHighlightOverlay');

  ok('All Docs Grid/List, Profile Import, ATS Radial Meter, Hover Edges, and Onboarding Analysis contracts hold');
}

console.log(`\n${checks} checks passed`);
