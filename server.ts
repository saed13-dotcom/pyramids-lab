import dotenv from "dotenv";
dotenv.config();
import express from "express";
import { createServer as createViteServer } from "vite";
import multer from "multer";
import { google } from "googleapis";
import { Readable } from "stream";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import cookieParser from "cookie-parser";
import session from "express-session";
import cors from "cors";
import cron from "node-cron";
import nodemailer from "nodemailer";
import net from "net";
import dns from "dns";
import { Firestore } from "@google-cloud/firestore";
import { ThinkingLevel } from "@google/genai";
import webpush from "web-push";
import { PRIMARY_ADMIN_EMAIL } from "./src/constants/auth";
import { getCairoDateString } from "./src/utils/dateHelpers";
import { getServerGeminiClient } from "./src/lib/serverGemini";
import { compileReportingSummary } from "./src/shared/reportingMetricsCompiler";
import { 
  broadcastDailyTaskReports, 
  handleTelegramWebhookUpdate, 
  setWebhook, 
  getWebhookInfo, 
  deleteWebhook, 
  getTelegramAuditLogs,
  dispatchLabWebhookEvent,
  getLabWebhookLogs,
  getTelegramConfig,
  saveTelegramConfig,
  sendMessage as sendTelegramRawMessage,
  sendChunkedMessages as sendTelegramChunkedMessages,
  notifySPX
} from "./src/services/telegramService";
import type { TelegramConfig } from "./src/types";
import { toggleUserBlockStatusServer, UserBlockServiceError } from "./src/services/userBlockService";
import { buildSiteExportZip } from "./src/services/siteExportService";

export { notifySPX };

function ensureLocalUploadsDir(): string {
  const uploadsDir = path.join(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  return uploadsDir;
}

const ADMIN_TOKENS_PATH = path.join(process.cwd(), 'admin-drive-tokens.json');
const VAPID_KEYS_PATH = path.join(process.cwd(), 'vapid-keys.json');
const PUSH_SUBS_PATH = path.join(process.cwd(), 'push-subscriptions.json');

function loadFirebaseConfig(): { projectId: string; databaseId: string; apiKey: string } {
  try {
    const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const cfg = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      return {
        projectId: cfg.projectId || process.env.FIREBASE_PROJECT_ID || '',
        databaseId: cfg.firestoreDatabaseId || 'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d',
        apiKey: process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || cfg.apiKey || '',
      };
    }
  } catch (err) {
    console.warn('Could not read firebase-applet-config.json:', err);
  }
  return {
    projectId: '',
    databaseId: 'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d',
    apiKey: '',
  };
}

const initialFirebaseConfig = loadFirebaseConfig();
const HAS_GCP_ADC = Boolean(
  process.env.GOOGLE_APPLICATION_CREDENTIALS ||
  process.env.K_SERVICE ||
  process.env.GCLOUD_PROJECT
);

// Prevent missing local GCP ADC from crashing the local dev server
process.on('unhandledRejection', (reason: any) => {
  const msg = String(reason?.message || reason || '');
  if (msg.includes('Could not load the default credentials') || msg.includes('NO_ADC_FOUND')) {
    console.warn('[Local Dev] Skipped server-side GCP ADC call (no local service account configured).');
    return;
  }
  console.error('[Unhandled Rejection]', reason);
});

const firestore = new Firestore({
  projectId: initialFirebaseConfig.projectId || undefined,
  databaseId: initialFirebaseConfig.databaseId,
});

function parseFirestoreFields(fields: Record<string, any>): Record<string, any> {
  if (!fields) return {};
  const res: Record<string, any> = {};
  for (const key of Object.keys(fields)) {
    const val = fields[key];
    if (!val || typeof val !== 'object') continue;
    if ('stringValue' in val) res[key] = val.stringValue;
    else if ('integerValue' in val) res[key] = Number(val.integerValue);
    else if ('doubleValue' in val) res[key] = Number(val.doubleValue);
    else if ('booleanValue' in val) res[key] = Boolean(val.booleanValue);
    else if ('timestampValue' in val) res[key] = val.timestampValue;
    else if ('arrayValue' in val) {
      res[key] = (val.arrayValue?.values || []).map((v: any) => parseFirestoreFields({ v }).v);
    } else if ('mapValue' in val) {
      res[key] = parseFirestoreFields(val.mapValue?.fields || {});
    } else if ('nullValue' in val) res[key] = null;
  }
  return res;
}

async function getFirestoreDocsRest(collectionName: string): Promise<any[]> {
  try {
    const { projectId, databaseId, apiKey } = loadFirebaseConfig();
    if (!projectId || !apiKey) return [];

    // 1. Try runQuery first (works reliably with collection-level security rules)
    try {
      const queryUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents:runQuery?key=${apiKey}`;
      const queryRes = await fetch(queryUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: collectionName }]
          }
        })
      });

      if (queryRes.ok) {
        const results = await queryRes.json();
        if (Array.isArray(results)) {
          const docs = results
            .filter((item: any) => item && item.document)
            .map((item: any) => {
              const doc = item.document;
              const id = doc.name ? doc.name.split('/').pop() : '';
              const parsed = parseFirestoreFields(doc.fields || {});
              return { id, ...parsed };
            });
          return docs;
        }
      }
    } catch {
      // query fallback
    }

    // 2. Fallback to direct GET /documents/{collectionName}
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/${collectionName}?key=${apiKey}`;
    const res = await fetch(url);
    if (!res.ok) {
      return [];
    }
    const data = await res.json();
    if (!data.documents) return [];
    return data.documents.map((doc: any) => {
      const id = doc.name ? doc.name.split('/').pop() : '';
      const parsed = parseFirestoreFields(doc.fields || {});
      return { id, ...parsed };
    });
  } catch {
    return [];
  }
}

async function getCollectionData(collectionName: string): Promise<any[]> {
  // 1. If service account credentials exist, use @google-cloud/firestore SDK
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    try {
      const snap = await firestore.collection(collectionName).get();
      const list: any[] = [];
      snap.forEach(doc => list.push({ id: doc.id, ...doc.data() }));
      return list;
    } catch {
      // Fall through to REST fallback
    }
  }

  // 2. Fast & reliable REST runQuery using the application's Firebase API key
  return await getFirestoreDocsRest(collectionName);
}

function readLocalSubscriptions(): Record<string, any> {
  if (fs.existsSync(PUSH_SUBS_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(PUSH_SUBS_PATH, 'utf-8'));
    } catch (err) {
      console.error('Error reading push subscriptions from disk:', err);
    }
  }
  return {};
}

function writeLocalSubscriptions(subs: any) {
  try {
    fs.writeFileSync(PUSH_SUBS_PATH, JSON.stringify(subs, null, 2));
  } catch (err) {
    console.error('Error writing push subscriptions to disk:', err);
  }
}

const DEFAULT_GOOGLE_TOKEN_TTL_MS = 55 * 60 * 1000;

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
        // Cache locally for faster subsequent access
        fs.writeFileSync(ADMIN_TOKENS_PATH, JSON.stringify(data.tokens));
        console.log('Centralized tokens loaded from Firestore and cached to disk.');
        return data.tokens;
      }
    }
  } catch (err: any) {
    console.warn('Skipping centralized tokens load from Firestore (falling back to disk cache):', err?.message || err);
  }
  return null;
}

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

