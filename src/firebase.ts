import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getDocFromServer,
  doc,
  collection,
  addDoc,
  type Firestore,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';
import {
  extractFirestoreErrorMeta,
  logFirestoreEvent,
  recordConnectionProbe,
} from './lib/firestoreDiagnostics';

const resolvedFirebaseConfig = {
  ...firebaseConfig,
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey || '',
};

const app = initializeApp(resolvedFirebaseConfig);
const firestoreDatabaseId =
  (firebaseConfig as any).firestoreDatabaseId || 'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d';
let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    },
    firestoreDatabaseId
  );
} catch {
  dbInstance = getFirestore(app, firestoreDatabaseId);
}
export const db = dbInstance;
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
// Note: Calendar and other third-party scopes are NOT requested during normal login to keep sign-in permissions clean and minimal.

let cachedAccessToken: string | null = typeof window !== 'undefined' ? localStorage.getItem('gcal_access_token') : null;
export const getAccessToken = () => cachedAccessToken || (typeof window !== 'undefined' ? localStorage.getItem('gcal_access_token') : null);
export const setAccessToken = (token: string | null) => { 
  cachedAccessToken = token; 
  if (typeof window !== 'undefined') {
    if (token) {
      localStorage.setItem('gcal_access_token', token);
    } else {
      localStorage.removeItem('gcal_access_token');
    }
  }
};

export const loginWithGoogle = async () => {
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, googleProvider);
  return result;
};

export const connectGoogleCalendar = async () => {
  const calendarProvider = new GoogleAuthProvider();
  calendarProvider.addScope('https://www.googleapis.com/auth/calendar.events.readonly');
  calendarProvider.addScope('https://www.googleapis.com/auth/calendar.readonly');
  calendarProvider.setCustomParameters({ prompt: 'consent' });
  const result = await signInWithPopup(auth, calendarProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    setAccessToken(credential.accessToken);
  }
  return { result, accessToken: credential?.accessToken };
};

export const logout = async () => {
  try {
    localStorage.removeItem('sp_preview_mode_user');
    localStorage.removeItem('gcal_access_token');
    localStorage.removeItem('drive_tokens');
  } catch {}
  setAccessToken(null);
  try {
    await signOut(auth);
  } catch (err) {
    console.error('SignOut error:', err);
  }
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

export function isQuotaExceededError(error: unknown): boolean {
  return extractFirestoreErrorMeta(error).category === 'quota_exceeded';
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  };
  const meta = extractFirestoreErrorMeta(error);
  logFirestoreEvent({
    level: 'error',
    source: 'handleFirestoreError',
    operation: operationType,
    path: path || '(unknown)',
    code: meta.code,
    message: meta.message,
  });
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  recordConnectionProbe('pending');
  try {
    // Attempt to fetch a non-existent document to test connectivity
    await getDocFromServer(doc(db, 'test', 'connection'));
    recordConnectionProbe('ok');
    console.log('Firestore connection test successful');
    return true;
  } catch (error) {
    const meta = extractFirestoreErrorMeta(error);
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration. The client is offline.");
      recordConnectionProbe('error', error);
      return false;
    }
    // Permission denied on test/connection still confirms Firestore server is reachable
    if (meta.category === 'permission_denied') {
      recordConnectionProbe('ok');
      logFirestoreEvent({
        level: 'info',
        source: 'testConnection',
        operation: 'getDocFromServer',
        path: 'test/connection',
        code: 'reachable',
        message: 'Firestore server responded (security rules active)',
      });
      return true;
    }
    // Surface quota_exceeded / unavailable / unexpected server errors to diagnostics UI
    recordConnectionProbe('error', error);
    return false;
  }
}

// Run connection test on initialization
testConnection();

export async function logActivity(
  type: string,
  description: string,
  targetId = '',
  targetTitle = '',
  userData?: { name: string; role: string; uid?: string }
) {
  try {
    const userObj = auth.currentUser;
    const activityData = {
      type,
      userId: userData?.uid || userObj?.uid || 'system',
      userName: userData?.name || userObj?.displayName || userObj?.email || 'System',
      userRole: userData?.role || 'user',
      targetId,
      targetTitle,
      description,
      timestamp: new Date().toISOString()
    };

    await addDoc(collection(db, 'activityLogs'), activityData);
  } catch (error) {
    console.error('Failed to write activity log:', error);
  }
}
