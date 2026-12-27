import React from 'react';

export interface ResourceData {
  name: string;
  scheduledHours: number;
  capacityHours: number;
}

interface ResourceUtilizationProps {
  data: ResourceData[];
}

const ResourceUtilization: React.FC<ResourceUtilizationProps> = ({ data }) => {
  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 w-full h-[220px]">
        <p className="text-xs font-bold text-slate-400">No workload data.</p>
      </div>
    );
  }

  const maxVal = Math.max(...data.map((d) => Math.max(d.scheduledHours, d.capacityHours)), 40);

  return (
    <div className="w-full space-y-3 pl-4 pr-1 py-1 overflow-y-auto max-h-[220px] custom-scrollbar">
      {data.map((item) => {
        const capacityPct = Math.min(100, Math.round((item.capacityHours / maxVal) * 100));
        const scheduledPct = Math.min(100, Math.round((item.scheduledHours / maxVal) * 100));
        const ratio = item.capacityHours > 0 ? item.scheduledHours / item.capacityHours : 0;
        const barColor =
          ratio > 1
            ? 'bg-rose-500'
            : ratio > 0.8
              ? 'bg-amber-500'
              : 'bg-blue-500';

        return (
          <div key={item.name} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-slate-700 truncate">{item.name}</span>
              <span className="font-semibold text-slate-500 shrink-0 tabular-nums">
                {item.scheduledHours} / {item.capacityHours} hrs
              </span>
            </div>
            <div className="relative h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-slate-200/80"
                style={{ width: `${capacityPct}%` }}
              />
              <div
                className={`relative h-full rounded-full transition-[width] duration-300 ${barColor}`}
                style={{ width: `${scheduledPct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default React.memo(ResourceUtilization);
