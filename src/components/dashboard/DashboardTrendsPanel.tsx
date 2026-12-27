import React, { useState } from 'react';
import {
  Activity,
  FileText,
  PieChart as PieChartIcon,
  AlertTriangle,
  CheckSquare,
  ChevronRight,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ComposedChart,
  Bar,
  Line,
  PieChart,
  Pie,
  Cell,
} from 'recharts';

export interface DashboardTrendsPanelProps {
  isTeamView: boolean;
  timeRange: '7d' | '14d';
  onTimeRangeChange: (range: '7d' | '14d') => void;
  activityData: Array<{ name: string; CompletedTasks: number; Reports: number }>;
  reportsTrendData: Array<{
    name: string;
    'Avg Hours': number;
    'Confidence / 5': number;
    'Report Count': number;
  }>;
  pieData: Array<{ name: string; value: number }>;
  taskTimelineStats: {
    overdue: number;
    dueThisWeek: number;
    dueLater: number;
    noDate: number;
  };
  onNavigateTasks: () => void;
}

type TrendTab = 'velocity' | 'reporting' | 'health';

const STATUS_COLORS: Record<string, string> = {
  Pending: '#F59E0B',
  'In Progress': '#2098D0',
  Completed: '#10B981',
};

export default function DashboardTrendsPanel({
  isTeamView,
  timeRange,
  onTimeRangeChange,
  activityData,
  reportsTrendData,
  pieData,
  taskTimelineStats,
  onNavigateTasks,
}: DashboardTrendsPanelProps) {
  const [trendTab, setTrendTab] = useState<TrendTab>('velocity');

  const totalPieTasks = pieData.reduce((acc, d) => acc + d.value, 0);

  const radarRows = [
    {
      label: 'Overdue',
      count: taskTimelineStats.overdue,
      rowClass: 'bg-rose-50/50 border-rose-100 border-l-rose-500 text-rose-700',
    },
    {
      label: 'Due This Week',
      count: taskTimelineStats.dueThisWeek,
      rowClass: 'bg-amber-50/50 border-amber-100 border-l-amber-500 text-amber-800',
    },
    {
      label: 'Upcoming',
      count: taskTimelineStats.dueLater,
      rowClass: 'bg-sky-50/50 border-sky-100 border-l-[#2098D0] text-[#116b96]',
    },
    {
      label: 'No Due Date',
      count: taskTimelineStats.noDate,
      rowClass: 'bg-slate-50 border-slate-200/70 border-l-slate-400 text-slate-600',
    },
  ];

  return (
    <section className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-2xs">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            {trendTab === 'velocity' && <Activity className="w-4.5 h-4.5 text-[#2098D0]" />}
            {trendTab === 'reporting' && <FileText className="w-4.5 h-4.5 text-[#2098D0]" />}
            {trendTab === 'health' && <PieChartIcon className="w-4.5 h-4.5 text-[#2098D0]" />}
            <span>
              {trendTab === 'velocity'
                ? 'Velocity & Reports'
                : trendTab === 'reporting'
                  ? 'Hours & Confidence'
                  : 'Task Health & Priority Radar'}
            </span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {trendTab === 'velocity'
              ? `${isTeamView ? 'Team' : 'Your'} completed tasks and daily report submissions.`
              : trendTab === 'reporting'
                ? `Last 7 days average logged hours vs ${isTeamView ? 'team' : 'your'} confidence score.`
                : 'Live status breakdown and due-date urgency buckets.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {trendTab === 'velocity' && (
            <div className="bg-slate-100 p-0.5 rounded-lg flex items-center border border-slate-200/60">
              <button
                type="button"
                onClick={() => onTimeRangeChange('7d')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                  timeRange === '7d'
                    ? 'bg-white shadow-xs text-slate-900'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                7d
              </button>
              <button
                type="button"
                onClick={() => onTimeRangeChange('14d')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                  timeRange === '14d'
                    ? 'bg-white shadow-xs text-slate-900'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                14d
              </button>
            </div>
          )}

          <div className="bg-slate-100 p-0.5 rounded-xl flex items-center border border-slate-200/60">
            <button
              type="button"
              onClick={() => setTrendTab('velocity')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                trendTab === 'velocity'
                  ? 'bg-[#0B1220] text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Velocity
            </button>
            <button
              type="button"
              onClick={() => setTrendTab('reporting')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                trendTab === 'reporting'
                  ? 'bg-[#0B1220] text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Hours vs Conf
            </button>
            <button
              type="button"
              onClick={() => setTrendTab('health')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                trendTab === 'health'
                  ? 'bg-[#0B1220] text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Task Health
            </button>
          </div>
        </div>
      </div>

      {trendTab === 'velocity' && (
        <div className="h-64 sm:h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={activityData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="spxColorTasks" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10B981" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="spxColorReports" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2098D0" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#2098D0" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                dy={8}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                allowDecimals={false}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: '0.75rem',
                  border: '1px solid #e2e8f0',
                  boxShadow: '0 8px 16px -4px rgb(0 0 0 / 0.08)',
                }}
              />
              <Legend
                iconType="circle"
                wrapperStyle={{ paddingTop: '10px', fontSize: '11px', fontWeight: 700, color: '#475569' }}
              />
              <Area
                isAnimationActive={false}
                type="monotone"
                name="Completed Tasks"
                dataKey="CompletedTasks"
                stroke="#10B981"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#spxColorTasks)"
              />
              <Area
                isAnimationActive={false}
                type="monotone"
                name="Submitted Reports"
                dataKey="Reports"
                stroke="#2098D0"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#spxColorReports)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {trendTab === 'reporting' && (
        <div className="h-64 sm:h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={reportsTrendData} margin={{ top: 10, right: 0, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                dy={8}
              />
              <YAxis
                yAxisId="left"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                allowDecimals={false}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                allowDecimals={false}
                domain={[0, 5]}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: '0.75rem',
                  border: '1px solid #e2e8f0',
                  boxShadow: '0 8px 16px -4px rgb(0 0 0 / 0.08)',
                }}
              />
              <Legend
                iconType="circle"
                wrapperStyle={{ paddingTop: '10px', fontSize: '11px', fontWeight: 700, color: '#475569' }}
              />
              <Bar
                isAnimationActive={false}
                yAxisId="left"
                dataKey="Avg Hours"
                fill="#2098D0"
                radius={[6, 6, 0, 0]}
                maxBarSize={38}
              />
              <Line
                isAnimationActive={false}
                yAxisId="right"
                type="monotone"
                dataKey="Confidence / 5"
                stroke="#F59E0B"
                strokeWidth={2.5}
                dot={{ r: 4, fill: '#F59E0B' }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      {trendTab === 'health' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
          <div>
            {pieData.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-56 text-center">
                <CheckSquare className="w-10 h-10 text-slate-200 mb-2" />
                <p className="text-xs font-bold text-slate-400">No tasks available.</p>
              </div>
            ) : (
              <div className="h-56 relative">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      isAnimationActive={false}
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={62}
                      outerRadius={82}
                      paddingAngle={5}
                      dataKey="value"
                      stroke="none"
                      labelLine={false}
                    >
                      {pieData.map((entry) => (
                        <Cell
                          key={entry.name}
                          fill={STATUS_COLORS[entry.name] || '#64748b'}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        borderRadius: '0.75rem',
                        border: '1px solid #e2e8f0',
                        fontWeight: 700,
                      }}
                    />
                    <Legend
                      iconType="circle"
                      wrapperStyle={{ fontSize: '11px', fontWeight: 700, color: '#475569' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none pb-6">
                  <span className="text-3xl font-black text-slate-900 font-display tabular-nums">
                    {totalPieTasks}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                    Tasks
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                Priority Radar
              </span>
              <button
                type="button"
                onClick={onNavigateTasks}
                className="text-[11px] font-bold text-[#2098D0] hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                <span>Open Tasks</span>
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>
            {radarRows.map((row) => (
              <button
                key={row.label}
                type="button"
                onClick={onNavigateTasks}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-l-4 transition-all hover:shadow-xs cursor-pointer ${row.rowClass}`}
              >
                <span className="text-xs font-bold">{row.label}</span>
                <span className="text-base font-black font-display tabular-nums">{row.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
