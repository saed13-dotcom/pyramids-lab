import React, { useState } from 'react';
import {
  Database,
  Download,
  FileJson,
  FolderArchive,
  Loader2,
  ShieldCheck,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import ModalShell from './ui/ModalShell';
import {
  collectFullFirestoreBackup,
  downloadBackupAsJson,
  downloadBackupAsZip,
  downloadSiteArchive,
  type CollectionExportStatus,
  type ExportProgress,
} from '../lib/dataExport';

interface BackupExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function BackupExportModal({ isOpen, onClose }: BackupExportModalProps) {
  const { user, isAdmin } = useAuth();
  const [busyMode, setBusyMode] = useState<'none' | 'data-zip' | 'data-json' | 'site-zip'>('none');
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [lastSummary, setLastSummary] = useState<{
    totalDocuments: number;
    collections: CollectionExportStatus[];
  } | null>(null);

  if (!isOpen || !isAdmin) return null;

  const isBusy = busyMode !== 'none';

  const handleDataExport = async (format: 'zip' | 'json') => {
    setBusyMode(format === 'zip' ? 'data-zip' : 'data-json');
    setProgress({ currentCollection: 'Starting...', completed: 0, total: 1 });
    try {
      const backup = await collectFullFirestoreBackup((p) => setProgress(p));
      setLastSummary({
        totalDocuments: backup.manifest.totalDocuments,
        collections: backup.manifest.collections,
      });

      const filename =
        format === 'zip'
          ? await downloadBackupAsZip(backup)
          : await downloadBackupAsJson(backup);

      toast.success(
        `Downloaded ${filename} (${backup.manifest.totalDocuments.toLocaleString()} records)`
      );
    } catch (err: any) {
      console.error('Data export failed:', err);
      toast.error(err?.message || 'Failed to export Firestore data.');
    } finally {
      setBusyMode('none');
      setProgress(null);
    }
  };

  const handleSiteExport = async () => {
    if (!user || typeof user.getIdToken !== 'function') {
      toast.error('Please sign in with Google to download the site archive.');
      return;
    }
    setBusyMode('site-zip');
    try {
      const idToken = await user.getIdToken();
      const { filename, fileCount } = await downloadSiteArchive(idToken);
      toast.success(
        fileCount > 0
          ? `Downloaded ${filename} (${fileCount} source files)`
          : `Downloaded ${filename}`
      );
    } catch (err: any) {
      console.error('Site export failed:', err);
      toast.error(err?.message || 'Failed to download site archive.');
    } finally {
      setBusyMode('none');
    }
  };

  const exportedCols = lastSummary?.collections.filter((c) => c.status === 'exported') || [];
  const skippedCols = lastSummary?.collections.filter((c) => c.status === 'skipped') || [];
  const progressPct =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0;

  return (
    <ModalShell isOpen={isOpen} onClose={isBusy ? undefined : onClose} animate={false}>
      <div className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Download className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 leading-tight">
                Backup &amp; Export
              </h2>
              <p className="text-[11px] text-slate-500 font-medium truncate">
                Download your Firestore data and full site source code
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors disabled:opacity-40 cursor-pointer"
            aria-label="Close backup modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Firestore Data Card */}
          <section className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <Database className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-xs font-bold text-slate-900">
                  All Database Data (Firestore)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                  Exports products, tasks, comments, daily reports, team, inventory, pricing, BOMs, knowledge base, files metadata, chat, GTM, and settings.
                </p>
              </div>
            </div>

            {progress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span className="truncate">Reading: {progress.currentCollection}</span>
                  <span>{progressPct}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-150"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleDataExport('zip')}
                disabled={isBusy}
                className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                {busyMode === 'data-zip' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FolderArchive className="w-4 h-4" />
                )}
                <span>Download Data ZIP (JSON + CSV)</span>
              </button>

              <button
                type="button"
                onClick={() => handleDataExport('json')}
                disabled={isBusy}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                {busyMode === 'data-json' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileJson className="w-4 h-4 text-blue-600" />
                )}
                <span>Single JSON</span>
              </button>
            </div>
          </section>

          {/* Full Site Source Code Card */}
          <section className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <FolderArchive className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-xs font-bold text-slate-900">
                  Full Site Source Code (ZIP)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                  Packages the frontend, backend server, assets, configs, Firestore rules, blueprint, and a local setup guide.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Private secrets (.env, API keys, OAuth tokens) are excluded automatically.</span>
            </div>

            <button
              type="button"
              onClick={handleSiteExport}
              disabled={isBusy}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
            >
              {busyMode === 'site-zip' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>Download Site ZIP</span>
            </button>
          </section>

          {/* Export Summary */}
          {lastSummary && (
            <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>
                    Last Data Export: {lastSummary.totalDocuments.toLocaleString()} records
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-slate-500">
                  {exportedCols.length} active collections
                </span>
              </div>

              {exportedCols.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto pr-1">
                  {exportedCols.map((col) => (
                    <div
                      key={col.name}
                      className="flex items-center justify-between gap-2 bg-white border border-slate-200/80 rounded-lg px-2 py-1 text-[10px]"
                    >
                      <span className="font-medium text-slate-700 truncate">{col.name}</span>
                      <span className="font-bold text-slate-900 tabular-nums shrink-0">
                        {col.count}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {skippedCols.length > 0 && (
                <div className="flex items-start gap-2 text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Skipped collections: {skippedCols.map((c) => `${c.name} (${c.note || 'denied'})`).join(', ')}
                  </span>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
