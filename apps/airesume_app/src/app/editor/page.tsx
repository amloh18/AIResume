// @ts-nocheck pre-existing type escape — removal tracked as R14 in docs/application-automation/fix-tasks.md
'use client';

import React, { Suspense, useState, useEffect, useMemo } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useUnifiedAuth } from '@/lib/hooks/useUnifiedAuth';
import { ResumeEnhancerProvider } from '@/contexts/ResumeEnhancerContext';
import { JobJourneyProvider } from '@/contexts/JobJourneyContext';
import { ATSProvider } from '@/contexts/ATSContext';
import { DashboardDataProvider } from '@/contexts/DashboardDataContext';
import ResumeEnhancerContainer from '@/components/resume-enhancer/ResumeEnhancerContainer';
import RouteGuard from '@/components/auth/RouteGuard';
import { Skeleton } from '@/components/ui/Skeleton';
import guestCVService from '@/lib/services/guestCVService';
import { MobileSidebarProvider } from '@/contexts/MobileSidebarContext';
import { geistFont } from '@/lib/fonts';

function ResumeEnhancerPageContent() {
  const router = useRouter();
  const { user, loading: authLoading, isAuthenticated } = useUnifiedAuth();
  const searchParams = useSearchParams();

  // Get parameters from URL and sanitize them (avoid literal 'undefined' strings)
  const typeParam = searchParams.get('type');
  const rawModeParam = searchParams.get('mode');
  const rawCvId = searchParams.get('cvId');
  const rawJourneyId = searchParams.get('journeyId') || searchParams.get('jobJourneyId');
  
  // Determine the mode
  const normalizedLegacyMode =
    rawModeParam === 'cvedit'
      ? (rawJourneyId ? 'journey' : 'edit')
      : rawModeParam === 'cledit'
        ? 'edit-cover-letter'
        : (rawModeParam === 'improve' || rawModeParam === 'mode-improve')
          ? 'edit-master'
          : rawModeParam;

  let mode: 'create' | 'edit' | 'edit-master' | 'journey' | 'edit-cover-letter' | 'create-cover-letter' =
    (normalizedLegacyMode === 'edit' || normalizedLegacyMode === 'edit-master' || normalizedLegacyMode === 'journey' || normalizedLegacyMode === 'edit-cover-letter' || normalizedLegacyMode === 'create-cover-letter')
      ? normalizedLegacyMode
      : 'create';

  const rawClId = searchParams.get('clId') || searchParams.get('coverLetterId');
  const clId = (rawClId && rawClId !== 'undefined') ? rawClId : undefined;
  const cvId = (rawCvId && rawCvId !== 'undefined') ? rawCvId : undefined;
  const journeyId = (rawJourneyId && rawJourneyId !== 'undefined') ? rawJourneyId : undefined;
  
  const restoreDraft = searchParams.get('restoreDraft') === 'true' || searchParams.get('resumeDraft') === 'true';

  // Automatically determine mode if type or ids are present
  if (typeParam === 'cv' && cvId && mode === 'create') mode = 'edit';
  if ((typeParam === 'cl' || clId) && mode === 'create') mode = 'edit-cover-letter';

  const docParam = searchParams.get('doc');
  const [isRedirecting, setIsRedirecting] = useState(docParam === 'master-cv' && !cvId);

  // Synchronize fromOnboarding URL parameter to sessionStorage for consistent profile CV context
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const fromOnboarding = searchParams.get('fromOnboarding') === 'true';
      if (fromOnboarding) {
        sessionStorage.setItem('fromOnboarding', 'true');
      }
    }
  }, [searchParams]);

  // Intercept doc=master-cv query parameter and fetch user's Profile CV (only if cvId not already supplied)
  useEffect(() => {
    const handleMasterCVRedirect = async () => {
      if (authLoading || cvId) {
        setIsRedirecting(false);
        return;
      }
      
      if (docParam === 'master-cv') {
        if (!isAuthenticated) {
          setIsRedirecting(false);
          return;
        }

        try {
          const res = await fetch(`/api/cvs/master?userId=${user?.id}`);
          const result = await res.json();
          
          const currentParams = new URLSearchParams(searchParams.toString());
          currentParams.delete('doc');
          
          if (result.success && result.data?.masterCV?.id) {
            currentParams.set('cvId', result.data.masterCV.id);
            currentParams.set('mode', 'edit-master');
            if (!currentParams.has('improve')) currentParams.set('improve', 'true');
            router.replace(`/editor?${currentParams.toString()}`);
          } else {
            currentParams.set('mode', 'create');
            router.replace(`/editor?${currentParams.toString()}`);
          }
        } catch (error) {
          console.error('Error fetching profile CV for redirect:', error);
          const currentParams = new URLSearchParams(searchParams.toString());
          currentParams.delete('doc');
          currentParams.set('mode', 'create');
          router.replace(`/editor?${currentParams.toString()}`);
        } finally {
          setIsRedirecting(false);
        }
      } else {
        setIsRedirecting(false);
      }
    };

    handleMasterCVRedirect();
  }, [authLoading, isAuthenticated, user?.id, docParam, cvId, router, searchParams]);

  const isFromOnboarding = searchParams.get('fromOnboarding') === 'true' || searchParams.get('step') === '2';

  // Synchronously compute guest mode to eliminate layout flicker and unnecessary tick delays
  const isGuestMode = useMemo(() => {
    if (isAuthenticated && user?.id) return false;
    if ((mode === 'create' || restoreDraft) && (!cvId || cvId === 'guest-draft') && !clId && !journeyId) {
      return true;
    }
    if (isFromOnboarding && !isAuthenticated && (!cvId || cvId === 'guest-draft')) {
      return true;
    }
    if (authLoading) return false;
    return false;
  }, [authLoading, isAuthenticated, user?.id, mode, cvId, clId, journeyId, restoreDraft, isFromOnboarding]);

  // Show the skeleton only when auth or redirect is truly blocking (and not fast-rendering Step 2 from onboarding)
  if (!isFromOnboarding && (authLoading || isRedirecting)) {
    return <EditorSkeleton />;
  }

  // For guest mode, resolve mode
  const resolvedMode = isGuestMode 
    ? (mode === 'edit-cover-letter' || mode === 'create-cover-letter' ? 'create-cover-letter' : 'create')
    : mode;

  // For guest mode, allow immediate access without authentication
  if (isGuestMode) {
    return (
      <JobJourneyProvider>
        <ResumeEnhancerProvider>
          <ATSProvider>
            <DashboardDataProvider>
              <ResumeEnhancerContainer
                userId="guest"
                mode={resolvedMode}
                cvId={cvId}
                clId={clId}
                journeyId={journeyId}
                isGuestMode={true}
                restoreDraft={restoreDraft}
              />
            </DashboardDataProvider>
          </ATSProvider>
        </ResumeEnhancerProvider>
      </JobJourneyProvider>
    );
  }

  // For authenticated users or editing existing CVs, render securely with RouteGuard
  return (
    <RouteGuard requireAuth={true}>
      <JobJourneyProvider>
        <ResumeEnhancerProvider>
          <ATSProvider>
            <DashboardDataProvider>
              <ResumeEnhancerContainer
                userId={user?.id || ''}
                mode={mode}
                cvId={cvId}
                clId={clId}
                journeyId={journeyId}
                isGuestMode={false}
                restoreDraft={restoreDraft}
              />
            </DashboardDataProvider>
          </ATSProvider>
        </ResumeEnhancerProvider>
      </JobJourneyProvider>
    </RouteGuard>
  );
}

