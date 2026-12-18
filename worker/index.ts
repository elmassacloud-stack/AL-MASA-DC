import { createLocalJWKSet, jwtVerify } from 'jose';
import type { JSONWebKeySet } from 'jose';
import {
  createR2PresignedGetUrl,
  createR2PresignedPutUrl,
  r2SignedFetch,
  validateR2Credentials
} from './r2SigV4.ts';
import type { R2Credentials } from './r2SigV4.ts';

interface AssetsBinding {
  fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
}

interface R2ObjectBodyBinding {
  body: ReadableStream<Uint8Array>;
  size: number;
  httpMetadata?: {
    contentType?: string;
  };
}

interface R2BucketBinding {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream<Uint8Array>,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectBodyBinding | null>;
  delete(keys: string | string[]): Promise<void>;
}

export interface WorkerEnv {
  ASSETS: AssetsBinding;
  R2_BUCKET?: R2BucketBinding;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  FIREBASE_PROJECT_ID?: string;
}

const DEFAULT_FIREBASE_PROJECT_ID = 'gen-lang-client-0751190379';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const R2_KEY_PREFIX = 'dc/';
const MAX_UPLOAD_BYTES = 26_500_000; // ~25.2 MB
const MAX_JSON_BODY_BYTES = 65_536; // 64 KB
const PRESIGN_UPLOAD_TTL_SECONDS = 600; // 10 minutes
const PRESIGN_DOWNLOAD_TTL_SECONDS = 900; // 15 minutes

const ALLOWED_CATEGORIES = new Set([
  'deliverables',
  'tasks',
  'reports',
  'executed-works',
  'expenses',
  'project-reviews',
  'excel-logs'
]);

const ALLOWED_EXTENSIONS = new Set([
  'pdf',
  'xlsx',
  'xls',
  'xlsm',
  'xltx',
  'xltm',
  'csv',
  'tsv',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'doc',
  'docx',
  'dwg',
  'dxf',
  'zip',
  'rar'
]);

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.ms-excel.sheet.macroenabled.12',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
  'text/csv',
  'text/tab-separated-values',
  'application/csv',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/acad',
  'application/x-acad',
  'application/autocad_dwg',
  'image/vnd.dwg',
  'image/x-dwg',
  'application/dxf',
  'image/vnd.dxf',
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.rar',
  'application/x-rar-compressed',
  'application/octet-stream'
]);

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const STRICT_DC_KEY_REGEX =
  /^dc\/(deliverables|tasks|reports|executed-works|expenses|project-reviews|excel-logs)\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9._-]{1,180}$/;

// Plain JSON JWKS cache (no in-flight Promises stored across Cloudflare Worker requests)
let cachedJwks: { data: JSONWebKeySet; expiresAt: number } | null = null;

function cleanSecret(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^["']|["']$/g, '').trim();
}

function getR2Credentials(env: WorkerEnv): R2Credentials | null {
  const creds: R2Credentials = {
    accountId: cleanSecret(env.R2_ACCOUNT_ID),
    accessKeyId: cleanSecret(env.R2_ACCESS_KEY_ID),
    secretAccessKey: cleanSecret(env.R2_SECRET_ACCESS_KEY),
    bucketName: cleanSecret(env.R2_BUCKET_NAME)
  };
  if (
    !creds.accountId ||
    !creds.accessKeyId ||
    !creds.secretAccessKey ||
    !creds.bucketName
  ) {
    return null;
  }
  if (!validateR2Credentials(creds)) {
    return null;
  }
  return creds;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    }
  });
}

