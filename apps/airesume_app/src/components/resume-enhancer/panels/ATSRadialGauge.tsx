'use client';

import React, { useMemo } from 'react';
import { Loader2, RefreshCw, Sparkles } from 'lucide-react';

interface CategoryScore {
  name: string;
  score: number;
}

interface ATSRadialGaugeProps {
  score: number;
  verdict?: string;
  verdictSub?: string;
  gapsCount: number;
  matchedCount: number;
  partialCount: number;
  trackLabel?: string;
  cvType?: string;
  isAnalyzing?: boolean;
  onRefresh?: () => void;
  onAskMori?: () => void;
  categoryScores?: CategoryScore[];
  onHoverMetric?: (item: any, severity: 'critical' | 'warning' | 'strength' | 'action' | 'info', clientY?: number) => void;
  onLeaveMetric?: () => void;
}

const TOTAL_TICKS = 80;
// Arc sweeps from 140deg (bottom-left) clockwise to 400deg (bottom-right) = 260deg span
const START_ANGLE_DEG = 140;
const SWEEP_DEG = 260;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function resolveScoreTier(score: number): { label: string; toneClass: string } {
  if (score >= 85) return { label: 'Strong', toneClass: 'text-emerald-700 dark:text-emerald-300' };
  if (score >= 70) return { label: 'Good', toneClass: 'text-teal-700 dark:text-teal-300' };
  if (score >= 50) return { label: 'Fair', toneClass: 'text-amber-700 dark:text-amber-300' };
  return { label: 'Weak', toneClass: 'text-rose-700 dark:text-rose-300' };
}

