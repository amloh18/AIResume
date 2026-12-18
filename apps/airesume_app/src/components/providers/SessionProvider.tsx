'use client';

import { SessionProvider as NextAuthSessionProvider } from 'next-auth/react';
import { ReactNode } from 'react';
import { Session } from 'next-auth';

interface SessionProviderProps {
  children: ReactNode;
  session?: Session | null;
  isolated?: boolean;
}

export default function SessionProvider({ children, session, isolated = false }: SessionProviderProps) {
  return (
    <NextAuthSessionProvider
      session={isolated ? null : session}
      // On isolated landing pages, never poll or refetch the session on focus
      refetchInterval={isolated ? 0 : 5 * 60}
      refetchOnWindowFocus={!isolated}
    >
      {children}
    </NextAuthSessionProvider>
  );
}
