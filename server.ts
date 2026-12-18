import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const R2_KEY_PREFIX = 'dc/';
const MAX_UPLOAD_BYTES = 26_500_000; // ~25.2 MB (matches client 25 MB max with margin)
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

function cleanEnv(name: string): string {
  const raw = process.env[name];
  if (!raw) return '';
  return raw.trim().replace(/^["']|["']$/g, '').trim();
}

function resolveFirebaseProjectId(): string {
  try {
    const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      if (parsed.firestoreDatabaseId && parsed.projectId) {
        return parsed.projectId;
      }
    }
  } catch {
    // fallback below
  }
  return 'gen-lang-client-0751190379';
}

const FIREBASE_PROJECT_ID = resolveFirebaseProjectId();
const FIREBASE_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

function getR2Config(): R2Config | null {
  const accountId = cleanEnv('R2_ACCOUNT_ID');
  const accessKeyId = cleanEnv('R2_ACCESS_KEY_ID');
  const secretAccessKey = cleanEnv('R2_SECRET_ACCESS_KEY');
  const bucketName = cleanEnv('R2_BUCKET_NAME');

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    return null;
  }
  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

let cachedS3Client: S3Client | null = null;
let cachedR2Fingerprint = '';

function getR2Client(): { client: S3Client; bucketName: string } | null {
  const cfg = getR2Config();
  if (!cfg) return null;

  const fingerprint = `${cfg.accountId}:${cfg.accessKeyId}:${cfg.bucketName}`;
  if (!cachedS3Client || cachedR2Fingerprint !== fingerprint) {
    cachedS3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey
      },
      // Prevent AWS SDK v3 from embedding CRC32 checksum query params that break direct browser PUTs to R2
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED'
    });
    cachedR2Fingerprint = fingerprint;
  }

  return { client: cachedS3Client, bucketName: cfg.bucketName };
}

interface AuthenticatedRequest extends Request {
  firebaseUid?: string;
  firebaseEmail?: string;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول للوصول إلى خدمة التخزين السحابي.' });
      return;
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken || idToken.length > 8192) {
      res.status(401).json({ error: 'رمز المصادقة غير صالح.' });
      return;
    }

    const { payload } = await jwtVerify(idToken, FIREBASE_JWKS, {
      issuer: FIREBASE_ISSUER,
      audience: FIREBASE_PROJECT_ID,
      algorithms: ['RS256']
    });

    const uid = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    if (!uid || uid.length > 128) {
      res.status(401).json({ error: 'هوية المستخدم غير صالحة.' });
      return;
    }

    req.firebaseUid = uid;
    req.firebaseEmail = typeof payload.email === 'string' ? payload.email : undefined;
    next();
  } catch {
    res.status(401).json({ error: 'انتهت جلسة الدخول أو رمز المصادقة غير صالح.' });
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

function isValidDcR2Key(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  if (!key.startsWith(R2_KEY_PREFIX) || key.length > 512) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('\0')) return false;
  return STRICT_DC_KEY_REGEX.test(key);
}

