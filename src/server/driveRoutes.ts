import crypto from 'crypto';
import os from 'os';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import multer from 'multer';
import { google } from 'googleapis';
import type { Firestore } from '@google-cloud/firestore';

export interface DriveRoutesDeps {
  firestore: Firestore;
  loadFirebaseConfig: () => { projectId: string; databaseId: string; apiKey: string };
  parseFirestoreFields: (fields: Record<string, any>) => Record<string, any>;
  ensureLocalUploadsDir: () => string;
  PRIMARY_ADMIN_EMAIL: string;
  PORT: number;
  ADMIN_TOKENS_PATH: string;
}

export interface DriveHealthSnapshot {
  connected: boolean;
  permanent: boolean;
  authMode: 'service_account' | 'refresh_token' | 'centralized_session' | 'none';
  rootFolderId: string;
}

const DEFAULT_GOOGLE_TOKEN_TTL_MS = 55 * 60 * 1000;
const DEFAULT_SPX_APP_DRIVE_FOLDER_ID = '1Ge3NcsLFhCi9ZYsE6EaXO5CRKQ2L0u3C';

export function registerDriveRoutes(
  app: express.Express,
  deps: DriveRoutesDeps
): { getDriveHealthSnapshot: () => Promise<DriveHealthSnapshot> } {
  const {
    firestore,
    loadFirebaseConfig,
    parseFirestoreFields,
    ensureLocalUploadsDir,
    PRIMARY_ADMIN_EMAIL,
    PORT,
    ADMIN_TOKENS_PATH,
  } = deps;

  function getAccessTokenString(tokens: any): string | null {
    if (!tokens) return null;
    if (typeof tokens === 'string') return tokens;
    return tokens.access_token || tokens.accessToken || tokens.token || null;
  }

  function parseAuthHeaderTokens(authHeader?: string, reqHeaders?: any): any {
    if (reqHeaders && reqHeaders['x-access-token']) {
      return reqHeaders['x-access-token'];
    }
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const raw = authHeader.substring(7).trim();
    if (!raw) return null;
    if (raw.startsWith('{') || raw.startsWith('[')) {
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    return raw;
  }

  function isServerTokenExpired(tokens: any, updatedAt?: string | number | null): boolean {
    if (!tokens) return true;
    if (typeof tokens === 'string') return false;
    if (!tokens.access_token && !tokens.accessToken && !tokens.token) return true;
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
        return Date.now() - updatedMs >= DEFAULT_GOOGLE_TOKEN_TTL_MS;
      }
    }

    return false;
  }

  function clearStaleCentralizedTokens(failedToken?: string | null) {
    try {
      if (!fs.existsSync(ADMIN_TOKENS_PATH)) return;
      const cached = JSON.parse(fs.readFileSync(ADMIN_TOKENS_PATH, 'utf-8'));
      // Never wipe a persistent refresh-token vault file on a single short-lived access token 401
      if (cached?.encryptedRefreshToken || cached?.refresh_token) {
        return;
      }
      if (failedToken) {
        const cachedToken = getAccessTokenString(cached);
        if (cachedToken && cachedToken !== failedToken) {
          return;
        }
      }
      fs.unlinkSync(ADMIN_TOKENS_PATH);
      console.warn('Cleared expired centralized Google Drive token cache.');
    } catch (err: any) {
      console.warn('Could not clear stale centralized Drive token cache:', err?.message || err);
    }
  }

  async function getCentralizedTokens() {
    if (fs.existsSync(ADMIN_TOKENS_PATH)) {
      try {
        const stat = fs.statSync(ADMIN_TOKENS_PATH);
        const parsed = JSON.parse(fs.readFileSync(ADMIN_TOKENS_PATH, 'utf-8'));
        if (isServerTokenExpired(parsed, stat.mtimeMs)) {
          clearStaleCentralizedTokens();
        } else {
          return parsed;
        }
      } catch (err) {
        console.error('Error reading local tokens file:', err);
      }
    }

    // Fallback to Firestore
    try {
      const docSnap = await firestore.collection('settings').doc('drive').get();
      if (docSnap.exists) {
        const data = docSnap.data();
        if (data && data.tokens) {
          if (isServerTokenExpired(data.tokens, data.updatedAt)) {
            return null;
          }
          fs.writeFileSync(ADMIN_TOKENS_PATH, JSON.stringify(data.tokens));
          console.log('Centralized tokens loaded from Firestore and cached to disk.');
          return data.tokens;
        }
      }
    } catch (err: any) {
      console.warn(
        'Skipping centralized tokens load from Firestore (falling back to disk cache):',
        err?.message || err
      );
    }
    return null;
  }

  const getDriveVaultKey = (): Buffer | null => {
    const secret = (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
    if (!secret) return null;
    return crypto.scryptSync(secret, 'spx-lab-drive-vault-v1', 32);
  };

  const encryptDriveVaultToken = (plainRefreshToken: string): string | null => {
    const key = getDriveVaultKey();
    if (!key || !plainRefreshToken) return null;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plainRefreshToken, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
  };

  const decryptDriveVaultToken = (payload?: string | null): string | null => {
    const key = getDriveVaultKey();
    if (!key || !payload || typeof payload !== 'string') return null;
    const parts = payload.split('.');
    if (parts.length !== 3) return null;
    try {
      const iv = Buffer.from(parts[0], 'base64');
      const tag = Buffer.from(parts[1], 'base64');
      const ciphertext = Buffer.from(parts[2], 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      return null;
    }
  };

  const resolveDriveOAuthCallbackUrl = (req?: express.Request): string => {
    const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (configured) {
      return `${configured}/auth/google-drive/callback`;
    }
    if (req) {
      const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)
        ?.split(',')[0]
        ?.trim();
      const proto = forwardedProto || req.protocol || 'https';
      const host = req.get('host');
      if (host) {
        return `${proto}://${host}/auth/google-drive/callback`;
      }
    }
    return `http://localhost:${PORT}/auth/google-drive/callback`;
  };

  const getOAuth2Client = (req?: express.Request) => {
    if (!process.env.GOOGLE_DRIVE_CLIENT_ID || !process.env.GOOGLE_DRIVE_CLIENT_SECRET) {
      throw new Error(
        'GOOGLE_DRIVE_CLIENT_ID or GOOGLE_DRIVE_CLIENT_SECRET are not defined in environment variables.'
      );
    }
    return new google.auth.OAuth2(
      process.env.GOOGLE_DRIVE_CLIENT_ID,
      process.env.GOOGLE_DRIVE_CLIENT_SECRET,
      resolveDriveOAuthCallbackUrl(req)
    );
  };

  if (!process.env.GOOGLE_DRIVE_CLIENT_ID || !process.env.GOOGLE_DRIVE_CLIENT_SECRET) {
    console.warn('WARNING: GOOGLE_DRIVE_CLIENT_ID or GOOGLE_DRIVE_CLIENT_SECRET are not defined!');
  }

  const setupTokenRefresh = (client: any) => {
    client.on('tokens', async (tokens: any) => {
      try {
        let currentTokens = {};
        if (fs.existsSync(ADMIN_TOKENS_PATH)) {
          currentTokens = JSON.parse(fs.readFileSync(ADMIN_TOKENS_PATH, 'utf-8'));
        } else {
          try {
            const docSnap = await firestore.collection('settings').doc('drive').get();
            if (docSnap.exists) {
              currentTokens = docSnap.data()?.tokens || {};
            }
          } catch (getErr: any) {
            console.warn('Skipping Firestore settings read on refresh (using empty):', getErr.message);
          }
        }

        const updatedTokens = { ...currentTokens, ...tokens };
        fs.writeFileSync(ADMIN_TOKENS_PATH, JSON.stringify(updatedTokens));

        try {
          await firestore.collection('settings').doc('drive').set(
            {
              tokens: updatedTokens,
              updatedAt: new Date().toISOString(),
              adminEmail: PRIMARY_ADMIN_EMAIL,
            },
            { merge: true }
          );
          console.log('Admin Drive tokens saved to Firestore.');
        } catch (setErr: any) {
          console.warn(
            'Skipping Firestore settings save on refresh (saved to disk only):',
            setErr.message
          );
        }

        console.log('Admin Drive tokens refreshed and saved to disk.');
      } catch (err: any) {
        console.warn('Warning saving refreshed tokens:', err?.message || err);
      }
    });
  };

  // Always-on permanent Google Drive credentials (Service Account or OAuth Refresh Token Vault)
  let cachedServiceAccountAuth: InstanceType<typeof google.auth.GoogleAuth> | null = null;
  let cachedServiceAccountEmail: string | null = null;
  let cachedRefreshOAuthClient: InstanceType<typeof google.auth.OAuth2> | null = null;
  let cachedRefreshTokenValue: string | null = null;
  let inMemoryVaultRefreshToken: string | null = null;
  let inMemoryVaultAdminEmail: string | null = null;

  const getConfiguredDriveRootFolderId = (): string =>
    (process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID || '').trim() || DEFAULT_SPX_APP_DRIVE_FOLDER_ID;

  const resolveEffectiveFolderId = (folderId?: string | null): string => {
    if (folderId === 'my-drive') {
      return 'root';
    }
    if (!folderId || folderId === 'root') {
      return getConfiguredDriveRootFolderId();
    }
    return folderId;
  };

  const parseServiceAccountCredentials = (): {
    client_email?: string;
    private_key?: string;
  } | null => {
    const raw = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
    if (!raw) return null;
    try {
      const jsonStr = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf-8');
      const parsed = JSON.parse(jsonStr);
      if (parsed?.client_email && parsed?.private_key) {
        return parsed;
      }
    } catch (err: any) {
      console.warn('Invalid GOOGLE_SERVICE_ACCOUNT_JSON format:', err?.message || err);
    }
    return null;
  };

  const loadEncryptedVaultFromFirestoreRest = async (
    firebaseIdToken?: string
  ): Promise<string | null> => {
    if (!firebaseIdToken) return null;
    try {
      const { projectId, databaseId } = loadFirebaseConfig();
      if (!projectId || !databaseId) return null;
      const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/settings/drive`;
      const restRes = await fetch(url, {
        headers: { Authorization: `Bearer ${firebaseIdToken}` },
      });
      if (!restRes.ok) return null;
      const docJson = await restRes.json();
      const parsed = parseFirestoreFields(docJson.fields || {});
      if (parsed?.encryptedRefreshToken && typeof parsed.encryptedRefreshToken === 'string') {
        const decrypted = decryptDriveVaultToken(parsed.encryptedRefreshToken);
        if (decrypted) {
          inMemoryVaultRefreshToken = decrypted;
          inMemoryVaultAdminEmail =
            typeof parsed.adminEmail === 'string' && parsed.adminEmail
              ? parsed.adminEmail
              : PRIMARY_ADMIN_EMAIL;
          try {
            fs.writeFileSync(
              ADMIN_TOKENS_PATH,
              JSON.stringify({
                encryptedRefreshToken: parsed.encryptedRefreshToken,
                adminEmail: inMemoryVaultAdminEmail,
                updatedAt: parsed.updatedAt || new Date().toISOString(),
              })
            );
          } catch (diskErr: any) {
            console.warn('Could not cache encrypted Drive vault to disk:', diskErr?.message || diskErr);
          }
          return decrypted;
        }
      }
    } catch (err: any) {
      console.warn('Could not load encrypted Drive vault from Firestore REST:', err?.message || err);
    }
    return null;
  };

  const resolvePermanentRefreshToken = async (req?: express.Request): Promise<string | null> => {
    const envRefresh = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
    if (envRefresh) return envRefresh;

    if (inMemoryVaultRefreshToken) return inMemoryVaultRefreshToken;

    if (fs.existsSync(ADMIN_TOKENS_PATH)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(ADMIN_TOKENS_PATH, 'utf-8'));
        if (parsed?.refresh_token && typeof parsed.refresh_token === 'string') {
          inMemoryVaultRefreshToken = parsed.refresh_token.trim();
          if (typeof parsed.adminEmail === 'string' && parsed.adminEmail) {
            inMemoryVaultAdminEmail = parsed.adminEmail;
          }
          return inMemoryVaultRefreshToken;
        }
        if (parsed?.encryptedRefreshToken && typeof parsed.encryptedRefreshToken === 'string') {
          const decrypted = decryptDriveVaultToken(parsed.encryptedRefreshToken);
          if (decrypted) {
            inMemoryVaultRefreshToken = decrypted;
            if (typeof parsed.adminEmail === 'string' && parsed.adminEmail) {
              inMemoryVaultAdminEmail = parsed.adminEmail;
            }
            return decrypted;
          }
        }
      } catch (err: any) {
        console.warn('Could not read local Drive vault file:', err?.message || err);
      }
    }

    const rawIdToken = req?.headers?.['x-firebase-id-token'];
    const firebaseIdToken = Array.isArray(rawIdToken) ? rawIdToken[0] : rawIdToken;
    if (firebaseIdToken) {
      return await loadEncryptedVaultFromFirestoreRest(firebaseIdToken.trim());
    }

    return null;
  };

  const getPermanentAuthMode = async (
    req?: express.Request
  ): Promise<'service_account' | 'refresh_token' | null> => {
    if (parseServiceAccountCredentials()) return 'service_account';
    if (process.env.GOOGLE_DRIVE_CLIENT_ID && process.env.GOOGLE_DRIVE_CLIENT_SECRET) {
      const refreshToken = await resolvePermanentRefreshToken(req);
      if (refreshToken) return 'refresh_token';
    }
    return null;
  };

  const getPermanentGoogleAccessToken = async (
    req?: express.Request,
    forceRefresh = false
  ): Promise<string | null> => {
    // 1. Service Account (never expires; auto-mints access tokens 24/7)
    const saCreds = parseServiceAccountCredentials();
    if (saCreds) {
      try {
        if (!cachedServiceAccountAuth) {
          cachedServiceAccountEmail = saCreds.client_email || null;
          cachedServiceAccountAuth = new google.auth.GoogleAuth({
            credentials: saCreds,
            scopes: ['https://www.googleapis.com/auth/drive'],
          });
        }
        const client = await cachedServiceAccountAuth.getClient();
        const tokenRes = await client.getAccessToken();
        const token = typeof tokenRes === 'string' ? tokenRes : tokenRes?.token;
        if (token) return token;
      } catch (err: any) {
        console.warn('Service Account Drive token mint failed:', err?.message || err);
      }
    }

    // 2. Persistent OAuth Refresh Token Vault (keeps shared Google account connected 24/7)
    if (process.env.GOOGLE_DRIVE_CLIENT_ID && process.env.GOOGLE_DRIVE_CLIENT_SECRET) {
      const refreshToken = await resolvePermanentRefreshToken(req);
      if (refreshToken) {
        try {
          if (!cachedRefreshOAuthClient || cachedRefreshTokenValue !== refreshToken || forceRefresh) {
            cachedRefreshTokenValue = refreshToken;
            cachedRefreshOAuthClient = new google.auth.OAuth2(
              process.env.GOOGLE_DRIVE_CLIENT_ID,
              process.env.GOOGLE_DRIVE_CLIENT_SECRET
            );
            cachedRefreshOAuthClient.setCredentials({
              refresh_token: refreshToken,
            });
          }
          const tokenRes = await cachedRefreshOAuthClient.getAccessToken();
          const token = typeof tokenRes === 'string' ? tokenRes : tokenRes?.token;
          if (token) return token;
        } catch (err: any) {
          console.warn('Permanent OAuth refresh token failed:', err?.message || err);
          cachedRefreshOAuthClient = null;
        }
      }
    }

    return null;
  };

  const resolveGoogleAccessToken = async (req: express.Request): Promise<string | null> => {
    const permanentToken = await getPermanentGoogleAccessToken(req);
    if (permanentToken) return permanentToken;

    const headerTokens = parseAuthHeaderTokens(req.headers.authorization, req.headers);
    if (headerTokens && !isServerTokenExpired(headerTokens)) {
      const headerAccess = getAccessTokenString(headerTokens);
      if (headerAccess) return headerAccess;
    }

    const centralizedTokens = await getCentralizedTokens();
    if (centralizedTokens) {
      if (
        centralizedTokens.refresh_token &&
        process.env.GOOGLE_DRIVE_CLIENT_ID &&
        process.env.GOOGLE_DRIVE_CLIENT_SECRET
      ) {
        try {
          const oauthClient = getOAuth2Client(req);
          setupTokenRefresh(oauthClient);
          oauthClient.setCredentials(centralizedTokens);
          const refreshed = await oauthClient.getAccessToken();
          const token = typeof refreshed === 'string' ? refreshed : refreshed?.token;
          if (token) return token;
        } catch (refreshErr: any) {
          console.warn('Centralized refresh token failed:', refreshErr?.message || refreshErr);
        }
      }

      if (!isServerTokenExpired(centralizedTokens)) {
        return getAccessTokenString(centralizedTokens);
      }
    }

    return null;
  };

  const respondGoogleApiError = async (
    res: express.Response,
    googleRes: globalThis.Response,
    usedToken: string,
    fallbackMessage: string
  ) => {
    const errText = await googleRes.text();
    const isAuthFailure =
      googleRes.status === 401 ||
      errText.includes('"reason": "authError"') ||
      errText.includes('Invalid Credentials');

    if (isAuthFailure) {
      if (
        inMemoryVaultRefreshToken ||
        process.env.GOOGLE_DRIVE_REFRESH_TOKEN ||
        cachedRefreshTokenValue
      ) {
        cachedRefreshOAuthClient = null;
        console.warn(
          `Google API auth refresh needed (HTTP ${googleRes.status}) — reset OAuth client cache for retry.`
        );
      } else {
        clearStaleCentralizedTokens(usedToken);
        console.warn(
          `Google API auth expired (HTTP ${googleRes.status}) — cleared stale token cache; user needs to reconnect Google Workspace.`
        );
      }
      return res.status(401).json({
        error: 'Google Workspace session expired. Please reconnect your Google account.',
        isAuthError: true,
        code: 'AUTH_EXPIRED',
      });
    }

    console.warn(`Google API error (${googleRes.status}): ${fallbackMessage}`);
    return res.status(googleRes.status).json({
      error: fallbackMessage,
      isAuthError: googleRes.status === 403,
      details: errText,
    });
  };

  // Endpoint for admin to set centralized tokens
  app.post('/api/admin/set-drive-tokens', async (req, res) => {
    const { tokens, isAdmin } = req.body;
    if (!isAdmin) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    try {
      fs.writeFileSync(ADMIN_TOKENS_PATH, JSON.stringify(tokens));

      try {
        await firestore.collection('settings').doc('drive').set(
          {
            tokens: tokens,
            updatedAt: new Date().toISOString(),
            adminEmail: PRIMARY_ADMIN_EMAIL,
          },
          { merge: true }
        );
        console.log('Centralized tokens saved to Firestore.');
      } catch (e: any) {
        console.warn(
          'Skipping centralized tokens save to Firestore (saved to disk only):',
          e.message
        );
      }

      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to set centralized tokens', details: err.message });
    }
  });

  app.get('/api/drive/status', async (req, res) => {
    const permanentMode = await getPermanentAuthMode(req);
    const rootFolderId = getConfiguredDriveRootFolderId();
    const oauthClientConfigured = Boolean(
      process.env.GOOGLE_DRIVE_CLIENT_ID && process.env.GOOGLE_DRIVE_CLIENT_SECRET
    );
    const expectedCallbackUrl = resolveDriveOAuthCallbackUrl(req);

    if (permanentMode) {
      const token = await getPermanentGoogleAccessToken(req);
      if (token) {
        return res.json({
          connected: true,
          isCentralized: true,
          isPermanent: true,
          authMode: permanentMode,
          adminEmail:
            permanentMode === 'service_account'
              ? cachedServiceAccountEmail || PRIMARY_ADMIN_EMAIL
              : inMemoryVaultAdminEmail || PRIMARY_ADMIN_EMAIL,
          rootFolderId,
          oauthClientConfigured,
          expectedCallbackUrl,
        });
      }
    }

    const tokens = await getCentralizedTokens();
    const hasRefresh = Boolean(tokens?.refresh_token && oauthClientConfigured);
    const centralized = Boolean(tokens && (hasRefresh || !isServerTokenExpired(tokens)));
    res.json({
      connected: centralized,
      isCentralized: centralized,
      isPermanent: hasRefresh,
      authMode: hasRefresh ? 'refresh_token' : centralized ? 'centralized_session' : 'none',
      adminEmail: centralized ? inMemoryVaultAdminEmail || PRIMARY_ADMIN_EMAIL : null,
      rootFolderId,
      oauthClientConfigured,
      expectedCallbackUrl,
    });
  });

  app.get('/api/auth/google-drive', (req, res) => {
    try {
      const client = getOAuth2Client(req);
      const redirectUri = resolveDriveOAuthCallbackUrl(req);
      const authUrl = client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: true,
        scope: [
          'https://www.googleapis.com/auth/drive',
          'https://www.googleapis.com/auth/userinfo.email',
        ],
      });
      res.json({ url: authUrl, redirectUri });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get('/auth/google-drive/callback', async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
    if (oauthError) {
      return res
        .status(400)
        .send(`<html><body><p>Google OAuth error: ${oauthError}</p></body></html>`);
    }
    if (!code) {
      return res.status(400).send('<html><body><p>Missing authorization code.</p></body></html>');
    }

    try {
      const client = getOAuth2Client(req);
      const { tokens } = await client.getToken(code);

      let connectedEmail = PRIMARY_ADMIN_EMAIL;
      if (tokens.access_token) {
        try {
          const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
            headers: { Authorization: `Bearer ${tokens.access_token}` },
          });
          if (infoRes.ok) {
            const info = await infoRes.json();
            if (info?.email && typeof info.email === 'string') {
              connectedEmail = info.email;
            }
          }
        } catch {
          // best effort email lookup
        }
      }

      const refreshToken = tokens.refresh_token || inMemoryVaultRefreshToken || null;
      let encryptedRefreshToken: string | null = null;
      if (refreshToken) {
        inMemoryVaultRefreshToken = refreshToken;
        inMemoryVaultAdminEmail = connectedEmail;
        cachedRefreshOAuthClient = null;
        cachedRefreshTokenValue = null;
        encryptedRefreshToken = encryptDriveVaultToken(refreshToken);

        try {
          fs.writeFileSync(
            ADMIN_TOKENS_PATH,
            JSON.stringify({
              encryptedRefreshToken,
              adminEmail: connectedEmail,
              updatedAt: new Date().toISOString(),
            })
          );
          console.log(`Permanent Google Drive OAuth refresh vault saved for ${connectedEmail}.`);
        } catch (diskErr: any) {
          console.warn(
            'Could not persist encrypted Drive vault to disk:',
            diskErr?.message || diskErr
          );
        }
      }

      const payload = {
        type: 'OAUTH_DRIVE_PERMANENT_SUCCESS',
        permanent: Boolean(encryptedRefreshToken),
        encryptedRefreshToken,
        adminEmail: connectedEmail,
        tokens: {
          access_token: tokens.access_token || null,
          expiry_date: tokens.expiry_date || null,
        },
      };

      res.send(`
        <html>
          <body style="font-family: system-ui, sans-serif; background:#070D19; color:#fff; display:flex; align-items:center; justify-content:center; height:100vh; margin:0;">
            <div style="text-align:center; padding:24px;">
              <h2>${payload.permanent ? 'Google Drive Linked Permanently (24/7)' : 'Google Drive Connected'}</h2>
              <p style="color:#94a3b8; font-size:14px;">This window will close automatically...</p>
            </div>
            <script>
              (function() {
                var data = ${JSON.stringify(payload).replace(/</g, '\\u003c')};
                if (window.opener) {
                  window.opener.postMessage(data, window.location.origin);
                  setTimeout(function() { window.close(); }, 300);
                } else {
                  window.location.href = '/files';
                }
              })();
            </script>
          </body>
        </html>
      `);
    } catch (error: any) {
      console.error('Permanent Google Drive OAuth callback failed:', error?.message || error);
      res
        .status(500)
        .send(
          `<html><body><p>Authentication failed: ${String(error?.message || 'Unknown error').replace(/</g, '&lt;')}</p></body></html>`
        );
    }
  });

  app.get('/api/drive/files', async (req, res) => {
    try {
      const tokenStr = await resolveGoogleAccessToken(req);
      if (!tokenStr) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      const rawFolderId = (req.query.folderId as string) || 'root';
      const folderId = rawFolderId === 'all' ? 'all' : resolveEffectiveFolderId(rawFolderId);
      const search = ((req.query.search as string) || '').trim();
      const pageToken = ((req.query.pageToken as string) || '').trim();
      const requestedSize = parseInt(String(req.query.pageSize || '100'), 10);
      const pageSize = Number.isFinite(requestedSize)
        ? Math.min(Math.max(requestedSize, 1), 100)
        : 100;
      const sort =
        (req.query.sort as string) === 'name' ? 'folder,name' : 'folder,modifiedTime desc';
      const paginated = req.query.paginated === '1' || req.query.paginated === 'true';

      let queryStr = 'trashed = false';
      if (folderId !== 'all') {
        queryStr += ` and '${folderId}' in parents`;
      }
      if (search) {
        const safeSearch = search.replace(/'/g, "\\'");
        queryStr += ` and name contains '${safeSearch}'`;
      }

      const params = new URLSearchParams({
        q: queryStr,
        pageSize: String(pageSize),
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        fields:
          'nextPageToken,files(id,name,mimeType,webViewLink,iconLink,thumbnailLink,modifiedTime,size,owners,parents)',
        orderBy: sort,
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const url = `https://www.googleapis.com/drive/v3/files?${params.toString()}`;
      const googleRes = await fetch(url, {
        headers: { Authorization: `Bearer ${tokenStr}` },
      });

      if (!googleRes.ok) {
        return await respondGoogleApiError(res, googleRes, tokenStr, 'Google Drive API error');
      }

      const data = await googleRes.json();
      if (paginated) {
        return res.json({
          files: data.files || [],
          nextPageToken: data.nextPageToken || null,
          folderId,
        });
      }
      res.json(data.files || []);
    } catch (error: any) {
      console.error('Drive API Error:', error.message);
      res.status(500).json({ error: 'Failed to list files', details: error.message });
    }
  });

  app.get('/api/drive/folders/:folderId', async (req, res) => {
    try {
      const { folderId } = req.params;
      if (folderId === 'root') {
        return res.json({ id: 'root', name: 'My Drive', parents: [] });
      }

      const tokenStr = await resolveGoogleAccessToken(req);
      if (!tokenStr) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      const googleRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${folderId}?fields=id,name,mimeType,parents`,
        {
          headers: { Authorization: `Bearer ${tokenStr}` },
        }
      );

      if (!googleRes.ok) {
        return await respondGoogleApiError(
          res,
          googleRes,
          tokenStr,
          'Failed to fetch folder details'
        );
      }

      const data = await googleRes.json();
      res.json(data);
    } catch (error: any) {
      console.error('Drive Folder Error:', error.message);
      res.status(500).json({ error: 'Failed to fetch folder info', details: error.message });
    }
  });

  app.post('/api/drive/folders', async (req, res) => {
    try {
      const { name, parentId } = req.body;
      if (!name) {
        return res.status(400).json({ error: 'Folder name is required' });
      }

      const tokenStr = await resolveGoogleAccessToken(req);
      if (!tokenStr) {
        return res.status(401).json({ error: 'Not authenticated', isAuthError: true });
      }

      const metadata: any = {
        name,
        mimeType: 'application/vnd.google-apps.folder',
      };
      const effectiveParentId = resolveEffectiveFolderId(parentId);
      if (effectiveParentId && effectiveParentId !== 'root') {
        metadata.parents = [effectiveParentId];
      }

      const googleRes = await fetch(
        'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,mimeType,webViewLink,parents',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenStr}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(metadata),
        }
      );

      if (!googleRes.ok) {
        return await respondGoogleApiError(
          res,
          googleRes,
          tokenStr,
          'Failed to create folder on Google Drive'
        );
      }

      const folderData = await googleRes.json();
      res.json(folderData);
    } catch (error: any) {
      console.error('Create Folder Error:', error.message);
      res.status(500).json({ error: 'Failed to create folder', details: error.message });
    }
  });

  app.post('/api/drive/ensure-folder', async (req, res) => {
    try {
      const { name = 'Project Daily Reports', parentId } = req.body;

      const tokenStr = await resolveGoogleAccessToken(req);
      if (!tokenStr) {
        return res.json({
          id: 'local-project-daily-reports',
          name,
          isLocal: true,
          isFallback: true,
          created: true,
          webViewLink: '/files',
          isAuthError: true,
          warning: 'Not authenticated with Google Drive. Local workspace storage archive active.',
        });
      }

      const effectiveParentId = resolveEffectiveFolderId(parentId);
      if (
        name.trim().toLowerCase() === 'project daily reports' &&
        effectiveParentId === getConfiguredDriveRootFolderId() &&
        effectiveParentId !== 'root'
      ) {
        return res.json({
          id: effectiveParentId,
          name: 'Project Daily Reports',
          webViewLink: `https://drive.google.com/drive/folders/${effectiveParentId}`,
          created: false,
          isLocal: false,
        });
      }

      let q = `mimeType = 'application/vnd.google-apps.folder' and name = '${name.replace(/'/g, "\\'")}' and trashed = false`;
      if (effectiveParentId && effectiveParentId !== 'root') {
        q += ` and '${effectiveParentId}' in parents`;
      }

      const checkRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name,webViewLink,parents)`,
        {
          headers: { Authorization: `Bearer ${tokenStr}` },
        }
      );

      if (checkRes.ok) {
        const checkData = await checkRes.json();
        if (checkData.files && checkData.files.length > 0) {
          return res.json({ ...checkData.files[0], created: false, isLocal: false });
        }
      } else if (checkRes.status === 401 || checkRes.status === 403) {
        console.warn(
          'Google Drive search returned auth error (401/403). Using local workspace storage fallback.'
        );
        return res.json({
          id: 'local-project-daily-reports',
          name,
          isLocal: true,
          isFallback: true,
          created: true,
          webViewLink: '/files',
          isAuthError: true,
          warning: 'Google Drive authorization expired. Local workspace storage archive active.',
        });
      }

      const metadata: any = {
        name,
        mimeType: 'application/vnd.google-apps.folder',
      };
      if (effectiveParentId && effectiveParentId !== 'root') {
        metadata.parents = [effectiveParentId];
      }

      const createRes = await fetch(
        'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,mimeType,webViewLink,parents',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenStr}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(metadata),
        }
      );

      if (!createRes.ok) {
        const errText = await createRes.text();
        console.warn('Google Drive create folder returned status', createRes.status, ':', errText);
        return res.json({
          id: 'local-project-daily-reports',
          name,
          isLocal: true,
          isFallback: true,
          created: true,
          webViewLink: '/files',
          isAuthError: createRes.status === 401 || createRes.status === 403,
          warning: 'Google Drive folder creation unavailable. Local workspace storage archive active.',
        });
      }

      const folderData = await createRes.json();
      res.json({ ...folderData, created: true, isLocal: false });
    } catch (error: any) {
      console.error('Ensure Folder Error:', error.message);
      res.json({
        id: 'local-project-daily-reports',
        name: req.body?.name || 'Project Daily Reports',
        isLocal: true,
        isFallback: true,
        created: true,
        webViewLink: '/files',
        error: error.message,
      });
    }
  });

  app.get('/api/drive/files/:fileId', async (req, res) => {
    try {
      const { fileId } = req.params;
      const tokenStr = await resolveGoogleAccessToken(req);
      if (!tokenStr) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      const googleRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,webViewLink,iconLink,thumbnailLink,modifiedTime,owners,size,mimeType`,
        {
          headers: { Authorization: `Bearer ${tokenStr}` },
        }
      );

      if (!googleRes.ok) {
        return await respondGoogleApiError(
          res,
          googleRes,
          tokenStr,
          'Failed to fetch file details'
        );
      }

      const data = await googleRes.json();
      res.json(data);
    } catch (error: any) {
      console.error('Drive API Error:', error.message);
      res.status(500).json({ error: 'Failed to fetch file details', details: error.message });
    }
  });

  app.get('/api/drive/files/:fileId/content', async (req, res) => {
    try {
      const { fileId } = req.params;
      const tokenStr = await resolveGoogleAccessToken(req);
      if (!tokenStr) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      const googleRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
        {
          headers: { Authorization: `Bearer ${tokenStr}` },
        }
      );

      if (!googleRes.ok) {
        return await respondGoogleApiError(
          res,
          googleRes,
          tokenStr,
          'Failed to fetch file content'
        );
      }

      const contentType = googleRes.headers.get('content-type') || 'application/octet-stream';
      res.setHeader('Content-Type', contentType);
      if (contentType.startsWith('image/')) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
      const arrayBuffer = await googleRes.arrayBuffer();
      res.send(Buffer.from(arrayBuffer));
    } catch (error: any) {
      console.error('Drive Content Proxy Error:', error.message);
      res.status(500).json({ error: 'Failed to proxy file content', details: error.message });
    }
  });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, os.tmpdir()),
      filename: (_req, file, cb) =>
        cb(null, `spx-up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${path.extname(file.originalname || '')}`),
    }),
    limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2 GB max per file (disk-streamed, low RAM)
  });
  app.post('/api/drive/upload', upload.single('file'), async (req, res) => {
    const tempFilePath = req.file?.path;
    try {
      if (!req.file || !tempFilePath) {
        return res.status(400).json({ error: 'No file uploaded' });
      }
      const tokenStr = await resolveGoogleAccessToken(req);
      const folderId =
        req.body?.folderId || req.body?.parentId || req.query?.folderId || req.query?.parentId;

      if (
        !tokenStr ||
        folderId === 'local-project-daily-reports' ||
        (typeof folderId === 'string' && folderId.startsWith('local-'))
      ) {
        const uploadsDir = ensureLocalUploadsDir();
        const fileExt = path.extname(req.file.originalname || '') || '.bin';
        const safeName = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}${fileExt}`;
        const filePath = path.join(uploadsDir, safeName);
        fs.copyFileSync(tempFilePath, filePath);
        const fileUrl = `/uploads/${safeName}`;
        return res.json({
          id: `local-${Date.now()}`,
          url: fileUrl,
          webViewLink: fileUrl,
          thumbnailLink: fileUrl,
          name: req.file.originalname,
          size: req.file.size,
          uploadedAt: new Date().toISOString(),
          source: 'workspace-local',
          warning: 'Stored in workspace storage archive (Drive unauthenticated)',
        });
      }

      const metadata: any = {
        name: req.file.originalname,
      };
      const effectiveFolderId = resolveEffectiveFolderId(folderId);
      if (effectiveFolderId && effectiveFolderId !== 'root') {
        metadata.parents = [effectiveFolderId];
      }

      const mediaType = req.file.mimetype || 'application/octet-stream';

      // Initiate Google Drive Resumable Upload session and stream from disk (handles up to 2 GB cleanly)
      const initRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,webViewLink,thumbnailLink',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenStr}`,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': mediaType,
            'X-Upload-Content-Length': String(req.file.size),
          },
          body: JSON.stringify(metadata),
        }
      );

      if (!initRes.ok) {
        const errTxt = await initRes.text().catch(() => '');
        return res.status(initRes.status).json({
          error: `Google Drive upload init failed (${initRes.status})`,
          details: errTxt,
          isAuthError: initRes.status === 401 || initRes.status === 403,
        });
      }

      const uploadUrl = initRes.headers.get('location');
      if (!uploadUrl) {
        return res.status(502).json({ error: 'Missing Google Drive resumable upload location' });
      }

      const stream = fs.createReadStream(tempFilePath);
      const googleRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': mediaType,
          'Content-Length': String(req.file.size),
        },
        body: stream as any,
        duplex: 'half',
      } as any);

      if (!googleRes.ok) {
        const errText = await googleRes.text();
        console.warn(
          'Google Direct Upload returned status',
          googleRes.status,
          ':',
          errText,
          '- saving to local workspace storage'
        );
        const uploadsDir = ensureLocalUploadsDir();
        const fileExt = path.extname(req.file?.originalname || '') || '.bin';
        const safeName = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}${fileExt}`;
        const filePath = path.join(uploadsDir, safeName);
        fs.copyFileSync(tempFilePath, filePath);
        const fileUrl = `/uploads/${safeName}`;
        return res.json({
          id: `local-${Date.now()}`,
          url: fileUrl,
          webViewLink: fileUrl,
          thumbnailLink: fileUrl,
          name: req.file?.originalname,
          size: req.file?.size,
          uploadedAt: new Date().toISOString(),
          source: 'workspace-local',
          isAuthError: googleRes.status === 401 || googleRes.status === 403,
          warning: 'Saved to local workspace storage (Drive API returned ' + googleRes.status + ')',
        });
      }

      const responseData = (await googleRes.json()) as any;
      res.json({
        id: responseData.id,
        url: responseData.webViewLink,
        thumbnailLink: responseData.thumbnailLink,
        name: req.file?.originalname,
        size: req.file?.size,
        uploadedAt: new Date().toISOString(),
        source: 'google-drive',
      });
    } catch (error: any) {
      console.error('Drive Upload Error:', error.message);
      res.status(500).json({ error: 'Failed to upload file', details: error.message });
    } finally {
      if (tempFilePath) {
        fs.unlink(tempFilePath, () => {});
      }
    }
  });

  app.delete('/api/upload/:fileId', async (req, res) => {
    try {
      const { fileId } = req.params;
      const tokenStr = await resolveGoogleAccessToken(req);
      if (!tokenStr) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      const googleRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenStr}` },
      });

      if (!googleRes.ok) {
        return await respondGoogleApiError(
          res,
          googleRes,
          tokenStr,
          'Failed to delete file from Google Drive'
        );
      }

      res.json({ success: true });
    } catch (error: any) {
      console.error('Drive Delete Error:', error.message);
      res.status(500).json({ error: 'Failed to delete file', details: error.message });
    }
  });

  const getDriveHealthSnapshot = async (): Promise<DriveHealthSnapshot> => {
    const rootFolderId = getConfiguredDriveRootFolderId();
    const permanentMode = await getPermanentAuthMode();
    if (permanentMode) {
      const token = await getPermanentGoogleAccessToken();
      if (token) {
        return {
          connected: true,
          permanent: true,
          authMode: permanentMode,
          rootFolderId,
        };
      }
    }

    const tokens = await getCentralizedTokens();
    const oauthConfigured = Boolean(
      process.env.GOOGLE_DRIVE_CLIENT_ID && process.env.GOOGLE_DRIVE_CLIENT_SECRET
    );
    const hasRefresh = Boolean(tokens?.refresh_token && oauthConfigured);
    const connected = Boolean(tokens && (hasRefresh || !isServerTokenExpired(tokens)));
    return {
      connected,
      permanent: hasRefresh,
      authMode: hasRefresh ? 'refresh_token' : connected ? 'centralized_session' : 'none',
      rootFolderId,
    };
  };

  return { getDriveHealthSnapshot };
}
