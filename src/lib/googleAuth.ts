import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { PRIMARY_ADMIN_EMAIL } from '../constants/auth';

export const DRIVE_AUTH_EXPIRED_EVENT = 'sp:drive-auth-expired';
export const DRIVE_AUTH_UPDATED_EVENT = 'sp:drive-auth-updated';
// Google OAuth access tokens from Firebase popup sign-in live for 60 minutes; treat as expired at 55m.
const DEFAULT_TOKEN_TTL_MS = 55 * 60 * 1000;

export interface StoredDriveTokens {
  access_token: string;
  expires_at?: number;
  expiry_date?: number;
  refresh_token?: string;
}

let inMemoryDriveTokens: StoredDriveTokens | null = null;

export interface ConnectGoogleWorkspaceOptions {
  isAdmin?: boolean;
  fallbackToBackendPopup?: boolean;
}

export interface ConnectGoogleWorkspaceResult {
  connected: boolean;
  accessToken?: string;
  userEmail?: string | null;
  usedFallback?: boolean;
}

export function isStoredTokenExpired(
  tokens: Partial<StoredDriveTokens> | null | undefined,
  updatedAt?: string | number | null
): boolean {
  if (!tokens || !tokens.access_token) return true;
  if (tokens.refresh_token) return false;

  const explicitExpiry =
    typeof tokens.expires_at === 'number'
      ? tokens.expires_at
      : typeof tokens.expiry_date === 'number'
        ? tokens.expiry_date
        : null;

  if (explicitExpiry !== null) {
    return Date.now() >= explicitExpiry;
  }

  if (updatedAt) {
    const updatedMs = typeof updatedAt === 'number' ? updatedAt : Date.parse(updatedAt);
    if (!Number.isNaN(updatedMs)) {
      return Date.now() - updatedMs >= DEFAULT_TOKEN_TTL_MS;
    }
  }

  return false;
}

export function clearDriveTokens(notify = true) {
  inMemoryDriveTokens = null;
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem('drive_tokens');
    } catch {
      // ignore storage errors
    }
    if (notify) {
      window.dispatchEvent(new CustomEvent(DRIVE_AUTH_EXPIRED_EVENT));
    }
  }
}

export function getValidDriveTokens(): StoredDriveTokens | null {
  if (inMemoryDriveTokens) {
    if (!isStoredTokenExpired(inMemoryDriveTokens)) {
      return inMemoryDriveTokens;
    }
    clearDriveTokens(false);
    return null;
  }

  if (typeof window === 'undefined') return null;

  try {
    const raw = localStorage.getItem('drive_tokens');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDriveTokens;
    if (!parsed?.access_token || isStoredTokenExpired(parsed)) {
      clearDriveTokens(false);
      return null;
    }
    inMemoryDriveTokens = parsed;
    return parsed;
  } catch {
    clearDriveTokens(false);
    return null;
  }
}

export function setStoredDriveTokens(
  tokens: Partial<StoredDriveTokens>,
  updatedAt?: string | number | null
): boolean {
  if (!tokens?.access_token || isStoredTokenExpired(tokens, updatedAt)) {
    return false;
  }

  const baseUpdatedMs =
    updatedAt && !Number.isNaN(typeof updatedAt === 'number' ? updatedAt : Date.parse(updatedAt))
      ? typeof updatedAt === 'number'
        ? updatedAt
        : Date.parse(updatedAt)
      : Date.now();

  const normalized: StoredDriveTokens = {
    ...tokens,
    access_token: tokens.access_token,
    expires_at:
      typeof tokens.expires_at === 'number'
        ? tokens.expires_at
        : typeof tokens.expiry_date === 'number'
          ? tokens.expiry_date
          : baseUpdatedMs + DEFAULT_TOKEN_TTL_MS,
  };

  inMemoryDriveTokens = normalized;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('drive_tokens', JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(DRIVE_AUTH_UPDATED_EVENT));
  }
  return true;
}

export function getDriveAuthHeaders(extraHeaders?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  const validTokens = getValidDriveTokens();
  if (validTokens?.access_token) {
    headers['Authorization'] = `Bearer ${JSON.stringify(validTokens)}`;
    headers['x-access-token'] = validTokens.access_token;
  }
  return headers;
}

/**
 * Shared Google Drive / Workspace OAuth popup + centralized token sync helper.
 */
export async function connectGoogleWorkspace(
  options: ConnectGoogleWorkspaceOptions = {}
): Promise<ConnectGoogleWorkspaceResult> {
  const { isAdmin = false } = options;

  try {
    const provider = new GoogleAuthProvider();
    provider.addScope('https://www.googleapis.com/auth/drive');
    provider.addScope('https://www.googleapis.com/auth/drive.file');
    provider.addScope('https://www.googleapis.com/auth/drive.readonly');

    provider.setCustomParameters({ prompt: 'consent' });

    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);

    if (credential?.accessToken) {
      const now = Date.now();
      const tokenObj: StoredDriveTokens = {
        access_token: credential.accessToken,
        expires_at: now + DEFAULT_TOKEN_TTL_MS,
      };
      setStoredDriveTokens(tokenObj, now);

      if (isAdmin) {
        const adminEmail = result.user.email || PRIMARY_ADMIN_EMAIL;
        try {
          await fetch('/api/admin/set-drive-tokens', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'x-admin-email': adminEmail,
            },
            body: JSON.stringify({ tokens: tokenObj, isAdmin: true }),
          });

          await setDoc(
            doc(db, 'settings', 'drive'),
            {
              tokens: tokenObj,
              updatedAt: new Date(now).toISOString(),
              adminEmail,
            },
            { merge: true }
          );
        } catch (syncErr) {
          console.error('Failed to sync centralized Drive tokens:', syncErr);
        }
      }

      return {
        connected: true,
        accessToken: credential.accessToken,
        userEmail: result.user.email,
      };
    }
  } catch (err) {
    console.error('Google Workspace Auth Popup error:', err);
    throw err;
  }

  return { connected: false };
}
