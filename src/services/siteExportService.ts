import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { isPrimaryAdmin } from '../constants/auth';
import { verifyFirebaseIdToken, UserBlockServiceError } from './userBlockService';

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.aistudio',
  '.cache',
  '.npm',
  '.next',
  '.vite',
  'tmp',
]);

const EXCLUDED_ROOT_FILES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.env.test',
  'admin-drive-tokens.json',
  'smtp-config.json',
  'vapid-keys.json',
  'telegram-config.json',
  'telegram-audit-logs.json',
  'push-subscriptions.json',
  '.DS_Store',
  'Thumbs.db',
]);

const EXCLUDED_EXTENSIONS = new Set([
  '.key',
  '.pem',
  '.p12',
  '.pfx',
  '.log',
  '.zip',
  '.tar',
  '.gz',
]);

const INCLUDED_DIRS = ['src', 'public', 'uploads'];

const INCLUDED_ROOT_FILES = [
  'package.json',
  'package-lock.json',
  'bun.lock',
  'tsconfig.json',
  'vite.config.ts',
  'eslint.config.js',
  'index.html',
  'server.ts',
  'firebase-blueprint.json',
  'firebase-applet-config.json',
  'firestore.rules',
  'metadata.json',
  'security_spec.md',
  '.env.example',
  '.gitignore',
  'README.md',
];

const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety cap

function isSecretOrExcludedFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (EXCLUDED_ROOT_FILES.has(fileName) || EXCLUDED_ROOT_FILES.has(lower)) return true;
  if (lower.startsWith('.env') && lower !== '.env.example') return true;
  if (lower.includes('credentials') && lower.endsWith('.json')) return true;
  if (lower.includes('service-account') && lower.endsWith('.json')) return true;
  const ext = path.extname(lower);
  if (EXCLUDED_EXTENSIONS.has(ext)) return true;
  return false;
}

function addDirectoryToZip(zip: JSZip, rootDir: string, relDir: string, stats: { count: number; totalBytes: number; skipped: string[] }) {
  const absDir = path.join(rootDir, relDir);
  if (!fs.existsSync(absDir)) return;

  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    if (EXCLUDED_DIRS.has(entry.name)) continue;

    const childRel = path.posix.join(relDir.split(path.sep).join('/'), entry.name);
    const childAbs = path.join(absDir, entry.name);

    if (entry.isSymbolicLink()) continue;

    if (entry.isDirectory()) {
      addDirectoryToZip(zip, rootDir, childRel, stats);
    } else if (entry.isFile()) {
      if (isSecretOrExcludedFile(entry.name)) {
        stats.skipped.push(childRel);
        continue;
      }
      const stat = fs.statSync(childAbs);
      if (stat.size > MAX_SINGLE_FILE_BYTES) {
        stats.skipped.push(`${childRel} (exceeds 25MB)`);
        continue;
      }
      const content = fs.readFileSync(childAbs);
      zip.file(childRel, content);
      stats.count += 1;
      stats.totalBytes += stat.size;
    }
  }
}

async function checkCallerIsAdmin(idToken: string): Promise<{ uid: string; email: string }> {
  const caller = await verifyFirebaseIdToken(idToken);

  // Primary verified admin is always allowed
  if (caller.emailVerified && isPrimaryAdmin(caller.email)) {
    return { uid: caller.uid, email: caller.email };
  }

  // Otherwise verify role == 'admin' and !isBlocked using the caller's own token against Firestore
  const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new UserBlockServiceError(500, 'Firebase configuration file not found on server.');
  }
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  const dbId = encodeURIComponent(cfg.firestoreDatabaseId || '(default)');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${dbId}/documents/users/${encodeURIComponent(caller.uid)}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken.trim()}` },
  });

  if (!res.ok) {
    throw new UserBlockServiceError(403, 'Admin access is required to export the site archive.');
  }

  const docJson = await res.json();
  const fields = docJson?.fields || {};
  const role = fields?.role?.stringValue || '';
  const isBlocked = Boolean(fields?.isBlocked?.booleanValue);

  if (isBlocked || role !== 'admin') {
    throw new UserBlockServiceError(403, 'Admin access is required to export the site archive.');
  }

  return { uid: caller.uid, email: caller.email };
}

export async function buildSiteExportZip(idToken: string): Promise<{
  buffer: Buffer;
  filename: string;
  fileCount: number;
  totalBytes: number;
  skippedCount: number;
}> {
  await checkCallerIsAdmin(idToken);

  const rootDir = process.cwd();
  const zip = new JSZip();
  const stats = { count: 0, totalBytes: 0, skipped: [] as string[] };

  for (const fileName of INCLUDED_ROOT_FILES) {
    if (isSecretOrExcludedFile(fileName)) continue;
    const absPath = path.join(rootDir, fileName);
    if (!fs.existsSync(absPath)) continue;
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size > MAX_SINGLE_FILE_BYTES) continue;
    zip.file(fileName, fs.readFileSync(absPath));
    stats.count += 1;
    stats.totalBytes += stat.size;
  }

  for (const dirName of INCLUDED_DIRS) {
    if (EXCLUDED_DIRS.has(dirName)) continue;
    addDirectoryToZip(zip, rootDir, dirName, stats);
  }

  const dateStamp = new Date().toISOString().split('T')[0];
  const readme = [
    'Smart Pyramids Lab — Full Site Source Code Backup',
    `Exported: ${new Date().toISOString()}`,
    `Files Included: ${stats.count}`,
    '',
    'HOW TO RUN LOCALLY',
    '1. Extract this ZIP archive into a folder.',
    '2. Run: npm install',
    '3. Copy .env.example to .env and fill in your private API keys / SMTP / Drive credentials.',
    '4. Development server: npm run dev',
    '5. Production build: npm run build && npm start',
    '',
    'SECURITY NOTE',
    'Private runtime files and secrets (.env, admin-drive-tokens.json, smtp-config.json,',
    'vapid-keys.json, telegram-config.json, push-subscriptions.json, *.key, *.pem)',
    'are excluded from this archive. Reconfigure them securely in your target environment.',
    '',
    'DATA BACKUP',
    'Firestore database records are exported separately via "Download Data ZIP" or',
    '"Download Single JSON" inside the Backup & Export dialog.',
  ].join('\n');

  zip.file('BACKUP_README.txt', readme);

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    buffer,
    filename: `smart-pyramids-site-${dateStamp}.zip`,
    fileCount: stats.count,
    totalBytes: stats.totalBytes,
    skippedCount: stats.skipped.length,
  };
}
