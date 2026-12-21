'use client';

const SIDEBAR_URL_KEYS = [
  'jobId',
  'job',
  'journeyId',
  'jobJourneyId',
  'edit',
  'newJob',
  'action',
] as const;

interface RouterLike {
  replace: (href: string, options?: { scroll?: boolean }) => void;
}

/**
 * Strip job / journey deep-link parameters from the browser URL when the
 * job/journey sidebar closes so refreshing the page does not re-open it.
 */
export function clearSidebarUrlParams(router?: RouterLike | null): void {
  if (typeof window === 'undefined') return;

  const params = new URLSearchParams(window.location.search);
  let changed = false;

  for (const key of SIDEBAR_URL_KEYS) {
    if (params.has(key)) {
      params.delete(key);
      changed = true;
    }
  }

  if (!changed) return;

  const qs = params.toString();
  const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;

  if (router) {
    router.replace(nextUrl, { scroll: false });
  } else {
    window.history.replaceState(null, '', nextUrl);
  }
}
