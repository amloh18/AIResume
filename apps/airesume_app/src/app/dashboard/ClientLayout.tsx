'use client';

import React, { useEffect, useState, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import OptimizedDashboardLayout from '@/components/dashboard/OptimizedDashboardLayout';
import UniversalPaymentModal from '@/components/payment/UniversalPaymentModal';
import MoriAssistant from '@/components/dashboard/MoriAssistant';
import { useDashboardPrefetch } from '@/lib/hooks/useDashboardPrefetch';
import toast from '@/lib/hot-toast';

interface ClientLayoutProps {
  children: React.ReactNode;
}

const ClientLayoutContent: React.FC<ClientLayoutProps> = ({ children }) => {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedPlanKey, setSelectedPlanKey] = useState<string | null>(null);

  // AUTH-TIME PREFETCH: Begin loading dashboard-critical data immediately
  // when session is available, before any dashboard component mounts.
  // This populates the TanStack Query cache so Dashboard reads from cache
  // instead of triggering fresh requests.
  const { bootstrapData } = useDashboardPrefetch();

  useEffect(() => {
    const plan = searchParams.get('plan');
    if (plan) {
      setSelectedPlanKey(plan);
      setShowPaymentModal(true);

      // Clear the query param
      const newParams = new URLSearchParams(searchParams.toString());
      newParams.delete('plan');
      newParams.delete('returnUrl');
      const currentPath = typeof window !== 'undefined' && window.location.pathname !== '/dashboard' ? window.location.pathname : '/dashboard/jobs';
      const qs = newParams.toString();
      router.replace(qs ? `${currentPath}?${qs}` : currentPath);
    }
  }, [searchParams, router]);

  useEffect(() => {
    const success = searchParams.get('success');
    const sessionId = searchParams.get('session_id');
    if (success !== 'true' || !sessionId || sessionId.includes('CHECKOUT_SESSION_ID')) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/checkout/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && data.success) {
          toast.success('Subscription activated! Welcome to your upgraded plan.');
          window.dispatchEvent(new CustomEvent('creditsUpdated'));
        } else {
          toast.error(data.error || 'Could not confirm payment status yet. Please refresh shortly.');
        }
      } catch {
        // Non-fatal: webhook may still activate asynchronously
      } finally {
        if (!cancelled) {
          const newParams = new URLSearchParams(searchParams.toString());
          newParams.delete('success');
          newParams.delete('session_id');
          const currentPath =
            typeof window !== 'undefined' ? window.location.pathname : '/dashboard/jobs';
          const qs = newParams.toString();
          router.replace(qs ? `${currentPath}?${qs}` : currentPath);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [searchParams, router]);

  return (
    <OptimizedDashboardLayout bootstrapData={bootstrapData}>
      {children}
      {selectedPlanKey && (
        <UniversalPaymentModal
          isOpen={showPaymentModal}
          onClose={() => setShowPaymentModal(false)}
          preselectedPlanKey={selectedPlanKey}
          onSuccess={() => setShowPaymentModal(false)}
        />
      )}
      <MoriAssistant />
    </OptimizedDashboardLayout>
  );
};

const ClientLayout: React.FC<ClientLayoutProps> = ({ children }) => {
  return (
    <Suspense fallback={<OptimizedDashboardLayout>{children}</OptimizedDashboardLayout>}>
      <ClientLayoutContent>{children}</ClientLayoutContent>
    </Suspense>
  );
};

export default ClientLayout;
