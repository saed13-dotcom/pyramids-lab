import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Folder,
  ChevronRight,
  Home,
  Upload,
  RefreshCw,
  ExternalLink,
  Trash2,
  LayoutGrid,
  List as ListIcon,
  Cloud,
  Search,
  FolderPlus,
  Download,
  Eye,
  ShieldCheck,
  HardDrive,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Layers,
  ArrowUpDown,
  Lock,
  Copy,
  Check,
  Clock,
  CheckCircle2,
  User as UserIcon,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import toast from 'react-hot-toast';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { generateDailyReportPDF } from '../lib/pdfGenerator';
import { ensureProjectFolder, uploadToDrive, createDriveFolder } from '../lib/drive';
import { clearDriveTokens, getDriveAuthHeadersAsync } from '../lib/googleAuth';
import { getFileTypeConfig, formatFileSize as formatBytes } from '../lib/fileIcons';
import { useDailyReports } from '../contexts/AppDataContext';
import { useFileUpload } from '../hooks/useFileUpload';
import { ModalShell } from './ui/ModalShell';
import DriveFilePreviewModal from './DriveFilePreviewModal';

const DEFAULT_SPX_APP_FOLDER_ID = '1Ge3NcsLFhCi9ZYsE6EaXO5CRKQ2L0u3C';

type DriveScope = 'app-folder' | 'app-uploads' | 'my-drive';
type CategoryFilter = 'all' | 'folders' | 'pdf' | 'sheets' | 'images' | 'docs';
type SortMode = 'modified' | 'name';

interface BreadcrumbItem {
  id: string;
  name: string;
}

interface DriveExplorerProps {
  driveConnected: boolean;
  onConnectDrive: () => void;
  onRefreshStatus?: () => Promise<boolean>;
  isCentralized?: boolean;
  isPermanent?: boolean;
  authMode?: string;
  isAdmin?: boolean;
  adminEmail?: string | null;
  rootFolderId?: string;
  oauthClientConfigured?: boolean;
  expectedCallbackUrl?: string;
  appFiles?: any[];
  resolveUploaderName?: (uid: string) => string;
}

function classifyDriveItem(item: any): Exclude<CategoryFilter, 'all'> {
  const mime = String(item?.mimeType || '').toLowerCase();
  const name = String(item?.name || '').toLowerCase();
  if (mime === 'application/vnd.google-apps.folder') return 'folders';
  if (mime.includes('pdf') || name.endsWith('.pdf')) return 'pdf';
  if (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime.includes('csv') ||
    /\.(xlsx|xls|csv|ods)$/.test(name)
  ) {
    return 'sheets';
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|bmp)$/.test(name)) {
    return 'images';
  }
  return 'docs';
}

