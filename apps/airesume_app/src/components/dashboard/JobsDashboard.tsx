'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo, useContext } from 'react';
import type { JobsMetrics, JobListing, JobsFilter } from '@/types/automation-schema';
import { toUserFacingMessage } from '@/lib/utils/user-facing-error';
import FiltersBar from './JobsDashboard/FiltersBar';
import JobsErrorState from './JobsDashboard/JobsErrorState';
import { Zap, Briefcase, Settings, ChevronRight, ArrowUp, Linkedin, Mic, X, Globe, RefreshCw, Loader2, Plus, Bookmark, FileText, Mail, LayoutDashboard, Kanban } from 'lucide-react';
import MoriAssistantIcon from '@/components/mori/MoriAssistantIcon';
import { ResumeEnhancerProvider } from '@/contexts/ResumeEnhancerContext';
import { ATSProvider } from '@/contexts/ATSContext';
import DocumentsDashboardView from '@/components/dashboard/documents/DocumentsDashboardView';
import RedesignedDashboardView from '@/components/dashboard/redesigned/RedesignedDashboardView';
import { AutoApplyPanel } from '@/components/jobs/AutoApplyPanel';
import { ApplicationsPanel } from '@/components/jobs/ApplicationsPanel';
import CommsPanel from '@/components/dashboard/jobs/CommsPanel';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useToast } from '@/hooks/use-toast';
import { useQueryClient } from '@tanstack/react-query';
import { useNotifications } from '@/contexts/NotificationContext';
import { useApplyProgress } from '@/hooks/useApplyProgress';
import { useApplicationProgress } from '@/hooks/useApplicationProgress';
import { useEntitlements } from '@/lib/hooks/useEntitlements';
import { ToastAction } from '@/components/ui/toast';
import { Switch } from '@/components/ui/switch';
import { JobCard } from '@/components/jobs/JobCard';
import type { JobCardTrackerInfo } from '@/components/jobs/JobCard';
import {
  buildJourneyIndex,
  getJourneyDocumentsForJob,
} from '@/lib/utils/journey-documents';
import { JobDetailModal } from '@/components/jobs/JobDetailModal';
import JobSidebar from '@/components/dashboard/jobs/JobSidebar';
import { detectUserCountry } from '@/components/jobs/CountrySelector';
import {
  deriveRemoteOnly,
  normalizeWorkplaceTypes,
  splitCountriesAndCities,
  SAVED_COUNTRIES_STORAGE_KEY,
  JOB_SEARCH_PROFILE_UPDATED_EVENT,
} from '@/lib/jobs/workplace';
import { clearSessionCache } from '@/lib/utils/session-cache';
import { clearSidebarUrlParams } from '@/lib/utils/sidebar-url';
import { DashboardDataContext } from '@/contexts/DashboardDataContext';
import { useJobLiveStatusStore } from '@/lib/stores/jobLiveStatusStore';
import NaukriConnectCard from './JobsDashboard/NaukriConnectCard';
import IndeedConnectCard from './JobsDashboard/IndeedConnectCard';
import LimitedOptionsBanner from './JobsDashboard/LimitedOptionsBanner';
import PortalConnectModal, { type PortalType } from './settings/PortalConnectModal';
import { getCachedJobs, setCachedJobs, invalidateJobCache } from '@/lib/utils/jobCache';
import { EntitlementNotice, type EntitlementNoticeData } from '@/components/jobs/EntitlementNotice';
import {
  DEFAULT_CV_TAILORING_MODE,
  parseCvTailoringMode,
  type CvTailoringMode,
} from '@/lib/cv-tailoring/tailoringMode';
import type { UserEntitlements } from '@/lib/services/entitlement-service';
import { CHIP_INLINE, CHIP_TONES, chipState } from '@/components/ui/chip-styles';

