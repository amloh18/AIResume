'use client';

import React, { useState, useEffect } from 'react';
import {
  Zap,
  Target,
  MapPin,
  Clock,
  X,
  Save,
  CheckCircle2,
  Briefcase,
  DollarSign,
  Loader2,
  ChevronDown,
  Sparkles,
  Check,
  Calendar,
  Lock,
  Mail,
} from 'lucide-react';
import toast from '@/lib/hot-toast';
import Link from 'next/link';
import { ConnectedJobAccounts } from '@/components/dashboard/settings/ConnectedJobAccounts';
import { usePaymentModal } from '@/contexts/PaymentModalContext';
import ContextualLimitModal from './ContextualLimitModal';
import VoiceAndWatchlistCard from './VoiceAndWatchlistCard';
import type { UserEntitlements } from '@/lib/services/entitlement-service';
import {
  deriveRemoteOnly,
  normalizeWorkplaceData,
  normalizeWorkplaceTypes,
  splitCountriesAndCities,
  workplaceLabelToId,
  WORKPLACE_ID_TO_LABEL,
  SAVED_COUNTRIES_STORAGE_KEY,
  JOB_SEARCH_PROFILE_UPDATED_EVENT,
  type WorkplaceType,
} from '@/lib/jobs/workplace';
import { CountrySelector, COUNTRIES_LIST } from '@/components/jobs/CountrySelector';
import { readSessionCache, writeSessionCache } from '@/lib/utils/session-cache';
import { formatResetLabel } from '@/lib/utils/reset-countdown';
import { useEntitlements } from '@/lib/hooks/useEntitlements';

interface DailyAutoApplyPreferences {
  enabled: boolean;
  dailyLimit: number;
  windowStart: string;
  windowEnd: string;
  timezone: string;
  emailReportEnabled: boolean;
  lastRunDate?: string;
  lastRunAt?: string;
  lastReportDate?: string;
  lastReportSentAt?: string;
}

interface AutoApplyPreferences {
  enabled: boolean;
  targetRoles: string[];
  locations: string[];
  workplaceTypes: ('remote' | 'hybrid' | 'onsite')[];
  remoteOnly: boolean;
  minSalary: number;
  salaryCurrency: string;
  experienceYears: number;
  maxNoticePeriodDays: number;
  maxPerDay: number;
  useTailoredCV: boolean;
  useCoverLetter: boolean;
  autoAnswerQuestions: boolean;
  enabledPortals: ('naukri' | 'indeed' | 'linkedin' | 'greenhouse' | 'adzuna' | 'lever' | 'ashby' | 'workable')[];
  searchIntensity: 'browsing' | 'exploring' | 'active' | 'aggressive';
  expectedApplicationsPerMonth: number;
  applicationMode: 'find_only' | 'manual_review' | 'automatic';
  defaultJobsTab: 'discover' | 'applications';
  dailyAutoApply: DailyAutoApplyPreferences;
}

interface AutoApplyPanelProps {
  userId?: string;
  region?: 'UK' | 'India';
  onProfileSaved?: () => void;
}

const CURRENCY_CONFIG: Record<
  string,
  { label: string; symbol: string; unit: string; presets: number[]; defaultVal: number }
> = {
  INR_LPA: {
    label: 'Indian Rupee (INR)',
    symbol: '₹',
    unit: 'LPA',
    presets: [8, 12, 18, 25, 35, 50],
    defaultVal: 15,
  },
  GBP: {
    label: 'British Pound (GBP)',
    symbol: '£',
    unit: '/year',
    presets: [45000, 65000, 85000, 110000, 140000],
    defaultVal: 65000,
  },
  USD: {
    label: 'US Dollar (USD)',
    symbol: '$',
    unit: '/year',
    presets: [60000, 90000, 120000, 150000, 200000],
    defaultVal: 90000,
  },
  EUR: {
    label: 'Euro (EUR)',
    symbol: '€',
    unit: '/year',
    presets: [50000, 70000, 90000, 120000],
    defaultVal: 70000,
  },
};

// Workplace setup is a canonical field (`workplaceTypes` on the profile); the
// normalization/derivation logic lives in @/lib/jobs/workplace.

const EXPERIENCE_TIERS = [
  { label: 'Entry Level', range: '0–2 years', minYears: 1 },
  { label: 'Mid-level', range: '3–5 years', minYears: 3 },
  { label: 'Senior', range: '5–8 years', minYears: 5 },
  { label: 'Lead / Principal', range: '8+ years', minYears: 8 },
];

