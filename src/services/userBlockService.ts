import fs from 'fs';
import path from 'path';
import { isPrimaryAdmin } from '../constants/auth';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
  apiKey: string;
}

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
}

export interface ToggleUserBlockParams {
  idToken: string;
  targetUserId: string;
  isBlocked?: boolean;
  reason?: string;
  reassignToUserId?: string;
}

export interface ToggleUserBlockResult {
  success: true;
  userId: string;
  isBlocked: boolean;
  blockedAt: string | null;
  blockedBy: string | null;
  blockedReason: string | null;
  reassignedTasksCount: number;
}

export class UserBlockServiceError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'UserBlockServiceError';
    this.statusCode = statusCode;
  }
}

const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new UserBlockServiceError(500, 'Firebase configuration file not found on server.');
  }
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  const resolvedApiKey = process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || parsed?.apiKey || '';
  if (!parsed?.projectId || !resolvedApiKey) {
    throw new UserBlockServiceError(500, 'Invalid Firebase configuration on server.');
  }
  return {
    projectId: parsed.projectId,
    firestoreDatabaseId: parsed.firestoreDatabaseId || '(default)',
    apiKey: resolvedApiKey,
  };
}

function getFirestoreBaseUrl(cfg: FirebaseAppletConfig): string {
  const dbId = encodeURIComponent(cfg.firestoreDatabaseId || '(default)');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${dbId}/documents`;
}

function parseFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map((item: any) => parseFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return parseFirestoreFields(val.mapValue?.fields || {});
  }
  return undefined;
}

function parseFirestoreFields(fields: Record<string, any> = {}): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(fields)) {
    out[key] = parseFirestoreValue(val);
  }
  return out;
}

function toFirestoreValue(val: any): Record<string, any> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

/**
 * Verifies a Firebase Auth ID token using Google Identity Toolkit's accounts:lookup endpoint.
 * Works across both Google-hosted Starter Tier and user-owned projects without requiring IAM roles.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseCaller> {
  if (!idToken || typeof idToken !== 'string' || idToken.trim().length < 20) {
    throw new UserBlockServiceError(401, 'Missing or invalid authorization token.');
  }

  const cfg = loadFirebaseConfig();
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: idToken.trim() }),
    }
  );

  if (!res.ok) {
    throw new UserBlockServiceError(401, 'Authentication token is invalid or expired.');
  }

  const data = await res.json();
  const userRecord = Array.isArray(data?.users) ? data.users[0] : null;
  if (!userRecord?.localId) {
    throw new UserBlockServiceError(401, 'Unable to verify authenticated user.');
  }

  return {
    uid: userRecord.localId,
    email: userRecord.email || '',
    emailVerified: Boolean(userRecord.emailVerified),
    displayName: userRecord.displayName || undefined,
  };
}

async function fetchFirestoreDoc(
  cfg: FirebaseAppletConfig,
  collectionName: string,
  docId: string,
  idToken: string
): Promise<Record<string, any> | null> {
  const url = `${getFirestoreBaseUrl(cfg)}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new UserBlockServiceError(res.status === 403 ? 403 : 500, `Failed to read ${collectionName}/${docId}: ${errText || res.statusText}`);
  }

  const docJson = await res.json();
  return { id: docId, ...parseFirestoreFields(docJson?.fields || {}) };
}