async function loadFirebaseJwks(forceRefresh = false): Promise<JSONWebKeySet> {
  if (!forceRefresh && cachedJwks && Date.now() < cachedJwks.expiresAt) {
    return cachedJwks.data;
  }

  const res = await fetch(FIREBASE_JWKS_URL, {
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) {
    throw new Error('Failed to fetch Firebase public keys.');
  }

  const data = (await res.json()) as JSONWebKeySet;
  if (!data || !Array.isArray(data.keys) || data.keys.length === 0) {
    throw new Error('Invalid Firebase JWKS payload.');
  }

  let ttlSeconds = 300;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  if (maxAgeMatch) {
    const parsed = Number(maxAgeMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      ttlSeconds = Math.max(60, Math.min(3600, parsed));
    }
  }

  cachedJwks = {
    data,
    expiresAt: Date.now() + ttlSeconds * 1000
  };
  return data;
}

async function verifyFirebaseAuth(
  request: Request,
  env: WorkerEnv
): Promise<{ uid: string; email?: string } | Response> {
  const authHeader = request.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'يرجى تسجيل الدخول للوصول إلى خدمة التخزين السحابي.' }, 401);
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    return jsonResponse({ error: 'رمز المصادقة غير صالح.' }, 401);
  }

  const projectId = cleanSecret(env.FIREBASE_PROJECT_ID) || DEFAULT_FIREBASE_PROJECT_ID;
  const issuer = `https://securetoken.google.com/${projectId}`;

  const verifyWithJwks = async (forceRefresh: boolean) => {
    const jwksData = await loadFirebaseJwks(forceRefresh);
    const jwks = createLocalJWKSet(jwksData);
    return jwtVerify(idToken, jwks, {
      issuer,
      audience: projectId,
      algorithms: ['RS256']
    });
  };

  try {
    let result;
    try {
      result = await verifyWithJwks(false);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'ERR_JWKS_NO_MATCHING_KEY') {
        result = await verifyWithJwks(true);
      } else {
        throw err;
      }
    }

    const uid = typeof result.payload.sub === 'string' ? result.payload.sub.trim() : '';
    if (!uid || uid.length > 128) {
      return jsonResponse({ error: 'هوية المستخدم غير صالحة.' }, 401);
    }

    return {
      uid,
      email: typeof result.payload.email === 'string' ? result.payload.email : undefined
    };
  } catch {
    return jsonResponse({ error: 'انتهت جلسة الدخول أو رمز المصادقة غير صالح.' }, 401);
  }
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentLength = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BODY_BYTES) {
    return null;
  }

  try {
    const raw = await request.text();
    if (raw.length > MAX_JSON_BODY_BYTES) {
      return null;
    }
    const parsed = JSON.parse(raw || '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function extractExtension(fileName: string): string {
  const clean = fileName.trim().toLowerCase();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === clean.length - 1) return '';
  return clean.slice(lastDot + 1).replace(/[^a-z0-9]/g, '');
}

function sanitizeFileNameForKey(originalName: string, fallbackExt: string): string {
  const ext = extractExtension(originalName) || fallbackExt;
  const baseWithoutExt = ext
    ? originalName.slice(0, Math.max(0, originalName.length - ext.length - 1))
    : originalName;

  const asciiBase = baseWithoutExt
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 100);

  const safeBase = asciiBase || 'file';
  return ext ? `${safeBase}.${ext}`.slice(0, 180) : safeBase.slice(0, 180);
}

function normalizeAndValidateMime(rawContentType: unknown, fileName: string): string | null {
  const ext = extractExtension(fileName);
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    return null;
  }

  const raw =
    typeof rawContentType === 'string'
      ? rawContentType.split(';')[0].trim().toLowerCase()
      : '';

  if (raw && !ALLOWED_MIME_TYPES.has(raw)) {
    return null;
  }

  if (raw && raw !== 'application/octet-stream') {
    return raw;
  }

  const fallbackMap: Record<string, string> = {
    pdf: 'application/pdf',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xlsm: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xltx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xltm: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    csv: 'text/csv',
    tsv: 'text/tab-separated-values',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    dwg: 'application/acad',
    dxf: 'application/dxf',
    zip: 'application/zip',
    rar: 'application/vnd.rar'
  };

  return fallbackMap[ext] || 'application/octet-stream';
}

function isValidDcR2Key(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  if (!key.startsWith(R2_KEY_PREFIX) || key.length > 512) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('\0')) return false;
  return STRICT_DC_KEY_REGEX.test(key);
}

function buildDcObjectKey(
  category: string,
  scopeId: string,
  fileId: string,
  fileName: string
): string | null {
  if (!ALLOWED_CATEGORIES.has(category)) return null;
  if (!SAFE_ID_REGEX.test(scopeId)) return null;
  if (!SAFE_ID_REGEX.test(fileId)) return null;

  const ext = extractExtension(fileName);
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) return null;

  const safeFileName = sanitizeFileNameForKey(fileName, ext);
  const key = `${R2_KEY_PREFIX}${category}/${scopeId}/${fileId}/${safeFileName}`;
  if (!isValidDcR2Key(key)) return null;
  return key;
}