export const ATSRadialGauge: React.FC<ATSRadialGaugeProps> = ({
  score,
  verdict,
  verdictSub,
  gapsCount,
  matchedCount,
  partialCount,
  trackLabel,
  cvType,
  isAnalyzing = false,
  onRefresh,
  onAskMori,
  categoryScores = [],
  onHoverMetric,
  onLeaveMetric,
}) => {
  const clampedScore = Math.max(0, Math.min(100, Math.round(score || 0)));
  const pointsToGain = Math.max(0, 100 - clampedScore);
  const tier = resolveScoreTier(clampedScore);

  const cx = 130;
  const cy = 114;
  const outerR = 96;
  const innerR = 84;
  const labelR = 69;

  const filledTicks = Math.round((clampedScore / 100) * TOTAL_TICKS);
  const needleAngle = START_ANGLE_DEG + (clampedScore / 100) * SWEEP_DEG;
  const needleTip = polarToCartesian(cx, cy, outerR + 6, needleAngle);
  const needleBase = polarToCartesian(cx, cy, 38, needleAngle);

  const scaleMarks = useMemo(
    () =>
      [0, 20, 40, 60, 80, 100].map((val) => {
        const ang = START_ANGLE_DEG + (val / 100) * SWEEP_DEG;
        return {
          val,
          pos: polarToCartesian(cx, cy, labelR, ang),
        };
      }),
    []
  );

  // Determine unmet tick color based on remaining gap severity
  const unmetTickColor =
    clampedScore >= 80 ? '#ea580c' : clampedScore >= 55 ? '#e11d48' : '#dc2626';

  const typeSubtitle =
    cvType === 'master'
      ? 'Profile CV · Readiness audit'
      : cvType === 'journey'
        ? 'Tailored CV · Live JD audit'
        : 'Standalone CV · Role audit';

  return (
    <div className="rounded-2xl overflow-hidden border border-orange-200/80 dark:border-white/10 shadow-sm">
      {/* Upper Gauge Card (Coverage Score inspired warm ambient surface) */}
      <div
        className="relative px-4 pt-4 pb-3.5 text-gray-900 dark:text-white transition-colors"
        style={{
          background:
            'radial-gradient(110% 90% at 50% 62%, rgba(251, 146, 60, 0.42) 0%, rgba(253, 186, 116, 0.25) 48%, rgba(255, 247, 237, 0.96) 100%)',
        }}
      >
        {/* Dark-mode atmospheric overlay so text remains sharp and warm */}
        <div
          aria-hidden="true"
          className="hidden dark:block absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(100% 95% at 50% 65%, rgba(249, 115, 22, 0.24) 0%, rgba(28, 22, 16, 0.95) 68%, rgba(18, 21, 16, 0.98) 100%)',
          }}
        />

        {/* Header & Action Icons */}
        <div className="relative z-10 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-[15px] font-black tracking-tight text-gray-950 dark:text-white leading-tight">
              ATS Coverage Score
            </h4>
            <p className="text-[10.5px] font-medium text-gray-700/85 dark:text-gray-300/80 mt-0.5 truncate">
              {typeSubtitle} · {matchedCount} hits
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onAskMori && (
              <button
                type="button"
                onClick={onAskMori}
                className="p-1.5 rounded-lg text-emerald-700 dark:text-emerald-300 bg-white/70 dark:bg-white/10 hover:bg-white dark:hover:bg-white/15 border border-black/5 dark:border-white/10 transition-all"
                title="Optimize score with AI"
                aria-label="Optimize score with AI"
              >
                <Sparkles className="w-3.5 h-3.5" />
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={isAnalyzing}
                className="p-1.5 rounded-lg text-gray-700 dark:text-gray-200 bg-white/70 dark:bg-white/10 hover:bg-white dark:hover:bg-white/15 border border-black/5 dark:border-white/10 transition-all disabled:opacity-45"
                title="Refresh analysis"
                aria-label="Refresh analysis"
              >
                {isAnalyzing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Radial Tick Gauge SVG */}
        <div className="relative z-10 flex flex-col items-center mt-1">
          <svg
            viewBox="0 0 260 185"
            className="w-full max-w-[238px] h-auto overflow-visible select-none"
            role="img"
            aria-label={`ATS score ${clampedScore} out of 100, ${tier.label}`}
          >
            {/* Tick marks */}
            {Array.from({ length: TOTAL_TICKS + 1 }).map((_, idx) => {
              const angle = START_ANGLE_DEG + (idx / TOTAL_TICKS) * SWEEP_DEG;
              const isFilled = idx <= filledTicks;
              const p1 = polarToCartesian(cx, cy, innerR, angle);
              const p2 = polarToCartesian(cx, cy, outerR, angle);

              return (
                <line
                  key={idx}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={isFilled ? 'currentColor' : unmetTickColor}
                  strokeWidth={isFilled ? 1.5 : 2.1}
                  strokeOpacity={isFilled ? 0.78 : 0.9}
                  strokeLinecap="round"
                  className={isFilled ? 'text-gray-900 dark:text-gray-100' : ''}
                />
              );
            })}

            {/* Inner numerical scale markers (0..100) */}
            {scaleMarks.map(({ val, pos }) => (
              <text
                key={val}
                x={pos.x}
                y={pos.y}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-gray-700/75 dark:fill-gray-300/70 text-[8.5px] font-bold"
              >
                {val}
              </text>
            ))}

            {/* Needle hand */}
            <line
              x1={needleBase.x}
              y1={needleBase.y}
              x2={needleTip.x}
              y2={needleTip.y}
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              className="text-gray-950 dark:text-white transition-all duration-500"
            />
            <circle
              cx={needleTip.x}
              cy={needleTip.y}
              r="3.2"
              className="fill-gray-950 dark:fill-white transition-all duration-500"
            />

            {/* Center Score Typography */}
            <text
              x={cx}
              y={cy - 24}
              textAnchor="middle"
              className={`text-[11px] font-bold fill-current ${tier.toneClass}`}
            >
              {tier.label}
            </text>
            <text
              x={cx}
              y={cy + 14}
              textAnchor="middle"
              className="fill-gray-950 dark:fill-white text-[42px] font-black tracking-tight tabular-nums"
            >
              {clampedScore}
            </text>
            <text
              x={cx}
              y={cy + 36}
              textAnchor="middle"
              className="fill-gray-800/80 dark:fill-gray-200/80 text-[10px] font-bold"
            >
              {pointsToGain > 0 ? `+${pointsToGain} pts to gain` : 'Peak score'}
            </text>

            {/* Unmet gaps callout positioned inside right rim */}
            {gapsCount > 0 && (
              <text
                x={cx + 50}
                y={cy + 18}
                textAnchor="middle"
                className="fill-orange-800 dark:fill-orange-300 text-[9px] font-extrabold"
              >
                {gapsCount} {gapsCount === 1 ? 'gap' : 'gaps'}
              </text>
            )}
          </svg>
        </div>

        {/* Verdict subtitle */}
        {(verdict || verdictSub) && (
          <p
            className="relative z-10 text-center text-[11px] font-semibold text-gray-800/90 dark:text-gray-200/90 leading-snug mb-3 px-2 line-clamp-2"
            title={verdictSub || verdict}
          >
            {verdict || verdictSub}
          </p>
        )}

        {/* 3-Column Summary Row separated by hairline dividers (matches Coverage Score image) */}
        <div className="relative z-10 grid grid-cols-3 border-t border-black/10 dark:border-white/10 pt-2.5 text-center">
          <div className="px-1.5 border-r border-black/10 dark:border-white/10">
            <div className="text-[9.5px] font-semibold text-gray-700/80 dark:text-gray-300/75 truncate">
              Matched
            </div>
            <div className="text-xs font-black text-gray-950 dark:text-white mt-0.5 tabular-nums">
              {matchedCount} hits
            </div>
          </div>
          <div className="px-1.5 border-r border-black/10 dark:border-white/10">
            <div className="text-[9.5px] font-semibold text-gray-700/80 dark:text-gray-300/75 truncate">
              Gaps / Partial
            </div>
            <div className="text-xs font-black text-gray-950 dark:text-white mt-0.5 tabular-nums">
              {gapsCount} / {partialCount}
            </div>
          </div>
          <div className="px-1.5">
            <div className="text-[9.5px] font-semibold text-gray-700/80 dark:text-gray-300/75 truncate">
              Target Track
            </div>
            <div className="text-xs font-black text-gray-950 dark:text-white mt-0.5 truncate" title={trackLabel || 'General'}>
              {trackLabel || 'Focused'}
            </div>
          </div>
        </div>
      </div>

      {/* Lower Contrast Lollipop Telemetry Strip (inspired by bottom dark band of Coverage Score image) */}
      {categoryScores.length > 0 && (
        <div className="bg-[#121411] text-white px-4 py-3 border-t border-white/10">
          <div className="flex items-center justify-between text-[10px] font-bold text-gray-400 mb-2.5">
            <span>Section Signal Breakdown</span>
            <span className="px-2 py-0.5 rounded-full bg-orange-400 text-[#121411] font-black text-[9.5px] tabular-nums">
              Avg {Math.round(categoryScores.reduce((a, b) => a + (b.score || 0), 0) / categoryScores.length)}%
            </span>
          </div>

          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(categoryScores.length, 5)}, minmax(0, 1fr))` }}>
            {categoryScores.slice(0, 5).map((cat, idx) => {
              const s = Math.max(0, Math.min(100, Math.round(cat.score || 0)));
              const sev: 'strength' | 'warning' | 'critical' = s >= 75 ? 'strength' : s >= 55 ? 'warning' : 'critical';
              const stemColor = s >= 75 ? 'bg-emerald-400' : s >= 55 ? 'bg-amber-400' : 'bg-rose-400';
              const dotRing = s >= 75 ? 'border-emerald-400 bg-emerald-400' : s >= 55 ? 'border-amber-400 bg-[#121411]' : 'border-rose-400 bg-rose-400';
              const shortLabel = cat.name.split(/\s+|&/)[0] || cat.name;

              return (
                <button
                  key={idx}
                  type="button"
                  onMouseEnter={(e) => onHoverMetric?.(cat, sev, e.currentTarget.getBoundingClientRect().top)}
                  onMouseLeave={onLeaveMetric}
                  onFocus={(e) => onHoverMetric?.(cat, sev, e.currentTarget.getBoundingClientRect().top)}
                  onBlur={onLeaveMetric}
                  title={`${cat.name}: ${s}%`}
                  className="group/lolli flex flex-col items-center focus:outline-none cursor-pointer"
                >
                  <span className="text-[9.5px] font-bold text-gray-300 group-hover/lolli:text-white tabular-nums mb-1">
                    {s}%
                  </span>
                  <div className="relative h-10 w-px bg-white/15 flex items-end justify-center">
                    <div
                      className={`w-[2px] rounded-full transition-all duration-300 ${stemColor}`}
                      style={{ height: `${Math.max(16, s)}%` }}
                    />
                    <span
                      className={`absolute left-1/2 -translate-x-1/2 w-2 h-2 rounded-full border-2 transition-transform group-hover/lolli:scale-125 ${dotRing}`}
                      style={{ bottom: `calc(${Math.max(16, s)}% - 4px)` }}
                    />
                  </div>
                  <span className="mt-1.5 text-[9px] font-semibold text-gray-400 group-hover/lolli:text-gray-200 truncate max-w-full">
                    {shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default ATSRadialGauge;
