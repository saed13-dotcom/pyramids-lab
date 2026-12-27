import { collection, getDocs, Timestamp } from 'firebase/firestore';
import JSZip from 'jszip';
import { db } from '../firebase';

export const EXPORT_COLLECTIONS = [
  'users',
  'products',
  'phases',
  'tasks',
  'dailyReports',
  'files',
  'messages',
  'activityLogs',
  'productPhaseReports',
  'projects',
  'pricing',
  'productPricings',
  'savedExecutiveReports',
  'weeklyProgress',
  'inventory',
  'inventoryTransactions',
  'inventoryBoxes',
  'boms',
  'knowledge_base',
  'reporting',
  'reminders',
  'notifications',
  'pushSubscriptions',
  'settings',
  'systemSettings',
  'samples',
  'telegramAuditLogs',
  'labWebhookAuditLogs',
  'stickyNotes',
  'gtm_technicians',
  'gtm_villas',
  'gtm_pilots',
  'gtm_campaigns',
  'gtm_phases_state',
  'gtm_budgets',
] as const;

const CSV_COLLECTIONS = new Set<string>([
  'users',
  'products',
  'phases',
  'tasks',
  'dailyReports',
  'files',
  'projects',
  'pricing',
  'productPricings',
  'inventory',
  'inventoryTransactions',
  'inventoryBoxes',
  'boms',
  'knowledge_base',
  'productPhaseReports',
  'activityLogs',
  'samples',
  'gtm_technicians',
  'gtm_villas',
  'gtm_pilots',
  'gtm_campaigns',
  'gtm_budgets',
]);

export interface CollectionExportStatus {
  name: string;
  count: number;
  status: 'exported' | 'empty' | 'skipped';
  note?: string;
}

export interface ExportProgress {
  currentCollection: string;
  completed: number;
  total: number;
}

export interface FullFirestoreBackup {
  manifest: {
    app: string;
    exportedAt: string;
    totalCollections: number;
    totalDocuments: number;
    collections: CollectionExportStatus[];
  };
  data: Record<string, Array<{ id: string; [key: string]: any }>>;
  subcollections: {
    taskComments: Array<{ taskId: string; id: string; [key: string]: any }>;
  };
}

function serializeValue(val: any): any {
  if (val === null || val === undefined) return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return String(val);
    }
  }
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.map(serializeValue);
  if (typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function escapeCsvCell(value: any): string {
  if (value === null || value === undefined) return '';
  const raw = typeof value === 'object' ? JSON.stringify(value) : String(value);
  const needsQuote = raw.includes(',') || raw.includes('"') || raw.includes('\n') || raw.includes('\r');
  if (!needsQuote) return raw;
  return `"${raw.replace(/"/g, '""')}"`;
}

function rowsToCsv(rows: Array<Record<string, any>>): string {
  const keysSet = new Set<string>(['id']);
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      keysSet.add(key);
    }
  }
  const headers = Array.from(keysSet);
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  // UTF-8 BOM so Excel displays Arabic text properly
  return '\uFEFF' + lines.join('\r\n');
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function collectFullFirestoreBackup(
  onProgress?: (progress: ExportProgress) => void
): Promise<FullFirestoreBackup> {
  const totalSteps = EXPORT_COLLECTIONS.length + 1;
  const data: Record<string, Array<{ id: string; [key: string]: any }>> = {};
  const statuses: CollectionExportStatus[] = [];
  let totalDocuments = 0;

  for (let i = 0; i < EXPORT_COLLECTIONS.length; i++) {
    const colName = EXPORT_COLLECTIONS[i];
    onProgress?.({ currentCollection: colName, completed: i, total: totalSteps });

    try {
      const snap = await getDocs(collection(db, colName));
      const docs = snap.docs.map((d) => ({
        id: d.id,
        ...serializeValue(d.data()),
      }));
      data[colName] = docs;
      totalDocuments += docs.length;
      statuses.push({
        name: colName,
        count: docs.length,
        status: docs.length > 0 ? 'exported' : 'empty',
      });
    } catch (err: any) {
      data[colName] = [];
      statuses.push({
        name: colName,
        count: 0,
        status: 'skipped',
        note: err?.code || err?.message || 'Permission denied',
      });
    }
  }

  // Export nested subcollection: tasks/{taskId}/comments
  const taskComments: Array<{ taskId: string; id: string; [key: string]: any }> = [];
  const taskRows = data.tasks || [];
  onProgress?.({ currentCollection: 'tasks/*/comments', completed: EXPORT_COLLECTIONS.length, total: totalSteps });

  if (taskRows.length > 0) {
    // Batch reads in chunks of 10 to keep export fast and polite
    const chunkSize = 10;
    for (let i = 0; i < taskRows.length; i += chunkSize) {
      const chunk = taskRows.slice(i, i + chunkSize);
      const results = await Promise.allSettled(
        chunk.map(async (task) => {
          const snap = await getDocs(collection(db, 'tasks', task.id, 'comments'));
          return snap.docs.map((d) => ({
            taskId: task.id,
            id: d.id,
            ...serializeValue(d.data()),
          }));
        })
      );
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.length > 0) {
          taskComments.push(...r.value);
        }
      }
    }
    totalDocuments += taskComments.length;
    statuses.push({
      name: 'tasks/*/comments',
      count: taskComments.length,
      status: taskComments.length > 0 ? 'exported' : 'empty',
    });
  }

  onProgress?.({ currentCollection: 'Complete', completed: totalSteps, total: totalSteps });

  return {
    manifest: {
      app: 'Smart Pyramids Lab',
      exportedAt: new Date().toISOString(),
      totalCollections: statuses.length,
      totalDocuments,
      collections: statuses,
    },
    data,
    subcollections: {
      taskComments,
    },
  };
}

