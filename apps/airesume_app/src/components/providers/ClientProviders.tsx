'use client';

import { ReactNode, useEffect } from 'react';
import SessionProvider from './SessionProvider';
import { AuthProvider } from '@/contexts/AuthContext';
// AdminAuthProvider removed - use NextAuth useSession() directly
import { ThemeProvider } from '@/lib/contexts/ThemeContext';
import PerformanceMonitor from '@/components/ui/PerformanceMonitor';
import { PaymentModalProvider } from '@/contexts/PaymentModalContext';
import { CreditExhaustionProvider } from '@/contexts/CreditExhaustionContext';
import CookieConsent from '@/components/CookieConsent';
import { ConsoleLoggerProvider } from '@/contexts/ConsoleLoggerProvider';
import { NotificationProvider } from '@/contexts/NotificationContext';
import { ProgressToastProvider } from '@/components/ui/ProgressToaster';
import SessionCleanup from '@/components/SessionCleanup';
import { setupEventErrorHandling } from '@/lib/utils/errorHandler';
import { Toaster } from '@/components/ui/toaster';
import { Session } from 'next-auth';
import ClientErrorBoundary from './ClientErrorBoundary';
import FeaturePromotionProvider from '@/components/promotions/FeaturePromotionProvider';
import AuthModal from '@/components/auth/AuthModal';
import ReactQueryProvider from './ReactQueryProvider';
import ToastSuppressionGate from './ToastSuppressionGate';
import GatedHotToaster from './GatedHotToaster';
import AutoApplyQueueWidget from '@/components/applications/AutoApplyQueueWidget';
import {
  isSessionFreeLandingPath,
  isSessionIsolatedPath,
  isToastSuppressedPath,
} from '@/lib/utils/toast-suppression';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';

interface ClientProvidersProps {
  children: ReactNode;
  session?: Session | null; // Session from getServerSession
  initialSessionSkipped?: boolean;
}

function ConditionalProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const isAuthenticated = status === 'authenticated' && !!session?.user;
  const routeIsolated = isSessionIsolatedPath(pathname);
  const suppressed = isToastSuppressedPath(pathname, isAuthenticated);
  const showSessionOverlays = !routeIsolated && !suppressed;

  return (
    <ThemeProvider>
      <ProgressToastProvider>
        <PaymentModalProvider>
          <CreditExhaustionProvider>
            <ConsoleLoggerProvider>
              <FeaturePromotionProvider>
                <PerformanceMonitor />
                <CookieConsent />
                <SessionCleanup />
                {showSessionOverlays && <Toaster />}
                <GatedHotToaster />
                {showSessionOverlays && <AutoApplyQueueWidget />}
                <ToastSuppressionGate />
                <AuthModal />
                {children}
              </FeaturePromotionProvider>
            </ConsoleLoggerProvider>
          </CreditExhaustionProvider>
        </PaymentModalProvider>
      </ProgressToastProvider>
    </ThemeProvider>
  );
}

export default function ClientProviders({
  children,
  session,
  initialSessionSkipped = false,
}: ClientProvidersProps) {
  const pathname = usePathname();
  const isLandingIsolated = isSessionFreeLandingPath(pathname);

  useEffect(() => {
    // Delay error handler setup to avoid race conditions with React initialization
    const timeoutId = setTimeout(() => {
      try {
        // Setup global error handling for Event object errors
        const cleanup = setupEventErrorHandling();

        // Store cleanup function for unmount
        return cleanup;
      } catch (error) {
        console.warn('Failed to setup error handling:', error);
      }
    }, 100);

    // Cleanup on unmount
    return () => {
      clearTimeout(timeoutId);
    };
  }, []);

  return (
    <ReactQueryProvider>
      <SessionProvider
        key={isLandingIsolated ? 'landing-session-isolated' : 'app-session'}
        isolated={isLandingIsolated}
        session={isLandingIsolated ? null : initialSessionSkipped ? undefined : session}
      >
        {/* REFACTORED: Flattened provider nesting from 6 levels to 4 levels */}
        {/* Removed AdminAuthProvider - now deprecated, use useSession() directly */}
        <AuthProvider>
          {/* NotificationProvider must be inside SessionProvider to use useSession */}
          {/* Wrap NotificationProvider in error boundary to prevent crashes */}
          <ClientErrorBoundary>
            <NotificationProvider>
              <ConditionalProviders>{children}</ConditionalProviders>
            </NotificationProvider>
          </ClientErrorBoundary>
        </AuthProvider>
      </SessionProvider>
    </ReactQueryProvider>
  );
}