export function AutoApplyPanel({ userId, region, onProfileSaved }: AutoApplyPanelProps) {
  // ── Session-cache keys ──────────────────────────────────────────────────
  // Leaving the Settings tab unmounts this panel, and every remount re-ran both
  // fetches: a skeleton flash plus a reset of anything typed but not yet saved.
  // These keys let a remount reuse what this page load already fetched. A browser
  // refresh starts empty — that is the "refresh reloads" half of the contract — and
  // a save still re-reads entitlements from the server, which is the other half.
  // Namespaced by user because the store is process-wide.
  const prefsCacheKey = `autoapply-prefs:${userId || 'anon'}`;
  const entitlementsCacheKey = `autoapply-entitlements:${userId || 'anon'}`;

  // Seed the skeleton flag from the cache so a revisit renders the real layout on
  // the first paint instead of flashing a placeholder for a frame.
  const [loading, setLoading] = useState(
    () => !readSessionCache(prefsCacheKey) || !readSessionCache(entitlementsCacheKey)
  );
  const [saving, setSaving] = useState(false);
  const [newRole, setNewRole] = useState('');
  const [entitlements, setEntitlements] = useState<UserEntitlements | null>(null);
  const [limitModalOpen, setLimitModalOpen] = useState(false);

  // Declared with the other hooks, not next to the usage block it feeds: the render
  // below returns a skeleton early, so a hook called after that would change hook
  // order between the loading and loaded renders.
  const { getAutoApplyUsage, plan: currentPlan, planLabel } = useEntitlements();
  const { openPaymentModal } = usePaymentModal();
  
  const [whatHappensOpen, setWhatHappensOpen] = useState(false);

  const [preferences, setPreferences] = useState<AutoApplyPreferences>({
    enabled: false,
    targetRoles: ['Software Engineer', 'Full Stack Developer', 'Frontend Developer'],
    locations: ['London', 'Bangalore'],
    workplaceTypes: ['remote'],
    remoteOnly: true,
    minSalary: 12,
    salaryCurrency: 'INR_LPA',
    experienceYears: 3,
    maxNoticePeriodDays: 30,
    maxPerDay: 25,
    useTailoredCV: true,
    useCoverLetter: true,
    autoAnswerQuestions: true,
    enabledPortals: ['naukri', 'indeed', 'greenhouse', 'adzuna'],
    searchIntensity: 'exploring',
    expectedApplicationsPerMonth: 50,
    applicationMode: 'manual_review',
    defaultJobsTab: 'discover',
    dailyAutoApply: {
      enabled: false,
      dailyLimit: 15,
      windowStart: '09:00',
      windowEnd: '18:00',
      timezone:
        typeof Intl !== 'undefined'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
          : 'UTC',
      emailReportEnabled: true,
    },
  });

  /*
    30s re-render tick so the reset countdown ("Resets in 5h 12m") stays live.
    Declared before the `loading` early-return below — hooks must run on every
    render regardless of which branch paints.
  */
  const [, forceTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => forceTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const [savedPreferences, setSavedPreferences] = useState<string>('');
  // Gates the mirror effect below. Until the first load has published real data,
  // `preferences` still holds the built-in defaults, and caching those would let a
  // later remount hydrate defaults and skip the fetch — presenting the defaults as
  // if they were the user's saved settings.
  const [dataLoaded, setDataLoaded] = useState(false);

  useEffect(() => {
    const cachedPrefs = readSessionCache<{
      preferences: AutoApplyPreferences;
      savedPreferences: string;
    }>(prefsCacheKey);
    const cachedEntitlements = readSessionCache<UserEntitlements>(entitlementsCacheKey);

    if (cachedPrefs) {
      setPreferences(cachedPrefs.preferences);
      setSavedPreferences(cachedPrefs.savedPreferences);
    }
    if (cachedEntitlements) setEntitlements(cachedEntitlements);

    // Fetch only the parts this page load is genuinely missing, so a revisit is
    // instant rather than a second full round trip.
    const pending: Promise<unknown>[] = [];
    if (!cachedPrefs) pending.push(fetchPreferences());
    if (!cachedEntitlements) pending.push(fetchEntitlements());

    if (pending.length === 0) {
      setLoading(false);
      setDataLoaded(true);
      return;
    }

    setLoading(true);
    Promise.all(pending).finally(() => {
      setLoading(false);
      setDataLoaded(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsCacheKey, entitlementsCacheKey]);

  // Keep the cache in step with what is on screen — including edits the user has
  // typed but not yet saved, which is what makes a tab switch feel like nothing
  // happened. There is one key per user, so unlike the comms list there is no
  // "which filter owns this snapshot" ambiguity to guard against here.
  useEffect(() => {
    if (!dataLoaded) return;
    writeSessionCache(prefsCacheKey, { preferences, savedPreferences });
  }, [dataLoaded, preferences, savedPreferences, prefsCacheKey]);

  // Keep synced with changes made on the Jobs page (CountrySelector / Workplace pills)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleExternalProfileUpdate = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (!detail || detail.source === 'autoapply-panel') return;
      setPreferences((prev) => {
        const nextLocations = Array.isArray(detail.locations) ? detail.locations : prev.locations;
        const nextWorkplaceTypes = Array.isArray(detail.workplaceTypes)
          ? normalizeWorkplaceTypes(detail.workplaceTypes)
          : prev.workplaceTypes;
        const next: AutoApplyPreferences = {
          ...prev,
          locations: nextLocations,
          workplaceTypes: nextWorkplaceTypes,
          remoteOnly:
            typeof detail.remoteOnly === 'boolean'
              ? detail.remoteOnly
              : deriveRemoteOnly(nextWorkplaceTypes),
        };
        setSavedPreferences((prevSaved) => {
          if (!prevSaved) return prevSaved;
          try {
            const parsed = JSON.parse(prevSaved);
            return JSON.stringify({
              ...parsed,
              locations: next.locations,
              workplaceTypes: next.workplaceTypes,
              remoteOnly: next.remoteOnly,
            });
          } catch {
            return prevSaved;
          }
        });
        return next;
      });
    };
    window.addEventListener(JOB_SEARCH_PROFILE_UPDATED_EVENT, handleExternalProfileUpdate);
    return () => {
      window.removeEventListener(JOB_SEARCH_PROFILE_UPDATED_EVENT, handleExternalProfileUpdate);
    };
  }, []);

  const fetchEntitlements = async () => {
    try {
      const res = await fetch('/api/entitlements');
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.entitlements) {
          setEntitlements(data.entitlements);
          writeSessionCache(entitlementsCacheKey, data.entitlements);
        }
      }
    } catch (e) {
      console.error('Failed to load entitlements:', e);
    }
  };

  const fetchPreferences = async () => {
    try {
      const res = await fetch('/api/job-search-profile');
      if (res.ok) {
        const json = await res.json();
        if (json.profile) {
          const { _id, userId, __v, profileVersion, createdAt, updatedAt, id, ...profileFields } = json.profile;
          const { workplaceTypes: normalizedWorkplaceTypes, locations: normalizedLocations } = normalizeWorkplaceData(
            json.profile.workplaceTypes,
            json.profile.locations || []
          );
          const effectiveWorkplaceTypes: WorkplaceType[] =
            normalizedWorkplaceTypes.length > 0 ? normalizedWorkplaceTypes : preferences.workplaceTypes;
          const loadedPrefs: AutoApplyPreferences = {
            ...preferences,
            ...profileFields,
            enabled: profileFields.autoApplyEnabled ?? profileFields.enabled ?? false,
            locations: normalizedLocations,
            workplaceTypes: effectiveWorkplaceTypes,
            // Keep the canonical `remoteOnly` flag coherent with the workplace
            // selection: exclusively remote = remote-only constraint.
            remoteOnly: deriveRemoteOnly(effectiveWorkplaceTypes),
            salaryCurrency: json.profile.salaryCurrency || 'INR_LPA',
            dailyAutoApply: {
              enabled: Boolean(profileFields.dailyAutoApply?.enabled),
              dailyLimit: Math.min(50, Math.max(1, Number(profileFields.dailyAutoApply?.dailyLimit ?? 15))),
              windowStart: profileFields.dailyAutoApply?.windowStart || '09:00',
              windowEnd: profileFields.dailyAutoApply?.windowEnd || '18:00',
              timezone:
                profileFields.dailyAutoApply?.timezone ||
                preferences.dailyAutoApply.timezone ||
                'UTC',
              emailReportEnabled: profileFields.dailyAutoApply?.emailReportEnabled ?? true,
              lastRunDate: profileFields.dailyAutoApply?.lastRunDate,
              lastRunAt: profileFields.dailyAutoApply?.lastRunAt,
              lastReportDate: profileFields.dailyAutoApply?.lastReportDate,
              lastReportSentAt: profileFields.dailyAutoApply?.lastReportSentAt,
            },
          };
          setPreferences(loadedPrefs);
          setSavedPreferences(JSON.stringify(loadedPrefs));
          writeSessionCache(prefsCacheKey, {
            preferences: loadedPrefs,
            savedPreferences: JSON.stringify(loadedPrefs),
          });
        }
      }
    } catch (error) {
      console.error('Failed to load auto-apply preferences:', error);
    }
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      // Belt & braces: never persist workplace labels inside `locations` —
      // they belong in `workplaceTypes` only.
      const payload = {
        ...preferences,
        autoApplyEnabled: preferences.enabled,
        locations: preferences.locations.filter((l) => !workplaceLabelToId(l.trim())),
        dailyAutoApply: {
          enabled: currentPlan === 'focused' && preferences.enabled ? preferences.dailyAutoApply.enabled : false,
          dailyLimit: Math.min(50, Math.max(1, Math.round(preferences.dailyAutoApply.dailyLimit || 15))),
          windowStart: preferences.dailyAutoApply.windowStart,
          windowEnd: preferences.dailyAutoApply.windowEnd,
          timezone: preferences.dailyAutoApply.timezone || 'UTC',
          emailReportEnabled: preferences.dailyAutoApply.emailReportEnabled,
        },
      };
      const res = await fetch('/api/job-search-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileData: payload }),
      });

      if (!res.ok) {
        const errorBody = await res.json().catch(() => ({}));
        console.error('[AutoApplyPanel] Save failed:', res.status, errorBody);
        throw new Error(errorBody.error || errorBody.details?.join(', ') || 'Failed to save preferences');
      }
      toast.success('Preferences saved');
      setSavedPreferences(JSON.stringify(preferences));
      const { countries: savedCountries } = splitCountriesAndCities(payload.locations);
      if (typeof window !== 'undefined') {
        try {
          if (savedCountries.length > 0) {
            localStorage.setItem(SAVED_COUNTRIES_STORAGE_KEY, JSON.stringify(savedCountries));
          } else {
            localStorage.removeItem(SAVED_COUNTRIES_STORAGE_KEY);
          }
        } catch {}
        window.dispatchEvent(
          new CustomEvent(JOB_SEARCH_PROFILE_UPDATED_EVENT, {
            detail: {
              source: 'autoapply-panel',
              locations: payload.locations,
              workplaceTypes: preferences.workplaceTypes,
              remoteOnly: preferences.remoteOnly,
            },
          })
        );
      }
      await fetchEntitlements();
      onProfileSaved?.();
    } catch (error: any) {
      console.error('[AutoApplyPanel] Save error:', error);
      toast.error(error.message || 'Could not save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleAddRole = (roleToAdd?: string) => {
    const r = (roleToAdd || newRole).trim();
    if (!r) return;
    if (preferences.targetRoles.includes(r)) {
      setNewRole('');
      return;
    }
    setPreferences((prev) => ({
      ...prev,
      targetRoles: [...prev.targetRoles, r],
    }));
    setNewRole('');
  };

  const handleRemoveRole = (role: string) => {
    setPreferences((prev) => ({
      ...prev,
      targetRoles: prev.targetRoles.filter((r) => r !== role),
    }));
  };

  const syncLocationAndWorkplace = (nextLocations: string[], nextWorkplaceTypes: WorkplaceType[]) => {
    const nextRemoteOnly = deriveRemoteOnly(nextWorkplaceTypes);
    const cleanLocations = nextLocations.filter((l) => !workplaceLabelToId(l.trim()));
    const { countries: nextCountries } = splitCountriesAndCities(cleanLocations);

    setSavedPreferences((prevSaved) => {
      if (!prevSaved) return prevSaved;
      try {
        const parsed = JSON.parse(prevSaved);
        return JSON.stringify({
          ...parsed,
          locations: cleanLocations,
          workplaceTypes: nextWorkplaceTypes,
          remoteOnly: nextRemoteOnly,
        });
      } catch {
        return prevSaved;
      }
    });

    if (typeof window !== 'undefined') {
      try {
        if (nextCountries.length > 0) {
          localStorage.setItem(SAVED_COUNTRIES_STORAGE_KEY, JSON.stringify(nextCountries));
        } else {
          localStorage.removeItem(SAVED_COUNTRIES_STORAGE_KEY);
        }
      } catch {}
      window.dispatchEvent(
        new CustomEvent(JOB_SEARCH_PROFILE_UPDATED_EVENT, {
          detail: {
            source: 'autoapply-panel',
            locations: cleanLocations,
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
          locations: cleanLocations,
          workplaceTypes: nextWorkplaceTypes,
          remoteOnly: nextRemoteOnly,
        },
      }),
    }).catch(() => {});
  };

  const handleCountriesSelect = (nextCountries: string[]) => {
    const { cities } = splitCountriesAndCities(preferences.locations);
    const nextLocations = [...nextCountries, ...cities];
    setPreferences((prev) => ({
      ...prev,
      locations: nextLocations,
    }));
    syncLocationAndWorkplace(nextLocations, preferences.workplaceTypes);
  };

  const handleRemoveLocation = (loc: string) => {
    const nextLocations = preferences.locations.filter((l) => l !== loc);
    setPreferences((prev) => ({
      ...prev,
      locations: nextLocations,
    }));
    syncLocationAndWorkplace(nextLocations, preferences.workplaceTypes);
  };

  const toggleWorkplace = (type: string) => {
    const id: WorkplaceType = workplaceLabelToId(type) || (type.toLowerCase() as WorkplaceType);
    const has = preferences.workplaceTypes.includes(id);
    const nextWorkplaceTypes = has
      ? preferences.workplaceTypes.filter((t) => t !== id)
      : [...preferences.workplaceTypes, id];
    const nextRemoteOnly = deriveRemoteOnly(nextWorkplaceTypes);
    setPreferences((prev) => ({
      ...prev,
      workplaceTypes: nextWorkplaceTypes,
      remoteOnly: nextRemoteOnly,
    }));
    syncLocationAndWorkplace(preferences.locations, nextWorkplaceTypes);
  };

  // UI-first loading state: render the real settings layout (headings + card
  // shells) immediately, with pulsing placeholders inside — data fills in after.
  if (loading) {
    return (
      <div className="w-full max-w-[1600px] mx-auto space-y-6 pb-12" aria-busy="true">
        {/* ROW 1: Application Automation + Your Auto-Apply Profile */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm flex flex-col space-y-5">
            <div className="flex items-center gap-2 flex-wrap">
              <Zap className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">Application Automation</h2>
            </div>
            <div className="space-y-2.5 animate-pulse">
              <div className="h-3.5 w-3/4 bg-gray-100 dark:bg-gray-900 rounded" />
              <div className="h-3.5 w-2/3 bg-gray-100 dark:bg-gray-900 rounded" />
              <div className="h-9 w-28 bg-gray-100 dark:bg-gray-900 rounded-xl mt-2" />
            </div>
          </div>
          <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm flex flex-col space-y-5">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">Your Auto-Apply Profile</h3>
            </div>
            <div className="space-y-3 animate-pulse">
              <div className="h-3.5 w-4/5 bg-gray-100 dark:bg-gray-900 rounded" />
              <div className="h-3.5 w-2/3 bg-gray-100 dark:bg-gray-900 rounded" />
              <div className="h-9 w-32 bg-gray-100 dark:bg-gray-900 rounded-xl mt-2" />
            </div>
          </div>
        </div>

        {/* ROW 2: Connected Job Accounts */}
        {/* Renders its own loading skeleton, so it needs no branch here. */}
        <ConnectedJobAccounts />

        {/* ROW 3: Roles + Locations */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm flex flex-col space-y-4">
            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Roles You&apos;re Targeting</h3>
            <div className="flex flex-wrap gap-2 animate-pulse">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-8 w-24 bg-gray-100 dark:bg-gray-900 rounded-full" />
              ))}
            </div>
          </div>
          <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm flex flex-col space-y-4">
            <div className="flex items-center gap-2">
              <MapPin className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">Where Do You Want to Work?</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">We&apos;ll prioritize jobs you can realistically work from.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 animate-pulse">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-8 w-20 bg-gray-100 dark:bg-gray-900 rounded-full" />
              ))}
            </div>
          </div>
        </div>

        {/* ROW 4: Salary + Experience & Availability */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm space-y-4">
            <div className="flex items-center gap-2">
              <DollarSign className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">Target Salary</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">We&apos;ll filter out roles below your target.</p>
              </div>
            </div>
            <div className="h-10 bg-gray-100 dark:bg-gray-900 rounded-xl animate-pulse" />
          </div>
          <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm space-y-4">
            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Experience &amp; Availability</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-14 bg-gray-100 dark:bg-gray-900 rounded-xl animate-pulse" />
              ))}
            </div>
          </div>
        </div>

      </div>
    );
  }

  /*
    The per-portal card list that used to live here moved into
    `ConnectedJobAccounts`, along with the connect / sync / disconnect handlers.

    It had to go rather than be adapted: it carried a hardcoded capability map
    (`applicationAutomation: true` for Naukri and Indeed) that the cards rendered
    as "Automated application support" — a feature that does not exist — and it
    was the second copy of connection state in this file.
  */

  const currentCurrency = CURRENCY_CONFIG[preferences.salaryCurrency] || CURRENCY_CONFIG.INR_LPA;
  
  /*
    Usage comes from the entitlement engine, not from `/api/entitlements`.

    `/api/entitlements` is the legacy resolver: it reports a flat "500" for an admin
    plan and its own per-plan buckets, which is why this card read "1 of 500 used"
    while the Jobs Hub pill read "1 / 50" and the Dashboard strip read "0 used ·
    Unlimited" — three numbers, one quota. `getAutoApplyUsage()` resolves the cap
    that actually binds for the plan (Focused → daily, Starter/Free → monthly), and
    it is the same call the Jobs Hub and the Dashboard strips use.

    `entitlements` is still fetched because ContextualLimitModal needs the legacy
    shape for its upgrade copy; it no longer drives any number on this card.
  */
  const autoApplyQuota = getAutoApplyUsage();
  const isStarter = currentPlan === 'starter';
  const usedCount = autoApplyQuota.used;
  const limitCount = autoApplyQuota.limit;
  const remainingCount = autoApplyQuota.isUnlimited
    ? null
    : Math.max(0, limitCount - usedCount);

  const percentUsed = !autoApplyQuota.isUnlimited && limitCount > 0
    ? Math.min(100, Math.round((usedCount / limitCount) * 100))
    : 0;

  const resetAtDate = autoApplyQuota.resetAt;
  const resetCountdown = formatResetLabel(resetAtDate, 'Resets');
  const resetDateDisplay = resetCountdown
    ?? (resetAtDate
      ? new Date(resetAtDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      : isStarter ? 'end of month' : 'tomorrow at midnight');
  const resetDateTooltip = resetAtDate
    ? new Date(resetAtDate).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : undefined;

  const hasChanges = JSON.stringify(preferences) !== savedPreferences && savedPreferences !== '';
  
  const { countries: selectedCountries, cities: cityLocations } = splitCountriesAndCities(
    preferences.locations
  );
  const workplacePrefs = preferences.workplaceTypes.map((t) => WORKPLACE_ID_TO_LABEL[t] || t);

  const getExperienceLabel = (years: number) => {
    const tier = EXPERIENCE_TIERS.slice().reverse().find(t => years >= t.minYears);
    return tier ? tier.label : 'Entry Level (0–2 years)';
  };

  const getAvailabilityLabel = (days: number) => {
    if (days === 0) return 'Available immediately';
    return `Available within ${days} days`;
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6 pb-12">
      {/* ========================================================================= */}
      {/* ROW 1: Two Column Layout: Application Automation & Auto-Apply Profile    */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Column 1: Application Automation */}
        <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            {/* Header & Toggle */}
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Zap className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
                  <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                    Application Automation
                  </h2>
                </div>
                
                <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 leading-relaxed pt-1">
                  {preferences.enabled 
                    ? 'Auto-Apply is active. BuildAIResume will automatically apply to matching jobs within your plan limit.'
                    : 'Auto-Apply is paused. Job discovery and preparation continue, but applications won\'t be submitted automatically.'
                  }
                </p>
              </div>

              {/* Custom Pill Toggle Switch */}
              <button
                type="button"
                onClick={() =>
                  setPreferences((p) => ({
                    ...p,
                    enabled: !p.enabled,
                    dailyAutoApply: !p.enabled
                      ? p.dailyAutoApply
                      : { ...p.dailyAutoApply, enabled: false },
                  }))
                }
                aria-label="Toggle Auto-Apply"
                className={`relative inline-flex h-8 w-14 items-center rounded-full transition-colors shrink-0 ${
                  preferences.enabled
                    ? 'bg-lime-500'
                    : 'bg-gray-300 dark:bg-gray-700'
                }`}
              >
                <div
                  className={`w-6 h-6 bg-white dark:bg-black rounded-full shadow-md transition-transform absolute top-1 ${
                    preferences.enabled ? 'translate-x-7' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Resume action if paused */}
            {!preferences.enabled && (
              <button
                type="button"
                onClick={() => setPreferences((p) => ({ ...p, enabled: true }))}
                className="text-xs font-bold text-lime-600 dark:text-[#013f2e] hover:underline block"
              >
                Resume Auto-Apply →
              </button>
            )}

            {/* Collapsible Info Accordion */}
            <div className="pt-1">
              <button 
                type="button"
                onClick={() => setWhatHappensOpen(!whatHappensOpen)}
                className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 transition-colors"
              >
                <span>What happens when Auto-Apply is active?</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${whatHappensOpen ? 'rotate-180' : ''}`} />
              </button>
              
              {whatHappensOpen && (
                <ul className="mt-2.5 space-y-1.5 text-xs text-gray-600 dark:text-gray-400 border-l-2 border-lime-500/30 pl-3">
                  <li>• Find matching jobs from connected accounts</li>
                  <li>• Prepare a tailored CV for each role</li>
                  <li>• Prepare a tailored cover letter</li>
                  <li>• Complete supported application forms</li>
                  <li>• Submit within your application limit</li>
                  <li>• Track progress in your Application Tracker</li>
                </ul>
              )}
            </div>
          </div>

          {/* Live Usage Progress Block */}
          <div className="p-4 rounded-2xl bg-gray-50 dark:bg-white/[0.02] border border-gray-100 dark:border-white/5 space-y-2 mt-auto">
            <div className="flex items-center justify-between text-xs sm:text-sm">
              <span className="inline-flex items-center gap-2 font-bold text-gray-900 dark:text-white">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    preferences.enabled ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'
                  }`}
                  aria-label={preferences.enabled ? 'Auto-Apply active' : 'Auto-Apply paused'}
                />
                <span>
                  {currentPlan === 'focused' ? 'Auto-Apply today' : 'Applications this month'}
                </span>
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-gray-200/60 dark:bg-white/10 text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                {planLabel} · {entitlements?.billingInterval === 'yearly' ? 'Yearly' : 'Monthly'}
              </span>
            </div>

            <div className="w-full bg-gray-200 dark:bg-white/10 rounded-full h-2 overflow-hidden">
              <div
                className={`h-2 rounded-full transition-all duration-500 ${
                  percentUsed >= 100
                    ? 'bg-red-500'
                    : percentUsed >= 80
                    ? 'bg-amber-500'
                    : 'bg-[#013f2e]'
                }`}
                style={{ width: `${percentUsed}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
              <span className="font-medium text-gray-700 dark:text-gray-300">
                {autoApplyQuota.isUnlimited
                  ? `${usedCount} used · Unlimited`
                  : `${usedCount} of ${limitCount} used · ${remainingCount} remaining`}
              </span>
              <span
                className={resetCountdown ? 'font-semibold' : undefined}
                title={resetDateTooltip}
              >
                {resetDateDisplay}
              </span>
            </div>

            {remainingCount !== null && remainingCount <= 0 && resetCountdown && (
              <div className="pt-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>Limit reached — new applications unlock when your quota {resetCountdown.toLowerCase()}</span>
              </div>
            )}
            
            <div className="pt-1 flex justify-end">
              <Link
                href="/dashboard/settings?tab=membership"
                className="text-[11px] font-bold text-lime-600 dark:text-lime-400 hover:underline transition-colors"
              >
                Manage subscription →
              </Link>
            </div>
          </div>
        </div>

        {/* Column 2: Your Auto-Apply Profile */}
        <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                Your Auto-Apply Profile
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 leading-relaxed">
              This is the live criteria BuildAIResume uses to discover and submit matching roles.
            </p>
            
            <div className="space-y-2.5 pt-2 text-xs sm:text-sm text-gray-700 dark:text-gray-300 font-medium">
              {preferences.targetRoles.length > 0 && (
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-lime-600 dark:text-[#013f2e] mt-0.5 shrink-0" />
                  <div>
                    <span className="text-xs text-gray-400 dark:text-gray-500 uppercase tracking-wider font-bold block">Target Roles</span>
                    <span className="font-bold text-gray-900 dark:text-white">{preferences.targetRoles.join(', ')}</span>
                  </div>
                </div>
              )}
              
              {(selectedCountries.length > 0 || cityLocations.length > 0 || workplacePrefs.length > 0) && (
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-lime-600 dark:text-[#013f2e] mt-0.5 shrink-0" />
                  <div>
                    <span className="text-xs text-gray-400 dark:text-gray-500 uppercase tracking-wider font-bold block">Locations & Workplace</span>
                    <span>
                      {[
                        selectedCountries.join(', '),
                        cityLocations.join(', '),
                        workplacePrefs.join(' / '),
                      ].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                </div>
              )}
              
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-lime-600 dark:text-[#013f2e] mt-0.5 shrink-0" />
                <div>
                  <span className="text-xs text-gray-400 dark:text-gray-500 uppercase tracking-wider font-bold block">Target Minimum Salary</span>
                  <span className="font-bold text-gray-900 dark:text-white">
                    {currentCurrency.symbol}{preferences.minSalary?.toLocaleString()} {currentCurrency.unit}+
                  </span>
                </div>
              </div>
              
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-lime-600 dark:text-[#013f2e] mt-0.5 shrink-0" />
                <div>
                  <span className="text-xs text-gray-400 dark:text-gray-500 uppercase tracking-wider font-bold block">Seniority & Availability</span>
                  <span>
                    {getExperienceLabel(preferences.experienceYears)} · {getAvailabilityLabel(preferences.maxNoticePeriodDays)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-lime-50/50 dark:bg-lime-950/20 border border-lime-500/20 text-xs text-gray-700 dark:text-gray-300 flex items-center justify-between gap-2 mt-auto">
            <span className="text-lime-900 dark:text-lime-200 font-medium">
              Profile updates sync automatically across all matching algorithms.
            </span>
            <span className="text-[10px] font-bold text-lime-700 dark:text-lime-400 bg-lime-500/20 px-2 py-0.5 rounded-md shrink-0">
              Live
            </span>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* Daily Job Application Schedule (Focused Plan Only)                        */}
      {/* ========================================================================= */}
      <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <Calendar className="w-5 h-5 text-lime-600 dark:text-lime-400" />
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                Daily Job Application
              </h3>
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-lime-500/15 text-lime-700 dark:text-lime-400 border border-lime-500/30">
                Focused Plan
              </span>
              {currentPlan === 'focused' && (
                <span
                  className={`px-2.5 py-0.5 rounded-md text-xs font-bold border flex items-center gap-1.5 ${
                    preferences.enabled && preferences.dailyAutoApply.enabled
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-white/10'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      preferences.enabled && preferences.dailyAutoApply.enabled
                        ? 'bg-emerald-500'
                        : 'bg-gray-400'
                    }`}
                  />
                  {preferences.enabled && preferences.dailyAutoApply.enabled ? 'Scheduled' : 'Off'}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 leading-relaxed max-w-2xl">
              Automatically applies to qualified matches every day inside your chosen time window, respecting your daily cap and counting against your Focused daily Auto-Apply allowance ({limitCount > 0 ? limitCount : 50}/day). Sends an email metrics report once your daily window completes.
            </p>
          </div>

          {currentPlan === 'focused' ? (
            <button
              type="button"
              onClick={() =>
                setPreferences((p) => {
                  const nextDaily = !p.dailyAutoApply.enabled;
                  return {
                    ...p,
                    enabled: nextDaily ? true : p.enabled,
                    dailyAutoApply: {
                      ...p.dailyAutoApply,
                      enabled: nextDaily,
                    },
                  };
                })
              }
              aria-label="Toggle Daily Job Application"
              className={`relative inline-flex h-8 w-14 items-center rounded-full transition-colors shrink-0 ${
                preferences.enabled && preferences.dailyAutoApply.enabled
                  ? 'bg-lime-500'
                  : 'bg-gray-300 dark:bg-gray-700'
              }`}
            >
              <div
                className={`w-6 h-6 bg-white dark:bg-black rounded-full shadow-md transition-transform absolute top-1 ${
                  preferences.enabled && preferences.dailyAutoApply.enabled
                    ? 'translate-x-7'
                    : 'translate-x-1'
                }`}
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                openPaymentModal({
                  preselectedPlanKey: 'focused_monthly',
                  triggerContext: 'daily-auto-apply-settings',
                  returnUrl: typeof window !== 'undefined' ? window.location.href : undefined,
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-lime-500 hover:bg-lime-400 text-zinc-950 text-xs font-extrabold transition-colors shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              Upgrade to Focused
            </button>
          )}
        </div>

        {currentPlan !== 'focused' ? (
          <div className="p-4 rounded-2xl bg-gray-50 dark:bg-white/[0.02] border border-gray-200/80 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-gray-600 dark:text-gray-400">
            <span>
              Scheduled Daily Job Application (up to 50 auto-applications/day inside your custom time window + daily email metrics report) is exclusive to the <strong className="text-gray-900 dark:text-white">Focused</strong> plan.
            </span>
            <button
              type="button"
              onClick={() =>
                openPaymentModal({
                  preselectedPlanKey: 'focused_monthly',
                  triggerContext: 'daily-auto-apply-settings',
                  returnUrl: typeof window !== 'undefined' ? window.location.href : undefined,
                })
              }
              className="font-bold text-lime-600 dark:text-lime-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              View Focused Plan →
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-gray-100 dark:border-white/5">
            {/* Daily Cap */}
            <div className="p-4 rounded-2xl bg-gray-50/70 dark:bg-white/[0.02] border border-gray-200/70 dark:border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-gray-900 dark:text-white">
                  Daily Applications Limit
                </label>
                <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                  Max {limitCount > 0 ? Math.min(50, limitCount) : 50}/day
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={preferences.dailyAutoApply.dailyLimit}
                  onChange={(e) => {
                    const val = Math.min(50, Math.max(1, Number(e.target.value) || 1));
                    setPreferences((p) => ({
                      ...p,
                      dailyAutoApply: { ...p.dailyAutoApply, dailyLimit: val },
                    }));
                  }}
                  className="w-20 px-3 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-sm font-bold text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/50"
                />
                <div className="flex flex-wrap gap-1.5">
                  {[10, 20, 35, 50].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setPreferences((p) => ({
                          ...p,
                          dailyAutoApply: { ...p.dailyAutoApply, dailyLimit: preset },
                        }))
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        preferences.dailyAutoApply.dailyLimit === preset
                          ? 'bg-lime-500 text-zinc-950'
                          : 'bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:border-lime-500/50'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Counts toward your {limitCount > 0 ? limitCount : 50}/day Auto-Apply quota ({remainingCount ?? 50} remaining today).
              </p>
            </div>

            {/* Active Time Window & Timezone */}
            <div className="p-4 rounded-2xl bg-gray-50/70 dark:bg-white/[0.02] border border-gray-200/70 dark:border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-gray-900 dark:text-white">
                  Active Time Window
                </span>
                <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 truncate max-w-[140px]">
                  {preferences.dailyAutoApply.timezone}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] uppercase tracking-wider font-bold text-gray-500 dark:text-gray-400 mb-1">
                    From
                  </label>
                  <input
                    type="time"
                    value={preferences.dailyAutoApply.windowStart}
                    onChange={(e) =>
                      setPreferences((p) => ({
                        ...p,
                        dailyAutoApply: { ...p.dailyAutoApply, windowStart: e.target.value || '09:00' },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-xs font-bold text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/50"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase tracking-wider font-bold text-gray-500 dark:text-gray-400 mb-1">
                    To
                  </label>
                  <input
                    type="time"
                    value={preferences.dailyAutoApply.windowEnd}
                    onChange={(e) =>
                      setPreferences((p) => ({
                        ...p,
                        dailyAutoApply: { ...p.dailyAutoApply, windowEnd: e.target.value || '18:00' },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-xs font-bold text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500/50"
                  />
                </div>
              </div>
              <select
                value={preferences.dailyAutoApply.timezone}
                onChange={(e) =>
                  setPreferences((p) => ({
                    ...p,
                    dailyAutoApply: { ...p.dailyAutoApply, timezone: e.target.value },
                  }))
                }
                aria-label="Timezone"
                className="w-full px-2.5 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-black/30 text-[11px] font-semibold text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-lime-500/50"
              >
                {Array.from(
                  new Set([
                    preferences.dailyAutoApply.timezone || 'UTC',
                    'Asia/Kolkata',
                    'Europe/London',
                    'America/New_York',
                    'America/Los_Angeles',
                    'Asia/Dubai',
                    'Asia/Singapore',
                    'UTC',
                  ])
                ).map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            {/* Daily Metrics Email Report */}
            <div className="p-4 rounded-2xl bg-gray-50/70 dark:bg-white/[0.02] border border-gray-200/70 dark:border-white/10 flex flex-col justify-between space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-gray-900 dark:text-white">
                    <Mail className="w-3.5 h-3.5 text-lime-600 dark:text-lime-400" />
                    <span>Daily Metrics Email Report</span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-relaxed">
                    Emailed once per day after your window closes with applied count, needs-action items, and daily quota metrics.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={preferences.dailyAutoApply.emailReportEnabled}
                  onChange={(e) =>
                    setPreferences((p) => ({
                      ...p,
                      dailyAutoApply: {
                        ...p.dailyAutoApply,
                        emailReportEnabled: e.target.checked,
                      },
                    }))
                  }
                  className="mt-0.5 h-4 w-4 rounded accent-lime-500 cursor-pointer"
                />
              </div>
              <div className="text-[11px] text-gray-500 dark:text-gray-400 border-t border-gray-200/60 dark:border-white/5 pt-2 flex items-center justify-between">
                <span>Last run: {preferences.dailyAutoApply.lastRunDate || 'Pending schedule'}</span>
                <span>Last report: {preferences.dailyAutoApply.lastReportDate || 'None yet'}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <ConnectedJobAccounts />

      {/* ========================================================================= */}
      {/* ROW 3: Two Column Layout: Roles & Locations/Workplace                    */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Column 1: Roles You're Targeting */}
        <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Target className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">Roles You&apos;re Targeting</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">These help us prioritize the right jobs.</p>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddRole())}
                placeholder="Add a role (e.g. Data Analyst)..."
                className="flex-1 px-4 py-2.5 text-xs sm:text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#1a230f] text-gray-900 dark:text-white outline-none focus:border-lime-500 shadow-2xs"
              />
              <button
                type="button"
                onClick={() => handleAddRole()}
                className="px-5 py-2.5 bg-gray-900 hover:bg-black dark:bg-[#013f2e] dark:hover:brightness-95 text-white rounded-xl text-xs sm:text-sm font-bold transition-colors shadow-2xs shrink-0"
              >
                Add
              </button>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              {preferences.targetRoles.map((role) => (
                <span
                  key={role}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-lime-50 dark:bg-lime-950/40 border border-lime-200 dark:border-lime-800/50 rounded-xl text-xs sm:text-sm font-medium text-lime-900 dark:text-lime-200"
                >
                  <span>{role}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveRole(role)}
                    aria-label={`Remove ${role}`}
                    className="hover:text-red-500 ml-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Column 2: Where Do You Want to Work? */}
        <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <MapPin className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">Where Do You Want to Work?</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">We&apos;ll prioritize jobs you can realistically work from.</p>
              </div>
            </div>

            {/* Workplace Setup Pills */}
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider block">Workplace Setup</span>
              <div className="flex flex-wrap gap-2">
                {['Remote', 'Hybrid', 'On-site'].map((type) => {
                  const isActive = preferences.workplaceTypes.includes(
                    workplaceLabelToId(type.toLowerCase()) as WorkplaceType
                  );
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => toggleWorkplace(type)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                        isActive 
                          ? 'bg-lime-50 dark:bg-lime-900/20 border-lime-500 text-lime-700 dark:text-lime-400 shadow-2xs' 
                          : 'bg-white dark:bg-[#1a230f] border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:border-gray-300'
                      }`}
                    >
                      {type}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Locations — synced with Jobs Hub CountrySelector */}
            <div className="space-y-2 pt-1">
              <span className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider block">
                Location
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <CountrySelector
                  value={selectedCountries}
                  onChange={handleCountriesSelect}
                  align="left"
                  variant="default"
                />
              </div>

              {(selectedCountries.length > 0 || cityLocations.length > 0) && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {selectedCountries.map((country) => {
                    const countryObj = COUNTRIES_LIST.find((c) => c.name === country);
                    return (
                      <span
                        key={country}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-lime-50/70 dark:bg-lime-950/30 border border-lime-200 dark:border-lime-800/50 rounded-xl text-xs font-medium text-lime-900 dark:text-lime-200"
                      >
                        {countryObj?.flag && <span>{countryObj.flag}</span>}
                        <span>{country}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveLocation(country)}
                          aria-label={`Remove ${country}`}
                          className="hover:text-red-500 ml-0.5"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                  {cityLocations.map((loc) => (
                    <span
                      key={loc}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-xs font-medium text-gray-700 dark:text-gray-300"
                    >
                      <span>{loc}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveLocation(loc)}
                        aria-label={`Remove ${loc}`}
                        className="hover:text-red-500 ml-0.5"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* ROW 4: Two Column Layout: Salary Targeting & Experience/Availability     */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Column 1: What Salary Are You Targeting? */}
        <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-lime-600 dark:text-[#013f2e]" />
                <div>
                  <h3 className="text-lg font-bold text-gray-900 dark:text-white">Target Salary</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">We&apos;ll filter out roles below your target.</p>
                </div>
              </div>

              {/* Currency Switcher */}
              <div className="flex items-center gap-1 bg-gray-100 dark:bg-white/5 p-1 rounded-xl shrink-0 self-start sm:self-auto">
                {Object.entries(CURRENCY_CONFIG).map(([key, item]) => {
                  const active = preferences.salaryCurrency === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setPreferences((p) => ({
                          ...p,
                          salaryCurrency: key,
                          minSalary: item.defaultVal,
                        }))
                      }
                      className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${
                        active
                          ? 'bg-white dark:bg-[#1a230f] text-gray-900 dark:text-white shadow-2xs'
                          : 'text-gray-500 dark:text-gray-400 hover:text-gray-800'
                      }`}
                    >
                      {item.symbol} {key.split('_')[0]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Current Value Display */}
            <div className="pt-2 space-y-3">
              <div className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white flex items-baseline gap-1.5">
                <span>{currentCurrency.symbol}{preferences.minSalary?.toLocaleString()}</span>
                <span className="text-xs sm:text-sm font-bold text-gray-400">{currentCurrency.unit}+</span>
              </div>

              {/* Preset Quick Chips */}
              <div className="flex flex-wrap items-center gap-2">
                {currentCurrency.presets.map((val) => {
                  const isSelected = preferences.minSalary === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPreferences((p) => ({ ...p, minSalary: val }))}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                        isSelected
                          ? 'bg-lime-500 dark:bg-[#013f2e] text-white shadow-2xs'
                          : 'bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-100'
                      }`}
                    >
                      {currentCurrency.symbol}{val.toLocaleString()} {currentCurrency.unit}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Column 2: Experience Level & Availability */}
        <div className="bg-white dark:bg-[#141810] border border-gray-200/90 dark:border-white/10 rounded-3xl p-6 sm:p-7 shadow-sm space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            {/* Experience Tiers */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-lime-600 dark:text-[#013f2e]" />
                <h4 className="text-sm font-bold text-gray-900 dark:text-white">Experience Level</h4>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {EXPERIENCE_TIERS.map((tier) => {
                  const isSelected = preferences.experienceYears === tier.minYears;
                  return (
                    <button
                      key={tier.label}
                      type="button"
                      onClick={() =>
                        setPreferences((p) => ({ ...p, experienceYears: tier.minYears }))
                      }
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        isSelected
                          ? 'border-lime-500 bg-lime-50/40 dark:bg-lime-900/20 text-gray-900 dark:text-white shadow-2xs'
                          : 'border-gray-200 dark:border-white/10 bg-gray-50/50 dark:bg-white/[0.02] text-gray-600 dark:text-gray-400 hover:border-gray-300'
                      }`}
                    >
                      <div className="text-xs font-bold text-gray-900 dark:text-white truncate">
                        {tier.label}
                      </div>
                      <div className="text-[10px] text-gray-500 dark:text-gray-400">
                        {tier.range}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Availability / Notice Period */}
            <div className="space-y-2 pt-1 border-t border-gray-100 dark:border-white/5">
              <div className="flex items-center gap-2 pt-1">
                <Clock className="w-4 h-4 text-lime-600 dark:text-[#013f2e]" />
                <h4 className="text-sm font-bold text-gray-900 dark:text-white">Availability</h4>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {[0, 30, 60, 90].map((days) => {
                  const isSelected = preferences.maxNoticePeriodDays === days;
                  return (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setPreferences((p) => ({ ...p, maxNoticePeriodDays: days }))}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                        isSelected
                          ? 'bg-lime-500 dark:bg-[#013f2e] text-white border-transparent shadow-2xs'
                          : 'bg-white dark:bg-white/5 border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      {days === 0 ? 'Immediately' : `${days} days`}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>


      {/* ========================================================================= */}
      {/* Save Action Bar                                                           */}
      {/* ========================================================================= */}
      <div className="flex items-center justify-end gap-4 pt-2">
        {hasChanges && (
          <span className="text-xs sm:text-sm font-bold text-amber-600 dark:text-amber-400">
            Unsaved changes
          </span>
        )}
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || !hasChanges}
          className={`px-8 py-3.5 font-black rounded-2xl text-sm flex items-center gap-2 shadow-md transition-all ${
            hasChanges 
              ? 'bg-lime-500 hover:bg-lime-600 dark:bg-[#013f2e] dark:hover:brightness-95 text-white cursor-pointer' 
              : 'bg-gray-200 dark:bg-gray-800 text-gray-500 dark:text-gray-500 cursor-not-allowed opacity-80'
          }`}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span>Save Preferences</span>
        </button>
      </div>

      {/* Candidate Voice & Followed Company Watchlist */}
      <VoiceAndWatchlistCard />

      {/* Contextual Limit Interception Modal */}
      {limitModalOpen && (
        <ContextualLimitModal
          isOpen={limitModalOpen}
          onClose={() => setLimitModalOpen(false)}
          entitlements={entitlements}
        />
      )}
    </div>
  );
}
