const COMPLETED_STATUS_TOKENS = new Set([
  'completed',
  'done',
  'مكتملة',
  'منجزة',
  'مكتمل',
  'منجز',
]);

const IN_PROGRESS_STATUS_TOKENS = new Set([
  'in progress',
  'in_progress',
  'in review',
  'active',
  'قيد التنفيذ',
]);

export function isTaskCompletedStatus(status?: string | null): boolean {
  const raw = (status || '').toLowerCase().trim();
  return COMPLETED_STATUS_TOKENS.has(raw);
}

export function isTaskInProgressStatus(status?: string | null): boolean {
  const raw = (status || '').toLowerCase().trim();
  return IN_PROGRESS_STATUS_TOKENS.has(raw);
}

export function normalizeTaskStatus(
  status?: string | null
): 'Completed' | 'In Progress' | 'Pending' {
  if (isTaskCompletedStatus(status)) return 'Completed';
  if (isTaskInProgressStatus(status)) return 'In Progress';
  return 'Pending';
}
