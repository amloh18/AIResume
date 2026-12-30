'use client';

import React, { useEffect, useState } from 'react';
import { Mic, Building2, Plus, Save, Loader2, CheckCircle2 } from 'lucide-react';
import toast from '@/lib/hot-toast';

export default function VoiceAndWatchlistCard() {
  const [tonePreset, setTonePreset] = useState<'concise_direct' | 'warm_conversational' | 'technical_builder' | 'executive'>('warm_conversational');
  const [styleNotes, setStyleNotes] = useState('');
  const [sampleAnswer, setSampleAnswer] = useState('');
  const [neverMention, setNeverMention] = useState('');
  const [alwaysHighlight, setAlwaysHighlight] = useState('');
  const [savingVoice, setSavingVoice] = useState(false);

  const [companyUrl, setCompanyUrl] = useState('');
  const [following, setFollowing] = useState(false);
  const [followedCompanies, setFollowedCompanies] = useState<string[]>([]);

  useEffect(() => {
    fetch('/api/jobs/voice-profile')
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && d.profile) {
          if (d.profile.tonePreset) setTonePreset(d.profile.tonePreset);
          if (d.profile.styleNotes) setStyleNotes(d.profile.styleNotes);
          if (Array.isArray(d.profile.writingSamples) && d.profile.writingSamples[0]?.sample) {
            setSampleAnswer(d.profile.writingSamples[0].sample);
          }
          if (Array.isArray(d.profile.rules?.neverMention)) {
            setNeverMention(d.profile.rules.neverMention.join(', '));
          }
          if (Array.isArray(d.profile.rules?.alwaysHighlight)) {
            setAlwaysHighlight(d.profile.rules.alwaysHighlight.join(', '));
          }
        }
      })
      .catch(() => {});
  }, []);

  const handleSaveVoice = async () => {
    setSavingVoice(true);
    try {
      const res = await fetch('/api/jobs/voice-profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tonePreset,
          styleNotes,
          writingSamples: sampleAnswer.trim()
            ? [{ prompt: 'General application tone', sample: sampleAnswer.trim() }]
            : [],
          rules: {
            neverMention: neverMention.split(',').map((s) => s.trim()).filter(Boolean),
            alwaysHighlight: alwaysHighlight.split(',').map((s) => s.trim()).filter(Boolean),
          },
        }),
      });
      if (res.ok) {
        toast.success('Candidate voice preferences saved');
      } else {
        toast.error('Failed saving voice profile');
      }
    } catch {
      toast.error('Error saving voice profile');
    } finally {
      setSavingVoice(false);
    }
  };

  const handleFollowCompany = async () => {
    const val = companyUrl.trim();
    if (!val) return;
    setFollowing(true);
    try {
      const isUrl = /^https?:\/\//i.test(val);
      const res = await fetch('/api/jobs/follow-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isUrl ? { url: val } : { companyName: val }),
      });
      if (res.ok) {
        setFollowedCompanies((prev) => Array.from(new Set([val, ...prev])));
        setCompanyUrl('');
        toast.success('Added company board to direct watch');
      } else {
        const d = await res.json().catch(() => null);
        toast.error(d?.error || 'Could not follow company board');
      }
    } catch {
      toast.error('Network error adding company board');
    } finally {
      setFollowing(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="rounded-2xl bg-white dark:bg-[#141810] border border-gray-200 dark:border-white/10 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Mic className="w-4 h-4 text-[#013F2E] dark:text-[#84CC16]" />
            <h4 className="text-sm font-bold text-gray-900 dark:text-white">Candidate Voice & Tone</h4>
          </div>
          <button
            type="button"
            onClick={handleSaveVoice}
            disabled={savingVoice}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#013F2E] hover:bg-[#02523C] text-white text-xs font-semibold disabled:opacity-50"
          >
            {savingVoice ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Save Voice
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {(
            [
              { id: 'concise_direct', label: 'Concise' },
              { id: 'warm_conversational', label: 'Warm' },
              { id: 'technical_builder', label: 'Technical' },
              { id: 'executive', label: 'Executive' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTonePreset(t.id)}
              className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold ${
                tonePreset === t.id
                  ? 'border-[#013F2E] bg-[#013F2E]/10 text-[#013F2E] dark:border-[#84CC16] dark:text-[#84CC16]'
                  : 'border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          value={alwaysHighlight}
          onChange={(e) => setAlwaysHighlight(e.target.value)}
          placeholder="Always highlight (comma separated, e.g. Distributed systems, Ownership)"
          className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-xs text-gray-900 dark:text-white"
        />
        <textarea
          rows={2}
          value={sampleAnswer}
          onChange={(e) => setSampleAnswer(e.target.value)}
          placeholder="Sample writing snippet in your voice (used for open-ended screening questions)..."
          className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-xs text-gray-900 dark:text-white"
        />
      </div>

      <div className="rounded-2xl bg-white dark:bg-[#141810] border border-gray-200 dark:border-white/10 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[#013F2E] dark:text-[#84CC16]" />
          <h4 className="text-sm font-bold text-gray-900 dark:text-white">Follow Company Career Pages</h4>
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Paste a company career URL (Greenhouse, Lever, Ashby, Workday, etc.) to monitor new drops immediately.
        </p>
        <div className="flex gap-2">
          <input
            type="text"
            value={companyUrl}
            onChange={(e) => setCompanyUrl(e.target.value)}
            placeholder="https://boards.greenhouse.io/stripe or company name"
            className="flex-1 px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-xs text-gray-900 dark:text-white"
          />
          <button
            type="button"
            onClick={handleFollowCompany}
            disabled={following || !companyUrl.trim()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#013F2E] hover:bg-[#02523C] text-white text-xs font-semibold disabled:opacity-50"
          >
            {following ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Follow
          </button>
        </div>
        {followedCompanies.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {followedCompanies.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-700/40 text-[11px] text-emerald-700 dark:text-emerald-300"
              >
                <CheckCircle2 className="w-3 h-3" />
                {c}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
