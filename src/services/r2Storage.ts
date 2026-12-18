import { auth } from './firebase';

export type R2StorageCategory =
  | 'deliverables'
  | 'tasks'
  | 'reports'
  | 'executed-works'
  | 'expenses'
  | 'project-reviews'
  | 'excel-logs';

export interface R2UploadResult {
  key: string;
  contentType: string;
  size: number;
}

export interface R2UploadProgressMeta {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond?: number;
  etaSeconds?: number;
}

export interface R2UploadParams {
  category: R2StorageCategory;
  scopeId: string;
  fileId: string;
  fileName: string;
  contentType: string;
  data: Blob | ArrayBuffer | Uint8Array;
  signal?: AbortSignal;
  onProgress?: (
    loadedBytes: number,
    totalBytes: number,
    percent: number,
    meta?: R2UploadProgressMeta
  ) => void;
}

export class R2UploadAbortedError extends Error {
  public readonly isUploadAborted = true;
  constructor(message = 'تم إلغاء رفع الملف.') {
    super(message);
    this.name = 'R2UploadAbortedError';
  }
}

export function isR2UploadAbortedError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof R2UploadAbortedError) return true;
  if (typeof err === 'object' && 'isUploadAborted' in err && (err as { isUploadAborted?: boolean }).isUploadAborted) {
    return true;
  }
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

export function formatUploadSpeed(bytesPerSecond?: number): string {
  if (!bytesPerSecond || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return '';
  }
  if (bytesPerSecond >= 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  if (bytesPerSecond >= 1024) {
    return `${Math.round(bytesPerSecond / 1024)} KB/s`;
  }
  return `${Math.round(bytesPerSecond)} B/s`;
}

export function formatEtaArabic(etaSeconds?: number): string {
  if (etaSeconds === undefined || !Number.isFinite(etaSeconds) || etaSeconds < 0) {
    return '';
  }
  const rounded = Math.max(1, Math.round(etaSeconds));
  if (rounded < 60) {
    return `متبقي ~${rounded} ث`;
  }
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (mins < 60) {
    return secs > 0 ? `متبقي ~${mins} د ${secs} ث` : `متبقي ~${mins} د`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `متبقي ~${hrs} س ${remMins} د` : `متبقي ~${hrs} س`;
}

async function getFirebaseBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('يرجى تسجيل الدخول أولاً للوصول إلى التخزين السحابي.');
  }
  return user.getIdToken();
}

function toBlob(data: Blob | ArrayBuffer | Uint8Array, contentType: string): Blob {
  if (data instanceof Blob) {
    return data.type ? data : new Blob([data], { type: contentType });
  }
  if (data instanceof Uint8Array) {
    return new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer], {
      type: contentType
    });
  }
  return new Blob([data], { type: contentType });
}

async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const json = (await response.json()) as { error?: string };
    if (json && typeof json.error === 'string' && json.error.trim()) {
      return json.error.trim();
    }
  } catch {
    // ignore non-json error response
  }
  return fallback;
}

