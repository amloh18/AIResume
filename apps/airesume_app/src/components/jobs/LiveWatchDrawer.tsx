'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X, Play, Square, Monitor, Loader2, ShieldAlert } from 'lucide-react';

interface LiveWatchDrawerProps {
  applicationId: string;
  jobTitle?: string;
  company?: string;
  isOpen: boolean;
  onClose: () => void;
}

export default function LiveWatchDrawer({
  applicationId,
  jobTitle,
  company,
  isOpen,
  onClose,
}: LiveWatchDrawerProps) {
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [stepText, setStepText] = useState<string>('Connecting to live session...');
  const [pausedReason, setPausedReason] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!isOpen || !applicationId) return;
    setClosed(false);
    setPausedReason(null);
    setStepText('Connecting to live session...');

    const es = new EventSource(`/api/jobs/live/${encodeURIComponent(applicationId)}/stream`);

    const onFrame = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data);
        if (data?.data) {
          setFrameSrc(`data:image/jpeg;base64,${data.data}`);
        }
      } catch {}
    };

    const onStep = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data);
        if (data?.step) setStepText(String(data.step));
      } catch {}
    };

    const onPaused = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data);
        setPausedReason(data?.reason || 'Human intervention requested (CAPTCHA / 2FA)');
      } catch {}
    };

    const onClosed = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data);
        setStepText(data?.reason === 'session_not_active' ? 'Session finished or not currently running.' : 'Live session closed.');
      } catch {}
      setClosed(true);
      es.close();
    };

    es.addEventListener('frame', onFrame as any);
    es.addEventListener('step', onStep as any);
    es.addEventListener('paused', onPaused as any);
    es.addEventListener('closed', onClosed as any);
    es.onerror = () => {
      setStepText('Stream paused or unavailable.');
    };

    return () => {
      es.close();
    };
  }, [isOpen, applicationId]);

  const sendControl = async (action: 'input' | 'resume' | 'abort', payload?: Record<string, any>) => {
    await fetch(`/api/jobs/live/${encodeURIComponent(applicationId)}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload }),
    }).catch(() => {});
  };

  const handleViewportClick = (e: React.MouseEvent<HTMLImageElement>) => {
    const el = imgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 1280);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 800);
    void sendControl('input', { type: 'click', x, y });
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-[#0E1A15] text-white border border-white/15 rounded-xl overflow-hidden shadow-2xl">
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Monitor className="w-4 h-4 text-[#84CC16]" />
            <div>
              <div className="text-sm font-bold">
                Live Application Session {company ? `— ${company}` : ''}
              </div>
              <div className="text-xs text-white/60">
                {jobTitle ? `${jobTitle} · ` : ''}
                {stepText}
              </div>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white/70">
            <X className="w-4 h-4" />
          </button>
        </div>

        {pausedReason && (
          <div className="px-5 py-2.5 bg-[#F6ECC6] text-[#111827] text-xs font-medium flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#B45309]" />
              {pausedReason} — Click directly on the browser viewport below to interact, then click Resume.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => {
                  setPausedReason(null);
                  void sendControl('resume');
                }}
                className="px-3 py-1 bg-[#013F2E] text-white rounded text-xs font-semibold flex items-center gap-1"
              >
                <Play className="w-3 h-3" /> Resume Agent
              </button>
              <button
                onClick={() => void sendControl('abort')}
                className="px-3 py-1 bg-red-600 text-white rounded text-xs font-semibold flex items-center gap-1"
              >
                <Square className="w-3 h-3" /> Park & Exit
              </button>
            </div>
          </div>
        )}

        <div className="bg-black flex items-center justify-center min-h-[380px] max-h-[70vh] p-2">
          {frameSrc ? (
            <img
              ref={imgRef}
              src={frameSrc}
              alt="Live application viewport"
              onClick={handleViewportClick}
              className="max-w-full max-h-[66vh] cursor-crosshair border border-white/10"
            />
          ) : (
            <div className="text-center text-xs text-white/50 space-y-2 py-16">
              {!closed && <Loader2 className="w-5 h-5 animate-spin mx-auto text-[#84CC16]" />}
              <p>{stepText}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
