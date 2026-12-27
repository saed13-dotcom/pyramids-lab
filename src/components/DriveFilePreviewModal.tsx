import React, { useState, useEffect } from 'react';
import { 
  X, ExternalLink, Download, Trash2, Maximize2, Minimize2, 
  FileText, Image as ImageIcon, Video, Music, FileCode, FileSpreadsheet, 
  Copy, Check, RefreshCw, ZoomIn, ZoomOut, RotateCw, Eye, Info, Sparkles, FileArchive
} from 'lucide-react';
import { motion } from 'motion/react';
import { formatFileSize as formatBytes } from '../lib/fileIcons';
import { clearDriveTokens, getDriveAuthHeadersAsync } from '../lib/googleAuth';
import { useCopyToClipboard } from '../hooks/useCopyToClipboard';
import { ModalShell } from './ui/ModalShell';

interface DriveFilePreviewModalProps {
  isOpen: boolean;
  file: any | null;
  onClose: () => void;
  onDelete?: (fileId: string, name: string) => void;
}

export default function DriveFilePreviewModal({
  isOpen,
  file,
  onClose,
  onDelete
}: DriveFilePreviewModalProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeTab, setActiveTab] = useState<'preview' | 'code' | 'details'>('preview');
  const { copied, copy } = useCopyToClipboard({ toastMessage: 'Google Drive link copied to clipboard!' });
  const [iframeLoading, setIframeLoading] = useState(true);

  // Text content loading state
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  // Image zoom state
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    if (file) {
      setIframeLoading(true);
      setTextContent(null);
      setTextError(null);
      setZoom(1);
      setRotation(0);

      // Auto-select tab based on file type
      if (isTextOrCode(file.mimeType, file.name)) {
        setActiveTab('code');
        fetchTextContent(file.id);
      } else {
        setActiveTab('preview');
      }
    }
  }, [file]);

  if (!isOpen || !file) return null;

  // Determine file type category
  const mimeType = file.mimeType || '';
  const name = file.name || '';

  const isGoogleWorkspace = mimeType.includes('vnd.google-apps');
  const isImage = mimeType.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(name);
  const isAudio = mimeType.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac)$/i.test(name);
  const isVideo = mimeType.startsWith('video/') || /\.(mp4|webm|mov|avi|mkv)$/i.test(name);
  const isPdf = mimeType.includes('pdf') || /\.pdf$/i.test(name);

  function isTextOrCode(mime: string, filename: string): boolean {
    if (mime.startsWith('text/')) return true;
    if (mime.includes('json') || mime.includes('javascript') || mime.includes('typescript') || mime.includes('xml')) return true;
    return /\.(txt|json|js|ts|tsx|jsx|html|css|md|csv|py|java|c|cpp|rs|go|sql|sh|env|yml|yaml|xml)$/i.test(filename);
  }

  // Fetch text/code content via content proxy route
  const fetchTextContent = async (fileId: string) => {
    setTextLoading(true);
    setTextError(null);
    try {
      const headers = await getDriveAuthHeadersAsync();

      const res = await fetch(`/api/drive/files/${fileId}/content`, { headers });
      if (res.status === 401) {
        clearDriveTokens();
        throw new Error('Google Drive session expired. Please reconnect Google Drive.');
      }
      if (!res.ok) throw new Error('Could not read raw text content');

      const text = await res.text();
      setTextContent(text);
    } catch (err: any) {
      console.error('Error fetching text file content:', err);
      setTextError(err.message || 'Failed to load text content');
    } finally {
      setTextLoading(false);
    }
  };

  // Google Drive Embed Preview Link
  const getEmbedPreviewUrl = () => {
    if (file.id) {
      return `https://drive.google.com/file/d/${file.id}/preview`;
    }
    return file.webViewLink || '#';
  };

  const handleCopyLink = () => {
    const link = file.webViewLink || getEmbedPreviewUrl();
    copy(link);
  };

  const formatFileSize = (bytes?: string | number) => {
    if (!bytes) return 'Google Workspace Doc';
    const b = typeof bytes === 'string' ? parseInt(bytes, 10) : bytes;
    if (isNaN(b) || b === 0) return 'Google Workspace Doc';
    return formatBytes(b);
  };

  const getBadgeColor = () => {
    if (isPdf) return 'bg-red-100 text-red-700 border-red-200';
    if (isImage) return 'bg-purple-100 text-purple-700 border-purple-200';
    if (mimeType.includes('spreadsheet') || name.endsWith('.csv')) return 'bg-emerald-100 text-emerald-700 border-emerald-200';
    if (mimeType.includes('document')) return 'bg-blue-100 text-blue-700 border-blue-200';
    if (mimeType.includes('presentation')) return 'bg-amber-100 text-amber-700 border-amber-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  const getFileBadgeLabel = () => {
    if (mimeType.includes('spreadsheet')) return 'Google Sheet';
    if (mimeType.includes('document')) return 'Google Doc';
    if (mimeType.includes('presentation')) return 'Google Slide';
    if (isPdf) return 'PDF Document';
    if (isImage) return 'Image File';
    if (isVideo) return 'Video File';
    if (isAudio) return 'Audio File';
    if (isTextOrCode(mimeType, name)) return 'Code / Text';
    return 'Drive File';
  };

  return (
    <ModalShell isOpen={isOpen} onClose={onClose} backdropClassName="bg-slate-900/75 backdrop-blur-sm">
      <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 10 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className={`bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden transition-all duration-300 ${
            isFullscreen ? 'w-full h-full max-w-none rounded-none border-none' : 'w-full max-w-5xl h-[88vh]'
          }`}
        >
          {/* Header Bar */}
          <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800 flex-shrink-0">
            <div className="flex items-center space-x-3 min-w-0 pr-4">
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getBadgeColor()}`}>
                {getFileBadgeLabel()}
              </span>
              <h3 className="text-sm sm:text-base font-bold text-white truncate max-w-md sm:max-w-xl" title={name}>
                {name}
              </h3>
            </div>

            <div className="flex items-center space-x-2 flex-shrink-0">
              {/* Tab navigation if text/code */}
              {isTextOrCode(mimeType, name) && (
                <div className="hidden sm:flex bg-slate-800 p-0.5 rounded-xl border border-slate-700">
                  <button
                    onClick={() => setActiveTab('code')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                      activeTab === 'code' ? 'bg-primary text-white shadow-xs' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Raw Content
                  </button>
                  <button
                    onClick={() => setActiveTab('preview')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                      activeTab === 'preview' ? 'bg-primary text-white shadow-xs' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Drive Viewer
                  </button>
                  <button
                    onClick={() => setActiveTab('details')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                      activeTab === 'details' ? 'bg-primary text-white shadow-xs' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Metadata
                  </button>
                </div>
              )}

              {/* Copy Link Button */}
              <button
                onClick={handleCopyLink}
                className="p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-xl transition-colors"
                title="Copy Google Drive Share Link"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
              </button>

              {/* Open in Drive Button */}
              {file.webViewLink && (
                <a
                  href={file.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-xl transition-colors"
                  title="Open directly in Google Drive"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              )}

              {/* Fullscreen Toggle */}
              <button
                onClick={() => setIsFullscreen(!isFullscreen)}
                className="p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-xl transition-colors hidden sm:block"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>

              {/* Close Button */}
              <button
                onClick={onClose}
                className="p-2 text-slate-400 hover:text-white hover:bg-red-500/80 rounded-xl transition-colors ml-1"
                title="Close Modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Main Content Preview Stage */}
          <div className="flex-1 bg-slate-950 relative overflow-hidden flex flex-col justify-center items-center">
            
            {/* 1. CODE / RAW TEXT TAB */}
            {activeTab === 'code' && (
              <div className="w-full h-full bg-slate-900 text-slate-200 font-mono text-xs overflow-auto p-6">
                {textLoading ? (
                  <div className="flex flex-col items-center justify-center h-full text-slate-400">
                    <RefreshCw className="h-8 w-8 animate-spin text-primary mb-3" />
                    <p className="font-sans font-medium text-sm">Reading file content from Google Drive...</p>
                  </div>
                ) : textError ? (
                  <div className="flex flex-col items-center justify-center h-full text-center p-6">
                    <Info className="h-10 w-10 text-amber-400 mb-3" />
                    <h4 className="text-base font-bold text-white mb-1">Preview Unavailable for Raw Text</h4>
                    <p className="text-slate-400 max-w-md mb-4 text-xs font-sans">{textError}</p>
                    <button
                      onClick={() => setActiveTab('preview')}
                      className="px-4 py-2 bg-primary text-white rounded-xl text-xs font-bold font-sans"
                    >
                      Switch to Embedded Drive Viewer
                    </button>
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap leading-relaxed select-text font-mono">
                    {textContent}
                  </pre>
                )}
              </div>
            )}

            {/* 2. DETAILS TAB */}
            {activeTab === 'details' && (
              <div className="w-full h-full bg-slate-50 p-6 overflow-auto text-slate-800">
                <div className="max-w-2xl mx-auto bg-white p-8 rounded-2xl shadow-xs border border-slate-200">
                  <h4 className="text-lg font-bold text-slate-900 mb-6 border-b border-slate-100 pb-3 flex items-center">
                    <Info className="h-5 w-5 text-primary mr-2" /> File Metadata & Permissions
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                    <div>
                      <span className="text-slate-400 text-xs font-bold uppercase tracking-wider">File Name</span>
                      <p className="font-semibold text-slate-900 mt-1">{file.name}</p>
                    </div>
                    <div>
                      <span className="text-slate-400 text-xs font-bold uppercase tracking-wider">MIME Type</span>
                      <p className="font-semibold text-slate-900 mt-1">{file.mimeType}</p>
                    </div>
                    <div>
                      <span className="text-slate-400 text-xs font-bold uppercase tracking-wider">File Size</span>
                      <p className="font-semibold text-slate-900 mt-1">{formatFileSize(file.size)}</p>
                    </div>
                    <div>
                      <span className="text-slate-400 text-xs font-bold uppercase tracking-wider">Last Modified</span>
                      <p className="font-semibold text-slate-900 mt-1">
                        {file.modifiedTime ? new Date(file.modifiedTime).toLocaleString() : 'Unknown'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-400 text-xs font-bold uppercase tracking-wider">Google Drive ID</span>
                      <p className="font-mono text-xs text-slate-600 mt-1 break-all bg-slate-100 p-2 rounded-lg">{file.id}</p>
                    </div>
                    <div>
                      <span className="text-slate-400 text-xs font-bold uppercase tracking-wider">Owner</span>
                      <p className="font-semibold text-slate-900 mt-1">
                        {file.owners && file.owners.length > 0 ? file.owners[0].displayName || file.owners[0].emailAddress : 'Authenticated User'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 3. PREVIEW TAB (IMAGE / AUDIO / VIDEO / GOOGLE DRIVE IFRAME) */}
            {activeTab === 'preview' && (
              <div className="w-full h-full flex flex-col items-center justify-center relative">
                
                {/* Image Specific Viewer */}
                {isImage ? (
                  <div className="w-full h-full flex flex-col justify-center items-center relative overflow-hidden p-4">
                    {/* Image Controls */}
                    <div className="absolute top-4 left-4 z-20 flex items-center space-x-2 bg-slate-900/80 backdrop-blur-md p-1.5 rounded-xl border border-slate-700/60 shadow-lg text-white">
                      <button
                        onClick={() => setZoom(Math.min(zoom + 0.25, 3))}
                        className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 hover:text-white"
                        title="Zoom In"
                      >
                        <ZoomIn className="h-4 w-4" />
                      </button>
                      <span className="text-xs font-mono px-1">{Math.round(zoom * 100)}%</span>
                      <button
                        onClick={() => setZoom(Math.max(zoom - 0.25, 0.5))}
                        className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 hover:text-white"
                        title="Zoom Out"
                      >
                        <ZoomOut className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => setRotation((rotation + 90) % 360)}
                        className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 hover:text-white"
                        title="Rotate Clockwise"
                      >
                        <RotateCw className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="w-full h-full flex items-center justify-center overflow-auto">
                      <img
                        src={`/api/drive/files/${file.id}/content`}
                        onError={(e) => {
                          // Fallback to thumbnail link if content proxy fails
                          if (file.thumbnailLink) {
                            (e.target as HTMLImageElement).src = file.thumbnailLink.replace('=s220', '=s1200');
                          }
                        }}
                        alt={file.name}
                        style={{
                          transform: `scale(${zoom}) rotate(${rotation}deg)`,
                          transition: 'transform 0.2s ease-out'
                        }}
                        className="max-h-full max-w-full object-contain rounded-lg shadow-xl"
                      />
                    </div>
                  </div>
                ) : isAudio ? (
                  /* Audio Specific Player */
                  <div className="p-8 bg-slate-900 rounded-2xl border border-slate-800 shadow-2xl flex flex-col items-center max-w-md w-full text-center">
                    <div className="w-20 h-20 bg-primary/20 rounded-full flex items-center justify-center text-primary mb-4 border border-primary/30 animate-pulse">
                      <Music className="h-10 w-10" />
                    </div>
                    <h4 className="text-lg font-bold text-white mb-1 truncate w-full">{file.name}</h4>
                    <p className="text-xs text-slate-400 mb-6">{file.mimeType}</p>
                    
                    <audio 
                      controls 
                      autoPlay 
                      className="w-full rounded-xl"
                      src={`/api/drive/files/${file.id}/content`}
                    >
                      Your browser does not support audio playback.
                    </audio>
                  </div>
                ) : (
                  /* Universal Google Drive Embedded Viewer Frame (Docs, Sheets, Slides, PDF, Video, Office) */
                  <div className="w-full h-full relative">
                    {iframeLoading && (
                      <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-950 text-slate-400">
                        <RefreshCw className="h-8 w-8 animate-spin text-primary mb-3" />
                        <p className="text-sm font-medium">Loading Google Drive Preview...</p>
                      </div>
                    )}
                    <iframe
                      src={getEmbedPreviewUrl()}
                      className="w-full h-full border-none"
                      onLoad={() => setIframeLoading(false)}
                      title={`Preview of ${file.name}`}
                      allow="autoplay; encrypted-media"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer Toolbar */}
          <div className="px-5 py-3 bg-white border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500 flex-shrink-0">
            <div className="flex items-center space-x-4">
              <span>Size: <strong className="text-slate-800">{formatFileSize(file.size)}</strong></span>
              <span>•</span>
              <span>Type: <strong className="text-slate-800">{file.mimeType || 'Drive File'}</strong></span>
            </div>

            <div className="flex items-center space-x-3">
              {/* Download Option */}
              <a
                href={`/api/drive/files/${file.id}/content`}
                download={file.name}
                className="inline-flex items-center px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors"
              >
                <Download className="h-3.5 w-3.5 mr-1.5" />
                Download
              </a>

              {/* Direct Open in Drive */}
              {file.webViewLink && (
                <a
                  href={file.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center px-4 py-2 rounded-xl text-xs font-bold text-white bg-primary hover:bg-primary-dark shadow-xs transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                  Open in Google Drive
                </a>
              )}

              {/* Delete Option */}
              {onDelete && (
                <button
                  onClick={() => {
                    onDelete(file.id, file.name);
                    onClose();
                  }}
                  className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors"
                  title="Delete File"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </motion.div>
    </ModalShell>
  );
}