function xhrUpload(
  method: 'PUT' | 'POST',
  url: string,
  blob: Blob,
  headers: Record<string, string>,
  onProgress?: (
    loadedBytes: number,
    totalBytes: number,
    percent: number,
    meta?: R2UploadProgressMeta
  ) => void,
  signal?: AbortSignal
): Promise<{ status: number; responseText: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new R2UploadAbortedError());
      return;
    }

    const xhr = new XMLHttpRequest();
    const startTime = performance.now();
    let lastSampleTime = startTime;
    let lastSampleBytes = 0;
    let smoothedBps = 0;

    const cleanupAbort = () => {
      if (signal) {
        signal.removeEventListener('abort', handleAbort);
      }
    };

    const handleAbort = () => {
      try {
        xhr.abort();
      } catch {
        // ignore
      }
    };

    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    xhr.open(method, url, true);
    Object.entries(headers).forEach(([k, v]) => {
      xhr.setRequestHeader(k, v);
    });

    xhr.upload.onprogress = (evt) => {
      const total = evt.lengthComputable && evt.total > 0 ? evt.total : blob.size;
      const loaded = Math.min(total, evt.loaded);
      const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;

      const now = performance.now();
      const totalElapsedSec = (now - startTime) / 1000;
      const deltaMs = now - lastSampleTime;

      if (deltaMs >= 200 && loaded > lastSampleBytes) {
        const instantBps = (loaded - lastSampleBytes) / (deltaMs / 1000);
        smoothedBps = smoothedBps > 0 ? smoothedBps * 0.65 + instantBps * 0.35 : instantBps;
        lastSampleTime = now;
        lastSampleBytes = loaded;
      } else if (smoothedBps === 0 && totalElapsedSec >= 0.12 && loaded > 0) {
        smoothedBps = loaded / totalElapsedSec;
      }

      const bytesPerSecond = smoothedBps > 0 ? smoothedBps : undefined;
      const remainingBytes = Math.max(0, total - loaded);
      const etaSeconds =
        bytesPerSecond && bytesPerSecond > 0 && remainingBytes > 0
          ? remainingBytes / bytesPerSecond
          : loaded >= total
            ? 0
            : undefined;

      onProgress?.(loaded, total, percent, {
        loadedBytes: loaded,
        totalBytes: total,
        percent,
        bytesPerSecond,
        etaSeconds
      });
    };

    xhr.onload = () => {
      cleanupAbort();
      resolve({ status: xhr.status, responseText: xhr.responseText || '' });
    };

    xhr.onabort = () => {
      cleanupAbort();
      reject(new R2UploadAbortedError());
    };

    xhr.onerror = () => {
      cleanupAbort();
      if (signal?.aborted) {
        reject(new R2UploadAbortedError());
        return;
      }
      const err = new Error('XHR_NETWORK_OR_CORS_ERROR') as Error & { isNetworkError?: boolean };
      err.isNetworkError = true;
      reject(err);
    };

    xhr.ontimeout = () => {
      cleanupAbort();
      reject(new Error('انتهت مهلة رفع الملف إلى السحابة. يرجى المحاولة مرة أخرى.'));
    };

    xhr.send(blob);
  });
}

/**
 * Uploads a file to Cloudflare R2 under the `dc/` prefix.
 * 1. Requests a short-lived Presigned PUT URL from the server.
 * 2. Uploads directly from browser to Cloudflare R2 with real-time progress, speed, ETA, and AbortSignal cancellation.
 * 3. If direct browser PUT is blocked by R2 bucket CORS, transparently falls back
 *    to the authenticated server relay endpoint so uploads always succeed.
 */
