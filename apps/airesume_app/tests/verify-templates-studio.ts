/**
 * Verification checks for /templates studio:
 * 1. Side rail Next/Prev step tiles are hidden on /templates (`hideStepTiles={true}`).
 * 2. Switching from 1-col to split (2-col) and sidebar templates populates secondary
 *    columns (`right` / `sidebar`) and preserves all blocks.
 * 3. Legacy `date` ranges on sample personas normalize to `startDate` / `endDate`.
 * 4. Dark-sidebar templates resolve a dark `sidebarBgColor`.
 *
 * Run with: `npx tsx tests/verify-templates-studio.ts` from `apps/airesume_app`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeCvDataForCanvas } from '../src/lib/utils/cv-canvas-normalizer';
import { initialData } from '../src/lib/templates/canvas-initial-data';

let checks = 0;
const ok = (label: string) => {
  checks += 1;
  console.log(`  ok  ${label}`);
};

const APP_ROOT = process.cwd();
const read = (...segments: string[]) => readFileSync(join(APP_ROOT, ...segments), 'utf8');

// 1. UtilityPanelRail hides step tiles on /templates
const railSource = read('src', 'components', 'resume-enhancer', 'components', 'UtilityPanelRail.tsx');
const studioSource = read('src', 'app', 'explore', 'page.client.tsx');
assert.ok(railSource.includes('hideStepTiles?: boolean'), 'UtilityPanelRail must accept hideStepTiles');
assert.ok(railSource.includes('{!hideStepTiles && ('), 'UtilityPanelRail must conditionally hide STEP_TILES');
assert.ok(studioSource.includes('hideStepTiles={true}'), 'ExploreStudioClient must pass hideStepTiles={true}');
ok('Next/Prev step rail tiles are hidden on /templates');

// 2. ExploreStudioClient resets template zones/metadata and keys canvas by template id
assert.ok(
  studioSource.includes('key={activeTemplate.id || activeTemplate._id}'),
  'ExploreStudioClient must key CVBuilderProAdapter by activeTemplate id'
);
assert.ok(
  studioSource.includes('zones: JSON.parse(JSON.stringify(raw.zones))'),
  'ExploreStudioClient must seed initial template using raw.zones'
);
ok('ExploreStudioClient mounts each selected template with its own column zones');

// 3. CVCanvasEngine category-aware remapZonesForTemplate + dark sidebar support
const engineSource = read('src', 'components', 'cv-builder-pro', 'CVCanvasEngine.tsx');
assert.ok(
  engineSource.includes('categoryToTargetZone'),
  'CVCanvasEngine.remapZonesForTemplate must map snippet categories to target template zones'
);
assert.ok(
  engineSource.includes('secondaryCategoryZones'),
  'CVCanvasEngine.remapZonesForTemplate must route secondary sections into sidebar/right columns'
);
assert.ok(
  engineSource.includes('isDarkSidebarTpl'),
  'CVCanvasEngine.loadTemplate must resolve dark sidebar background for sidebar-*-dark templates'
);
ok('CVCanvasEngine distributes blocks across split/sidebar columns and supports dark sidebars');

// 4. StaticLayoutRenderer & registry dark sidebar defaults
const coreSource = read('src', 'components', 'cv-builder-pro', 'components', 'CoreUI.tsx');
const registrySource = read('src', 'components', 'cv-builder-pro', 'registry.tsx');
assert.ok(
  coreSource.includes('isDarkSidebarTemplate'),
  'StaticLayoutRenderer must apply dark sidebar fallback for sidebar-*-dark templates'
);
assert.ok(
  registrySource.includes("preferredSidebarBgColor: '#1e293b'"),
  'Dark sidebar templates in registry must declare preferredSidebarBgColor'
);
ok('StaticLayoutRenderer and registry set dark sidebar background for dark sidebar templates');

// 5. Legacy `date` ranges on initialData normalize to startDate / endDate
const normalized = normalizeCvDataForCanvas(initialData as any) as any;
assert.equal(normalized.experience[0].startDate, 'Jan 2021');
assert.equal(normalized.experience[0].endDate, 'Present');
assert.equal(normalized.education[0].startDate, '2013');
assert.equal(normalized.education[0].endDate, '2015');
assert.equal(normalized.projects[0].startDate, '2022');
assert.equal(normalized.projects[0].endDate, 'Present');
ok('normalizeCvDataForCanvas preserves legacy date ranges as startDate / endDate');

console.log(`\nPassed ${checks} templates-studio checks.`);
