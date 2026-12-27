import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { deleteField, doc, setDoc } from 'firebase/firestore';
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
  forceTemporaryPopup?: boolean;
}

export interface ConnectGoogleWorkspaceResult {
  connected: boolean;
  permanent?: boolean;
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

export async function getDriveAuthHeadersAsync(
  extraHeaders?: Record<string, string>
): Promise<Record<string, string>> {
  const headers = getDriveAuthHeaders(extraHeaders);
  try {
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) {
        headers['x-firebase-id-token'] = idToken;
      }
    }
  } catch {
    // Non-fatal if ID token refresh fails temporarily
  }
  return headers;
}

async function connectPermanentBackendOAuthPopup(
  isAdmin: boolean
): Promise<ConnectGoogleWorkspaceResult> {
  const headers = await getDriveAuthHeadersAsync();
  const res = await fetch('/api/auth/google-drive', {
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.error || 'Failed to initialize permanent Google Drive OAuth flow.');
  }
  const { url } = await res.json();
  if (!url) {
    throw new Error('Missing Google OAuth authorization URL.');
  }

  return await new Promise<ConnectGoogleWorkspaceResult>((resolve, reject) => {
    const width = 540;
    const height = 680;
    const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
    const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);
    const popup = window.open(
      url,
      'spx-google-drive-permanent-oauth',
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );

    if (!popup) {
      reject(new Error('Popup was blocked by the browser. Please allow popups and try again.'));
      return;
    }

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(closedTimer);
    };

    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || data.type !== 'OAUTH_DRIVE_PERMANENT_SUCCESS') return;
      if (settled) return;
      settled = true;
      cleanup();

      try {
        const connectedEmail = data.adminEmail || PRIMARY_ADMIN_EMAIL;
        if (isAdmin && data.encryptedRefreshToken) {
          await setDoc(
            doc(db, 'settings', 'drive'),
            {
              encryptedRefreshToken: data.encryptedRefreshToken,
              isPermanentVault: true,
              adminEmail: connectedEmail,
              updatedAt: new Date().toISOString(),
              tokens: deleteField(),
            },
            { merge: true }
          );
        }

        clearDriveTokens(false);
        window.dispatchEvent(new CustomEvent(DRIVE_AUTH_UPDATED_EVENT));
        resolve({
          connected: true,
          permanent: Boolean(data.permanent),
          accessToken: data.tokens?.access_token || undefined,
          userEmail: connectedEmail,
        });
      } catch (err) {
        reject(err);
      }
    };

    const closedTimer = window.setInterval(() => {
      if (popup.closed && !settled) {
        settled = true;
        cleanup();
        resolve({ connected: false });
      }
    }, 500);

    window.addEventListener('message', onMessage);
  });
}

/**
 * Shared Google Drive / Workspace OAuth popup + centralized permanent vault sync helper.
 * Prefers server-side offline OAuth (refresh token vault) when configured so Drive stays
 * connected 24/7 with zero hourly re-login.
 */
export async function connectGoogleWorkspace(
  options: ConnectGoogleWorkspaceOptions = {}
): Promise<ConnectGoogleWorkspaceResult> {
  const { isAdmin = false, forceTemporaryPopup = false } = options;

  if (!forceTemporaryPopup) {
    try {
      const headers = await getDriveAuthHeadersAsync();
      const statusRes = await fetch('/api/drive/status', { credentials: 'include', headers });
      if (statusRes.ok && (statusRes.headers.get('content-type') || '').includes('application/json')) {
        const statusData = await statusRes.json();
        if (statusData.oauthClientConfigured) {
          return await connectPermanentBackendOAuthPopup(isAdmin);
        }
      }
    } catch (err) {
      console.warn('Permanent backend OAuth popup unavailable, falling back to temporary popup:', err);
    }
  }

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
        permanent: false,
        accessToken: credential.accessToken,
        userEmail: result.user.email,
        usedFallback: true,
      };
    }
  } catch (err) {
    console.error('Google Workspace Auth Popup error:', err);
    throw err;
  }

  return { connected: false };
}
