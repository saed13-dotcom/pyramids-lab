export type TelegramEventCategory =
  | 'task'
  | 'report'
  | 'product'
  | 'phase'
  | 'qc'
  | 'system';

export interface TelegramAppEventPayload {
  category: TelegramEventCategory;
  action: string;
  title: string;
  actor?: string;
  details?: string;
  priority?: 'low' | 'normal' | 'high' | 'p0';
  path?: string;
}

/**
 * Fire-and-forget notification to the server's Telegram bot endpoint.
 * Never throws so UI mutations remain fast and resilient even if Telegram is not configured yet.
 */
export function notifyTelegramEvent(payload: TelegramAppEventPayload): void {
  try {
    fetch('/api/telegram/notify-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    // Ignore client-side network/runtime errors
  }
}
