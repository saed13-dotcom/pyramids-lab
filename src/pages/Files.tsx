import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  collection,
  onSnapshot,
  query,
  orderBy,
  limit,
  addDoc,
  deleteDoc,
  doc,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  ExternalLink,
  Calendar,
  Folder,
  Upload,
  Cloud,
  X,
  Search,
  LayoutGrid,
  List,
  Trash2,
  FileText,
  CheckSquare,
  HardDrive,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useUsers } from '../contexts/AppDataContext';
import { useDriveStatus } from '../hooks/useDriveStatus';
import { useFileUpload } from '../hooks/useFileUpload';
import { connectGoogleWorkspace } from '../lib/googleAuth';
import { uploadToDrive } from '../lib/drive';
import { getUserName as resolveUserName, matchesUserRecord } from '../utils/userHelpers';
import { getFileTypeConfig, formatFileSize } from '../lib/fileIcons';
import UserAvatar from '../components/ui/UserAvatar';
import { motion } from 'motion/react';
import toast from 'react-hot-toast';

const DriveExplorer = React.lazy(() => import('../components/DriveExplorer'));

type SourceFilter = 'all' | 'Task' | 'Report' | 'App';
type TypeCategory = 'all' | 'image' | 'doc' | 'tech';

function getTypeCategory(name = '', mime = ''): Exclude<TypeCategory, 'all'> {
  const n = name.toLowerCase();
  const m = mime.toLowerCase();
  if (m.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|bmp)$/.test(n)) return 'image';
  if (m.includes('pdf') || /\.(pdf|docx?|xlsx?|pptx?|csv|txt|md)$/.test(n)) return 'doc';
  return 'tech';
}

