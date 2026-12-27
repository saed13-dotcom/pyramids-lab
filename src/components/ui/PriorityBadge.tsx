import React from 'react';

export interface PriorityBadgeProps {
  priority?: string | null;
  className?: string;
  darkSurface?: boolean;
}

export function getPriorityBadgeClasses(priority?: string | null, darkSurface = false): string {
  const p = (priority || 'Medium').toLowerCase();
  if (darkSurface) {
    if (p === 'critical' || p === 'urgent' || p === 'high') {
      return 'bg-red-500/25 text-red-300';
    }
    if (p === 'low') {
      return 'bg-slate-500/25 text-slate-300';
    }
    return 'bg-amber-500/25 text-amber-300';
  }

  if (p === 'critical' || p === 'urgent') {
    return 'bg-rose-100 text-rose-800 border border-rose-200';
  }
  if (p === 'high') {
    return 'bg-rose-50 text-rose-700 border border-rose-200';
  }
  if (p === 'low') {
    return 'bg-slate-100 text-slate-600 border border-slate-200';
  }
  return 'bg-amber-50 text-amber-700 border border-amber-200';
}

export const PriorityBadge: React.FC<PriorityBadgeProps> = ({
  priority,
  className = '',
  darkSurface = false,
}) => {
  const label = priority || 'Medium';
  return (
    <span
      className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${getPriorityBadgeClasses(
        label,
        darkSurface
      )} ${className}`}
    >
      {label}
    </span>
  );
};

export default PriorityBadge;
