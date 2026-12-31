export interface ReportReviewEmailPayload {
  toEmail: string;
  engineerName: string;
  reportDate: string;
  reviewStatus: string;
  managerScore?: number;
  comment?: string;
  reviewerName?: string;
}

export async function notifyReportReviewedEmail(
  payload: ReportReviewEmailPayload
): Promise<{ ok: boolean; emailDelivered?: boolean; simulated?: boolean; message?: string }> {
  if (!payload.toEmail || !payload.toEmail.includes('@')) {
    return { ok: false, message: 'Missing recipient email' };
  }
  try {
    const res = await fetch('/api/send-report-review-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && Boolean(data?.success),
      emailDelivered: Boolean(data?.emailDelivered),
      simulated: Boolean(data?.simulated),
      message: data?.message || data?.error,
    };
  } catch (err: any) {
    return { ok: false, message: err?.message || 'Network error' };
  }
}

export interface LateReminderUser {
  id: string;
  name: string;
  email: string;
  pendingTasks?: Array<{ title: string; expectedOutput?: string }>;
}

export async function sendLateReminderEmails(
  lateUsers: LateReminderUser[]
): Promise<{ ok: boolean; count?: number; emailDelivered?: boolean; warning?: string; error?: string }> {
  if (!lateUsers.length) {
    return { ok: true, count: 0, emailDelivered: false };
  }
  try {
    const res = await fetch('/api/send-late-reminders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lateUsers }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: res.ok && Boolean(data?.success),
      count: data?.count,
      emailDelivered: Boolean(data?.emailDelivered),
      warning: data?.warning,
      error: data?.error,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error' };
  }
}