async function patchFirestoreDoc(
  cfg: FirebaseAppletConfig,
  collectionName: string,
  docId: string,
  updates: Record<string, any>,
  idToken: string
): Promise<void> {
  const fieldPaths = Object.keys(updates)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join('&');
  const url = `${getFirestoreBaseUrl(cfg)}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}?${fieldPaths}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: toFirestoreFields(updates),
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const status = res.status === 403 ? 403 : res.status === 404 ? 404 : 500;
    throw new UserBlockServiceError(status, `Firestore update failed for ${collectionName}/${docId}: ${errText || res.statusText}`);
  }
}

async function createActivityLog(
  cfg: FirebaseAppletConfig,
  idToken: string,
  entry: Record<string, any>
): Promise<void> {
  const url = `${getFirestoreBaseUrl(cfg)}/activityLogs`;
  await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: toFirestoreFields(entry),
    }),
  }).catch((err) => {
    console.warn('[userBlockService] Failed to record activity log:', err?.message || err);
  });
}

async function reassignOpenTasks(
  cfg: FirebaseAppletConfig,
  idToken: string,
  fromUserId: string,
  toUserId: string
): Promise<number> {
  const queryUrl = `${getFirestoreBaseUrl(cfg)}:runQuery`;
  const res = await fetch(queryUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'tasks' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'assignedTo' },
            op: 'EQUAL',
            value: { stringValue: fromUserId },
          },
        },
      },
    }),
  });

  if (!res.ok) return 0;
  const rows = await res.json();
  if (!Array.isArray(rows)) return 0;

  let reassigned = 0;
  for (const row of rows) {
    const docObj = row?.document;
    if (!docObj?.name) continue;
    const taskId = docObj.name.split('/').pop();
    if (!taskId || !VALID_DOC_ID_RE.test(taskId)) continue;
    const data = parseFirestoreFields(docObj.fields || {});
    if (data.status === 'Completed') continue;

    await patchFirestoreDoc(cfg, 'tasks', taskId, { assignedTo: toUserId }, idToken);
    reassigned += 1;
  }

  return reassigned;
}

/**
 * Backend service function to toggle or explicitly set a user's `isBlocked` flag in Firestore.
 * Verifies the caller's Firebase ID token and admin status, guards against blocking self or the
 * primary admin, updates Firestore using the caller's verified token (enforcing firestore.rules),
 * optionally reassigns open tasks, and logs the security action.
 */
export async function toggleUserBlockStatusServer(
  params: ToggleUserBlockParams
): Promise<ToggleUserBlockResult> {
  const { idToken, targetUserId, isBlocked, reason, reassignToUserId } = params;

  if (!targetUserId || !VALID_DOC_ID_RE.test(targetUserId)) {
    throw new UserBlockServiceError(400, 'Invalid target user ID.');
  }

  if (reassignToUserId !== undefined && reassignToUserId !== '') {
    if (!VALID_DOC_ID_RE.test(reassignToUserId)) {
      throw new UserBlockServiceError(400, 'Invalid reassignment user ID.');
    }
    if (reassignToUserId === targetUserId) {
      throw new UserBlockServiceError(400, 'Cannot reassign tasks to the user being blocked.');
    }
  }

  const caller = await verifyFirebaseIdToken(idToken);
  const cfg = loadFirebaseConfig();

  // Verify caller is an active admin
  const callerIsPrimary = isPrimaryAdmin(caller.email) && caller.emailVerified;
  const callerDoc = await fetchFirestoreDoc(cfg, 'users', caller.uid, idToken);
  const callerIsActiveAdmin =
    callerIsPrimary || (callerDoc?.role === 'admin' && callerDoc?.isBlocked !== true);

  if (!callerIsActiveAdmin) {
    throw new UserBlockServiceError(403, 'Only active workspace administrators can block or unblock user accounts.');
  }

  // Fetch target user document
  const targetDoc = await fetchFirestoreDoc(cfg, 'users', targetUserId, idToken);
  if (!targetDoc) {
    throw new UserBlockServiceError(404, 'Target team member was not found.');
  }

  const nextBlocked = typeof isBlocked === 'boolean' ? isBlocked : !Boolean(targetDoc.isBlocked);

  // Safeguards: never allow blocking oneself or the primary workspace admin
  if (nextBlocked && caller.uid === targetUserId) {
    throw new UserBlockServiceError(400, 'You cannot block your own administrator account.');
  }
  if (nextBlocked && isPrimaryAdmin(targetDoc.email)) {
    throw new UserBlockServiceError(400, 'The primary workspace administrator account cannot be blocked.');
  }

  const cleanReason =
    typeof reason === 'string' && reason.trim()
      ? reason.trim().slice(0, 240)
      : 'Left company';

  const nowIso = new Date().toISOString();
  const updates = nextBlocked
    ? {
        isBlocked: true,
        blockedAt: nowIso,
        blockedBy: caller.uid,
        blockedReason: cleanReason,
        availability: 'Offline',
        statusMessage: `Account blocked: ${cleanReason}`,
        canViewAllReports: false,
      }
    : {
        isBlocked: false,
        blockedAt: null,
        blockedBy: null,
        blockedReason: null,
        statusMessage: '',
      };

  await patchFirestoreDoc(cfg, 'users', targetUserId, updates, idToken);

  let reassignedTasksCount = 0;
  if (nextBlocked && reassignToUserId) {
    const assigneeDoc = await fetchFirestoreDoc(cfg, 'users', reassignToUserId, idToken);
    if (assigneeDoc && !assigneeDoc.isBlocked) {
      reassignedTasksCount = await reassignOpenTasks(cfg, idToken, targetUserId, reassignToUserId);
    }
  }

  const targetName = targetDoc.name || targetDoc.email || targetUserId;
  await createActivityLog(cfg, idToken, {
    type: nextBlocked ? 'user_blocked' : 'user_unblocked',
    userId: caller.uid,
    userName: callerDoc?.name || caller.displayName || caller.email || 'Admin',
    userRole: callerDoc?.role || 'admin',
    targetId: targetUserId,
    targetTitle: targetName,
    description: nextBlocked
      ? `blocked account "${targetName}" (${cleanReason})${reassignedTasksCount > 0 ? ` and reassigned ${reassignedTasksCount} open task(s)` : ''}`
      : `restored account access for "${targetName}"`,
    timestamp: nowIso,
  });

  return {
    success: true,
    userId: targetUserId,
    isBlocked: nextBlocked,
    blockedAt: nextBlocked ? nowIso : null,
    blockedBy: nextBlocked ? caller.uid : null,
    blockedReason: nextBlocked ? cleanReason : null,
    reassignedTasksCount,
  };
}
