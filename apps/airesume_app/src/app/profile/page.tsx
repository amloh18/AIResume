import React from 'react';
import { redirect } from 'next/navigation';
import { getServerSession } from 'next-auth';
import type { Metadata } from 'next';
import authConfig from '@/lib/auth';
import ClientLayout from '@/app/dashboard/ClientLayout';
import ExtensionProfileEditor from '@/components/profile/ExtensionProfileEditor';
import { geistFont } from '@/lib/fonts';

export const metadata: Metadata = {
  title: 'Application Profile & Answer Bank | BuildAIResume',
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
    },
  },
};

export default async function ProfileSettingsPage() {
  const session = await getServerSession(authConfig);
  if (!session?.user?.id) {
    redirect('/sign-in?callbackUrl=/profile');
  }

  return (
    <div className={`${geistFont.variable} geist-ui`}>
      <ClientLayout>
        <ExtensionProfileEditor />
      </ClientLayout>
    </div>
  );
}