export default function ResumeEnhancerPage() {
  return (
    <div className={`${geistFont.variable} geist-ui`}>
      <MobileSidebarProvider>
        <Suspense fallback={<EditorSkeleton />}>
          <ResumeEnhancerPageContent />
        </Suspense>
      </MobileSidebarProvider>
    </div>
  );
}

/**
 * Editor loading skeleton — mirrors the Editor Step 3 chrome (top bar, A4 CV
 * canvas frame, right utility panel column, and vertical icon tile rail).
 */
function EditorSkeleton() {
  return (
    <div
      className="h-screen dashboard-workspace flex flex-col overflow-hidden w-full bg-[var(--bg-secondary)]"
      role="status"
      aria-label="Loading editor"
    >
      {/* Editor Step 3 top header bar */}
      <header className="h-14 shrink-0 bg-[var(--header-bg)] border-b border-[var(--border-primary)] flex items-center justify-between gap-3 px-3 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <Skeleton className="w-9 h-9 rounded-xl shrink-0" />
          <div className="space-y-1.5 min-w-0">
            <Skeleton className="h-4 w-44 sm:w-56" />
            <Skeleton className="h-2.5 w-24" />
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Skeleton className="hidden sm:block h-8 w-24 rounded-xl" />
          <Skeleton className="h-9 w-24 rounded-xl" />
          <Skeleton className="h-9 w-9 rounded-xl" />
        </div>
      </header>

      {/* Step 3 3-column workspace row: Canvas frame + Utility panel + Tile rail */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-3 px-3 pt-1.5 pb-2 overflow-hidden">
        {/* Left/Center A4 CV Canvas frame */}
        <div className="flex-1 min-w-0 min-h-0 relative flex items-start justify-center rounded-2xl overflow-hidden bg-white dark:bg-[var(--bg-primary)] ring-1 ring-black/[0.05] dark:ring-[var(--border-primary)] shadow-sm p-6">
          <div className="w-full max-w-[560px] aspect-[1/1.414] bg-white dark:bg-[#141810] rounded-xl border border-[var(--border-primary)] shadow-sm p-8 flex flex-col gap-5">
            <div className="space-y-2.5">
              <Skeleton className="h-6 w-2/5" />
              <Skeleton className="h-3.5 w-1/4" />
            </div>
            <div className="flex gap-4">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-3 w-20" />
            </div>
            <Skeleton className="h-px w-full" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-1/4" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-5/6" />
            </div>
            <div className="space-y-3 pt-1">
              <Skeleton className="h-4 w-1/3" />
              <div className="space-y-2">
                <div className="flex justify-between">
                  <Skeleton className="h-3.5 w-2/5" />
                  <Skeleton className="h-3 w-16" />
                </div>
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-11/12" />
              </div>
              <div className="space-y-2 pt-1">
                <div className="flex justify-between">
                  <Skeleton className="h-3.5 w-1/3" />
                  <Skeleton className="h-3 w-16" />
                </div>
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            </div>
          </div>

          {/* Bottom-right zoom/controls pill */}
          <div className="hidden sm:flex absolute bottom-4 right-6 gap-1.5">
            <Skeleton className="h-9 w-36 rounded-2xl" />
          </div>
        </div>

        {/* Middle Utility Panel */}
        <div className="hidden lg:flex w-[360px] xl:w-[400px] shrink-0 flex-col gap-3 rounded-2xl border border-[var(--border-primary)] bg-[#f3f2ee] dark:bg-[#1a1a1a] p-4 overflow-hidden">
          <div className="flex items-center justify-between">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-7 w-7 rounded-lg" />
          </div>
          <div className="rounded-xl border border-[var(--border-primary)] bg-white/80 dark:bg-white/[0.03] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-7 w-14 rounded-lg" />
            </div>
            <Skeleton className="h-2.5 w-full rounded-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
          <div className="rounded-xl border border-[var(--border-primary)] bg-white/80 dark:bg-white/[0.03] p-4 space-y-3 flex-1">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        </div>

        {/* Right Utility Tile Rail */}
        <div className="hidden md:flex w-[64px] shrink-0 flex-col items-center gap-2.5 py-1">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="w-14 h-14 rounded-2xl" />
          ))}
        </div>
      </div>
    </div>
  );
}