export async function uploadBlobToR2(params: R2UploadParams): Promise<R2UploadResult> {
  if (params.signal?.aborted) {
    throw new R2UploadAbortedError();
  }

  const token = await getFirebaseBearerToken();
  if (params.signal?.aborted) {
    throw new R2UploadAbortedError();
  }

  const blob = toBlob(params.data, params.contentType);
  const fileSizeBytes = blob.size;

  let presignRes: Response;
  try {
    presignRes = await fetch('/api/storage/presign-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        category: params.category,
        scopeId: params.scopeId,
        fileId: params.fileId,
        fileName: params.fileName,
        contentType: params.contentType,
        fileSizeBytes
      }),
      signal: params.signal
    });
  } catch (err) {
    if (isR2UploadAbortedError(err) || params.signal?.aborted) {
      throw new R2UploadAbortedError();
    }
    throw err;
  }

  if (!presignRes.ok) {
    throw new Error(
      await parseErrorMessage(presignRes, 'تعذر تجهيز رابط الرفع الآمن إلى Cloudflare R2.')
    );
  }

  const presignData = (await presignRes.json()) as {
    uploadUrl: string;
    key: string;
    contentType: string;
  };

  if (params.signal?.aborted) {
    throw new R2UploadAbortedError();
  }

  // Attempt direct browser PUT to Cloudflare R2 Presigned URL
  let shouldFallbackToRelay = false;
  try {
    const putResult = await xhrUpload(
      'PUT',
      presignData.uploadUrl,
      blob,
      { 'Content-Type': presignData.contentType },
      params.onProgress,
      params.signal
    );

    if (putResult.status >= 200 && putResult.status < 300) {
      params.onProgress?.(fileSizeBytes, fileSizeBytes, 100, {
        loadedBytes: fileSizeBytes,
        totalBytes: fileSizeBytes,
        percent: 100,
        etaSeconds: 0
      });
      return {
        key: presignData.key,
        contentType: presignData.contentType,
        size: fileSizeBytes
      };
    }

    if (putResult.status === 0) {
      shouldFallbackToRelay = true;
    } else {
      throw new Error(`فشل رفع الملف إلى Cloudflare R2 (رمز ${putResult.status}).`);
    }
  } catch (err) {
    if (isR2UploadAbortedError(err) || params.signal?.aborted) {
      throw new R2UploadAbortedError();
    }
    if (err instanceof Error && (err as Error & { isNetworkError?: boolean }).isNetworkError) {
      shouldFallbackToRelay = true;
    } else {
      throw err;
    }
  }

  if (shouldFallbackToRelay) {
    if (params.signal?.aborted) {
      throw new R2UploadAbortedError();
    }
    const relayResult = await xhrUpload(
      'POST',
      '/api/storage/upload',
      blob,
      {
        Authorization: `Bearer ${token}`,
        'Content-Type': presignData.contentType,
        'X-R2-Category': params.category,
        'X-R2-Scope-Id': params.scopeId,
        'X-R2-File-Id': params.fileId,
        'X-R2-File-Name': encodeURIComponent(params.fileName)
      },
      params.onProgress,
      params.signal
    );

    if (relayResult.status >= 200 && relayResult.status < 300) {
      const parsed = JSON.parse(relayResult.responseText) as R2UploadResult;
      params.onProgress?.(fileSizeBytes, fileSizeBytes, 100, {
        loadedBytes: fileSizeBytes,
        totalBytes: fileSizeBytes,
        percent: 100,
        etaSeconds: 0
      });
      return {
        key: parsed.key || presignData.key,
        contentType: parsed.contentType || presignData.contentType,
        size: parsed.size || fileSizeBytes
      };
    }

    let relayErrMsg = `فشل رفع الملف إلى Cloudflare R2 (رمز ${relayResult.status}).`;
    try {
      const errJson = JSON.parse(relayResult.responseText) as { error?: string };
      if (errJson?.error) relayErrMsg = errJson.error;
    } catch {
      // keep default
    }
    throw new Error(relayErrMsg);
  }

  throw new Error('تعذر إكمال رفع الملف إلى Cloudflare R2.');
}

/**
 * Requests a short-lived Presigned GET URL from the server for a file stored in R2.
 */
export async function getR2PresignedDownloadUrl(
  key: string,
  options?: { fileName?: string; download?: boolean }
): Promise<string> {
  const token = await getFirebaseBearerToken();
  const res = await fetch('/api/storage/presign-download', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      key,
      fileName: options?.fileName,
      download: Boolean(options?.download)
    })
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'تعذر تجهيز رابط تحميل الملف من السحابة.'));
  }

  const data = (await res.json()) as { downloadUrl: string };
  if (!data?.downloadUrl) {
    throw new Error('لم يتم إرجاع رابط تحميل صالح من الخادم.');
  }
  return data.downloadUrl;
}

/**
 * Fetches a file from Cloudflare R2 as a Blob:
 * 1. Requests a Presigned GET URL and fetches directly from R2.
 * 2. If direct browser fetch is blocked by R2 CORS, transparently falls back
 *    to the authenticated server proxy stream.
 */
