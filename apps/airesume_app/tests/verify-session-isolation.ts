/**
 * Regression checks for:
 * 1. Landing/public/auth route isolation from active sessions (status card,
 *    notifications, toasts, promotions, command bar, and RootLayout session lookup).
 * 2. Null-safe `creditInfo` handling in `OptimizedNavigation.tsx` during SSR.
 *
 * Run with: `npx tsx tests/verify-session-isolation.ts` from `apps/airesume_app`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  isSessionFreeLandingPath,
  isSessionIsolatedPath,
  isToastSuppressedPath,
} from '../src/lib/utils/toast-suppression';

let checks = 0;
const ok = (label: string) => {
  checks += 1;
  console.log(`  ok  ${label}`);
};

const APP_ROOT = process.cwd();
const read = (...segments: string[]) => readFileSync(join(APP_ROOT, ...segments), 'utf8');

// ---------------------------------------------------------------------------
// 1. Route isolation & toast suppression predicates
// ---------------------------------------------------------------------------
for (const path of [
  '/',
  '/features',
  '/templates',
  '/privacy-policy',
  '/terms',
  '/legal',
  '/cookie-policy',
  '/blog',
  '/blog/ats-optimization',
  '/compare/ai-resume-vs-zety',
  '/ai-resume-builder',
  '/resume-score',
]) {
  assert.equal(isSessionFreeLandingPath(path), true, `${path} must be session-free landing`);
  assert.equal(isSessionIsolatedPath(path), true, `${path} must be session-isolated`);
  assert.equal(isToastSuppressedPath(path, false), true, `${path} suppressed when signed out`);
  assert.equal(isToastSuppressedPath(path, true), true, `${path} suppressed even when signed in`);
}
ok('landing, marketing, and legal routes stay isolated even with active session');

for (const authPath of [
  '/sign-in',
  '/sign-up',
  '/auth/verify-email',
  '/auth/error',
  '/auth/reset-password',
  '/force-logout',
  '/admin/login',
  '/admin/unauthorized',
  '/onboarding',
  '/welcome',
]) {
  assert.equal(isSessionFreeLandingPath(authPath), false, `${authPath} is not a landing route`);
  assert.equal(isSessionIsolatedPath(authPath), true, `${authPath} must isolate session overlays`);
  assert.equal(isToastSuppressedPath(authPath, false), true, `${authPath} suppressed when signed out`);
  assert.equal(isToastSuppressedPath(authPath, true), true, `${authPath} suppressed even when signed in`);
}
ok('auth and onboarding routes suppress notifications/status overlays even when signed in');

assert.equal(isToastSuppressedPath('/editor', false), true, '/editor suppressed for guests');
assert.equal(isToastSuppressedPath('/editor', true), false, '/editor allowed for signed-in users');
ok('/editor remains suppressed for guests and active for signed-in users');

for (const appPath of ['/dashboard', '/dashboard/jobs', '/dashboard/settings', '/profile']) {
  assert.equal(isSessionFreeLandingPath(appPath), false, `${appPath} must not skip server session`);
  assert.equal(isSessionIsolatedPath(appPath), false, `${appPath} must not isolate overlays`);
  assert.equal(isToastSuppressedPath(appPath, true), false, `${appPath} allows overlays when signed in`);
}
ok('authenticated dashboard/app routes are never suppressed');

// ---------------------------------------------------------------------------
// 2. Source guards against regression
// ---------------------------------------------------------------------------
const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const navSource = stripComments(read('src', 'components', 'dashboard', 'OptimizedNavigation.tsx'));
const guardIdx = navSource.indexOf('if (creditInfoLoading || !creditInfo)');
const planKeyIdx = navSource.indexOf('creditInfo?.planKey');
assert.ok(guardIdx > 0, 'OptimizedNavigation must guard !creditInfo');
assert.ok(planKeyIdx > guardIdx, 'OptimizedNavigation must guard !creditInfo before reading planKey');
assert.equal(navSource.includes('creditInfo.planKey'), false, 'OptimizedNavigation must not read unguarded creditInfo.planKey');
ok('OptimizedNavigation guards !creditInfo before reading planKey during SSR');

const widgetSource = read('src', 'components', 'applications', 'AutoApplyQueueWidget.tsx');
assert.ok(
  widgetSource.includes('enabled: isAuthenticated && !suppressed'),
  'AutoApplyQueueWidget must disable progress polling on suppressed/unauthenticated routes'
);
assert.ok(
  widgetSource.includes('if (suppressed || !isAuthenticated || items.length === 0)'),
  'AutoApplyQueueWidget must not render on suppressed/unauthenticated routes'
);
ok('AutoApplyQueueWidget gates both rendering and progress fetching');

const notifSource = read('src', 'contexts', 'NotificationContext.tsx');
assert.ok(
  notifSource.includes('isSessionIsolatedPath(pathname)'),
  'NotificationContext must consult isSessionIsolatedPath'
);
assert.equal(
  notifSource.includes("const publicRoutes = [\n    '/'"),
  false,
  'NotificationContext must not use prefix-matching publicRoutes containing /'
);
ok('NotificationContext uses shared route isolation without the / startsWith bug');

const layoutSource = read('src', 'app', 'layout.tsx');
assert.ok(
  layoutSource.includes('isSessionFreeLandingPath(pathname)'),
  'RootLayout must skip getServerSession on session-free landing routes'
);
ok('RootLayout skips getServerSession on landing routes');

console.log(`\nPassed ${checks} session-isolation & SSR regression checks.`);
