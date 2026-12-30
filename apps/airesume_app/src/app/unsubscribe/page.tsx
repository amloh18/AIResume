'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';

function UnsubscribeContent() {
  const params = useSearchParams();
  const email = params.get('email') || '';
  const scope = params.get('scope') || 'marketing_and_lifecycle';
  const c = params.get('c') || '';
  const d = params.get('d') || '';
  const sig = params.get('sig') || '';
  const isTest = params.get('test') === 'true';

  const [status, setStatus] = useState<'idle' | 'submitting' | 'done' | 'error'>(
    isTest ? 'done' : 'idle'
  );
  const [errorMsg, setErrorMsg] = useState('');

  const confirmUnsubscribe = async () => {
    if (isTest) {
      setStatus('done');
      return;
    }
    setStatus('submitting');
    setErrorMsg('');
    try {
      const qs = new URLSearchParams({ email, scope });
      if (c) qs.set('c', c);
      if (d) qs.set('d', d);
      if (sig) qs.set('sig', sig);
      const res = await fetch(`/api/email/unsubscribe?${qs.toString()}`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatus('done');
      } else {
        setErrorMsg(data.error || 'Could not process your request.');
        setStatus('error');
      }
    } catch {
      setErrorMsg('Network error. Please try again.');
      setStatus('error');
    }
  };

  useEffect(() => {
    if (!isTest && email && sig) {
      void confirmUnsubscribe();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-[#F7F5F0] text-[#111827] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-white border border-[#DDD8CE] rounded-[2px] overflow-hidden">
        <div className="p-8 space-y-4">
          <p className="text-[11px] font-bold uppercase tracking-[0.09em] text-[#013F2E]">
            Email Preferences
          </p>
          <h1 className="font-serif text-3xl text-[#111827] leading-tight">
            {status === 'done'
              ? 'You are unsubscribed.'
              : 'Unsubscribe from marketing emails'}
          </h1>
          {email && (
            <p className="text-sm text-[#4B5563]">
              Address: <strong className="text-[#111827]">{email}</strong>
            </p>
          )}

          {status === 'done' ? (
            <p className="text-sm text-[#4B5563] leading-relaxed">
              {isTest
                ? 'This is a preview of the one-click unsubscribe confirmation page.'
                : 'Promotional campaigns and lifecycle nudges have been turned off. Essential security notices (login codes and password resets) remain enabled.'}
            </p>
          ) : (
            <p className="text-sm text-[#4B5563] leading-relaxed">
              Click below to opt out of marketing and lifecycle updates.
            </p>
          )}

          {status === 'error' && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 px-3 py-2">
              {errorMsg}
            </p>
          )}

          <div className="pt-2 flex flex-wrap gap-3">
            {status !== 'done' && (
              <button
                onClick={confirmUnsubscribe}
                disabled={status === 'submitting' || !email}
                className="px-5 py-2.5 bg-[#013F2E] hover:bg-[#02523C] text-white text-sm font-semibold rounded-[2px] disabled:opacity-50"
              >
                {status === 'submitting' ? 'Updating...' : 'Confirm Unsubscribe'}
              </button>
            )}
            <Link
              href="/dashboard/settings?tab=notifications"
              className="px-5 py-2.5 bg-[#EFECE4] text-[#111827] text-sm font-semibold rounded-[2px]"
            >
              Manage Settings
            </Link>
          </div>
        </div>
        <div className="bg-[#0E1A15] text-[#9CA3AF] px-8 py-4 text-xs">
          BuildAIResume · Morigrid Labs
        </div>
      </div>
    </div>
  );
}

export default function UnsubscribePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F5F0]" />}>
      <UnsubscribeContent />
    </Suspense>
  );
}