export default function Files() {
  const [files, setFiles] = useState<any[]>([]);
  const { users } = useUsers();
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<'app' | 'drive'>(() =>
    searchParams.get('tab') === 'drive' ? 'drive' : 'app'
  );
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeCategory>('all');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const {
    isDriveConnected: driveConnected,
    setIsDriveConnected: setDriveConnected,
    isCentralized,
    isPermanent,
    authMode,
    adminEmail,
    rootFolderId,
    oauthClientConfigured,
    expectedCallbackUrl,
    checkDriveStatus,
  } = useDriveStatus();
  const { isUploading: uploading, setIsUploading: setUploading } = useFileUpload();
  const { profile, isAdmin, user } = useAuth();

  useEffect(() => {
    if (!isAdmin && activeTab === 'drive') {
      setActiveTab('app');
    }
  }, [isAdmin, activeTab]);

  const searchTerm = searchParams.get('q') || '';
  const [searchInput, setSearchInput] = useState(searchTerm);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== searchTerm) {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (searchInput) next.set('q', searchInput);
            else next.delete('q');
            return next;
          },
          { replace: true }
        );
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, searchTerm, setSearchParams]);

  useEffect(() => {
    const qFiles = query(collection(db, 'files'), orderBy('uploadedAt', 'desc'), limit(150));
    const unsubscribeFiles = onSnapshot(
      qFiles,
      (snapshot) => {
        setFiles(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoading(false);
      },
      (error) => {
        console.error('Error listening to files:', error);
        setLoading(false);
      }
    );
    return () => unsubscribeFiles();
  }, []);

  const uploadFilesList = async (selectedFiles: File[]) => {
    if (selectedFiles.length === 0) return;
    setUploading(true);
    setUploadProgress(5);
    let uploadedCount = 0;

    try {
      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];
        if (file.size > 50 * 1024 * 1024) {
          toast.error(`${file.name} exceeds 50MB limit`);
          continue;
        }

        const result = await uploadToDrive(file, (pct) => {
          const overall = Math.round(((i + pct / 100) / selectedFiles.length) * 100);
          setUploadProgress(Math.max(5, overall));
        });

        const fileUrl =
          result.source === 'workspace-local'
            ? result.url || result.webViewLink || ''
            : result.webViewLink || result.url || `/api/drive/files/${result.id}/content`;

        await addDoc(collection(db, 'files'), {
          name: file.name,
          url: fileUrl,
          driveFileId: result.id || '',
          size: file.size,
          type: file.type || 'application/octet-stream',
          uploadedBy: user?.uid || profile?.uid || 'unknown',
          uploadedAt: new Date().toISOString(),
          sourceType: 'App',
          sourceTitle: 'Direct Upload',
          sourceId: `upload-${Date.now()}-${i}`,
          source: result.source || 'gdrive-central',
        });
        uploadedCount++;
      }

      if (uploadedCount > 0) {
        toast.success(
          uploadedCount === 1
            ? 'File uploaded to Drive Vault!'
            : `${uploadedCount} files uploaded to Drive Vault!`
        );
      }
    } catch (err: any) {
      console.error('Upload error:', err);
      toast.error('Upload failed: ' + (err?.message || 'Error'));
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    if (e.target) e.target.value = '';
    await uploadFilesList(selected);
  };

  const handleDeleteFile = async (file: any) => {
    if (!isAdmin && file.uploadedBy !== (profile?.uid || user?.uid)) {
      toast.error('Only an admin or the uploader can delete this file.');
      return;
    }
    try {
      await deleteDoc(doc(db, 'files', file.id));
      toast.success('File removed from workspace');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete file');
    }
  };

  const connectDrive = async () => {
    try {
      const result = await connectGoogleWorkspace({
        isAdmin,
        fallbackToBackendPopup: false,
      });
      if (result.connected) {
        setDriveConnected(true);
        toast.success(
          result.permanent
            ? 'Google Drive linked permanently (24/7) for the team!'
            : 'Connected to Google Drive!'
        );
        await checkDriveStatus();
      }
    } catch (err: any) {
      toast.error(`Drive connection failed: ${err.message}`);
    }
  };

  const getUserName = (uid: string) => resolveUserName(users, uid, 'Team Member');

  const stats = useMemo(() => {
    let fromTasks = 0;
    let fromReports = 0;
    let direct = 0;
    for (const f of files) {
      if (f.sourceType === 'Task') fromTasks++;
      else if (f.sourceType === 'Report') fromReports++;
      else direct++;
    }
    return { total: files.length, fromTasks, fromReports, direct };
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return files.filter((file) => {
      if (sourceFilter !== 'all') {
        const src = file.sourceType || 'App';
        if (sourceFilter === 'App') {
          if (src === 'Task' || src === 'Report') return false;
        } else if (src !== sourceFilter) {
          return false;
        }
      }
      if (typeFilter !== 'all') {
        if (getTypeCategory(file.name, file.type) !== typeFilter) return false;
      }
      if (q) {
        const haystack = [file.name, file.sourceTitle, getUserName(file.uploadedBy)]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [files, searchTerm, sourceFilter, typeFilter, users]);

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#2098D0]" />
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-5 pb-10"
      onDragOver={(e) => {
        e.preventDefault();
        if (activeTab === 'app') setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (activeTab !== 'app' || uploading) return;
        const dropped = Array.from(e.dataTransfer.files || []);
        if (dropped.length > 0) uploadFilesList(dropped);
      }}
    >
      {/* Clean SPX Header */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200/70 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 font-display flex items-center gap-2.5">
              <span className="p-2 bg-[#070D19] text-[#5CC2F2] rounded-xl shadow-xs">
                <Folder className="w-5 h-5" />
              </span>
              <span>Files &amp; Documents</span>
            </h1>
            {(isPermanent || isCentralized || driveConnected) && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <Cloud className="w-3.5 h-3.5" />
                <span>{isPermanent ? 'Drive Vault 24/7' : 'Drive Connected'}</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1 font-medium">
            Central repository for schematics, firmware binaries, logs, task files, and daily report attachments.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Clean 2-Tab Switcher */}
          <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200/70">
            <button
              type="button"
              onClick={() => setActiveTab('app')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'app'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Folder className="w-3.5 h-3.5 text-[#2098D0]" />
              <span>Workspace Files</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-600">
                {files.length}
              </span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('drive')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'drive'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Cloud className="w-3.5 h-3.5 text-[#2098D0]" />
                <span>Google Drive</span>
                <span
                  className={`w-2 h-2 rounded-full ${driveConnected ? 'bg-emerald-500' : 'bg-amber-400'}`}
                />
              </button>
            )}
          </div>

          <label className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[#2098D0] hover:bg-[#1982B3] text-white rounded-xl font-extrabold text-xs shadow-xs transition-colors cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? `Uploading ${uploadProgress ?? 0}%` : 'Upload Files'}</span>
            <input
              type="file"
              multiple
              className="hidden"
              onChange={handleFileUpload}
              disabled={uploading}
            />
          </label>
        </div>
      </header>

      {/* Upload Progress Bar */}
      {uploadProgress !== null && (
        <div className="bg-white rounded-xl border border-sky-200 p-3 space-y-1.5 shadow-2xs">
          <div className="flex justify-between text-xs font-bold text-[#116b96]">
            <span>Uploading to Google Drive Vault...</span>
            <span>{uploadProgress}%</span>
          </div>
          <div className="w-full h-1.5 bg-sky-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#2098D0] transition-all duration-200"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      {activeTab === 'drive' && isAdmin ? (
        <Suspense
          fallback={
            <div className="py-20 text-center text-xs font-semibold text-slate-500">
              Loading Admin Google Drive Explorer...
            </div>
          }
        >
          <DriveExplorer
            driveConnected={driveConnected}
            onConnectDrive={connectDrive}
            onRefreshStatus={checkDriveStatus}
            isCentralized={isCentralized}
            isPermanent={isPermanent}
            authMode={authMode}
            isAdmin={isAdmin}
            adminEmail={adminEmail}
            rootFolderId={rootFolderId}
            oauthClientConfigured={oauthClientConfigured}
            expectedCallbackUrl={expectedCallbackUrl}
            appFiles={files}
            resolveUploaderName={getUserName}
          />
        </Suspense>
      ) : (
        <div className="space-y-4">
          {/* 4-Card Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {[
              { key: 'all' as SourceFilter, label: 'Total Files', count: stats.total, icon: HardDrive, accent: 'bg-[#070D19] text-[#5CC2F2]' },
              { key: 'Task' as SourceFilter, label: 'From Tasks', count: stats.fromTasks, icon: CheckSquare, accent: 'bg-sky-500/15 text-[#2098D0]' },
              { key: 'Report' as SourceFilter, label: 'From Reports', count: stats.fromReports, icon: FileText, accent: 'bg-amber-500/15 text-amber-600' },
              { key: 'App' as SourceFilter, label: 'Direct Uploads', count: stats.direct, icon: Upload, accent: 'bg-emerald-500/15 text-emerald-600' },
            ].map((card) => {
              const active = sourceFilter === card.key;
              return (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => setSourceFilter(card.key)}
                  className={`text-left rounded-2xl p-3.5 border flex items-center gap-3 transition-all cursor-pointer ${
                    active
                      ? 'bg-[#070D19] text-white border-[#070D19] shadow-sm'
                      : 'bg-white border-slate-200/80 hover:border-slate-300 shadow-2xs'
                  }`}
                >
                  <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${active ? 'bg-white/15 text-[#5CC2F2]' : card.accent}`}>
                    <card.icon className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-base font-extrabold leading-none tabular-nums">{card.count}</div>
                    <div className={`text-[11px] font-bold mt-1 truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                      {card.label}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Search, Type Filters & Grid/List Toggle */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-2xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by file name, task, report, or engineer..."
                className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:outline-none focus:border-[#2098D0]"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-xl border border-slate-200/70">
                {[
                  { id: 'all', label: 'All Types' },
                  { id: 'image', label: 'Images' },
                  { id: 'doc', label: 'PDF & Docs' },
                  { id: 'tech', label: 'CAD / Code / Zip' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTypeFilter(t.id as TypeCategory)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      typeFilter === t.id
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200/70">
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  title="List view"
                  className={`p-1.5 rounded-lg cursor-pointer ${
                    viewMode === 'list' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  <List className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  title="Grid view"
                  className={`p-1.5 rounded-lg cursor-pointer ${
                    viewMode === 'grid' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Drag & Drop Highlight Banner */}
          {isDragging && (
            <div className="p-8 rounded-2xl border-2 border-dashed border-[#2098D0] bg-sky-50/70 text-center text-sm font-extrabold text-[#116b96]">
              Drop files anywhere to upload to SPX Drive Vault
            </div>
          )}

          {/* Files List / Grid */}
          {filteredFiles.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 border-dashed p-12 text-center space-y-3">
              <div className="mx-auto w-14 h-14 bg-slate-50 rounded-full flex items-center justify-center border border-slate-100">
                <Folder className="w-7 h-7 text-slate-400" />
              </div>
              <h3 className="text-base font-bold text-slate-900">No files match your filter</h3>
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                {searchTerm || sourceFilter !== 'all' || typeFilter !== 'all'
                  ? 'Clear filters to view all workspace files.'
                  : 'Drag & drop files here or click Upload Files to share with the team.'}
              </p>
              {(searchTerm || sourceFilter !== 'all' || typeFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setSourceFilter('all');
                    setTypeFilter('all');
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredFiles.map((file) => {
                const typeConfig = getFileTypeConfig(file.name, file.type);
                const IconComp = typeConfig.Icon;
                const uploader = users.find((u: any) => matchesUserRecord(u, file.uploadedBy));
                const isImg = getTypeCategory(file.name, file.type) === 'image';
                const canDelete = isAdmin || file.uploadedBy === (profile?.uid || user?.uid);

                return (
                  <div
                    key={file.id}
                    className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-sm transition-all overflow-hidden flex flex-col"
                  >
                    <div className={`h-32 flex items-center justify-center border-b border-slate-100 overflow-hidden ${isImg ? 'bg-slate-900/5' : typeConfig.bgClass}`}>
                      {isImg && file.url ? (
                        <img
                          src={file.url}
                          alt={file.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <IconComp className={`w-10 h-10 ${typeConfig.colorClass}`} />
                      )}
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-extrabold text-slate-900 line-clamp-2 break-all">
                            {file.name}
                          </p>
                          <span className={`px-1.5 py-0.5 text-[9px] font-black rounded border uppercase shrink-0 ${typeConfig.badgeClass}`}>
                            {typeConfig.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-slate-500">
                          <UserAvatar user={uploader || { name: getUserName(file.uploadedBy) }} sizeClass="w-4.5 h-4.5" />
                          <span className="truncate">{getUserName(file.uploadedBy)}</span>
                          <span>•</span>
                          <span className="shrink-0">{formatFileSize(file.size)}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span className="text-[10px] font-bold text-slate-500 truncate">
                          {file.sourceType || 'App'}: {file.sourceTitle || 'Upload'}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <a
                            href={file.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Open</span>
                          </a>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteFile(file)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Remove file"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white shadow-2xs rounded-2xl border border-slate-200/80 overflow-hidden">
              <ul className="divide-y divide-slate-100">
                {filteredFiles.map((file) => {
                  const typeConfig = getFileTypeConfig(file.name, file.type);
                  const IconComp = typeConfig.Icon;
                  const uploader = users.find((u: any) => matchesUserRecord(u, file.uploadedBy));
                  const canDelete = isAdmin || file.uploadedBy === (profile?.uid || user?.uid);

                  return (
                    <li
                      key={file.id}
                      className="p-3.5 sm:p-4 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className={`w-10 h-10 ${typeConfig.bgClass} rounded-xl flex items-center justify-center border ${typeConfig.borderClass} shrink-0`}>
                          <IconComp className={`w-5 h-5 ${typeConfig.colorClass}`} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                              {file.name}
                            </p>
                            <span className={`px-1.5 py-0.5 text-[9px] font-black rounded border uppercase shrink-0 ${typeConfig.badgeClass}`}>
                              {typeConfig.label}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <UserAvatar user={uploader || { name: getUserName(file.uploadedBy) }} sizeClass="w-4 h-4" />
                              <span>{getUserName(file.uploadedBy)}</span>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-slate-400" />
                              {file.uploadedAt ? new Date(file.uploadedAt).toLocaleDateString() : ''}
                            </span>
                            <span>{formatFileSize(file.size)}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              file.sourceType === 'Task'
                                ? 'bg-sky-50 text-[#116b96]'
                                : file.sourceType === 'Report'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-600'
                            }`}>
                              {file.sourceType || 'App'}: {file.sourceTitle || 'Upload'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <a
                          href={file.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                          <span className="hidden sm:inline">Open</span>
                        </a>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteFile(file)}
                            className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            title="Remove file"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}
