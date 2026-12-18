'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Target } from 'lucide-react';
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer } from 'recharts';
import SegmentedToggle from '@/components/ui/SegmentedToggle';

interface ApplicationStats {
  totalApplications: number;
  appliedApplications: number;
  pendingApplications: number;
  rejectedApplications: number;
  interviewApplications: number;
  offerApplications: number;
  // Spider chart data
  draft?: number;
  created?: number;
  applied?: number;
  accepted?: number;
  rejected?: number;
}

interface ApplicationStatsWidgetProps {
  userId: string;
}

const EMPTY_STATS: ApplicationStats = {
  totalApplications: 0,
  appliedApplications: 0,
  pendingApplications: 0,
  rejectedApplications: 0,
  interviewApplications: 0,
  offerApplications: 0,
  draft: 0,
  created: 0,
  applied: 0,
  accepted: 0,
  rejected: 0,
};

const ApplicationStatsWidget: React.FC<ApplicationStatsWidgetProps> = ({ userId }) => {
  const [stats, setStats] = useState<ApplicationStats>(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [timeRange, setTimeRange] = useState<'7d' | '30d' | '90d'>('7d');

  useEffect(() => {
    fetchApplicationStats();
  }, [userId, timeRange]);

  const fetchApplicationStats = async () => {
    if (!userId) {
      setStats(EMPTY_STATS);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const response = await fetch(`/api/analytics/applications?userId=${userId}&range=${timeRange}`);
      if (response.ok) {
        const result = await response.json();
        if (result.success && result.data) {
          setStats(result.data);
        } else {
          setStats(EMPTY_STATS);
        }
      } else {
        setStats(EMPTY_STATS);
      }
    } catch (error) {
      console.error('Error fetching application stats:', error);
      setStats(EMPTY_STATS);
    } finally {
      setLoading(false);
    }
  };

  // Prepare data for spider/radar chart - memoized to prevent duplicate renders
  const { radarData, maxValue } = useMemo(() => {
    const values = [
      stats.draft || 0,
      stats.created || 0,
      stats.applied || 0,
      stats.accepted || 0,
      stats.rejected || 0,
    ];
    const max = Math.max(...values, 0);

    const data = [
      {
        metric: 'Draft',
        value: stats.draft || 0,
        fullMark: max,
      },
      {
        metric: 'Staging',
        value: stats.created || 0,
        fullMark: max,
      },
      {
        metric: 'Applied',
        value: stats.applied || 0,
        fullMark: max,
      },
      {
        metric: 'Accepted',
        value: stats.accepted || 0,
        fullMark: max,
      },
      {
        metric: 'Rejected',
        value: stats.rejected || 0,
        fullMark: max,
      },
    ];

    return { radarData: data, maxValue: max };
  }, [stats.draft, stats.created, stats.applied, stats.accepted, stats.rejected]);

  // Generate custom ticks based on max value to avoid duplicates
  const customTicks = useMemo(() => {
    if (maxValue === 0) {
      return [0];
    } else if (maxValue === 1) {
      return [0, 1];
    } else if (maxValue <= 5) {
      return Array.from({ length: maxValue + 1 }, (_, i) => i);
    } else if (maxValue <= 10) {
      return [0, Math.ceil(maxValue / 2), maxValue];
    } else {
      const step = Math.ceil(maxValue / 5);
      return Array.from({ length: 6 }, (_, i) => i * step).filter(v => v <= maxValue);
    }
  }, [maxValue]);


  return (
    <div
      className="bg-white dark:bg-[#111317] rounded-3xl p-6 shadow-sm border border-gray-100 dark:border-white/5 h-full flex flex-col w-full"
      data-analytics-widget="application-stats"
    >
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-gradient-to-br from-purple-400/20 to-purple-500/20 rounded-xl flex items-center justify-center">
            <Target className="h-4 w-4 text-purple-400" />
          </div>
          <div>
            <h2 className="text-body font-bold text-gray-900 dark:text-white">Application Stats</h2>
            <p className="text-[11px] text-gray-600 dark:text-white/60">Success metrics</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2">
            <SegmentedToggle
              value={timeRange}
              onChange={(value) => setTimeRange(value as '7d' | '30d' | '90d')}
              options={[
                { value: '7d', label: '7D' },
                { value: '30d', label: '30D' },
                { value: '90d', label: '90D' },
              ]}
              theme="purple"
              size="sm"
            />
          </div>
        </div>
      </div>

      {/* Spider/Radar Chart */}
      <div className="bg-white/5 dark:bg-gray-800/30 rounded-lg flex flex-col p-2 flex-1 justify-center">
        <div className="flex items-center justify-center w-full h-[220px]">
          {loading ? (
            <div className="flex items-center justify-center h-full">
              <div className="w-6 h-6 border-2 border-purple-400 border-t-transparent rounded-full animate-spin"></div>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData}>
                <PolarGrid gridType="polygon" stroke="#6b7280" strokeOpacity={0.4} />
                <PolarAngleAxis
                  dataKey="metric"
                  tick={{ fill: '#6b7280', fontSize: 12, fontWeight: 500 }}
                  className="dark:[&_text]:fill-gray-400"
                />
                <PolarRadiusAxis
                  angle={90}
                  domain={maxValue === 0 ? [0, 1] : [0, maxValue]}
                  tick={{ fill: '#9ca3af', fontSize: 10 }}
                  tickFormatter={(value) => Math.round(value).toString()}
                  ticks={maxValue === 0 ? ([0] as any) : (customTicks as any)}
                  className="dark:[&_text]:fill-gray-500"
                />
                <Radar
                  name="Applications"
                  dataKey="value"
                  stroke="#8b5cf6"
                  fill="#8b5cf6"
                  fillOpacity={0.6}
                  strokeWidth={2}
                />
              </RadarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
};

export default ApplicationStatsWidget;
