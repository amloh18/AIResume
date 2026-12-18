/**
 * Single source of truth for route-level isolation & toast suppression.
 *
 * Landing, public marketing/legal, and auth/onboarding routes are strictly
 * separated from active-session overlays (notifications, status card, toasts,
 * promotions, and command bar) — even when the user has an active session.
 *
 * Guest-only workspace routes (like `/editor`) suppress toasts only for
 * unauthenticated visitors: a signed-in user on `/editor` still gets toasts.
 */

function matchesRoutePrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Pure landing, marketing, and legal routes that never read or display
 * session state on the server or client.
 */
const SESSION_FREE_LANDING_EXACT = new Set<string>(['/']);

const SESSION_FREE_LANDING_PREFIXES = [
  '/features',
  '/templates',
  '/privacy-policy',
  '/terms',
  '/legal',
  '/cookie-policy',
  '/blog',
  '/compare',
  '/ai-resume-builder',
  '/resume-score',
  '/ai-career-report',
] as const;

/**
 * Public/auth/onboarding routes where session notifications, status cards,
 * and background toasts must NEVER appear — even if a session cookie exists.
 */
const AUTH_AND_ONBOARDING_PREFIXES = [
  '/sign-in',
  '/sign-up',
  '/auth',
  '/onboarding',
  '/onboarding-universal',
  '/welcome',
  '/admin/login',
  '/admin/unauthorized',
  '/force-logout',
] as const;

const PUBLIC_DISCOVERY_PREFIXES = ['/explore'] as const;

/** Workspace routes where toasts/overlays are suppressed only while unauthenticated. */
const GUEST_ONLY_SUPPRESSED_PREFIXES = ['/editor'] as const;

/**
 * True for landing, marketing, and legal routes that should stay completely
 * separate from the user's session (including skipping server session lookup).
 */
export function isSessionFreeLandingPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  if (SESSION_FREE_LANDING_EXACT.has(pathname)) return true;
  return SESSION_FREE_LANDING_PREFIXES.some((prefix) => matchesRoutePrefix(pathname, prefix));
}

/**
 * True for any route where active-session overlays (notifications, status card,
 * background toasts, promotion cards, command bar) must NEVER appear,
 * regardless of whether a session is active.
 */
export function isSessionIsolatedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  if (isSessionFreeLandingPath(pathname)) return true;
  if (PUBLIC_DISCOVERY_PREFIXES.some((prefix) => matchesRoutePrefix(pathname, prefix))) {
    return true;
  }
  return AUTH_AND_ONBOARDING_PREFIXES.some((prefix) => matchesRoutePrefix(pathname, prefix));
}

/**
 * Pure predicate — safe to call during render and on the server.
 *
 * `pathname` is expected to be `usePathname()` output, i.e. without the query
 * string, so `/editor?cvId=…` arrives as `/editor`.
 */
export function isToastSuppressedPath(
  pathname: string | null | undefined,
  isAuthenticated: boolean
): boolean {
  if (!pathname) return false;
  if (isSessionIsolatedPath(pathname)) return true;
  if (isAuthenticated) return false;
  return GUEST_ONLY_SUPPRESSED_PREFIXES.some((prefix) => matchesRoutePrefix(pathname, prefix));
}

// ── Current route state, readable from non-React code ────────────────────────
// `toast()` is called from event handlers and services, not components, so the
// suppression decision cannot come from a hook. ToastSuppressionGate pushes the
// current route here on every change.

let currentPathname: string | null = null;
let currentIsAuthenticated = false;

/** Called by `ToastSuppressionGate` on every route/auth change. */
export function setToastSuppression(pathname: string | null, isAuthenticated: boolean): void {
  currentPathname = pathname;
  currentIsAuthenticated = isAuthenticated;
}

/** Whether a toast fired *right now* should be dropped. */
export function isToastSuppressed(): boolean {
  return isToastSuppressedPath(currentPathname, currentIsAuthenticated);
}

/** Test/reset helper — clears the module-level route state. */
export function resetToastSuppression(): void {
  currentPathname = null;
  currentIsAuthenticated = false;
}
