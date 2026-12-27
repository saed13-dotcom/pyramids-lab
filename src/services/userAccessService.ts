import { auth } from '../firebase';

export interface ToggleUserBlockOptions {
  /** Explicit target block state. Omit to toggle the user's current `isBlocked` flag. */
  isBlocked?: boolean;
  reason?: string;
  reassignToUserId?: string;
}

export interface ToggleUserBlockResponse {
  success: boolean;
  userId: string;
  isBlocked: boolean;
  blockedAt: string | null;
  blockedBy: string | null;
  blockedReason: string | null;
  reassignedTasksCount: number;
}

/**
 * Calls the backend service endpoint to toggle or explicitly set `isBlocked`
 * for a specific team member in Firestore.
 */
export async function toggleUserBlockStatus(
  userId: string,
  options: ToggleUserBlockOptions = {}
): Promise<ToggleUserBlockResponse> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in as an administrator to manage account access.');
  }

  const idToken = await currentUser.getIdToken();
  const response = await fetch(`/api/users/${encodeURIComponent(userId)}/block-status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      ...(typeof options.isBlocked === 'boolean' ? { isBlocked: options.isBlocked } : {}),
      ...(options.reason !== undefined ? { reason: options.reason } : {}),
      ...(options.reassignToUserId ? { reassignToUserId: options.reassignToUserId } : {}),
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || `Failed to update account block status (${response.status})`);
  }

  return payload as ToggleUserBlockResponse;
}
