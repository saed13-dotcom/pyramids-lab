import React, { useState, useEffect, useMemo } from 'react';
import { 
  Folder, FileText, ChevronRight, Home, Plus, Upload, RefreshCw, 
  ExternalLink, Info, Trash2, LayoutGrid, List as ListIcon, Cloud, 
  CheckCircle2, Search, ArrowUpRight, FolderPlus, Download, Sparkles, FileSpreadsheet, Image as ImageIcon, FileCode, FileArchive, Eye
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
}

export default function DriveExplorer({
  driveConnected,
  onConnectDrive,
  onRefreshStatus,
  isCentralized,
  isPermanent,
  isAdmin = true,
  adminEmail,
  rootFolderId = 'root',
  oauthClientConfigured = false,
  expectedCallbackUrl = '',
}: DriveExplorerProps) {
  const [copiedCallback, setCopiedCallback] = useState(false);
  const rootLabel = rootFolderId && rootFolderId !== 'root' ? 'Shared Lab Drive' : 'My Drive';
  // Folder Navigation State
  const [currentFolder, setCurrentFolder] = useState<BreadcrumbItem>({ id: rootFolderId || 'root', name: rootLabel });
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: rootFolderId || 'root', name: rootLabel }
  ]);

  useEffect(() => {
    const nextRootId = rootFolderId || 'root';
    const nextRootName = nextRootId !== 'root' ? 'Shared Lab Drive' : 'My Drive';
    setCurrentFolder((prev) => (prev.id === 'root' && nextRootId !== 'root' ? { id: nextRootId, name: nextRootName } : prev));
    setBreadcrumbs((prev) =>
      prev.length === 1 && prev[0].id === 'root' && nextRootId !== 'root'
        ? [{ id: nextRootId, name: nextRootName }]
        : prev
    );
  }, [rootFolderId]);
  
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState('');

  // New Folder Modal
  const [isNewFolderOpen, setIsNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // File Upload State
  const { isUploading: uploading, setIsUploading: setUploading } = useFileUpload();
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  // File Detail Modal
  const [selectedItem, setSelectedItem] = useState<any | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  // Daily Reports Sync State (from shared AppDataContext)
  const { dailyReports: reports } = useDailyReports();
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ current: number; total: number; message: string } | null>(null);

  // Fetch Items in Current Folder
  const fetchFolderContents = async (folderId: string) => {
    if (!driveConnected) return;
    setLoading(true);
    try {
      const headers = await getDriveAuthHeadersAsync();
      const accessToken = headers['x-access-token'];

      // Prefer direct browser call to Google Drive when a valid client token exists (unless using permanent server SA/refresh token)
      if (accessToken && !isPermanent) {
        let queryStr = 'trashed = false';
        if (folderId !== 'all') {
          queryStr += ` and '${folderId}' in parents`;
        }
        const directUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(queryStr)}&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name,mimeType,webViewLink,iconLink,thumbnailLink,modifiedTime,size,owners,parents)&orderBy=folder,name`;
        const directRes = await fetch(directUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (directRes.ok) {
          const data = await directRes.json();
          setItems(Array.isArray(data.files) ? data.files : []);
          return;
        }
        if (directRes.status === 401) {
          clearDriveTokens();
          setItems([]);
          toast.error('Google Drive session expired. Please reconnect Google Drive.', { id: 'drive-auth-expired' });
          return;
        }
      }

      const res = await fetch(`/api/drive/files?folderId=${encodeURIComponent(folderId)}`, {
        credentials: 'include',
        headers,
      });
      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text();
      if (contentType.includes('text/html') || rawText.trim().toLowerCase().startsWith('<!doctype html')) {
        toast.error('Preview session needs refresh. Please reload the page or reconnect Google Drive.', { id: 'drive-cookie-check' });
        setItems([]);
        return;
      }
      if (!res.ok) {
        if (res.status === 401) {
          clearDriveTokens();
          setItems([]);
          toast.error('Google Drive session expired. Please reconnect Google Drive.', { id: 'drive-auth-expired' });
          return;
        }
        throw new Error('Failed to fetch directory contents');
      }

      const files = JSON.parse(rawText);
      setItems(Array.isArray(files) ? files : []);
    } catch (err: any) {
      console.error('Error fetching drive folder contents:', err);
      toast.error('Could not load directory files.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (driveConnected) {
      fetchFolderContents(currentFolder.id);
    }
  }, [currentFolder.id, driveConnected]);

  // Navigate into a folder
  const navigateToFolder = (folder: { id: string; name: string }) => {
    setCurrentFolder(folder);
    // Update breadcrumb array
    const existingIndex = breadcrumbs.findIndex(b => b.id === folder.id);
    if (existingIndex !== -1) {
      setBreadcrumbs(breadcrumbs.slice(0, existingIndex + 1));
    } else {
      setBreadcrumbs([...breadcrumbs, folder]);
    }
  };

  // Navigate via Breadcrumb
  const navigateBreadcrumb = (index: number) => {
    const target = breadcrumbs[index];
    setBreadcrumbs(breadcrumbs.slice(0, index + 1));
    setCurrentFolder(target);
  };

  // Handle Create Folder
  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;

    setCreatingFolder(true);
    try {
      const folder = await createDriveFolder(newFolderName.trim(), currentFolder.id);
      toast.success(`Folder "${folder.name || newFolderName}" created!`);
      setNewFolderName('');
      setIsNewFolderOpen(false);
      fetchFolderContents(currentFolder.id);
    } catch (err: any) {
      console.error('Failed to create folder:', err);
      toast.error(`Folder creation failed: ${err.message}`);
    } finally {
      setCreatingFolder(false);
    }
  };

  // Handle Local File Upload into current folder
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    setUploading(true);
    setUploadProgress(10);

    try {
      await uploadToDrive(file, file.name, currentFolder.id, (prog) => {
        setUploadProgress(Math.round(prog));
      });
      toast.success(`Uploaded "${file.name}" to Google Drive!`);
      fetchFolderContents(currentFolder.id);
    } catch (err: any) {
      console.error('Upload error:', err);
      toast.error(`Upload failed: ${err.message}`);
    } finally {
      setUploading(false);
      setUploadProgress(null);
      e.target.value = '';
    }
  };

  // Handle Delete File
  const handleDeleteItem = async (fileId: string, name: string) => {
    if (!confirm(`Are you sure you want to delete "${name}" from Google Drive?`)) return;

    try {
      const headers = await getDriveAuthHeadersAsync();

      const res = await fetch(`/api/upload/${fileId}`, {
        method: 'DELETE',
        headers
      });

      if (res.status === 401) {
        clearDriveTokens();
        toast.error('Google Drive session expired. Please reconnect Google Drive.', { id: 'drive-auth-expired' });
        return;
      }
      if (!res.ok) throw new Error('Delete failed');

      toast.success(`Deleted "${name}"`);
      setItems(items.filter(item => item.id !== fileId));
      if (selectedItem?.id === fileId) setIsDetailOpen(false);
    } catch (err: any) {
      console.error('Delete error:', err);
      toast.error(`Failed to delete item: ${err.message}`);
    }
  };

  // Sync Daily Reports to Dedicated Project Folder
  const handleSyncDailyReports = async () => {
    setIsSyncing(true);
    setSyncProgress({ current: 0, total: 0, message: 'Ensuring project folder for reports...' });

    try {
      // 1. Ensure "Project Daily Reports" folder exists (with local fallback if session expired)
      const projectFolder = await ensureProjectFolder('Project Daily Reports', 'root');
      const folderId = projectFolder.id;
      const isLocal = Boolean(projectFolder.isLocal || projectFolder.isFallback);

      if (projectFolder.isAuthError) {
        toast('Google Drive authorization expired. Archiving reports to secure workspace storage.', { icon: 'ℹ️', duration: 4000 });
      }

      // 2. Use live daily reports from AppDataContext
      const allReports: any[] = reports;

      if (allReports.length === 0) {
        toast('No daily reports found to sync.', { icon: 'ℹ️' });
        setIsSyncing(false);
        setSyncProgress(null);
        return;
      }

      setSyncProgress({ 
        current: 0, 
        total: allReports.length, 
        message: `Found ${allReports.length} reports. Generating PDFs & uploading...` 
      });

      let syncedCount = 0;

      for (let i = 0; i < allReports.length; i++) {
        const report = allReports[i];
        setSyncProgress({
          current: i + 1,
          total: allReports.length,
          message: `Syncing report for ${report.date || 'Date'} (${report.userName || 'User'})...`
        });

        // Generate PDF Blob using lazy-loaded jspdf
        const pdfBlob = await generateDailyReportPDF(report);
        const fileName = `Daily_Report_${report.date || 'Report'}_${(report.userName || 'Team').replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;

        // Upload PDF to project folder (Google Drive or local storage fallback)
        const uploadRes = await uploadToDrive(pdfBlob, fileName, folderId);

        // Update Firestore doc with file URL & ID
        await updateDoc(doc(db, 'dailyReports', report.id), {
          syncedToDrive: true,
          driveFileId: uploadRes.id,
          driveFileUrl: uploadRes.url || uploadRes.webViewLink,
          driveSyncedAt: new Date().toISOString(),
          syncSource: isLocal ? 'workspace-local' : 'google-drive'
        });

        syncedCount++;
      }

      if (isLocal) {
        toast.success(`Archived ${syncedCount} daily reports to Local Workspace! Click "Reconnect Drive" to push directly to cloud.`, {
          duration: 6000,
          icon: '📁'
        });
      } else {
        toast.success(`Successfully synced ${syncedCount} daily reports to Google Drive!`, {
          duration: 5000,
          icon: '🎉'
        });
      }

      // Refresh current folder if we are currently inside "Project Daily Reports" folder
      if (currentFolder.id === folderId || currentFolder.id === 'root') {
        fetchFolderContents(currentFolder.id);
      }
    } catch (err: any) {
      console.error('Error syncing daily reports:', err);
      if (err.message?.includes('expired') || err.message?.includes('auth') || err.message?.includes('401')) {
        toast.error('Google Drive session expired. Click "Reconnect Drive" to re-authorize.', { duration: 6000 });
      } else {
        toast.error(`Sync notice: ${err.message}`);
      }
    } finally {
      setIsSyncing(false);
      setSyncProgress(null);
    }
  };

  // Helper to identify file icon using shared fileIcons config
  const getFileIcon = (mimeType: string) => {
    if (mimeType === 'application/vnd.google-apps.folder') return <Folder className="h-6 w-6 text-amber-500 fill-amber-100" />;
    const { Icon, colorClass } = getFileTypeConfig('', mimeType);
    return <Icon className={`h-6 w-6 ${colorClass}`} />;
  };

  const formatFileSize = (bytes?: string | number) => {
    if (!bytes) return '--';
    const b = typeof bytes === 'string' ? parseInt(bytes, 10) : bytes;
    if (isNaN(b) || b === 0) return '--';
    return formatBytes(b);
  };

  // Filtered Items by Search Query
  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) return items;
    return items.filter(item => item.name?.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [items, searchQuery]);

  // Sync Stats
  const syncedCount = useMemo(() => reports.filter(r => r.syncedToDrive).length, [reports]);
  const pendingCount = useMemo(() => reports.length - syncedCount, [reports]);

  if (!driveConnected) {
    return (
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8 sm:p-12 text-center">
        <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4 border border-primary/20">
          <Cloud className="h-8 w-8 text-primary" />
        </div>
        <h3 className="text-xl font-bold text-slate-900 mb-2">
          {isAdmin ? 'Google Drive Not Connected' : 'Shared Google Drive Awaiting Admin Connection'}
        </h3>
        <p className="text-slate-500 max-w-lg mx-auto mb-6 text-sm leading-relaxed">
          {isAdmin
            ? 'Connect your Google Drive account to share folder access with the entire team so every member can browse, view, and upload files.'
            : `The lab's shared Google Drive is managed centrally by the admin${adminEmail ? ` (${adminEmail})` : ''}. Once the admin connects it, all team members can immediately browse and upload files here.`}
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3">
          {isAdmin ? (
            <button
              onClick={onConnectDrive}
              className="inline-flex items-center px-6 py-3 border border-transparent text-sm font-bold rounded-xl shadow-md text-white bg-primary hover:bg-primary-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-all duration-200 cursor-pointer"
            >
              <Cloud className="h-4 w-4 mr-2" />
              {oauthClientConfigured
                ? 'Connect Google Drive Permanently (24/7)'
                : 'Connect Shared Google Drive'}
            </button>
          ) : (
            <button
              onClick={() => {
                if (onRefreshStatus) {
                  void onRefreshStatus().then((ok) => {
                    if (ok) toast.success('Shared Google Drive is now connected!');
                    else toast('Still waiting for admin to connect Google Drive.', { icon: 'ℹ️' });
                  });
                }
              }}
              className="inline-flex items-center px-5 py-2.5 border border-slate-200 text-sm font-bold rounded-xl shadow-xs text-slate-700 bg-white hover:bg-slate-50 transition-all duration-200 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              Check Connection Status
            </button>
          )}
        </div>

        {isAdmin && (
          <div className="mt-6 max-w-xl mx-auto rounded-xl bg-slate-50 border border-slate-200/80 p-4 text-left text-xs text-slate-600 space-y-2">
            {oauthClientConfigured ? (
              <>
                <p className="font-bold text-emerald-700">Permanent 24/7 OAuth is ready to link (one-time sign-in).</p>
                <p>
                  Click the button above once to authorize offline access. Tokens renew automatically forever and survive server redeploys. If Google shows <span className="font-mono font-semibold">redirect_uri_mismatch</span>, add this exact Authorized Redirect URI in Google Cloud Console:
                </p>
              </>
            ) : (
              <>
                <p className="font-bold text-slate-800">Want Google Drive to stay connected 24/7 with zero re-login?</p>
                <p>
                  Standard browser Google sign-in tokens expire after 1 hour. Add{' '}
                  <span className="font-mono font-semibold text-slate-800">GOOGLE_DRIVE_CLIENT_ID</span> and{' '}
                  <span className="font-mono font-semibold text-slate-800">GOOGLE_DRIVE_CLIENT_SECRET</span> in your server environment variables (and authorize the redirect URI below in Google Cloud Console) for permanent 24/7 linkage.
                </p>
              </>
            )}
            {expectedCallbackUrl && (
              <div className="flex items-center gap-2 pt-1">
                <code className="flex-1 truncate rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 font-mono text-[11px] text-slate-800">
                  {expectedCallbackUrl}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(expectedCallbackUrl).then(() => {
                      setCopiedCallback(true);
                      toast.success('Redirect URI copied!');
                      setTimeout(() => setCopiedCallback(false), 2000);
                    }).catch(() => {});
                  }}
                  className="shrink-0 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 font-bold text-[11px] text-slate-700 cursor-pointer"
                >
                  {copiedCallback ? 'Copied' : 'Copy URI'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Banner: Shared Drive Status & Auto-Sync Daily Reports */}
      <div className="bg-gradient-to-r from-primary/10 via-blue-50/50 to-indigo-50 rounded-2xl border border-primary/20 p-6 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start space-x-4">
            <div className="p-3 bg-primary/20 rounded-xl text-primary flex-shrink-0">
              <Sparkles className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold text-slate-900">Shared Team Google Drive</h3>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold text-white ${isPermanent ? 'bg-emerald-600' : 'bg-primary'}`}>
                  {isPermanent ? 'Always Connected (24/7)' : 'Shared Team Session'}
                </span>
                {adminEmail && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white/80 text-slate-700 border border-slate-200">
                    {adminEmail}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-600 mt-1">
                All team members can browse folders, view files, upload documents, and sync completed daily reports to <span className="font-semibold text-slate-900">"Project Daily Reports"</span>.
              </p>
              <div className="flex items-center space-x-4 mt-3 text-xs text-slate-500">
                <span>Total Reports: <strong className="text-slate-900">{reports.length}</strong></span>
                <span>•</span>
                <span className="text-emerald-600 font-medium">Synced: <strong>{syncedCount}</strong></span>
                <span>•</span>
                <span className="text-amber-600 font-medium">Pending Sync: <strong>{pendingCount}</strong></span>
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-3 flex-shrink-0">
            {isAdmin && !isPermanent && (
              <button
                onClick={onConnectDrive}
                title={
                  oauthClientConfigured
                    ? 'Upgrade to permanent 24/7 Google Drive linkage (one-time sign-in)'
                    : 'Refresh shared Google Drive connection for all team members'
                }
                className="inline-flex items-center px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 shadow-sm transition-all duration-200 cursor-pointer"
              >
                <Cloud className={`h-4 w-4 mr-1.5 ${driveConnected ? 'text-primary' : 'text-amber-500'}`} />
                {oauthClientConfigured ? 'Link Permanently (24/7)' : 'Reconnect Drive'}
              </button>
            )}
            <button
              onClick={handleSyncDailyReports}
              disabled={isSyncing}
              className="inline-flex items-center px-5 py-2.5 rounded-xl shadow-md text-sm font-bold text-white bg-primary hover:bg-primary-dark disabled:opacity-50 transition-all duration-200 cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 mr-2 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing...' : 'Sync to Google Drive'}
            </button>
          </div>
        </div>

        {/* Progress Bar during sync */}
        {isSyncing && syncProgress && (
          <div className="mt-4 bg-white/80 backdrop-blur rounded-xl p-3 border border-primary/20">
            <div className="flex justify-between items-center text-xs font-semibold text-slate-700 mb-1.5">
              <span>{syncProgress.message}</span>
              <span>{syncProgress.current} / {syncProgress.total}</span>
            </div>
            <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
              <div 
                className="bg-primary h-2 rounded-full transition-all duration-300"
                style={{ width: `${(syncProgress.current / Math.max(syncProgress.total, 1)) * 100}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Main Google Drive File Explorer Container */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Explorer Header Toolbar */}
        <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50">
          
          {/* Breadcrumb Path */}
          <div className="flex items-center space-x-1.5 overflow-x-auto py-1 text-sm text-slate-600 font-medium scrollbar-none">
            <button
              onClick={() => navigateBreadcrumb(0)}
              className="p-1.5 hover:bg-slate-200/60 rounded-lg text-slate-700 hover:text-primary transition-colors flex items-center"
              title="My Drive Root"
            >
              <Home className="h-4 w-4" />
            </button>

            {breadcrumbs.map((item, idx) => (
              <React.Fragment key={item.id}>
                <ChevronRight className="h-4 w-4 text-slate-400 flex-shrink-0" />
                <button
                  onClick={() => navigateBreadcrumb(idx)}
                  className={`px-2 py-1 rounded-lg truncate max-w-[150px] transition-colors ${
                    idx === breadcrumbs.length - 1 
                      ? 'font-bold text-slate-900 bg-white shadow-xs border border-slate-200' 
                      : 'hover:bg-slate-200/60 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.name}
                </button>
              </React.Fragment>
            ))}
          </div>

          {/* Controls: Search, View Mode, New Folder, Upload */}
          <div className="flex items-center space-x-2 flex-wrap gap-y-2">
            {/* Search within folder */}
            <div className="relative flex-1 sm:w-48">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search drive..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-primary w-full bg-white"
              />
            </div>

            {/* View Mode Toggle */}
            <div className="flex items-center bg-slate-200/70 p-0.5 rounded-xl border border-slate-300/50">
              <button
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded-lg text-xs font-semibold transition-all ${
                  viewMode === 'grid' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Grid View"
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                onClick={() => setViewMode('list')}
                className={`p-1.5 rounded-lg text-xs font-semibold transition-all ${
                  viewMode === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
                title="List View"
              >
                <ListIcon className="h-4 w-4" />
              </button>
            </div>

            {/* Refresh Button */}
            <button
              onClick={() => fetchFolderContents(currentFolder.id)}
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-xl transition-colors border border-slate-200 bg-white"
              title="Refresh Folder"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-primary' : ''}`} />
            </button>

            {/* Reconnect Google Drive Button (hidden when permanent 24/7 vault is active or non-admin) */}
            {isAdmin && !isPermanent && (
              <button
                onClick={onConnectDrive}
                className="inline-flex items-center px-3 py-1.5 text-xs font-bold rounded-xl border border-primary/30 bg-primary/5 hover:bg-primary/10 text-primary shadow-xs transition-colors"
                title={oauthClientConfigured ? 'Link Google Drive permanently (24/7)' : 'Reconnect Google Drive Account'}
              >
                <Cloud className="h-3.5 w-3.5 mr-1.5" />
                {oauthClientConfigured ? 'Link 24/7' : 'Reconnect Drive'}
              </button>
            )}

            {/* New Folder Button */}
            <button
              onClick={() => setIsNewFolderOpen(true)}
              className="inline-flex items-center px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 shadow-xs transition-colors"
            >
              <FolderPlus className="h-3.5 w-3.5 mr-1.5 text-amber-500" />
              New Folder
            </button>

            {/* Upload File Button */}
            <label className="inline-flex items-center px-3 py-1.5 text-xs font-bold rounded-xl bg-primary hover:bg-primary-dark text-white shadow-xs cursor-pointer transition-colors">
              <Upload className="h-3.5 w-3.5 mr-1.5" />
              {uploading ? `${uploadProgress || 0}%` : 'Upload'}
              <input type="file" className="hidden" onChange={handleFileUpload} disabled={uploading} />
            </label>
          </div>
        </div>

        {/* Directory Explorer Body */}
        <div className="p-6 min-h-[360px]">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary mb-3" />
              <p className="text-sm font-medium text-slate-500">Loading directory contents...</p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="text-center py-16 bg-slate-50/50 rounded-xl border border-dashed border-slate-200">
              <div className="mx-auto w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mb-3">
                <Folder className="h-6 w-6 text-slate-400" />
              </div>
              <h4 className="text-sm font-bold text-slate-800 mb-1">Folder is Empty</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto mb-4">
                No subfolders or files found in this Google Drive folder. Use the "Upload" button above or "Sync Daily Reports" to add files.
              </p>
              <button
                onClick={() => setIsNewFolderOpen(true)}
                className="inline-flex items-center px-4 py-2 text-xs font-bold text-primary bg-primary/10 rounded-xl hover:bg-primary/20 transition-colors"
              >
                <FolderPlus className="h-3.5 w-3.5 mr-1.5" />
                Create a Subfolder
              </button>
            </div>
          ) : viewMode === 'grid' ? (
            /* GRID VIEW */
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              <AnimatePresence>
                {filteredItems.map((item, idx) => {
                  const isFolder = item.mimeType === 'application/vnd.google-apps.folder';
                  return (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.15, delay: idx * 0.03 }}
                      onClick={() => {
                        if (isFolder) {
                          navigateToFolder({ id: item.id, name: item.name });
                        } else {
                          setSelectedItem(item);
                          setIsDetailOpen(true);
                        }
                      }}
                      className="group relative bg-white rounded-xl border border-slate-200/80 hover:border-primary/40 hover:shadow-md p-4 transition-all cursor-pointer flex flex-col justify-between"
                    >
                      <div>
                        {/* Thumbnail or Icon */}
                        <div className="aspect-video w-full rounded-lg bg-slate-50 flex items-center justify-center border border-slate-100 overflow-hidden mb-3 group-hover:bg-primary/5 transition-colors">
                          {item.thumbnailLink ? (
                            <img
                              src={item.thumbnailLink.replace('=s220', '=s400')}
                              alt={item.name}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="p-3">
                              {getFileIcon(item.mimeType)}
                            </div>
                          )}
                        </div>

                        {/* Name */}
                        <p className="text-xs font-bold text-slate-800 line-clamp-2 leading-tight group-hover:text-primary transition-colors">
                          {item.name}
                        </p>
                      </div>

                      <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400 font-medium">
                        <span>{isFolder ? 'Folder' : formatFileSize(item.size)}</span>
                        <div className="flex items-center space-x-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          {!isFolder && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedItem(item);
                                setIsDetailOpen(true);
                              }}
                              className="p-1 hover:text-primary hover:bg-slate-100 rounded"
                              title="Preview File"
                            >
                              <Eye className="h-3 w-3" />
                            </button>
                          )}
                          {item.webViewLink && (
                            <a
                              href={item.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="p-1 hover:text-primary hover:bg-slate-100 rounded"
                              title="Open in Google Drive"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteItem(item.id, item.name);
                            }}
                            className="p-1 hover:text-red-600 hover:bg-red-50 rounded"
                            title="Delete File"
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
          ) : (
            /* LIST VIEW */
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Name</th>
                    <th className="py-3 px-4 hidden sm:table-cell">Type</th>
                    <th className="py-3 px-4 hidden md:table-cell">Size</th>
                    <th className="py-3 px-4 hidden lg:table-cell">Modified</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((item) => {
                    const isFolder = item.mimeType === 'application/vnd.google-apps.folder';
                    return (
                      <tr
                        key={item.id}
                        onClick={() => {
                          if (isFolder) navigateToFolder({ id: item.id, name: item.name });
                          else {
                            setSelectedItem(item);
                            setIsDetailOpen(true);
                          }
                        }}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center space-x-3">
                            {getFileIcon(item.mimeType)}
                            <span className="font-bold text-slate-800 truncate max-w-[200px] sm:max-w-[320px]">
                              {item.name}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-500 hidden sm:table-cell">
                          {isFolder ? 'Folder' : (item.mimeType?.split('/')[1] || 'File')}
                        </td>
                        <td className="py-3 px-4 text-slate-500 hidden md:table-cell">
                          {isFolder ? '--' : formatFileSize(item.size)}
                        </td>
                        <td className="py-3 px-4 text-slate-500 hidden lg:table-cell">
                          {item.modifiedTime ? new Date(item.modifiedTime).toLocaleDateString() : '--'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center space-x-2" onClick={(e) => e.stopPropagation()}>
                            {!isFolder && (
                              <button
                                onClick={() => {
                                  setSelectedItem(item);
                                  setIsDetailOpen(true);
                                }}
                                className="p-1.5 text-slate-500 hover:text-primary hover:bg-slate-100 rounded-lg"
                                title="Preview File"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {item.webViewLink && (
                              <a
                                href={item.webViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 text-slate-500 hover:text-primary hover:bg-slate-100 rounded-lg"
                                title="Open in Google Drive"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                            <button
                              onClick={() => handleDeleteItem(item.id, item.name)}
                              className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg"
                              title="Delete File"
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
          )}
        </div>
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
                  <p className="text-xs text-slate-500">In "{currentFolder.name}"</p>
                </div>
              </div>

              <form onSubmit={handleCreateFolder} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Folder Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Q3 Deliverables"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                <div className="flex justify-end space-x-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsNewFolderOpen(false)}
                    className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingFolder}
                    className="px-5 py-2 text-xs font-bold text-white bg-primary hover:bg-primary-dark rounded-xl shadow-xs transition-colors"
                  >
                    {creatingFolder ? 'Creating...' : 'Create Folder'}
                  </button>
                </div>
              </form>
        </motion.div>
      </ModalShell>

      {/* Selected File Preview Modal */}
      <DriveFilePreviewModal
        isOpen={isDetailOpen}
        file={selectedItem}
        onClose={() => {
          setIsDetailOpen(false);
          setSelectedItem(null);
        }}
        onDelete={handleDeleteItem}
      />
    </div>
  );
}
