/**
 * Smart Pyramids Lab Webhook Client Service
 * 
 * Whenever a new event occurs in the lab app, sends a POST request to:
 * https://smartpyramids.com/api/public/lab-webhook
 * 
 * Header:
 * x-lab-secret: <the secret key saved in the form>
 * 
 * Payload:
 * {
 *   "event": "عينة جديدة",
 *   "title": "عينة رقم 245",
 *   "details": "اختياري",
 *   "priority": "high", // low | normal | high (high displays 🚨 in Telegram)
 *   "link": "https://..." // optional: renders "فتح في تطبيق المعمل" button in Telegram
 * }
 */

import type {
  LabEventPriority,
  LabWebhookPayload,
  LabWebhookStatus,
  LabWebhookAuditLog,
} from '../types';

export type {
  LabEventPriority,
  LabWebhookPayload,
  LabWebhookStatus,
  LabWebhookAuditLog,
};

/**
 * Dispatches an event to the Smart Pyramids Lab Webhook via the backend proxy
 * (or fallback directly to smartpyramids.com if needed).
 */
export async function dispatchLabEvent(
  payload: LabWebhookPayload,
  explicitSecret?: string
): Promise<{ success: boolean; status?: number; data?: any; error?: string }> {
  try {
    const res = await fetch('/api/lab-webhook/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        priority: payload.priority || 'normal',
        ...(explicitSecret ? { secret: explicitSecret } : {})
      })
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok || !data.success) {
      console.warn('[Lab Webhook Relay] Server dispatch reported error:', data.error || res.statusText);
      return {
        success: false,
        status: res.status,
        error: data.error || `HTTP ${res.status}: Failed to dispatch lab event`
      };
    }

    return {
      success: true,
      status: data.status || 200,
      data: data.data
    };
  } catch (err: any) {
    console.error('[Lab Webhook Relay] Dispatch network exception:', err);
    return {
      success: false,
      error: err?.message || 'Network exception dispatching lab event'
    };
  }
}

/**
 * Convenience helper: Emit a new Lab Sample event
 */
export async function emitLabSampleEvent({
  sampleNumber,
  details,
  priority = 'high',
  link
}: {
  sampleNumber: string;
  details?: string;
  priority?: LabEventPriority;
  link?: string;
}) {
  return dispatchLabEvent({
    event: 'New Sample',
    title: sampleNumber.startsWith('Sample') ? sampleNumber : `Sample #${sampleNumber}`,
    details,
    priority,
    link: link || `${window.location.origin}/tasks`
  });
}

/**
 * Convenience helper: Emit a Lab Task event
 */
export async function emitLabTaskEvent({
  title,
  assignee,
  priority = 'normal',
  status = 'Todo',
  link
}: {
  title: string;
  assignee?: string;
  priority?: LabEventPriority;
  status?: string;
  link?: string;
}) {
  const isDone = status === 'Completed' || status === 'Done';
  const eventName = isDone ? 'Lab Task Completed' : 'New Lab Task';
  const details = assignee 
    ? `Assignee: ${assignee} • Status: ${status}`
    : `Status: ${status}`;

  return dispatchLabEvent({
    event: eventName,
    title,
    details,
    priority,
    link: link || `${window.location.origin}/tasks`
  });
}

/**
 * Convenience helper: Emit a Daily Report event
 */
export async function emitLabReportEvent({
  engineerName,
  role,
  tasksDone,
  hasBlockers,
  blockers,
  link
}: {
  engineerName: string;
  role?: string;
  tasksDone?: number | string;
  hasBlockers?: boolean;
  blockers?: string;
  link?: string;
}) {
  const details = `${role ? `[${role}] ` : ''}${tasksDone ? `${tasksDone} tasks done` : ''}${hasBlockers ? ` • ⚠️ Blockers: ${blockers}` : ''}`;
  
  return dispatchLabEvent({
    event: 'New Daily Report',
    title: `Engineer Report: ${engineerName}`,
    details: details.trim() || undefined,
    priority: hasBlockers ? 'high' : 'normal',
    link: link || `${window.location.origin}/reports`
  });
}

/**
 * Convenience helper: Emit an Inventory / Hardware Alert event
 */
export async function emitLabInventoryAlert({
  itemName,
  quantity,
  reorderLevel,
  link
}: {
  itemName: string;
  quantity: number;
  reorderLevel: number;
  link?: string;
}) {
  return dispatchLabEvent({
    event: 'Lab Inventory Alert',
    title: `Low Stock: ${itemName}`,
    details: `Remaining: ${quantity} (Reorder Level: ${reorderLevel})`,
    priority: 'high',
    link: link || `${window.location.origin}/inventory`
  });
}

/**
 * Trigger a test event with the exact user specification
 */
export async function testLabWebhook(secret?: string) {
  try {
    const res = await fetch('/api/lab-webhook/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(secret ? { secret } : {})
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message };
  }
}

/**
 * Fetch recent dispatch logs
 */
export async function fetchLabWebhookLogs(limit = 25): Promise<LabWebhookAuditLog[]> {
  try {
    const res = await fetch(`/api/lab-webhook/logs?limit=${limit}`);
    const data = await res.json();
    return data.logs || [];
  } catch {
    return [];
  }
}

/**
 * notifySPX - Dispatches events directly to Smart Pyramids Lab Webhook (SPX)
 * 
 * @example
 * await notifySPX("عينة جديدة", "عينة رقم 245", { 
 *   priority: "high", 
 *   link: "https://lab.smartpyramids.com/samples/245" 
 * });
 */
export async function notifySPX(
  event: string, 
  title: string, 
  opts: { details?: string; priority?: "low" | "normal" | "high"; link?: string } = {}
) {
  // If running on browser or node with window/fetch, dispatch through server proxy or direct
  const res = await dispatchLabEvent({
    event,
    title,
    details: opts.details,
    priority: opts.priority || 'normal',
    link: opts.link
  });

  if (!res.success) {
    console.error("SPX alert failed", res.status, res.error);
  }
  return res;
}