export async function fetchR2FileBlob(
  key: string,
  options?: { fileName?: string; fallbackMimeType?: string }
): Promise<Blob> {
  const presignedUrl = await getR2PresignedDownloadUrl(key, {
    fileName: options?.fileName,
    download: false
  });

  try {
    const directRes = await fetch(presignedUrl, { method: 'GET' });
    if (directRes.ok) {
      const rawBlob = await directRes.blob();
      if (!rawBlob.type && options?.fallbackMimeType) {
        return new Blob([rawBlob], { type: options.fallbackMimeType });
      }
      return rawBlob;
    }
    if (directRes.status === 404) {
      throw new Error('تعذر العثور على الملف في Cloudflare R2 (ربما تم حذفه).');
    }
  } catch (err) {
    // Re-throw explicit 404 errors; fall through to proxy on CORS/TypeError
    if (err instanceof Error && err.message.includes('Cloudflare R2')) {
      throw err;
    }
  }

  // Fallback to authenticated server proxy
  const token = await getFirebaseBearerToken();
  const qs = new URLSearchParams({ key });
  if (options?.fileName) qs.set('fileName', options.fileName);

  const proxyRes = await fetch(`/api/storage/proxy?${qs.toString()}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!proxyRes.ok) {
    throw new Error(await parseErrorMessage(proxyRes, 'تعذر تحميل الملف من Cloudflare R2.'));
  }

  const proxyBlob = await proxyRes.blob();
  if (!proxyBlob.type && options?.fallbackMimeType) {
    return new Blob([proxyBlob], { type: options.fallbackMimeType });
  }
  return proxyBlob;
}

/**
 * Moves an object under `dc/` to the Cloudflare R2 Recycle Bin (`dc/recycle-bin/{originalKey}`),
 * or permanently deletes a recycled object when `options.permanent === true` (Admin only).
 */
export async function deleteR2Object(
  key?: string,
  options?: { permanent?: boolean }
): Promise<boolean> {
  if (!key || !key.startsWith('dc/')) return false;
  const isPermanent = options?.permanent === true;
  if (isPermanent && !key.startsWith('dc/recycle-bin/')) return false;

  try {
    const user = auth.currentUser;
    if (!user) return false;
    const token = await user.getIdToken();
    const payload = isPermanent ? { key, permanent: true } : { key };
    const res = await fetch('/api/storage/object', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface ProjectArchiveFileItem {
  key: string;
  relativePath: string;
  folderPath: string;
  fileName: string;
  size: number;
  lastModified: string;
}

export interface ProjectArchiveListResponse {
  projectCode: string;
  prefix: string;
  files: ProjectArchiveFileItem[];
}

/**
 * Lists all non-system files stored in Cloudflare R2 under `dc/projects/{projectCode}/` (Admin Only).
 */
export async function listProjectArchiveFiles(
  projectCode: string
): Promise<ProjectArchiveListResponse> {
  const token = await getFirebaseBearerToken();
  const qs = new URLSearchParams({ projectCode: projectCode.trim() });
  const res = await fetch(`/api/storage/archive/list?${qs.toString()}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    }
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'تعذر تحميل ملفات أرشيف المشروع من السحابة.'));
  }

  const data = (await res.json()) as ProjectArchiveListResponse;
  return {
    projectCode: data.projectCode || projectCode,
    prefix: data.prefix || `dc/projects/${projectCode}/`,
    files: Array.isArray(data.files) ? data.files : []
  };
}

export interface ProjectArchiveUploadParams {
  projectCode: string;
  folderPath: string;
  file: File;
  signal?: AbortSignal;
  onProgress?: (
    loadedBytes: number,
    totalBytes: number,
    percent: number,
    meta?: R2UploadProgressMeta
  ) => void;
}

/**
 * Uploads a file directly into `dc/projects/{projectCode}/{folderPath}/{fileName}` (Admin Only)
 * with live progress, speed, ETA, cancellation, and automatic CORS relay fallback.
 */
