import { clearDriveTokens, getDriveAuthHeadersAsync, getValidDriveTokens } from './googleAuth';

// Helper to get non-expired access token string
export function getClientAccessToken(): string | null {
  const valid = getValidDriveTokens();
  return valid?.access_token || null;
}

function isHtmlProxyResponse(text: string, contentType?: string | null): boolean {
  const trimmed = (text || '').trim().toLowerCase();
  if (contentType && contentType.toLowerCase().includes('text/html')) return true;
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    trimmed.includes('<title>cookie check</title>')
  );
}

function safeParseJson<T = any>(text: string): T | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

// Convert Blob/File to base64 DataURL for local server upload fallback
function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Direct client-side upload to Google Drive REST API (bypasses preview proxy cookie checks)
async function uploadDirectlyToGoogleDrive(
  file: File | Blob,
  filename: string,
  folderId?: string,
  accessToken?: string,
  progressCb?: (progress: number) => void,
  signal?: AbortSignal
) {
  if (!accessToken) {
    throw new Error('Missing Google Drive access token');
  }
  if (signal?.aborted) {
    throw Object.assign(new Error('Upload cancelled'), { name: 'AbortError' });
  }

  const metadata: any = { name: filename };
  if (folderId && folderId !== 'root' && !folderId.startsWith('local-')) {
    metadata.parents = [folderId];
  }
  const mediaType = (file as any).type || 'application/octet-stream';

  // For files > 10 MB (up to 2 GB), use Google Drive Resumable Upload to avoid buffering in JS memory
  if (file.size > 10 * 1024 * 1024) {
    if (progressCb) progressCb(5);
    const initRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink,thumbnailLink',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mediaType,
          'X-Upload-Content-Length': String(file.size),
        },
        body: JSON.stringify(metadata),
        signal,
      }
    );
    if (!initRes.ok) {
      throw new Error(`Resumable upload init failed (${initRes.status})`);
    }
    const uploadUrl = initRes.headers.get('Location');
    if (!uploadUrl) {
      throw new Error('Missing Google Drive resumable upload URL');
    }

    return await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const onAbort = () => xhr.abort();
      if (signal) {
        if (signal.aborted) {
          reject(Object.assign(new Error('Upload cancelled'), { name: 'AbortError' }));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      xhr.open('PUT', uploadUrl, true);
      xhr.setRequestHeader('Content-Type', mediaType);
      if (progressCb) {
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            progressCb(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
      }
      xhr.onabort = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(Object.assign(new Error('Upload cancelled'), { name: 'AbortError' }));
      };
      xhr.onload = () => {
        signal?.removeEventListener('abort', onAbort);
        if (xhr.status >= 200 && xhr.status < 300) {
          if (progressCb) progressCb(100);
          const data = safeParseJson(xhr.responseText) || {};
          resolve({
            id: data.id,
            name: data.name || filename,
            webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
            thumbnailLink: data.thumbnailLink,
            url: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
            source: 'google-drive-direct',
          });
        } else {
          reject(new Error(`Resumable Drive upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Network error during resumable Drive upload'));
      };
      xhr.send(file);
    });
  }

  const boundary = 'sp_direct_boundary_' + Date.now();
  const delimiter = `\r\n--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const metadataPart =
    delimiter +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(metadata);
  const mediaPartHeader = delimiter + `Content-Type: ${mediaType}\r\n\r\n`;

  const fileArrayBuffer = await file.arrayBuffer();
  const uint8Metadata = new TextEncoder().encode(metadataPart);
  const uint8Header = new TextEncoder().encode(mediaPartHeader);
  const uint8Close = new TextEncoder().encode(closeDelimiter);

  const combined = new Uint8Array(
    uint8Metadata.length + uint8Header.length + fileArrayBuffer.byteLength + uint8Close.length
  );
  combined.set(uint8Metadata, 0);
  combined.set(uint8Header, uint8Metadata.length);
  combined.set(new Uint8Array(fileArrayBuffer), uint8Metadata.length + uint8Header.length);
  combined.set(uint8Close, uint8Metadata.length + uint8Header.length + fileArrayBuffer.byteLength);

  if (progressCb) progressCb(45);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,thumbnailLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: combined,
      signal,
    }
  );

  if (!res.ok) {
    if (res.status === 401) {
      clearDriveTokens();
      throw new Error('Google Drive session expired. Please reconnect Google Drive.');
    }
    const errText = await res.text();
    throw new Error(`Google Drive direct upload failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  if (progressCb) progressCb(100);

  const data = await res.json();
  return {
    id: data.id,
    url: data.webViewLink,
    webViewLink: data.webViewLink,
    thumbnailLink: data.thumbnailLink,
    name: filename,
    size: file.size,
    uploadedAt: new Date().toISOString(),
    source: 'google-drive',
  };
}

// Fallback to local server workspace upload if Drive is not available
async function uploadToLocalWorkspaceStorage(
  file: File | Blob,
  filename: string,
  progressCb?: (progress: number) => void,
  signal?: AbortSignal
) {
  if (signal?.aborted) {
    throw Object.assign(new Error('Upload cancelled'), { name: 'AbortError' });
  }
  if (progressCb) progressCb(30);
  const dataUrl = await fileToDataUrl(file);
  if (signal?.aborted) {
    throw Object.assign(new Error('Upload cancelled'), { name: 'AbortError' });
  }
  if (progressCb) progressCb(70);

  const res = await fetch('/api/upload-file', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: filename, dataUrl }),
    signal,
  });

  if (progressCb) progressCb(100);

  const rawText = await res.text();
  if (isHtmlProxyResponse(rawText, res.headers.get('content-type'))) {
    throw new Error(
      'Preview session verification interrupted the server upload. Please reload the page or reconnect Google Drive.'
    );
  }

  const data = safeParseJson(rawText);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'Failed to upload file to workspace storage');
  }

  return {
    id: `local-${Date.now()}`,
    url: data.url,
    webViewLink: data.url,
    thumbnailLink: data.url,
    name: filename,
    size: data.size || file.size,
    uploadedAt: new Date().toISOString(),
    source: 'workspace-local',
  };
}

async function uploadViaServerXhr(
  file: File | Blob,
  effectiveFileName: string,
  folderId: string | undefined,
  progressCb?: (progress: number) => void,
  signal?: AbortSignal
): Promise<any> {
  if (signal?.aborted) {
    throw Object.assign(new Error('Upload cancelled'), { name: 'AbortError' });
  }
  const authHeaders = await getDriveAuthHeadersAsync();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    if (signal) {
      if (signal.aborted) {
        reject(Object.assign(new Error('Upload cancelled'), { name: 'AbortError' }));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const formData = new FormData();

    formData.append('file', file, effectiveFileName);
    formData.append('filename', effectiveFileName);

    if (folderId && folderId !== 'root') {
      formData.append('folderId', folderId);
    }

    xhr.open('POST', '/api/drive/upload');
    xhr.withCredentials = true;

    Object.entries(authHeaders).forEach(([k, v]) => {
      xhr.setRequestHeader(k, v);
    });

    if (progressCb) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percentComplete = (event.loaded / event.total) * 100;
          progressCb(percentComplete);
        }
      };
    }

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(Object.assign(new Error('Upload cancelled'), { name: 'AbortError' }));
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      const contentType = xhr.getResponseHeader('content-type');
      const rawText = xhr.responseText || '';

      if (isHtmlProxyResponse(rawText, contentType)) {
        reject(new Error('PROXY_COOKIE_CHECK'));
        return;
      }

      const parsed = safeParseJson(rawText);
      if (xhr.status >= 200 && xhr.status < 300 && parsed && (parsed.id || parsed.url)) {
        if (parsed.isAuthError) {
          clearDriveTokens();
        }
        resolve({
          ...parsed,
          source: parsed.source || 'gdrive-central',
        });
        return;
      }

      if (xhr.status === 401 || parsed?.isAuthError) {
        clearDriveTokens();
      }
      reject(new Error(parsed?.error || `Server upload failed (${xhr.status})`));
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Network error connecting to Drive upload server'));
    };

    xhr.send(formData);
  });
}

export const uploadToDrive = async (
  file: File | Blob,
  arg2?: string | ((progress: number) => void),
  folderId?: string,
  onProgress?: (progress: number) => void,
  signal?: AbortSignal
): Promise<any> => {
  let filename: string | undefined = undefined;
  let progressCb: ((progress: number) => void) | undefined = onProgress;

  if (typeof arg2 === 'function') {
    progressCb = arg2;
  } else if (typeof arg2 === 'string') {
    filename = arg2;
  }

  const effectiveFileName = filename || (file instanceof File ? file.name : 'report.pdf');
  const isLocalFolder = Boolean(folderId && folderId.startsWith('local-'));
  const validTokens = getValidDriveTokens();
  const tokenStr = validTokens?.access_token || null;

  // 1. Prefer direct client-side Google Drive upload when the user has a valid OAuth token
  //    and is targeting a cloud folder — faster and immune to preview proxy HTML cookie checks.
  if (tokenStr && !isLocalFolder) {
    try {
      return await uploadDirectlyToGoogleDrive(
        file,
        effectiveFileName,
        folderId,
        tokenStr,
        progressCb,
        signal
      );
    } catch (directErr: any) {
      if (directErr?.name === 'AbortError' || signal?.aborted) throw directErr;
      console.warn('Direct Drive upload failed, falling back to server upload:', directErr?.message || directErr);
    }
  }

  // 2. Try server-side /api/drive/upload (supports centralized tokens and local archive)
  try {
    return await uploadViaServerXhr(file, effectiveFileName, folderId, progressCb, signal);
  } catch (serverErr: any) {
    if (serverErr?.name === 'AbortError' || signal?.aborted) throw serverErr;
    console.warn('Server Drive upload unavailable, trying local workspace fallback:', serverErr?.message || serverErr);

    // 3. Final fallback: JSON-based /api/upload-file local storage
    try {
      return await uploadToLocalWorkspaceStorage(file, effectiveFileName, progressCb, signal);
    } catch (localErr: any) {
      if (localErr?.name === 'AbortError' || signal?.aborted) throw localErr;
      if (serverErr?.message === 'PROXY_COOKIE_CHECK') {
        throw new Error(
          'Your browser preview session cookie needs to be refreshed. Please reload the page or click "Reconnect Drive" to upload directly to Google Drive.'
        );
      }
      throw new Error(localErr?.message || serverErr?.message || 'Upload failed');
    }
  }
};

export const createDriveFolder = async (name: string, parentId?: string) => {
  const validTokens = getValidDriveTokens();
  const tokenStr = validTokens?.access_token || null;
  let isAuthFailure = false;

  // 1. Direct client call first when valid token is present
  if (tokenStr) {
    const metadata: any = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
    };
    if (parentId && parentId !== 'root') {
      metadata.parents = [parentId];
    }
    try {
      const directRes = await fetch(
        'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink,parents',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenStr}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(metadata),
        }
      );
      if (directRes.ok) {
        return await directRes.json();
      } else if (directRes.status === 401 || directRes.status === 403) {
        isAuthFailure = true;
      }
    } catch (directErr) {
      console.warn('Direct Google Drive folder creation error:', directErr);
    }
  }

  // 2. Server-side fallback (e.g. permanent vault / centralized tokens)
  if (!isAuthFailure) {
    const headers = await getDriveAuthHeadersAsync({ 'Content-Type': 'application/json' });

    try {
      const res = await fetch('/api/drive/folders', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ name, parentId }),
      });
      const rawText = await res.text();
      if (!isHtmlProxyResponse(rawText, res.headers.get('content-type'))) {
        const data = safeParseJson(rawText);
        if (res.ok && data?.id) {
          return data;
        }
        if (res.status === 401 || data?.isAuthError) {
          isAuthFailure = true;
        }
      }
    } catch (err) {
      console.warn('Server folder create error:', err);
    }
  }

  if (isAuthFailure) {
    clearDriveTokens();
    throw new Error(
      'Google Drive authorization expired. Please reconnect Google Drive to create folders.'
    );
  }

  throw new Error('Failed to create folder on Google Drive. Please reconnect Google Drive or check your network.');
};

export const ensureProjectFolder = async (name = 'Project Daily Reports', parentId?: string) => {
  const validTokens = getValidDriveTokens();
  const tokenStr = validTokens?.access_token || null;
  let isAuthFailure = false;

  // 1. Direct client-side Google Drive check/create first when client token is available
  if (tokenStr) {
    try {
      let q = `mimeType = 'application/vnd.google-apps.folder' and name = '${name.replace(/'/g, "\\'")}' and trashed = false`;
      if (parentId && parentId !== 'root') {
        q += ` and '${parentId}' in parents`;
      }

      const checkRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=1&fields=files(id,name,webViewLink,parents)`,
        {
          headers: { Authorization: `Bearer ${tokenStr}` },
        }
      );

      if (checkRes.ok) {
        const checkData = await checkRes.json();
        if (checkData.files && checkData.files.length > 0) {
          return { ...checkData.files[0], created: false, isLocal: false };
        }
      } else if (checkRes.status === 401 || checkRes.status === 403) {
        isAuthFailure = true;
      }

      if (!isAuthFailure) {
        const metadata: any = {
          name,
          mimeType: 'application/vnd.google-apps.folder',
        };
        if (parentId && parentId !== 'root') {
          metadata.parents = [parentId];
        }
        const createRes = await fetch(
          'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink,parents',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tokenStr}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(metadata),
          }
        );
        if (createRes.ok) {
          const folderData = await createRes.json();
          return { ...folderData, created: true, isLocal: false };
        } else if (createRes.status === 401 || createRes.status === 403) {
          isAuthFailure = true;
        }
      }
    } catch (directErr: any) {
      console.warn('Direct Google Drive API call error:', directErr);
    }
  }

  // 2. Try server-side endpoint (for permanent vault / centralized admin tokens)
  if (!isAuthFailure) {
    const headers = await getDriveAuthHeadersAsync({ 'Content-Type': 'application/json' });

    try {
      const res = await fetch('/api/drive/ensure-folder', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ name, parentId }),
      });

      const rawText = await res.text();
      if (!isHtmlProxyResponse(rawText, res.headers.get('content-type'))) {
        const data = safeParseJson(rawText);
        if (res.ok && data?.id) {
          return data;
        }
        if (res.status === 401 || data?.isAuthError) {
          isAuthFailure = true;
        }
      }
    } catch (err: any) {
      console.warn('Server ensure-folder error:', err);
    }
  }

  // 3. Graceful fallback to Local Project Archive
  if (isAuthFailure) {
    clearDriveTokens();
  }

  console.log('[Drive Service] Activating local project reports storage fallback...');
  return {
    id: 'local-project-daily-reports',
    name,
    isLocal: true,
    isFallback: true,
    created: true,
    webViewLink: '/files',
    isAuthError: isAuthFailure,
    warning: isAuthFailure
      ? 'Google Drive session expired or unauthenticated. Reports synced to secure local workspace storage. Reconnect Google Drive to upload directly to cloud.'
      : 'Synced to local workspace archive.',
  };
};
