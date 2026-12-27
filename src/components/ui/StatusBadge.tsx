import React from 'react';
import { normalizeTaskStatus } from '../../utils/taskStatus';

export interface StatusBadgeProps {
  status?: string | null;
  label?: string;
  variant?: 'pill' | 'dot' | 'soft';
  className?: string;
}

export function getStatusColorClasses(status?: string | null): string {
  const norm = normalizeTaskStatus(status);
  if (norm === 'Completed') {
    return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
  }
  if (norm === 'In Progress') {
    return 'bg-blue-50 text-blue-700 border border-blue-200';
  }
  return 'bg-amber-50 text-amber-700 border border-amber-200';
}

export function getStatusDotClass(status?: string | null): string {
  const norm = normalizeTaskStatus(status);
  if (norm === 'Completed') return 'bg-emerald-500';
  if (norm === 'In Progress') return 'bg-primary';
  return 'bg-slate-300';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  label,
  variant = 'pill',
  className = '',
}) => {
  if (variant === 'dot') {
    return (
      <span
        className={`inline-block w-2 h-2 rounded-full ${getStatusDotClass(status)} ${className}`}
        title={label || status || 'Pending'}
      />
    );
  }

  const baseClass =
    variant === 'soft'
      ? 'px-2.5 py-1 rounded-lg text-[10px] font-extrabold'
      : 'px-2 py-0.5 rounded-full text-[10px] font-extrabold';

  return (
    <span className={`${baseClass} ${getStatusColorClasses(status)} ${className}`}>
      {label || status || 'Pending'}
    </span>
  );
};

export default StatusBadge;
