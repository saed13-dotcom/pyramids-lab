import { 
  FileText, 
  FileSpreadsheet, 
  FileCode, 
  FileArchive, 
  Image as ImageIcon, 
  Film, 
  Music, 
  File as GenericFile,
  LucideIcon
} from 'lucide-react';

export interface FileTypeConfig {
  Icon: LucideIcon;
  label: string;
  colorClass: string;
  bgClass: string;
  borderClass: string;
  badgeClass: string;
}

export function getFileTypeConfig(fileName: string = '', mimeType: string = ''): FileTypeConfig {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  const type = (mimeType || '').toLowerCase();

  // Images
  if (type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(ext)) {
    return {
      Icon: ImageIcon,
      label: ext.toUpperCase() || 'IMG',
      colorClass: 'text-emerald-600',
      bgClass: 'bg-emerald-50',
      borderClass: 'border-emerald-200/80',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200'
    };
  }

  // PDF
  if (type.includes('pdf') || ext === 'pdf') {
    return {
      Icon: FileText,
      label: 'PDF',
      colorClass: 'text-rose-600',
      bgClass: 'bg-rose-50',
      borderClass: 'border-rose-200/80',
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-200'
    };
  }

  // Spreadsheets (Excel / CSV)
  if (type.includes('spreadsheet') || type.includes('excel') || type.includes('csv') || ['xls', 'xlsx', 'csv'].includes(ext)) {
    return {
      Icon: FileSpreadsheet,
      label: ext.toUpperCase() || 'XLS',
      colorClass: 'text-green-600',
      bgClass: 'bg-green-50',
      borderClass: 'border-green-200/80',
      badgeClass: 'bg-green-100 text-green-800 border-green-200'
    };
  }

  // Documents (Word / Text)
  if (type.includes('word') || type.includes('document') || ['doc', 'docx', 'rtf', 'odt'].includes(ext)) {
    return {
      Icon: FileText,
      label: ext.toUpperCase() || 'DOC',
      colorClass: 'text-blue-600',
      bgClass: 'bg-blue-50',
      borderClass: 'border-blue-200/80',
      badgeClass: 'bg-blue-100 text-blue-800 border-blue-200'
    };
  }

  // Code / Structured Data
  if (['json', 'js', 'ts', 'jsx', 'tsx', 'html', 'css', 'py', 'xml', 'sql', 'sh', 'md'].includes(ext) || type.includes('json') || type.includes('javascript') || type.includes('html')) {
    return {
      Icon: FileCode,
      label: ext.toUpperCase() || 'CODE',
      colorClass: 'text-cyan-600',
      bgClass: 'bg-cyan-50',
      borderClass: 'border-cyan-200/80',
      badgeClass: 'bg-cyan-100 text-cyan-800 border-cyan-200'
    };
  }

  // Compressed / Archives
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2'].includes(ext) || type.includes('zip') || type.includes('compressed') || type.includes('archive')) {
    return {
      Icon: FileArchive,
      label: ext.toUpperCase() || 'ZIP',
      colorClass: 'text-amber-600',
      bgClass: 'bg-amber-50',
      borderClass: 'border-amber-200/80',
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-200'
    };
  }

  // Audio
  if (type.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext)) {
    return {
      Icon: Music,
      label: ext.toUpperCase() || 'AUDIO',
      colorClass: 'text-purple-600',
      bgClass: 'bg-purple-50',
      borderClass: 'border-purple-200/80',
      badgeClass: 'bg-purple-100 text-purple-800 border-purple-200'
    };
  }

  // Video
  if (type.startsWith('video/') || ['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext)) {
    return {
      Icon: Film,
      label: ext.toUpperCase() || 'VIDEO',
      colorClass: 'text-indigo-600',
      bgClass: 'bg-indigo-50',
      borderClass: 'border-indigo-200/80',
      badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200'
    };
  }

  // Generic Plain Text or Default
  if (ext === 'txt') {
    return {
      Icon: FileText,
      label: 'TXT',
      colorClass: 'text-slate-600',
      bgClass: 'bg-slate-50',
      borderClass: 'border-slate-200/80',
      badgeClass: 'bg-slate-100 text-slate-800 border-slate-200'
    };
  }

  return {
    Icon: GenericFile,
    label: ext.toUpperCase() || 'FILE',
    colorClass: 'text-slate-600',
    bgClass: 'bg-slate-50',
    borderClass: 'border-slate-200/80',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-200'
  };
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || isNaN(bytes)) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}