export async function uploadProjectArchiveFile(
  params: ProjectArchiveUploadParams
): Promise<ProjectArchiveFileItem> {
  if (params.signal?.aborted) {
    throw new R2UploadAbortedError();
  }

  const token = await getFirebaseBearerToken();
  if (params.signal?.aborted) {
    throw new R2UploadAbortedError();
  }

  const contentType = params.file.type || 'application/octet-stream';
  const fileSizeBytes = params.file.size;

  let presignRes: Response;
  try {
    presignRes = await fetch('/api/storage/archive/presign-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        projectCode: params.projectCode,
        folderPath: params.folderPath,
        fileName: params.file.name,
        contentType,
        fileSizeBytes
      }),
      signal: params.signal
    });
  } catch (err) {
    if (isR2UploadAbortedError(err)) {
      throw new R2UploadAbortedError();
    }
    throw err;
  }

  if (!presignRes.ok) {
    throw new Error(await parseErrorMessage(presignRes, 'تعذر تجهيز رابط الرفع لأرشيف المشروع.'));
  }

  const presignData = (await presignRes.json()) as {
    uploadUrl: string;
    key: string;
    fileName: string;
    folderPath: string;
    contentType: string;
  };

  let shouldFallbackToRelay = false;
  try {
    const putResult = await xhrUpload(
      'PUT',
      presignData.uploadUrl,
      params.file,
      { 'Content-Type': presignData.contentType },
      params.onProgress,
      params.signal
    );

    if (putResult.status >= 200 && putResult.status < 300) {
      params.onProgress?.(fileSizeBytes, fileSizeBytes, 100, {
        loadedBytes: fileSizeBytes,
        totalBytes: fileSizeBytes,
        percent: 100,
        etaSeconds: 0
      });
      const prefix = `dc/projects/${params.projectCode}/`;
      return {
        key: presignData.key,
        relativePath: presignData.key.startsWith(prefix)
          ? presignData.key.slice(prefix.length)
          : `${presignData.folderPath}/${presignData.fileName}`,
        folderPath: presignData.folderPath,
        fileName: presignData.fileName,
        size: fileSizeBytes,
        lastModified: new Date().toISOString()
      };
    }

    if (putResult.status === 0 || putResult.status === 403) {
      shouldFallbackToRelay = true;
    } else {
      throw new Error(`فشل رفع الملف إلى Cloudflare R2 (رمز ${putResult.status}).`);
    }
  } catch (err) {
    if (isR2UploadAbortedError(err)) {
      throw new R2UploadAbortedError();
    }
    const isNetErr =
      typeof err === 'object' &&
      err !== null &&
      'isNetworkError' in err &&
      Boolean((err as { isNetworkError?: boolean }).isNetworkError);
    if (isNetErr) {
      shouldFallbackToRelay = true;
    } else {
      throw err;
    }
  }

  if (shouldFallbackToRelay) {
    if (params.signal?.aborted) {
      throw new R2UploadAbortedError();
    }
    const relayResult = await xhrUpload(
      'POST',
      '/api/storage/archive/upload',
      params.file,
      {
        Authorization: `Bearer ${token}`,
        'Content-Type': presignData.contentType,
        'X-R2-Project-Code': params.projectCode,
        'X-R2-Folder-Path': encodeURIComponent(params.folderPath),
        'X-R2-File-Name': encodeURIComponent(params.file.name)
      },
      params.onProgress,
      params.signal
    );

    if (relayResult.status >= 200 && relayResult.status < 300) {
      const parsed = JSON.parse(relayResult.responseText || '{}') as {
        key?: string;
        fileName?: string;
        folderPath?: string;
        size?: number;
      };
      params.onProgress?.(fileSizeBytes, fileSizeBytes, 100, {
        loadedBytes: fileSizeBytes,
        totalBytes: fileSizeBytes,
        percent: 100,
        etaSeconds: 0
      });
      const resolvedKey = parsed.key || presignData.key;
      const resolvedFolder = parsed.folderPath || presignData.folderPath;
      const resolvedName = parsed.fileName || presignData.fileName;
      const prefix = `dc/projects/${params.projectCode}/`;
      return {
        key: resolvedKey,
        relativePath: resolvedKey.startsWith(prefix)
          ? resolvedKey.slice(prefix.length)
          : `${resolvedFolder}/${resolvedName}`,
        folderPath: resolvedFolder,
        fileName: resolvedName,
        size: parsed.size || fileSizeBytes,
        lastModified: new Date().toISOString()
      };
    }

    let relayErrMsg = `فشل رفع الملف إلى أرشيف المشروع (رمز ${relayResult.status}).`;
    try {
      const errJson = JSON.parse(relayResult.responseText) as { error?: string };
      if (errJson?.error) relayErrMsg = errJson.error;
    } catch {
      // keep default
    }
    throw new Error(relayErrMsg);
  }

  throw new Error('تعذر إكمال رفع الملف إلى أرشيف المشروع.');
}