function greetingForHour(hour: number): string {
  if (hour < 5) return 'Good evening';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

const deduplicateJobs = (rawJobs: JobListing[]): JobListing[] => {
  const seenKeys = new Map<string, JobListing>();
  for (const job of rawJobs) {
    const normCompany = (job.company || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    const normTitle = (job.title || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    const normLoc = (job.location || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    const key = `${normCompany}___${normTitle}___${normLoc}`;

    if (!seenKeys.has(key)) {
      seenKeys.set(key, job);
    } else {
      const existing = seenKeys.get(key)!;
      if ((job.matchScore || 0) > (existing.matchScore || 0)) {
        seenKeys.set(key, job);
      }
    }
  }
  return Array.from(seenKeys.values());
};

// ── URL <-> filter sync ─────────────────────────────────────────────────────
// Active discover filters + tab are mirrored into the URL query string so a
// page refresh (or a shared link) restores the exact same view.

const SORT_OPTIONS = ['matchScore', 'postedDate', 'salary', 'company'];
const SORT_ORDERS = ['asc', 'desc'];
const DATE_OPTIONS = ['all', '24h', '7d', '30d'];

// Keys the discover view owns in the URL (other params like jobId / action /
// filter / stage used by the applications tab are preserved untouched).
const MANAGED_URL_KEYS = [
  'tab',
  'q',
  'workplaceType',
  'experienceLevel',
  'datePosted',
  'sponsorsVisa',
  'easyApplyOnly',
  'savedOnly',
  'unpersonalized',
  'remoteOnly',
  'sortBy',
  'sortOrder',
  'matchScoreMin',
  'matchScoreMax',
  'roles',
  'jobTypes',
  'locations',
  'companies',
  'sources',
  'atsTypes',
  'portal',
];

function arrayParam(values: string[] | undefined): string | undefined {
  return values && values.length > 0 ? values.join(',') : undefined;
}

function filtersToParams(filters: JobsFilter): URLSearchParams {
  const params = new URLSearchParams();
  const set = (key: string, value?: string) => {
    if (value !== undefined && value !== '') params.set(key, value);
    else params.delete(key);
  };
  set('q', filters.searchText);
  set('workplaceType', arrayParam(filters.workplaceType));
  set('experienceLevel', arrayParam(filters.experienceLevel));
  set('datePosted', filters.datePosted && filters.datePosted !== 'all' ? filters.datePosted : undefined);
  set('sponsorsVisa', filters.sponsorsVisa ? 'true' : undefined);
  set('easyApplyOnly', filters.easyApplyOnly ? 'true' : undefined);
  set('savedOnly', filters.savedOnly ? 'true' : undefined);
  set('unpersonalized', filters.unpersonalized ? 'true' : undefined);
  set('remoteOnly', filters.remoteOnly ? 'true' : undefined);
  set('sortBy', filters.sortBy && filters.sortBy !== 'matchScore' ? filters.sortBy : undefined);
  set('sortOrder', filters.sortOrder && filters.sortOrder !== 'desc' ? filters.sortOrder : undefined);
  set('matchScoreMin', filters.matchScoreMin !== undefined ? String(filters.matchScoreMin) : undefined);
  set('matchScoreMax', filters.matchScoreMax !== undefined ? String(filters.matchScoreMax) : undefined);
  set('roles', arrayParam(filters.roles));
  set('jobTypes', arrayParam(filters.jobTypes));
  set('locations', arrayParam(filters.locations));
  set('companies', arrayParam(filters.companies));
  set('sources', arrayParam(filters.sources as string[] | undefined));
  set('atsTypes', arrayParam(filters.atsTypes as string[] | undefined));
  set('portal', filters.portalSource);
  return params;
}

function paramsToFilters(params: URLSearchParams): Partial<JobsFilter> {
  const f: Partial<JobsFilter> = {};
  const get = (key: string) => params.get(key);
  const q = get('q');
  if (q) f.searchText = q;
  const wp = get('workplaceType');
  if (wp) f.workplaceType = wp.split(',').filter(Boolean);
  const exp = get('experienceLevel');
  if (exp) f.experienceLevel = exp.split(',').filter(Boolean);
  const date = get('datePosted');
  if (date && DATE_OPTIONS.includes(date)) f.datePosted = date as JobsFilter['datePosted'];
  if (get('sponsorsVisa') === 'true') f.sponsorsVisa = true;
  if (get('easyApplyOnly') === 'true') f.easyApplyOnly = true;
  if (get('savedOnly') === 'true') f.savedOnly = true;
  if (get('unpersonalized') === 'true') f.unpersonalized = true;
  if (get('remoteOnly') === 'true') f.remoteOnly = true;
  const sortBy = get('sortBy');
  if (sortBy && SORT_OPTIONS.includes(sortBy)) f.sortBy = sortBy as JobsFilter['sortBy'];
  const sortOrder = get('sortOrder');
  if (sortOrder && SORT_ORDERS.includes(sortOrder)) f.sortOrder = sortOrder as JobsFilter['sortOrder'];
  const mmin = get('matchScoreMin');
  if (mmin !== null && !Number.isNaN(Number(mmin))) f.matchScoreMin = Number(mmin);
  const mmax = get('matchScoreMax');
  if (mmax !== null && !Number.isNaN(Number(mmax))) f.matchScoreMax = Number(mmax);
  const split = (key: string) => {
    const v = get(key);
    return v ? v.split(',').filter(Boolean) : undefined;
  };
  const roles = split('roles');
  if (roles) f.roles = roles;
  const jobTypes = split('jobTypes');
  if (jobTypes) f.jobTypes = jobTypes;
  const locations = split('locations');
  if (locations) f.locations = locations;
  const companies = split('companies');
  if (companies) f.companies = companies;
  const sources = split('sources');
  if (sources) f.sources = sources as JobsFilter['sources'];
  const atsTypes = split('atsTypes');
  if (atsTypes) f.atsTypes = atsTypes as JobsFilter['atsTypes'];
  const portal = get('portal');
  if (portal === 'naukri' || portal === 'indeed' || portal === 'linkedin') f.portalSource = portal;
  return f;
}

/*
 * Saved-job identity helpers.
 *
 * A discover listing and the JobApplication it was saved as do not share an id:
 * the listing carries the source job's `_id`, while the saved index is keyed by
 * whatever the save path had available — sometimes the source id, sometimes the
 * apply URL, sometimes a `company___title` fallback. Every place that asks "is
 * this job saved?" or "which application is this card about?" must try the same
 * candidates in the same order, or they disagree and the bookmark silently
 * fails to appear. These three functions are that single definition; they were
 * previously inlined in four places and had already drifted.
 */

/** Normalised `company___title` key. `title` is passed explicitly because the
 *  saved index stores it as `jobTitle` while listings call it `title`. */
function jobIdentityKey(company?: string | null, title?: string | null): string {
  const comp = (company || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
  const tit = (title || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
  return `${comp}___${tit}`;
}

/** Lower-cased, trimmed apply URL — the form the saved index is keyed by. */
function normalizeApplyUrl(url?: string | null): string {
  return url ? url.trim().toLowerCase() : '';
}

/**
 * The saved-document fields the index is built from. Structural rather than the
 * Mongoose model so it stays usable from a `lite=true` payload, which omits
 * most of the document.
 */
type SavedIndexRecord = {
  _id?: string;
  id?: string;
  jobId?: string;
  externalId?: string;
  jobUrl?: string;
  sourceUrl?: string;
  company?: string;
  jobTitle?: string;
  title?: string;
  status?: string;
  internalStatus?: string;
};

interface BuiltJobIndices {
  savedIds: Set<string>;
  savedJobIdMap: Map<string, string>;
  applicationJobIdMap: Map<string, string>;
  appliedJobIds: Set<string>;
}

/**
 * Build indices from `/api/jobs?limit=200&lite=true` payload.
 * Strictly separates bookmarks (saved status) from application/in-flight tracker records.
 */
function buildJobIndices(items: SavedIndexRecord[]): BuiltJobIndices {
  const savedIds = new Set<string>();
  const savedJobIdMap = new Map<string, string>();
  const applicationJobIdMap = new Map<string, string>();
  const appliedJobIds = new Set<string>();

  items.forEach((j) => {
    const dbId = j._id || j.id;
    if (!dbId) return;

    // Index all tracker applications into applicationJobIdMap
    applicationJobIdMap.set(dbId, dbId);
    if (j.jobId) applicationJobIdMap.set(j.jobId, dbId);
    if (j.externalId) applicationJobIdMap.set(j.externalId, dbId);
    if (j.jobUrl || j.sourceUrl) {
      applicationJobIdMap.set(normalizeApplyUrl(j.jobUrl || j.sourceUrl), dbId);
    }
    if (j.company && (j.jobTitle || j.title)) {
      applicationJobIdMap.set(jobIdentityKey(j.company, j.jobTitle || j.title), dbId);
    }

    const isSavedOnly = j.status === 'saved' || j.status === 'draft';
    if (isSavedOnly) {
      savedIds.add(dbId);
      savedJobIdMap.set(dbId, dbId);
      if (j.jobId) {
        savedIds.add(j.jobId);
        savedJobIdMap.set(j.jobId, dbId);
      }
      if (j.externalId) {
        savedIds.add(j.externalId);
        savedJobIdMap.set(j.externalId, dbId);
      }
      if (j.jobUrl || j.sourceUrl) {
        savedJobIdMap.set(normalizeApplyUrl(j.jobUrl || j.sourceUrl), dbId);
      }
      if (j.company && (j.jobTitle || j.title)) {
        savedJobIdMap.set(jobIdentityKey(j.company, j.jobTitle || j.title), dbId);
      }
    } else if (j.status) {
      // Any non-saved status (e.g. created, applied, screening, etc.) counts as applied
      appliedJobIds.add(dbId);
      if (j.jobId) appliedJobIds.add(j.jobId);
      if (j.externalId) appliedJobIds.add(j.externalId);
    }
  });

  return { savedIds, savedJobIdMap, applicationJobIdMap, appliedJobIds };
}

/*
 * `DashboardDataContext` types `jobs` and `journeys` as `any[]`, so the fields
 * the tracker lookup actually reads are declared here. Document readiness lives
 * on the JOURNEY (journeys carry `cvId` / `coverLetterId`) and is derived by
 * `@/lib/utils/journey-documents`, never inline.
 */
type ApplicationDocLite = {
  _id?: string;
  id?: string;
  jobId?: string;
  status?: string;
  applicationDate?: string;
  appliedAt?: string;
  updatedAt?: string;
  atsScore?: number;
};

export type JobsTabId = 'dashboard' | 'discover' | 'applications' | 'comms' | 'docs' | 'settings';

export default function JobsDashboard() {
  const [activeTab, setActiveTab] = useState<JobsTabId>('dashboard');
  const tabSetByUrl = useRef(false);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const firstName = session?.user?.name?.split(' ')[0] || 'there';
  const greeting = useMemo(() => {
    const h = new Date().getHours();
    return `${greetingForHour(h)}, ${firstName}`;
  }, [firstName]);
  const { toast } = useToast();
  const { updateProgress } = useNotifications();
  const queryClient = useQueryClient();
  const applyProgress = useApplyProgress();
  // One shared cache for live progress — see useApplicationProgress.
  const { getForJob } = useApplicationProgress();
  const { plan } = useEntitlements();
  const isPaidUser = plan !== 'free';
  const [entitlements, setEntitlements] = useState<UserEntitlements | null>(null);
  const [userPreferences, setUserPreferences] = useState<any>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const jobIdParam = searchParams.get('jobId') || searchParams.get('job') || searchParams.get('journeyId') || searchParams.get('jobJourneyId');
    const newJobParam = searchParams.get('newJob') || searchParams.get('action') === 'add-job';
    const filterParam = searchParams.get('filter') || searchParams.get('stage');

    const isCommsTab = tabParam === 'comms' || tabParam === 'communications';

    if (isCommsTab) {
      setActiveTab('comms');
      tabSetByUrl.current = true;
    } else if (jobIdParam || newJobParam || filterParam) {
      setActiveTab('applications');
      tabSetByUrl.current = true;
    } else if (tabParam) {
      if (tabParam === 'dashboard' || tabParam === 'overview') {
        setActiveTab('dashboard');
        tabSetByUrl.current = true;
      } else if (tabParam === 'discover' || tabParam === 'jobs') {
        setActiveTab('discover');
        tabSetByUrl.current = true;
      } else if (tabParam === 'applications' || tabParam === 'tracker') {
        setActiveTab('applications');
        tabSetByUrl.current = true;
      } else if (tabParam === 'comms' || tabParam === 'communications') {
        setActiveTab('comms');
        tabSetByUrl.current = true;
      } else if (tabParam === 'docs' || tabParam === 'documents') {
        setActiveTab('docs');
        tabSetByUrl.current = true;
      } else if (tabParam === 'settings') {
        setActiveTab('settings');
        tabSetByUrl.current = true;
      }
    } else {
      setActiveTab('dashboard');
      tabSetByUrl.current = true;
    }
  }, [searchParams]);

  useEffect(() => {
    const onNavigateToComms = () => {
      setActiveTab('comms');
      tabSetByUrl.current = true;
    };
    window.addEventListener('navigate-to-comms', onNavigateToComms);
    return () => window.removeEventListener('navigate-to-comms', onNavigateToComms);
  }, []);

  /*
    ── Public → authenticated handoff ────────────────────────────────────────
    A visitor who clicked "Apply with AIResume" on `/explore/jobs/:id` arrives
    here as `/dashboard/jobs?tab=applications&jobId=<canonicalId>&fromPublic=1`.
    The `jobId` is a *canonical listing* id, not an application id, so there is
    usually no tracker row for it yet.

    This effect is the one place that turns a public listing into a tracked
    application:
      - It only runs when the `fromPublic` flag is present, so an ordinary
        `?jobId=` deep link (e.g. from a card's "View" action) is untouched.
      - It creates the application through the EXISTING `POST /api/jobs` route,
        which dedupes via `checkForDuplicate`. A duplicate returns 409 with the
        existing row, so a reload or a second sign-in resumes the same
        application instead of creating another.
      - It creates it with the default `saved` status, which is not a quota
        event — quota is consumed by the auto-apply pipeline, not by saving.
      - It then rewrites the URL to the real application id, which is what the
        ApplicationsPanel deep-link understands, so Journey → Analysis opens on
        the right job.
    Nothing is submitted and no automation is started.
  */
  const publicHandoffRef = useRef(false);
  useEffect(() => {
    const jobIdParam = searchParams.get('jobId');
    const fromPublic = searchParams.get('fromPublic') === '1';
    if (!jobIdParam || !fromPublic || publicHandoffRef.current) return;
    publicHandoffRef.current = true;

    (async () => {
      try {
        const res = await fetch(`/api/public/jobs/${encodeURIComponent(jobIdParam)}`);
        if (!res.ok) {
          toast({
            title: 'Job unavailable',
            description:
              'That listing is no longer accepting applications. Your existing applications are unaffected.',
          });
          router.replace('/dashboard/jobs?tab=applications');
          return;
        }

        const data = await res.json();
        const job = data?.job;
        if (!job) {
          router.replace('/dashboard/jobs?tab=applications');
          return;
        }

        const createRes = await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: job.canonicalId,
            jobTitle: job.title,
            company: job.company?.name,
            location: job.location?.label,
            jobUrl: job.applyUrl,
            jobDescription: job.description,
            // `discovery` is an existing, allowlisted source — the job was found
            // in the public discovery feed, not imported or added by hand.
            source: 'discovery',
            atsType: job.atsType || 'unknown',
          }),
        });

        const created = await createRes.json().catch(() => null);
        // 409 (duplicate) returns `existingJob`; a fresh create returns `job`.
        const appId =
          created?.job?._id || created?.existingJob?._id || created?.existingJob?.id;

        if (appId) {
          router.replace(`/dashboard/jobs?tab=applications&jobId=${appId}`);
        } else {
          router.replace('/dashboard/jobs?tab=applications');
        }
      } catch (err) {
        console.error('Public job handoff failed:', err);
        router.replace('/dashboard/jobs?tab=applications');
      }
    })();
  }, [searchParams, router, toast]);

  const [countries, setCountries] = useState<string[]>([]);
  const [countriesReady, setCountriesReady] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('morigrid_selected_countries');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setCountries(parsed);
          setCountriesReady(true);
          return;
        }
      }
    } catch {}
    const detected = detectUserCountry();
    if (detected && detected.name) {
      setCountries([detected.name]);
    }
    setCountriesReady(true);
  }, []);
  const [metrics, setMetrics] = useState<JobsMetrics | null>(null);
  const [jobs, setJobs] = useState<JobListing[]>([]);
  // Initialize from the URL so a refresh / shared link restores the view
  const [filters, setFilters] = useState<JobsFilter>(() => ({
    sortBy: 'matchScore',
    sortOrder: 'desc',
    ...paramsToFilters(searchParams),
  }));

  // Mirror the active tab + filters into the URL (preserving unrelated params
  // such as jobId / action / filter / stage used by the applications tab).
  const skipFirstUrlSync = useRef(true);
  useEffect(() => {
    if (skipFirstUrlSync.current) {
      skipFirstUrlSync.current = false;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const next = filtersToParams(filters);
    for (const [key, value] of next.entries()) params.set(key, value);
    for (const key of MANAGED_URL_KEYS) {
      if (!next.has(key)) params.delete(key);
    }
    params.set('tab', activeTab);
    const qs = params.toString();
    const target = qs ? `${pathname}?${qs}` : pathname;
    if (target !== window.location.pathname + window.location.search) {
      router.replace(target, { scroll: false });
    }
  }, [filters, activeTab, pathname, router]);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const observerTarget = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(() => {
    // Check if we have cached data for initial filter state
    const initialParams: Record<string, string> = {
      page: '1',
      limit: '20',
      countries: '',
      sortBy: 'matchScore',
      sortOrder: 'desc',
    };
    return !getCachedJobs(initialParams);
  });
  const [error, setError] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<JobListing | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedTrackerJob, setSelectedTrackerJob] = useState<any | null>(null);
  const [trackerSidebarOpen, setTrackerSidebarOpen] = useState(false);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [appliedIds, setAppliedIds] = useState<Set<string>>(new Set());
  const [savedViaApplyIds, setSavedViaApplyIds] = useState<Set<string>>(new Set());
  const [savingId, setSavingId] = useState<string | null>(null);
  /** See `applyingRef` — same batched-state race, same fix. */
  const savingRef = useRef<string | null>(null);
  const [suggestedSearches, setSuggestedSearches] = useState<string[]>([]);
  /**
   * The server says "Recommended" was requested but the profile has no target
   * roles, so it could not curate the feed. That is a fixable state, not an
   * empty result — the grid would otherwise look like the catalogue is broken.
   */
  const [needsProfile, setNeedsProfile] = useState(false);
  const [isApplying, setIsApplying] = useState<string | null>(null);
  /**
   * Synchronous companion to `isApplying`.
   *
   * State updates are batched, so two click events dispatched in the same tick
   * both read the *pre-update* `isApplying` from their shared closure and a
   * state-only guard lets both through. A ref is mutated immediately, so the
   * second call sees it.
   */
  const applyingRef = useRef<string | null>(null);
  const [portalConnections, setPortalConnections] = useState<any[]>([]);
  const [naukriConnected, setNaukriConnected] = useState<boolean>(false);
  const [isSyncingPortals, setIsSyncingPortals] = useState<boolean>(false);
  /** Which portal's Sync button is currently running (per-tab spinner). */
  const [syncingPortal, setSyncingPortal] = useState<'naukri' | 'indeed' | 'linkedin' | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState<boolean>(false);
  const [selectedConnectPortal, setSelectedConnectPortal] = useState<PortalType>('naukri');
  const [autoApplyEnabled, setAutoApplyEnabled] = useState<boolean>(false);
  const [applicationMode, setApplicationMode] = useState<string>('manual_review');
  const [cvTailoringMode, setCvTailoringMode] = useState<CvTailoringMode>(DEFAULT_CV_TAILORING_MODE);
  const [autoApplyBannerDismissed, setAutoApplyBannerDismissed] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('autoapply_banner_dismissed') === 'true';
    }
    return false;
  });
  const [newJobsCount, setNewJobsCount] = useState(0);
  const [entitlementNoticeData, setEntitlementNoticeData] = useState<EntitlementNoticeData | null>(null);
  const [entitlementNoticeOpen, setEntitlementNoticeOpen] = useState(false);
  const jobsSnapshotRef = useRef<string>('');

  const fetchPortalConnections = useCallback(async () => {
    try {
      const res = await fetch('/api/portal-connections');
      if (res.ok) {
        const data = await res.json();
        // Canonical payload: `sources` (the three external accounts) plus
        // `network`. It used to be `connections` with a per-provider `status`
        // that callers had to interpret themselves.
        if (data.success && Array.isArray(data.sources)) {
          setPortalConnections(data.sources);
          const naukri = data.sources.find((c: any) => c.source === 'naukri');
          // Read the server's projection rather than re-deriving it here. The
          // local `status === 'connected' && account.email` test this replaces
          // reported a connected account as disconnected whenever no email had
          // been stored.
          setNaukriConnected(naukri?.state === 'connected');
        }
      }
    } catch (e) {
      console.error('Failed to fetch portal connections in Discover:', e);
    }
  }, []);

  useEffect(() => {
    fetchPortalConnections();

    fetch('/api/entitlements')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && data.entitlements) {
          setEntitlements(data.entitlements);
        }
      })
      .catch(() => {});

    fetch('/api/job-search-profile')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.profile) {
          setUserPreferences(data.profile);
          setAutoApplyEnabled(data.profile.autoApplyEnabled === true);
          if (data.profile.applicationMode) setApplicationMode(data.profile.applicationMode);

          // Sync countries from canonical JobSearchProfile (including Settings updates)
          try {
            if (Array.isArray(data.profile.locations) && data.profile.locations.length > 0) {
              const { countries: profileCountries } = splitCountriesAndCities(data.profile.locations);
              if (profileCountries.length > 0) {
                setCountries(profileCountries);
                localStorage.setItem(SAVED_COUNTRIES_STORAGE_KEY, JSON.stringify(profileCountries));
              }
            }
          } catch {}

          // Hydrate workplace filter pills from profile when URL doesn't override them
          if (!searchParams.get('workplaceType') && Array.isArray(data.profile.workplaceTypes)) {
            const profileWp = normalizeWorkplaceTypes(data.profile.workplaceTypes);
            if (profileWp.length > 0) {
              setFilters((prev) => ({
                ...prev,
                workplaceType: prev.workplaceType?.length ? prev.workplaceType : profileWp,
              }));
            }
          }
        }
      })
      .catch(() => {});

    // Canonical tailoring mode lives on User.settings (this is what document
    // generation reads). Fall back to the legacy JobSearchProfile value so a
    // preference saved before the backfill still shows correctly.
    fetch('/api/user/settings')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const canonical = data?.data?.settings?.cvTailoringMode;
        if (canonical) {
          setCvTailoringMode(parseCvTailoringMode(canonical));
          return;
        }
        return fetch('/api/job-search-profile')
          .then((res) => (res.ok ? res.json() : null))
          .then((legacy) => {
            const legacyMode = legacy?.cvTailoringMode || legacy?.profile?.cvTailoringMode;
            if (legacyMode) setCvTailoringMode(parseCvTailoringMode(legacyMode));
          });
      })
      .catch(() => {});
  }, [userId, fetchPortalConnections]);

  // Search Profile Data Formatting for Discover results summary
  const targetRolesDisplay = useMemo(() => {
    if (filters.roles?.length) {
      return filters.roles.join(' · ');
    }
    if (userPreferences?.targetRoles && userPreferences.targetRoles.length > 0) {
      return userPreferences.targetRoles.join(' · ');
    }
    return 'target roles';
  }, [userPreferences, filters.roles]);

  // Only criteria that actually shape the feed belong in this summary:
  // workplace setup (explicit feed filter, else the profile's standing
  // preference) and explicitly filtered experience level. Profile fields like
  // target salary, notice period, search intensity and volume are NOT applied
  // as feed filters, so listing them here misrepresented the results.
  const metadataList = useMemo(() => {
    const parts: string[] = [];

    // Workplace Types — explicit feed filter wins; otherwise the profile's
    // standing workplace preference (used for personalization when no
    // explicit workplace filter is chosen).
    if (filters.workplaceType?.length) {
      parts.push(filters.workplaceType.map((t: string) => t.charAt(0).toUpperCase() + t.slice(1)).join(' · '));
    } else if (userPreferences?.workplaceTypes && userPreferences.workplaceTypes.length > 0) {
      parts.push(userPreferences.workplaceTypes.map((t: string) => t.charAt(0).toUpperCase() + t.slice(1)).join(' · '));
    }

    // Experience — only when explicitly filtered in the feed
    if (filters.experienceLevel?.length) {
      const expLabels: Record<string, string> = {
        entry: 'Entry Level',
        mid: 'Mid-level',
        senior: 'Senior',
        lead: 'Lead / Principal',
      };
      parts.push(filters.experienceLevel.map((e) => expLabels[e] || e).join(' · '));
    }

    return parts;
  }, [userPreferences, filters.workplaceType, filters.experienceLevel]);

  // Map of discovered job ID / URL / titleKey -> MongoDB JobApplication _id (saved only)
  const [savedJobIdMap, setSavedJobIdMap] = useState<Map<string, string>>(new Map());
  // Map of discovered job ID / URL / titleKey -> MongoDB JobApplication _id (all tracker applications)
  const [applicationJobIdMap, setApplicationJobIdMap] = useState<Map<string, string>>(new Map());
  const [savedCount, setSavedCount] = useState(0);

  // Fetch saved job IDs on mount and userId change
  useEffect(() => {
    async function loadSavedJobIds() {
      try {
        const res = await fetch('/api/jobs?limit=200&lite=true');
        if (res.ok) {
          const data = await res.json();
          const items = data.jobs || data.data || [];
          if (Array.isArray(items)) {
            const { savedIds: nextSavedIds, savedJobIdMap: nextSavedJobIdMap, applicationJobIdMap: nextAppMap, appliedJobIds: nextApplied } = buildJobIndices(items);
            setSavedIds(nextSavedIds);
            setSavedJobIdMap(nextSavedJobIdMap);
            setApplicationJobIdMap(nextAppMap);
            if (nextApplied.size > 0) {
              setAppliedIds((prev) => new Set([...prev, ...nextApplied]));
            }
          }
        }
        // Fetch saved-count separately (only saved status)
        const savedRes = await fetch('/api/jobs?limit=200&lite=true&status=saved');
        if (savedRes.ok) {
          const savedData = await savedRes.json();
          const savedItems = savedData.jobs || savedData.data || [];
          if (Array.isArray(savedItems)) {
            setSavedCount(savedItems.length);
          }
        }
      } catch (err) {
        console.error('Failed to load saved job IDs:', err);
      }
    }
    loadSavedJobIds();
  }, [userId]);

  /*
   * Pipeline detail for cards that represent a job already in the tracker.
   *
   * Source is the dashboard data context, not a new request: it already holds
   * every JobApplication (`/api/jobs?limit=all`) and every journey
   * (`/api/journeys?limit=all`) for this user, loaded once for the whole
   * dashboard shell. `useContext` is used directly rather than the
   * `useDashboardData` hook so that rendering outside the provider degrades to
   * "no tracker info" instead of throwing and blanking the Jobs page.
   *
   * Document readiness lives on the JOURNEY (journeys carry cvId /
   * coverLetterId), not on JobApplication — which is why both maps exist.
   */
  const dashboardData = useContext(DashboardDataContext);
  const liveStatuses = useJobLiveStatusStore((state) => state.statuses);

  /**
   * Resolve a discover-listing job to the JobApplication id in the tracker.
   */
  const resolveApplicationId = useCallback(
    (job: JobListing): string | null => {
      const jobKey = jobIdentityKey(job.company, job.title);
      const url = normalizeApplyUrl(job.applyUrl);

      return (
        applicationJobIdMap.get(job._id) ||
        (job.id ? applicationJobIdMap.get(job.id) : null) ||
        (url ? applicationJobIdMap.get(url) : null) ||
        applicationJobIdMap.get(jobKey) ||
        savedJobIdMap.get(job._id) ||
        (job.id ? savedJobIdMap.get(job.id) : null) ||
        (url ? savedJobIdMap.get(url) : null) ||
        savedJobIdMap.get(jobKey) ||
        null
      );
    },
    [applicationJobIdMap, savedJobIdMap]
  );

  const trackerByApplicationId = useMemo(() => {
    const map = new Map<string, JobCardTrackerInfo>();
    const jobs = dashboardData?.jobs || [];
    const journeys = dashboardData?.journeys || [];

    /*
      Keyed by the **JobApplication** id, which is what `journey.jobId` holds.

      The previous version keyed this map by `journey.jobId` but looked it up
      with `app.jobId` — a different field entirely (`JobApplication.jobId` is the
      *external source* id, e.g. the Workable posting id). The lookup therefore
      never matched, so every discover card reported "no documents" no matter
      what had been generated. `buildJourneyIndex` keeps one key space and is
      shared with the tracker, so the two pages cannot drift.
    */
    const journeyIndex = buildJourneyIndex(journeys as any, jobs as any);

    for (const app of jobs as ApplicationDocLite[]) {
      const id = String(app?._id || app?.id || '');
      if (!id) continue;
      const docs = getJourneyDocumentsForJob(journeyIndex.get(id));
      map.set(id, {
        status: String(app?.status || 'saved'),
        applicationDate:
          app?.applicationDate || app?.appliedAt || app?.updatedAt || undefined,
        atsScore: typeof app?.atsScore === 'number' ? app.atsScore : undefined,
        hasCV: docs.hasCV,
        hasCoverLetter: docs.hasCoverLetter,
      });
    }

    return map;
  }, [dashboardData?.jobs, dashboardData?.journeys]);

  // Resolve a discover-listing job to its tracker entry via the shared
  // application-id chain, which is the same one that backs the saved bookmark.
  const trackerForJob = useCallback(
    (job: JobListing): JobCardTrackerInfo | null => {
      const appId = resolveApplicationId(job);
      if (!appId) return null;
      return trackerByApplicationId.get(appId) || null;
    },
    [resolveApplicationId, trackerByApplicationId]
  );

  // Load applied job IDs from server
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    async function loadAppliedIds() {
      try {
        const res = await fetch('/api/jobs/applied-ids', { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          if (data.appliedIds) {
            setAppliedIds(new Set(data.appliedIds));
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.warn('Failed to load applied IDs:', err);
        }
      }
    }
    loadAppliedIds();
    return () => controller.abort();
  }, [userId]);

  // Listen for jobUpdated events to refresh savedIds when jobs are saved/updated elsewhere
  useEffect(() => {
    const handleJobUpdated = () => {
      // Re-fetch saved job IDs to stay in sync
      async function refreshSavedIds() {
        try {
          const res = await fetch('/api/jobs?limit=200&lite=true');
          if (res.ok) {
            const data = await res.json();
            const items = data.jobs || data.data || [];
            if (Array.isArray(items)) {
              const { savedIds: nextSavedIds, savedJobIdMap: nextSavedJobIdMap, applicationJobIdMap: nextAppMap, appliedJobIds: nextApplied } = buildJobIndices(items);
              setSavedIds(nextSavedIds);
              setSavedJobIdMap(nextSavedJobIdMap);
              setApplicationJobIdMap(nextAppMap);
              if (nextApplied.size > 0) {
                setAppliedIds((prev) => new Set([...prev, ...nextApplied]));
              }
            }
          }
          // Also refresh saved count
          const savedRes = await fetch('/api/jobs?limit=200&lite=true&status=saved');
          if (savedRes.ok) {
            const savedData = await savedRes.json();
            const savedItems = savedData.jobs || savedData.data || [];
            if (Array.isArray(savedItems)) {
              setSavedCount(savedItems.length);
            }
          }
        } catch (err) {
          console.error('Failed to refresh saved job IDs:', err);
        }
      }
      refreshSavedIds();
    };

    window.addEventListener('jobUpdated', handleJobUpdated as EventListener);
    window.addEventListener('jobDeleted', handleJobUpdated as EventListener);
    return () => {
      window.removeEventListener('jobUpdated', handleJobUpdated as EventListener);
      window.removeEventListener('jobDeleted', handleJobUpdated as EventListener);
    };
  }, []);

  /**
   * Whether the listing is explicitly saved (bookmarked) in the tracker.
   * Strictly decoupled from application status.
   */
  const isJobSaved = useCallback(
    (job: JobListing) => {
      const jobKey = jobIdentityKey(job.company, job.title);
      const url = normalizeApplyUrl(job.applyUrl);
      return (
        savedIds.has(job._id) ||
        (job.id ? savedIds.has(job.id) : false) ||
        savedJobIdMap.has(job._id) ||
        (job.id ? savedJobIdMap.has(job.id) : false) ||
        (url ? savedJobIdMap.has(url) : false) ||
        savedJobIdMap.has(jobKey)
      );
    },
    [savedIds, savedJobIdMap]
  );

  const handleSaveJob = async (job: JobListing) => {
    const jobKey = jobIdentityKey(job.company, job.title);
    const url = normalizeApplyUrl(job.applyUrl);

    const dbJobId =
      savedJobIdMap.get(job._id) ||
      (job.id ? savedJobIdMap.get(job.id) : null) ||
      (url ? savedJobIdMap.get(url) : null) ||
      savedJobIdMap.get(jobKey);
    const currentlySaved = isJobSaved(job);

    if (savingRef.current === job._id) return;
    savingRef.current = job._id;
    setSavingId(job._id);

    try {
      if (currentlySaved && dbJobId) {
        const res = await fetch(`/api/jobs/${dbJobId}`, { method: 'DELETE' });
        if (res.ok || res.status === 404) {
          setSavedIds((prev) => {
            const next = new Set(prev);
            next.delete(job._id);
            if (job.id) next.delete(job.id);
            next.delete(dbJobId);
            return next;
          });
          setSavedJobIdMap((prev) => {
            const next = new Map(prev);
            next.delete(job._id);
            if (job.id) next.delete(job.id);
            if (url) next.delete(url);
            next.delete(jobKey);
            next.delete(dbJobId);
            return next;
          });
          setSavedCount((prev) => Math.max(0, prev - 1));
          toast({ title: 'Removed from saved jobs', company: job.company, logoUrl: job.companyLogo });
        } else {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error || 'Failed to remove saved job');
        }
      } else {
        const res = await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: job._id || job.id || undefined,
            jobTitle: job.title,
            company: job.company,
            location: job.location,
            jobUrl: job.applyUrl,
            status: 'saved',
            salary:
              job.salaryMin || job.salaryMax
                ? {
                    min: job.salaryMin,
                    max: job.salaryMax,
                    currency: job.salaryCurrency || 'USD',
                    period: 'yearly',
                  }
                : undefined,
            matchScore: job.matchScore,
            source: job.source || 'manual',
            atsType: job.atsType || 'unknown',
            jobDescription: job.description || '',
            tags: job.keywords || [],
          }),
        });

        if (res.ok) {
          const resData = await res.json();
          const createdDbId =
            resData?.data?.id ||
            resData?.data?._id ||
            resData?.job?.id ||
            resData?.job?._id ||
            resData?.jobId ||
            job._id;

          setSavedIds((prev) => {
            const next = new Set(prev);
            next.add(job._id);
            if (job.id) next.add(job.id);
            if (createdDbId) next.add(createdDbId);
            return next;
          });
          setSavedCount((prev) => prev + 1);

          setSavedJobIdMap((prev) => {
            const next = new Map(prev);
            next.set(job._id, createdDbId);
            if (job.id) next.set(job.id, createdDbId);
            if (url) next.set(url, createdDbId);
            next.set(jobKey, createdDbId);
            next.set(createdDbId, createdDbId);
            return next;
          });

          setApplicationJobIdMap((prev) => {
            const next = new Map(prev);
            next.set(job._id, createdDbId);
            if (job.id) next.set(job.id, createdDbId);
            if (url) next.set(url, createdDbId);
            next.set(jobKey, createdDbId);
            next.set(createdDbId, createdDbId);
            return next;
          });

          toast({
            title: 'Job saved successfully',
            description: 'Added to your applications shortlist',
            company: job.company,
            logoUrl: job.companyLogo,
          });
        } else {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || data?.message || 'Failed to save job');
        }
      }
    } catch (err: any) {
      toast({
        title: 'Error updating saved job',
        description: err.message,
        variant: 'destructive',
        company: job.company,
        logoUrl: job.companyLogo,
      });
    } finally {
      savingRef.current = null;
      setSavingId(null);
    }
  };

  const handleApplyJob = async (job: JobListing) => {
    // Check if Naukri job and not connected
    if (job.source === 'naukri' && !naukriConnected) {
      toast({
        title: 'Connect Naukri Account',
        description: 'Please link your Naukri account in Settings to apply automatically.',
        variant: 'destructive',
        action: (
          <ToastAction
            altText="Go to Settings"
            onClick={() => setActiveTab('settings')}
          >
            Settings
          </ToastAction>
        ),
      });
      return;
    }

    const appId = `apply-${job._id}`;

    /*
      Re-entry guard. The CTA is disabled while a run is in flight, but a
      double-click can land both events before React re-renders, and the
      auto-apply endpoint enqueues a NEW ApplicationQueue row per call (its
      idempotency key includes Date.now(), so it never dedupes). Two calls
      meant two submissions and two "Application Submitted" notifications for
      one intent.
    */
    if (applyingRef.current === appId) {
      toast({
        title: 'Already in progress',
        description: `Please wait — a task is already running for ${job.title}.`,
      });
      return;
    }

    applyingRef.current = appId;
    setIsApplying(appId);

    // Start progress
    applyProgress.startApplyProgress(job.title, job.company, job._id, job.applyUrl);
    updateProgress(appId, 15, `Matching CV for ${job.title}...`, 'progress');

    try {
      // Update progress: tailoring
      applyProgress.updateToTailoring(job.title, job.company, job._id);
      updateProgress(appId, 45, `Tailoring application for ${job.company}...`, 'progress');

      const res = await fetch('/api/jobs/auto-apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: job._id,
          title: job.title,
          company: job.company,
          location: job.location,
          source: job.source,
          jobUrl: job.applyUrl,
          description: job.description,
          atsType: job.atsType || 'unknown',
          salary: job.salaryMin || job.salaryMax ? {
            min: job.salaryMin,
            max: job.salaryMax,
            currency: job.salaryCurrency || '$',
            period: 'yearly',
          } : undefined,
          matchScore: job.matchScore,
          screeningQuestions: [],
        }),
      });

      const resData = await res.json();

      // Entitlement block / Plan restriction
      if (
        res.status === 403 ||
        resData.code === 'AUTO_APPLY_NOT_INCLUDED' ||
        resData.code === 'AUTO_APPLY_LIMIT_REACHED'
      ) {
        applyProgress.cancelProgress(job._id);
        setEntitlementNoticeData({
          code: resData.code || 'AUTO_APPLY_NOT_INCLUDED',
          jobTitle: job.title,
          company: job.company,
          applyUrl: job.applyUrl || resData.fallbackUrl,
          message: resData.message || resData.error,
          entitlements: resData.entitlements,
          recommendation: resData.recommendation,
        });
        setEntitlementNoticeOpen(true);
        return;
      }

      // Verification / Unknown outcome
      if (resData.code === 'APPLICATION_VERIFICATION_FAILED') {
        applyProgress.cancelProgress(job._id);
        setEntitlementNoticeData({
          code: 'APPLICATION_VERIFICATION_FAILED',
          jobTitle: job.title,
          company: job.company,
          applyUrl: job.applyUrl,
          message: resData.message,
        });
        setEntitlementNoticeOpen(true);
        return;
      }

      // Authentication required
      if (resData.code === 'AUTHENTICATION_REQUIRED') {
        applyProgress.cancelProgress(job._id);
        setEntitlementNoticeData({
          code: 'AUTHENTICATION_REQUIRED',
          jobTitle: job.title,
          company: job.company,
          applyUrl: job.applyUrl,
        });
        setEntitlementNoticeOpen(true);
        return;
      }

      // Skipped by decision engine
      if (resData.status === 'skipped') {
        applyProgress.completeApply(job.title, job.company, true, resData.message || 'This job was skipped based on your preferences.', job._id, 'skipped');
        updateProgress(appId, 100, `Skipped: ${resData.message || 'Not a match'}`, 'progress');
        return;
      }

      if (res.ok && resData.success) {
        const createdId = resData.applicationId || job._id;
        setAppliedIds((prev) => {
          const next = new Set(prev);
          next.add(job._id);
          if (job.id) next.add(job.id);
          if (createdId) next.add(createdId);
          return next;
        });

        if (createdId) {
          const jobKey = jobIdentityKey(job.company, job.title);
          const url = normalizeApplyUrl(job.applyUrl);
          setApplicationJobIdMap((prev) => {
            const next = new Map(prev);
            next.set(job._id, createdId);
            if (job.id) next.set(job.id, createdId);
            if (url) next.set(url, createdId);
            next.set(jobKey, createdId);
            next.set(createdId, createdId);
            return next;
          });
        }

        // Immediately invalidate entitlements so usage counters update in the UI
        queryClient.invalidateQueries({ queryKey: ['entitlements'] });

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('jobUpdated', { detail: { jobId: createdId } }));
        }

        /*
          Already queued. The endpoint returns this instead of enqueueing a
          duplicate, so nothing new started here. Letting it fall into the
          generic branch below reports "Documents ready", which is both false
          and the same misleading-notification class this change set out to
          remove. Say what actually happened, once.
        */
        if (resData.status === 'already_queued') {
          applyProgress.completeApply(
            job.title,
            job.company,
            true,
            'This application is already queued for processing.',
            job._id,
            'queued'
          );
          updateProgress(appId, 100, `Already in progress — ${job.title} is queued`, 'progress');
          return;
        }

        // Show queued or applied feedback based on actual status
        if (resData.status === 'queued') {
          applyProgress.updateToApplying(job.company, job._id);
          updateProgress(appId, 90, `Queued for ${resData.mode || 'auto'} processing`, 'progress');
          setTimeout(() => {
            applyProgress.completeApply(job.title, job.company, true, resData.message || `Application queued for ${resData.mode || 'auto'} processing.`, job._id, 'queued');
            updateProgress(appId, 100, `Application queued for ${resData.mode || 'auto'} processing`, 'progress');
          }, 1500);
        } else if (resData.status === 'applied') {
          applyProgress.completeApply(job.title, job.company, true, resData.message, job._id, 'applied');
          updateProgress(appId, 100, `Applied to ${job.title}!`, 'progress');
        } else {
          /*
            Unrecognised status. This used to fall through to a success toast plus "Documents ready",
            so any status the endpoint added later would silently be reported as a win. Report what
            actually came back instead of guessing.
          */
          applyProgress.completeApply(
            job.title,
            job.company,
            false,
            resData.message || 'The application did not complete.',
            job._id,
            resData.status
          );
          updateProgress(appId, 100, resData.message || 'The application did not complete', 'info');
        }
      } else {
        // Genuine submission failure on employer site. Sanitize: raw infra
        // errors (DB/network) must never be shown to the user.
        const failureMessage = toUserFacingMessage(
          resData.error || resData.message,
          "We couldn't complete the application on the employer's site."
        );
        applyProgress.completeApply(job.title, job.company, false, failureMessage, job._id);
        setEntitlementNoticeData({
          code: 'APPLICATION_FAILED',
          jobTitle: job.title,
          company: job.company,
          applyUrl: job.applyUrl,
          message: failureMessage,
        });
        setEntitlementNoticeOpen(true);
      }
    } catch (err: any) {
      const failureMessage = toUserFacingMessage(err, 'Network error occurred during submission.');
      applyProgress.completeApply(job.title, job.company, false, failureMessage, job._id);
      setEntitlementNoticeData({
        code: 'APPLICATION_FAILED',
        jobTitle: job.title,
        company: job.company,
        applyUrl: job.applyUrl,
        message: failureMessage,
      });
      setEntitlementNoticeOpen(true);
    } finally {
      applyingRef.current = null;
      setIsApplying(null);
    }
  };

  const fetchMetrics = useCallback(async () => {
    try {
      const response = await fetch('/api/jobs/metrics', {});
      if (!response.ok) {
        console.warn('Failed to fetch metrics, using default values');
        setMetrics(null);
        return;
      }
      const data = await response.json();
      setMetrics(data);
    } catch (err: any) {
      console.error('Error fetching metrics:', err);
      setError(err.message);
    }
  }, []);

  /**
   * Discover query params for one page.
   *
   * Extracted so the background prefetch builds byte-identical params — and
   * therefore the same `jobCache` key — as the foreground load. When these
   * drifted apart the prefetch was writing entries nobody ever read.
   */
  const buildDiscoverParams = useCallback(
    (forPage: number): Record<string, string> => {
      const params: Record<string, string> = {
        page: forPage.toString(),
        limit: pageSize.toString(),
        countries: countries.join(','),
        sortBy: filters.sortBy || 'matchScore',
        sortOrder: filters.sortOrder || 'desc',
      };

      if (filters.searchText) params.q = filters.searchText;
      if (filters.easyApplyOnly) params.easyApplyOnly = 'true';
      if (filters.remoteOnly) params.remoteOnly = 'true';
      if (filters.matchScoreMin !== undefined) params.matchScoreMin = filters.matchScoreMin.toString();
      if (filters.matchScoreMax !== undefined) params.matchScoreMax = filters.matchScoreMax.toString();
      if (filters.companies?.length) params.companies = filters.companies.join(',');
      if (filters.locations?.length) params.locations = filters.locations.join(',');
      if (filters.sources?.length) params.sources = filters.sources.join(',');
      if (filters.atsTypes?.length) params.atsTypes = filters.atsTypes.join(',');
      if (filters.workplaceType?.length) params.workplaceType = filters.workplaceType.join(',');
      if (filters.roles?.length) params.roles = filters.roles.join(',');
      if (filters.jobTypes?.length) params.jobTypes = filters.jobTypes.join(',');
      if (filters.experienceLevel?.length) params.experienceLevel = filters.experienceLevel.join(',');
      if (filters.datePosted && filters.datePosted !== 'all') params.datePosted = filters.datePosted;
      if (filters.sponsorsVisa) params.sponsorsVisa = 'true';
      if (filters.savedOnly) params.savedOnly = 'true';
      if (filters.unpersonalized) params.unpersonalized = 'true';

      return params;
    },
    [filters, pageSize, countries]
  );

  /**
   * Warm the cache for the page after `forPage`.
   *
   * The server now paginates in MongoDB, so every page costs a real query.
   * Issuing the next one while the user reads the current page is what keeps
   * scrolling instant without showing more jobs than were asked for.
   *
   * Best-effort by design: a failed prefetch just means the page loads the
   * normal way when it is requested.
   */
  const prefetchPage = useCallback(
    async (forPage: number) => {
      const params = buildDiscoverParams(forPage);
      if (getCachedJobs(params)) return;
      try {
        const queryString = new URLSearchParams(params).toString();
        const response = await fetch(`/api/jobs/discover?${queryString}`, {});
        if (!response.ok) return;
        const data = await response.json();
        setCachedJobs(params, data.jobs || [], data.total ?? 0, data.hasMore === true);
      } catch {
        /* prefetch is best-effort */
      }
    },
    [buildDiscoverParams]
  );

  const fetchJobs = useCallback(
    async (isBackground = false, bypassCache = false) => {
      const isFirstPage = page === 1;
      const params = buildDiscoverParams(page);
      let cacheHit = false;

      try {
        /*
          Cached pages.

          Page 1 keeps the original "paint from cache, then refresh" behaviour.
          Deeper pages are served from the prefetch and return immediately:
          they were fetched seconds ago for exactly this filter set, so a second
          round-trip would only delay the append the user is waiting for.
        */
        if (!bypassCache) {
          const cached = getCachedJobs(params);
          if (cached) {
            cacheHit = true;
            if (isFirstPage) {
              setJobs(cached.jobs);
              jobsSnapshotRef.current = JSON.stringify({ filters, page: 1, pageSize, countries });
              setNewJobsCount(0);
            } else {
              setJobs((prev) => {
                const prevIds = new Set(prev.map((j) => j._id));
                return [...prev, ...cached.jobs.filter((j) => !prevIds.has(j._id))];
              });
            }
            setTotal(cached.total);
            setHasMore(cached.hasMore);
            setError(null);
            setLoading(false);
            setLoadingMore(false);
            if (cached.hasMore) void prefetchPage(page + 1);
            if (!isFirstPage) return;
          }
        }

        if (!cacheHit) {
          if (isFirstPage) {
            if (!isBackground) setLoading(true);
          } else {
            setLoadingMore(true);
          }
        }

        const queryString = new URLSearchParams(params).toString();
        const response = await fetch(`/api/jobs/discover?${queryString}`, {});

        if (!response.ok) {
          /*
            A non-OK response used to `return` silently, so an outage rendered
            the plain "No jobs found" empty state — indistinguishable from a
            genuinely empty result. Surface a friendly error instead, but only
            where the view would otherwise be empty: cached results (first page
            with a cache hit) and already-loaded pages (page > 1) are kept as-is,
            so a background refresh failing never wipes what the user sees.
          */
          console.error('Job discovery request failed with status:', response.status);
          if (isFirstPage && !cacheHit) {
            const message =
              response.status >= 500
                ? `The job service didn't respond (error ${response.status}). Please try again in a moment.`
                : response.status === 429
                ? 'Too many requests — please wait a moment and try again.'
                : `We couldn't load jobs right now (error ${response.status}). Please try again.`;
            setJobs([]);
            setError(message);
          }
          return;
        }

        const data = await response.json();
        const incomingJobs: JobListing[] = data.jobs || [];

        // Every page is cached, not just the first: that is what the prefetch
        // reads from when the user scrolls.
        setCachedJobs(params, incomingJobs, data.total, data.hasMore);

        if (isFirstPage) {
          setJobs(incomingJobs);
          jobsSnapshotRef.current = JSON.stringify({ filters, page: 1, pageSize, countries });
          setNewJobsCount(0);
        } else {
          setJobs((prev) => {
            const prevIds = new Set(prev.map((j) => j._id));
            const newJobs = incomingJobs.filter((j) => !prevIds.has(j._id));
            return [...prev, ...newJobs];
          });
        }

        setTotal(data.total);
        setHasMore(data.hasMore);
        setNeedsProfile(data.needsProfile === true);
        setSuggestedSearches(data.suggestedSearches || []);
        setError(null);

        // Chain the prefetch: each loaded page warms the next one.
        if (data.hasMore) void prefetchPage(page + 1);
      } catch (err: any) {
        console.error('Error fetching jobs:', err);
        if (!isBackground && isFirstPage) setError(err.message);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [buildDiscoverParams, prefetchPage, filters, page, pageSize, countries]
  );

  useEffect(() => {
    fetchMetrics();
  }, [fetchMetrics]);

  useEffect(() => {
    if (!countriesReady) return;
    const debounceTimeout = setTimeout(() => {
      fetchJobs();
    }, 300);

    return () => clearTimeout(debounceTimeout);
  }, [fetchJobs, countriesReady]);

  // Infinite Scroll Intersection Observer
  useEffect(() => {
    if (!hasMore || loading || loadingMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loading && !loadingMore) {
          setPage((prev) => prev + 1);
        }
      },
      { threshold: 0.1, rootMargin: '300px' }
    );

    const el = observerTarget.current;
    if (el) observer.observe(el);

    return () => {
      if (el) observer.unobserve(el);
      observer.disconnect();
    };
  }, [hasMore, loading, loadingMore]);

  const handleRetry = () => {
    setError(null);
    fetchMetrics();
    // Explicit retry: never answer from the cache we just failed to refresh.
    fetchJobs(false, true);
  };

  const handleCountriesChange = (newCountries: string[]) => {
    setCountries(newCountries);
    setPage(1);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(SAVED_COUNTRIES_STORAGE_KEY, JSON.stringify(newCountries));
      } catch {}
    }
    const { cities } = splitCountriesAndCities(userPreferences?.locations || []);
    const nextLocations = [...newCountries, ...cities];
    setUserPreferences((prev: any) => (prev ? { ...prev, locations: nextLocations } : prev));
    clearSessionCache(`autoapply-prefs:${userId || 'anon'}`);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(JOB_SEARCH_PROFILE_UPDATED_EVENT, {
          detail: { source: 'jobs-dashboard', locations: nextLocations },
        })
      );
    }
    // Persist to user's job-search profile
    fetch('/api/job-search-profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates: { locations: nextLocations } }),
    }).catch(() => {});
  };

  const handleFilterChange = (newFilters: Partial<JobsFilter>) => {
    setFilters((prev) => ({ ...prev, ...newFilters }));
    setPage(1);
    if ('workplaceType' in newFilters) {
      const nextWorkplaceTypes = normalizeWorkplaceTypes(newFilters.workplaceType || []);
      const nextRemoteOnly = deriveRemoteOnly(nextWorkplaceTypes);
      setUserPreferences((prev: any) =>
        prev ? { ...prev, workplaceTypes: nextWorkplaceTypes, remoteOnly: nextRemoteOnly } : prev
      );
      clearSessionCache(`autoapply-prefs:${userId || 'anon'}`);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(JOB_SEARCH_PROFILE_UPDATED_EVENT, {
            detail: {
              source: 'jobs-dashboard',
              workplaceTypes: nextWorkplaceTypes,
              remoteOnly: nextRemoteOnly,
            },
          })
        );
      }
      fetch('/api/job-search-profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            workplaceTypes: nextWorkplaceTypes,
            remoteOnly: nextRemoteOnly,
          },
        }),
      }).catch(() => {});
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleProfileSynced = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (!detail || detail.source === 'jobs-dashboard') return;
      if (Array.isArray(detail.locations)) {
        const { countries: syncedCountries } = splitCountriesAndCities(detail.locations);
        if (syncedCountries.length > 0) {
          setCountries(syncedCountries);
          try {
            localStorage.setItem(SAVED_COUNTRIES_STORAGE_KEY, JSON.stringify(syncedCountries));
          } catch {}
        }
      }
      if (Array.isArray(detail.workplaceTypes)) {
        const syncedWp = normalizeWorkplaceTypes(detail.workplaceTypes);
        setFilters((prev) => ({
          ...prev,
          workplaceType: syncedWp.length > 0 ? syncedWp : undefined,
        }));
      }
      setUserPreferences((prev: any) =>
        prev
          ? {
              ...prev,
              ...(Array.isArray(detail.locations) ? { locations: detail.locations } : {}),
              ...(Array.isArray(detail.workplaceTypes)
                ? { workplaceTypes: detail.workplaceTypes }
                : {}),
              ...(typeof detail.remoteOnly === 'boolean' ? { remoteOnly: detail.remoteOnly } : {}),
            }
          : prev
      );
      invalidateJobCache();
      setPage(1);
    };
    window.addEventListener(JOB_SEARCH_PROFILE_UPDATED_EVENT, handleProfileSynced);
    return () => {
      window.removeEventListener(JOB_SEARCH_PROFILE_UPDATED_EVENT, handleProfileSynced);
    };
  }, []);

  const handleResetFilters = () => {
    setFilters({
      sortBy: 'matchScore',
      sortOrder: 'desc',
      unpersonalized: false,
    });
    setPage(1);
  };

  const handleCvTailoringModeChange = async (mode: CvTailoringMode) => {
    const previous = cvTailoringMode;
    setCvTailoringMode(mode);
    try {
      // User.settings.cvTailoringMode is the canonical store — it is what the
      // document-generation pipeline reads via getUserCvTailoringMode().
      // Writing to JobSearchProfile instead left the toggle with no effect on
      // generated CVs, so this must stay pointed at /api/user/settings.
      //
      // PUT, not PATCH. `/api/user/settings` exports GET and PUT only, so a
      // PATCH returns 405 and the toggle silently reverted. Every other caller
      // of this route already uses PUT (dashboard/settings, Step3CV).
      const res = await fetch('/api/user/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { cvTailoringMode: mode } }),
      });
      if (!res.ok) {
        throw new Error(`Failed to save tailoring mode (HTTP ${res.status})`);
      }
    } catch (err) {
      console.error('Failed to save CV tailoring mode:', err);
      setCvTailoringMode(previous);
      // Surface it. A silent revert plus a console error is indistinguishable
      // from "the toggle just doesn't stick".
      toast({
        title: 'Could not save tailoring mode',
        description: 'Your change was reverted. Please try again.',
        variant: 'destructive',
      });
    }
  };

  const handleToggleAutoApply = async () => {
    const nextState = !autoApplyEnabled;
    setAutoApplyEnabled(nextState);
    try {
      const res = await fetch('/api/job-search-profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: { autoApplyEnabled: nextState } }),
      });
      if (res.ok) {
        toast({
          title: nextState ? 'Auto-Apply Automation Enabled' : 'Auto-Apply Automation Paused',
          description: nextState
            ? 'Applications will automatically submit to high-matching jobs.'
            : 'Automation has been paused.',
        });
      }
    } catch (err) {
      console.error('Failed to toggle auto-apply:', err);
    }
  };

  const handleSyncAllPortals = async () => {
    try {
      setIsSyncingPortals(true);

      const connectedSources = portalConnections.filter((c: any) => c.state === 'connected');

      if (connectedSources.length === 0) {
        await fetchJobs(false, true);
        toast({
          title: 'Jobs Refreshed',
          description: 'Updated with the latest roles from the AIResume job network.',
        });
        return;
      }

      const results = await Promise.all(
        connectedSources.map((conn: any) =>
          fetch(`/api/portal-connections/${encodeURIComponent(conn.source)}/sync`, {
            method: 'POST',
          })
            .then((res) => (res.ok ? res.json() : null))
            .catch(() => null)
        )
      );

      await fetchJobs(false, true);
      await fetchPortalConnections();

      /*
        ⚠️ Report what actually happened.

        The three consumer portals are session-captured account connections with
        no implemented job source, so a sync legitimately returns zero jobs and
        says so via `sourceUnavailable`. The previous copy claimed "Discover feed
        updated with latest portal roles" unconditionally — which was true only
        because the adapters returned hard-coded sample roles that got written
        into the shared job pool.
      */
      const created = results.reduce((sum, r) => sum + (r?.jobsCreated || 0), 0);
      const unavailable = results.some((r) => r?.sourceUnavailable);

      toast({
        title:
          created > 0
            ? `Sync complete — ${created} new job${created === 1 ? '' : 's'}`
            : 'Nothing new to sync',
        description:
          created > 0
            ? 'Discover feed updated with the latest roles.'
            : unavailable
              ? 'Your connected accounts are saved. Job discovery from them isn’t available yet.'
              : 'No new roles were found.',
      });
    } catch (err: any) {
      toast({
        title: 'Sync Error',
        description: err.message || 'Failed to sync portals',
        variant: 'destructive',
      });
    } finally {
      setIsSyncingPortals(false);
    }
  };

  /**
   * "Sync Latest Jobs" for one connected portal tab.
   *
   * Delegates to the existing `POST /api/portal-connections/:provider/sync`
   * (which runs an instant fetch pass and returns created/updated counts), then
   * refetches the feed. The response is surfaced honestly: today the consumer
   * portals have no implemented job source, so the endpoint returns
   * `sourceUnavailable: true` and the toast says "nothing to sync yet" rather
   * than claiming jobs arrived.
   */
  const handleSyncPortal = async (provider: 'naukri' | 'indeed' | 'linkedin') => {
    if (syncingPortal) return;
    try {
      setSyncingPortal(provider);
      const res = await fetch(`/api/portal-connections/${encodeURIComponent(provider)}/sync`, {
        method: 'POST',
      });
      const result = res.ok ? await res.json().catch(() => null) : null;

      await fetchJobs(false, true);
      await fetchPortalConnections();

      const created = result?.jobsCreated || 0;
      const updated = result?.jobsUpdated || 0;
      toast({
        title:
          created + updated > 0
            ? `Sync complete — ${created} new, ${updated} updated`
            : result?.sessionRequired
              ? `Reconnect ${provider} session`
              : 'Nothing new to sync',
        description:
          created + updated > 0
            ? `Your ${provider} feed has been refreshed.`
            : result?.note ||
              (result?.sourceUnavailable
                ? 'Your account is connected. Job discovery from this portal is not available yet.'
                : 'No new roles were found for this portal.'),
        variant: result?.sessionRequired ? 'destructive' : undefined,
      });
    } catch (err: any) {
      toast({
        title: 'Sync failed',
        description: err?.message || `Could not sync ${provider} right now.`,
        variant: 'destructive',
      });
    } finally {
      setSyncingPortal(null);
    }
  };

  const deduplicatedJobs = deduplicateJobs(jobs);
  const displayedJobs = filters.savedOnly
    ? deduplicatedJobs.filter((job) => isJobSaved(job))
    : deduplicatedJobs;

  // Comms is a fixed-height workspace: CommsPanel scrolls internally, so its
  // tab content must FILL the space between the header block and the bottom of
  // the layout frame instead of sizing to its own content.
  //
  // Filling needs a full-height chain from the frame all the way down. The frame
  // supplies its end (OptimizedDashboardLayout gives us `h-full flex flex-col`),
  // but the route shell in `app/dashboard/jobs/page.tsx` sits in between and must
  // also be definite — otherwise the chain is dead on arrival, because this
  // element's parent is then a plain content-sized block rather than a flex
  // container and `flex-1` does nothing.
  //
  // Hence `h-full` here rather than `flex-1`: this element is a child of that
  // block. Applied ONLY for comms — the root and container below are shared by
  // every tab, and constraining them unconditionally squashes the tall tabs.
  // Measured: with `flex-1 min-h-0` on a 2400px dashboard tab, the default
  // `flex-shrink: 1` compressed the content down to the viewport height instead
  // of letting it overflow and scroll, so it became unreachable.
  const isCommsTab = activeTab === 'comms';

  return (
    <div className={`w-full bg-transparent ${isCommsTab ? 'h-full min-h-0 flex flex-col' : ''}`}>
      <div
        className={`w-full max-w-[1850px] mx-auto ${
          isCommsTab ? 'flex-1 min-h-0 flex flex-col gap-6' : 'space-y-6'
        }`}
      >
        {/* Header + Tabs */}
        <div
          className={`flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 dark:border-white/10 pb-4 ${
            isCommsTab ? 'shrink-0' : ''
          }`}
        >
          <div>
            <h1 className="text-h1 font-bold text-gray-900 dark:text-white">
              {activeTab === 'dashboard'
                ? greeting
                : activeTab === 'discover'
                ? 'Jobs Hub'
                : activeTab === 'applications'
                ? 'Applications'
                : activeTab === 'comms'
                ? 'Communications'
                : activeTab === 'docs'
                ? 'Documents'
                : 'Settings'}
            </h1>
            <p className="mt-1 text-small text-gray-600 dark:text-gray-400">
              {activeTab === 'dashboard' ? (
                <>Here&apos;s what&apos;s happening with your career.</>
              ) : activeTab === 'discover' ? (
                <>
                  AI-powered job matching and automation
                  <span className={`${CHIP_INLINE} ${CHIP_TONES.green} font-medium ml-2`}>
                    BETA
                  </span>
                </>
              ) : activeTab === 'applications' ? (
                <>Track every application, from saved to offer</>
              ) : activeTab === 'comms' ? (
                <>Emails, recruiter outreach &amp; application communications</>
              ) : activeTab === 'docs' ? (
                <>Your profile CV, tailored CVs &amp; cover letters</>
              ) : (
                <>Application automation &amp; search preferences</>
              )}
            </p>
          </div>

          <nav className="flex items-center md:items-end gap-1.5 sm:gap-4 md:gap-6 w-full md:w-auto justify-between md:justify-start overflow-x-auto scrollbar-hide py-1 md:py-0">
            {[
              { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
              { id: 'discover', label: 'Jobs', icon: Briefcase },
              { id: 'applications', label: 'Applications', icon: Kanban },
              { id: 'comms', label: 'Comms', icon: Mail },
              { id: 'docs', label: 'Docs', icon: FileText },
              { id: 'settings', label: 'Settings', icon: Settings },
            ].map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as typeof activeTab)}
                  title={tab.label}
                  aria-label={tab.label}
                  className={`flex items-center justify-center gap-2 py-2 px-2.5 sm:px-0 border-b-2 font-medium text-small transition-all duration-200 outline-none hover:bg-transparent focus:ring-0 focus-visible:ring-0 focus:outline-none focus-visible:outline-none !shadow-none !outline-none hover:!shadow-none focus:!shadow-none group ${
                    isActive
                      ? 'border-lime-500 text-lime-600 dark:text-lime-400'
                      : 'border-transparent text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-200'
                  }`}
                  style={{ boxShadow: 'none', outline: 'none', WebkitTapHighlightColor: 'transparent' }}
                >
                  <tab.icon className="w-4 h-4 transition-transform duration-200 group-hover:scale-110 flex-shrink-0" />
                  <span className="hidden sm:inline transition-transform duration-200 group-hover:scale-105 whitespace-nowrap">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Tab Content */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            <RedesignedDashboardView hideGreeting={true} />
          </div>
        )}

        {activeTab === 'discover' && (
          error && jobs.length === 0 ? (
            <JobsErrorState message={error} onRetry={handleRetry} />
          ) : (
          <div className="space-y-4">
            <FiltersBar
              filters={filters}
              onChange={handleFilterChange}
              onReset={handleResetFilters}
              metrics={metrics}
              countries={countries}
              onCountriesChange={handleCountriesChange}
              userId={userId}
              savedCount={savedCount}
              cvTailoringMode={cvTailoringMode}
              onCvTailoringModeChange={handleCvTailoringModeChange}
              userPreferences={userPreferences}
              autoApplyEnabled={autoApplyEnabled}
              onToggleAutoApply={handleToggleAutoApply}
              onOpenSettings={() => setActiveTab('settings')}
              entitlements={entitlements}
              isPaidUser={isPaidUser}
              portalConnections={portalConnections}
              syncingPortal={syncingPortal}
              onSyncPortal={handleSyncPortal}
              onSearch={() => {
                setPage(1);
                fetchJobs(false, true);
              }}
            />

            {/* Results Count & Dynamic Mode Statement */}
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 pt-1 text-xs">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-bold text-sm text-gray-900 dark:text-white shrink-0">
                  {total.toLocaleString()}{' '}
                  {filters.savedOnly
                    ? (total === 1 ? 'saved job' : 'saved jobs')
                    : filters.matchScoreMin === 0 || filters.unpersonalized
                    ? (total === 1 ? 'available job' : 'available jobs')
                    : filters.sortBy === 'postedDate'
                    ? (total === 1 ? 'recent job' : 'recent jobs')
                    : (total === 1 ? 'matching job' : 'matching jobs')}
                </span>

                <span className="text-gray-500 dark:text-gray-400">
                  {filters.savedOnly ? (
                    <span>Shortlisted opportunities ready for tailored CV generation and application</span>
                  ) : filters.matchScoreMin === 0 || filters.unpersonalized ? (
                    <span>
                      All active jobs from ingested sources across all roles and industries
                      {countries.length > 0 && <span className="font-medium text-gray-700 dark:text-gray-300"> · {countries.join(', ')}</span>}
                    </span>
                  ) : filters.sortBy === 'postedDate' ? (
                    <span>
                      Fresh job listings sorted chronologically by most recently posted
                      {countries.length > 0 && <span className="font-medium text-gray-700 dark:text-gray-300"> · {countries.join(', ')}</span>}
                    </span>
                  ) : (
                    <span>
                      Personalized based on your{' '}
                      <strong className="text-gray-800 dark:text-gray-200 font-semibold">{targetRolesDisplay}</strong>
                      {metadataList.length > 0 && (
                        <span className="text-gray-500 dark:text-gray-400 font-normal">
                          {' '}({metadataList.join(' · ')})
                        </span>
                      )}
                    </span>
                  )}
                </span>

                {total > displayedJobs.length && (
                  <span className="text-gray-400 dark:text-gray-500">
                    · showing {displayedJobs.length.toLocaleString()} loaded
                  </span>
                )}
              </div>
            </div>

            {/* New jobs indicator — subtle floating pill */}
            {newJobsCount > 0 && (
              <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 animate-slideUp">
                <button
                  type="button"
                  onClick={() => {
                    setNewJobsCount(0);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="flex items-center gap-2 px-4 py-2.5 bg-[#0f172a] dark:bg-[#013f2e] text-white text-sm font-semibold rounded-full shadow-lg hover:shadow-xl hover:scale-105 transition-all"
                >
                  <ArrowUp className="w-4 h-4" />
                  {newJobsCount} new job{newJobsCount !== 1 ? 's' : ''}
                </button>
              </div>
            )}

            {/* Slim inline error banner — a fetch failure while cached jobs are
                still displayed must not be silently swallowed, but the grid is
                kept so the outage doesn't wipe usable content. */}
            {error && jobs.length > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-amber-300/70 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="font-bold underline shrink-0 hover:no-underline"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Recommended needs target roles to curate on. Without them the
                server can only return the catalogue, which looks like a broken
                feed unless we say so. */}
            {needsProfile &&
              !filters.savedOnly &&
              !(userPreferences?.targetRoles && userPreferences.targetRoles.length > 0) &&
              !(filters.roles && filters.roles.length > 0) && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[#013f2e]/20 dark:border-[#36D39B]/25 bg-[#013f2e]/[0.04] dark:bg-[#36D39B]/[0.06]">
                <div className="flex items-start gap-2.5">
                  <MoriAssistantIcon className="w-4 h-4 mt-0.5 shrink-0 text-[#013f2e] dark:text-[#36D39B]" />
                  <div className="text-xs">
                    <p className="font-bold text-gray-900 dark:text-white">
                      Add your target roles to unlock Recommended
                    </p>
                    <p className="text-gray-600 dark:text-gray-400 mt-0.5">
                      Recommended only shows jobs that match the roles you&apos;re targeting. Until
                      you pick a few, we can only show the full catalogue.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveTab('settings')}
                    className="px-3 py-1.5 rounded-lg bg-[#013f2e] hover:bg-[#025c43] text-white font-bold text-xs transition-colors shadow-xs"
                  >
                    Add target roles
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFilterChange({ unpersonalized: true, matchScoreMin: 0 })}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-bold text-gray-700 dark:text-gray-200 hover:border-[#013f2e]/40 dark:hover:border-[#36D39B]/40 transition-colors"
                  >
                    Browse all
                  </button>
                </div>
              </div>
            )}

            {/* Job Grid */}
            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-6">
                {[...Array(8)].map((_, i) => (
                  <div key={i} className="bg-white dark:bg-[#141810] border border-gray-200 dark:border-white/10 rounded-2xl p-4 animate-pulse">
                    <div className="flex items-center gap-3">
                      <div className="h-11 w-11 rounded-xl bg-gray-200 dark:bg-gray-700" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4" />
                        <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-1/2" />
                      </div>
                    </div>
                    <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-2/3 mt-4" />
                    <div className="h-8 bg-gray-200 dark:bg-gray-700 rounded mt-5" />
                  </div>
                ))}
              </div>
            ) : displayedJobs.length > 0 ? (
              <div className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-6">
                  {displayedJobs
                    .map((job, index) => {
                      const saved = isJobSaved(job);
                      const appId = resolveApplicationId(job);
                      const tracker = trackerForJob(job);
                      const isApplied = appliedIds.has(job._id) || (job.id ? appliedIds.has(job.id) : false) || Boolean(appId && tracker?.status && tracker.status !== 'saved' && tracker.status !== 'draft');
                      const applyKey = `apply-${job._id}`;
                      const applying = isApplying === applyKey;
                      const progressPercent = liveStatuses[applyKey]?.progress;

                      return (
                      <JobCard
                        key={job._id}
                        job={job}
                        colorIndex={index}
                        isSaved={saved}
                        isApplied={isApplied}
                        applicationMode={applicationMode}
                        saving={savingId === job._id}
                        tracker={tracker}
                        applying={applying}
                        progressPercent={progressPercent}
                        savedViaApply={false}
                        progressLabel={
                          applying
                            ? `Please wait — ${progressPercent ? `${progressPercent}% done` : 'a task is already running for this job'}.`
                            : undefined
                        }
                        onOpenTracker={() => {
                          const resolvedId = appId || (job.id ? resolveApplicationId({ ...job, _id: job.id }) : null);
                          if (resolvedId) {
                            const fullJob = (dashboardData?.jobs || []).find(
                              (j: any) => (j._id || j.id) === resolvedId
                            ) || job;
                            setSelectedTrackerJob({
                              ...fullJob,
                              _id: resolvedId,
                              id: resolvedId,
                              status: tracker?.status || (isApplied ? 'applied' : 'saved'),
                              matchScore: job.matchScore,
                              atsScore: tracker?.atsScore,
                            });
                            setTrackerSidebarOpen(true);
                          } else {
                            router.push('/dashboard/jobs?tab=applications');
                          }
                        }}
                        onOpenDocuments={() => router.push('/dashboard/jobs?tab=docs')}
                        onOpen={() => {
                          const resolvedId = appId || (job.id ? resolveApplicationId({ ...job, _id: job.id }) : null);
                          if (resolvedId) {
                            // Any tracked, saved or applied job: open the full journey sidebar focused on Analysis tab
                            const fullJob = (dashboardData?.jobs || []).find(
                              (j: any) => (j._id || j.id) === resolvedId
                            ) || job;
                            setSelectedTrackerJob({
                              ...fullJob,
                              _id: resolvedId,
                              id: resolvedId,
                              status: tracker?.status || (isApplied ? 'applied' : 'saved'),
                              matchScore: job.matchScore,
                              atsScore: tracker?.atsScore,
                            });
                            setTrackerSidebarOpen(true);
                          } else {
                            // Unsaved/untracked jobs: open the detail modal
                            setSelectedJob(job);
                            setModalOpen(true);
                          }
                        }}
                        onSave={() => handleSaveJob(job)}
                        onPass={saved || isApplied ? undefined : () => {
                          const previousJobs = jobs;
                          setJobs((prev) => prev.filter((j) => j._id !== job._id));
                          fetch('/api/jobs/pass', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ jobId: job._id }),
                          }).then((res) => {
                            if (!res.ok) throw new Error('Failed to pass');
                            toast({
                              title: 'Job Passed',
                              description: `Dismissed ${job.title}`,
                            });
                          }).catch(() => {
                            setJobs(previousJobs);
                            toast({
                              title: 'Error',
                              description: 'Failed to dismiss job. Please try again.',
                              variant: 'destructive',
                            });
                          });
                        }}
                        onApply={() => handleApplyJob(job)}
                        /*
                          Live progress from the shared cache. Keyed by the
                          resolved application id when we have one, falling back
                          to the listing id (which is what `JobApplication.jobId`
                          stores for saved jobs) — `getForJob` checks both key
                          spaces, so either resolves.
                        */
                        progress={getForJob(resolveApplicationId(job) || job._id) ?? null}
                      />
                      );
                    })}

                  {/* Extension card styled as a job card at the end of the loaded batch */}
                  {!filters.savedOnly && (
                    <LimitedOptionsBanner
                      onAddManually={() => {
                        router.push('/dashboard/jobs?tab=applications&action=add-job');
                      }}
                    />
                  )}
                </div>
              </div>
            ) : filters.savedOnly ? (
              <div className="text-center py-16 bg-white dark:bg-[#141810] border border-gray-200 dark:border-white/10 rounded-2xl">
                <Bookmark className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
                <h3 className="text-h3 font-semibold text-gray-900 dark:text-white mb-2">
                  No saved jobs yet
                </h3>
                <p className="text-gray-500 dark:text-gray-400 mb-4 max-w-sm mx-auto text-xs">
                  Click the Save button on any job card in Recommended or Latest to add it to your shortlist.
                </p>
                <button
                  type="button"
                  onClick={() => handleFilterChange({ savedOnly: false, sortBy: 'matchScore' })}
                  className="px-4 py-2 rounded-xl bg-[#013f2e] hover:bg-[#025c43] text-white font-bold text-xs transition-colors shadow-sm"
                >
                  Browse Recommended Jobs
                </button>
              </div>
            ) : (
              <div className="text-center py-16 bg-white dark:bg-[#141810] border border-gray-200 dark:border-white/10 rounded-2xl">
                <Briefcase className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
                <h3 className="text-h3 font-semibold text-gray-900 dark:text-white mb-2">
                  No jobs found
                </h3>
                <p className="text-gray-500 dark:text-gray-400 mb-4">
                  Try adjusting your search criteria or switching region
                </p>
                {suggestedSearches.length > 0 && (
                  <div className="flex flex-wrap justify-center gap-2 mb-4">
                    {suggestedSearches.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => {
                          setFilters((prev) => ({ ...prev, searchText: suggestion }));
                          setPage(1);
                        }}
                        className={`${chipState('idle', 'lg')} font-medium cursor-pointer`}
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                )}
                {!isPaidUser && (
                  <Link
                    href="/linkedin-enhancer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#013f2e] dark:text-[#36D39B] hover:underline"
                  >
                    <Linkedin className="w-3.5 h-3.5" />
                    Optimize your LinkedIn to attract recruiters
                  </Link>
                )}
              </div>
            )}

            {/* Streaming / Infinite Scroll Pagination Indicator */}
            {displayedJobs.length > 0 && (
              <div className="py-6 flex flex-col items-center justify-center gap-3">
                {hasMore ? (
                  <div ref={observerTarget} className="flex flex-col items-center gap-2">
                    {loadingMore ? (
                      <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-white dark:bg-[#141810] border border-gray-200 dark:border-white/10 text-xs font-bold text-gray-700 dark:text-gray-300 shadow-xs">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#013f2e] dark:text-[#36D39B]" />
                        <span>Loading more jobs...</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPage((p) => p + 1)}
                        className="px-5 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 hover:border-[#013f2e]/50 dark:hover:border-[#36D39B]/50 bg-white dark:bg-[#141810] text-xs font-bold text-gray-800 dark:text-gray-200 hover:text-[#013f2e] dark:hover:text-[#36D39B] transition-all shadow-xs"
                      >
                        Load more jobs ({displayedJobs.length} of {total})
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="text-xs font-medium text-gray-400 dark:text-gray-500">
                    You&apos;ve viewed all {displayedJobs.length} {filters.savedOnly ? 'saved' : 'matching'} {displayedJobs.length === 1 ? 'job' : 'jobs'}
                  </div>
                )}
              </div>
            )}

            {/* Job Detail Modal */}
            <JobDetailModal
              job={selectedJob}
              open={modalOpen}
              onOpenChange={setModalOpen}
              isSaved={selectedJob ? isJobSaved(selectedJob) : false}
              isApplied={selectedJob ? appliedIds.has(selectedJob._id) : false}
              applicationMode={applicationMode}
              saving={selectedJob ? savingId === selectedJob._id : false}
              onSave={() => selectedJob && handleSaveJob(selectedJob)}
              onApply={() => selectedJob && handleApplyJob(selectedJob)}
            />

            {/* Journey Sidebar — opens for saved/in-tracker jobs */}
            {trackerSidebarOpen && selectedTrackerJob && (() => {
              const fullJob = (dashboardData?.jobs || []).find(
                (j: any) => (j._id || j.id) === (selectedTrackerJob._id || selectedTrackerJob.id)
              ) || selectedTrackerJob;
              const jobJourneys = (dashboardData?.journeys || []).filter(
                (j: any) => j.jobId === fullJob._id || j.jobId === fullJob.id
              );
              return (
                <JobSidebar
                  job={fullJob}
                  journeys={jobJourneys}
                  openContext={{ initialTab: 'analytics' }}
                  onClose={() => {
                    setTrackerSidebarOpen(false);
                    setSelectedTrackerJob(null);
                    clearSidebarUrlParams(router);
                  }}
                  onRefresh={() => {
                    fetchJobs(true, true);
                  }}
                />
              );
            })()}

            {/* Portal Connect Modal */}
            {connectModalOpen && (
              <PortalConnectModal
                portal={selectedConnectPortal}
                isOpen={connectModalOpen}
                onClose={() => setConnectModalOpen(false)}
                onSuccess={() => {
                  fetchPortalConnections();
                  fetchJobs(false, true);
                }}
              />
            )}
          </div>
          )
        )}

        {activeTab === 'applications' && (
          <ApplicationsPanel metrics={metrics} userId={userId} />
        )}

        {activeTab === 'comms' && (
          // Height comes from the flex chain above (`flex-1 min-h-0`), not from a
          // magic number.
          //
          // This previously read `h-[calc(100vh-320px)] min-h-[520px]`. The 320px
          // was a stale estimate of the chrome above the panel (header h-14,
          // frame py-5, header block, space-y-6, frame padding) — the real total
          // is ~192px. So the wrapper was ~122px shorter than the space actually
          // available, which is the dead area that appeared below the email list
          // and got worse as the viewport got taller. `min-h-[520px]` also
          // silently overrode the calc on shorter viewports.
          //
          // `min-h-0` is required: without it a flex item refuses to shrink below
          // its content size and the chain does nothing.
          //
          // No bottom padding here. There used to be a `pb-6`, which stacked on the
          // route shell's `py-4 md:py-6` and left 48px under the panel against the
          // 24px `gap-6` above it — measured on a 2x screenshot as 99 device px
          // (panel edge y=193 to card edge y=292). The shell already supplies the
          // bottom spacing for every tab, so this wrapper only insets horizontally.
          <div className="flex-1 min-h-0 flex flex-col px-6">
            <CommsPanel
              initialJobId={
                (searchParams.get('tab') === 'comms' || searchParams.get('tab') === 'communications')
                  ? (searchParams.get('jobId') || searchParams.get('job') || undefined)
                  : undefined
              }
            />
          </div>
        )}

        {(activeTab === 'docs' || (activeTab as string) === 'documents') && (
          <ResumeEnhancerProvider>
            <ATSProvider>
              <DocumentsDashboardView />
            </ATSProvider>
          </ResumeEnhancerProvider>
        )}

        {activeTab === 'settings' && (
          <div className="space-y-6">
            <AutoApplyPanel userId={userId} onProfileSaved={() => {
              invalidateJobCache();
              fetch('/api/job-search-profile')
                .then((res) => (res.ok ? res.json() : null))
                .then((data) => {
                  if (data?.profile) {
                    setUserPreferences(data.profile);
                    setAutoApplyEnabled(data.profile.autoApplyEnabled === true);
                    if (Array.isArray(data.profile.locations)) {
                      const { countries: savedCountries } = splitCountriesAndCities(data.profile.locations);
                      if (savedCountries.length > 0) {
                        setCountries(savedCountries);
                        try {
                          localStorage.setItem(SAVED_COUNTRIES_STORAGE_KEY, JSON.stringify(savedCountries));
                        } catch {}
                      }
                    }
                    if (Array.isArray(data.profile.workplaceTypes)) {
                      const savedWp = normalizeWorkplaceTypes(data.profile.workplaceTypes);
                      setFilters((prev) => ({
                        ...prev,
                        workplaceType: savedWp.length > 0 ? savedWp : undefined,
                      }));
                    }
                  }
                })
                .catch(() => {});
              if (countriesReady) {
                setPage(1);
                fetchJobs(false, true);
              }
            }} />
          </div>
        )}

        {/* Entitlement Notice / Outcome Modal */}
        <EntitlementNotice
          isOpen={entitlementNoticeOpen}
          onClose={() => setEntitlementNoticeOpen(false)}
          data={entitlementNoticeData}
        />
      </div>
    </div>
  );
}
