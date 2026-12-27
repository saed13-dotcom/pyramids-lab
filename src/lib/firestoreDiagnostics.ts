import firebaseConfig from '../../firebase-applet-config.json';

export type FirestoreConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'quota_exceeded'
  | 'permission_denied'
  | 'offline'
  | 'error';

export type CollectionSyncStatus = 'idle' | 'loading' | 'live' | 'error';

export interface CollectionDiagnosticState {
  name: string;
  status: CollectionSyncStatus;
  docCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  updatedAt: string;
}

export interface FirestoreLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  operation: string;
  path: string;
  code: string;
  message: string;
}

export interface FirestoreDiagnosticsSnapshot {
  projectId: string;
  databaseId: string;
  upgradeUrl: string;
  pricingUrl: string;
  overallStatus: FirestoreConnectionStatus;
  probeStatus: 'pending' | 'ok' | 'error';
  probeCode: string | null;
  probeMessage: string | null;
  probeCheckedAt: string | null;
  lastError: {
    code: string;
    message: string;
    path: string;
    timestamp: string;
  } | null;
  collections: Record<string, CollectionDiagnosticState>;
  logs: FirestoreLogEntry[];
}

export const FIREBASE_PROJECT_ID =
  (firebaseConfig as { projectId?: string }).projectId || 'gen-lang-client-0209240241';

export const FIRESTORE_DATABASE_ID =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d';

