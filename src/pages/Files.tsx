import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { collection, onSnapshot, query, where, orderBy, limit, addDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { FileText, Download, ExternalLink, Calendar, User, Folder, Upload, Cloud, X, Info, Eye, Search, Database, Sparkles } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useUsers } from '../contexts/AppDataContext';
import { useDriveStatus } from '../hooks/useDriveStatus';
import { useFileUpload } from '../hooks/useFileUpload';
import { clearDriveTokens, connectGoogleWorkspace, getDriveAuthHeadersAsync } from '../lib/googleAuth';
import { getUserName as resolveUserName } from '../utils/userHelpers';
import ModalShell from '../components/ui/ModalShell';
import { motion, AnimatePresence } from 'motion/react';
import toast from 'react-hot-toast';
import DriveExplorer from '../components/DriveExplorer';
import KnowledgeBaseManager from '../components/files/KnowledgeBaseManager';
import { getFileTypeConfig, formatFileSize } from '../lib/fileIcons';

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.1
    }
  }
};

const item = {
  hidden: { y: 20, opacity: 0 },
  show: { y: 0, opacity: 1 }
};

export default function Files() {
  const [files, setFiles] = useState<any[]>([]);
  const [driveFiles, setDriveFiles] = useState<any[]>([]);
  const { users } = useUsers();
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'app' | 'knowledge' | 'drive'>('app');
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
  const [selectedFile, setSelectedFile] = useState<any | null>(null);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const { isUploading: uploading, setIsUploading: setUploading } = useFileUpload();
  const { profile, isAdmin, user } = useAuth();

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    if (selectedFiles.length === 0) return;

    setUploading(true);
    try {
      for (const file of selectedFiles) {
        if (file.size > 50 * 1024 * 1024) {
          toast.error(`File ${file.name} is too large (> 50MB)`);
          continue;
        }

        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        // Send to backend server to save to disk
        const uploadRes = await fetch('/api/upload-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: file.name, dataUrl }),
        });

        if (!uploadRes.ok) {
          const errJson = await uploadRes.json().catch(() => ({}));
          throw new Error(errJson.error || `Server responded with ${uploadRes.status}`);
        }

        const uploadData = await uploadRes.json();

        // Save lightweight metadata in Firestore
        await addDoc(collection(db, 'files'), {
          name: file.name,
          url: uploadData.url,
          size: file.size,
          type: file.type || 'application/octet-stream',
          uploadedBy: user?.uid || profile?.uid || 'unknown',
          uploadedAt: new Date().toISOString(),
          sourceType: 'App',
          sourceTitle: 'Direct Upload',
          sourceId: 'upload-' + Date.now()
        });
      }
      toast.success(selectedFiles.length === 1 ? 'File uploaded successfully!' : `${selectedFiles.length} files uploaded successfully!`);
    } catch (err: any) {
      console.error('Upload error:', err);
      toast.error('Failed to upload file: ' + (err.message || 'Error'));
    } finally {
      setUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  // URL State for Filters
  const [searchParams, setSearchParams] = useSearchParams();
  const searchTerm = searchParams.get('q') || '';
  const [searchInput, setSearchInput] = useState(searchTerm);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== searchTerm) {
        setSearchParams(prev => {
          if (searchInput) prev.set('q', searchInput);
          else prev.delete('q');
          return prev;
        });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, searchTerm, setSearchParams]);

  useEffect(() => {
    // Fetch files from the dedicated collection (limit to 100 for efficiency)
    const qFiles = query(collection(db, 'files'), orderBy('uploadedAt', 'desc'), limit(100));
    const unsubscribeFiles = onSnapshot(qFiles, (snapshot) => {
      const allFiles = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setFiles(allFiles);
      setLoading(false);
    }, (error) => {
      console.error('Error listening to files:', error);
      setLoading(false);
    });

    return () => {
      unsubscribeFiles();
    };
  }, []);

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
            ? 'Google Drive linked permanently (24/7) for the entire team!'
            : 'Successfully connected to Google Drive!',
          { icon: '🎉' }
        );
        await checkDriveStatus();
        setTimeout(() => {
          fetchDriveFiles();
        }, 100);
      }
    } catch (err: any) {
      console.error('Google Drive Auth failed', err);
      toast.error(`Authentication failed: ${err.message}`);
    }
  };

  const fetchDriveFiles = async () => {
    const headers = await getDriveAuthHeadersAsync();

    try {
      const res = await fetch('/api/drive/files', { headers });
      if (!res.ok) {
        if (res.status === 401) {
          if (!isPermanent) {
            clearDriveTokens();
            setDriveConnected(false);
          }
          setDriveFiles([]);
          return;
        }
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to fetch files');
      }
      const files = await res.json();
      setDriveFiles(Array.isArray(files) ? files : []);
    } catch (error: any) {
      if (error.message !== 'Not authenticated') {
        console.error('Error fetching drive files:', error);
      }
      setDriveFiles([]);
    }
  };

  useEffect(() => {
    if (activeTab === 'drive' && driveConnected) {
      fetchDriveFiles();
    }
  }, [activeTab, driveConnected]);

  const fetchFileDetails = async (fileId: string) => {
    setDetailsLoading(true);
    setIsDetailsModalOpen(true);
    const headers = await getDriveAuthHeadersAsync();

    try {
      const res = await fetch(`/api/drive/files/${fileId}`, { headers });
      if (res.status === 401) {
        if (!isPermanent) {
          clearDriveTokens();
          setDriveConnected(false);
        }
        toast.error('Google Drive session expired. Please reconnect Google Drive.', { id: 'drive-auth-expired' });
        setIsDetailsModalOpen(false);
        return;
      }
      if (!res.ok) throw new Error('Failed to fetch details');
      const data = await res.json();
      setSelectedFile(data);
    } catch (error) {
      console.error('Error fetching file details:', error);
      toast.error('Failed to load file details.', { icon: '❌' });
      setIsDetailsModalOpen(false);
    } finally {
      setDetailsLoading(false);
    }
  };
  const getUserName = (uid: string) => resolveUserName(users, uid, 'Unknown User');

  const filteredFiles = useMemo(() => {
    if (!searchTerm) return files;
    const lowerSearch = searchTerm.toLowerCase();
    return files.filter(file => 
      (file.name && file.name.toLowerCase().includes(lowerSearch)) ||
      (file.sourceTitle && file.sourceTitle.toLowerCase().includes(lowerSearch))
    );
  }, [files, searchTerm]);

  const filteredDriveFiles = useMemo(() => {
    if (!searchTerm) return driveFiles;
    const lowerSearch = searchTerm.toLowerCase();
    return driveFiles.filter(file => 
      file.name && file.name.toLowerCase().includes(lowerSearch)
    );
  }, [driveFiles, searchTerm]);

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <motion.div 
      variants={container}
      initial="hidden"
      animate="show"
      className="space-y-8"
    >
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <motion.div variants={item}>
          <h1 className="text-2xl font-bold text-slate-900">Files & Documents</h1>
          <p className="mt-1 text-sm text-slate-500">
            Browse, upload, and share team files across the workspace and shared Google Drive
          </p>
          {(isPermanent || isCentralized || driveConnected) && (
            <div className="mt-2 inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Cloud className="w-3 h-3 mr-1.5" />
              {isPermanent
                ? `Always-On Shared Drive Active${adminEmail ? ` (${adminEmail})` : ''}`
                : `Shared Team Drive Active${adminEmail ? ` (${adminEmail})` : ''}`}
            </div>
          )}
        </motion.div>
        
        <motion.div variants={item} className="w-full sm:w-auto flex flex-col sm:flex-row items-center gap-3">
          <div className="w-full sm:w-64 relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-4 w-4 text-slate-400" />
            </div>
            <input
              type="text"
              placeholder="Search files..."
              className="pl-10 block w-full rounded-md border-slate-300 shadow-sm focus:border-primary focus:ring-primary sm:text-sm p-2 border"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <label className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-primary text-white rounded-xl font-bold text-xs shadow-md shadow-primary/20 hover:bg-slate-800 transition-all cursor-pointer whitespace-nowrap active:scale-95">
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Uploading...' : 'Upload File'}</span>
            <input
              type="file"
              multiple
              className="hidden"
              onChange={handleFileUpload}
              disabled={uploading}
            />
          </label>
        </motion.div>
      </div>

      <motion.div variants={item} className="border-b border-slate-200">
        <nav className="-mb-px flex space-x-6 sm:space-x-8">
          <button
            onClick={() => setActiveTab('app')}
            className={`${activeTab === 'app' ? 'border-primary text-primary' : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'} whitespace-nowrap py-4 px-1 border-b-2 font-semibold text-sm transition-all duration-200 flex items-center gap-2`}
          >
            <Folder className="w-4 h-4" />
            <span>App Files</span>
            <span className="ml-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600">
              {files.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('knowledge')}
            className={`${activeTab === 'knowledge' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'} whitespace-nowrap py-4 px-1 border-b-2 font-semibold text-sm transition-all duration-200 flex items-center gap-2`}
          >
            <Database className="w-4 h-4 text-indigo-600" />
            <span>Knowledge Base (AI Docs)</span>
            <span className="ml-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center gap-1">
              <Sparkles className="w-2.5 h-2.5 text-indigo-500" /> RAG
            </span>
          </button>

          <button
            onClick={() => setActiveTab('drive')}
            className={`${activeTab === 'drive' ? 'border-primary text-primary' : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'} whitespace-nowrap py-4 px-1 border-b-2 font-semibold text-sm transition-all duration-200 flex items-center gap-2`}
          >
            <Cloud className="w-4 h-4" />
            <span>Google Drive</span>
            <span
              className={`w-2 h-2 rounded-full ${driveConnected ? 'bg-emerald-500' : 'bg-amber-400'}`}
              title={driveConnected ? 'Shared Google Drive connected' : 'Awaiting Drive connection'}
            />
          </button>
        </nav>
      </motion.div>

      {activeTab === 'knowledge' ? (
        <motion.div variants={item}>
          <KnowledgeBaseManager />
        </motion.div>
      ) : activeTab === 'app' ? (
        filteredFiles.length === 0 ? (
          <motion.div variants={item} className="bg-white rounded-2xl shadow-sm border border-slate-200 p-12 text-center">
            <div className="mx-auto w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mb-4 border border-slate-100">
              <Folder className="w-8 h-8 text-slate-400" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-1">No files found</h3>
            <p className="text-slate-500 mb-6">
              {searchTerm ? 'Try adjusting your search.' : 'Upload files to share with your team or view files uploaded to tasks & reports.'}
            </p>
            <label className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-primary text-white rounded-xl font-bold text-xs shadow-md shadow-primary/20 hover:bg-slate-800 transition-all cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>{uploading ? 'Uploading...' : 'Upload First File'}</span>
              <input
                type="file"
                multiple
                className="hidden"
                onChange={handleFileUpload}
                disabled={uploading}
              />
            </label>
          </motion.div>
        ) : (
          <motion.div variants={item} className="bg-white shadow-sm rounded-2xl border border-slate-200 overflow-hidden">
            <ul className="divide-y divide-slate-100">
              <AnimatePresence>
                {filteredFiles.map((file, index) => {
                  const typeConfig = getFileTypeConfig(file.name, file.type);
                  const IconComp = typeConfig.Icon;

                  return (
                    <motion.li 
                      key={`${file.sourceId}-${index}`} 
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.2, delay: index * 0.05 }}
                      className="p-4 hover:bg-slate-50/80 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center min-w-0 flex-1">
                          <div className={`flex-shrink-0 h-11 w-11 sm:h-12 sm:w-12 ${typeConfig.bgClass} rounded-2xl flex items-center justify-center border ${typeConfig.borderClass} shadow-sm relative group`}>
                            <IconComp className={`h-5 w-5 sm:h-6 sm:w-6 ${typeConfig.colorClass}`} />
                          </div>
                          <div className="ml-3 sm:ml-4 min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-bold text-slate-900 truncate">
                                {file.name}
                              </p>
                              <span className={`px-2 py-0.5 text-[10px] font-black rounded-md border ${typeConfig.badgeClass} uppercase tracking-wider shrink-0`}>
                                {typeConfig.label}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] sm:text-xs text-slate-500">
                              <span className="flex items-center font-medium">
                                <User className="h-3 w-3 mr-1 text-slate-400" />
                                {getUserName(file.uploadedBy)}
                              </span>
                              <span className="flex items-center font-medium">
                                <Calendar className="h-3 w-3 mr-1 text-slate-400" />
                                {new Date(file.uploadedAt).toLocaleDateString()}
                              </span>
                              <span className="font-medium">{formatFileSize(file.size)}</span>
                              <span className={`px-2 py-0.5 rounded-full truncate max-w-[120px] sm:max-w-[200px] font-bold uppercase tracking-wider text-[0.6rem] ${file.sourceType === 'Task' ? 'text-primary bg-primary/10 border border-primary/20' : 'text-amber-600 bg-amber-50 border border-amber-100'}`}>
                                {file.sourceType}: {file.sourceTitle}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="flex-shrink-0">
                          <a
                            href={file.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 rounded-xl shadow-sm text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 active:scale-95 transition-all duration-200"
                            title="View / Download"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
                            <span className="hidden sm:inline">Open</span>
                          </a>
                        </div>
                      </div>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          </motion.div>
        )
      ) : (
        <motion.div variants={item}>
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
          />
        </motion.div>
      )}
      {/* File Details Modal */}
      {createPortal(
        <ModalShell isOpen={isDetailsModalOpen} onClose={() => setIsDetailsModalOpen(false)} zIndexClass="z-[100]">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white rounded-2xl text-left overflow-hidden shadow-2xl transform transition-all sm:max-w-lg w-full border border-slate-200"
          >
                <div className="bg-white px-6 pt-6 pb-6">
                <div className="flex justify-between items-start mb-6">
                  <h3 className="text-xl font-bold text-slate-900 truncate pr-8">
                    {detailsLoading ? 'Loading details...' : selectedFile?.name}
                  </h3>
                  <button
                    onClick={() => setIsDetailsModalOpen(false)}
                    className="text-slate-400 hover:text-slate-600 p-1 hover:bg-slate-100 rounded-lg transition-all"
                  >
                    <X className="h-6 w-6" />
                  </button>
                </div>

                {detailsLoading ? (
                  <div className="flex justify-center py-16">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
                  </div>
                ) : selectedFile && (
                  <div className="space-y-6">
                    {selectedFile.thumbnailLink && (
                      <div className="aspect-video w-full bg-slate-50 rounded-2xl overflow-hidden flex items-center justify-center border border-slate-200 shadow-inner">
                        <img 
                          src={selectedFile.thumbnailLink.replace('=s220', '=s800')} 
                          alt="Preview" 
                          className="max-h-full object-contain"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div className="col-span-2 p-4 bg-slate-50 rounded-xl border border-slate-200">
                        <p className="text-[0.65rem] text-slate-500 uppercase font-bold tracking-wider mb-1">Mime Type</p>
                        <p className="text-slate-900 font-mono text-xs truncate">{selectedFile.mimeType}</p>
                      </div>
                      
                      <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                        <p className="text-[0.65rem] text-slate-500 uppercase font-bold tracking-wider mb-1">Last Modified</p>
                        <p className="text-slate-900 font-medium">{new Date(selectedFile.modifiedTime).toLocaleString()}</p>
                      </div>

                      <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                        <p className="text-[0.65rem] text-slate-500 uppercase font-bold tracking-wider mb-1">Size</p>
                        <p className="text-slate-900 font-medium">{formatFileSize(parseInt(selectedFile.size))}</p>
                      </div>

                      <div className="col-span-2 p-4 bg-slate-50 rounded-xl border border-slate-200">
                        <p className="text-[0.65rem] text-slate-500 uppercase font-bold tracking-wider mb-1">Owners</p>
                        <div className="space-y-3 mt-2">
                          {selectedFile.owners?.map((owner: any) => (
                            <div key={owner.emailAddress} className="flex items-center space-x-3">
                              <img src={owner.photoLink} alt="" className="h-8 w-8 rounded-full border border-slate-200" referrerPolicy="no-referrer" />
                              <div>
                                <p className="text-sm font-bold text-slate-900">{owner.displayName}</p>
                                <p className="text-xs text-slate-500 font-medium">{owner.emailAddress}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="mt-8 flex space-x-3">
                      <a
                        href={selectedFile.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 inline-flex justify-center items-center px-6 py-3 border border-transparent text-sm font-bold rounded-xl shadow-md text-white bg-primary hover:bg-primary-dark focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-all duration-200"
                      >
                        <ExternalLink className="h-4 w-4 mr-2" />
                        Open in Google Drive
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
        </ModalShell>,
        document.body
      )}
    </motion.div>
  );
}
