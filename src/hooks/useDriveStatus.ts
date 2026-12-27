import { useState, useCallback, useEffect } from 'react';
import { auth } from '../firebase';
import {
  clearDriveTokens,
  DRIVE_AUTH_EXPIRED_EVENT,
  DRIVE_AUTH_UPDATED_EVENT,
  getDriveAuthHeadersAsync,
  getValidDriveTokens,
} from '../lib/googleAuth';

export type DriveAuthMode = 'service_account' | 'refresh_token' | 'centralized_session' | 'client' | 'none';

export interface DriveStatusState {
  isDriveConnected: boolean;
  setIsDriveConnected: React.Dispatch<React.SetStateAction<boolean>>;
  isCentralized: boolean;
  isPermanent: boolean;
  authMode: DriveAuthMode;
  adminEmail: string | null;
  rootFolderId: string;
  oauthClientConfigured: boolean;
  expectedCallbackUrl: string;
  checkDriveStatus: () => Promise<boolean>;
}

/**
 * Shared hook that checks always-on server / centralized / local Google Drive connection status
 * and stays synchronized across team members when tokens are refreshed or expire.
 */
export function useDriveStatus(autoCheck = true): DriveStatusState {
  const [isDriveConnected, setIsDriveConnected] = useState(false);
  const [isCentralized, setIsCentralized] = useState(false);
  const [isPermanent, setIsPermanent] = useState(false);
  const [authMode, setAuthMode] = useState<DriveAuthMode>('none');
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [rootFolderId, setRootFolderId] = useState<string>('root');
  const [oauthClientConfigured, setOauthClientConfigured] = useState<boolean>(false);
  const [expectedCallbackUrl, setExpectedCallbackUrl] = useState<string>('');

  const checkDriveStatus = useCallback(async (): Promise<boolean> => {
    const validLocalTokens = getValidDriveTokens();
    const hasLocalToken = Boolean(validLocalTokens?.access_token);

    try {
      const headers = await getDriveAuthHeadersAsync();
      const res = await fetch('/api/drive/status', { credentials: 'include', headers });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();
        const serverConnected = Boolean(data.connected);
        const permanent = Boolean(data.isPermanent);
        if (permanent) {
          // Never let a stale 1h client token shadow the always-on server vault
          clearDriveTokens(false);
        }
        const connected = serverConnected || (!permanent && hasLocalToken);
        setIsDriveConnected(connected);
        setIsCentralized(Boolean(data.isCentralized) || (!permanent && hasLocalToken && Boolean(data.adminEmail)));
        setIsPermanent(permanent);
        setOauthClientConfigured(Boolean(data.oauthClientConfigured));
        setExpectedCallbackUrl(data.expectedCallbackUrl || '');
        setAuthMode(
          serverConnected
            ? (data.authMode as DriveAuthMode) || 'centralized_session'
            : hasLocalToken
              ? 'client'
              : 'none'
        );
        setAdminEmail(data.adminEmail || null);
        setRootFolderId(data.rootFolderId || 'root');
        return connected;
      }
    } catch (err) {
      console.error('Failed to check Google Drive status:', err);
    }

    setIsDriveConnected(hasLocalToken);
    setAuthMode(hasLocalToken ? 'client' : 'none');
    return hasLocalToken;
  }, []);

  useEffect(() => {
    if (autoCheck) {
      void checkDriveStatus();
    }
  }, [autoCheck, checkDriveStatus]);

  useEffect(() => {
    if (!autoCheck) return;
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) {
        void checkDriveStatus();
      }
    });
    return () => unsubscribe();
  }, [autoCheck, checkDriveStatus]);

  useEffect(() => {
    const handleExpired = () => {
      // Only clear UI connection if not backed by a permanent server credential
      if (!isPermanent) {
        setIsDriveConnected(false);
        setIsCentralized(false);
        setAuthMode('none');
      }
    };
    const handleUpdated = () => {
      void checkDriveStatus();
    };
    window.addEventListener(DRIVE_AUTH_EXPIRED_EVENT, handleExpired);
    window.addEventListener(DRIVE_AUTH_UPDATED_EVENT, handleUpdated);
    return () => {
      window.removeEventListener(DRIVE_AUTH_EXPIRED_EVENT, handleExpired);
      window.removeEventListener(DRIVE_AUTH_UPDATED_EVENT, handleUpdated);
    };
  }, [checkDriveStatus, isPermanent]);

  return {
    isDriveConnected,
    setIsDriveConnected,
    isCentralized,
    isPermanent,
    authMode,
    adminEmail,
    rootFolderId,
    oauthClientConfigured,
    expectedCallbackUrl,
    checkDriveStatus,
  };
}