export const FIRESTORE_UPGRADE_URL = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIRESTORE_DATABASE_ID}/data?openUpgradeDialog=true`;
export const FIRESTORE_PRICING_URL = 'https://firebase.google.com/pricing#cloud-firestore';

const MAX_LOG_ENTRIES = 60;

export function extractFirestoreErrorMeta(error: unknown): {
  code: string;
  message: string;
  category: Exclude<FirestoreConnectionStatus, 'connecting' | 'connected'>;
} {
  let rawMessage = '';
  let rawCode = '';

  if (error && typeof error === 'object') {
    const errObj = error as { code?: unknown; message?: unknown };
    if (typeof errObj.code === 'string') rawCode = errObj.code;
    if (typeof errObj.message === 'string') rawMessage = errObj.message;
  }

  if (!rawMessage) {
    rawMessage = error instanceof Error ? error.message : String(error ?? 'Unknown Firestore error');
  }

  // Handle JSON-stringified FirestoreErrorInfo payloads from handleFirestoreError
  if (rawMessage.startsWith('{') && rawMessage.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(rawMessage) as { error?: string };
      if (parsed.error) rawMessage = parsed.error;
    } catch {
      // Keep raw message
    }
  }

  const combined = `${rawCode} ${rawMessage}`.toLowerCase();

  if (
    combined.includes('resource-exhausted') ||
    combined.includes('quota exceeded') ||
    combined.includes('quota limit exceeded') ||
    combined.includes('429')
  ) {
    return {
      code: rawCode || 'resource-exhausted',
      message: rawMessage,
      category: 'quota_exceeded',
    };
  }

  if (
    combined.includes('permission-denied') ||
    combined.includes('missing or insufficient permissions')
  ) {
    return {
      code: rawCode || 'permission-denied',
      message: rawMessage,
      category: 'permission_denied',
    };
  }

  if (
    combined.includes('the client is offline') ||
    combined.includes('unavailable') ||
    combined.includes('failed-precondition') ||
    combined.includes('network')
  ) {
    return {
      code: rawCode || 'unavailable',
      message: rawMessage,
      category: 'offline',
    };
  }

  return {
    code: rawCode || 'unknown',
    message: rawMessage,
    category: 'error',
  };
}

let state: FirestoreDiagnosticsSnapshot = {
  projectId: FIREBASE_PROJECT_ID,
  databaseId: FIRESTORE_DATABASE_ID,
  upgradeUrl: FIRESTORE_UPGRADE_URL,
  pricingUrl: FIRESTORE_PRICING_URL,
  overallStatus: 'connecting',
  probeStatus: 'pending',
  probeCode: null,
  probeMessage: null,
  probeCheckedAt: null,
  lastError: null,
  collections: {},
  logs: [],
};

const listeners = new Set<() => void>();

function recomputeOverallStatus(current: FirestoreDiagnosticsSnapshot): FirestoreConnectionStatus {
  const collectionList = Object.values(current.collections);
  const errorCategories: Array<Exclude<FirestoreConnectionStatus, 'connecting' | 'connected'>> = [];

  if (current.probeStatus === 'error' && current.probeMessage) {
    errorCategories.push(
      extractFirestoreErrorMeta({ code: current.probeCode, message: current.probeMessage }).category
    );
  }

  for (const col of collectionList) {
    if (col.status === 'error' && col.errorMessage) {
      errorCategories.push(
        extractFirestoreErrorMeta({ code: col.errorCode, message: col.errorMessage }).category
      );
    }
  }

  if (errorCategories.includes('quota_exceeded')) return 'quota_exceeded';
  if (errorCategories.includes('permission_denied')) return 'permission_denied';
  if (errorCategories.includes('offline')) return 'offline';
  if (errorCategories.length > 0) return 'error';

  const hasLiveCollection = collectionList.some((c) => c.status === 'live');
  if (hasLiveCollection || current.probeStatus === 'ok') {
    return 'connected';
  }

  return 'connecting';
}

function emit() {
  state = {
    ...state,
    overallStatus: recomputeOverallStatus(state),
  };
  listeners.forEach((listener) => listener());
}

export function getFirestoreDiagnosticsSnapshot(): FirestoreDiagnosticsSnapshot {
  return state;
}

export function subscribeFirestoreDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function logFirestoreEvent(entry: Omit<FirestoreLogEntry, 'id' | 'timestamp'>) {
  const timestamp = new Date().toISOString();
  const nextEntry: FirestoreLogEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp,
    ...entry,
  };

  const nextLogs = [nextEntry, ...state.logs].slice(0, MAX_LOG_ENTRIES);
  const nextLastError =
    entry.level === 'error'
      ? {
          code: entry.code,
          message: entry.message,
          path: entry.path,
          timestamp,
        }
      : state.lastError;

  state = {
    ...state,
    logs: nextLogs,
    lastError: nextLastError,
  };
  emit();
}

export function recordConnectionProbe(
  status: 'pending' | 'ok' | 'error',
  error?: unknown
) {
  const timestamp = new Date().toISOString();
  if (status === 'pending') {
    state = {
      ...state,
      probeStatus: 'pending',
      probeCode: null,
      probeMessage: null,
      probeCheckedAt: timestamp,
    };
    logFirestoreEvent({
      level: 'info',
      source: 'testConnection',
      operation: 'getDocFromServer',
      path: 'test/connection',
      code: 'checking',
      message: 'Testing server connectivity to Firestore database',
    });
    return;
  }

  if (status === 'ok') {
    state = {
      ...state,
      probeStatus: 'ok',
      probeCode: 'ok',
      probeMessage: 'Connected to Firestore server',
      probeCheckedAt: timestamp,
    };
    logFirestoreEvent({
      level: 'info',
      source: 'testConnection',
      operation: 'getDocFromServer',
      path: 'test/connection',
      code: 'ok',
      message: 'Firestore server connection verified',
    });
    return;
  }

  const meta = extractFirestoreErrorMeta(error);
  state = {
    ...state,
    probeStatus: 'error',
    probeCode: meta.code,
    probeMessage: meta.message,
    probeCheckedAt: timestamp,
  };
  logFirestoreEvent({
    level: 'error',
    source: 'testConnection',
    operation: 'getDocFromServer',
    path: 'test/connection',
    code: meta.code,
    message: meta.message,
  });
}

export function recordCollectionState(
  name: string,
  status: CollectionSyncStatus,
  options?: {
    docCount?: number;
    error?: unknown;
    source?: string;
  }
) {
  const timestamp = new Date().toISOString();
  const prev = state.collections[name];

  if (status === 'error' && options?.error) {
    const meta = extractFirestoreErrorMeta(options.error);
    state = {
      ...state,
      collections: {
        ...state.collections,
        [name]: {
          name,
          status: 'error',
          docCount: prev?.docCount ?? 0,
          errorCode: meta.code,
          errorMessage: meta.message,
          updatedAt: timestamp,
        },
      },
    };
    logFirestoreEvent({
      level: 'error',
      source: options.source || 'AppDataContext',
      operation: 'onSnapshot',
      path: name,
      code: meta.code,
      message: meta.message,
    });
    return;
  }

  const docCount = options?.docCount ?? prev?.docCount ?? 0;
  const shouldLogLive = status === 'live' && prev?.status !== 'live';

  state = {
    ...state,
    collections: {
      ...state.collections,
      [name]: {
        name,
        status,
        docCount,
        errorCode: null,
        errorMessage: null,
        updatedAt: timestamp,
      },
    },
  };

  if (shouldLogLive) {
    logFirestoreEvent({
      level: 'info',
      source: options?.source || 'AppDataContext',
      operation: 'onSnapshot',
      path: name,
      code: 'live',
      message: `Synced ${docCount} document${docCount === 1 ? '' : 's'}`,
    });
  } else {
    emit();
  }
}

export function clearDiagnosticLogs() {
  state = {
    ...state,
    logs: [],
  };
  emit();
}
