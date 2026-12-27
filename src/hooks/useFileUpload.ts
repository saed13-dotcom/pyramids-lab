import { useState, useCallback } from 'react';
import { clearDriveTokens, getDriveAuthHeaders } from '../lib/googleAuth';

export interface UploadToDriveOptions {
  folderId?: string;
  folderName?: string;
  endpoint?: string;
  extraFields?: Record<string, string>;
}

export interface UploadedFileResponse {
  id?: string;
  name: string;
  url?: string;
  webViewLink?: string;
  downloadUrl?: string;
  mimeType?: string;
  size?: number;
  [key: string]: any;
}

/**
 * Shared hook managing file upload loading state and multipart Drive/server upload requests.
 */
export function useFileUpload() {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const uploadFile = useCallback(
    async (file: File, options: UploadToDriveOptions = {}): Promise<UploadedFileResponse> => {
      const { folderId, folderName, endpoint = '/api/drive/upload', extraFields } = options;
      setIsUploading(true);
      setUploadError(null);

      try {
        const formData = new FormData();
        formData.append('file', file);
        if (folderId) formData.append('folderId', folderId);
        if (folderName) formData.append('folderName', folderName);
        if (extraFields) {
          Object.entries(extraFields).forEach(([k, v]) => formData.append(k, v));
        }

        const headers = getDriveAuthHeaders();

        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: formData,
        });

        const data = await res.json().catch(() => ({}));
        if (res.status === 401 || data?.isAuthError) {
          clearDriveTokens();
        }
        if (!res.ok) {
          throw new Error(data.error || `Upload failed (${res.status})`);
        }

        return data;
      } catch (err: any) {
        const msg = err?.message || 'File upload failed';
        setUploadError(msg);
        throw err;
      } finally {
        setIsUploading(false);
      }
    },
    []
  );

  return { isUploading, setIsUploading, uploadError, uploadFile };
}
