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

export interface R2UploadParams {
  category: R2StorageCategory;
  scopeId: string;
  fileId: string;
  fileName: string;
  contentType: string;
  data: Blob | ArrayBuffer | Uint8Array;
  onProgress?: (loadedBytes: number, totalBytes: number, percent: number) => void;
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
  onProgress?: (loadedBytes: number, totalBytes: number, percent: number) => void
): Promise<{ status: number; responseText: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    Object.entries(headers).forEach(([k, v]) => {
      xhr.setRequestHeader(k, v);
    });

    xhr.upload.onprogress = (evt) => {
      const total = evt.lengthComputable && evt.total > 0 ? evt.total : blob.size;
      const loaded = Math.min(total, evt.loaded);
      const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
      onProgress?.(loaded, total, percent);
    };

    xhr.onload = () => {
      resolve({ status: xhr.status, responseText: xhr.responseText || '' });
    };

    xhr.onerror = () => {
      const err = new Error('XHR_NETWORK_OR_CORS_ERROR') as Error & { isNetworkError?: boolean };
      err.isNetworkError = true;
      reject(err);
    };

    xhr.ontimeout = () => {
      reject(new Error('انتهت مهلة رفع الملف إلى السحابة. يرجى المحاولة مرة أخرى.'));
    };

    xhr.send(blob);
  });
}

/**
 * Uploads a file to Cloudflare R2 under the `dc/` prefix.
 * 1. Requests a short-lived Presigned PUT URL from the server.
 * 2. Uploads directly from browser to Cloudflare R2 with real-time progress.
 * 3. If direct browser PUT is blocked by R2 bucket CORS, transparently falls back
 *    to the authenticated server relay endpoint so uploads always succeed.
 */
export async function uploadBlobToR2(params: R2UploadParams): Promise<R2UploadResult> {
  const token = await getFirebaseBearerToken();
  const blob = toBlob(params.data, params.contentType);
  const fileSizeBytes = blob.size;

  const presignRes = await fetch('/api/storage/presign-upload', {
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
    })
  });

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

  // Attempt direct browser PUT to Cloudflare R2 Presigned URL
  let shouldFallbackToRelay = false;
  try {
    const putResult = await xhrUpload(
      'PUT',
      presignData.uploadUrl,
      blob,
      { 'Content-Type': presignData.contentType },
      params.onProgress
    );

    if (putResult.status >= 200 && putResult.status < 300) {
      params.onProgress?.(fileSizeBytes, fileSizeBytes, 100);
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
    if (err instanceof Error && (err as Error & { isNetworkError?: boolean }).isNetworkError) {
      shouldFallbackToRelay = true;
    } else {
      throw err;
    }
  }

  if (shouldFallbackToRelay) {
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
      params.onProgress
    );

    if (relayResult.status >= 200 && relayResult.status < 300) {
      const parsed = JSON.parse(relayResult.responseText) as R2UploadResult;
      params.onProgress?.(fileSizeBytes, fileSizeBytes, 100);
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
 * Deletes an object under `dc/` from Cloudflare R2 (best-effort safe).
 */
export async function deleteR2Object(key?: string): Promise<boolean> {
  if (!key || !key.startsWith('dc/')) return false;
  try {
    const user = auth.currentUser;
    if (!user) return false;
    const token = await user.getIdToken();
    const res = await fetch('/api/storage/object', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ key })
    });
    return res.ok;
  } catch {
    return false;
  }
}