function buildContentDisposition(fileName: string | undefined, asDownload: boolean): string {
  const mode = asDownload ? 'attachment' : 'inline';
  if (!fileName || !fileName.trim()) return mode;
  const clean = fileName.replace(/[\r\n"\\]/g, '_').trim().slice(0, 200);
  const asciiFallback = clean.replace(/[^\x20-\x7E]/g, '_') || 'file';
  const encoded = encodeURIComponent(clean);
  return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

async function handleStorageRequest(request: Request, env: WorkerEnv, url: URL): Promise<Response> {
  const authResult = await verifyFirebaseAuth(request, env);
  if (authResult instanceof Response) {
    return authResult;
  }

  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // 1. GET /api/storage/status
  if (pathname === '/api/storage/status' && method === 'GET') {
    const creds = getR2Credentials(env);
    return jsonResponse({
      configured: Boolean(creds || env.R2_BUCKET),
      prefix: R2_KEY_PREFIX
    });
  }

  // 2. POST /api/storage/presign-upload
  if (pathname === '/api/storage/presign-upload' && method === 'POST') {
    const creds = getR2Credentials(env);
    if (!creds) {
      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    }

    const body = await parseJsonBody(request);
    if (!body) {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
    }

    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const scopeId = typeof body.scopeId === 'string' ? body.scopeId.trim() : '';
    const fileId = typeof body.fileId === 'string' ? body.fileId.trim() : '';
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 260) : '';
    const fileSizeBytes = Number(body.fileSizeBytes);

    if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < 1 || fileSizeBytes > MAX_UPLOAD_BYTES) {
      return jsonResponse(
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (25 ميجابايت).' },
        400
      );
    }

    const contentType = normalizeAndValidateMime(body.contentType, fileName);
    if (!contentType) {
      return jsonResponse({ error: 'صيغة أو نوع الملف غير مسموح به.' }, 400);
    }

    const key = buildDcObjectKey(category, scopeId, fileId, fileName);
    if (!key) {
      return jsonResponse({ error: 'بيانات مسار الملف غير صالحة.' }, 400);
    }

    try {
      const uploadUrl = await createR2PresignedPutUrl({
        creds,
        key,
        contentType,
        expiresInSeconds: PRESIGN_UPLOAD_TTL_SECONDS
      });

      return jsonResponse({
        uploadUrl,
        key,
        contentType,
        expiresInSeconds: PRESIGN_UPLOAD_TTL_SECONDS
      });
    } catch {
      return jsonResponse({ error: 'تعذر تجهيز رابط الرفع الآمن إلى Cloudflare R2.' }, 500);
    }
  }

  // 3. POST /api/storage/upload (authenticated relay fallback if R2 CORS blocks direct browser PUT)
  if (pathname === '/api/storage/upload' && method === 'POST') {
    const creds = getR2Credentials(env);
    if (!creds && !env.R2_BUCKET) {
      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    }

    const declaredLength = Number(request.headers.get('content-length') || '0');
    if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES) {
      return jsonResponse(
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (25 ميجابايت).' },
        400
      );
    }

    const category = (request.headers.get('x-r2-category') || '').trim();
    const scopeId = (request.headers.get('x-r2-scope-id') || '').trim();
    const fileId = (request.headers.get('x-r2-file-id') || '').trim();
    const rawFileNameHeader = request.headers.get('x-r2-file-name') || '';
    let fileName = '';
    try {
      fileName = decodeURIComponent(rawFileNameHeader).trim().slice(0, 260);
    } catch {
      fileName = rawFileNameHeader.trim().slice(0, 260);
    }

    const contentType = normalizeAndValidateMime(request.headers.get('content-type'), fileName);
    if (!contentType) {
      return jsonResponse({ error: 'صيغة أو نوع الملف غير مسموح به.' }, 400);
    }

    const key = buildDcObjectKey(category, scopeId, fileId, fileName);
    if (!key) {
      return jsonResponse({ error: 'بيانات مسار الملف غير صالحة.' }, 400);
    }

    const bodyBuffer = await request.arrayBuffer();
    if (bodyBuffer.byteLength < 1 || bodyBuffer.byteLength > MAX_UPLOAD_BYTES) {
      return jsonResponse(
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (25 ميجابايت).' },
        400
      );
    }

    try {
      if (env.R2_BUCKET) {
        await env.R2_BUCKET.put(key, bodyBuffer, {
          httpMetadata: { contentType }
        });
      } else if (creds) {
        const putRes = await r2SignedFetch({
          creds,
          method: 'PUT',
          key,
          body: bodyBuffer,
          contentType
        });
        if (!putRes.ok) {
          return jsonResponse({ error: 'فشل رفع الملف إلى Cloudflare R2.' }, 502);
        }
      }

      return jsonResponse({
        key,
        contentType,
        size: bodyBuffer.byteLength
      });
    } catch {
      return jsonResponse({ error: 'فشل رفع الملف إلى Cloudflare R2.' }, 500);
    }
  }

  // 4. POST /api/storage/presign-download
  if (pathname === '/api/storage/presign-download' && method === 'POST') {
    const creds = getR2Credentials(env);
    if (!creds) {
      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    }

    const body = await parseJsonBody(request);
    if (!body) {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
    }

    const key = body.key;
    if (!isValidDcR2Key(key)) {
      return jsonResponse({ error: 'مسار الملف غير صالح.' }, 400);
    }

    const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 260) : undefined;
    const asDownload = Boolean(body.download);

    try {
      const downloadUrl = await createR2PresignedGetUrl({
        creds,
        key,
        contentDisposition: buildContentDisposition(fileName, asDownload),
        expiresInSeconds: PRESIGN_DOWNLOAD_TTL_SECONDS
      });

      return jsonResponse({
        downloadUrl,
        key,
        expiresInSeconds: PRESIGN_DOWNLOAD_TTL_SECONDS
      });
    } catch {
      return jsonResponse({ error: 'تعذر تجهيز رابط تحميل الملف من Cloudflare R2.' }, 500);
    }
  }

  // 5. GET /api/storage/proxy (authenticated streaming fallback when R2 CORS blocks fetch)
  if (pathname === '/api/storage/proxy' && method === 'GET') {
    const creds = getR2Credentials(env);
    if (!creds && !env.R2_BUCKET) {
      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    }

    const key = url.searchParams.get('key') || '';
    if (!isValidDcR2Key(key)) {
      return jsonResponse({ error: 'مسار الملف غير صالح.' }, 400);
    }

    const fileName = url.searchParams.get('fileName')?.slice(0, 260) || undefined;
    const asDownload = url.searchParams.get('download') === '1';

    try {
      if (env.R2_BUCKET) {
        const object = await env.R2_BUCKET.get(key);
        if (!object) {
          return jsonResponse(
            { error: 'تعذر العثور على الملف في Cloudflare R2 (ربما تم حذفه).' },
            404
          );
        }

        const headers = new Headers();
        headers.set('Content-Type', object.httpMetadata?.contentType || 'application/octet-stream');
        headers.set('Content-Length', String(object.size));
        headers.set('Content-Disposition', buildContentDisposition(fileName, asDownload));
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cache-Control', 'private, max-age=300');
        return new Response(object.body, { status: 200, headers });
      }

      if (creds) {
        const r2Res = await r2SignedFetch({
          creds,
          method: 'GET',
          key
        });

        if (r2Res.status === 404) {
          return jsonResponse(
            { error: 'تعذر العثور على الملف في Cloudflare R2 (ربما تم حذفه).' },
            404
          );
        }
        if (!r2Res.ok || !r2Res.body) {
          return jsonResponse({ error: 'تعذر تحميل الملف من Cloudflare R2.' }, 502);
        }

        const headers = new Headers();
        headers.set(
          'Content-Type',
          r2Res.headers.get('content-type') || 'application/octet-stream'
        );
        const contentLen = r2Res.headers.get('content-length');
        if (contentLen) {
          headers.set('Content-Length', contentLen);
        }
        headers.set('Content-Disposition', buildContentDisposition(fileName, asDownload));
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cache-Control', 'private, max-age=300');
        return new Response(r2Res.body, { status: 200, headers });
      }

      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    } catch {
      return jsonResponse({ error: 'تعذر تحميل الملف من Cloudflare R2.' }, 500);
    }
  }

  // 6. DELETE /api/storage/object
  if (pathname === '/api/storage/object' && method === 'DELETE') {
    const creds = getR2Credentials(env);
    if (!creds && !env.R2_BUCKET) {
      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    }

    const body = await parseJsonBody(request);
    if (!body) {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
    }

    const key = body.key;
    if (!isValidDcR2Key(key)) {
      return jsonResponse({ error: 'مسار الملف غير صالح للحذف.' }, 400);
    }

    try {
      if (env.R2_BUCKET) {
        await env.R2_BUCKET.delete(key);
      } else if (creds) {
        const delRes = await r2SignedFetch({
          creds,
          method: 'DELETE',
          key
        });
        if (!delRes.ok && delRes.status !== 404) {
          return jsonResponse({ error: 'تعذر حذف الملف من Cloudflare R2.' }, 502);
        }
      }
      return jsonResponse({ deleted: true, key });
    } catch {
      return jsonResponse({ error: 'تعذر حذف الملف من Cloudflare R2.' }, 500);
    }
  }

  return jsonResponse({ error: 'مسار الخدمة غير موجود.' }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/storage/')) {
      return handleStorageRequest(request, env, url);
    }

    if (url.pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'نقطة النهاية غير موجودة.' }, 404);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Static assets binding (ASSETS) is not configured.', { status: 500 });
  }
};