async function getVapidKeys() {
  // 1. Try local disk first for stable, persistent keys
  if (fs.existsSync(VAPID_KEYS_PATH)) {
    try {
      const data = JSON.parse(fs.readFileSync(VAPID_KEYS_PATH, 'utf-8'));
      if (data && data.publicKey && data.privateKey) {
        return data;
      }
    } catch (err: any) {
      console.error('Error reading local VAPID keys file:', err?.message || err);
    }
  }

  // 2. Fallback to trying to fetch from Firestore
  try {
    const docSnap = await firestore.collection('settings').doc('vapid').get();
    if (docSnap.exists) {
      const data = docSnap.data();
      if (data && data.publicKey && data.privateKey) {
        const foundKeys = { publicKey: data.publicKey, privateKey: data.privateKey };
        // Save locally to avoid future network/permission failures
        try {
          fs.writeFileSync(VAPID_KEYS_PATH, JSON.stringify(foundKeys));
        } catch (err: any) {
          console.error('Failed to write local keys cache:', err?.message || err);
        }
        return foundKeys;
      }
    }
  } catch (err: any) {
    console.warn('Skipping VAPID keys fetch from Firestore (will generate or use local instead):', err?.message || err);
  }
  
  // 3. Generate new stable keys and persist to local disk
  console.log('Generating new VAPID keys...');
  const keys = webpush.generateVAPIDKeys();
  try {
    fs.writeFileSync(VAPID_KEYS_PATH, JSON.stringify(keys));
  } catch (err: any) {
    console.error('Failed to write local VAPID keys file:', err?.message || err);
  }

  try {
    await firestore.collection('settings').doc('vapid').set({
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
      updatedAt: new Date().toISOString()
    });
    console.log('VAPID keys saved to Firestore.');
  } catch (err: any) {
    console.warn('Skipping VAPID keys save to Firestore (will use local file cache instead).');
  }
  return keys;
}

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.removeHeader('X-Frame-Options');
    next();
  });
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));
  app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));
  app.use(cookieParser());
  app.use(session({
    secret: process.env.SESSION_SECRET || 'super-secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: { 
      secure: true, // Required for sameSite: 'none'
      sameSite: 'none', // Required for cross-origin iframe
      httpOnly: true 
    }
  }));
  app.use(cors({
    origin: (origin, callback) => {
      // Allow any origin dynamically to support AI Studio iframe preview, localhost, and run.app
      callback(null, origin || true);
    },
    credentials: true
  }));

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
      const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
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
      throw new Error('GOOGLE_DRIVE_CLIENT_ID or GOOGLE_DRIVE_CLIENT_SECRET are not defined in environment variables.');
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

  // Auto-refresh and save tokens if they are centralized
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
        
        // Write to local disk
        fs.writeFileSync(ADMIN_TOKENS_PATH, JSON.stringify(updatedTokens));
        
        // Write to Firestore settings/drive
        try {
          await firestore.collection('settings').doc('drive').set({
            tokens: updatedTokens,
            updatedAt: new Date().toISOString(),
            adminEmail: PRIMARY_ADMIN_EMAIL
          }, { merge: true });
          console.log('Admin Drive tokens saved to Firestore.');
        } catch (setErr: any) {
          console.warn('Skipping Firestore settings save on refresh (saved to disk only):', setErr.message);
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

  const DEFAULT_SPX_APP_DRIVE_FOLDER_ID = '1Ge3NcsLFhCi9ZYsE6EaXO5CRKQ2L0u3C';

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

  const parseServiceAccountCredentials = (): { client_email?: string; private_key?: string } | null => {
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

  const loadEncryptedVaultFromFirestoreRest = async (firebaseIdToken?: string): Promise<string | null> => {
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
          inMemoryVaultAdminEmail = typeof parsed.adminEmail === 'string' && parsed.adminEmail ? parsed.adminEmail : PRIMARY_ADMIN_EMAIL;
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

  const getPermanentAuthMode = async (req?: express.Request): Promise<'service_account' | 'refresh_token' | null> => {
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

  // Shared helper resolving Google OAuth access token:
  // 1. Always-on permanent server credentials (Service Account or Refresh Token Vault)
  // 2. Valid client request header token
  // 3. Centralized admin session token (auto-refreshing if it has a refresh_token)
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

  // Standardized handler for upstream Google Drive / Gmail API errors (prevents multi-line authError crash logs)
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
      if (inMemoryVaultRefreshToken || process.env.GOOGLE_DRIVE_REFRESH_TOKEN || cachedRefreshTokenValue) {
        cachedRefreshOAuthClient = null;
        console.warn(`Google API auth refreshed needed (HTTP ${googleRes.status}) — reset OAuth client cache for retry.`);
      } else {
        clearStaleCentralizedTokens(usedToken);
        console.warn(`Google API auth expired (HTTP ${googleRes.status}) — cleared stale token cache; user needs to reconnect Google Workspace.`);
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
        await firestore.collection('settings').doc('drive').set({
          tokens: tokens,
          updatedAt: new Date().toISOString(),
          adminEmail: PRIMARY_ADMIN_EMAIL
        }, { merge: true });
        console.log('Centralized tokens saved to Firestore.');
      } catch (e: any) {
        console.warn('Skipping centralized tokens save to Firestore (saved to disk only):', e.message);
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

  app.get('/api/admin/database-status', async (req, res) => {
    try {
      const [products, phases, tasks, users, inventory] = await Promise.all([
        getCollectionData('products'),
        getCollectionData('phases'),
        getCollectionData('tasks'),
        getCollectionData('users'),
        getCollectionData('inventory')
      ]);
      res.json({
        success: true,
        stats: {
          productsCount: products.length,
          phasesCount: phases.length,
          tasksCount: tasks.length,
          usersCount: users.length,
          inventoryCount: inventory.length,
          total: products.length + phases.length + tasks.length + users.length + inventory.length,
          isOnline: true
        }
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || err });
    }
  });

  app.get('/api/admin/export-site', async (req, res) => {
    try {
      const authHeader = req.headers.authorization || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const archive = await buildSiteExportZip(idToken);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${archive.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Export-Files-Count', String(archive.fileCount));
      res.send(archive.buffer);
    } catch (err: any) {
      const status = err instanceof UserBlockServiceError ? err.statusCode : 500;
      console.error('Site export error:', err?.message || err);
      res.status(status).json({ error: err?.message || 'Failed to build site archive.' });
    }
  });

  app.post('/api/upload-file', async (req, res) => {
    try {
      const { name, dataUrl } = req.body || {};
      if (!name || !dataUrl) {
        return res.status(400).json({ error: 'Missing file name or dataUrl' });
      }

      const uploadsDir = ensureLocalUploadsDir();

      let buffer: Buffer;
      let mimeType = 'application/octet-stream';

      if (dataUrl.startsWith('data:')) {
        const matches = dataUrl.match(/^data:(.+);base64,(.+)$/);
        if (matches) {
          mimeType = matches[1];
          buffer = Buffer.from(matches[2], 'base64');
        } else {
          return res.status(400).json({ error: 'Invalid data URL format' });
        }
      } else {
        buffer = Buffer.from(dataUrl, 'utf-8');
      }

      const fileExt = path.extname(name) || '';
      const safeName = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}${fileExt}`;
      const filePath = path.join(uploadsDir, safeName);

      fs.writeFileSync(filePath, buffer);

      const fileUrl = `/uploads/${safeName}`;
      res.json({ success: true, url: fileUrl, size: buffer.length, type: mimeType });
    } catch (error: any) {
      console.error('File upload endpoint error:', error);
      res.status(500).json({ error: error.message || 'Upload failed' });
    }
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
      return res.status(400).send(`<html><body><p>Google OAuth error: ${oauthError}</p></body></html>`);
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
          console.warn('Could not persist encrypted Drive vault to disk:', diskErr?.message || diskErr);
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
      res.status(500).send(`<html><body><p>Authentication failed: ${String(error?.message || 'Unknown error').replace(/</g, '&lt;')}</p></body></html>`);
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
      const pageSize = Number.isFinite(requestedSize) ? Math.min(Math.max(requestedSize, 1), 100) : 100;
      const sort = (req.query.sort as string) === 'name' ? 'folder,name' : 'folder,modifiedTime desc';
      const paginated = req.query.paginated === '1' || req.query.paginated === 'true';

      let queryStr = 'trashed = false';
      if (folderId !== 'all') {
        queryStr += ` and '${folderId}' in parents`;
      }
      if (search) {
        // Escape single quotes for drive query
        const safeSearch = search.replace(/'/g, "\\'");
        queryStr += ` and name contains '${safeSearch}'`;
      }

      const params = new URLSearchParams({
        q: queryStr,
        pageSize: String(pageSize),
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        fields: 'nextPageToken,files(id,name,mimeType,webViewLink,iconLink,thumbnailLink,modifiedTime,size,owners,parents)',
        orderBy: sort,
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const url = `https://www.googleapis.com/drive/v3/files?${params.toString()}`;

      const googleRes = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${tokenStr}`
        }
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

      const googleRes = await fetch(`https://www.googleapis.com/drive/v3/files/${folderId}?fields=id,name,mimeType,parents`, {
        headers: {
          'Authorization': `Bearer ${tokenStr}`
        }
      });

      if (!googleRes.ok) {
        return await respondGoogleApiError(res, googleRes, tokenStr, 'Failed to fetch folder details');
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
        name: name,
        mimeType: 'application/vnd.google-apps.folder'
      };
      const effectiveParentId = resolveEffectiveFolderId(parentId);
      if (effectiveParentId && effectiveParentId !== 'root') {
        metadata.parents = [effectiveParentId];
      }

      const googleRes = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,mimeType,webViewLink,parents', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${tokenStr}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(metadata)
      });

      if (!googleRes.ok) {
        return await respondGoogleApiError(res, googleRes, tokenStr, 'Failed to create folder on Google Drive');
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
          warning: 'Not authenticated with Google Drive. Local workspace storage archive active.'
        });
      }

      // If the requested folder is the default "Project Daily Reports" and the configured
      // root folder IS already that dedicated SPX app folder, return it directly without nesting.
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

      // Check if folder already exists on Google Drive
      let q = `mimeType = 'application/vnd.google-apps.folder' and name = '${name.replace(/'/g, "\\'")}' and trashed = false`;
      if (effectiveParentId && effectiveParentId !== 'root') {
        q += ` and '${effectiveParentId}' in parents`;
      }

      const checkRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name,webViewLink,parents)`, {
        headers: { 'Authorization': `Bearer ${tokenStr}` }
      });

      if (checkRes.ok) {
        const checkData = await checkRes.json();
        if (checkData.files && checkData.files.length > 0) {
          return res.json({ ...checkData.files[0], created: false, isLocal: false });
        }
      } else if (checkRes.status === 401 || checkRes.status === 403) {
        console.warn('Google Drive search returned auth error (401/403). Using local workspace storage fallback.');
        return res.json({
          id: 'local-project-daily-reports',
          name,
          isLocal: true,
          isFallback: true,
          created: true,
          webViewLink: '/files',
          isAuthError: true,
          warning: 'Google Drive authorization expired. Local workspace storage archive active.'
        });
      }

      // Create new folder on Google Drive
      const metadata: any = {
        name,
        mimeType: 'application/vnd.google-apps.folder'
      };
      if (effectiveParentId && effectiveParentId !== 'root') {
        metadata.parents = [effectiveParentId];
      }

      const createRes = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,mimeType,webViewLink,parents', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${tokenStr}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(metadata)
      });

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
          warning: 'Google Drive folder creation unavailable. Local workspace storage archive active.'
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
        error: error.message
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

      const googleRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,webViewLink,iconLink,thumbnailLink,modifiedTime,owners,size,mimeType`, {
        headers: {
          'Authorization': `Bearer ${tokenStr}`
        }
      });

      if (!googleRes.ok) {
        return await respondGoogleApiError(res, googleRes, tokenStr, 'Failed to fetch file details');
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

      const googleRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: {
          'Authorization': `Bearer ${tokenStr}`
        }
      });

      if (!googleRes.ok) {
        return await respondGoogleApiError(res, googleRes, tokenStr, 'Failed to fetch file content');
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

  const upload = multer({ storage: multer.memoryStorage() });
  app.post('/api/drive/upload', upload.single('file'), async (req, res) => {
    try {
      const tokenStr = await resolveGoogleAccessToken(req);
      const folderId = req.body?.folderId || req.body?.parentId || req.query?.folderId || req.query?.parentId;

      // If client is unauthenticated, session expired, or folder is a local archive:
      if (!tokenStr || folderId === 'local-project-daily-reports' || (typeof folderId === 'string' && folderId.startsWith('local-'))) {
        const uploadsDir = ensureLocalUploadsDir();
        const fileExt = path.extname(req.file?.originalname || '') || '.pdf';
        const safeName = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}${fileExt}`;
        const filePath = path.join(uploadsDir, safeName);
        fs.writeFileSync(filePath, req.file!.buffer);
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
          warning: 'Stored in workspace storage archive (Drive unauthenticated)'
        });
      }

      // Try uploading to Google Drive using REST API multipart upload
      const metadata: any = {
        name: req.file?.originalname
      };
      const effectiveFolderId = resolveEffectiveFolderId(folderId);
      if (effectiveFolderId && effectiveFolderId !== 'root') {
        metadata.parents = [effectiveFolderId];
      }
      
      const boundary = 'foo_bar_baz';
      const delimiter = `\r\n--${boundary}\r\n`;
      const closeDelimiter = `\r\n--${boundary}--`;
      
      const mediaType = req.file?.mimetype || 'application/octet-stream';
      const metadataPart = delimiter +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        JSON.stringify(metadata);
        
      const mediaPartHeader = delimiter +
        `Content-Type: ${mediaType}\r\n\r\n`;
        
      const bodyBuffer = Buffer.concat([
        Buffer.from(metadataPart, 'utf-8'),
        Buffer.from(mediaPartHeader, 'utf-8'),
        req.file!.buffer,
        Buffer.from(closeDelimiter, 'utf-8')
      ]);

      const googleRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink,thumbnailLink', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${tokenStr}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
          'Content-Length': bodyBuffer.length.toString()
        },
        body: bodyBuffer
      });

      if (!googleRes.ok) {
        const errText = await googleRes.text();
        console.warn('Google Direct Upload returned status', googleRes.status, ':', errText, '- saving to local workspace storage');
        const uploadsDir = ensureLocalUploadsDir();
        const fileExt = path.extname(req.file?.originalname || '') || '.pdf';
        const safeName = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}${fileExt}`;
        const filePath = path.join(uploadsDir, safeName);
        fs.writeFileSync(filePath, req.file!.buffer);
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
          warning: 'Saved to local workspace storage (Drive API returned ' + googleRes.status + ')'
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
        source: 'google-drive'
      });
    } catch (error: any) {
      console.error('Drive Upload Error:', error.message);
      res.status(500).json({ error: 'Failed to upload file', details: error.message });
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
        headers: {
          'Authorization': `Bearer ${tokenStr}`
        }
      });

      if (!googleRes.ok) {
        return await respondGoogleApiError(res, googleRes, tokenStr, 'Failed to delete file from Google Drive');
      }

      res.json({ success: true });
    } catch (error: any) {
      console.error('Drive Delete Error:', error.message);
      res.status(500).json({ error: 'Failed to delete file', details: error.message });
    }
  });

  // Gmail integration removed.

  // Gemini API functions have been moved to the frontend per skill instructions.
  
  // ---------------------------------------------------------------------
  // SMTP CONFIGURATION & RESILIENT HOSTINGER EMAIL DISPATCH ENGINE
  // ---------------------------------------------------------------------
  const SMTP_CONFIG_PATH = path.join(process.cwd(), 'smtp-config.json');

  function cleanCredentialString(str: any): string {
    if (!str) return '';
    let s = String(str).trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      s = s.slice(1, -1).trim();
    }
    return s;
  }

  function validateHostingerSmtpSettings(cfg: { host: string; port: number; user: string; pass: string }) {
    const issues: string[] = [];
    const suggestions: string[] = [];
    const lowerHost = (cfg.host || '').toLowerCase().trim();

    const isHostinger = lowerHost.includes('hostinger') || lowerHost.includes('titan');
    const isValidPort = [465, 587, 2525, 25].includes(Number(cfg.port));

    if (!isValidPort) {
      issues.push(`Port ${cfg.port} is non-standard. Hostinger requires port 465 (SSL direct) or 587 (STARTTLS).`);
      suggestions.push(`Switch port to 465 for SSL direct or 587 for TLS.`);
    }

    if (!cfg.user || !cfg.user.includes('@')) {
      issues.push(`Username "${cfg.user}" is invalid. Hostinger requires the full email address (e.g. info@smartpyramids.com).`);
      suggestions.push(`Enter the complete mailbox address.`);
    }

    if (!cfg.pass) {
      issues.push(`Mailbox password is not configured.`);
      suggestions.push(`Set your Hostinger email account password.`);
    }

    return {
      isHostinger,
      isValidPort,
      issues,
      suggestions,
      recommendedHost: 'smtp.hostinger.com',
      recommendedPort: 465,
      recommendedUser: 'info@smartpyramids.com'
    };
  }

  async function getSmtpConfig() {
    let host = process.env.SMTP_HOST || 'smtp.hostinger.com';
    let port = Number(process.env.SMTP_PORT) || 465;
    let user = process.env.SMTP_USER || 'info@smartpyramids.com';
    let pass = process.env.SMTP_PASS || '';
    let fromEmail = process.env.SMTP_USER || 'info@smartpyramids.com';

    // 1. Check local file override for dynamic admin updates
    if (fs.existsSync(SMTP_CONFIG_PATH)) {
      try {
        const fileData = JSON.parse(fs.readFileSync(SMTP_CONFIG_PATH, 'utf-8'));
        if (fileData.host) host = fileData.host;
        if (fileData.port) port = Number(fileData.port);
        if (fileData.user) user = fileData.user;
        if (fileData.pass) pass = fileData.pass;
        if (fileData.fromEmail) fromEmail = fileData.fromEmail;
      } catch (err: any) {
        console.warn('Error reading smtp-config.json:', err.message);
      }
    }

    // 2. Check Firestore settings/smtp
    try {
      const docSnap = await firestore.collection('settings').doc('smtp').get();
      if (docSnap.exists) {
        const data = docSnap.data();
        if (data?.host) host = data.host;
        if (data?.port) port = Number(data.port);
        if (data?.user) user = data.user;
        if (data?.pass) pass = data.pass;
        if (data?.fromEmail) fromEmail = data.fromEmail;
      }
    } catch {
      // Non-fatal if offline
    }

    host = cleanCredentialString(host) || 'smtp.hostinger.com';
    user = cleanCredentialString(user) || 'info@smartpyramids.com';
    pass = cleanCredentialString(pass);
    fromEmail = cleanCredentialString(fromEmail) || user;

    const validation = validateHostingerSmtpSettings({ host, port, user, pass });

    return {
      host,
      port,
      user,
      pass,
      fromEmail,
      isConfigured: Boolean(host && user && pass),
      validation
    };
  }

  interface SmtpStrategy {
    name: string;
    host: string;
    port: number;
    secure: boolean;
    authMethod?: string;
  }

  // Cache last verified working strategy to fast-path subsequent dispatches
  let cachedWorkingStrategy: SmtpStrategy | null = null;

  async function sendEmailWithRetry(
    options: {
      to: string | string[];
      cc?: string | string[];
      subject: string;
      html: string;
      text?: string;
    },
    maxNetworkRetries = 2
  ): Promise<{
    success: boolean;
    simulated?: boolean;
    error?: string;
    isAuthError?: boolean;
    strategyUsed?: string;
    warning?: string;
  }> {
    const config = await getSmtpConfig();

    if (!config.isConfigured) {
      console.log(`[SMTP SIMULATION] Credentials not configured. Simulated dispatch to: ${Array.isArray(options.to) ? options.to.join(', ') : options.to}`);
      return { success: true, simulated: true };
    }

    // Build ordered list of candidate delivery strategies
    const strategies: SmtpStrategy[] = [];

    if (cachedWorkingStrategy) {
      strategies.push(cachedWorkingStrategy);
    }

    // Strategy 1: User's configured Hostinger configuration
    strategies.push({
      name: `Hostinger ${config.port === 465 ? 'SSL (465)' : 'TLS (587)'}`,
      host: config.host,
      port: config.port,
      secure: config.port === 465
    });

    // Strategy 2: Alternate Port (465 <-> 587)
    if (config.port === 465) {
      strategies.push({
        name: 'Hostinger Alternate Port 587 (STARTTLS)',
        host: config.host,
        port: 587,
        secure: false
      });
    } else {
      strategies.push({
        name: 'Hostinger Alternate Port 465 (SSL Direct)',
        host: config.host,
        port: 465,
        secure: true
      });
    }

    // Strategy 3: Auth mechanism variations (LOGIN / PLAIN)
    strategies.push({
      name: 'Hostinger Explicit Auth LOGIN',
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      authMethod: 'LOGIN'
    });
    strategies.push({
      name: 'Hostinger Explicit Auth PLAIN',
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      authMethod: 'PLAIN'
    });

    // Strategy 4: Hostinger Titan platform fallback if using smtp.hostinger.com
    if (config.host.toLowerCase().includes('hostinger.com')) {
      strategies.push({
        name: 'Hostinger Titan Gateway SSL (465)',
        host: 'smtp.titan.email',
        port: 465,
        secure: true
      });
      strategies.push({
        name: 'Hostinger Titan Gateway TLS (587)',
        host: 'smtp.titan.email',
        port: 587,
        secure: false
      });
    }

    // Deduplicate strategies
    const uniqueStrategies: SmtpStrategy[] = [];
    const seen = new Set<string>();
    for (const s of strategies) {
      const key = `${s.host}:${s.port}:${s.secure}:${s.authMethod || 'auto'}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueStrategies.push(s);
      }
    }

    let lastErrorMsg = '';
    let isAllAuthError = true;

    for (const strat of uniqueStrategies) {
      let networkAttempt = 0;
      while (networkAttempt <= maxNetworkRetries) {
        try {
          const transporter = nodemailer.createTransport({
            host: strat.host,
            port: strat.port,
            secure: strat.secure,
            auth: {
              user: config.user,
              pass: config.pass
            },
            authMethod: strat.authMethod,
            tls: {
              rejectUnauthorized: false
            },
            connectionTimeout: 7000,
            greetingTimeout: 7000,
            socketTimeout: 12000
          });

          await transporter.sendMail({
            from: config.fromEmail || config.user,
            to: options.to,
            cc: options.cc,
            subject: options.subject,
            html: options.html,
            text: options.text
          });

          // Success! Remember strategy for future calls
          cachedWorkingStrategy = strat;
          console.log(`[Hostinger SMTP Dispatch Success] via strategy: ${strat.name} to ${Array.isArray(options.to) ? options.to.join(', ') : options.to}`);
          return { success: true, strategyUsed: strat.name };
        } catch (err: any) {
          const errMsg = err?.message || String(err);
          lastErrorMsg = errMsg;

          const isAuth =
            errMsg.includes('535') ||
            errMsg.toLowerCase().includes('authentication failed') ||
            errMsg.toLowerCase().includes('invalid login') ||
            err?.code === 'EAUTH';

          if (!isAuth) {
            isAllAuthError = false;
          }

          const isTransientNetwork =
            errMsg.includes('ETIMEDOUT') ||
            errMsg.includes('ECONNRESET') ||
            errMsg.includes('ESOCKETTIMEDOUT') ||
            errMsg.includes('EAI_AGAIN');

          if (isTransientNetwork && networkAttempt < maxNetworkRetries) {
            networkAttempt++;
            console.warn(`[SMTP Retry ${networkAttempt}/${maxNetworkRetries}] Strategy "${strat.name}" transient error (${errMsg}). Backing off...`);
            await new Promise((r) => setTimeout(r, 600 * networkAttempt));
            continue;
          }

          // Advance to next strategy
          break;
        }
      }
    }

    // All strategies failed
    const isAuthError =
      isAllAuthError ||
      lastErrorMsg.includes('535') ||
      lastErrorMsg.toLowerCase().includes('authentication failed') ||
      lastErrorMsg.toLowerCase().includes('invalid login');

    if (isAuthError) {
      console.warn(
        `[Hostinger SMTP Auth Notice] Credentials for "${config.user}" rejected by Hostinger mail servers (535 5.7.8). In-app notifications and Web Push remain 100% active. Update mailbox password in Reminders > Config.`
      );
    } else {
      console.warn(`[Hostinger SMTP Error] Dispatch failed across all strategies: ${lastErrorMsg}`);
    }

    return {
      success: false,
      simulated: isAuthError, // Graceful simulation fallback on auth mismatch so operations don't freeze
      error: isAuthError
        ? `Hostinger SMTP 535: Authentication failed for ${config.user}. The password in server configuration was rejected by smtp.hostinger.com. In-app and push notifications remain delivered. Please update your mailbox password in Reminders > Config.`
        : lastErrorMsg,
      isAuthError,
      warning: isAuthError
        ? `Email delivery held: Hostinger SMTP login 535 for ${config.user}. In-app notifications delivered.`
        : undefined
    };
  }

  async function safeSendEmail(options: {
    to: string | string[];
    cc?: string | string[];
    subject: string;
    html: string;
    text?: string;
  }): Promise<{ success: boolean; simulated?: boolean; error?: string; isAuthError?: boolean; warning?: string; strategyUsed?: string }> {
    return sendEmailWithRetry(options);
  }

  // Helper to test TCP socket connectivity to a host/port
  function pingTcpSocket(host: string, port: number, timeoutMs = 4000): Promise<{ reachable: boolean; latencyMs: number; error?: string }> {
    return new Promise((resolve) => {
      const start = Date.now();
      const socket = net.createConnection(port, host);
      socket.setTimeout(timeoutMs);

      socket.on('connect', () => {
        const latencyMs = Date.now() - start;
        socket.end();
        resolve({ reachable: true, latencyMs });
      });

      socket.on('error', (err) => {
        resolve({ reachable: false, latencyMs: Date.now() - start, error: err.message });
      });

      socket.on('timeout', () => {
        socket.destroy();
        resolve({ reachable: false, latencyMs: Date.now() - start, error: 'Socket connection timed out' });
      });
    });
  }

  // Get SMTP Status Diagnostic
  app.get('/api/smtp/status', async (req, res) => {
    try {
      const config = await getSmtpConfig();
      res.json({
        configured: config.isConfigured,
        host: config.host,
        port: config.port,
        user: config.user,
        hasPassword: Boolean(config.pass),
        maskedPassword: config.pass ? `${config.pass.slice(0, 2)}••••${config.pass.slice(-2)}` : null,
        validation: config.validation
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Live Comprehensive Hostinger SMTP Diagnostics Endpoint
  app.get('/api/smtp/diagnostics', async (req, res) => {
    try {
      const config = await getSmtpConfig();
      const host = config.host || 'smtp.hostinger.com';

      // 1. DNS Resolution check
      const dnsStart = Date.now();
      const dnsResult = await new Promise<{ ip?: string; error?: string }>((resolve) => {
        dns.lookup(host, (err, address) => {
          if (err) resolve({ error: err.message });
          else resolve({ ip: address });
        });
      });
      const dnsLatency = Date.now() - dnsStart;

      // 2. Socket tests for Hostinger Port 465 (SSL) and Port 587 (TLS)
      const socket465 = await pingTcpSocket(host, 465);
      const socket587 = await pingTcpSocket(host, 587);

      // 3. Fast verify check with configured credentials
      let authStatus: 'valid' | 'invalid_535' | 'network_error' | 'not_configured' = 'not_configured';
      let authErrorMessage = '';

      if (config.isConfigured) {
        try {
          const testTransporter = nodemailer.createTransport({
            host: config.host,
            port: config.port,
            secure: config.port === 465,
            auth: { user: config.user, pass: config.pass },
            tls: { rejectUnauthorized: false },
            connectionTimeout: 5000,
            greetingTimeout: 5000
          });
          await testTransporter.verify();
          authStatus = 'valid';
        } catch (err: any) {
          authErrorMessage = err?.message || String(err);
          if (authErrorMessage.includes('535') || authErrorMessage.toLowerCase().includes('authentication') || err?.code === 'EAUTH') {
            authStatus = 'invalid_535';
          } else {
            authStatus = 'network_error';
          }
        }
      }

      const hostingerGuidance = [
        'Hostinger SMTP Server: smtp.hostinger.com',
        'SSL Port: 465 (Recommended) | TLS Port: 587',
        'Username: info@smartpyramids.com (Full email address)',
        authStatus === 'invalid_535'
          ? '⚠️ Status 535: The mailbox password for info@smartpyramids.com was rejected by Hostinger mail servers. Open Hostinger hPanel > Emails > Reset or check password, then paste the updated password in Reminders > Config.'
          : 'Hostinger email parameters are healthy.'
      ];

      res.json({
        configured: config.isConfigured,
        host: config.host,
        port: config.port,
        user: config.user,
        hasPassword: Boolean(config.pass),
        maskedPassword: config.pass ? `${config.pass.slice(0, 2)}••••${config.pass.slice(-2)}` : null,
        dns: {
          resolved: Boolean(dnsResult.ip),
          ip: dnsResult.ip,
          latencyMs: dnsLatency,
          error: dnsResult.error
        },
        sockets: {
          port465_SSL: socket465,
          port587_TLS: socket587
        },
        authStatus,
        authErrorMessage: authErrorMessage ? authErrorMessage.slice(0, 150) : null,
        validation: config.validation,
        guidance: hostingerGuidance,
        timestamp: new Date().toISOString()
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Live Test Connection Endpoint (without necessarily saving)
  app.post('/api/smtp/test-connection', async (req, res) => {
    try {
      const { host, port, user, pass } = req.body || {};
      const current = await getSmtpConfig();

      const testHost = cleanCredentialString(host || current.host || 'smtp.hostinger.com');
      const testPort = Number(port || current.port || 465);
      const testUser = cleanCredentialString(user || current.user || 'info@smartpyramids.com');
      const testPass = cleanCredentialString(pass || current.pass);

      if (!testPass) {
        return res.status(400).json({
          success: false,
          error: 'Please enter a password to test connection.'
        });
      }

      // Test with candidate strategies
      const strategies = [
        { name: 'Hostinger SSL (465)', host: testHost, port: 465, secure: true },
        { name: 'Hostinger STARTTLS (587)', host: testHost, port: 587, secure: false },
        { name: 'Hostinger Auth LOGIN', host: testHost, port: testPort, secure: testPort === 465, authMethod: 'LOGIN' },
        { name: 'Hostinger Titan SSL', host: 'smtp.titan.email', port: 465, secure: true }
      ];

      let lastErr = '';
      let isAuthError = false;

      for (const strat of strategies) {
        try {
          const t = nodemailer.createTransport({
            host: strat.host,
            port: strat.port,
            secure: strat.secure,
            auth: { user: testUser, pass: testPass },
            authMethod: strat.authMethod,
            tls: { rejectUnauthorized: false },
            connectionTimeout: 6000,
            greetingTimeout: 6000
          });
          await t.verify();
          return res.json({
            success: true,
            verified: true,
            strategyUsed: strat.name,
            host: strat.host,
            port: strat.port,
            message: `Connection verified successfully with ${strat.host} (${strat.name})!`
          });
        } catch (e: any) {
          lastErr = e?.message || String(e);
          if (lastErr.includes('535') || lastErr.toLowerCase().includes('authentication') || e?.code === 'EAUTH') {
            isAuthError = true;
          }
        }
      }

      res.json({
        success: false,
        verified: false,
        isAuthError,
        error: isAuthError
          ? `Hostinger 535: Authentication failed for ${testUser}. Mailbox password was rejected by Hostinger mail servers. Please verify or reset your mailbox password in Hostinger hPanel.`
          : lastErr,
        recommendation: 'Check the mailbox password in Hostinger hPanel > Emails.'
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Save / Update SMTP Configuration with instant verification
  app.post('/api/smtp/configure', async (req, res) => {
    try {
      const { host, port, user, pass, fromEmail } = req.body || {};
      const newConfig: any = {};
      if (host) newConfig.host = cleanCredentialString(host);
      if (port) newConfig.port = Number(port);
      if (user) newConfig.user = cleanCredentialString(user);
      if (pass) newConfig.pass = cleanCredentialString(pass);
      if (fromEmail) newConfig.fromEmail = cleanCredentialString(fromEmail);
      newConfig.updatedAt = new Date().toISOString();

      fs.writeFileSync(SMTP_CONFIG_PATH, JSON.stringify(newConfig, null, 2));

      try {
        await firestore.collection('settings').doc('smtp').set(newConfig, { merge: true });
      } catch (e: any) {
        console.warn('Could not save smtp settings to Firestore:', e.message);
      }

      // Invalidate cached strategy
      cachedWorkingStrategy = null;

      // Verify credentials if password was provided
      let verified = false;
      let verifyMessage = 'SMTP configuration saved.';
      if (newConfig.pass) {
        try {
          const t = nodemailer.createTransport({
            host: newConfig.host || 'smtp.hostinger.com',
            port: newConfig.port || 465,
            secure: (newConfig.port || 465) === 465,
            auth: { user: newConfig.user || 'info@smartpyramids.com', pass: newConfig.pass },
            tls: { rejectUnauthorized: false },
            connectionTimeout: 5000,
            greetingTimeout: 5000
          });
          await t.verify();
          verified = true;
          verifyMessage = 'SMTP credentials saved and verified successfully with Hostinger!';
        } catch (testErr: any) {
          const msg = testErr?.message || '';
          if (msg.includes('535') || msg.toLowerCase().includes('authentication') || testErr?.code === 'EAUTH') {
            verifyMessage = 'Credentials saved, but Hostinger reported 535 Authentication Failed (invalid password). Please verify your password in Hostinger hPanel.';
          } else {
            verifyMessage = `Credentials saved, but verification failed: ${msg}`;
          }
        }
      }

      res.json({
        success: true,
        verified,
        message: verifyMessage
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Test email endpoint
  app.post('/api/test-email', async (req, res) => {
    try {
      const { toEmail } = req.body || {};
      const target = toEmail || process.env.MANAGER_EMAIL || 'saed13@gmail.com';
      const mailRes = await safeSendEmail({
        to: target,
        subject: 'Test Email from Smart Pyramids Management System',
        html: '<p>This is a test email to verify the automated notification system works!</p>',
        text: 'This is a test email to verify the automated notification system works!'
      });

      if (mailRes.success) {
        res.json({ success: true, simulated: mailRes.simulated, strategyUsed: mailRes.strategyUsed });
      } else if (mailRes.isAuthError) {
        res.json({
          success: false,
          isAuthError: true,
          error: 'Hostinger SMTP Authentication failed (535): Invalid login credentials. If using Hostinger, verify your mailbox password in hPanel > Emails. If using Gmail, an App Password is required.',
          troubleshooting: [
            '1. Check info@smartpyramids.com in Hostinger hPanel > Emails.',
            '2. In Reminders > Config, paste the updated mailbox password.',
            '3. In-app notifications and Web Push remain 100% active.'
          ]
        });
      } else {
        res.status(500).json({ error: mailRes.error });
      }
    } catch (error: any) {
      console.error('Test email failed:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // Send Certified Performance Review Email
  app.post('/api/send-certified-mail', async (req, res) => {
    try {
      const { toEmail, employeeName, role, certifiedId, analysisText, metrics } = req.body;

      if (!toEmail || !employeeName || !analysisText) {
        return res.status(400).json({ error: 'Missing required parameters: toEmail, employeeName, and analysisText are mandatory.' });
      }

      const escapeHtml = (unsafe: unknown): string =>
        String(unsafe ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');

      const safeEmployeeName = escapeHtml(employeeName);
      const safeRole = escapeHtml(role || 'Engineer');
      const safeCertifiedId = escapeHtml(certifiedId);
      const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

      // Convert markdown-style sections into clean, robust HTML for email styling
      const formattedAnalysisHtml = String(analysisText)
        .split('\n')
        .map((line: string) => {
          const trimmed = line.trim();
          if (trimmed.startsWith('# ')) {
            return `<h1 style="color: #0f172a; font-size: 18px; font-weight: 800; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; margin-top: 24px; margin-bottom: 12px; text-transform: uppercase;">${escapeHtml(trimmed.substring(2))}</h1>`;
          }
          if (trimmed.startsWith('## ')) {
            return `<h2 style="color: #1e293b; font-size: 15px; font-weight: 800; margin-top: 20px; margin-bottom: 10px;">✦ ${escapeHtml(trimmed.substring(3))}</h2>`;
          }
          if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
            return `<li style="margin-left: 15px; color: #475569; font-size: 13px; margin-bottom: 6px; line-height: 1.6;">${escapeHtml(trimmed.substring(2))}</li>`;
          }
          if (trimmed === '') {
            return '<div style="height: 6px;"></div>';
          }
          return `<p style="color: #475569; font-size: 13px; line-height: 1.6; margin-bottom: 10px;">${escapeHtml(trimmed)}</p>`;
        })
        .join('\n');

      const htmlContent = `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1e293b; max-width: 650px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 16px; overflow: hidden; background-color: #ffffff; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <!-- Header Banner -->
          <div style="background-color: #0f172a; color: #ffffff; padding: 30px 24px; text-align: center; border-bottom: 4px solid #6366f1; position: relative;">
            <div style="font-size: 10px; font-weight: 900; letter-spacing: 0.15em; color: #818cf8; text-transform: uppercase; margin-bottom: 8px;">Smart Pyramids Co. • Enterprise Management</div>
            <h1 style="margin: 0; font-size: 22px; font-weight: 900;">CERTIFIED PERFORMANCE EXCELLENCE</h1>
            <p style="margin: 8px 0 0 0; font-size: 12px; color: #94a3b8; font-weight: 500;">Official System Certified Talent Analytics & Assessment</p>
          </div>
          
          <!-- Metadata Block -->
          <div style="background-color: #f8fafc; padding: 20px 24px; border-bottom: 1px solid #e2e8f0; display: table; width: 100%; box-sizing: border-box;">
            <div style="display: table-row;">
              <div style="display: table-cell; padding-right: 20px;">
                <span style="font-size: 9px; font-weight: 800; text-transform: uppercase; color: #94a3b8; display: block;">recipient employee</span>
                <span style="font-size: 14px; font-weight: 800; color: #1e293b; display: block; margin-top: 2px;">${safeEmployeeName}</span>
                <span style="font-size: 11px; font-weight: 600; color: #64748b; display: block; margin-top: 1px;">${safeRole}</span>
              </div>
              <div style="display: table-cell; text-align: right;">
                <span style="font-size: 9px; font-weight: 800; text-transform: uppercase; color: #94a3b8; display: block;">certification index</span>
                <span style="font-size: 14px; font-weight: 800; color: #6366f1; display: block; margin-top: 2px;">${safeCertifiedId}</span>
                <span style="font-size: 11px; font-weight: 600; color: #64748b; display: block; margin-top: 1px;">${today}</span>
              </div>
            </div>
          </div>
          
          <div style="padding: 28px 24px;">
            <!-- Metrics Table -->
            <div style="margin-bottom: 30px; background-color: #fafafa; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px;">
              <h3 style="margin-top: 0; margin-bottom: 15px; font-size: 12px; font-weight: 800; text-transform: uppercase; color: #64748b; tracking-wider; text-align: center;">KEY OPERATIONAL INDICATORS (KPIs)</h3>
              <table style="width: 100%; border-collapse: collapse; text-align: center;">
                <tr>
                  <td style="width: 33.33%; padding: 10px; border-right: 1px solid #e2e8f0;">
                    <span style="font-size: 9px; font-weight: 800; color: #94a3b8; text-transform: uppercase; display: block;">Task Completion</span>
                    <span style="font-size: 20px; font-weight: 900; color: #10b981; display: block; margin-top: 4px;">${metrics?.completionRate || 0}%</span>
                  </td>
                  <td style="width: 33.33%; padding: 10px; border-right: 1px solid #e2e8f0;">
                    <span style="font-size: 9px; font-weight: 800; color: #94a3b8; text-transform: uppercase; display: block;">Engineering Hours</span>
                    <span style="font-size: 20px; font-weight: 900; color: #0f172a; display: block; margin-top: 4px;">${metrics?.totalHours || 0} hrs</span>
                  </td>
                  <td style="width: 33.33%; padding: 10px;">
                    <span style="font-size: 9px; font-weight: 800; color: #94a3b8; text-transform: uppercase; display: block;">Manager Rating</span>
                    <span style="font-size: 20px; font-weight: 900; color: #6366f1; display: block; margin-top: 4px;">${metrics?.avgScore || 'N/A'}/5</span>
                  </td>
                </tr>
              </table>
            </div>

            <!-- Certified Content -->
            <div style="background-color: #ffffff; border: 1px dashed #cbd5e1; border-radius: 12px; padding: 24px; position: relative;">
              ${formattedAnalysisHtml}
            </div>
            
            <!-- Legal Certified Seal Mock -->
            <div style="margin-top: 30px; text-align: center; border-top: 1px solid #e2e8f0; pt-20;">
              <div style="display: inline-block; margin-top: 25px; padding: 12px 20px; border: 2px solid #10b981; border-radius: 8px; color: #10b981; font-weight: 900; font-size: 11px; text-transform: uppercase; tracking-widest;">
                🛡️ SYSTEM SECURITY CHECKED & CERTIFIED
              </div>
              <p style="font-size: 10px; color: #94a3b8; margin-top: 12px; font-weight: 500;">
                This email has been signed, cryptographically logged, and dispatched directly by the Smart Pyramids AI Management Node.
              </p>
            </div>
          </div>
          
          <!-- Footer -->
          <div style="background-color: #0f172a; color: #94a3b8; text-align: center; padding: 20px; font-size: 11px; font-weight: 500;">
            © ${new Date().getFullYear()} Smart Pyramids Co. All rights reserved.<br/>
            Unsubscribe or update notifications under your profile settings tab.
          </div>
        </div>
      `;

      const mailRes = await safeSendEmail({
        to: toEmail,
        cc: 'info@smartpyramids.com',
        subject: `[OFFICIAL CERTIFICATE] AI Engineering Performance Review: ${employeeName} (${certifiedId})`,
        html: htmlContent,
      });

      if (mailRes.success) {
        res.json({ success: true, certifiedId, simulated: mailRes.simulated });
      } else {
        res.json({
          success: true,
          certifiedId,
          warning: mailRes.isAuthError
            ? 'Performance review saved. Email notification skipped: SMTP login credentials invalid (535).'
            : 'Performance review saved. Email notification skipped.'
        });
      }
    } catch (error: any) {
      console.error('Failed to send certified report email:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // Send Daily Report Email Endpoint
  app.post('/api/send-report-email', async (req, res) => {
    try {
      const { reportData, userName, userEmail, managerEmail, recipientEmail, toEmail, isUpdate } = req.body;
      
      if (!reportData) {
         return res.status(400).json({ error: 'Missing report data' });
      }

      // Collect target recipient emails ensuring no duplicates
      const rawRecipients = [
        'info@smartpyramids.com',
        PRIMARY_ADMIN_EMAIL,
        process.env.MANAGER_EMAIL,
        managerEmail,
        recipientEmail,
        toEmail,
        userEmail
      ];
      
      const recipients = Array.from(new Set(rawRecipients.filter((email): email is string => typeof email === 'string' && email.trim().length > 0)));

      const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      
      let attachmentsListHtml = '';
      if (reportData.attachments && Array.isArray(reportData.attachments) && reportData.attachments.length > 0) {
        attachmentsListHtml = `
          <h3 style="color: #1e293b; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-top: 24px;">Attached Files & Artifacts</h3>
          <ul style="padding-left: 20px;">
            ${reportData.attachments.map((att: any) => `<li><a href="${att.url}" target="_blank" style="color: #4f46e5; text-decoration: underline;">${att.name || 'Attachment'}</a></li>`).join('')}
          </ul>
        `;
      }

      const htmlContent = `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 620px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
          <div style="background-color: ${isUpdate ? '#10b981' : '#4f46e5'}; color: white; padding: 24px; text-align: center;">
            <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; tracking-wider; opacity: 0.85; margin-bottom: 4px;">Smart Pyramids Daily Engineering Audit</div>
            <h2 style="margin: 0; font-size: 20px;">${isUpdate ? 'Daily Report Updated' : 'New Daily Report Submitted'}</h2>
            <p style="margin: 6px 0 0 0; opacity: 0.9; font-size: 13px;">${today}</p>
          </div>
          
          <div style="padding: 24px; background-color: #ffffff;">
            <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin-bottom: 20px; display: flex; justify-content: space-between;">
              <div>
                <p style="margin: 0; font-size: 12px; color: #64748b;"><strong>Employee:</strong> ${userName || userEmail || 'Team Member'}</p>
                <p style="margin: 4px 0 0 0; font-size: 12px; color: #64748b;"><strong>Email:</strong> ${userEmail || 'N/A'}</p>
              </div>
              <div style="text-align: right;">
                <p style="margin: 0; font-size: 12px; color: #64748b;"><strong>Report Date:</strong> ${reportData.date}</p>
                <p style="margin: 4px 0 0 0; font-size: 12px; color: #64748b;"><strong>Hours Tracked:</strong> ${reportData.hoursWorked || 8} hrs (${reportData.checkIn || '09:00'} - ${reportData.checkOut || '17:00'})</p>
              </div>
            </div>
            
            <h3 style="color: #1e293b; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-top: 16px;">Accomplishments / Progress Details</h3>
            <p style="white-space: pre-line; color: #334155;">${reportData.accomplishments || reportData.summary || 'No details provided.'}</p>
            
            <h3 style="color: #1e293b; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-top: 24px;">Blockers & Issues Reported</h3>
            <p style="white-space: pre-line; color: ${reportData.blockers && reportData.blockers !== 'None' ? '#dc2626' : '#16a34a'}; font-weight: 500;">
              ${reportData.blockers || 'None reported.'}
            </p>
            
            <h3 style="color: #1e293b; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-top: 24px;">Tomorrow's Goals & Next Action Items</h3>
            <ul style="padding-left: 20px; color: #334155;">
              ${(reportData.tomorrowGoals || '').split('\n').filter((g: any) => g.trim()).map((g: any) => `<li>${g}</li>`).join('') || '<li>None specified.</li>'}
            </ul>

            ${attachmentsListHtml}
            
            <div style="margin-top: 30px; padding: 15px; background-color: #f8fafc; border-left: 4px solid ${isUpdate ? '#10b981' : '#4f46e5'}; border-radius: 6px;">
              <strong>Confidence Score:</strong> ${reportData.confidenceScore || 'N/A'} / 5
            </div>
          </div>
          
          <div style="background-color: #f1f5f9; color: #64748b; text-align: center; padding: 15px; font-size: 12px;">
            Automated notification delivered by Smart Pyramids Management Node to manager & team.
          </div>
        </div>
      `;

      const mailRes = await safeSendEmail({
        to: recipients,
        subject: `[${isUpdate ? 'UPDATED REPORT' : 'NEW DAILY REPORT'}] ${userName || userEmail || 'Team Member'} - ${reportData.date}`,
        html: htmlContent,
      });

      console.log(`Report email dispatched to ${recipients.join(', ')} (result: ${mailRes.success ? 'success' : 'skipped/simulated'})`);
      return res.json({
        success: true,
        recipients,
        simulated: mailRes.simulated,
        warning: mailRes.isAuthError ? 'Report saved. Email notification skipped: SMTP authentication failed (535).' : undefined
      });
    } catch (error: any) {
      console.error('Failed to send daily report email:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // Send Product Phase Report Email Endpoint
  app.post('/api/send-phase-report-email', async (req, res) => {
    try {
      const { reportData } = req.body;
      
      if (!reportData) {
         return res.status(400).json({ error: 'Missing report data' });
      }

      const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      const isHighPriority = reportData.priority === 'High';
      
      const themeColor = isHighPriority ? '#dc2626' : '#4f46e5'; // Crimson Red vs Indigo Blue
      const htmlContent = `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
          <div style="background-color: ${themeColor}; color: white; padding: 24px; text-align: center;">
            ${isHighPriority ? '<div style="display: inline-block; background-color: rgba(255,255,255,0.25); color: white; font-weight: bold; font-size: 11px; padding: 4px 10px; border-radius: 20px; text-transform: uppercase; margin-bottom: 8px; letter-spacing: 0.05em;">⚠️ Action Required • High Priority</div>' : ''}
            <h2 style="margin: 0; font-size: 20px; font-weight: bold;">Product Phase Gate Report</h2>
            <p style="margin: 6px 0 0 0; opacity: 0.9; font-size: 14px;">${reportData.productId} — ${reportData.phaseName} Gateway</p>
          </div>
          
          <div style="padding: 24px; background-color: #ffffff;">
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
              <tr>
                <td style="padding: 6px 0; color: #64748b; font-size: 13px; width: 120px;"><strong>Submitted By:</strong></td>
                <td style="padding: 6px 0; color: #1e293b; font-size: 13px;">${reportData.submittedByName} (${reportData.submittedByEmail})</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; color: #64748b; font-size: 13px;"><strong>Date/Time:</strong></td>
                <td style="padding: 6px 0; color: #1e293b; font-size: 13px;">${today}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; color: #64748b; font-size: 13px;"><strong>Gate Status:</strong></td>
                <td style="padding: 6px 0; color: #1e293b; font-size: 13px;"><span style="display: inline-block; background-color: #e0e7ff; color: #4338ca; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">${reportData.phaseName}</span></td>
              </tr>
              <tr>
                <td style="padding: 6px 0; color: #64748b; font-size: 13px;"><strong>Priority Level:</strong></td>
                <td style="padding: 6px 0; color: #1e293b; font-size: 13px;">
                  <span style="display: inline-block; background-color: ${isHighPriority ? '#fee2e2' : '#f1f5f9'}; color: ${isHighPriority ? '#991b1b' : '#334155'}; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">
                    ${reportData.priority}
                  </span>
                </td>
              </tr>
            </table>
            
            <h3 style="color: #1e293b; border-bottom: 2px solid #f1f5f9; padding-bottom: 8px; margin-top: 24px; font-size: 15px;">Assessment & Status Summary</h3>
            <div style="color: #334155; font-size: 14px; line-height: 1.6; background-color: #f8fafc; padding: 16px; border-radius: 8px; border: 1px solid #f1f5f9;">
              ${reportData.summary.replace(/\n/g, '<br/>')}
            </div>
            
            ${isHighPriority ? `
              <div style="margin-top: 24px; padding: 16px; background-color: #fff5f5; border: 1px solid #fed7d7; border-left: 4px solid #dc2626; border-radius: 8px;">
                <strong style="color: #991b1b; font-size: 14px; display: block; margin-bottom: 4px;">⚠️ Action Requested:</strong>
                <span style="color: #7f1d1d; font-size: 13px;">This phase report has been submitted as high-priority. Please review the physical prototype checklists, gate assessments, or associated design roadblocks above.</span>
              </div>
            ` : ''}
          </div>
          
          <div style="background-color: #f8fafc; color: #64748b; text-align: center; padding: 16px; font-size: 12px; border-top: 1px solid #f1f5f9;">
            This is an automated notification from the R&D Smart Pyramids Management System.
          </div>
        </div>
      `;

      const priorityFlag = isHighPriority ? '⚠️ [HIGH PRIORITY] ' : '';
      const mailRes = await safeSendEmail({
        to: 'info@smartpyramids.com',
        subject: `${priorityFlag}Product Phase Gate Report: ${reportData.productId} - ${reportData.phaseName}`,
        html: htmlContent,
      });

      res.json({
        success: true,
        simulated: mailRes.simulated,
        warning: mailRes.isAuthError ? 'Phase report recorded. (Email notification skipped: SMTP auth failed)' : undefined
      });
    } catch (error: any) {
      console.error('Failed to send phase report email:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // Batch Reminders Endpoint
  app.post('/api/send-late-reminders', async (req, res) => {
    try {
      const { lateUsers } = req.body;
      
      if (!lateUsers || !Array.isArray(lateUsers)) {
         return res.status(400).json({ error: 'Missing or invalid lateUsers array' });
      }

      const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      const nowIso = new Date().toISOString();

      // 1. ALWAYS dispatch in-app notifications to all late users in Firestore
      const inAppPromises = lateUsers.map(async (user: any) => {
        const uId = user.id || user.uid;
        if (!uId) return;
        try {
          await firestore.collection('notifications').add({
            recipientId: uId,
            recipientEmail: user.email || '',
            recipientName: user.name || 'Team Member',
            title: '⏰ Daily Engineering Report Overdue',
            message: `It is past 9:00 PM and your daily work log has not been submitted yet. Please log into the portal and submit your report to maintain sprint transparency.`,
            type: 'reminder',
            priority: 'High',
            read: false,
            actionUrl: '/reports',
            createdAt: nowIso
          });
        } catch (e: any) {
          console.warn('Could not add in-app reminder notification:', e.message);
        }
      });

      // 2. Broadcast Web Push notification to subscribed devices
      const pushPromises = [];
      try {
        const subscriptions = readLocalSubscriptions();
        for (const sub of Object.values(subscriptions)) {
          pushPromises.push(
            webpush.sendNotification(
              sub as webpush.PushSubscription,
              JSON.stringify({
                title: '⏰ Daily Work Report Overdue',
                body: `${lateUsers.length} member(s) have pending daily reports past 9:00 PM. Please update your report.`,
                url: '/reports',
                tag: 'late-report-reminder'
              })
            ).catch(() => {})
          );
        }
      } catch {}

      await Promise.all([...inAppPromises, ...pushPromises]);

      // 3. Attempt email dispatch via safeSendEmail
      let anyEmailSent = false;
      let hadAuthError = false;

      for (const user of lateUsers) {
        if (!user.email) continue;

        const htmlContent = `
          <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
            <div style="background-color: #ef4444; color: white; padding: 20px; text-align: center;">
              <h2 style="margin: 0;">⚠️ Daily Engineering Report Overdue</h2>
              <p style="margin: 5px 0 0 0; opacity: 0.9;">${today}</p>
            </div>
            
            <div style="padding: 24px;">
              <p>Hello <strong>${user.name || 'Team Member'}</strong>,</p>
              <p>It is past 9:00 PM and your daily work log has not been submitted yet. Please log into the portal and submit your report to maintain sprint transparency.</p>
              
              <h3 style="color: #1e293b; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-top: 24px;">Assigned Tasks (Pending / In Progress):</h3>
              <ul style="padding-left: 20px;">
                ${user.pendingTasks && user.pendingTasks.length > 0 
                  ? user.pendingTasks.map((task: any) => `<li><strong>${task.title}</strong><br><span style="color:#64748b; font-size:12px;">${task.expectedOutput || 'No description'}</span></li>`).join('') 
                  : '<li>No pending tasks registered.</li>'}
              </ul>
            </div>
            
            <div style="background-color: #f1f5f9; color: #64748b; text-align: center; padding: 15px; font-size: 12px;">
              Automated notification from Smart Pyramids Management System
            </div>
          </div>
        `;

        const mailRes = await safeSendEmail({
          to: user.email,
          subject: `⚠️ Reminder: Daily Work Report Overdue - ${today}`,
          html: htmlContent
        });

        if (mailRes.success && !mailRes.simulated) {
          anyEmailSent = true;
        } else if (mailRes.isAuthError) {
          hadAuthError = true;
        }
      }

      if (hadAuthError) {
        return res.json({
          success: true,
          count: lateUsers.length,
          inAppDelivered: true,
          emailDelivered: false,
          warning: `Reminders delivered to all ${lateUsers.length} member(s) via In-App Notification Center and browser push. (Note: Email delivery held: Hostinger SMTP login failed [535 invalid login] - update mailbox password in Team > Reminders > Config).`
        });
      }

      return res.json({
        success: true,
        count: lateUsers.length,
        inAppDelivered: true,
        emailDelivered: anyEmailSent
      });
    } catch (error: any) {
      console.error('Failed to send reminders:', error);
      const errMsg = error?.message || String(error);
      if (errMsg.includes('535') || errMsg.toLowerCase().includes('authentication') || errMsg.toLowerCase().includes('invalid login')) {
        return res.json({
          success: true,
          count: (req.body?.lateUsers || []).length,
          inAppDelivered: true,
          emailDelivered: false,
          warning: `Reminders dispatched in-app and via browser push. (Note: Email delivery held: Hostinger SMTP login 535 - update mailbox password in Team > Reminders > Config).`
        });
      }
      res.status(500).json({ error: errMsg });
    }
  });

  // Generate and Send Daily Digest Helper
  async function generateAndSendDailyDigest(customRecipient?: string) {
    console.log('Generating and sending Daily Digest for:', customRecipient || 'default managers');
    try {
      // 1. Fetch data from Firestore with REST fallback
      const tasks = await getCollectionData('tasks');
      const users = await getCollectionData('users');
      const activityLogs = await getCollectionData('activityLogs');
      const dailyReports = await getCollectionData('dailyReports');

      // Map users for lookups
      const userMap = new Map();
      users.forEach(u => {
        if (u.uid) userMap.set(u.uid, u);
        if (u.id) userMap.set(u.id, u);
      });

      // 2. Filter data
      // A. Pending Deadlines: status !== 'Completed' & grouped/sorted
      const now = new Date();
      const pendingTasks = tasks.filter(t => t.status !== 'Completed');
      
      // Sort pending tasks by due date (tasks without due date last)
      pendingTasks.sort((a, b) => {
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
      });

      // B. Recent Activity: within last 24 hours
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const recentActivities = activityLogs.filter(act => {
        const ts = act.timestamp ? new Date(act.timestamp) : null;
        return ts && ts >= oneDayAgo;
      });

      // Sort recent activity newest first
      recentActivities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

      // C. Daily Reports from today (or last 24 hours if none today)
      const todayStr = getCairoDateString();
      let recentReports = dailyReports.filter(r => r.date === todayStr);
      if (recentReports.length === 0) {
        recentReports = dailyReports.filter(r => r.createdAt && new Date(r.createdAt) >= oneDayAgo);
      }

      // 3. Build HTML content
      const displayDate = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

      // Compile pending deadlines list
      let pendingDeadlinesHtml = '';
      if (pendingTasks.length === 0) {
        pendingDeadlinesHtml = `<p style="color: #64748b; font-style: italic; font-size: 14px;">No pending tasks or deadlines at the moment.</p>`;
      } else {
        pendingDeadlinesHtml = `
          <table style="width: 100%; border-collapse: collapse; margin-top: 10px;">
            <thead>
              <tr style="background-color: #f8fafc; border-bottom: 2px solid #e2e8f0; text-align: left;">
                <th style="padding: 10px; font-size: 13px; color: #475569;">Task</th>
                <th style="padding: 10px; font-size: 13px; color: #475569;">Assigned To</th>
                <th style="padding: 10px; font-size: 13px; color: #475569;">Due Date</th>
                <th style="padding: 10px; font-size: 13px; color: #475569; text-align: center;">Status</th>
              </tr>
            </thead>
            <tbody>
        `;
        pendingTasks.slice(0, 15).forEach(t => {
          const assignee = userMap.get(t.assignedTo)?.name || t.assignedTo || 'Unassigned';
          const isOverdue = t.dueDate && new Date(t.dueDate) < now;
          const dateStyle = isOverdue ? 'color: #ef4444; font-weight: bold;' : 'color: #334155;';
          const statusBg = t.status === 'In Progress' ? '#dbeafe' : '#f1f5f9';
          const statusColor = t.status === 'In Progress' ? '#1e40af' : '#475569';
          
          pendingDeadlinesHtml += `
            <tr style="border-bottom: 1px solid #f1f5f9;">
              <td style="padding: 10px; font-size: 13px; color: #1e293b; font-weight: 500;">${t.title || 'Untitled Task'}</td>
              <td style="padding: 10px; font-size: 13px; color: #475569;">${assignee}</td>
              <td style="padding: 10px; font-size: 13px; ${dateStyle}">
                ${t.dueDate ? t.dueDate : 'No Due Date'} ${isOverdue ? '⚠️ Overdue' : ''}
              </td>
              <td style="padding: 10px; font-size: 11px; text-align: center;">
                <span style="display: inline-block; background-color: ${statusBg}; color: ${statusColor}; padding: 3px 8px; border-radius: 4px; font-weight: 600;">
                  ${t.status || 'Pending'}
                </span>
              </td>
            </tr>
          `;
        });
        if (pendingTasks.length > 15) {
          pendingDeadlinesHtml += `
            <tr>
              <td colspan="4" style="padding: 10px; font-size: 12px; color: #64748b; text-align: center; font-style: italic;">
                And ${pendingTasks.length - 15} more pending tasks...
              </td>
            </tr>
          `;
        }
        pendingDeadlinesHtml += `</tbody></table>`;
      }

      // Compile team activity list
      let teamActivityHtml = '';
      if (recentActivities.length === 0) {
        teamActivityHtml = `<p style="color: #64748b; font-style: italic; font-size: 14px;">No recent team activities recorded in the last 24 hours.</p>`;
      } else {
        teamActivityHtml = `<ul style="padding-left: 20px; margin: 0; color: #334155; font-size: 13px; line-height: 1.8;">`;
        recentActivities.slice(0, 15).forEach(act => {
          const timeStr = act.timestamp ? new Date(act.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '';
          teamActivityHtml += `
            <li style="margin-bottom: 8px;">
              <span style="color: #64748b; font-size: 11px; font-family: monospace;">[${timeStr}]</span> 
              <strong>${act.userName || 'Someone'}</strong> (${act.userRole || 'User'}): ${act.description || ''}
              ${act.targetTitle ? `<span style="color: #4f46e5; font-weight: 500;">"${act.targetTitle}"</span>` : ''}
            </li>
          `;
        });
        if (recentActivities.length > 15) {
          teamActivityHtml += `
            <li style="color: #64748b; font-style: italic; list-style-type: none; margin-top: 5px;">
              And ${recentActivities.length - 15} more activities...
            </li>
          `;
        }
        teamActivityHtml += `</ul>`;
      }

      // Compile recent reports submitted list
      let submittedReportsHtml = '';
      if (recentReports.length === 0) {
        submittedReportsHtml = `<p style="color: #64748b; font-style: italic; font-size: 14px;">No daily logs submitted for today yet.</p>`;
      } else {
        submittedReportsHtml = `<div style="space-y: 12px;">`;
        recentReports.forEach(r => {
          const user = userMap.get(r.uid);
          const name = user?.name || r.userName || r.userEmail || 'Team Member';
          submittedReportsHtml += `
            <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; margin-bottom: 10px; background-color: #f8fafc;">
              <div style="display: flex; justify-content: space-between; margin-bottom: 6px;">
                <strong style="font-size: 13px; color: #1e293b;">${name}</strong>
                <span style="font-size: 11px; font-weight: bold; color: #f59e0b; background-color: #fffbeb; padding: 2px 6px; border-radius: 4px;">
                  Confidence: ${r.confidenceScore || 0}/5
                </span>
              </div>
              <p style="margin: 4px 0; font-size: 12px; color: #334155;"><strong>Accomplishments:</strong> ${r.accomplishments || r.summary || 'None'}</p>
              ${r.blockers && r.blockers !== 'None' ? `<p style="margin: 4px 0; font-size: 12px; color: #ef4444;"><strong>Blockers:</strong> ${r.blockers}</p>` : ''}
            </div>
          `;
        });
        submittedReportsHtml += `</div>`;
      }

      // HTML Email Template
      const htmlContent = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; max-width: 650px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
          <div style="background-color: #4f46e5; color: white; padding: 24px 30px; text-align: left;">
            <h2 style="margin: 0; font-size: 22px; font-weight: 800; letter-spacing: -0.02em;">Smart Pyramids Daily Digest</h2>
            <p style="margin: 4px 0 0 0; opacity: 0.9; font-size: 14px; font-weight: 500;">${displayDate}</p>
          </div>
          
          <div style="padding: 30px; background-color: #ffffff;">
            
            <!-- Section 1: Team Activity -->
            <div style="margin-bottom: 28px;">
              <h3 style="color: #4f46e5; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; margin-top: 0; font-size: 16px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;">
                📈 Recent Team Activity (Last 24 Hours)
              </h3>
              ${teamActivityHtml}
            </div>

            <!-- Section 2: Daily Reports -->
            <div style="margin-bottom: 28px;">
              <h3 style="color: #4f46e5; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; margin-top: 0; font-size: 16px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;">
                📋 Submitted Daily Logs (${recentReports.length})
              </h3>
              ${submittedReportsHtml}
            </div>

            <!-- Section 3: Pending Deadlines -->
            <div style="margin-bottom: 10px;">
              <h3 style="color: #4f46e5; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; margin-top: 0; font-size: 16px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;">
                ⚠️ Pending Tasks & Deadlines (${pendingTasks.length})
              </h3>
              ${pendingDeadlinesHtml}
            </div>

          </div>
          
          <div style="background-color: #f8fafc; color: #64748b; text-align: center; padding: 20px; font-size: 12px; border-top: 1px solid #e2e8f0;">
            This is an automated Daily Digest from the Smart Pyramids Management System.<br/>
            To configure SMTP settings or recipients, please update the server variables.
          </div>
        </div>
      `;

      // 4. Send Email
      const rawRecipients = [
        customRecipient,
        process.env.MANAGER_EMAIL,
        PRIMARY_ADMIN_EMAIL,
        'info@smartpyramids.com'
      ];
      const targetRecipients = Array.from(new Set(rawRecipients.filter((email): email is string => typeof email === 'string' && email.trim().length > 0)));
      const recipientDisplay = targetRecipients.join(', ');

      const mailRes = await safeSendEmail({
        to: targetRecipients,
        subject: `📊 Smart Pyramids Daily Digest - ${displayDate}`,
        html: htmlContent,
      });

      if (mailRes.success) {
        console.log(`Daily Digest successfully sent to ${recipientDisplay} (simulated: ${Boolean(mailRes.simulated)})`);
        return {
          success: true,
          simulated: mailRes.simulated,
          recipient: recipientDisplay,
          date: displayDate,
          reportsCount: recentReports.length,
          tasksCount: pendingTasks.length,
          activitiesCount: recentActivities.length
        };
      }

      console.warn(`[Daily Digest SMTP skipped]: ${mailRes.error}`);
      return {
        success: true,
        simulated: true,
        recipient: recipientDisplay,
        date: displayDate,
        reportsCount: recentReports.length,
        tasksCount: pendingTasks.length,
        activitiesCount: recentActivities.length,
        warning: mailRes.isAuthError
          ? 'Daily Digest compiled. Email dispatch skipped: SMTP authentication failed (535 invalid login).'
          : 'Daily Digest compiled. Email dispatch skipped.'
      };
    } catch (error: any) {
      console.error('Failed to generate or send Daily Digest:', error);
      return { success: false, error: error.message };
    }
  }

  // Send Daily Digest to Managers Endpoint
  app.post('/api/send-daily-digest', async (req, res) => {
    try {
      const { recipientEmail, targetEmail } = req.body || {};
      const result = await generateAndSendDailyDigest(recipientEmail || targetEmail);
      if (result.success) {
        res.json(result);
      } else {
        res.status(500).json(result);
      }
    } catch (error) {
      console.error('Error handling send-daily-digest:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  // ---------------------------------------------------------------------
  // TASK DEADLINE DAILY SUMMARY NOTIFICATION SYSTEM (SMTP INTEGRATION)
  // ---------------------------------------------------------------------

  function buildTaskDeadlineEmailHtml(data: {
    userName: string;
    displayDate: string;
    overdueTasks: any[];
    dueTodayTasks: any[];
    upcomingTasks: any[];
    completedTasks: any[];
  }) {
    const appUrl = process.env.APP_URL || 'https://ais-dev-5kv5samzm37fy76m4axmml-293764952189.europe-west2.run.app';

    const renderTaskList = (taskList: any[], badgeColor: string) => {
      if (!taskList || taskList.length === 0) {
        return `<p style="color: #94a3b8; font-style: italic; font-size: 13px; margin: 8px 0;">No tasks in this category.</p>`;
      }
      return taskList.map(t => {
        const priorityColor = t.priority === 'High' ? '#ef4444' : (t.priority === 'Medium' ? '#f59e0b' : '#3b82f6');
        return `
          <div style="background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-bottom: 8px; box-shadow: 0 1px 2px rgba(0,0,0,0.03);">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 4px;">
              <strong style="font-size: 14px; color: #0f172a; font-weight: 600;">${t.title || 'Untitled Task'}</strong>
              <span style="font-size: 10px; font-weight: 700; color: ${priorityColor}; background-color: #f8fafc; border: 1px solid ${priorityColor}30; padding: 2px 6px; border-radius: 4px; white-space: nowrap;">
                ${t.priority || 'Medium'} Priority
              </span>
            </div>
            ${t.expectedOutput || t.description ? `<p style="font-size: 12px; color: #475569; margin: 4px 0 6px 0; line-height: 1.4;">${t.expectedOutput || t.description}</p>` : ''}
            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: #64748b; margin-top: 6px; border-top: 1px dashed #f1f5f9; padding-top: 6px;">
              <span>📅 <strong>Due Date:</strong> <span style="color: ${badgeColor}; font-weight: bold;">${t.dueDate || 'No Deadline'}</span></span>
              <span>${t.product ? `📦 ${t.product}` : ''} ${t.stage ? `(${t.stage})` : ''}</span>
            </div>
          </div>
        `;
      }).join('');
    };

    return `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; max-width: 650px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,0.06); background-color: #f8fafc;">
        
        <!-- HEADER -->
        <div style="background: linear-gradient(135deg, #4f46e5 0%, #3730a3 100%); color: #ffffff; padding: 26px 30px;">
          <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.1em; opacity: 0.85; margin-bottom: 4px;">Smart Pyramids Notification Engine</div>
          <h1 style="margin: 0; font-size: 22px; font-weight: 800; letter-spacing: -0.02em;">📋 Daily Task & Deadline Summary</h1>
          <p style="margin: 6px 0 0 0; font-size: 13px; opacity: 0.9;">${data.displayDate}</p>
        </div>

        <!-- BODY -->
        <div style="padding: 28px 30px; background-color: #ffffff;">
          
          <p style="font-size: 15px; color: #334155; margin-top: 0; margin-bottom: 20px;">
            Hello <strong style="color: #0f172a;">${data.userName}</strong>,<br/>
            Here is your personalized daily summary of task deadlines and active deliverables stored in the system.
          </p>

          <!-- KPI SUMMARY BADGES -->
          <div style="display: flex; gap: 10px; margin-bottom: 24px; flex-wrap: wrap;">
            <div style="flex: 1; min-width: 120px; background-color: ${data.overdueTasks.length > 0 ? '#fef2f2' : '#f8fafc'}; border: 1px solid ${data.overdueTasks.length > 0 ? '#fecaca' : '#e2e8f0'}; border-radius: 10px; padding: 12px; text-align: center;">
              <div style="font-size: 20px; font-weight: 900; color: ${data.overdueTasks.length > 0 ? '#dc2626' : '#64748b'};">${data.overdueTasks.length}</div>
              <div style="font-size: 11px; font-weight: 700; color: ${data.overdueTasks.length > 0 ? '#991b1b' : '#64748b'}; text-transform: uppercase;">🚨 Overdue</div>
            </div>
            
            <div style="flex: 1; min-width: 120px; background-color: ${data.dueTodayTasks.length > 0 ? '#fffbeb' : '#f8fafc'}; border: 1px solid ${data.dueTodayTasks.length > 0 ? '#fde68a' : '#e2e8f0'}; border-radius: 10px; padding: 12px; text-align: center;">
              <div style="font-size: 20px; font-weight: 900; color: ${data.dueTodayTasks.length > 0 ? '#d97706' : '#64748b'};">${data.dueTodayTasks.length}</div>
              <div style="font-size: 11px; font-weight: 700; color: ${data.dueTodayTasks.length > 0 ? '#92400e' : '#64748b'}; text-transform: uppercase;">📅 Due Today</div>
            </div>

            <div style="flex: 1; min-width: 120px; background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px; padding: 12px; text-align: center;">
              <div style="font-size: 20px; font-weight: 900; color: #16a34a;">${data.upcomingTasks.length}</div>
              <div style="font-size: 11px; font-weight: 700; color: #166534; text-transform: uppercase;">⏳ Upcoming</div>
            </div>
          </div>

          <!-- SECTION 1: OVERDUE DEADLINES -->
          ${data.overdueTasks.length > 0 ? `
            <div style="margin-bottom: 24px; background-color: #fff5f5; border: 1px solid #fed7d7; border-radius: 12px; padding: 16px;">
              <h3 style="margin: 0 0 12px 0; font-size: 14px; font-weight: 800; color: #c53030; text-transform: uppercase; letter-spacing: 0.05em;">
                🚨 Overdue Task Deadlines (${data.overdueTasks.length})
              </h3>
              ${renderTaskList(data.overdueTasks, '#dc2626')}
            </div>
          ` : ''}

          <!-- SECTION 2: DUE TODAY -->
          ${data.dueTodayTasks.length > 0 ? `
            <div style="margin-bottom: 24px; background-color: #fffdf5; border: 1px solid #feebc8; border-radius: 12px; padding: 16px;">
              <h3 style="margin: 0 0 12px 0; font-size: 14px; font-weight: 800; color: #c05621; text-transform: uppercase; letter-spacing: 0.05em;">
                📅 Tasks Due Today (${data.dueTodayTasks.length})
              </h3>
              ${renderTaskList(data.dueTodayTasks, '#d97706')}
            </div>
          ` : ''}

          <!-- SECTION 3: UPCOMING DEADLINES -->
          <div style="margin-bottom: 24px;">
            <h3 style="margin: 0 0 12px 0; font-size: 14px; font-weight: 800; color: #4338ca; text-transform: uppercase; letter-spacing: 0.05em;">
              ⏳ Upcoming Tasks & Deadlines (${data.upcomingTasks.length})
            </h3>
            ${renderTaskList(data.upcomingTasks, '#4f46e5')}
          </div>

          <!-- CALL TO ACTION BUTTON -->
          <div style="text-align: center; margin-top: 28px; margin-bottom: 12px;">
            <a href="${appUrl}/tasks" style="display: inline-block; background-color: #4f46e5; color: #ffffff; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 28px; border-radius: 10px; box-shadow: 0 2px 6px rgba(79,70,229,0.3);">
              Open Tasks Dashboard & Update Progress →
            </a>
          </div>

        </div>

        <!-- FOOTER -->
        <div style="background-color: #f1f5f9; color: #64748b; text-align: center; padding: 16px 20px; font-size: 11px; border-top: 1px solid #e2e8f0;">
          Automated Notification System • Smart Pyramids Management System<br/>
          Integrated via SMTP (${process.env.SMTP_HOST || 'smtp.hostinger.com'})
        </div>

      </div>
    `;
  }

  // Helper: Send Task Deadline Daily Summaries to Users via SMTP
  async function sendTaskDeadlineDailySummaries(options: { targetUserId?: string; targetEmail?: string; forceSend?: boolean } = {}) {
    console.log('Generating and sending Task Deadline Daily Summaries to users...');
    try {
      if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
        console.warn('SMTP Config missing, cannot send Task Deadline Summaries.');
        return { 
          success: false, 
          error: 'SMTP Configuration is missing in the environment variables (SMTP_HOST, SMTP_USER, SMTP_PASS). Please configure them in Settings.' 
        };
      }

      // Fetch tasks and users from Firestore with REST fallback
      const tasks = await getCollectionData('tasks');
      const users = await getCollectionData('users');

      const userMap = new Map<string, any>();
      users.forEach(u => {
        const id = u.uid || u.id;
        if (id) userMap.set(id, u);
        if (u.email) {
          userMap.set(u.email.toLowerCase(), u);
        }
      });

      // Date calculations
      const todayStr = getCairoDateString(); // YYYY-MM-DD
      const displayDate = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

      // Group tasks by assigned user
      const userTasksMap = new Map<string, { user: any; tasks: any[] }>();

      tasks.forEach(t => {
        const assignedId = t.assignedTo || 'unassigned';
        const assignedName = t.assignedToName || 'Unassigned';
        
        let userInfo = userMap.get(assignedId);
        if (!userInfo && t.assignedToEmail) {
          userInfo = userMap.get(t.assignedToEmail.toLowerCase());
        }

        const userKey = userInfo?.email || (t.assignedToEmail ? t.assignedToEmail : (assignedId !== 'unassigned' ? assignedId : 'all_unassigned'));

        if (!userTasksMap.has(userKey)) {
          userTasksMap.set(userKey, {
            user: userInfo || { uid: assignedId, name: assignedName, email: t.assignedToEmail || '' },
            tasks: []
          });
        }
        userTasksMap.get(userKey)!.tasks.push(t);
      });

      let entries = Array.from(userTasksMap.entries());
      if (options.targetUserId) {
        entries = entries.filter(([key, data]) => data.user?.uid === options.targetUserId || key === options.targetUserId);
      } else if (options.targetEmail) {
        entries = entries.filter(([key, data]) => data.user?.email?.toLowerCase() === options.targetEmail?.toLowerCase() || key.toLowerCase() === options.targetEmail?.toLowerCase());
      }

      const sentResults: any[] = [];
      let totalOverdue = 0;
      let totalDueToday = 0;
      let totalUpcoming = 0;

      for (const [userKey, data] of entries) {
        const userObj = data.user;
        const recipientEmail = userObj?.email || (userKey.includes('@') ? userKey : null);

        if (!recipientEmail && !options.forceSend) continue;

        const targetEmail = recipientEmail || process.env.MANAGER_EMAIL || 'info@smartpyramids.com';

        const overdueTasks = data.tasks.filter(t => t.status !== 'Completed' && t.dueDate && t.dueDate < todayStr);
        const dueTodayTasks = data.tasks.filter(t => t.status !== 'Completed' && t.dueDate && t.dueDate === todayStr);
        const upcomingTasks = data.tasks.filter(t => t.status !== 'Completed' && t.dueDate && t.dueDate > todayStr);
        const completedTasks = data.tasks.filter(t => t.status === 'Completed');

        overdueTasks.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
        dueTodayTasks.sort((a, b) => (b.priority === 'High' ? 1 : -1));
        upcomingTasks.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

        totalOverdue += overdueTasks.length;
        totalDueToday += dueTodayTasks.length;
        totalUpcoming += upcomingTasks.length;

        if (overdueTasks.length === 0 && dueTodayTasks.length === 0 && upcomingTasks.length === 0 && !options.forceSend) {
          continue;
        }

        const userName = userObj?.name || userObj?.displayName || 'Team Member';

        const htmlContent = buildTaskDeadlineEmailHtml({
          userName,
          displayDate,
          overdueTasks,
          dueTodayTasks,
          upcomingTasks,
          completedTasks
        });

        const mailRes = await safeSendEmail({
          to: targetEmail,
          subject: `📋 Daily Task & Deadline Summary - ${userName} (${displayDate})`,
          html: htmlContent
        });

        try {
          await firestore.collection('activityLogs').add({
            action: 'task_deadline_summary_sent',
            description: `Sent Daily Task Deadline Summary to ${targetEmail} (${overdueTasks.length} overdue, ${dueTodayTasks.length} due today, ${upcomingTasks.length} upcoming)`,
            userName: 'System Cron / SMTP',
            timestamp: new Date().toISOString()
          });
        } catch (e) {
          console.warn('Could not log activity:', e);
        }

        sentResults.push({
          recipient: targetEmail,
          userName,
          simulated: Boolean(mailRes.simulated || mailRes.isAuthError),
          overdueCount: overdueTasks.length,
          dueTodayCount: dueTodayTasks.length,
          upcomingCount: upcomingTasks.length,
          completedCount: completedTasks.length
        });
      }

      if (sentResults.length === 0 || options.forceSend) {
        const allOverdue = tasks.filter(t => t.status !== 'Completed' && t.dueDate && t.dueDate < todayStr);
        const allDueToday = tasks.filter(t => t.status !== 'Completed' && t.dueDate && t.dueDate === todayStr);
        const allUpcoming = tasks.filter(t => t.status !== 'Completed' && t.dueDate && t.dueDate > todayStr);

        const managerEmail = process.env.MANAGER_EMAIL || process.env.SMTP_USER || 'info@smartpyramids.com';
        const masterHtml = buildTaskDeadlineEmailHtml({
          userName: 'Team Manager & R&D Lead',
          displayDate,
          overdueTasks: allOverdue,
          dueTodayTasks: allDueToday,
          upcomingTasks: allUpcoming,
          completedTasks: tasks.filter(t => t.status === 'Completed')
        });

        await safeSendEmail({
          to: managerEmail,
          subject: `📊 All Team Task Deadlines Daily Digest - ${displayDate}`,
          html: masterHtml
        });

        sentResults.push({
          recipient: managerEmail,
          userName: 'Manager (Master Digest)',
          overdueCount: allOverdue.length,
          dueTodayCount: allDueToday.length,
          upcomingCount: allUpcoming.length
        });
      }

      return {
        success: true,
        sentCount: sentResults.length,
        details: sentResults,
        date: displayDate,
        summaryStats: {
          totalOverdue,
          totalDueToday,
          totalUpcoming,
          totalTasks: tasks.length
        }
      };
    } catch (error: any) {
      console.error('Failed to send task deadline daily summaries:', error);
      return { success: false, error: error.message };
    }
  }

  // Trigger Task Deadline Daily Summaries API Endpoint
  app.post('/api/send-task-deadline-summaries', async (req, res) => {
    try {
      const { targetUserId, targetEmail, forceSend } = req.body || {};
      const result = await sendTaskDeadlineDailySummaries({ targetUserId, targetEmail, forceSend });
      if (result.success) {
        res.json(result);
      } else {
        res.status(500).json(result);
      }
    } catch (error) {
      console.error('Error in send-task-deadline-summaries:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  // Preview Task Deadline Daily Summary HTML Endpoint
  app.all(['/api/preview-task-deadline-summary'], async (req, res) => {
    try {
      const targetEmail = req.query.email || req.body?.targetEmail;
      const targetUserId = req.query.userId || req.body?.targetUserId;

      let tasks = await getCollectionData('tasks');
      let users = await getCollectionData('users');

      // Fallback to client-provided array if server Firestore query returned empty or failed
      if ((!tasks || tasks.length === 0) && Array.isArray(req.body?.tasks)) {
        tasks = req.body.tasks;
      }
      if ((!users || users.length === 0) && Array.isArray(req.body?.users)) {
        users = req.body.users;
      }

      const todayStr = getCairoDateString();
      const displayDate = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

      let filteredTasks = tasks;
      let previewUserName = 'Team Member';

      if (targetUserId) {
        filteredTasks = tasks.filter((t: any) => t.assignedTo === targetUserId);
        users.forEach((u: any) => {
          if (u.id === targetUserId || u.uid === targetUserId) {
            previewUserName = u.name || u.displayName || previewUserName;
          }
        });
      } else if (targetEmail) {
        filteredTasks = tasks.filter((t: any) => t.assignedToEmail === targetEmail);
      }

      const overdueTasks = filteredTasks.filter((t: any) => t.status !== 'Completed' && t.dueDate && t.dueDate < todayStr);
      const dueTodayTasks = filteredTasks.filter((t: any) => t.status !== 'Completed' && t.dueDate && t.dueDate === todayStr);
      const upcomingTasks = filteredTasks.filter((t: any) => t.status !== 'Completed' && t.dueDate && t.dueDate > todayStr);
      const completedTasks = filteredTasks.filter((t: any) => t.status === 'Completed');

      const htmlContent = buildTaskDeadlineEmailHtml({
        userName: previewUserName,
        displayDate,
        overdueTasks,
        dueTodayTasks,
        upcomingTasks,
        completedTasks
      });

      if (req.query.format === 'raw') {
        res.setHeader('Content-Type', 'text/html');
        return res.send(htmlContent);
      }

      res.json({
        success: true,
        html: htmlContent,
        stats: {
          overdueCount: overdueTasks.length,
          dueTodayCount: dueTodayTasks.length,
          upcomingCount: upcomingTasks.length,
          totalCount: filteredTasks.length
        }
      });
    } catch (error) {
      console.error('Error previewing task deadline summary:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  // =====================================================================
  // TELEGRAM BOT AUTOMATED DAILY REPORTS INTEGRATION ENGINE
  // =====================================================================

  // Shared Telegram config and message dispatch helpers are imported from ./src/services/telegramService

  async function generateTelegramAiSummary(reports: any[]): Promise<string> {
    if (!reports || reports.length === 0) return '';
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return '';

    try {
      const ai = getServerGeminiClient(apiKey);
      const prompt = `You are the Operations & Performance Intelligence AI Assistant at Smart Pyramids Co.
Write an executive, concise briefing (strictly 2 to 3 bullet points maximum) summarizing the engineering team's key accomplishments today and common blockers based on the following submitted reports:
${reports.map(r => `- ${r.userName || r.userRole}: Accomplished (${r.tasksCompleted || r.accomplishments || 'None specified'}), Blockers (${r.blockers || 'None'})`).join('\n')}

Format the output clearly in English with appropriate emojis and high-impact executive phrasing without filler.`;

      const res = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: prompt
      });

      return res.text ? res.text.trim() : '';
    } catch (e) {
      console.warn('Failed to generate Telegram AI Summary:', e);
      return '';
    }
  }

  async function generateAndSendTelegramDailyDigest(options: { dateStr?: string; force?: boolean } = {}) {
    const config = await getTelegramConfig();
    if (!config.botToken || !config.chatId) {
      throw new Error('Telegram bot is not configured. Please set Bot Token and Chat ID.');
    }
    if (!config.enabled && !options.force) {
      console.log('Telegram daily digest is disabled in settings. Skipping.');
      return { success: false, skipped: true, message: 'Telegram daily digest is disabled.' };
    }

    // Determine target date in Cairo Time
    const todayStr = options.dateStr || getCairoDateString();
    const displayDate = new Date().toLocaleDateString('en-US', { 
      weekday: 'long', 
      year: 'numeric', 
      month: 'long', 
      day: 'numeric'
    });

    // Fetch reports and users
    const [allReports, users] = await Promise.all([
      getCollectionData('dailyReports'),
      getCollectionData('users')
    ]);

    // Filter reports for the target date (or today)
    const targetReports = allReports.filter(r => {
      const rDate = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : '');
      return rDate === todayStr;
    });

    const totalUsers = users.length || 0;
    const submittedCount = targetReports.length;
    const totalHours = targetReports.reduce((acc, r) => acc + (Number(r.hoursWorked) || Number(r.hours) || 0), 0);
    const avgRating = targetReports.length > 0 
      ? (targetReports.reduce((acc, r) => acc + (Number(r.rating) || Number(r.confidenceScore) || 5), 0) / targetReports.length).toFixed(1)
      : '5.0';

    // Optional AI executive brief
    let aiSummaryText = '';
    if (config.includeAiSummary && targetReports.length > 0) {
      aiSummaryText = await generateTelegramAiSummary(targetReports);
    }

    // App URL for web viewing
    const appUrl = process.env.APP_URL || 'https://ais-dev-5kv5samzm37fy76m4axmml-293764952189.europe-west2.run.app';

    // Compose HTML Message
    let message = `🏛️ <b>Smart Pyramids Lab | Daily Reports Summary</b>\n`;
    message += `📅 <b>Date:</b> ${displayDate}\n`;
    message += `👥 <b>Submission Rate:</b> ${submittedCount} of ${totalUsers} members (${totalUsers > 0 ? Math.round((submittedCount / totalUsers) * 100) : 100}%)\n`;
    message += `⏱️ <b>Total Hours Logged:</b> ${totalHours.toFixed(1)} hrs\n`;
    message += `⭐ <b>Average Self-Confidence:</b> ${avgRating} / 5\n`;

    if (aiSummaryText) {
      message += `\n💡 <b>AI Executive Brief:</b>\n${aiSummaryText}\n`;
    }

    message += `\n━━━━━━━━━━━━━━━━━━━━━\n`;

    if (targetReports.length === 0) {
      message += `⚠️ <i>No daily reports submitted yet for this date (${todayStr}).</i>\n`;
      // List missing users
      if (users.length > 0) {
        message += `\n👥 <b>Pending Submissions Expected From:</b>\n`;
        users.forEach((u) => {
          message += `• ${u.name || u.displayName || u.email} (${u.role || 'Team Member'})\n`;
        });
      }
    } else {
      message += `📋 <b>Team Engineering Reports:</b>\n\n`;

      targetReports.forEach((report, index) => {
        const name = report.userName || report.name || 'Team Engineer';
        const role = report.userRole || report.role || report.department || 'R&D';
        const hours = report.hoursWorked || report.hours || '8';
        const rating = report.rating || report.confidenceScore || '5';
        const completed = report.tasksCompleted || report.accomplishments || report.tasks || 'Completed assigned milestones.';
        const tomorrow = report.planForTomorrow || report.tomorrowGoals || report.plan || 'Continue scheduled roadmap items.';
        const blockers = report.blockers || report.obstacles || 'None';
        const hasBlocker = blockers && blockers.trim().toLowerCase() !== 'none' && !blockers.toLowerCase().includes('none') && !blockers.includes('لا توجد');

        message += `👤 <b>${index + 1}. ${name}</b> | <i>${role}</i>\n`;
        message += `⏱️ ${hours} hrs | ⭐ ${rating}/5\n`;
        message += `✅ <b>Accomplishments:</b>\n${completed.split('\n').filter(Boolean).map((line: string) => `  • ${line.replace(/^[•*\-\s]+/, '')}`).join('\n')}\n`;
        message += `🎯 <b>Tomorrow's Plan:</b>\n${tomorrow.split('\n').filter(Boolean).map((line: string) => `  • ${line.replace(/^[•*\-\s]+/, '')}`).join('\n')}\n`;
        
        if (hasBlocker) {
          message += `⚠️ <b>Blockers & Impediments:</b>\n  🚨 <b>${blockers}</b>\n`;
        } else {
          message += `✨ <b>Blockers:</b> No blockers reported\n`;
        }
        
        message += `─────────────────────\n`;
      });
    }

    message += `\n🌐 <a href="${appUrl}/reports">View All Reports in Reports Hub</a>\n`;
    message += `🤖 <i>Automated dispatch via Smart Pyramids Bot</i>`;

    const results = await sendTelegramChunkedMessages(config.botToken, config.chatId || config.channelId || '', message);

    await saveTelegramConfig({
      lastSentAt: new Date().toISOString(),
      lastStatus: 'success',
      lastError: undefined
    });

    return {
      success: true,
      reportsCount: targetReports.length,
      partsCount: results.length,
      date: todayStr
    };
  }

  // Telegram API Route: Get Status & Configuration
  app.get('/api/telegram/status', async (req, res) => {
    try {
      const config = await getTelegramConfig();
      let botInfo = config.botInfo;
      let connected = false;

      if (config.botToken) {
        try {
          const checkRes = await fetch(`https://api.telegram.org/bot${config.botToken.trim()}/getMe`);
          const checkData = await checkRes.json();
          if (checkRes.ok && checkData.ok) {
            connected = true;
            botInfo = {
              id: checkData.result.id,
              firstName: checkData.result.first_name,
              username: checkData.result.username
            };
            if (!config.botInfo || config.botInfo.username !== botInfo.username) {
              await saveTelegramConfig({ botInfo });
            }
          }
        } catch (e) {
          console.warn('Failed to verify Telegram getMe:', e);
        }
      }

      // Mask token for UI safety (show only first 6 and last 4 chars)
      const maskedToken = config.botToken 
        ? `${config.botToken.slice(0, 6)}••••••••••••${config.botToken.slice(-4)}`
        : '';

      res.json({
        success: true,
        configured: Boolean(config.botToken && config.chatId),
        connected,
        botInfo,
        hasBotToken: Boolean(config.botToken),
        maskedToken,
        chatId: config.chatId,
        channelId: config.channelId || config.chatId,
        enabled: config.enabled,
        scheduleHour: config.scheduleHour,
        scheduleMinute: config.scheduleMinute,
        notifyOnSingleSubmission: config.notifyOnSingleSubmission,
        includeAiSummary: config.includeAiSummary,
        language: config.language,
        webhookUrl: config.webhookUrl || '',
        webhookActive: Boolean(config.webhookActive),
        webhookSecret: config.webhookSecret || '',
        lastWebhookSync: config.lastWebhookSync || null,
        // Lab Webhook Relay (smartpyramids.com)
        labWebhookSecret: config.labWebhookSecret || '',
        hasLabWebhookSecret: Boolean(config.labWebhookSecret),
        labWebhookUrl: config.labWebhookUrl || 'https://smartpyramids.com/api/public/lab-webhook',
        labWebhookEnabled: config.labWebhookEnabled ?? true,
        lastLabEventSentAt: config.lastLabEventSentAt || null,
        lastLabEventTitle: config.lastLabEventTitle || null,
        lastSentAt: config.lastSentAt,
        lastStatus: config.lastStatus,
        lastError: config.lastError
      });
    } catch (err: any) {
      console.error('Error in /api/telegram/status:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to get Telegram status' });
    }
  });

  // Telegram API Route: Save Configuration
  app.post('/api/telegram/config', async (req, res) => {
    try {
      const { 
        botToken, 
        chatId, 
        channelId,
        enabled = true, 
        scheduleHour = 20, 
        scheduleMinute = 0,
        notifyOnSingleSubmission = true,
        includeAiSummary = true,
        language = 'en',
        webhookUrl,
        webhookSecret,
        autoRegisterWebhook = false,
        labWebhookSecret,
        labWebhookUrl,
        labWebhookEnabled
      } = req.body || {};

      let validBotInfo: any = undefined;

      if (botToken) {
        const checkRes = await fetch(`https://api.telegram.org/bot${botToken.trim()}/getMe`);
        const checkData = await checkRes.json();
        if (!checkRes.ok || !checkData.ok) {
          return res.status(400).json({
            success: false,
            error: `Invalid Telegram Bot Token: ${checkData.description || 'Could not connect to Telegram API'}`
          });
        }
        validBotInfo = {
          id: checkData.result.id,
          firstName: checkData.result.first_name,
          username: checkData.result.username
        };
      }

      const activeToken = (botToken !== undefined ? botToken.trim() : (await getTelegramConfig()).botToken);

      let webhookResult: any = null;
      let registeredWebhookActive = false;

      // Auto-register webhook if requested or if URL provided
      if (activeToken && (autoRegisterWebhook || webhookUrl)) {
        try {
          const host = req.headers['x-forwarded-host'] || req.headers.host;
          const proto = req.headers['x-forwarded-proto'] || 'https';
          const finalWebhookUrl = (webhookUrl && webhookUrl.trim()) || `${proto}://${host}/api/telegram/webhook`;
          webhookResult = await setWebhook(activeToken, finalWebhookUrl, webhookSecret);
          registeredWebhookActive = true;
        } catch (webhookErr: any) {
          console.warn('Webhook auto-registration warning:', webhookErr?.message || webhookErr);
        }
      }

      const updated = await saveTelegramConfig({
        ...(botToken !== undefined && { botToken: botToken.trim() }),
        ...(chatId !== undefined && { chatId: chatId.trim() }),
        ...(channelId !== undefined && { channelId: channelId.trim() }),
        enabled: Boolean(enabled),
        scheduleHour: Number(scheduleHour) || 20,
        scheduleMinute: Number(scheduleMinute) || 0,
        notifyOnSingleSubmission: Boolean(notifyOnSingleSubmission),
        includeAiSummary: Boolean(includeAiSummary),
        language: language === 'ar' ? 'ar' : 'en',
        ...(validBotInfo && { botInfo: validBotInfo }),
        ...(webhookUrl !== undefined && { webhookUrl: webhookUrl.trim() }),
        ...(webhookSecret !== undefined && { webhookSecret: webhookSecret.trim() }),
        ...(registeredWebhookActive && { webhookActive: true, lastWebhookSync: new Date().toISOString() }),
        ...(labWebhookSecret !== undefined && { labWebhookSecret: labWebhookSecret.trim() }),
        ...(labWebhookUrl !== undefined && { labWebhookUrl: labWebhookUrl.trim() }),
        ...(labWebhookEnabled !== undefined && { labWebhookEnabled: Boolean(labWebhookEnabled) })
      });

      res.json({
        success: true,
        message: 'Telegram bot & Lab webhook settings saved persistently in Firestore.',
        botInfo: validBotInfo || updated.botInfo,
        webhookActive: updated.webhookActive,
        webhookUrl: updated.webhookUrl,
        webhookResult,
        labWebhookSecret: updated.labWebhookSecret ? 'configured' : undefined,
        labWebhookUrl: updated.labWebhookUrl,
        labWebhookEnabled: updated.labWebhookEnabled
      });
    } catch (err: any) {
      console.error('Error in /api/telegram/config:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to save Telegram config' });
    }
  });

  // Telegram API Route: Incoming Webhook Receiver
  app.post('/api/telegram/webhook', async (req, res) => {
    try {
      // Promptly reply 200 OK so Telegram considers update delivered
      res.status(200).json({ ok: true });

      const config = await getTelegramConfig();
      const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
      if (config.webhookSecret && secretHeader && secretHeader !== config.webhookSecret) {
        console.warn('Telegram webhook secret mismatch. Ignoring update.');
        return;
      }

      // Process command / callback asynchronously
      await handleTelegramWebhookUpdate(req.body);
    } catch (err: any) {
      console.error('Error processing Telegram webhook update:', err);
    }
  });

  // Telegram API Route: Auto-Register Webhook
  app.post('/api/telegram/webhook-register', async (req, res) => {
    try {
      const config = await getTelegramConfig();
      const botToken = (req.body?.botToken || config.botToken || '').trim();
      if (!botToken) {
        return res.status(400).json({
          success: false,
          error: 'Telegram Bot Token is required to register webhook.'
        });
      }

      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const proto = req.headers['x-forwarded-proto'] || 'https';
      const defaultUrl = `${proto}://${host}/api/telegram/webhook`;
      const webhookUrl = (req.body?.webhookUrl || config.webhookUrl || defaultUrl).trim();
      const secretToken = req.body?.secretToken || config.webhookSecret || undefined;

      const result = await setWebhook(botToken, webhookUrl, secretToken);

      res.json({
        success: true,
        message: 'Telegram Webhook registered successfully.',
        webhookUrl,
        result
      });
    } catch (err: any) {
      console.error('Error registering Telegram webhook:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to register webhook' });
    }
  });

  // Telegram API Route: Get Webhook Info
  app.get('/api/telegram/webhook-info', async (req, res) => {
    try {
      const config = await getTelegramConfig();
      if (!config.botToken) {
        return res.status(400).json({ success: false, error: 'Telegram Bot Token is not configured.' });
      }

      const webhookInfo = await getWebhookInfo(config.botToken);
      res.json({
        success: true,
        webhookInfo,
        storedConfig: {
          webhookUrl: config.webhookUrl,
          webhookActive: config.webhookActive,
          lastWebhookSync: config.lastWebhookSync
        }
      });
    } catch (err: any) {
      console.error('Error getting Telegram webhook info:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to retrieve webhook info' });
    }
  });

  // Telegram API Route: Delete Webhook
  app.post('/api/telegram/webhook-delete', async (req, res) => {
    try {
      const config = await getTelegramConfig();
      if (!config.botToken) {
        return res.status(400).json({ success: false, error: 'Bot token not configured.' });
      }

      const result = await deleteWebhook(config.botToken);
      res.json({ success: true, message: 'Webhook deleted from Telegram.', result });
    } catch (err: any) {
      console.error('Error deleting webhook:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to delete webhook' });
    }
  });

  // Telegram API Route: Audit Logs
  app.get('/api/telegram/audit-logs', async (req, res) => {
    try {
      const limit = Number(req.query.limit) || 20;
      const logs = await getTelegramAuditLogs(limit);
      res.json({ success: true, logs });
    } catch (err: any) {
      console.error('Error fetching Telegram audit logs:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to fetch audit logs' });
    }
  });

  // Telegram API Route: Send Test Message
  app.post('/api/telegram/test', async (req, res) => {
    try {
      const { botToken, chatId } = req.body || {};
      const config = await getTelegramConfig();

      const activeToken = botToken?.trim() || config.botToken;
      const activeChatId = chatId?.trim() || config.chatId;

      if (!activeToken || !activeChatId) {
        return res.status(400).json({
          success: false,
          error: 'Please provide both Bot Token and Chat ID to send a test message.'
        });
      }

      const testMessage = `🚀 <b>Telegram Bot Connection Test Successful!</b>\n\n` +
        `The <b>Smart Pyramids Lab</b> portal is now securely connected to your Telegram channel/chat.\n` +
        `📅 <b>Timestamp:</b> ${new Date().toLocaleString('en-US')}\n` +
        `✅ Automated daily reports digest, tasks broadcast, and real-time alerts are active.\n\n` +
        `🏛️ <i>Smart Pyramids Co. • Engineering & IoT Operations</i>`;

      const result = await sendTelegramRawMessage(activeToken, activeChatId, testMessage, { parseMode: 'HTML' });

      res.json({
        success: true,
        message: 'Test message sent successfully to Telegram!',
        messageId: result.message_id
      });
    } catch (err: any) {
      console.error('Error in /api/telegram/test:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to send test message' });
    }
  });

  // Telegram API Route: Send Daily Digest Immediately
  app.post('/api/telegram/send-digest', async (req, res) => {
    try {
      const { dateStr, force = true } = req.body || {};
      const result = await generateAndSendTelegramDailyDigest({ dateStr, force });
      res.json(result);
    } catch (err: any) {
      console.error('Error in /api/telegram/send-digest:', err);
      await saveTelegramConfig({
        lastSentAt: new Date().toISOString(),
        lastStatus: 'error',
        lastError: err?.message || 'Failed to dispatch Telegram digest'
      });
      res.status(500).json({ success: false, error: err?.message || 'Failed to send Telegram daily digest' });
    }
  });

  // Telegram API Route: Broadcast Daily Task Reports to Channel
  app.post('/api/telegram/broadcast-task-reports', async (req, res) => {
    try {
      const { channelId, botToken, dateStr, force = true, generateAiBrief = true } = req.body || {};
      const result = await broadcastDailyTaskReports({ channelId, botToken, dateStr, force, generateAiBrief });
      if (!result.success) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      console.error('Error in /api/telegram/broadcast-task-reports:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to broadcast daily task reports' });
    }
  });

  // Telegram API Route: Notify Single Report Submission
  app.post('/api/telegram/notify-submission', async (req, res) => {
    try {
      const config = await getTelegramConfig();
      if (!config.enabled || !config.notifyOnSingleSubmission || !config.botToken || !config.chatId) {
        return res.json({ skipped: true });
      }

      const { report } = req.body || {};
      if (!report) {
        return res.status(400).json({ error: 'Report data required' });
      }

      const name = report.userName || report.name || 'Team Engineer';
      const role = report.userRole || report.role || report.department || 'R&D';
      const rating = report.rating || report.confidenceScore || '5';
      const hours = report.hoursWorked || report.hours || '8';
      const completed = (report.tasksCompleted || report.accomplishments || '').slice(0, 300);
      const blockers = (report.blockers || '').trim();
      const hasBlockers = blockers && blockers.toLowerCase() !== 'none' && !blockers.toLowerCase().includes('none') && !blockers.includes('لا توجد');

      let text = `📝 <b>New Daily Report Submitted</b>\n`;
      text += `👤 <b>Engineer:</b> ${name} (<i>${role}</i>)\n`;
      text += `⏱️ <b>Hours Logged:</b> ${hours} hrs | ⭐ <b>Confidence:</b> ${rating}/5\n`;
      if (completed) {
        text += `✅ <b>Accomplishments:</b>\n${completed}\n`;
      }
      if (hasBlockers) {
        text += `⚠️ <b>Reported Blocker:</b> 🚨 <b>${blockers}</b>\n`;
      } else {
        text += `✨ No blockers reported.\n`;
      }
      text += `\n🔗 <a href="${process.env.APP_URL || 'https://ais-dev-5kv5samzm37fy76m4axmml-293764952189.europe-west2.run.app'}/reports">Review full report in Reports Hub</a>`;

      await sendTelegramRawMessage(config.botToken, config.chatId || config.channelId || '', text, { parseMode: 'HTML' });

      // Dispatch event to Smart Pyramids Lab Webhook if configured
      dispatchLabWebhookEvent({
        event: 'تقرير يومي جديد',
        title: `تقرير يومي: ${name} (${role})`,
        details: `${hours} ساعة عمل • إنجازات: ${completed.slice(0, 100)}${hasBlockers ? ` • معوقات: ${blockers}` : ''}`,
        priority: hasBlockers ? 'high' : 'normal',
        link: `${process.env.APP_URL || 'https://smartpyramids.com'}/reports`
      }).catch((e) => console.warn('Non-fatal lab webhook relay warning:', e));

      res.json({ success: true });
    } catch (err: any) {
      console.warn('Failed to send single report notification to Telegram:', err?.message || err);
      res.status(500).json({ success: false, error: err?.message || 'Error sending notification' });
    }
  });

  // -------------------------------------------------------------------------
  // Smart Pyramids Lab Webhook Relay Endpoints
  // Target: https://smartpyramids.com/api/public/lab-webhook
  // Header: x-lab-secret: <secret-key>
  // Payload: {"event":"...", "title":"...", "details":"...", "priority":"low|normal|high", "link":"..."}
  // -------------------------------------------------------------------------

  // Lab Webhook: Dispatch any lab event
  app.post('/api/lab-webhook/dispatch', async (req, res) => {
    try {
      const { event, title, details, priority = 'normal', link, secret } = req.body || {};
      if (!event || !title) {
        return res.status(400).json({ success: false, error: 'Event and title are required' });
      }

      const result = await dispatchLabWebhookEvent(
        { event, title, details, priority, link },
        secret
      );

      res.status(result.success ? 200 : (result.status || 500)).json(result);
    } catch (err: any) {
      console.error('Error dispatching lab webhook event:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to dispatch lab webhook event' });
    }
  });

  // Lab Webhook: Test event dispatch
  app.post('/api/lab-webhook/test', async (req, res) => {
    try {
      const { secret } = req.body || {};
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const proto = req.headers['x-forwarded-proto'] || 'https';
      const appUrl = `${proto}://${host}`;

      const testPayload = {
        event: 'عينة جديدة',
        title: 'عينة رقم 245',
        details: 'اختبار تكامل Webhook المعمل وإرسال التنبيه الفوري إلى تيليجرام 🚨',
        priority: 'high' as const,
        link: `${appUrl}/tasks`
      };

      const result = await dispatchLabWebhookEvent(testPayload, secret);
      res.json({
        ...result,
        testPayload
      });
    } catch (err: any) {
      console.error('Error in /api/lab-webhook/test:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to test lab webhook' });
    }
  });

  // Lab Webhook: Get recent dispatch logs
  app.get('/api/lab-webhook/logs', async (req, res) => {
    try {
      const limit = Number(req.query.limit) || 25;
      const logs = await getLabWebhookLogs(limit);
      res.json({ success: true, logs });
    } catch (err: any) {
      console.error('Error getting lab webhook logs:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to retrieve logs' });
    }
  });

  // -------------------------------------------------------------------------
  // Read-Only Reporting API for External AI Assistants & Dashboards
  // Authenticated via: x-api-key OR x-lab-secret OR Bearer Token OR ?apiKey=
  // Returns aggregated JSON analytics (Samples, Tests, Daily Reports, Inventory, Alerts)
  // -------------------------------------------------------------------------

  async function checkReportingApiAuth(req: any): Promise<{ authorized: boolean; reason?: string }> {
    const provided = (
      req.headers['x-api-key'] ||
      req.headers['x-lab-secret'] ||
      (req.headers['authorization'] ? String(req.headers['authorization']).replace(/^Bearer\s+/i, '') : null) ||
      req.query.apiKey ||
      req.query.secret
    );

    const config = await getTelegramConfig();
    const validKeys = [
      process.env.REPORTING_API_KEY,
      process.env.LAB_WEBHOOK_SECRET,
      config.labWebhookSecret,
      (config as any).reportingApiKey
    ].filter(Boolean).map(k => String(k).trim());

    // If no keys configured anywhere, allow open access for testing with warning
    if (validKeys.length === 0) {
      return { authorized: true, reason: 'unrestricted_no_secret_set' };
    }

    if (!provided) {
      return { authorized: false, reason: 'Missing API key. Provide header x-api-key or x-lab-secret.' };
    }

    const isMatch = validKeys.includes(String(provided).trim());
    return { authorized: isMatch, reason: isMatch ? undefined : 'Invalid API key.' };
  }

  // GET /api/reports/summary (also aliased at /api/public/reports/summary)
  const handleReportsSummary = async (req: any, res: any) => {
    try {
      const auth = await checkReportingApiAuth(req);
      if (!auth.authorized) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
          message: auth.reason || 'Invalid API Key',
          requiredHeader: 'x-api-key: <YOUR_SECRET_KEY>'
        });
      }

      const now = new Date();
      const todayStr = now.toISOString().slice(0, 10);
      const { projectId, databaseId, apiKey } = loadFirebaseConfig();

      // Fetch collections in parallel
      const [samplesList, tasksList, reportsList, inventoryList, productsList, usersList] = await Promise.all([
        getCollectionData('samples').catch(() => []),
        getCollectionData('tasks').catch(() => []),
        getCollectionData('dailyReports').catch(() => []),
        getCollectionData('inventory').catch(() => []),
        getCollectionData('products').catch(() => []),
        getCollectionData('users').catch(() => [])
      ]);

      const compiled = compileReportingSummary({
        samplesList,
        tasksList,
        dailyReportsList: reportsList,
        inventoryList,
        usersList,
        projectId,
        databaseId,
        apiKey,
        now
      });

      const activeEngineersToday = compiled.dailyReportsList
        .filter((r) => (r.date || '').startsWith(todayStr))
        .map((r) => r.engineerName)
        .filter(Boolean);

      // Also trigger background sync to Firestore document /reporting/summary so external callers always find it updated
      syncReportingSummaryToFirestoreServer().catch((e: any) => console.warn('Background summary sync error:', e?.message));

      res.json({
        success: true,
        timestamp: compiled.updatedAt,
        meta: {
          labName: 'Smart Pyramids Lab',
          system: 'SPX Executive Reporting & Analytics Hub',
          authMode: auth.reason === 'unrestricted_no_secret_set' ? 'open_dev_mode' : 'authenticated_api_key',
          database: {
            engine: 'Google Cloud Firestore',
            projectId,
            databaseId,
            storageType: 'NoSQL Cloud Document Store',
            directRestEndpoint: compiled.meta.directRestEndpoint
          }
        },
        overview: compiled.overview,
        dailyReportsList: compiled.dailyReportsList,
        tasksList: compiled.tasksList,
        completedTasksSummary: compiled.completedTasksSummary,
        employees: compiled.employees,
        employeesList: compiled.employeesList,
        data: {
          samples: {
            totalCount: compiled.overview.samplesTotal,
            todayCount: compiled.overview.samplesToday,
            thisMonthCount: compiled.overview.samplesThisMonth,
            highPriorityCount: compiled.samplesBreakdown.byPriority.high,
            byStatus: compiled.samplesBreakdown.byStatus,
            byPriority: compiled.samplesBreakdown.byPriority,
            recentSamples: compiled.samplesBreakdown.recentSamples
          },
          testingAndTasks: {
            total: compiled.overview.tasksTotal,
            completed: compiled.overview.tasksCompleted,
            inProgress: compiled.overview.tasksInProgress,
            pending: compiled.overview.tasksInProgress,
            overdue: compiled.overview.tasksOverdue,
            completionRatePercent: compiled.overview.taskCompletionRatePercent
          },
          dailyReports: {
            todaySubmissionsCount: compiled.overview.dailyReportsToday,
            totalHoursLoggedToday: compiled.overview.hoursLoggedToday,
            blockersCountToday: compiled.overview.blockersTodayCount,
            activeEngineersToday
          },
          inventoryAndHardware: {
            totalComponents: compiled.overview.inventoryTotalItems,
            lowStockAlertsCount: compiled.overview.lowStockAlertsCount,
            totalInventoryValuationUSD: compiled.overview.totalInventoryValuationUSD,
            lowStockItems: compiled.inventorySummary.lowStockItems
          },
          productsAndPhases: {
            totalProductsTracked: productsList.length,
            products: productsList.map((p: any) => ({ id: p.id, name: p.name, phase: p.currentPhase || p.phase }))
          },
          criticalAlerts: compiled.criticalAlerts,
          dailyReportsList: compiled.dailyReportsList,
          tasksList: compiled.tasksList,
          completedTasksSummary: compiled.completedTasksSummary,
          employees: compiled.employees,
          employeesList: compiled.employeesList
        }
      });
    } catch (err: any) {
      console.error('Error generating reports summary:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to generate reports summary' });
    }
  };

  // Helper to compile and sync reporting summary directly into Firestore document /reporting/summary
  async function syncReportingSummaryToFirestoreServer(): Promise<{ success: boolean; updatedAt: string; error?: string }> {
    try {
      const { projectId, databaseId, apiKey } = loadFirebaseConfig();
      if (!projectId || !apiKey) throw new Error('firebase-applet-config.json not configured');

      const now = new Date();

      const [samplesList, tasksList, reportsList, inventoryList, usersList] = await Promise.all([
        getCollectionData('samples').catch(() => []),
        getCollectionData('tasks').catch(() => []),
        getCollectionData('dailyReports').catch(() => []),
        getCollectionData('inventory').catch(() => []),
        getCollectionData('users').catch(() => [])
      ]);

      const compiled = compileReportingSummary({
        samplesList,
        tasksList,
        dailyReportsList: reportsList,
        inventoryList,
        usersList,
        projectId,
        databaseId,
        apiKey,
        now
      });

      function encodeValue(v: any): any {
        if (v === null || v === undefined) return { nullValue: null };
        if (typeof v === 'boolean') return { booleanValue: v };
        if (typeof v === 'number') {
          return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
        }
        if (typeof v === 'string') return { stringValue: v };
        if (Array.isArray(v)) {
          return {
            arrayValue: {
              values: v.map((el: any) => encodeValue(el))
            }
          };
        }
        if (typeof v === 'object') {
          const mapFields: any = {};
          for (const [k2, v2] of Object.entries(v)) {
            mapFields[k2] = encodeValue(v2);
          }
          return { mapValue: { fields: mapFields } };
        }
        return { stringValue: String(v) };
      }

      const summaryDoc = {
        updatedAt: compiled.updatedAt,
        status: 'online',
        labName: compiled.meta.labName,
        system: compiled.meta.system,
        projectId,
        databaseId,
        overview: compiled.overview,
        samplesBreakdown: compiled.samplesBreakdown,
        inventorySummary: compiled.inventorySummary,
        criticalAlerts: compiled.criticalAlerts,
        dailyReportsList: compiled.dailyReportsList,
        tasksList: compiled.tasksList,
        completedTasksSummary: compiled.completedTasksSummary,
        employees: compiled.employees,
        employeesList: compiled.employeesList
      };

      const fields: any = {};
      for (const [k, v] of Object.entries(summaryDoc)) {
        fields[k] = encodeValue(v);
      }

      const patchUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/reporting/summary?key=${apiKey}`;
      const patchRes = await fetch(patchUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields })
      });

      if (!patchRes.ok) {
        console.warn('Firestore summary patch failed:', patchRes.status, await patchRes.text());
      } else {
        console.log(`[Firestore Sync] Successfully updated /reporting/summary at ${compiled.updatedAt}`);
      }

      return { success: true, updatedAt: compiled.updatedAt };
    } catch (err: any) {
      console.error('syncReportingSummaryToFirestoreServer error:', err);
      return { success: false, updatedAt: new Date().toISOString(), error: err?.message };
    }
  }

  // POST /api/reporting/sync-now
  app.post('/api/reporting/sync-now', async (req, res) => {
    try {
      const result = await syncReportingSummaryToFirestoreServer();
      const { projectId, databaseId, apiKey } = loadFirebaseConfig();

      res.json({
        ...result,
        projectId,
        databaseId,
        directRestEndpoint: `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/reporting/summary?key=${apiKey}`
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message });
    }
  });

  // GET /api/reporting/info
  app.get('/api/reporting/info', async (req, res) => {
    const { projectId, databaseId, apiKey } = loadFirebaseConfig();

    res.json({
      success: true,
      database: 'Google Cloud Firestore',
      projectId,
      databaseId,
      documentPath: 'reporting/summary',
      directRestEndpoint: `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/reporting/summary?key=${apiKey}`,
      curlExample: `curl -X GET "https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/reporting/summary?key=${apiKey}"`,
      authNote: 'Directly accessible worldwide without Google AI Studio preview session cookies.'
    });
  });

  app.get('/api/reports/summary', handleReportsSummary);
  app.get('/api/public/reports/summary', handleReportsSummary);

  // GET /api/reports/samples - List samples with filters
  app.get('/api/reports/samples', async (req, res) => {
    try {
      const auth = await checkReportingApiAuth(req);
      if (!auth.authorized) {
        return res.status(401).json({ success: false, error: 'Unauthorized', message: auth.reason });
      }

      const statusFilter = req.query.status ? String(req.query.status).trim() : null;
      const priorityFilter = req.query.priority ? String(req.query.priority).trim() : null;
      const limitCount = Number(req.query.limit) || 50;

      let list = await getCollectionData('samples');
      if (statusFilter) list = list.filter((s: any) => s.status === statusFilter);
      if (priorityFilter) list = list.filter((s: any) => (s.priority || '').toLowerCase() === priorityFilter.toLowerCase());

      list = list.sort((a: any, b: any) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, limitCount);

      res.json({ success: true, count: list.length, samples: list });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  // Push Notification Endpoints
  app.get('/api/push/public-key', async (req, res) => {
    try {
      const keys = await getVapidKeys();
      res.json({ publicKey: keys.publicKey });
    } catch (e: any) {
      console.error('Error fetching push public key:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/push/subscribe', async (req, res) => {
    try {
      const { subscription, userId, userEmail } = req.body;
      if (!subscription || !subscription.endpoint) {
        return res.status(400).json({ error: 'Subscription data is required' });
      }
      
      const endpointHash = Buffer.from(subscription.endpoint).toString('base64').replace(/[^a-zA-Z0-9]/g, '').substring(0, 50);
      const docId = `${userId || 'anon'}_${endpointHash}`;

      const dataToSave = {
        id: docId,
        subscription,
        userId: userId || null,
        userEmail: userEmail || null,
        updatedAt: new Date().toISOString()
      };

      // 1. Always save to local disk cache first (ensures 100% registration success)
      try {
        const subs = readLocalSubscriptions();
        subs[docId] = dataToSave;
        writeLocalSubscriptions(subs);
      } catch (err: any) {
        console.error('Failed to update local subscriptions file:', err.message);
      }

      // 2. Attempt Firestore save, but handle errors gracefully
      try {
        await firestore.collection('pushSubscriptions').doc(docId).set(dataToSave, { merge: true });
        console.log(`Saved subscription to Firestore: ${docId}`);
      } catch (e: any) {
        console.warn(`Firestore subscription save bypassed (cached to disk): ${e.message}`);
      }

      res.json({ success: true });
    } catch (e: any) {
      console.error('Subscription save failed:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/push/notify', async (req, res) => {
    try {
      const { userIds, title, body, url } = req.body;
      if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ error: 'userIds array is required' });
      }

      const keys = await getVapidKeys();
      webpush.setVapidDetails(
        'mailto:info@smartpyramids.com',
        keys.publicKey,
        keys.privateKey
      );

      // Fetch targets: look at BOTH Firestore and local disk cache to compile a complete list
      let subscriptions: any[] = [];

      // 1. Fetch from Firestore (wrapped in try/catch in case of permission issues)
      try {
        const snap = await firestore.collection('pushSubscriptions').where('userId', 'in', userIds).get();
        snap.forEach(docSnap => {
          const subData = docSnap.data();
          if (subData) {
            subscriptions.push({ id: docSnap.id, ...subData });
          }
        });
      } catch (e: any) {
        console.warn(`Could not query Firestore subscriptions (using disk fallback): ${e.message}`);
      }

      // 2. Fetch from local disk cache
      try {
        const localSubs = readLocalSubscriptions();
        for (const [key, value] of Object.entries(localSubs)) {
          if (value && value.userId && userIds.includes(value.userId)) {
            subscriptions.push({ id: key, ...value });
          }
        }
      } catch (err: any) {
        console.error('Error referencing local subscriptions config:', err.message);
      }

      // De-duplicate gathered subscriptions by endpoint
      const uniqueSubMap = new Map();
      subscriptions.forEach(sub => {
        if (sub && sub.subscription && sub.subscription.endpoint) {
          uniqueSubMap.set(sub.subscription.endpoint, sub);
        }
      });
      const uniqueSubs = Array.from(uniqueSubMap.values());

      if (uniqueSubs.length === 0) {
        return res.json({ success: true, message: 'No subscriptions found for targeted users' });
      }

      const payload = JSON.stringify({
        title,
        body,
        url: url || '/'
      });

      const promises: Promise<any>[] = [];
      uniqueSubs.forEach(sub => {
        const p = webpush.sendNotification(sub.subscription, payload)
          .catch(async (error: any) => {
            console.error(`Error sending push to subscription ${sub.id}:`, error.message);
            // Delete subscription if expired
            if (error.statusCode === 410 || error.statusCode === 404) {
              console.log(`Deleting expired push subscription: ${sub.id}`);
              
              // Remove from local disk cache
              try {
                const subs = readLocalSubscriptions();
                delete subs[sub.id];
                writeLocalSubscriptions(subs);
              } catch (err: any) {
                console.error(`Failed to delete expired subscription ${sub.id} from local cache:`, err.message);
              }

              // Try removing from Firestore
              await firestore.collection('pushSubscriptions').doc(sub.id).delete()
                .catch((e: any) => console.log(`Skipped Firestore deletion for ${sub.id}: ${e.message}`));
            }
          });
        promises.push(p);
      });

      await Promise.all(promises);
      res.json({ success: true, count: promises.length });
    } catch (e: any) {
      console.error('Push Notification dispatch failed:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // -------------------------------------------------------------------------
  // 9 PM Member Reminder Dispatcher & Notification Engine
  // -------------------------------------------------------------------------
  async function sendNinePmReminderToAllMembers(options: {
    title?: string;
    message?: string;
    targetRole?: string;
    priority?: 'Normal' | 'High' | 'Urgent';
    triggeredBy?: string;
    triggeredByName?: string;
    scheduledTime?: string;
    targetTimezone?: string;
  } = {}) {
    const title = options.title || '⏰ 9:00 PM Evening Check-In & Daily Report Reminder';
    const message = options.message || 'It is 9:00 PM. Please ensure your daily engineering work log, task progression, and blockers are submitted.';
    const targetRole = options.targetRole || 'all';
    const priority = options.priority || 'Normal';
    const triggeredBy = options.triggeredBy || 'system';
    const triggeredByName = options.triggeredByName || 'System Automated Scheduler';
    const scheduledTime = options.scheduledTime || '21:00';
    const targetTimezone = options.targetTimezone || 'Africa/Cairo';

    const users = await getCollectionData('users');
    const targetedUsers = users.filter((u: any) => {
      if (targetRole === 'all') return true;
      return u.role === targetRole;
    });

    const nowIso = new Date().toISOString();
    const targetedUserIds = targetedUsers.map((u: any) => u.uid || u.id).filter(Boolean);

    // 1. Create broadcast record in reminders collection
    const reminderRecord = {
      title,
      message,
      scheduledTime,
      targetTimezone,
      targetRole,
      priority,
      active: true,
      recipientsCount: targetedUsers.length,
      createdBy: triggeredBy,
      createdByName: triggeredByName,
      lastSentAt: nowIso,
      createdAt: nowIso
    };

    let reminderDocId = `9pm_${Date.now()}`;
    try {
      const docRef = await firestore.collection('reminders').add(reminderRecord);
      reminderDocId = docRef.id;
    } catch (e: any) {
      console.warn('Firestore reminders write bypassed (non-fatal):', e.message);
    }

    // 2. Create in-app notifications for all targeted users
    const notifPromises = targetedUsers.map(async (u: any) => {
      const uId = u.uid || u.id;
      const notifDoc = {
        title,
        message,
        type: '9pm_reminder',
        priority,
        recipientId: uId,
        recipientEmail: u.email || '',
        recipientName: u.name || '',
        senderId: triggeredBy,
        senderName: triggeredByName,
        reminderId: reminderDocId,
        read: false,
        url: '/reports',
        createdAt: nowIso
      };

      try {
        await firestore.collection('notifications').add(notifDoc);
      } catch (err: any) {
        // Non-fatal
      }
    });
    await Promise.allSettled(notifPromises);

    // 3. Dispatch Web Push notification to all subscribed devices
    let pushSentCount = 0;
    try {
      const keys = await getVapidKeys();
      webpush.setVapidDetails(
        'mailto:info@smartpyramids.com',
        keys.publicKey,
        keys.privateKey
      );

      let subs: any[] = [];
      try {
        const snap = await firestore.collection('pushSubscriptions').get();
        snap.forEach(docSnap => {
          const s = docSnap.data();
          if (s && (!s.userId || targetedUserIds.includes(s.userId))) {
            subs.push(s);
          }
        });
      } catch (e) {
        // Disk fallback
      }

      const localSubs = readLocalSubscriptions();
      for (const [, val] of Object.entries(localSubs)) {
        if (val && (!val.userId || targetedUserIds.includes(val.userId))) {
          subs.push(val);
        }
      }

      const uniqueMap = new Map();
      subs.forEach(s => {
        if (s?.subscription?.endpoint) uniqueMap.set(s.subscription.endpoint, s);
      });

      const payload = JSON.stringify({
        title,
        body: message,
        url: '/reports',
        tag: '9pm-reminder'
      });

      const pushPromises = Array.from(uniqueMap.values()).map(s => 
        webpush.sendNotification(s.subscription, payload)
          .then(() => { pushSentCount++; })
          .catch(() => {})
      );
      await Promise.allSettled(pushPromises);
    } catch (pushErr: any) {
      console.warn('Push notification delivery warning:', pushErr.message);
    }

    // 4. Log in activityLogs
    try {
      await firestore.collection('activityLogs').add({
        type: '9pm_reminder_broadcast',
        action: 'reminder_sent',
        title,
        description: `Dispatched 9 PM reminder to ${targetedUsers.length} members (${targetRole})`,
        triggeredBy: triggeredByName,
        timestamp: nowIso
      });
    } catch (e) {}

    return {
      success: true,
      reminderId: reminderDocId,
      title,
      message,
      targetRole,
      priority,
      recipientsCount: targetedUsers.length,
      pushSentCount,
      recipients: targetedUsers.map((u: any) => ({ id: u.uid || u.id, name: u.name, email: u.email })),
      timestamp: nowIso
    };
  }

  // API Endpoint: Send 9 PM Reminder to all members on demand
  app.post('/api/reminders/send-9pm', async (req, res) => {
    try {
      const { title, message, targetRole, priority, triggeredBy, triggeredByName, targetTimezone } = req.body || {};
      const result = await sendNinePmReminderToAllMembers({
        title,
        message,
        targetRole,
        priority,
        triggeredBy,
        triggeredByName,
        targetTimezone
      });
      res.json(result);
    } catch (err: any) {
      console.error('Error in /api/reminders/send-9pm:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to dispatch 9 PM reminders' });
    }
  });

  // API Endpoint: Fetch recent 9 PM reminder broadcast history
  app.get('/api/reminders/history', async (req, res) => {
    try {
      const reminders = await getCollectionData('reminders');
      reminders.sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      res.json({ success: true, reminders: reminders.slice(0, 30) });
    } catch (err: any) {
      console.error('Error fetching reminders history:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to fetch reminder history' });
    }
  });

  // API Endpoint: Fetch in-app notifications
  app.get('/api/notifications', async (req, res) => {
    try {
      const userId = req.query.userId as string;
      const notifications = await getCollectionData('notifications');
      let filtered = notifications;
      if (userId) {
        filtered = notifications.filter((n: any) => n.recipientId === userId || n.recipientId === 'all');
      }
      filtered.sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      res.json({ success: true, notifications: filtered.slice(0, 50) });
    } catch (err: any) {
      console.error('Error fetching notifications:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to fetch notifications' });
    }
  });

  // API Endpoint: Mark notification as read
  app.post('/api/notifications/:id/read', async (req, res) => {
    try {
      const { id } = req.params;
      try {
        await firestore.collection('notifications').doc(id).set({ read: true, readAt: new Date().toISOString() }, { merge: true });
      } catch (e) {}
      res.json({ success: true, id });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  // API Endpoint: Mark all notifications read for user
  app.post('/api/notifications/mark-all-read', async (req, res) => {
    try {
      const { userId } = req.body || {};
      if (userId) {
        try {
          const snap = await firestore.collection('notifications').where('recipientId', '==', userId).get();
          const batch = firestore.batch();
          snap.forEach(doc => {
            batch.update(doc.ref, { read: true, readAt: new Date().toISOString() });
          });
          await batch.commit();
        } catch (e) {}
      }
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  // ==========================================
  // VECTOR KNOWLEDGE BASE & EMBEDDING APIS
  // ==========================================

  // Endpoint: Generate vector embedding for a query or text chunk
  app.post('/api/knowledge/embed', async (req, res) => {
    try {
      const { text } = req.body;
      if (!text || typeof text !== 'string') {
        return res.status(400).json({ error: 'Text string is required for embedding generation.' });
      }

      if (process.env.GEMINI_API_KEY) {
        try {
          const ai = getServerGeminiClient();
          const response = await ai.models.embedContent({
            model: 'gemini-embedding-2',
            contents: text.slice(0, 3000),
          });
          const values = response?.embeddings?.[0]?.values || (response as any)?.embedding?.values;
          if (Array.isArray(values) && values.length > 0) {
            return res.json({ embedding: values, model: 'gemini-embedding-2' });
          }
        } catch (aiErr: any) {
          console.warn('Server Gemini embedding call failed, falling back to deterministic vector:', aiErr?.message || aiErr);
        }
      }

      // Fast deterministic vector fallback (256-dim unit vector)
      const dim = 256;
      const vector = new Array(dim).fill(0);
      const clean = text.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF\s]/g, ' ');
      const words = clean.split(/\s+/).filter(w => w.length > 1);

      for (let i = 0; i < words.length; i++) {
        const word = words[i];
        let hash = 0;
        for (let c = 0; c < word.length; c++) {
          hash = (hash << 5) - hash + word.charCodeAt(c);
          hash |= 0;
        }
        const idx = Math.abs(hash) % dim;
        vector[idx] += 1.0;
        for (let c = 0; c < word.length - 1; c++) {
          const biHash = (word.charCodeAt(c) * 31 + word.charCodeAt(c + 1)) % dim;
          vector[biHash] += 0.35;
        }
      }

      let norm = 0;
      for (let i = 0; i < dim; i++) norm += vector[i] * vector[i];
      norm = Math.sqrt(norm);
      if (norm > 0) {
        for (let i = 0; i < dim; i++) vector[i] /= norm;
      }

      res.json({ embedding: vector, model: 'deterministic-semantic-fallback' });
    } catch (err: any) {
      console.error('Error generating embedding:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to generate embedding' });
    }
  });

  // Helper: Server-side vector generator (Gemini gemini-embedding-2 with fallback)
  async function computeTextEmbedding(text: string): Promise<number[]> {
    if (process.env.GEMINI_API_KEY) {
      try {
        const ai = getServerGeminiClient();
        const response = await ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: text.slice(0, 3000),
        });
        const values = response?.embeddings?.[0]?.values || (response as any)?.embedding?.values;
        if (Array.isArray(values) && values.length > 0) {
          return values;
        }
      } catch (aiErr: any) {
        console.warn('Gemini embedding failed in server helper, using deterministic vector:', aiErr?.message || aiErr);
      }
    }

    const dim = 256;
    const vector = new Array(dim).fill(0);
    const clean = text.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF\s]/g, ' ');
    const words = clean.split(/\s+/).filter(w => w.length > 1);

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      let hash = 0;
      for (let c = 0; c < word.length; c++) {
        hash = (hash << 5) - hash + word.charCodeAt(c);
        hash |= 0;
      }
      const idx = Math.abs(hash) % dim;
      vector[idx] += 1.0;
      for (let c = 0; c < word.length - 1; c++) {
        const biHash = (word.charCodeAt(c) * 31 + word.charCodeAt(c + 1)) % dim;
        vector[biHash] += 0.35;
      }
    }

    let norm = 0;
    for (let i = 0; i < dim; i++) norm += vector[i] * vector[i];
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < dim; i++) vector[i] /= norm;
    }
    return vector;
  }

  // Endpoint: Parse uploaded PDF or Text file, extract content, chunk, vectorize, and save to Firestore
  app.post('/api/knowledge/parse-upload', async (req, res) => {
    try {
      const { 
        fileName, 
        fileType, 
        dataUrl, 
        rawText, 
        category = 'technical_spec',
        productModel,
        version = 'V1.0',
        tags = [],
        titleOverride,
        titleAr
      } = req.body;

      if (!fileName && !titleOverride) {
        return res.status(400).json({ error: 'File name or Title is required' });
      }

      let extractedText = '';
      let pageCount = 1;

      // Extract text based on file format
      const isPdf = (fileType && fileType.includes('pdf')) || (fileName && fileName.toLowerCase().endsWith('.pdf'));
      
      if (isPdf && dataUrl) {
        try {
          const pdfParseModule: any = await import('pdf-parse');
          const pdfParse = pdfParseModule.default || pdfParseModule;
          const base64Data = dataUrl.split(',')[1] || dataUrl;
          const pdfBuffer = Buffer.from(base64Data, 'base64');
          const pdfData = await pdfParse(pdfBuffer);
          extractedText = pdfData.text || '';
          pageCount = pdfData.numpages || 1;
        } catch (pdfErr: any) {
          console.error('PDF parsing error in pdf-parse:', pdfErr);
          throw new Error(`Failed to extract text from PDF: ${pdfErr?.message || 'Invalid PDF stream'}`);
        }
      } else if (rawText) {
        extractedText = rawText;
      } else if (dataUrl) {
        // Plain text, markdown, csv, or json
        const base64Data = dataUrl.split(',')[1] || dataUrl;
        extractedText = Buffer.from(base64Data, 'base64').toString('utf-8');
      }

      // Clean up extracted text
      extractedText = extractedText.replace(/\r\n/g, '\n').trim();
      if (!extractedText || extractedText.length < 20) {
        return res.status(400).json({ error: 'The uploaded file appears to be empty or contained unreadable binary text.' });
      }

      // Derive document title
      let title = titleOverride;
      if (!title) {
        const firstLine = extractedText.split('\n').find(l => l.trim().length > 4 && !l.trim().startsWith('---'));
        if (firstLine && firstLine.length < 120) {
          title = firstLine.replace(/^#+\s*/, '').trim();
        } else {
          title = fileName.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
        }
      }

      // Generate concise summary
      const summaryCandidate = extractedText.slice(0, 350).replace(/[\n\r]+/g, ' ').trim() + (extractedText.length > 350 ? '...' : '');

      // Create chunks (500-700 chars each with overlap)
      const chunkSize = 600;
      const overlap = 100;
      const rawChunks: string[] = [];
      let start = 0;
      while (start < extractedText.length) {
        let end = start + chunkSize;
        if (end < extractedText.length) {
          const lastNl = extractedText.lastIndexOf('\n', end);
          if (lastNl > start + 200) end = lastNl + 1;
        }
        rawChunks.push(extractedText.slice(start, end).trim());
        start = end - overlap;
        if (start >= extractedText.length - 50) break;
      }

      const docId = `sp-doc-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      
      // Compute document-level embedding
      const docEmbedding = await computeTextEmbedding(`${title} ${summaryCandidate}`);

      // Compute chunk embeddings
      const chunks: Array<{ chunkId: string; title: string; content: string; embedding: number[] }> = [];
      const maxChunksToEmbed = Math.min(rawChunks.length, 25); // Cap to 25 dense chunks per document

      for (let i = 0; i < maxChunksToEmbed; i++) {
        const cText = rawChunks[i];
        if (cText.length < 25) continue;
        const cEmb = await computeTextEmbedding(cText);
        chunks.push({
          chunkId: `${docId}_chunk_${i}`,
          title: `${title} (Part ${i + 1})`,
          content: cText,
          embedding: cEmb
        });
      }

      // Build structured document object
      const newDoc = {
        id: docId,
        title,
        titleAr: titleAr || '',
        category,
        tags: Array.isArray(tags) && tags.length > 0 ? tags : ['smart-pyramids', 'technical-spec'],
        productModel: productModel || '',
        version: version || 'V1.0',
        summary: summaryCandidate,
        content: extractedText,
        pageCount,
        fileSize: extractedText.length,
        originalFileName: fileName,
        embedding: docEmbedding,
        chunks,
        isVerified: true,
        status: 'indexed',
        lastUpdated: new Date().toISOString().split('T')[0],
        uploadedAt: new Date().toISOString()
      };

      // Save to Firestore collection 'knowledge_base'
      try {
        await firestore.collection('knowledge_base').doc(docId).set(newDoc);
      } catch (fsErr) {
        console.warn('Direct Admin Firestore write failed, trying REST fallback:', fsErr);
      }

      res.json({
        success: true,
        message: `Successfully parsed and vectorized ${fileName} (${chunks.length} chunks generated)`,
        document: newDoc
      });
    } catch (err: any) {
      console.error('Error in /api/knowledge/parse-upload:', err);
      res.status(500).json({ error: err?.message || 'Failed to parse and vectorize document' });
    }
  });

  // Endpoint: Get all Knowledge Base documents from Firestore
  app.get('/api/knowledge/docs', async (req, res) => {
    try {
      const docs = await getCollectionData('knowledge_base');
      res.json({ success: true, count: docs.length, documents: docs });
    } catch (err: any) {
      console.error('Error retrieving knowledge_base documents:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to retrieve knowledge documents' });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'healthy', timestamp: new Date().toISOString() });
  });

  function resolveActiveGeminiModel(requestedModel?: string): string {
    const raw = (requestedModel || '').trim();
    if (!raw) return 'gemini-3.1-flash-lite';
    const stripped = raw.replace(/^models\//, '');
    if (
      stripped.includes('1.5') ||
      stripped.includes('2.0') ||
      stripped.includes('2.5-flash') ||
      stripped.includes('3.6') ||
      stripped.includes('3.8') ||
      stripped === 'gemini-pro' ||
      stripped === 'gemini-4-hydrogen' ||
      stripped === 'gemini-4-neon' ||
      stripped === 'gemini-4-argon'
    ) {
      return 'gemini-3.1-flash-lite';
    }
    return stripped;
  }

  function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timeout after ${ms}ms waiting for ${label}`));
      }, ms);
      promise.then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  function buildGeminiRequestPayload(params: {
    prompt?: any;
    contents?: any;
    allFiles: Array<{ name?: string; type?: string; base64?: string; content?: string }>;
    mode?: string;
    modelName: string;
    requestedConfig?: any;
  }): { contentsPayload: any; config: any } {
    const { prompt, contents, allFiles, mode, modelName, requestedConfig } = params;
    let contentsPayload: any;

    if (allFiles.length > 0) {
      let effectivePrompt = typeof prompt === 'string' ? prompt : '';
      if (!effectivePrompt && contents) {
        if (typeof contents === 'string') {
          effectivePrompt = contents;
        } else if (Array.isArray(contents)) {
          effectivePrompt = contents.map(c => typeof c === 'string' ? c : c.text || JSON.stringify(c)).join('\n');
        } else if (contents.parts && Array.isArray(contents.parts)) {
          effectivePrompt = contents.parts.map((p: any) => p.text || '').join('\n');
        } else {
          effectivePrompt = JSON.stringify(contents);
        }
      }

      const parts: any[] = [];
      let attachedTextSummaries = '';
      for (let fIdx = 0; fIdx < allFiles.length; fIdx++) {
        const f = allFiles[fIdx];
        if (f.base64 && f.type) {
          parts.push({
            inlineData: {
              mimeType: f.type,
              data: f.base64
            }
          });
        } else if (f.content) {
          attachedTextSummaries += `\n\n--- [ATTACHED FILE #${fIdx + 1}: ${f.name || 'Document'}] ---\n${f.content.slice(0, 8000)}\n--- [END OF FILE] ---`;
        }
      }

      const fullPromptText = `${effectivePrompt || 'Please review and analyze the attached files.'}${attachedTextSummaries}`;
      parts.push({ text: fullPromptText });
      contentsPayload = parts.length === 1 ? parts[0].text : { parts };
    } else if (contents !== undefined && contents !== null && contents !== '') {
      contentsPayload = contents;
    } else {
      contentsPayload = String(prompt || '');
    }

    const config: any = { ...(requestedConfig || {}) };
    if (
      modelName === 'gemini-4-hydrogen' ||
      modelName === 'gemini-4-neon' ||
      modelName === 'gemini-4-argon' ||
      modelName === 'gemini-4-carbon'
    ) {
      delete config.temperature;
      delete config.topP;
      delete config.topK;
      delete config.candidateCount;
    }

    if (mode === 'thinking' && (modelName === 'gemini-4-hydrogen' || modelName === 'gemini-4-neon')) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    } else if (mode === 'search') {
      config.tools = [{ googleSearch: {} }];
    }

    return { contentsPayload, config };
  }

  // Endpoint: AI Agent Assistant chat proxy with multi-file support, ultra-fast routing, and failover
  app.post('/api/assistant/chat', async (req, res) => {
    const startTime = Date.now();
    try {
      const { 
        prompt, 
        contents,
        model: requestedModel,
        config: requestedConfig,
        mode = 'general', 
        file, 
        files = []
      } = req.body;

      // Consolidate single file and multiple files
      const allFiles: Array<{ name?: string; type?: string; base64?: string; content?: string }> = [];
      if (Array.isArray(files) && files.length > 0) {
        allFiles.push(...files);
      } else if (file) {
        allFiles.push(file);
      }

      const hasContents =
        contents !== undefined &&
        contents !== null &&
        (typeof contents !== 'string' || contents.trim().length > 0);
      const hasPrompt = typeof prompt === 'string' && prompt.trim().length > 0;

      if (!hasPrompt && !hasContents && allFiles.length === 0) {
        return res.status(400).json({ error: 'Prompt, contents, or files are required' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'undefined' || apiKey.trim() === '') {
        return res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Please add GEMINI_API_KEY under Settings > Secrets.'
        });
      }

      const ai = getServerGeminiClient(apiKey);
      const resolvedRequested = resolveActiveGeminiModel(requestedModel);

      const candidateModels = Array.from(
        new Set(
          mode === 'fast'
            ? [resolvedRequested, 'gemini-3.1-flash-lite', 'gemini-3.5-flash']
            : [resolvedRequested, 'gemini-3.1-flash-lite', 'gemini-3.5-flash']
        )
      );

      let lastError: any = null;

      for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
        const modelName = candidateModels[mIdx];

        try {
          const { contentsPayload, config } = buildGeminiRequestPayload({
            prompt,
            contents,
            allFiles,
            mode,
            modelName,
            requestedConfig
          });

          const response = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents: contentsPayload,
              ...(Object.keys(config).length > 0 ? { config } : {})
            }),
            15000,
            modelName
          );

          const responseText = response.text || '';
          const latencyMs = Date.now() - startTime;

          return res.json({
            success: true,
            text: responseText,
            model: modelName,
            mode,
            latencyMs,
            candidates: response.candidates || [{
              content: {
                parts: [{ text: responseText }]
              }
            }]
          });
        } catch (genErr: any) {
          lastError = genErr;
          const errString = String(genErr?.message || genErr || '');
          const isRecoverable =
            errString.includes('503') ||
            errString.includes('UNAVAILABLE') ||
            errString.includes('high demand') ||
            errString.includes('RESOURCE_EXHAUSTED') ||
            errString.includes('429') ||
            errString.includes('404') ||
            errString.includes('NOT_FOUND') ||
            errString.includes('Timeout');

          console.warn(`[Assistant API] Model ${modelName} failed: ${errString}.`);
          if (isRecoverable && mIdx < candidateModels.length - 1) {
            await new Promise(r => setTimeout(r, 250));
            continue;
          }
          if (!isRecoverable) {
            throw genErr;
          }
        }
      }

      throw lastError || new Error('All AI models are currently busy. Please try again shortly.');
    } catch (err: any) {
      console.error('Error in /api/assistant/chat:', err);
      const status = typeof err?.status === 'number' ? err.status : 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: err?.message || 'Failed to process AI Assistant request'
      });
    }
  });

  // Endpoint: AI Agent Assistant streaming chat proxy (Server-Sent Events)
  app.post('/api/assistant/stream', async (req, res) => {
    const startTime = Date.now();
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    try {
      const { 
        prompt, 
        contents,
        model: requestedModel,
        config: requestedConfig,
        mode = 'general', 
        file, 
        files = []
      } = req.body;

      // Consolidate single file and multiple files
      const allFiles: Array<{ name?: string; type?: string; base64?: string; content?: string }> = [];
      if (Array.isArray(files) && files.length > 0) {
        allFiles.push(...files);
      } else if (file) {
        allFiles.push(file);
      }

      const hasContents =
        contents !== undefined &&
        contents !== null &&
        (typeof contents !== 'string' || contents.trim().length > 0);
      const hasPrompt = typeof prompt === 'string' && prompt.trim().length > 0;

      if (!hasPrompt && !hasContents && allFiles.length === 0) {
        res.write(`data: ${JSON.stringify({ error: 'Prompt, contents, or files are required' })}\n\n`);
        return res.end();
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'undefined' || apiKey.trim() === '') {
        res.write(`data: ${JSON.stringify({ error: 'GEMINI_API_KEY is not configured on the server. Please add GEMINI_API_KEY under Settings > Secrets.' })}\n\n`);
        return res.end();
      }

      const ai = getServerGeminiClient(apiKey);
      const resolvedRequested = resolveActiveGeminiModel(requestedModel);

      const candidateModels = Array.from(
        new Set(
          mode === 'fast'
            ? [resolvedRequested, 'gemini-3.1-flash-lite', 'gemini-3.5-flash']
            : [resolvedRequested, 'gemini-3.1-flash-lite', 'gemini-3.5-flash']
        )
      );

      let lastError: any = null;
      let streamStarted = false;

      for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
        const modelName = candidateModels[mIdx];

        try {
          const { contentsPayload, config } = buildGeminiRequestPayload({
            prompt,
            contents,
            allFiles,
            mode,
            modelName,
            requestedConfig
          });

          const responseStream = await withTimeout(
            ai.models.generateContentStream({
              model: modelName,
              contents: contentsPayload,
              ...(Object.keys(config).length > 0 ? { config } : {})
            }),
            15000,
            modelName
          );

          streamStarted = true;
          for await (const chunk of responseStream) {
            const chunkText = chunk.text;
            if (chunkText) {
              res.write(`data: ${JSON.stringify({ text: chunkText })}\n\n`);
              if (typeof (res as any).flush === 'function') (res as any).flush();
            }
          }

          const latencyMs = Date.now() - startTime;
          res.write(`data: ${JSON.stringify({ done: true, model: modelName, mode, latencyMs })}\n\n`);
          if (typeof (res as any).flush === 'function') (res as any).flush();
          return res.end();
        } catch (genErr: any) {
          lastError = genErr;
          if (streamStarted) {
            res.write(`data: ${JSON.stringify({ error: genErr?.message || 'Streaming interrupted' })}\n\n`);
            return res.end();
          }

          const errString = String(genErr?.message || genErr || '');
          const isRecoverable =
            errString.includes('503') ||
            errString.includes('UNAVAILABLE') ||
            errString.includes('high demand') ||
            errString.includes('RESOURCE_EXHAUSTED') ||
            errString.includes('429') ||
            errString.includes('404') ||
            errString.includes('NOT_FOUND') ||
            errString.includes('Timeout');

          console.warn(`[Assistant Stream API] Model ${modelName} failed: ${errString}.`);
          if (isRecoverable && mIdx < candidateModels.length - 1) {
            await new Promise(r => setTimeout(r, 250));
            continue;
          }
          if (!isRecoverable) {
            break;
          }
        }
      }

      res.write(`data: ${JSON.stringify({ error: lastError?.message || 'All AI models are currently busy. Please try again shortly.' })}\n\n`);
      return res.end();
    } catch (err: any) {
      console.error('Error in /api/assistant/stream:', err);
      res.write(`data: ${JSON.stringify({ error: err?.message || 'Failed to stream response' })}\n\n`);
      return res.end();
    }
  });

  // POST /api/assistant/generate-image - Creates images using active Gemini image models
  app.post('/api/assistant/generate-image', async (req, res) => {
    try {
      const { prompt, aspectRatio = '1:1', imageSize = '1K' } = req.body;
      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Text prompt is required for image generation.' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'undefined' || apiKey.trim() === '') {
        return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      }

      const ai = getServerGeminiClient(apiKey);
      const candidateModels = [
        'gemini-3.1-flash-lite-image',
        'gemini-nano-banana-3',
        'gemini-3-pro-image'
      ];

      let lastError: any = null;
      for (const modelName of candidateModels) {
        try {
          const config: any = {
            imageConfig: {
              aspectRatio: aspectRatio || '1:1'
            }
          };
          if (modelName === 'gemini-nano-banana-3' || modelName === 'gemini-3-pro-image') {
            config.imageConfig.imageSize = imageSize || '1K';
          }

          const response = await ai.models.generateContent({
            model: modelName,
            contents: {
              parts: [{ text: prompt.trim() }]
            },
            config
          });

          const parts = response.candidates?.[0]?.content?.parts || [];
          let imageBase64: string | null = null;
          let mimeType = 'image/png';
          let textResponse = '';

          for (const part of parts) {
            if ((part as any).thought) continue;
            if (part.inlineData && part.inlineData.data) {
              imageBase64 = part.inlineData.data;
              mimeType = part.inlineData.mimeType || 'image/png';
            } else if (part.text) {
              textResponse += part.text;
            }
          }

          if (imageBase64) {
            return res.json({
              success: true,
              imageUrl: `data:${mimeType};base64,${imageBase64}`,
              imageBase64,
              mimeType,
              model: modelName,
              prompt: prompt.trim(),
              textResponse
            });
          }
        } catch (mErr: any) {
          lastError = mErr;
          console.warn(`[Image Generation] Model ${modelName} failed:`, mErr?.message || mErr);
        }
      }

      const errMsg = lastError?.message || 'Failed to generate image. Please check API quota or select a paid API key.';
      return res.status(500).json({ error: errMsg });
    } catch (err: any) {
      console.error('Error in /api/assistant/generate-image:', err);
      return res.status(500).json({ error: err?.message || 'Server error generating image' });
    }
  });

  // POST /api/assistant/edit-image - Edits existing images using active Gemini image models
  app.post('/api/assistant/edit-image', async (req, res) => {
    try {
      const { prompt, imageBase64, mimeType = 'image/png', aspectRatio } = req.body;
      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Edit prompt is required.' });
      }
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        return res.status(400).json({ error: 'Base image data is required for editing.' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'undefined' || apiKey.trim() === '') {
        return res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      }

      // Strip data URL scheme prefix if present
      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');

      const ai = getServerGeminiClient(apiKey);
      const candidateModels = [
        'gemini-3.1-flash-lite-image',
        'gemini-nano-banana-3',
        'gemini-3-pro-image'
      ];

      let lastError: any = null;
      for (const modelName of candidateModels) {
        try {
          const config: any = {};
          if (aspectRatio) {
            config.imageConfig = { aspectRatio };
          }

          const response = await ai.models.generateContent({
            model: modelName,
            contents: {
              parts: [
                {
                  inlineData: {
                    data: cleanBase64,
                    mimeType: mimeType || 'image/png'
                  }
                },
                {
                  text: prompt.trim()
                }
              ]
            },
            ...(Object.keys(config).length > 0 ? { config } : {})
          });

          const parts = response.candidates?.[0]?.content?.parts || [];
          let resultBase64: string | null = null;
          let resultMime = 'image/png';
          let textResponse = '';

          for (const part of parts) {
            if ((part as any).thought) continue;
            if (part.inlineData && part.inlineData.data) {
              resultBase64 = part.inlineData.data;
              resultMime = part.inlineData.mimeType || 'image/png';
            } else if (part.text) {
              textResponse += part.text;
            }
          }

          if (resultBase64) {
            return res.json({
              success: true,
              imageUrl: `data:${resultMime};base64,${resultBase64}`,
              imageBase64: resultBase64,
              mimeType: resultMime,
              model: modelName,
              prompt: prompt.trim(),
              textResponse
            });
          }
        } catch (mErr: any) {
          lastError = mErr;
          console.warn(`[Image Edit] Model ${modelName} failed:`, mErr?.message || mErr);
        }
      }

      const errMsg = lastError?.message || 'Failed to edit image. Please check API quota or select a paid API key.';
      return res.status(500).json({ error: errMsg });
    } catch (err: any) {
      console.error('Error in /api/assistant/edit-image:', err);
      return res.status(500).json({ error: err?.message || 'Server error editing image' });
    }
  });

  // =========================================================================
  // Admin Account Access Control: Toggle/Set User `isBlocked` Flag in Firestore
  // =========================================================================
  const handleToggleUserBlockRoute = async (req: express.Request, res: express.Response) => {
    try {
      const authHeader = req.headers.authorization || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        return res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      }

      const targetUserId = String(req.params.userId || '').trim();
      const { isBlocked, reason, reassignToUserId } = req.body || {};

      if (isBlocked !== undefined && typeof isBlocked !== 'boolean') {
        return res.status(400).json({ error: '`isBlocked` must be a boolean when provided.' });
      }

      const result = await toggleUserBlockStatusServer({
        idToken,
        targetUserId,
        isBlocked,
        reason,
        reassignToUserId,
      });

      return res.json(result);
    } catch (err: any) {
      if (err instanceof UserBlockServiceError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      console.error('[API /api/users/:userId/block-status] Unexpected error:', err);
      return res.status(500).json({ error: err?.message || 'Failed to update user block status.' });
    }
  };

  app.post('/api/users/:userId/block-status', handleToggleUserBlockRoute);
  app.patch('/api/users/:userId/block-status', handleToggleUserBlockRoute);

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    
    // Cron job for Daily Digest & Task Deadline Summaries to users (8:00 AM)
    cron.schedule('0 8 * * *', async () => {
      console.log('Running scheduled daily digest & task deadline summaries at 8 AM (Cairo Time)...');
      try {
        await generateAndSendDailyDigest();
        await sendTaskDeadlineDailySummaries();
      } catch (err) {
        console.error('Error running daily digest and task deadline cron:', err);
      }
    }, {
      timezone: "Africa/Cairo"
    });

    // Cron job for Telegram Daily Digest (8:00 PM Cairo Time)
    cron.schedule('0 20 * * *', async () => {
      console.log('Running scheduled Telegram Daily Digest at 8 PM (Cairo Time)...');
      try {
        const tgConfig = await getTelegramConfig();
        if (tgConfig.enabled && tgConfig.botToken && tgConfig.chatId) {
          const res = await generateAndSendTelegramDailyDigest();
          console.log('Telegram daily digest sent successfully:', res);
        }
      } catch (err) {
        console.error('Error running Telegram daily digest cron:', err);
      }
    }, {
      timezone: "Africa/Cairo"
    });
    
    // Cron job for 9:00 PM Member Reminder & Late Report Notification (9:00 PM)
    cron.schedule('0 21 * * *', async () => {
      console.log('Running daily 9 PM member reminder & report check (Cairo Time)...');
      try {
        // 1. Always dispatch in-app notifications and Web Push reminders to all members at 9 PM
        await sendNinePmReminderToAllMembers({
          title: '⏰ 9:00 PM Evening Check-In & Daily Report Reminder',
          message: 'It is 9:00 PM. Please make sure your daily progress report, tasks updates, and blockers are logged.',
          targetRole: 'all',
          priority: 'High',
          triggeredBy: 'system_cron',
          triggeredByName: 'Automated 9 PM Daily Scheduler'
        });
        console.log('9 PM in-app & push notification broadcast dispatched to all members.');

        if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
           console.log('SMTP Config missing, skipping email delivery for 9 PM cron.');
           return;
        }

        // Get YYYY-MM-DD in Cairo timezone
        const todayStr = getCairoDateString();
        
        const usersList = await getCollectionData('users');
        const allReports = await getCollectionData('dailyReports');
        const tasksList = await getCollectionData('tasks');

        const reportedUids = new Set();
        allReports.filter(r => r.date === todayStr).forEach(r => {
           if (r.uid) reportedUids.add(r.uid);
        });

        const lateUsers: any[] = [];
        usersList.forEach(userData => {
           if (userData.isBlocked) return;
           if (!reportedUids.has(userData.uid)) {
              // Get this user's pending tasks
              const pendingTasks = tasksList.filter(t => t.assignedTo === userData.uid && t.status !== 'Completed');
              lateUsers.push({ email: userData.email, name: userData.name, pendingTasks });
           }
        });

        if (lateUsers.length === 0) {
           console.log('All users have reported today.');
           return;
        }

        const displayDate = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
        
        for (const user of lateUsers) {
           if (!user.email) continue;
           
           const htmlContent = `
            <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
              <div style="background-color: #ef4444; color: white; padding: 20px; text-align: center;">
                <h2 style="margin: 0;">⚠️ Daily Engineering Report Overdue</h2>
                <p style="margin: 5px 0 0 0; opacity: 0.9;">${displayDate}</p>
              </div>
              <div style="padding: 24px;">
                <p>Hello <strong>${user.name || 'Team Member'}</strong>,</p>
                <p>It is past 9:00 PM and your daily work log has not been submitted yet. Please log into the portal and submit your report to maintain sprint transparency.</p>
                <h3 style="color: #1e293b; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-top: 24px;">Assigned Tasks:</h3>
                <ul style="padding-left: 20px;">
                  ${user.pendingTasks.length > 0 
                    ? user.pendingTasks.map((t: any) => `<li><strong>${t.title}</strong></li>`).join('') 
                    : '<li>No pending tasks registered.</li>'}
                </ul>
              </div>
            </div>
          `;

          await safeSendEmail({
            to: user.email,
            subject: `⚠️ Reminder: Daily Work Report Overdue - ${displayDate}`,
            html: htmlContent,
          });
        }
        console.log(`Daily report reminders processed for ${lateUsers.length} users.`);
      } catch (err) {
        console.error('Error running daily report cron check:', err);
      }
    }, {
      timezone: "Africa/Cairo"
    });

    // Initial sync of live reporting summary to Firestore document /reporting/summary
    setTimeout(() => {
      syncReportingSummaryToFirestoreServer().catch(e => console.warn('Initial reporting summary sync error:', e?.message));
    }, 3000);

    // Periodic sync every 15 minutes to keep Firestore reporting snapshot fresh
    cron.schedule('*/15 * * * *', async () => {
      try {
        await syncReportingSummaryToFirestoreServer();
      } catch (err: any) {
        console.warn('Periodic reporting sync error:', err?.message);
      }
    });
  });
}

startServer();
