/**
 * Regression checks for:
 * 1. Mori AI sidebar background matches page background (`.app-page-bg`),
 *    uses smooth spring push animation (width 0 <-> 414/444, no unmount jump),
 *    matches h-14 header height, uses custom MoriAssistantIcon, shows inline
 *    "Mori is thinking", renders New Chat action tiles, horizontal carousels,
 *    DocumentPreviewSidebar, inline CV/Cover Letter editors, JD analyzer,
 *    file attachment upload/extract, and saved chat threads.
 * 2. `/api/ai/mori-assistant/route.ts` persists threads in DB, sanitizes expired
 *    jobs & deleted CVs/Cover Letters (stripping dead links/CTAs), edits CVs/CLs,
 *    and analyzes & saves JDs while asking before auto-applying.
 * 3. Dedicated Smart Job Analysis sidebar (`JobParserSidebar`) is removed and
 *    callers open Mori AI instead.
 * 4. Notification & tray offset outside open Mori AI sidebar + finite auto-expire toasts.
 *
 * Run with: `npx tsx tests/verify-mori-widgets-and-toasts.ts` from `apps/airesume_app`.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

let checks = 0;
const ok = (label: string) => {
  checks += 1;
  console.log(`  ok  ${label}`);
};

const APP_ROOT = process.cwd();
const read = (...segments: string[]) => readFileSync(join(APP_ROOT, ...segments), 'utf8');

// ---------------------------------------------------------------------------
// 1. MoriCopilotSidebar layout, smooth animation, widgets, preview, editing & files
// ---------------------------------------------------------------------------
const moriSidebar = read('src', 'components', 'dashboard', 'MoriCopilotSidebar.tsx');
assert.ok(moriSidebar.includes('app-page-bg'), 'MoriCopilotSidebar must use app-page-bg');
assert.ok(!moriSidebar.includes('if (!isOpen) return null'), 'Sidebar must stay mounted for smooth close spring');
assert.ok(moriSidebar.includes('stiffness: 280') && moriSidebar.includes('damping: 32'), 'Sidebar must use editor push spring transition');
assert.ok(moriSidebar.includes('444') && moriSidebar.includes('414'), 'Sidebar must be widened by 10% (414/444px)');
assert.ok(moriSidebar.includes('h-14'), 'Sidebar header must match h-14 (56px) main header height');
assert.ok(moriSidebar.includes('MoriAssistantIcon') && !moriSidebar.includes('Sparkles'), 'Must replace Sparkles with MoriAssistantIcon');
ok('MoriCopilotSidebar uses smooth spring push, +10% width, h-14 header, and custom AI icon');

assert.ok(moriSidebar.includes('<MoriHorizontalCarousel'), 'Must render MoriHorizontalCarousel for multi-item widgets');
assert.ok(moriSidebar.includes('<DocumentPreviewSidebar'), 'Must reuse DocumentPreviewSidebar on document selection');
assert.ok(moriSidebar.includes('NEW_CHAT_ACTION_TILES'), 'Must show capability action tiles in New Chat');
assert.ok(moriSidebar.includes('/api/ai/mori-assistant/extract'), 'Must support file attachments extraction');
assert.ok(moriSidebar.includes('/api/cvs/') && moriSidebar.includes('/api/cover-letters/'), 'Must support editing CVs and Cover Letters from chat');
assert.ok(moriSidebar.includes('isUnavailable'), 'Must render non-routable unavailable card for deleted CVs or expired jobs');
ok('MoriCopilotSidebar integrates carousels, DocumentPreviewSidebar, inline CV/CL editing, action tiles & file upload');

const loadingInd = read('src', 'components', 'mori', 'MoriLoadingIndicator.tsx');
assert.ok(loadingInd.includes('Mori is thinking') && loadingInd.includes('inline-flex'), 'MoriLoadingIndicator must render inline "Mori is thinking"');
ok('MoriLoadingIndicator renders inline animated "Mori is thinking"');

// ---------------------------------------------------------------------------
// 2. Backend API persistence, expired/deleted cleanup, JD analysis, CV/CL edits
// ---------------------------------------------------------------------------
const moriApi = read('src', 'app', 'api', 'ai', 'mori-assistant', 'route.ts');
assert.ok(moriApi.includes('buildMessageWidgets'), 'mori-assistant route must build message widgets');
assert.ok(moriApi.includes('analyze_and_save_jd'), 'mori-assistant route must handle Smart Job Analysis JD parsing');
assert.ok(moriApi.includes('edit_cv') && moriApi.includes('edit_cover_letter'), 'mori-assistant route must edit CVs & Cover Letters');
assert.ok(moriApi.includes('isCatalogJobExpired') && moriApi.includes('stripDeadLinksFromText'), 'mori-assistant route must strip dead routing links for expired jobs and deleted CVs');
assert.ok(moriApi.includes('summarizeThreads'), 'mori-assistant route must support persisted conversation history switching');
ok('/api/ai/mori-assistant handles history threads, expired/deleted cleanup, JD analysis, and CV/CL editing');

assert.ok(existsSync(join(APP_ROOT, 'src', 'app', 'api', 'ai', 'mori-assistant', 'extract', 'route.ts')), 'Attachment extract API route must exist');
ok('/api/ai/mori-assistant/extract endpoint exists');

// ---------------------------------------------------------------------------
// 3. Dedicated Smart Job Analysis sidebar removed
// ---------------------------------------------------------------------------
assert.ok(!existsSync(join(APP_ROOT, 'src', 'components', 'dashboard', 'jobs', 'JobParserSidebar.tsx')), 'Dedicated JobParserSidebar.tsx must be deleted');
const topMatches = read('src', 'components', 'dashboard', 'redesigned', 'TopJobMatchesSection.tsx');
const appsPanel = read('src', 'components', 'jobs', 'ApplicationsPanel.tsx');
assert.ok(!topMatches.includes('JobParserSidebar') && topMatches.includes('open-mori-copilot'), 'TopJobMatchesSection must open Mori AI instead of JobParserSidebar');
assert.ok(!appsPanel.includes('JobParserSidebar') && appsPanel.includes('open-mori-copilot'), 'ApplicationsPanel must open Mori AI instead of JobParserSidebar');
ok('Dedicated Smart Job Analysis sidebar removed and triggers routed to Mori AI');

// ---------------------------------------------------------------------------
// 4. Notification & tray offset + auto-expiring toasts
// ---------------------------------------------------------------------------
const layout = read('src', 'components', 'dashboard', 'OptimizedDashboardLayout.tsx');
assert.ok(layout.includes('--overlay-right-offset') && layout.includes('MoriAssistantIcon'), 'OptimizedDashboardLayout must set --overlay-right-offset and use MoriAssistantIcon');
for (const relPath of [
  'src/components/ui/toast.tsx',
  'src/components/providers/GatedHotToaster.tsx',
  'src/components/ui/ProgressToaster.tsx',
  'src/components/applications/AutoApplyQueueWidget.tsx',
]) {
  assert.ok(read(...relPath.split('/')).includes('--overlay-right-offset'), `${relPath} must use --overlay-right-offset`);
}
const useToast = read('src', 'hooks', 'use-toast.ts');
const removeDelayMatch = useToast.match(/TOAST_REMOVE_DELAY\s*=\s*(\d+)/);
assert.ok(removeDelayMatch && Number(removeDelayMatch[1]) < 5000 && useToast.includes('autoDismissTimeouts'));
ok('Overlay offsets & auto-expiring toast behavior verified');

console.log(`\nAll ${checks} checks passed.`);