export async function downloadBackupAsJson(backup: FullFirestoreBackup): Promise<string> {
  const dateStamp = new Date().toISOString().split('T')[0];
  const filename = `smart-pyramids-data-${dateStamp}.json`;
  const jsonText = JSON.stringify(backup, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export async function downloadBackupAsZip(backup: FullFirestoreBackup): Promise<string> {
  const dateStamp = new Date().toISOString().split('T')[0];
  const filename = `smart-pyramids-data-${dateStamp}.zip`;
  const zip = new JSZip();

  zip.file('manifest.json', JSON.stringify(backup.manifest, null, 2));
  zip.file('all_data.json', JSON.stringify(backup, null, 2));

  const jsonFolder = zip.folder('json');
  const csvFolder = zip.folder('csv');

  for (const [colName, docs] of Object.entries(backup.data)) {
    jsonFolder?.file(`${colName}.json`, JSON.stringify(docs, null, 2));
    if (CSV_COLLECTIONS.has(colName) && docs.length > 0) {
      csvFolder?.file(`${colName}.csv`, rowsToCsv(docs));
    }
  }

  if (backup.subcollections.taskComments.length > 0) {
    jsonFolder?.file('task_comments.json', JSON.stringify(backup.subcollections.taskComments, null, 2));
    csvFolder?.file('task_comments.csv', rowsToCsv(backup.subcollections.taskComments));
  }

  const readme = [
    'Smart Pyramids Lab — Full Firestore Data Backup',
    `Exported: ${backup.manifest.exportedAt}`,
    `Collections Scanned: ${backup.manifest.totalCollections}`,
    `Total Documents: ${backup.manifest.totalDocuments}`,
    '',
    'CONTENTS',
    '- manifest.json       : Summary of exported collections, counts, and any skipped items.',
    '- all_data.json       : Complete database snapshot in a single JSON file.',
    '- json/<name>.json    : Individual JSON file per Firestore collection.',
    '- csv/<name>.csv      : Excel-ready UTF-8 CSV spreadsheets for core tables.',
  ].join('\n');
  zip.file('README.txt', readme);

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  triggerBlobDownload(blob, filename);
  return filename;
}

export async function downloadSiteArchive(idToken: string): Promise<{ filename: string; fileCount: number }> {
  const res = await fetch('/api/admin/export-site', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (!res.ok) {
    let message = `Site export failed (HTTP ${res.status}).`;
    try {
      const errBody = await res.json();
      if (errBody?.error) message = errBody.error;
    } catch {
      // ignore non-json error
    }
    throw new Error(message);
  }

  const fileCount = Number(res.headers.get('X-Export-Files-Count') || '0');
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const dateStamp = new Date().toISOString().split('T')[0];
  const filename = match?.[1] || `smart-pyramids-site-${dateStamp}.zip`;

  const blob = await res.blob();
  triggerBlobDownload(blob, filename);
  return { filename, fileCount };
}
