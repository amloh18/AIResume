/**
 * Regression checks for:
 * 1. Mori AI sidebar background, smooth spring push, +10% width, h-14 header,
 *    py-2 pr-2 padding & rounded-2xl corners matching content area, distinct
 *    MoriSidebarTriggerIcon in topbar, custom MoriAssistantIcon in chat, inline
 *    "Mori is thinking", action tiles, horizontal carousels, DocumentPreviewSidebar,
 *    inline CV/Cover Letter editing, JD parsing, and file attachment upload.
 * 2. /api/ai/mori-assistant handles history threads, expired/deleted cleanup,
 *    coerceText company/title safety (no `.company.toLowerCase` crash), JD parsing,
 *    and CV/Cover Letter editing.
 * 3. Monitoring Sentry v10 guard (`typeof Sentry.startTransaction === 'function'`)
 *    so PDF downloads never fail with `startTransaction is not a function`.
 * 4. Designed Cover Letter PDF HTML rendering matching HeaderSnippets/CoverLetterLayoutEngine.
 * 5. Editor save stability: `isDeepEqual` handles undefined keys, `getCVWithTemplate`
 *    includes `id`/`type`, `CVCanvasEngine` skips destructive `loadTemplate` on reload,
 *    `Step3CV` sends `templateId`, and `ResumeEnhancerContainer` recomputes `hasUnsavedChanges`
 *    via `savedBaselineVersion`.
 *
 * Run with: `npx tsx tests/verify-mori-widgets-and-toasts.ts` from `apps/airesume_app`.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepEqual } from '../src/lib/resume-metrics';
import { buildCoverLetterHtml } from '../src/lib/services/coverLetterHtmlBuilder';

let checks = 0;
const ok = (label: string) => {
  checks += 1;
  console.log(`  ok  ${label}`);
};

const APP_ROOT = process.cwd();
const read = (...segments: string[]) => readFileSync(join(APP_ROOT, ...segments), 'utf8');

// ---------------------------------------------------------------------------
// 1. MoriCopilotSidebar styling, padding, rounded corners, widgets & animation
// ---------------------------------------------------------------------------
const moriSidebar = read('src', 'components', 'dashboard', 'MoriCopilotSidebar.tsx');
assert.ok(moriSidebar.includes('app-page-bg'), 'MoriCopilotSidebar must use app-page-bg');
assert.ok(!moriSidebar.includes('if (!isOpen) return null'), 'Sidebar must stay mounted for smooth close spring');
assert.ok(moriSidebar.includes('stiffness: 280') && moriSidebar.includes('damping: 32'), 'Sidebar must use editor push spring transition');
assert.ok(moriSidebar.includes('444') && moriSidebar.includes('414'), 'Sidebar must be widened by 10% (414/444px)');
assert.ok(moriSidebar.includes('h-14'), 'Sidebar header must match h-14 (56px) main header height');
assert.ok(moriSidebar.includes('py-2 pr-2') && moriSidebar.includes('rounded-2xl'), 'Sidebar must have top/right/bottom padding and rounded-2xl corners');
assert.ok(moriSidebar.includes('MoriAssistantIcon') && !moriSidebar.includes('Sparkles'), 'Must replace Sparkles with MoriAssistantIcon');
assert.ok(moriSidebar.includes('<MoriHorizontalCarousel'), 'Must render MoriHorizontalCarousel');
assert.ok(moriSidebar.includes('<DocumentPreviewSidebar'), 'Must reuse DocumentPreviewSidebar');
assert.ok(moriSidebar.includes('NEW_CHAT_ACTION_TILES'), 'Must show capability action tiles in New Chat');
assert.ok(moriSidebar.includes('/api/ai/mori-assistant/extract'), 'Must support file attachments extraction');
ok('MoriCopilotSidebar layout, spring, padding, rounded-2xl, carousels, preview & file upload verified');

const loadingInd = read('src', 'components', 'mori', 'MoriLoadingIndicator.tsx');
assert.ok(loadingInd.includes('Mori is thinking') && loadingInd.includes('inline-flex'), 'MoriLoadingIndicator must render inline "Mori is thinking"');
ok('MoriLoadingIndicator renders inline animated "Mori is thinking"');

// ---------------------------------------------------------------------------
// 2. Backend API safety & features + Dedicated JobParserSidebar removed
// ---------------------------------------------------------------------------
const moriApi = read('src', 'app', 'api', 'ai', 'mori-assistant', 'route.ts');
assert.ok(moriApi.includes('function coerceText'), 'mori-assistant route must coerce non-string job fields safely');
assert.ok(moriApi.includes('analyze_and_save_jd') && moriApi.includes('edit_cv') && moriApi.includes('edit_cover_letter'));
assert.ok(moriApi.includes('isCatalogJobExpired') && moriApi.includes('stripDeadLinksFromText'));
assert.ok(moriApi.includes('summarizeThreads'));
ok('/api/ai/mori-assistant safety, persistence, cleanup, JD analysis & CV/CL edits verified');

assert.ok(existsSync(join(APP_ROOT, 'src', 'app', 'api', 'ai', 'mori-assistant', 'extract', 'route.ts')));
assert.ok(!existsSync(join(APP_ROOT, 'src', 'components', 'dashboard', 'jobs', 'JobParserSidebar.tsx')));
ok('Attachment extract route exists and dedicated JobParserSidebar is removed');

// ---------------------------------------------------------------------------
// 3. Sentry startTransaction crash guard + Designed Cover Letter PDF
// ---------------------------------------------------------------------------
const monitoring = read('src', 'lib', 'monitoring.ts');
assert.ok(
  monitoring.includes("typeof Sentry.startTransaction === 'function'"),
  'monitoring.ts must guard Sentry.startTransaction for Sentry v10'
);
const errTrack = read('src', 'lib', 'error-tracking.ts');
assert.ok(
  errTrack.includes("typeof this.service.startTransaction !== 'function'"),
  'error-tracking.ts must guard service.startTransaction'
);
ok('Sentry startTransaction safely guarded across monitoring helpers');

const clHtml = buildCoverLetterHtml(
  {
    header: 'Jane Doe\njane@example.com\n12/18/2026\nHiring Manager\nDropbox',
    body: 'First paragraph.\n\nSecond paragraph.\n\nSincerely,\nJane Doe',
    footer: 'Sincerely,\nJane Doe',
    content: 'Jane Doe\n\nFirst paragraph.\n\nSincerely,\nJane Doe',
    metadata: {
      targetCompany: 'Dropbox',
      templateType: 'executive-slate',
      design: { accentColor: '#013f2e', fontFamily: 'font-serif', fontSize: 14 },
    },
  },
  { paperSize: 'A4' }
);
assert.ok(clHtml.includes('Official Candidacy') && clHtml.includes('#013f2e'), 'Cover letter HTML must apply template header design & accentColor');
const clModernHtml = buildCoverLetterHtml(
  {
    body: 'Excited to join the engineering team.',
    metadata: { targetCompany: 'Dropbox', templateType: 'modern', design: { accentColor: '#16a34a' } },
  },
  { paperSize: 'A4' }
);
assert.ok(clModernHtml.includes('#16a34a'), 'Modern cover letter HTML must render accent border color');
const sincerelyMatches = clHtml.match(/Sincerely,/g) || [];
assert.equal(sincerelyMatches.length, 1, 'Cover letter HTML must not duplicate Sincerely closing');
ok('Cover letter HTML renderer applies canvas design without duplicating header/closing');

// ---------------------------------------------------------------------------
// 4. Editor Saving Pipeline & Visual Design Persistence
// ---------------------------------------------------------------------------
assert.equal(
  isDeepEqual({ a: 1, b: undefined, nested: { x: 2, y: undefined } }, { a: 1, nested: { x: 2 } }),
  true,
  'isDeepEqual must treat undefined keys as equal to JSON-parsed snapshots'
);
const cvTemplateUtils = read('src', 'lib', 'cv-template-utils.ts');
assert.ok(cvTemplateUtils.includes('id: hardcodedTemplate.id'), 'getCVWithTemplate must include id field');
const canvasEngine = read('src', 'components', 'cv-builder-pro', 'CVCanvasEngine.tsx');
assert.ok(canvasEngine.includes('const incomingId = template.id || (template as any)._id'), 'CVCanvasEngine must compare normalized incomingId instead of calling loadTemplate on reload');
const container = read('src', 'components', 'resume-enhancer', 'ResumeEnhancerContainer.tsx');
assert.ok(container.includes('savedBaselineVersion') && container.includes('cleanAllCvData(cv.cvData)'));
const step3 = read('src', 'components', 'resume-enhancer', 'steps', 'Step3CV.tsx');
assert.ok(step3.includes('selectedTemplateId') && step3.includes('cv-manual-save-completed'));
ok('Editor save pipeline baseline, templateId autosave, and visual design preservation verified');

// ---------------------------------------------------------------------------
// 5. Overlay offsets, header icon, & auto-expiring toasts
// ---------------------------------------------------------------------------
const layout = read('src', 'components', 'dashboard', 'OptimizedDashboardLayout.tsx');
assert.ok(layout.includes('--overlay-right-offset') && layout.includes('MoriSidebarTriggerIcon'));
for (const relPath of [
  'src/components/ui/toast.tsx',
  'src/components/providers/GatedHotToaster.tsx',
  'src/components/ui/ProgressToaster.tsx',
  'src/components/applications/AutoApplyQueueWidget.tsx',
]) {
  assert.ok(read(...relPath.split('/')).includes('--overlay-right-offset'));
}
const useToast = read('src', 'hooks', 'use-toast.ts');
const removeDelayMatch = useToast.match(/TOAST_REMOVE_DELAY\s*=\s*(\d+)/);
assert.ok(removeDelayMatch && Number(removeDelayMatch[1]) < 5000 && useToast.includes('autoDismissTimeouts'));
ok('Overlay offsets, distinct header trigger icon & auto-expiring toasts verified');

// ---------------------------------------------------------------------------
// 6. Mobile Header/Overlay, Unified Paywall Overlay, Free Limit (10), & Log Fixes
// ---------------------------------------------------------------------------
assert.ok(
  layout.includes('<Logo size="xs"') &&
    layout.indexOf('<Logo size="xs"') < layout.indexOf('aria-label="Toggle menu"'),
  'Mobile header must show Logo before hamburger toggle button'
);
assert.ok(
  layout.includes('hidden tablet:flex justify-center') &&
    layout.indexOf('<GlobalSearchBar mode="mobile" />') < layout.indexOf('<NotificationCenter />'),
  'Mobile header must move search icon with bg right before NotificationCenter'
);
const searchBar = read('src', 'components', 'layout', 'GlobalSearchBar.tsx');
assert.ok(searchBar.includes("mode = 'both'") && searchBar.includes('bg-gray-100 dark:bg-white/5'));

assert.ok(
  moriSidebar.includes('z-[90]') &&
    moriSidebar.includes('z-[85]') &&
    moriSidebar.includes('MoriWidgetErrorBoundary') &&
    moriSidebar.includes('sanitizeJobForCard'),
  'MoriCopilotSidebar must render mobile full overlay above header and isolate widget crashes'
);
assert.ok(
  moriSidebar.includes('data-testid="mori-upgrade-overlay"') &&
    moriSidebar.includes('usePaymentModal') &&
    moriSidebar.includes('openPaymentModal'),
  'MoriCopilotSidebar must show upgrade overlay wired to Unified Paywall when AI limit reached'
);

const nav = read('src', 'components', 'dashboard', 'OptimizedNavigation.tsx');
assert.ok(
  nav.includes('useEntitlements') &&
    nav.includes('getAutoApplyUsage()') &&
    nav.includes('Monthly Auto-Apply') &&
    nav.includes('{monthlyUsed}/{monthlyLimit}'),
  'Free sidebar plan card must show canonical monthly Auto-Apply limit (0/10) matching Jobs Hub'
);

const polar = read('src', 'lib', 'payment', 'polar.ts');
assert.ok(
  polar.includes('pagination?.totalCount') && !polar.includes('orders.pagination.totalCount'),
  'PolarService.listOrders must guard missing pagination.totalCount'
);
const baseSvc = read('src', 'lib', 'services', 'baseService.ts');
assert.ok(
  !baseSvc.includes("logType: 'business'") && baseSvc.includes("logType: 'user_action'"),
  'BaseService.logBusinessEvent must use valid ActivityLog LogType enum'
);
ok('Mobile header/overlay, Unified Paywall overlay, free sidebar limit, and server log fixes verified');

console.log(`\nAll ${checks} checks passed.`);