export default function DriveExplorer({
  driveConnected,
  onConnectDrive,
  isPermanent,
  isAdmin = false,
  adminEmail,
  rootFolderId,
  oauthClientConfigured = false,
  expectedCallbackUrl = '',
  appFiles = [],
  resolveUploaderName,
}: DriveExplorerProps) {
  const effectiveAppRootId =
    rootFolderId && rootFolderId !== 'root' ? rootFolderId : DEFAULT_SPX_APP_FOLDER_ID;

  const [scope, setScope] = useState<DriveScope>('app-folder');
  const [currentFolder, setCurrentFolder] = useState<BreadcrumbItem>({
    id: effectiveAppRootId,
    name: 'SPX App Folder',
  });
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: effectiveAppRootId, name: 'SPX App Folder' },
  ]);

  const [items, setItems] = useState<any[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('modified');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [copiedCallback, setCopiedCallback] = useState(false);

  // New Folder Modal
  const [isNewFolderOpen, setIsNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // File Upload State
  const { isUploading: uploading, setIsUploading: setUploading } = useFileUpload();
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  // File Preview Modal
  const [selectedItem, setSelectedItem] = useState<any | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  // Daily Reports Sync State
  const { dailyReports: reports } = useDailyReports();
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    current: number;
    total: number;
    message: string;
  } | null>(null);

  // Debounce server search
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 320);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // Keep root synced when server status arrives
  useEffect(() => {
    if (scope === 'app-folder' && breadcrumbs.length === 1 && breadcrumbs[0].id !== effectiveAppRootId) {
      const rootItem = { id: effectiveAppRootId, name: 'SPX App Folder' };
      setCurrentFolder(rootItem);
      setBreadcrumbs([rootItem]);
    }
  }, [effectiveAppRootId, scope, breadcrumbs]);

  const switchScope = (nextScope: DriveScope) => {
    setScope(nextScope);
    setCategoryFilter('all');
    setSearchInput('');
    setDebouncedSearch('');
    if (nextScope === 'app-folder') {
      const rootItem = { id: effectiveAppRootId, name: 'SPX App Folder' };
      setCurrentFolder(rootItem);
      setBreadcrumbs([rootItem]);
    } else if (nextScope === 'my-drive') {
      const rootItem = { id: 'my-drive', name: 'Full My Drive' };
      setCurrentFolder(rootItem);
      setBreadcrumbs([rootItem]);
    }
  };

  const fetchFolderContents = useCallback(
    async (folderId: string, opts?: { pageToken?: string | null; append?: boolean }) => {
      if (!driveConnected || !isAdmin) return;
      const append = Boolean(opts?.append);
      if (append) setLoadingMore(true);
      else setLoading(true);

      try {
        const headers = await getDriveAuthHeadersAsync();
        const params = new URLSearchParams({
          folderId,
          paginated: '1',
          pageSize: '100',
          sort: sortMode,
        });
        if (debouncedSearch) params.set('search', debouncedSearch);
        if (opts?.pageToken) params.set('pageToken', opts.pageToken);

        const res = await fetch(`/api/drive/files?${params.toString()}`, {
          credentials: 'include',
          headers,
        });
        const contentType = res.headers.get('content-type') || '';
        const rawText = await res.text();
        if (contentType.includes('text/html') || rawText.trim().toLowerCase().startsWith('<!doctype html')) {
          toast.error('Session refresh needed. Please reload the page.', { id: 'drive-cookie-check' });
          if (!append) setItems([]);
          return;
        }
        if (!res.ok) {
          if (res.status === 401) {
            if (!isPermanent) clearDriveTokens();
            if (!append) setItems([]);
            toast.error('Google Drive session expired. Please reconnect Google Drive.', {
              id: 'drive-auth-expired',
            });
            return;
          }
          throw new Error('Failed to load Google Drive files');
        }

        const parsed = JSON.parse(rawText);
        const fetchedFiles = Array.isArray(parsed) ? parsed : Array.isArray(parsed.files) ? parsed.files : [];
        const nextToken = Array.isArray(parsed) ? null : parsed.nextPageToken || null;

        setItems((prev) => (append ? [...prev, ...fetchedFiles] : fetchedFiles));
        setNextPageToken(nextToken);
      } catch (err: any) {
        console.error('Error fetching drive folder contents:', err);
        toast.error('Could not load Google Drive files.');
        if (!append) setItems([]);
      } finally {
        if (append) setLoadingMore(false);
        else setLoading(false);
      }
    },
    [driveConnected, isAdmin, isPermanent, sortMode, debouncedSearch]
  );

  useEffect(() => {
    if (driveConnected && isAdmin && scope !== 'app-uploads') {
      void fetchFolderContents(currentFolder.id, { append: false });
    }
  }, [currentFolder.id, driveConnected, isAdmin, scope, fetchFolderContents]);

  const navigateToFolder = (folder: BreadcrumbItem) => {
    setCurrentFolder(folder);
    const existingIndex = breadcrumbs.findIndex((b) => b.id === folder.id);
    if (existingIndex !== -1) {
      setBreadcrumbs(breadcrumbs.slice(0, existingIndex + 1));
    } else {
      setBreadcrumbs([...breadcrumbs, folder]);
    }
  };

  const navigateBreadcrumb = (index: number) => {
    const target = breadcrumbs[index];
    setBreadcrumbs(breadcrumbs.slice(0, index + 1));
    setCurrentFolder(target);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const targetParent = currentFolder.id === 'my-drive' ? 'root' : currentFolder.id;
      const folder = await createDriveFolder(newFolderName.trim(), targetParent);
      toast.success(`Folder "${folder.name || newFolderName}" created!`);
      setNewFolderName('');
      setIsNewFolderOpen(false);
      void fetchFolderContents(currentFolder.id, { append: false });
    } catch (err: any) {
      console.error('Failed to create folder:', err);
      toast.error(`Folder creation failed: ${err.message}`);
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = e.target.files;
    if (!selectedFiles || selectedFiles.length === 0) return;

    const file = selectedFiles[0];
    setUploading(true);
    setUploadProgress(10);

    try {
      const targetFolder =
        scope === 'app-uploads'
          ? effectiveAppRootId
          : currentFolder.id === 'my-drive'
            ? 'root'
            : currentFolder.id;
      await uploadToDrive(file, file.name, targetFolder, (prog) => {
        setUploadProgress(Math.round(prog));
      });
      toast.success(`Uploaded "${file.name}" to Google Drive!`);
      if (scope !== 'app-uploads') {
        void fetchFolderContents(currentFolder.id, { append: false });
      }
    } catch (err: any) {
      console.error('Upload error:', err);
      toast.error(`Upload failed: ${err.message}`);
    } finally {
      setUploading(false);
      setUploadProgress(null);
      e.target.value = '';
    }
  };

  const handleDeleteItem = async (fileId: string, name: string) => {
    if (!confirm(`Are you sure you want to delete "${name}" from Google Drive?`)) return;

    try {
      const headers = await getDriveAuthHeadersAsync();
      const res = await fetch(`/api/upload/${fileId}`, {
        method: 'DELETE',
        credentials: 'include',
        headers,
      });

      if (res.status === 401) {
        if (!isPermanent) clearDriveTokens();
        toast.error('Google Drive session expired. Please reconnect Google Drive.', {
          id: 'drive-auth-expired',
        });
        return;
      }
      if (!res.ok) throw new Error('Delete failed');

      toast.success(`Deleted "${name}"`);
      setItems((prev) => prev.filter((it) => it.id !== fileId));
      if (selectedItem?.id === fileId) setIsDetailOpen(false);
    } catch (err: any) {
      console.error('Delete error:', err);
      toast.error(`Failed to delete item: ${err.message}`);
    }
  };

  const handleSyncDailyReports = async () => {
    setIsSyncing(true);
    setSyncProgress({ current: 0, total: 0, message: 'Preparing SPX App Folder on Google Drive...' });

    try {
      const pendingReports = reports.filter((r) => !r.syncedToDrive);
      const targets = pendingReports.length > 0 ? pendingReports : reports;

      if (targets.length === 0) {
        toast('No daily reports found to sync.', { icon: 'ℹ️' });
        setIsSyncing(false);
        setSyncProgress(null);
        return;
      }

      const projectFolder = await ensureProjectFolder('Project Daily Reports', 'root');
      const folderId = projectFolder.id || effectiveAppRootId;
      const isLocal = Boolean(projectFolder.isLocal || projectFolder.isFallback);

      setSyncProgress({
        current: 0,
        total: targets.length,
        message: `Syncing ${targets.length} report(s) to Google Drive...`,
      });

      let synced = 0;
      for (let i = 0; i < targets.length; i++) {
        const report = targets[i];
        setSyncProgress({
          current: i + 1,
          total: targets.length,
          message: `Uploading ${report.date || 'Report'} (${report.userName || 'Engineer'})...`,
        });

        const pdfBlob = await generateDailyReportPDF(report);
        const fileName = `Daily_Report_${report.date || 'Report'}_${(report.userName || 'Team').replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;
        const uploadRes = await uploadToDrive(pdfBlob, fileName, folderId);

        await updateDoc(doc(db, 'dailyReports', report.id), {
          syncedToDrive: true,
          driveFileId: uploadRes.id,
          driveFileUrl: uploadRes.url || uploadRes.webViewLink,
          driveSyncedAt: new Date().toISOString(),
          syncSource: isLocal ? 'workspace-local' : 'google-drive',
        });
        synced++;
      }

      toast.success(
        isLocal
          ? `Archived ${synced} report(s) locally.`
          : `Synced ${synced} daily report(s) to SPX App Folder!`,
        { icon: isLocal ? '📁' : '🎉' }
      );

      if (scope !== 'app-uploads') {
        void fetchFolderContents(currentFolder.id, { append: false });
      }
    } catch (err: any) {
      console.error('Error syncing daily reports:', err);
      toast.error(`Sync notice: ${err.message}`);
    } finally {
      setIsSyncing(false);
      setSyncProgress(null);
    }
  };

  const getFileIcon = (mimeType: string, name = '') => {
    if (mimeType === 'application/vnd.google-apps.folder') {
      return <Folder className="h-5 w-5 text-amber-500 fill-amber-100" />;
    }
    const { Icon, colorClass } = getFileTypeConfig(name, mimeType);
    return <Icon className={`h-5 w-5 ${colorClass}`} />;
  };

  const formatFileSize = (bytes?: string | number) => {
    if (!bytes) return '—';
    const b = typeof bytes === 'string' ? parseInt(bytes, 10) : bytes;
    if (isNaN(b) || b === 0) return '—';
    return formatBytes(b);
  };

  const formatDate = (iso?: string) => {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(iso));
    } catch {
      return iso.slice(0, 10);
    }
  };

  // Counts & Filtering
  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: items.length,
      folders: 0,
      pdf: 0,
      sheets: 0,
      images: 0,
      docs: 0,
    };
    for (const it of items) {
      counts[classifyDriveItem(it)] += 1;
    }
    return counts;
  }, [items]);

  const totalLoadedBytes = useMemo(
    () =>
      items.reduce((acc, it) => {
        const n = typeof it.size === 'string' ? parseInt(it.size, 10) : Number(it.size || 0);
        return acc + (Number.isFinite(n) ? n : 0);
      }, 0),
    [items]
  );

  const filteredDriveItems = useMemo(() => {
    if (categoryFilter === 'all') return items;
    return items.filter((it) => classifyDriveItem(it) === categoryFilter);
  }, [items, categoryFilter]);

  const filteredAppUploads = useMemo(() => {
    if (!debouncedSearch) return appFiles;
    const q = debouncedSearch.toLowerCase();
    return appFiles.filter(
      (f) =>
        String(f.name || '').toLowerCase().includes(q) ||
        String(f.sourceTitle || '').toLowerCase().includes(q) ||
        String(f.sourceType || '').toLowerCase().includes(q)
    );
  }, [appFiles, debouncedSearch]);

  const syncedCount = useMemo(() => reports.filter((r) => r.syncedToDrive).length, [reports]);
  const pendingCount = Math.max(0, reports.length - syncedCount);
  const syncPercent = reports.length > 0 ? Math.round((syncedCount / reports.length) * 100) : 100;

  const activeDriveExternalUrl =
    currentFolder.id === 'my-drive'
      ? 'https://drive.google.com/drive/my-drive'
      : `https://drive.google.com/drive/folders/${currentFolder.id}`;

  // Admin Guard
  if (!isAdmin) {
    return (
      <div className="bg-[#0B1220] text-white rounded-3xl border border-slate-800 p-10 text-center shadow-xl">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-4">
          <Lock className="h-7 w-7 text-amber-400" />
        </div>
        <h3 className="text-lg font-extrabold tracking-tight">Administrator Access Only</h3>
        <p className="mt-2 text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
          The Google Drive Admin Hub is restricted to Smart Pyramids Lab administrators. Use the{' '}
          <strong className="text-slate-200">App Files</strong> tab to view and upload shared workspace documents.
        </p>
      </div>
    );
  }

  // Disconnected Admin State
  if (!driveConnected) {
    return (
      <div className="bg-[#0B1220] text-white rounded-3xl border border-slate-800 p-8 sm:p-12 text-center shadow-2xl relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_15%,rgba(32,152,208,0.18),transparent_50%)]" />
        <div className="relative z-10 max-w-xl mx-auto">
          <div className="mx-auto w-16 h-16 bg-[#2098D0]/15 rounded-2xl flex items-center justify-center mb-5 border border-[#2098D0]/30">
            <Cloud className="h-8 w-8 text-[#5CC2F2]" />
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900 border border-slate-700 text-[10px] font-bold uppercase tracking-wider text-[#5CC2F2] mb-3">
            <ShieldCheck className="w-3.5 h-3.5" />
            SPX Admin Drive Hub
          </span>
          <h3 className="text-2xl font-extrabold tracking-tight mb-2">
            Connect Smart Pyramids Google Drive
          </h3>
          <p className="text-slate-400 mb-6 text-sm leading-relaxed">
            Link your Google Drive once to browse, upload, preview, and sync all Smart Pyramids Lab app files and
            engineering reports directly from this Admin Hub.
          </p>

          <button
            onClick={onConnectDrive}
            className="inline-flex items-center px-6 py-3 rounded-xl shadow-lg shadow-[#2098D0]/25 text-sm font-bold text-white bg-[#2098D0] hover:bg-[#1982B3] transition-all cursor-pointer"
          >
            <Cloud className="h-4 w-4 mr-2" />
            {oauthClientConfigured
              ? 'Connect Google Drive Permanently (24/7)'
              : 'Connect Shared Google Drive'}
          </button>

          <div className="mt-7 rounded-2xl bg-slate-900/80 border border-slate-800 p-4 text-left text-xs text-slate-300 space-y-2">
            {oauthClientConfigured ? (
              <>
                <p className="font-bold text-emerald-400">
                  Permanent 24/7 OAuth Vault is ready (one-time admin sign-in).
                </p>
                <p className="text-slate-400">
                  Your refresh token is encrypted with AES-256-GCM and auto-renews across deployments. Authorized
                  Redirect URI:
                </p>
              </>
            ) : (
              <>
                <p className="font-bold text-white">Enable 24/7 Permanent Connection (Zero Re-Login)</p>
                <p className="text-slate-400">
                  Add <code className="text-[#5CC2F2]">GOOGLE_DRIVE_CLIENT_ID</code> and{' '}
                  <code className="text-[#5CC2F2]">GOOGLE_DRIVE_CLIENT_SECRET</code> in Hostinger Environment Variables
                  and redeploy, then click Connect once.
                </p>
              </>
            )}
            {expectedCallbackUrl && (
              <div className="flex items-center gap-2 pt-1">
                <code className="flex-1 truncate rounded-lg bg-[#070D19] border border-slate-800 px-2.5 py-1.5 font-mono text-[11px] text-slate-200">
                  {expectedCallbackUrl}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard
                      ?.writeText(expectedCallbackUrl)
                      .then(() => {
                        setCopiedCallback(true);
                        toast.success('Redirect URI copied!');
                        setTimeout(() => setCopiedCallback(false), 2000);
                      })
                      .catch(() => {});
                  }}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold text-[11px] text-white cursor-pointer"
                >
                  {copiedCallback ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCallback ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* TIER 1 — SPX Dark Executive Admin Header */}
      <div className="bg-[#0B1220] text-white rounded-3xl border border-slate-800/90 p-5 sm:p-6 shadow-xl relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_10%,rgba(32,152,208,0.22),transparent_45%),radial-gradient(circle_at_90%_90%,rgba(16,185,129,0.10),transparent_45%)]" />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#2098D0]/20 text-[#5CC2F2] border border-[#2098D0]/40">
                <ShieldCheck className="w-3 h-3" />
                Admin Drive Hub
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                  isPermanent
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${isPermanent ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`}
                />
                {isPermanent ? '24/7 Permanent Vault' : 'Temporary 1h Session'}
              </span>
              {adminEmail && (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-900/90 text-slate-300 border border-slate-700/80">
                  {adminEmail}
                </span>
              )}
            </div>

            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
              SPX App Files &amp; Google Drive Repository
            </h2>
            <p className="text-xs text-slate-400 max-w-2xl">
              Direct admin control over the Smart Pyramids Lab Drive folder (<strong className="text-slate-200">Project Daily Reports</strong>), synced PDF reports, and workspace uploads.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <a
              href={activeDriveExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900/90 hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#5CC2F2]" />
              <span>Open in Drive</span>
            </a>

            {!isPermanent && (
              <button
                onClick={onConnectDrive}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 transition-colors cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>{oauthClientConfigured ? 'Upgrade to 24/7' : 'Reconnect'}</span>
              </button>
            )}

            <button
              onClick={() => setIsNewFolderOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700 transition-colors cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5 text-amber-400" />
              <span>New Folder</span>
            </button>

            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-100 text-slate-900 shadow-sm cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5 text-[#2098D0]" />
              <span>{uploading ? `${uploadProgress || 0}%` : 'Upload File'}</span>
              <input type="file" className="hidden" onChange={handleFileUpload} disabled={uploading} />
            </label>

            <button
              onClick={handleSyncDailyReports}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#2098D0] hover:bg-[#1982B3] disabled:opacity-50 text-white shadow-md shadow-[#2098D0]/25 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>
                {isSyncing
                  ? 'Syncing...'
                  : pendingCount > 0
                    ? `Sync Reports (${pendingCount})`
                    : 'Sync Reports'}
              </span>
            </button>
          </div>
        </div>

        {/* Live Sync Progress Bar */}
        {isSyncing && syncProgress && (
          <div className="relative z-10 mt-4 bg-slate-900/90 rounded-2xl p-3.5 border border-[#2098D0]/30">
            <div className="flex justify-between items-center text-xs font-semibold text-slate-200 mb-1.5">
              <span>{syncProgress.message}</span>
              <span className="font-mono text-[#5CC2F2]">
                {syncProgress.current} / {syncProgress.total}
              </span>
            </div>
            <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
              <div
                className="bg-[#2098D0] h-2 rounded-full transition-all duration-300"
                style={{ width: `${(syncProgress.current / Math.max(syncProgress.total, 1)) * 100}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* TIER 2 — 4 Compact Executive KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Drive Items in View</span>
            <HardDrive className="w-4 h-4 text-[#2098D0]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900">{items.length}</span>
            <span className="text-[11px] font-semibold text-slate-500">
              {categoryCounts.folders} folders · {formatFileSize(totalLoadedBytes)}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Daily Reports Synced</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-slate-900">
              {syncedCount}
              <span className="text-sm font-semibold text-slate-400">/{reports.length}</span>
            </span>
            <span className="text-[11px] font-bold text-emerald-600">{syncPercent}%</span>
          </div>
          <div className="mt-2 w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${syncPercent}%` }} />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>App Uploads (Lab)</span>
            <Layers className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900">{appFiles.length}</span>
            <span className="text-[11px] font-semibold text-slate-500">Tasks &amp; Direct</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>Connection Vault</span>
            <Cloud className={`w-4 h-4 ${isPermanent ? 'text-emerald-500' : 'text-amber-500'}`} />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className={`text-sm font-extrabold ${isPermanent ? 'text-emerald-700' : 'text-amber-700'}`}>
              {isPermanent ? '24/7 Always-On' : '1-Hour Token'}
            </span>
            {!isPermanent && (
              <button
                onClick={onConnectDrive}
                className="text-[11px] font-bold text-[#2098D0] hover:underline cursor-pointer"
              >
                Upgrade
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-slate-500 truncate">{adminEmail || 'Shared Lab Account'}</p>
        </div>
      </div>

      {/* TIER 3 & 4 — Main Explorer Container */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Scope Switcher + Controls */}
        <div className="p-4 border-b border-slate-100 bg-slate-50/70 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* 3 Admin Scope Pills */}
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 border border-slate-300/60 self-start">
              <button
                onClick={() => switchScope('app-folder')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  scope === 'app-folder'
                    ? 'bg-[#0B1220] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Folder className="w-3.5 h-3.5 text-[#5CC2F2]" />
                <span>SPX App Folder</span>
              </button>
              <button
                onClick={() => switchScope('app-uploads')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  scope === 'app-uploads'
                    ? 'bg-[#0B1220] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5 text-indigo-400" />
                <span>App Uploads</span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-white/15">{appFiles.length}</span>
              </button>
              <button
                onClick={() => switchScope('my-drive')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  scope === 'my-drive'
                    ? 'bg-[#0B1220] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
                <span>Full My Drive</span>
              </button>
            </div>

            {/* Search + Sort + View + Refresh */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px] sm:w-64">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder={scope === 'app-uploads' ? 'Search app uploads...' : 'Search Drive folder...'}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#2098D0] w-full bg-white"
                />
              </div>

              {scope !== 'app-uploads' && (
                <>
                  <button
                    onClick={() => setSortMode((prev) => (prev === 'modified' ? 'name' : 'modified'))}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                    title="Toggle Sort Order"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
                    <span>{sortMode === 'modified' ? 'Newest' : 'A–Z'}</span>
                  </button>

                  <div className="flex items-center bg-slate-200/70 p-0.5 rounded-xl border border-slate-300/50">
                    <button
                      onClick={() => setViewMode('list')}
                      className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                        viewMode === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                      title="Table View"
                    >
                      <ListIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => setViewMode('grid')}
                      className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                        viewMode === 'grid' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                      title="Grid View"
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    onClick={() => void fetchFolderContents(currentFolder.id, { append: false })}
                    className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl border border-slate-200 bg-white cursor-pointer"
                    title="Refresh Drive Folder"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#2098D0]' : ''}`} />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Breadcrumbs + Category Chips (Drive Scopes Only) */}
          {scope !== 'app-uploads' && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
              <div className="flex items-center space-x-1 overflow-x-auto text-xs text-slate-600 font-medium">
                <button
                  onClick={() => navigateBreadcrumb(0)}
                  className="p-1.5 hover:bg-slate-200/70 rounded-lg text-slate-700 hover:text-[#2098D0] cursor-pointer"
                  title="Root"
                >
                  <Home className="h-3.5 w-3.5" />
                </button>
                {breadcrumbs.map((crumb, idx) => (
                  <React.Fragment key={crumb.id}>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <button
                      onClick={() => navigateBreadcrumb(idx)}
                      className={`px-2 py-1 rounded-lg truncate max-w-[180px] transition-colors cursor-pointer ${
                        idx === breadcrumbs.length - 1
                          ? 'font-bold text-slate-900 bg-white border border-slate-200 shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
                      }`}
                    >
                      {crumb.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'folders', label: 'Folders' },
                    { id: 'pdf', label: 'PDFs' },
                    { id: 'sheets', label: 'Excel/Sheets' },
                    { id: 'images', label: 'Images' },
                    { id: 'docs', label: 'Docs' },
                  ] as Array<{ id: CategoryFilter; label: string }>
                ).map((chip) => {
                  const count = categoryCounts[chip.id];
                  if (chip.id !== 'all' && count === 0) return null;
                  const active = categoryFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      onClick={() => setCategoryFilter(chip.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                        active
                          ? 'bg-[#2098D0] text-white shadow-2xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {chip.label} <span className="opacity-75">({count})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* BODY — Scope: App Uploads (Firestore) */}
        {scope === 'app-uploads' ? (
          <div className="p-4 sm:p-5">
            {filteredAppUploads.length === 0 ? (
              <div className="text-center py-14 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                <Layers className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <p className="text-sm font-bold text-slate-700">No app uploads match your search</p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">File</th>
                      <th className="py-3 px-4 hidden sm:table-cell">Source</th>
                      <th className="py-3 px-4 hidden md:table-cell">Uploaded By</th>
                      <th className="py-3 px-4 hidden lg:table-cell">Date</th>
                      <th className="py-3 px-4 hidden md:table-cell">Size</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAppUploads.map((file, idx) => {
                      const cfg = getFileTypeConfig(file.name, file.type);
                      const IconComp = cfg.Icon;
                      return (
                        <tr key={`${file.id || file.sourceId}-${idx}`} className="hover:bg-slate-50/90 transition-colors">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`w-8 h-8 rounded-lg ${cfg.bgClass} border ${cfg.borderClass} flex items-center justify-center shrink-0`}>
                                <IconComp className={`w-4 h-4 ${cfg.colorClass}`} />
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-slate-800 truncate max-w-[260px] sm:max-w-[360px]">
                                  {file.name}
                                </p>
                                <span className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold border ${cfg.badgeClass}`}>
                                  {cfg.label}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 hidden sm:table-cell">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                              {file.sourceType || 'App'}: {file.sourceTitle || 'Upload'}
                            </span>
                          </td>
                          <td className="py-3 px-4 hidden md:table-cell text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <UserIcon className="w-3 h-3 text-slate-400" />
                              {resolveUploaderName ? resolveUploaderName(file.uploadedBy) : file.uploadedBy || 'Team'}
                            </span>
                          </td>
                          <td className="py-3 px-4 hidden lg:table-cell text-slate-500">
                            {formatDate(file.uploadedAt)}
                          </td>
                          <td className="py-3 px-4 hidden md:table-cell text-slate-500">
                            {formatFileSize(file.size)}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <a
                              href={file.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-bold text-slate-700"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Open</span>
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* BODY — Google Drive Explorer */
          <div className="p-4 sm:p-5 min-h-[360px]">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-20">
                <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-[#2098D0] mb-3" />
                <p className="text-xs font-semibold text-slate-500">Loading SPX Google Drive files...</p>
              </div>
            ) : filteredDriveItems.length === 0 ? (
              <div className="text-center py-16 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200">
                <div className="mx-auto w-12 h-12 bg-slate-100 rounded-2xl flex items-center justify-center mb-3">
                  <Folder className="h-6 w-6 text-slate-400" />
                </div>
                <h4 className="text-sm font-bold text-slate-800 mb-1">No matching files in this folder</h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto mb-4">
                  {debouncedSearch
                    ? `No results found for "${debouncedSearch}".`
                    : 'Upload files, create a subfolder, or click Sync Reports to populate this folder.'}
                </p>
                {!debouncedSearch && (
                  <button
                    onClick={() => setIsNewFolderOpen(true)}
                    className="inline-flex items-center px-4 py-2 text-xs font-bold text-[#2098D0] bg-[#2098D0]/10 rounded-xl hover:bg-[#2098D0]/20 cursor-pointer"
                  >
                    <FolderPlus className="h-3.5 w-3.5 mr-1.5" />
                    Create Subfolder
                  </button>
                )}
              </div>
            ) : viewMode === 'list' ? (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">File / Folder</th>
                      <th className="py-3 px-4 hidden sm:table-cell">Type</th>
                      <th className="py-3 px-4 hidden md:table-cell">Size</th>
                      <th className="py-3 px-4 hidden lg:table-cell">Last Modified</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDriveItems.map((it) => {
                      const isFolder = it.mimeType === 'application/vnd.google-apps.folder';
                      const typeInfo = isFolder ? null : getFileTypeConfig(it.name || '', it.mimeType || '');
                      return (
                        <tr
                          key={it.id}
                          onClick={() => {
                            if (isFolder) navigateToFolder({ id: it.id, name: it.name });
                            else {
                              setSelectedItem(it);
                              setIsDetailOpen(true);
                            }
                          }}
                          className="hover:bg-slate-50 cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-center shrink-0">
                                {getFileIcon(it.mimeType, it.name)}
                              </div>
                              <span className="font-bold text-slate-800 truncate max-w-[220px] sm:max-w-[380px] hover:text-[#2098D0]">
                                {it.name}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4 hidden sm:table-cell">
                            {isFolder ? (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                FOLDER
                              </span>
                            ) : (
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                  typeInfo?.badgeClass || 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {typeInfo?.label || 'FILE'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-500 hidden md:table-cell font-medium">
                            {isFolder ? '—' : formatFileSize(it.size)}
                          </td>
                          <td className="py-3 px-4 text-slate-500 hidden lg:table-cell">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3 text-slate-400" />
                              {formatDate(it.modifiedTime)}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div
                              className="inline-flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {!isFolder && (
                                <button
                                  onClick={() => {
                                    setSelectedItem(it);
                                    setIsDetailOpen(true);
                                  }}
                                  className="p-1.5 text-slate-500 hover:text-[#2098D0] hover:bg-slate-100 rounded-lg cursor-pointer"
                                  title="Preview File"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {!isFolder && (
                                <a
                                  href={`/api/drive/files/${it.id}/content`}
                                  download={it.name}
                                  className="p-1.5 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg"
                                  title="Download"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </a>
                              )}
                              {it.webViewLink && (
                                <a
                                  href={it.webViewLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1.5 text-slate-500 hover:text-[#2098D0] hover:bg-slate-100 rounded-lg"
                                  title="Open in Google Drive"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                              <button
                                onClick={() => void handleDeleteItem(it.id, it.name)}
                                className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                                title="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                <AnimatePresence>
                  {filteredDriveItems.map((it) => {
                    const isFolder = it.mimeType === 'application/vnd.google-apps.folder';
                    return (
                      <motion.div
                        key={it.id}
                        initial={{ opacity: 0, scale: 0.96 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        transition={{ duration: 0.14 }}
                        onClick={() => {
                          if (isFolder) navigateToFolder({ id: it.id, name: it.name });
                          else {
                            setSelectedItem(it);
                            setIsDetailOpen(true);
                          }
                        }}
                        className="group bg-white rounded-xl border border-slate-200/90 hover:border-[#2098D0]/50 hover:shadow-md p-3.5 transition-all cursor-pointer flex flex-col justify-between"
                      >
                        <div>
                          <div className="aspect-video w-full rounded-lg bg-slate-50 flex items-center justify-center border border-slate-100 overflow-hidden mb-3">
                            {it.thumbnailLink ? (
                              <img
                                src={it.thumbnailLink.replace('=s220', '=s400')}
                                alt={it.name}
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              getFileIcon(it.mimeType, it.name)
                            )}
                          </div>
                          <p className="text-xs font-bold text-slate-800 line-clamp-2 leading-snug group-hover:text-[#2098D0]">
                            {it.name}
                          </p>
                        </div>

                        <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400 font-medium">
                          <span>{isFolder ? 'Folder' : formatFileSize(it.size)}</span>
                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            {!isFolder && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedItem(it);
                                  setIsDetailOpen(true);
                                }}
                                className="p-1 hover:text-[#2098D0] hover:bg-slate-100 rounded"
                                title="Preview"
                              >
                                <Eye className="h-3 w-3" />
                              </button>
                            )}
                            {it.webViewLink && (
                              <a
                                href={it.webViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="p-1 hover:text-[#2098D0] hover:bg-slate-100 rounded"
                                title="Open in Drive"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteItem(it.id, it.name);
                              }}
                              className="p-1 hover:text-red-600 hover:bg-red-50 rounded"
                              title="Delete"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}

            {/* Load More Pagination */}
            {nextPageToken && (
              <div className="mt-5 flex justify-center">
                <button
                  onClick={() =>
                    void fetchFolderContents(currentFolder.id, { pageToken: nextPageToken, append: true })
                  }
                  disabled={loadingMore}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingMore ? 'animate-spin' : ''}`} />
                  <span>{loadingMore ? 'Loading more files...' : 'Load More Files'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* New Folder Modal */}
      <ModalShell
        isOpen={isNewFolderOpen}
        onClose={() => setIsNewFolderOpen(false)}
        backdropClassName="bg-slate-900/50 backdrop-blur-xs"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl border border-slate-200"
        >
          <div className="flex items-center space-x-3 mb-4">
            <div className="p-2.5 bg-amber-100 text-amber-600 rounded-xl">
              <FolderPlus className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">Create New Folder</h3>
              <p className="text-xs text-slate-500">Inside &quot;{currentFolder.name}&quot;</p>
            </div>
          </div>

          <form onSubmit={handleCreateFolder} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Folder Name</label>
              <input
                type="text"
                required
                autoFocus
                placeholder="e.g. DVT Test Results 2027"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#2098D0]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsNewFolderOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingFolder || !newFolderName.trim()}
                className="px-5 py-2 text-xs font-bold text-white bg-[#2098D0] hover:bg-[#1982B3] rounded-xl disabled:opacity-50 cursor-pointer"
              >
                {creatingFolder ? 'Creating...' : 'Create Folder'}
              </button>
            </div>
          </form>
        </motion.div>
      </ModalShell>

      {/* File Preview Modal */}
      <DriveFilePreviewModal
        isOpen={isDetailOpen}
        file={selectedItem}
        onClose={() => setIsDetailOpen(false)}
        onDelete={handleDeleteItem}
      />
    </div>
  );
}
