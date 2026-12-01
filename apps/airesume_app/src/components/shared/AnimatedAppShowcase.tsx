'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles,
  Check,
  CheckCircle2,
  Search,
  Zap,
  ShieldCheck,
  FileText,
  Send,
  Globe,
  ChevronRight,
  Clock,
  Briefcase,
} from 'lucide-react';

export type ShowcaseSceneId =
  | 'editor-ai'
  | 'tailored-docs'
  | 'jobs-fresh'
  | 'jobs-sponsorship'
  | 'auto-apply'
  | 'job-tracker';

interface AnimatedCursorProps {
  x: string | number;
  y: string | number;
  clicking?: boolean;
}

const AnimatedCursor: React.FC<AnimatedCursorProps> = ({ x, y, clicking }) => (
  <motion.div
    className="pointer-events-none absolute z-30"
    animate={{ left: x, top: y, scale: clicking ? 0.86 : 1 }}
    transition={{
      left: { type: 'spring', stiffness: 170, damping: 24, mass: 0.7 },
      top: { type: 'spring', stiffness: 170, damping: 24, mass: 0.7 },
      scale: { type: 'spring', stiffness: 420, damping: 22 },
    }}
  >
    {clicking && (
      <motion.span
        initial={{ scale: 0.35, opacity: 0.85 }}
        animate={{ scale: 2.1, opacity: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="absolute -left-2 -top-2 h-6 w-6 rounded-full bg-lime-400/50"
      />
    )}
    <svg width="18" height="20" viewBox="0 0 18 20" fill="none" className="drop-shadow-[0_3px_6px_rgba(0,0,0,0.65)]">
      <path
        d="M2 1.5L15.5 10.5L9 11.8L6 18L2 1.5Z"
        fill="#FFFFFF"
        stroke="#013f2e"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  </motion.div>
);

/* -------------------------------------------------------------------------- */
/* 1. EDITOR & TAILORED DOCS SCENE (matches editor UI screenshot)             */
/* -------------------------------------------------------------------------- */
const EditorScene: React.FC<{ variant: 'ai' | 'tailored' }> = ({ variant }) => {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPhase((p) => (p + 1) % 4);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const cursorPos =
    phase === 0
      ? { x: '62%', y: '56%', click: false }
      : phase === 1
        ? { x: '68%', y: '53%', click: true }
        : phase === 2
          ? { x: '44%', y: '86%', click: true }
          : { x: '89%', y: '23%', click: variant === 'tailored' };

  const showCoverLetter = variant === 'tailored' && phase >= 3;

  return (
    <div className="relative flex h-full w-full bg-[#111510] text-white select-none overflow-hidden">
      {/* Main Canvas */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Editor Top Bar */}
        <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.06] bg-[#141812]">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold text-white/90">
              {showCoverLetter ? 'Cover Letter' : 'Senior Product CV'}
            </span>
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            <span className="rounded bg-emerald-500/15 border border-emerald-400/25 px-1.5 py-0.5 text-[8px] font-bold text-emerald-300">
              ATS 94%
            </span>
          </div>
          <div className="flex items-center gap-1 text-[8px] text-white/50">
            <Sparkles className="h-2.5 w-2.5 text-lime-400" />
            <span>Mori AI</span>
          </div>
        </div>

        {/* Paper Area */}
        <div className="relative flex-1 p-3 flex justify-center overflow-hidden bg-[#141810]">
          <AnimatePresence mode="wait">
            {!showCoverLetter ? (
              <motion.div
                key="cv-sheet"
                layoutId="editor-doc-sheet"
                initial={{ opacity: 0, scale: 0.97, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: -6 }}
                transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                className="w-[82%] bg-white text-gray-900 rounded-md shadow-xl p-3.5 text-[7px] leading-snug space-y-2"
              >
                <div className="border-b border-gray-200 pb-1.5">
                  <div className="text-[9px] font-extrabold tracking-tight text-gray-900">
                    ALEXANDER CHEN
                  </div>
                  <div className="text-[6.5px] text-gray-500">
                    Senior Mobile Product Manager · London / Remote
                  </div>
                </div>

                <div>
                  <div className="text-[6.5px] font-bold uppercase tracking-wider text-[#013f2e] mb-0.5">
                    Professional Summary
                  </div>
                  <motion.p
                    animate={{
                      backgroundColor: phase === 2 ? 'rgba(132, 204, 22, 0.22)' : 'rgba(255,255,255,0)',
                    }}
                    className="rounded px-1 -mx-1 py-0.5 text-gray-700"
                  >
                    {phase >= 2
                      ? 'Product leader with 6+ years scaling B2B SaaS & AI apps to 1.2M MAU, lifting activation by 38%.'
                      : 'Product Manager with 5 years of experience in mobile and SaaS applications and roadmaps.'}
                  </motion.p>
                </div>

                <div>
                  <div className="text-[6.5px] font-bold uppercase tracking-wider text-[#013f2e] mb-1">
                    Skills &amp; Languages
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {['Product Strategy', 'AI Workflows', 'SQL', 'A/B Testing', 'React Native'].map((s) => (
                      <span
                        key={s}
                        className="rounded bg-emerald-50 border border-emerald-200/70 px-1.5 py-0.5 text-[6px] font-semibold text-emerald-900"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[6.5px] font-bold uppercase tracking-wider text-[#013f2e] mb-0.5">
                    Professional Experience
                  </div>
                  <div className="font-bold text-gray-900">Lead Product Manager · Morigrid Labs</div>
                  <ul className="list-disc pl-3 space-y-0.5 text-gray-600 mt-0.5">
                    <motion.li
                      animate={{
                        backgroundColor: phase === 2 ? 'rgba(54, 211, 155, 0.18)' : 'rgba(255,255,255,0)',
                      }}
                      className="rounded px-0.5"
                    >
                      {phase >= 2
                        ? 'Drove +42% retention via AI-assisted onboarding & telemetry.'
                        : 'Managed mobile releases and cross-functional teams.'}
                    </motion.li>
                    <li>Launched 0-to-1 analytics suite across iOS &amp; Web.</li>
                  </ul>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="cl-sheet"
                layoutId="editor-doc-sheet"
                initial={{ opacity: 0, scale: 0.97, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: -6 }}
                transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                className="w-[82%] bg-white text-gray-900 rounded-md shadow-xl p-3.5 text-[7px] leading-relaxed space-y-2"
              >
                <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
                  <span className="text-[8.5px] font-extrabold text-[#013f2e]">
                    Tailored Cover Letter
                  </span>
                  <span className="rounded bg-lime-100 px-1.5 py-0.5 text-[6px] font-bold text-[#013f2e]">
                    JD Matched
                  </span>
                </div>
                <p className="text-gray-700">Dear Hiring Team,</p>
                <p className="text-gray-700 bg-emerald-50/80 rounded p-1.5 border border-emerald-200/60">
                  I am excited to apply for the Senior Product Manager role. At Morigrid Labs, I scaled AI product adoption by 42% and aligned engineering &amp; growth teams around measurable KPIs.
                </p>
                <p className="text-gray-600">
                  My experience with experimentation, SQL, and mobile UX directly matches your roadmap goals.
                </p>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Floating AI Suggestion Pills */}
          <div className="absolute right-2 top-[44%] flex flex-col items-end gap-1 z-10">
            {['Make this CV better', 'Align to the job description', 'Improve bullets in every section'].map(
              (pill, idx) => {
                const active = phase === 1 && idx === 1;
                return (
                  <div
                    key={pill}
                    className={`rounded-full px-2 py-0.5 text-[7px] font-semibold border backdrop-blur-md transition-all ${
                      active
                        ? 'bg-[#013f2e] border-lime-400 text-lime-300 scale-105 shadow-md'
                        : 'bg-[#1a1f19]/90 border-white/15 text-white/80'
                    }`}
                  >
                    {pill}
                  </div>
                );
              }
            )}
          </div>

          {/* Floating Bottom Mori AI Bar */}
          <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 w-[78%] rounded-full border border-white/15 bg-[#191f18]/95 px-2.5 py-1.5 flex items-center justify-between shadow-lg">
            <div className="flex items-center gap-1.5 text-[8px] text-white/75">
              <Sparkles className="h-2.5 w-2.5 text-lime-400 shrink-0" />
              <span className="truncate">
                {phase === 2 ? 'Rewriting bullets with metrics...' : 'ASK Mori AI for adjustments'}
              </span>
            </div>
            <span className="h-4 w-4 rounded-full bg-emerald-600 flex items-center justify-center">
              <ChevronRight className="h-2.5 w-2.5 text-white" />
            </span>
          </div>
        </div>
      </div>

      {/* Right Side Tiles Rail */}
      <div className="w-12 shrink-0 border-l border-white/[0.06] bg-[#121610] p-1.5 flex flex-col items-center gap-1.5">
        {[
          { label: 'CV', active: !showCoverLetter && phase !== 2 },
          { label: 'LETTER', active: showCoverLetter },
          { label: 'ATS', active: false },
          { label: 'AI CHAT', active: phase === 2 },
          { label: 'DESIGN', active: false },
        ].map((tile) => (
          <div
            key={tile.label}
            className={`relative w-full aspect-square rounded-lg border flex flex-col items-center justify-center text-[6px] font-bold tracking-tight transition-colors duration-300 ${
              tile.active
                ? 'border-transparent text-emerald-300'
                : 'border-white/10 bg-white/[0.03] text-white/50'
            }`}
          >
            {tile.active && (
              <motion.div
                layoutId="editor-rail-active"
                transition={{ type: 'spring', stiffness: 320, damping: 28 }}
                className="absolute inset-0 rounded-lg border border-emerald-400/70 bg-emerald-950/70"
              />
            )}
            <FileText className="relative z-10 h-2.5 w-2.5 mb-0.5" />
            <span className="relative z-10">{tile.label}</span>
          </div>
        ))}
        <div className="mt-auto w-full aspect-square rounded-lg bg-[#013f2e] border border-emerald-500/40 flex flex-col items-center justify-center text-[6.5px] font-bold text-white">
          <ChevronRight className="h-3 w-3" />
          <span>NEXT</span>
        </div>
      </div>

      <AnimatedCursor x={cursorPos.x} y={cursorPos.y} clicking={cursorPos.click} />
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. JOBS HUB & SPONSORSHIP SCENE (matches Jobs Hub UI screenshot)           */
/* -------------------------------------------------------------------------- */
const JobsHubScene: React.FC<{ variant: 'fresh' | 'sponsorship' }> = ({ variant }) => {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPhase((p) => (p + 1) % 4);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const visaActive = variant === 'sponsorship' || phase >= 1;
  const appliedIdx = phase >= 3 ? 0 : -1;

  const cursorPos =
    phase === 0
      ? { x: '46%', y: '34%', click: false }
      : phase === 1
        ? { x: '52%', y: '34%', click: true }
        : phase === 2
          ? { x: '36%', y: '78%', click: false }
          : { x: '36%', y: '78%', click: true };

  const jobs = [
    {
      company: 'Stripe',
      role: 'Senior Product Manager',
      loc: 'London, UK',
      visa: 'UK Visa Sponsored',
      match: '94% Match',
      age: '18m ago',
    },
    {
      company: 'Cloudflare',
      role: 'Staff Systems Engineer',
      loc: 'Austin, USA',
      visa: 'USA H-1B Sponsored',
      match: '91% Match',
      age: '42m ago',
    },
    {
      company: 'Linear',
      role: 'Product Designer',
      loc: 'Remote · UK/US',
      visa: 'UK Visa Sponsored',
      match: '89% Match',
      age: '1h ago',
    },
    {
      company: 'Airbnb',
      role: 'ML Platform Engineer',
      loc: 'San Francisco, USA',
      visa: 'USA Visa Sponsored',
      match: '88% Match',
      age: '2h ago',
    },
  ];

  return (
    <div className="relative flex flex-col h-full w-full bg-[#0d120e] text-white p-3 select-none overflow-hidden">
      {/* Top Bar */}
      <div className="flex items-center justify-between mb-2">
        <div>
          <div className="text-xs font-extrabold tracking-tight">Jobs Hub</div>
          <div className="text-[7.5px] text-white/50">
            {variant === 'fresh' ? '2,000–4,000 fresh jobs added daily' : 'Verified UK & USA sponsorship tags'}
          </div>
        </div>
        <div className="inline-flex items-center gap-1 rounded-full bg-emerald-950/80 border border-emerald-500/30 px-2 py-0.5 text-[7.5px] font-bold text-lime-300">
          <Zap className="h-2.5 w-2.5" />
          <span>Auto-Apply 1/50</span>
        </div>
      </div>

      {/* Search & Filter Banner */}
      <div className="rounded-xl border border-white/10 bg-gradient-to-r from-[#013f2e]/70 via-[#0d2419] to-[#0a1711] p-2.5 mb-2.5">
        <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 mb-2">
          <Search className="h-3 w-3 text-white/40" />
          <span className="text-[8px] text-white/60">Search jobs, companies, or skills...</span>
          <span className="ml-auto rounded bg-emerald-700/60 px-1.5 py-0.5 text-[7px] font-bold text-white">
            +2,840 today
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <span className="rounded-full bg-lime-400 px-2 py-0.5 text-[7px] font-black text-[#013f2e]">
            Recommended
          </span>
          <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[7px] text-white/75">
            Remote
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[7px] font-bold transition-colors ${
              visaActive
                ? 'border-lime-400/70 bg-lime-400/20 text-lime-300'
                : 'border-white/15 bg-white/5 text-white/75'
            }`}
          >
            Visa Sponsorship (UK/US)
          </span>
          <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[7px] text-white/75">
            Auto-Apply
          </span>
        </div>
      </div>

      {/* Job Cards Grid */}
      <div className="grid grid-cols-2 gap-2 flex-1 min-h-0">
        {jobs.map((job, idx) => {
          const isApplied = appliedIdx === idx;
          return (
            <motion.div
              key={job.company}
              layout
              className="rounded-xl border border-white/10 bg-[#141915] p-2 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[7.5px] font-bold text-white/70">{job.company}</span>
                  <span className="text-[7px] font-bold text-lime-400">{job.match}</span>
                </div>
                <div className="text-[8.5px] font-extrabold text-white mt-0.5 leading-tight truncate">
                  {job.role}
                </div>
                <div className="text-[7px] text-white/50 mt-0.5">{job.loc}</div>
                <div className="mt-1.5 flex items-center gap-1 flex-wrap">
                  <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 px-1.5 py-0.5 text-[6.5px] font-bold text-emerald-300">
                    <Globe className="h-2 w-2" />
                    {job.visa}
                  </span>
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between gap-1.5 pt-1.5 border-t border-white/[0.06]">
                <span className="text-[6.5px] text-amber-300/90 flex items-center gap-0.5">
                  <Clock className="h-2 w-2" /> {job.age}
                </span>
                <motion.span
                  layout
                  transition={{ type: 'spring', stiffness: 340, damping: 26 }}
                  className={`rounded-md px-2 py-0.5 text-[7px] font-bold transition-colors duration-300 ${
                    isApplied
                      ? 'bg-emerald-500 text-[#013f2e]'
                      : 'bg-[#013f2e] text-white border border-emerald-500/40'
                  }`}
                >
                  {isApplied ? '✓ Applied' : 'Apply'}
                </motion.span>
              </div>
            </motion.div>
          );
        })}
      </div>

      <AnimatedCursor x={cursorPos.x} y={cursorPos.y} clicking={cursorPos.click} />
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. AUTO-APPLY AGENT SCENE (matches Application Journey screenshot)         */
/* -------------------------------------------------------------------------- */
const AutoApplyScene: React.FC = () => {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPhase((p) => (p + 1) % 4);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const progressPct = phase === 0 ? 35 : phase === 1 ? 65 : phase === 2 ? 90 : 100;
  const activeStage = phase < 2 ? 1 : 2; // 1 = Tailored, 2 = Applied

  const stages = [
    { name: 'Saved', sub: 'Bookmarked to tracker' },
    { name: 'Tailored', sub: activeStage === 1 ? 'Submitting via automation...' : 'Tailored CV & Cover Letter' },
    { name: 'Applied', sub: activeStage === 2 ? 'Application submitted ✓' : 'Upcoming' },
    { name: 'Interview', sub: 'Interview rounds & prep' },
  ];

  return (
    <div className="relative flex h-full w-full bg-[#0e120e] text-white p-3 gap-3 select-none overflow-hidden">
      {/* Left Vertical Stepper */}
      <div className="w-[34%] flex flex-col justify-center space-y-3 border-r border-white/[0.06] pr-2.5">
        {stages.map((st, i) => {
          const done = i < activeStage || (i === 2 && phase === 3);
          const current = i === activeStage && !(i === 2 && phase === 3);
          return (
            <div key={st.name} className="relative flex items-start gap-2">
              <div
                className={`relative mt-0.5 h-4 w-4 rounded-full flex items-center justify-center shrink-0 border text-[7px] font-bold transition-colors duration-300 ${
                  done
                    ? 'bg-emerald-500 border-emerald-400 text-[#013f2e]'
                    : current
                      ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                      : 'bg-white/5 border-white/15 text-white/40'
                }`}
              >
                {current && (
                  <motion.span
                    layoutId="autoapply-stage-ring"
                    transition={{ type: 'spring', stiffness: 280, damping: 24 }}
                    className="absolute -inset-1 rounded-full border border-sky-400/60"
                  />
                )}
                {done ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : i + 1}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className={`text-[8.5px] font-bold ${done || current ? 'text-white' : 'text-white/45'}`}>
                    {st.name}
                  </span>
                  {current && (
                    <span className="rounded bg-sky-500/20 px-1 py-0.2 text-[6px] font-bold text-sky-300">
                      LIVE
                    </span>
                  )}
                </div>
                <div className="text-[6.8px] text-white/50 truncate">{st.sub}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Right Automation Panel */}
      <div className="flex-1 flex flex-col justify-between min-w-0 space-y-2">
        <div className="rounded-xl border border-white/10 bg-[#141914] p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[7px] font-mono uppercase tracking-wider text-white/50">
              Application Journey
            </span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[7px] font-bold ${
                progressPct === 100
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                  : 'bg-sky-500/20 text-sky-300 border border-sky-400/30'
              }`}
            >
              {progressPct === 100 ? 'Submitted' : 'Submitting'}
            </span>
          </div>

          <div>
            <div className="flex items-center justify-between text-[8px] font-semibold mb-1">
              <span className="flex items-center gap-1 text-lime-300">
                <span className="h-1.5 w-1.5 rounded-full bg-lime-400 animate-pulse" />
                {progressPct === 100 ? 'Application submitted successfully' : 'Applying for you now...'}
              </span>
              <span className="tabular-nums text-white/80">{progressPct}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-lime-400"
                animate={{ width: `${progressPct}%` }}
                transition={{ duration: 0.5, ease: 'easeOut' }}
              />
            </div>
          </div>
        </div>

        {/* Deterministic Form Fill Preview */}
        <div className="rounded-xl border border-white/10 bg-[#141914] p-2.5 space-y-1.5 flex-1">
          <div className="text-[7px] font-mono uppercase tracking-wider text-white/50">
            Deterministic Form Autofill
          </div>
          {[
            { label: 'Full Name', value: 'Alexander Chen', readyAt: 0 },
            { label: 'Work Auth', value: 'UK Skilled Worker / Authorized', readyAt: 1 },
            { label: 'Resume PDF', value: 'Alex_Chen_Tailored_Stripe.pdf', readyAt: 1 },
            { label: 'Cover Letter', value: 'Attached · JD Matched', readyAt: 2 },
          ].map((field) => {
            const filled = phase >= field.readyAt;
            return (
              <div
                key={field.label}
                className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-black/25 px-2 py-1"
              >
                <span className="text-[7px] text-white/50">{field.label}</span>
                <span className="flex items-center gap-1 text-[7.5px] font-semibold text-white/90">
                  {filled ? (
                    <>
                      <span className="truncate max-w-[115px]">{field.value}</span>
                      <CheckCircle2 className="h-2.5 w-2.5 text-lime-400 shrink-0" />
                    </>
                  ) : (
                    <span className="text-white/30">Filling...</span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. JOB TRACKER KANBAN SCENE (matches Applications Kanban screenshot)       */
/* -------------------------------------------------------------------------- */
const TrackerKanbanScene: React.FC = () => {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPhase((p) => (p + 1) % 3);
    }, 1333);
    return () => window.clearInterval(id);
  }, []);

  // Moving card moves across columns: 0 = Staging, 1 = Applied, 2 = Interview
  const activeCol = phase;

  const cursorPos =
    phase === 0
      ? { x: '22%', y: '54%', click: true }
      : phase === 1
        ? { x: '50%', y: '54%', click: false }
        : { x: '78%', y: '54%', click: true };

  const columns = [
    { key: 'staging', label: 'Staging', count: phase === 0 ? 4 : 3 },
    { key: 'applied', label: 'Applied', count: phase === 1 ? 5 : 4 },
    { key: 'interview', label: 'Interview', count: phase === 2 ? 3 : 2 },
  ];

  return (
    <div className="relative flex flex-col h-full w-full bg-[#0d110e] text-white p-3 select-none overflow-hidden">
      {/* Header + Mini KPI Row */}
      <div className="flex items-center justify-between mb-2">
        <div>
          <div className="text-xs font-extrabold tracking-tight">Applications Tracker</div>
          <div className="text-[7.5px] text-white/50">Track every application, from saved to offer</div>
        </div>
        <span className="rounded-full bg-lime-400 px-2 py-0.5 text-[7.5px] font-black text-[#013f2e]">
          + Add Job
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5 mb-2.5">
        {[
          { label: 'Total Apps', val: '31' },
          { label: 'Applied', val: phase >= 1 ? '18' : '17' },
          { label: 'Interviews', val: phase === 2 ? '3' : '2' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-lg border border-white/10 bg-[#141814] px-2 py-1.5">
            <div className="text-[6.5px] text-white/50">{kpi.label}</div>
            <div className="text-[11px] font-extrabold text-white tabular-nums">{kpi.val}</div>
          </div>
        ))}
      </div>

      {/* 3 Kanban Columns */}
      <div className="grid grid-cols-3 gap-2 flex-1 min-h-0">
        {columns.map((col, colIdx) => (
          <div
            key={col.key}
            className="rounded-xl border border-white/[0.08] bg-[#121612] p-1.5 flex flex-col gap-1.5"
          >
            <div className="flex items-center justify-between px-1 py-0.5 border-b border-white/[0.06]">
              <span className="text-[7.5px] font-bold text-white/85">{col.label}</span>
              <span className="text-[7px] font-bold text-white/45 tabular-nums">{col.count}</span>
            </div>

            {/* Static background card */}
            <div className="rounded-lg border border-white/[0.07] bg-[#181d18] p-1.5 opacity-75">
              <div className="text-[7.5px] font-bold text-white/85 truncate">
                {colIdx === 0 ? 'Data Analyst' : colIdx === 1 ? 'Product Lead' : 'Staff Engineer'}
              </div>
              <div className="text-[6.5px] text-white/45">
                {colIdx === 0 ? 'Databricks' : colIdx === 1 ? 'Airbnb' : 'Cloudflare'}
              </div>
            </div>

            {/* Animated Moving Card */}
            {activeCol === colIdx && (
              <motion.div
                layoutId="tracker-moving-card"
                layout
                transition={{ type: 'spring', stiffness: 210, damping: 24, mass: 0.85 }}
                className="rounded-lg border border-lime-400/60 bg-gradient-to-br from-[#013f2e] to-[#13221a] p-2 shadow-lg shadow-emerald-950/50"
              >
                <div className="flex items-center justify-between gap-1">
                  <motion.span layout className="text-[6.5px] font-bold text-lime-300 uppercase">
                    {colIdx === 0 ? 'Ready' : colIdx === 1 ? 'Submitted' : 'Interview'}
                  </motion.span>
                  <span className="text-[6.5px] font-bold text-white/75">94%</span>
                </div>
                <div className="text-[8px] font-extrabold text-white mt-0.5 leading-tight">
                  Senior Product Mgr
                </div>
                <div className="text-[6.8px] text-white/60">Stripe · UK</div>
                <div className="mt-1.5 h-1 w-full rounded-full bg-white/10 overflow-hidden">
                  <motion.div
                    className="h-full bg-lime-400 rounded-full"
                    animate={{ width: colIdx === 0 ? '45%' : colIdx === 1 ? '75%' : '100%' }}
                    transition={{ type: 'spring', stiffness: 180, damping: 24 }}
                  />
                </div>
              </motion.div>
            )}
          </div>
        ))}
      </div>

      <AnimatedCursor x={cursorPos.x} y={cursorPos.y} clicking={cursorPos.click} />
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* PUBLIC 1:1 WINDOW-FRAME WRAPPER (matches 2026-12-01_16-53-50.png)          */
/* -------------------------------------------------------------------------- */
export interface AnimatedAppShowcaseProps {
  scene: ShowcaseSceneId;
  badge?: string;
  title?: string;
  className?: string;
}

const SCENE_TITLES: Record<ShowcaseSceneId, string> = {
  'editor-ai': 'BuildAIResume — AI CV Editor',
  'tailored-docs': 'BuildAIResume — Tailored CV & Cover Letter',
  'jobs-fresh': 'BuildAIResume — Fresh Jobs Discovery',
  'jobs-sponsorship': 'BuildAIResume — UK & USA Sponsorship',
  'auto-apply': 'BuildAIResume — Auto-Apply Agent',
  'job-tracker': 'BuildAIResume — Job Tracker',
};

const SCENE_BACKGROUNDS: Record<ShowcaseSceneId, string> = {
  'editor-ai':
    'radial-gradient(circle at 18% 18%, #2e4635 0%, #17241b 55%, #0c130e 100%)',
  'tailored-docs':
    'radial-gradient(circle at 18% 18%, #6b3b2a 0%, #381e15 55%, #190d09 100%)',
  'jobs-fresh':
    'radial-gradient(circle at 18% 18%, #69502b 0%, #362815 55%, #171109 100%)',
  'jobs-sponsorship':
    'radial-gradient(circle at 18% 18%, #344a3c 0%, #1c2820 55%, #0e1410 100%)',
  'auto-apply':
    'radial-gradient(circle at 18% 18%, #543b28 0%, #2c1e14 55%, #140d09 100%)',
  'job-tracker':
    'radial-gradient(circle at 18% 18%, #4b4239 0%, #27221d 55%, #12100e 100%)',
};

export const AnimatedAppShowcase: React.FC<AnimatedAppShowcaseProps> = ({
  scene,
  badge,
  title,
  className = '',
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.85);
  const LOGICAL_WIDTH = 440;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateScale = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setScale(w / LOGICAL_WIDTH);
      }
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const renderScene = () => {
    switch (scene) {
      case 'editor-ai':
        return <EditorScene variant="ai" />;
      case 'tailored-docs':
        return <EditorScene variant="tailored" />;
      case 'jobs-fresh':
        return <JobsHubScene variant="fresh" />;
      case 'jobs-sponsorship':
        return <JobsHubScene variant="sponsorship" />;
      case 'auto-apply':
        return <AutoApplyScene />;
      case 'job-tracker':
        return <TrackerKanbanScene />;
    }
  };

  return (
    <div
      className={`relative aspect-square w-full overflow-hidden rounded-2xl border border-white/10 shadow-2xl transition-all duration-500 ${className}`}
      style={{
        background: SCENE_BACKGROUNDS[scene],
      }}
    >
      {/* Cropped/Zoomed macOS Window Frame — offset down & right to reveal clean earth-tone bg */}
      <div
        className="absolute right-0 bottom-0 left-7 sm:left-11 top-7 sm:top-10 rounded-tl-xl border-t border-l border-white/20 bg-[#121612] shadow-[-12px_-8px_40px_rgba(0,0,0,0.55)] overflow-hidden flex flex-col"
      >
        {/* Window Titlebar */}
        <div className="flex items-center gap-2 px-3 py-2 border-b border-white/[0.08] bg-[#181c17] shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
          </div>
          <span className="mx-auto text-[10px] font-medium text-white/55 truncate pr-6">
            {SCENE_TITLES[scene]}
          </span>
        </div>

        {/* Live Animated App UI — proportionally scaled from 440px logical canvas */}
        <div ref={viewportRef} className="relative flex-1 min-h-0 overflow-hidden">
          <div
            className="origin-top-left"
            style={{
              width: `${LOGICAL_WIDTH}px`,
              height: `${100 / scale}%`,
              transform: `scale(${scale})`,
            }}
          >
            {renderScene()}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AnimatedAppShowcase;