function buildContentDisposition(fileName: string | undefined, asDownload: boolean): string {
  const mode = asDownload ? 'attachment' : 'inline';
  if (!fileName || !fileName.trim()) return mode;
  const clean = fileName.replace(/[\r\n"\\]/g, '_').trim().slice(0, 200);
  const asciiFallback = clean.replace(/[^\x20-\x7E]/g, '_') || 'file';
  const encoded = encodeURIComponent(clean);
  return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // JSON parser for API endpoints (raw upload endpoint handles binary body directly)
  app.use('/api/storage/presign-upload', express.json({ limit: '64kb' }));
  app.use('/api/storage/presign-download', express.json({ limit: '64kb' }));
  app.use('/api/storage/object', express.json({ limit: '64kb' }));

  // 1. Storage configuration status (authenticated, never exposes credentials)
  app.get('/api/storage/status', requireFirebaseAuth, (_req: AuthenticatedRequest, res: Response) => {
    const r2 = getR2Client();
    res.json({
      configured: Boolean(r2),
      prefix: R2_KEY_PREFIX
    });
  });

  // 2. Generate Presigned PUT URL for direct upload to Cloudflare R2 under dc/
  app.post(
    '/api/storage/presign-upload',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const r2 = getR2Client();
      if (!r2) {
        res.status(503).json({
          error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.'
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const category = typeof body.category === 'string' ? body.category.trim() : '';
      const scopeId = typeof body.scopeId === 'string' ? body.scopeId.trim() : '';
      const fileId = typeof body.fileId === 'string' ? body.fileId.trim() : '';
      const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 260) : '';
      const fileSizeBytes = Number(body.fileSizeBytes);

      if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < 1 || fileSizeBytes > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (25 ميجابايت).' });
        return;
      }

      const contentType = normalizeAndValidateMime(body.contentType, fileName);
      if (!contentType) {
        res.status(400).json({ error: 'صيغة أو نوع الملف غير مسموح به.' });
        return;
      }

      const key = buildDcObjectKey(category, scopeId, fileId, fileName);
      if (!key) {
        res.status(400).json({ error: 'بيانات مسار الملف غير صالحة.' });
        return;
      }

      try {
        const command = new PutObjectCommand({
          Bucket: r2.bucketName,
          Key: key,
          ContentType: contentType,
          ContentLength: Math.round(fileSizeBytes)
        });

        const uploadUrl = await getSignedUrl(r2.client, command, {
          expiresIn: PRESIGN_UPLOAD_TTL_SECONDS
        });

        res.json({
          uploadUrl,
          key,
          contentType,
          expiresInSeconds: PRESIGN_UPLOAD_TTL_SECONDS
        });
      } catch (err) {
        console.error('R2 presign-upload error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'تعذر تجهيز رابط الرفع الآمن إلى Cloudflare R2.' });
      }
    }
  );

  // 3. Authenticated server-relay upload fallback (used automatically if R2 bucket CORS isn't enabled yet)
  app.post(
    '/api/storage/upload',
    requireFirebaseAuth,
    express.raw({ type: '*/*', limit: '27mb' }),
    async (req: AuthenticatedRequest, res: Response) => {
      const r2 = getR2Client();
      if (!r2) {
        res.status(503).json({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' });
        return;
      }

      const category = String(req.headers['x-r2-category'] || '').trim();
      const scopeId = String(req.headers['x-r2-scope-id'] || '').trim();
      const fileId = String(req.headers['x-r2-file-id'] || '').trim();
      let fileName = '';
      try {
        fileName = decodeURIComponent(String(req.headers['x-r2-file-name'] || '')).trim().slice(0, 260);
      } catch {
        fileName = String(req.headers['x-r2-file-name'] || '').trim().slice(0, 260);
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.length < 1 || bodyBuffer.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (25 ميجابايت).' });
        return;
      }

      const contentType = normalizeAndValidateMime(req.headers['content-type'], fileName);
      if (!contentType) {
        res.status(400).json({ error: 'صيغة أو نوع الملف غير مسموح به.' });
        return;
      }

      const key = buildDcObjectKey(category, scopeId, fileId, fileName);
      if (!key) {
        res.status(400).json({ error: 'بيانات مسار الملف غير صالحة.' });
        return;
      }

      try {
        await r2.client.send(
          new PutObjectCommand({
            Bucket: r2.bucketName,
            Key: key,
            Body: bodyBuffer,
            ContentType: contentType,
            ContentLength: bodyBuffer.length
          })
        );

        res.json({
          key,
          contentType,
          size: bodyBuffer.length
        });
      } catch (err) {
        console.error('R2 upload error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'فشل رفع الملف إلى Cloudflare R2.' });
      }
    }
  );

  // 4. Generate Presigned GET URL for secure temporary download / preview
  app.post(
    '/api/storage/presign-download',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const r2 = getR2Client();
      if (!r2) {
        res.status(503).json({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const key = body.key;
      if (!isValidDcR2Key(key)) {
        res.status(400).json({ error: 'مسار الملف غير صالح.' });
        return;
      }

      const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 260) : undefined;
      const asDownload = Boolean(body.download);

      try {
        const command = new GetObjectCommand({
          Bucket: r2.bucketName,
          Key: key,
          ResponseContentDisposition: buildContentDisposition(fileName, asDownload)
        });

        const downloadUrl = await getSignedUrl(r2.client, command, {
          expiresIn: PRESIGN_DOWNLOAD_TTL_SECONDS
        });

        res.json({
          downloadUrl,
          key,
          expiresInSeconds: PRESIGN_DOWNLOAD_TTL_SECONDS
        });
      } catch (err) {
        console.error('R2 presign-download error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'تعذر تجهيز رابط تحميل الملف من Cloudflare R2.' });
      }
    }
  );

  // 5. Authenticated proxy stream fallback (used when fetching bytes if R2 bucket CORS blocks XHR/fetch)
  app.get(
    '/api/storage/proxy',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const r2 = getR2Client();
      if (!r2) {
        res.status(503).json({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' });
        return;
      }

      const key = typeof req.query.key === 'string' ? req.query.key : '';
      if (!isValidDcR2Key(key)) {
        res.status(400).json({ error: 'مسار الملف غير صالح.' });
        return;
      }

      const fileName = typeof req.query.fileName === 'string' ? req.query.fileName.slice(0, 260) : undefined;
      const asDownload = req.query.download === '1';

      try {
        const result = await r2.client.send(
          new GetObjectCommand({
            Bucket: r2.bucketName,
            Key: key
          })
        );

        if (!result.Body) {
          res.status(404).json({ error: 'الملف غير موجود في التخزين السحابي.' });
          return;
        }

        const bytes = await result.Body.transformToByteArray();
        const contentType = result.ContentType || 'application/octet-stream';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Length', String(bytes.byteLength));
        res.setHeader('Content-Disposition', buildContentDisposition(fileName, asDownload));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(Buffer.from(bytes));
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' &&
          err !== null &&
          '$metadata' in err &&
          typeof (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 'number'
            ? (err as { $metadata: { httpStatusCode: number } }).$metadata.httpStatusCode
            : 500;
        if (statusCode === 404) {
          res.status(404).json({ error: 'تعذر العثور على الملف في Cloudflare R2 (ربما تم حذفه).' });
          return;
        }
        console.error('R2 proxy error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'تعذر تحميل الملف من Cloudflare R2.' });
      }
    }
  );

  // 6. Delete object strictly inside dc/ prefix
  app.delete(
    '/api/storage/object',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const r2 = getR2Client();
      if (!r2) {
        res.status(503).json({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const key = body.key;
      if (!isValidDcR2Key(key)) {
        res.status(400).json({ error: 'مسار الملف غير صالح للحذف.' });
        return;
      }

      try {
        await r2.client.send(
          new DeleteObjectCommand({
            Bucket: r2.bucketName,
            Key: key
          })
        );
        res.json({ deleted: true, key });
      } catch (err) {
        console.error('R2 delete error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'تعذر حذف الملف من Cloudflare R2.' });
      }
    }
  );

  // Mount Vite middleware in development, or serve built dist/ in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const r2Configured = Boolean(getR2Config());
    console.log(
      `[Server] Listening on http://0.0.0.0:${PORT} (R2 storage: ${r2Configured ? 'configured' : 'missing env vars'})`
    );
  });
}

startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
