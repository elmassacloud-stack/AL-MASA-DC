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
  CopyObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const R2_KEY_PREFIX = 'dc/';
const RECYCLE_BIN_PREFIX = 'dc/recycle-bin/';
const PROJECTS_ARCHIVE_PREFIX = 'dc/projects/';
const ARCHIVE_PROJECT_CODE_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const IGNORED_SYSTEM_FILENAMES = new Set(['desktop.ini', '.ds_store', 'thumbs.db', 'ehthumbs.db']);
const MAX_UPLOAD_BYTES = 53_000_000; // ~50.5 MB (matches client 50 MB max with margin)
const PRESIGN_UPLOAD_TTL_SECONDS = 600; // 10 minutes
const PRESIGN_DOWNLOAD_TTL_SECONDS = 900; // 15 minutes
const DEFAULT_FIREBASE_DATABASE_ID = 'ai-studio-dc-731fa181-7511-4cbc-af75-e665ff0247af';
const DEFAULT_SUPER_ADMIN_EMAIL = 'elmassacloud@gmail.com';
const FORBIDDEN_DELETE_MESSAGE = 'غير مصرح لك بحذف هذا الملف.';
const FORBIDDEN_PERMANENT_DELETE_MESSAGE =
  'الحذف النهائي من سلة المهملات محصور على حساب الأدمن فقط.';
const FORBIDDEN_ARCHIVE_ADMIN_MESSAGE =
  'أرشيف المشروع متاح لحساب الأدمن فقط.';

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

function resolveFirebaseConfig(): { projectId: string; databaseId: string } {
  try {
    const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      if (parsed.firestoreDatabaseId && parsed.projectId) {
        return {
          projectId: parsed.projectId,
          databaseId: parsed.firestoreDatabaseId
        };
      }
    }
  } catch {
    // fallback below
  }
  return {
    projectId: cleanEnv('FIREBASE_PROJECT_ID') || 'gen-lang-client-0751190379',
    databaseId: cleanEnv('FIREBASE_DATABASE_ID') || DEFAULT_FIREBASE_DATABASE_ID
  };
}

const FIREBASE_CONFIG = resolveFirebaseConfig();
const FIREBASE_PROJECT_ID = FIREBASE_CONFIG.projectId;
const FIREBASE_DATABASE_ID = FIREBASE_CONFIG.databaseId;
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

const R2_HEX_32_REGEX = /^[0-9a-fA-F]{32}$/;
const R2_HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;
let loggedR2CredentialWarning = false;

function getR2Config(): R2Config | null {
  const accountId = cleanEnv('R2_ACCOUNT_ID');
  let accessKeyId = cleanEnv('R2_ACCESS_KEY_ID');
  let secretAccessKey = cleanEnv('R2_SECRET_ACCESS_KEY');
  const bucketName = cleanEnv('R2_BUCKET_NAME');

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    return null;
  }

  // Cloudflare R2 S3 tokens always have a 32-char hex Access Key ID and a 64-char hex Secret Access Key.
  // If they were accidentally swapped in environment variables, normalize them transparently.
  if (R2_HEX_64_REGEX.test(accessKeyId) && R2_HEX_32_REGEX.test(secretAccessKey)) {
    [accessKeyId, secretAccessKey] = [secretAccessKey, accessKeyId];
    if (!loggedR2CredentialWarning) {
      loggedR2CredentialWarning = true;
      console.warn(
        '[Server] Detected swapped R2_ACCESS_KEY_ID (64 chars) and R2_SECRET_ACCESS_KEY (32 chars); normalized automatically.'
      );
    }
  } else if (accessKeyId.length !== 32) {
    if (!loggedR2CredentialWarning) {
      loggedR2CredentialWarning = true;
      console.warn(
        `[Server] Invalid R2_ACCESS_KEY_ID length (${accessKeyId.length}); Cloudflare R2 requires a 32-character Access Key ID and a 64-character Secret Access Key.`
      );
    }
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
  firebaseEmailVerified?: boolean;
  firebaseIdToken?: string;
}

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  nullValue?: null;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

type FirestoreFields = Record<string, FirestoreRestValue>;

interface AuthorizedUserProfile {
  displayName: string;
  role: string;
  status: string;
  accessMode: string;
  allProjects: boolean;
  assignedProjects: string[];
  reviewAllProjects: boolean;
  reviewAssignedProjects: string[];
  canAccessExecutedWorks: boolean;
  allowedTabs: string[] | null;
}

function readFsString(fields: FirestoreFields | undefined, key: string): string {
  const val = fields?.[key];
  return typeof val?.stringValue === 'string' ? val.stringValue : '';
}

function readFsBool(fields: FirestoreFields | undefined, key: string): boolean | undefined {
  const val = fields?.[key];
  return typeof val?.booleanValue === 'boolean' ? val.booleanValue : undefined;
}

function readFsStringArray(fields: FirestoreFields | undefined, key: string): string[] {
  const values = fields?.[key]?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const item of values) {
    if (typeof item?.stringValue === 'string') out.push(item.stringValue);
  }
  return out;
}

function readFsMap(fields: FirestoreFields | undefined, key: string): FirestoreFields | undefined {
  return fields?.[key]?.mapValue?.fields;
}

async function fetchFirestoreDocument(
  collectionName: string,
  docId: string,
  idToken: string
): Promise<FirestoreFields | null> {
  if (!SAFE_ID_REGEX.test(collectionName) || !SAFE_ID_REGEX.test(docId)) {
    return null;
  }

  const url =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}` +
    `/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}` +
    `/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json'
      }
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { fields?: FirestoreFields };
    return payload && typeof payload === 'object' && payload.fields ? payload.fields : null;
  } catch {
    return null;
  }
}

function parseUserProfile(fields: FirestoreFields): AuthorizedUserProfile {
  const allowedTabsVal = fields.allowedTabs;
  const hasExplicitAllowedTabs =
    Boolean(allowedTabsVal) && !('nullValue' in allowedTabsVal) && Boolean(allowedTabsVal?.arrayValue);

  return {
    displayName: readFsString(fields, 'displayName'),
    role: readFsString(fields, 'role'),
    status: readFsString(fields, 'status'),
    accessMode: readFsString(fields, 'accessMode'),
    allProjects: readFsBool(fields, 'allProjects') === true,
    assignedProjects: readFsStringArray(fields, 'assignedProjects'),
    reviewAllProjects: readFsBool(fields, 'reviewAllProjects') === true,
    reviewAssignedProjects: readFsStringArray(fields, 'reviewAssignedProjects'),
    canAccessExecutedWorks: readFsBool(fields, 'canAccessExecutedWorks') !== false,
    allowedTabs: hasExplicitAllowedTabs ? readFsStringArray(fields, 'allowedTabs') : null
  };
}

function isSuperAdminReq(req: AuthenticatedRequest): boolean {
  const superAdminEmail = (cleanEnv('SUPER_ADMIN_EMAIL') || DEFAULT_SUPER_ADMIN_EMAIL).toLowerCase();
  return Boolean(
    req.firebaseEmailVerified &&
      req.firebaseEmail &&
      req.firebaseEmail.trim().toLowerCase() === superAdminEmail
  );
}

async function authorizeAdminRead(req: AuthenticatedRequest): Promise<boolean> {
  if (!req.firebaseUid || !req.firebaseIdToken) return false;
  if (isSuperAdminReq(req)) return true;

  const userFields = await fetchFirestoreDocument('users', req.firebaseUid, req.firebaseIdToken);
  if (!userFields) return false;
  const user = parseUserProfile(userFields);
  return user.status !== 'disabled' && user.role === 'admin';
}

async function authorizeAdminPermanentDelete(req: AuthenticatedRequest): Promise<boolean> {
  if (!req.firebaseUid || !req.firebaseIdToken) return false;
  if (isSuperAdminReq(req)) return true;

  const userFields = await fetchFirestoreDocument('users', req.firebaseUid, req.firebaseIdToken);
  if (!userFields) return false;
  const user = parseUserProfile(userFields);
  return user.status !== 'disabled' && user.accessMode !== 'view' && user.role === 'admin';
}

async function authorizeAdminArchiveMutation(
  req: AuthenticatedRequest
): Promise<{ allowed: boolean; deletedByName: string }> {
  const uid = req.firebaseUid || '';
  const idToken = req.firebaseIdToken || '';
  const fallbackName = req.firebaseEmail || uid;
  if (!uid || !idToken) return { allowed: false, deletedByName: fallbackName };

  if (isSuperAdminReq(req)) {
    const userFields = await fetchFirestoreDocument('users', uid, idToken);
    const displayName = userFields ? readFsString(userFields, 'displayName') : '';
    return { allowed: true, deletedByName: displayName || fallbackName };
  }

  const userFields = await fetchFirestoreDocument('users', uid, idToken);
  if (!userFields) return { allowed: false, deletedByName: fallbackName };
  const user = parseUserProfile(userFields);
  const allowed = user.status !== 'disabled' && user.accessMode !== 'view' && user.role === 'admin';
  return { allowed, deletedByName: user.displayName || fallbackName };
}

async function authorizeR2ObjectDelete(
  req: AuthenticatedRequest,
  key: string
): Promise<{ allowed: boolean; deletedByName: string }> {
  const uid = req.firebaseUid || '';
  const idToken = req.firebaseIdToken || '';
  const fallbackName = req.firebaseEmail || uid;

  if (!uid || !idToken) {
    return { allowed: false, deletedByName: fallbackName };
  }

  if (isSuperAdminReq(req)) {
    const userFields = await fetchFirestoreDocument('users', uid, idToken);
    const displayName = userFields ? readFsString(userFields, 'displayName') : '';
    return { allowed: true, deletedByName: displayName || fallbackName };
  }

  const userFields = await fetchFirestoreDocument('users', uid, idToken);
  if (!userFields) {
    return { allowed: false, deletedByName: fallbackName };
  }

  const user = parseUserProfile(userFields);
  const deletedByName = user.displayName || fallbackName;

  if (user.status === 'disabled' || user.accessMode === 'view') {
    return { allowed: false, deletedByName };
  }
  if (user.role === 'admin') {
    return { allowed: true, deletedByName };
  }

  const parts = key.split('/');
  if (parts.length !== 5) {
    return { allowed: false, deletedByName };
  }
  const [, category, scopeId, fileId] = parts;
  const hasProject = (pid: string) => Boolean(pid && (user.allProjects || user.assignedProjects.includes(pid)));
  const hasReviewProject = (pid: string) =>
    Boolean(pid && (user.reviewAllProjects || user.reviewAssignedProjects.includes(pid)));

  let allowed = false;
  switch (category) {
    case 'deliverables': {
      const docFields = await fetchFirestoreDocument('siteDeliverables', fileId, idToken);
      if (docFields) {
        const docProjectId = readFsString(docFields, 'projectId');
        const storedR2Key = readFsString(docFields, 'r2Key');
        allowed =
          (!docProjectId || docProjectId === scopeId) &&
          (!storedR2Key || storedR2Key === key) &&
          readFsString(docFields, 'senderId') === uid;
      }
      break;
    }
    case 'expenses': {
      const docFields = await fetchFirestoreDocument('expenses', scopeId, idToken);
      if (docFields) {
        allowed =
          readFsString(docFields, 'userId') === uid &&
          readFsBool(docFields, 'isSettled') !== true &&
          readFsString(docFields, 'reviewStatus') !== 'approved';
      }
      break;
    }
    case 'reports': {
      const docFields = await fetchFirestoreDocument('reports', scopeId, idToken);
      if (docFields) {
        const projectId = readFsString(docFields, 'projectId');
        allowed = readFsString(docFields, 'senderId') === uid || hasProject(projectId);
      }
      break;
    }
    case 'executed-works': {
      if (user.canAccessExecutedWorks) {
        const docFields = await fetchFirestoreDocument('executedWorks', scopeId, idToken);
        if (docFields) {
          allowed =
            hasProject(readFsString(docFields, 'projectId')) &&
            readFsString(docFields, 'authorId') === uid &&
            readFsString(docFields, 'reviewStatus') === 'pending';
        }
      }
      break;
    }
    case 'project-reviews': {
      const docFields = await fetchFirestoreDocument('projectReviews', scopeId, idToken);
      if (docFields) {
        allowed = hasReviewProject(readFsString(docFields, 'projectId'));
      }
      break;
    }
    case 'excel-logs': {
      allowed =
        (user.allowedTabs === null || user.allowedTabs.includes('excel-logs')) && hasProject(scopeId);
      break;
    }
    case 'tasks': {
      const docFields = await fetchFirestoreDocument('tasks', scopeId, idToken);
      if (docFields) {
        const assignedToUserId = readFsString(docFields, 'assignedToUserId');
        const proofAttachment = readFsMap(docFields, 'proofAttachment');
        allowed =
          hasProject(readFsString(docFields, 'projectId')) &&
          (!assignedToUserId || assignedToUserId === uid) &&
          Boolean(proofAttachment && readFsString(proofAttachment, 'r2Key') === key);
      }
      break;
    }
    default:
      allowed = false;
  }

  return { allowed, deletedByName };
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
    req.firebaseEmailVerified = payload.email_verified === true;
    req.firebaseIdToken = idToken;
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

function isIgnoredSystemFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  if (!lower) return true;
  if (IGNORED_SYSTEM_FILENAMES.has(lower)) return true;
  if (lower.startsWith('~$') || lower.startsWith('._')) return true;
  return false;
}

function sanitizeArchiveFolderPath(rawFolderPath: string): string | null {
  const trimmed = rawFolderPath.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed.length > 300) return null;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) return null;

  const segments = trimmed.split('/');
  if (segments.length < 1 || segments.length > 10) return null;
  const cleanedSegments: string[] = [];
  for (const seg of segments) {
    const cleanSeg = seg.trim();
    if (!cleanSeg || cleanSeg === '.' || cleanSeg === '..' || cleanSeg.length > 100) return null;
    if (/[\x00-\x1F\x7F<>:"|?*]/.test(cleanSeg)) return null;
    cleanedSegments.push(cleanSeg.toUpperCase() === 'INGOMING' ? 'INCOMING' : cleanSeg);
  }
  return cleanedSegments.join('/');
}

function sanitizeArchiveFileName(originalName: string): string | null {
  const trimmed = originalName.trim();
  if (!trimmed || trimmed.length > 220) return null;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..') || trimmed.includes('\0')) {
    return null;
  }
  if (isIgnoredSystemFileName(trimmed)) return null;

  const ext = extractExtension(trimmed);
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) return null;

  const baseWithoutExt = trimmed.slice(0, Math.max(0, trimmed.length - ext.length - 1));
  const cleanedBase = baseWithoutExt
    .replace(/[\x00-\x1F\x7F<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  const safeBase = cleanedBase || 'file';
  return `${safeBase}.${ext}`.slice(0, 200);
}

function isValidProjectArchiveR2Key(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  if (!key.startsWith(PROJECTS_ARCHIVE_PREFIX) || key.length > 512) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('\0') || key.includes('//')) {
    return false;
  }
  if (/[\x00-\x1F\x7F]/.test(key)) return false;

  const rest = key.slice(PROJECTS_ARCHIVE_PREFIX.length);
  const parts = rest.split('/');
  if (parts.length < 3 || parts.length > 12) return false;
  if (!ARCHIVE_PROJECT_CODE_REGEX.test(parts[0])) return false;

  const fileName = parts[parts.length - 1];
  if (!fileName || fileName.length > 220 || isIgnoredSystemFileName(fileName)) return false;

  for (let i = 1; i < parts.length - 1; i++) {
    const seg = parts[i];
    if (!seg || seg === '.' || seg === '..' || seg.length > 100) return false;
  }
  return true;
}

function buildProjectArchiveObjectKey(
  projectCode: string,
  folderPath: string,
  fileName: string
): { key: string; fileName: string; folderPath: string } | null {
  const cleanCode = projectCode.trim();
  if (!ARCHIVE_PROJECT_CODE_REGEX.test(cleanCode)) return null;

  const cleanFolder = sanitizeArchiveFolderPath(folderPath);
  if (!cleanFolder) return null;

  const cleanFileName = sanitizeArchiveFileName(fileName);
  if (!cleanFileName) return null;

  const key = `${PROJECTS_ARCHIVE_PREFIX}${cleanCode}/${cleanFolder}/${cleanFileName}`;
  if (!isValidProjectArchiveR2Key(key)) return null;
  return { key, fileName: cleanFileName, folderPath: cleanFolder };
}

function isValidRecycleBinR2Key(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  if (!key.startsWith(RECYCLE_BIN_PREFIX) || key.length > 560) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('\0')) return false;
  const inner = key.slice(RECYCLE_BIN_PREFIX.length);
  return isValidDcR2Key(inner) || isValidProjectArchiveR2Key(inner);
}

function encodeR2MetadataValue(value: string): string {
  const cleaned = value.replace(/[\r\n]/g, ' ').trim();
  if (!cleaned) return '';
  return encodeURIComponent(cleaned).slice(0, 256);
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
  app.use('/api/storage/archive/presign-upload', express.json({ limit: '64kb' }));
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
        res.status(400).json({ error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' });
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
    express.raw({ type: '*/*', limit: '52mb' }),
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
        res.status(400).json({ error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' });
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
      const isArchiveKey = isValidProjectArchiveR2Key(key);
      if (!isValidDcR2Key(key) && !isArchiveKey) {
        res.status(400).json({ error: 'مسار الملف غير صالح.' });
        return;
      }
      if (isArchiveKey) {
        const canReadArchive = await authorizeAdminRead(req);
        if (!canReadArchive) {
          res.status(403).json({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE });
          return;
        }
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
      const isArchiveKey = isValidProjectArchiveR2Key(key);
      if (!isValidDcR2Key(key) && !isArchiveKey) {
        res.status(400).json({ error: 'مسار الملف غير صالح.' });
        return;
      }
      if (isArchiveKey) {
        const canReadArchive = await authorizeAdminRead(req);
        if (!canReadArchive) {
          res.status(403).json({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE });
          return;
        }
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

  // 5b. Admin-only Project Archive listing (dc/projects/{projectCode}/)
  app.get(
    '/api/storage/archive/list',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const canReadArchive = await authorizeAdminRead(req);
      if (!canReadArchive) {
        res.status(403).json({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE });
        return;
      }

      const r2 = getR2Client();
      if (!r2) {
        res.status(503).json({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' });
        return;
      }

      const projectCode = typeof req.query.projectCode === 'string' ? req.query.projectCode.trim() : '';
      if (!ARCHIVE_PROJECT_CODE_REGEX.test(projectCode)) {
        res.status(400).json({ error: 'كود المشروع غير صالح.' });
        return;
      }

      const prefix = `${PROJECTS_ARCHIVE_PREFIX}${projectCode}/`;
      const collected: Array<{ key: string; size: number; lastModified: string }> = [];

      try {
        let token: string | undefined;
        let pages = 0;
        do {
          const page = await r2.client.send(
            new ListObjectsV2Command({
              Bucket: r2.bucketName,
              Prefix: prefix,
              ContinuationToken: token,
              MaxKeys: 1000
            })
          );
          for (const obj of page.Contents || []) {
            if (!obj.Key) continue;
            collected.push({
              key: obj.Key,
              size: obj.Size || 0,
              lastModified: obj.LastModified ? obj.LastModified.toISOString() : ''
            });
          }
          token = page.IsTruncated ? page.NextContinuationToken : undefined;
          pages += 1;
        } while (token && pages < 5 && collected.length < 5000);

        const files = collected
          .filter((obj) => {
            if (!obj.key.startsWith(prefix) || obj.key.endsWith('/')) return false;
            const rel = obj.key.slice(prefix.length);
            const segs = rel.split('/');
            const name = segs[segs.length - 1] || '';
            if (!name || isIgnoredSystemFileName(name)) return false;
            return isValidProjectArchiveR2Key(obj.key);
          })
          .map((obj) => {
            const relativePath = obj.key.slice(prefix.length);
            const lastSlash = relativePath.lastIndexOf('/');
            const folderPath = lastSlash > 0 ? relativePath.slice(0, lastSlash) : '';
            const fileName = lastSlash >= 0 ? relativePath.slice(lastSlash + 1) : relativePath;
            return {
              key: obj.key,
              relativePath,
              folderPath,
              fileName,
              size: obj.size,
              lastModified: obj.lastModified
            };
          });

        res.json({ projectCode, prefix, files });
      } catch (err) {
        console.error('R2 archive list error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'تعذر قراءة ملفات الأرشيف من Cloudflare R2.' });
      }
    }
  );

  // 5c. Admin-only Project Archive presigned upload
  app.post(
    '/api/storage/archive/presign-upload',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const adminAuth = await authorizeAdminArchiveMutation(req);
      if (!adminAuth.allowed) {
        res.status(403).json({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE });
        return;
      }

      const r2 = getR2Client();
      if (!r2) {
        res.status(503).json({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const projectCode = typeof body.projectCode === 'string' ? body.projectCode.trim() : '';
      const folderPath = typeof body.folderPath === 'string' ? body.folderPath.trim() : '';
      const rawFileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 260) : '';
      const fileSizeBytes = Number(body.fileSizeBytes);

      if (isIgnoredSystemFileName(rawFileName)) {
        res.status(400).json({ error: 'ملفات النظام مثل desktop.ini غير مسموح برفعها.' });
        return;
      }

      if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < 1 || fileSizeBytes > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' });
        return;
      }

      const contentType = normalizeAndValidateMime(body.contentType, rawFileName);
      if (!contentType) {
        res.status(400).json({ error: 'صيغة أو نوع الملف غير مسموح به.' });
        return;
      }

      const built = buildProjectArchiveObjectKey(projectCode, folderPath, rawFileName);
      if (!built) {
        res.status(400).json({ error: 'مسار الفولدر أو اسم الملف غير صالح.' });
        return;
      }

      const isIncomingFolder = built.folderPath
        .split('/')
        .some((seg) => seg.toUpperCase() === 'INCOMING');
      if (isIncomingFolder && (extractExtension(built.fileName) !== 'pdf' || contentType !== 'application/pdf')) {
        res.status(400).json({ error: 'فولدر INCOMING يقبل ملفات PDF فقط.' });
        return;
      }

      try {
        const command = new PutObjectCommand({
          Bucket: r2.bucketName,
          Key: built.key,
          ContentType: contentType,
          ContentLength: Math.round(fileSizeBytes)
        });
        const uploadUrl = await getSignedUrl(r2.client, command, {
          expiresIn: PRESIGN_UPLOAD_TTL_SECONDS
        });
        res.json({
          uploadUrl,
          key: built.key,
          fileName: built.fileName,
          folderPath: built.folderPath,
          contentType,
          expiresInSeconds: PRESIGN_UPLOAD_TTL_SECONDS
        });
      } catch (err) {
        console.error('R2 archive presign-upload error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'تعذر تجهيز رابط الرفع الآمن إلى أرشيف المشروع.' });
      }
    }
  );

  // 5d. Admin-only Project Archive relay upload fallback
  app.post(
    '/api/storage/archive/upload',
    requireFirebaseAuth,
    express.raw({ type: '*/*', limit: '52mb' }),
    async (req: AuthenticatedRequest, res: Response) => {
      const adminAuth = await authorizeAdminArchiveMutation(req);
      if (!adminAuth.allowed) {
        res.status(403).json({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE });
        return;
      }

      const r2 = getR2Client();
      if (!r2) {
        res.status(503).json({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' });
        return;
      }

      const projectCode = String(req.headers['x-r2-project-code'] || '').trim();
      let folderPath = '';
      let rawFileName = '';
      try {
        folderPath = decodeURIComponent(String(req.headers['x-r2-folder-path'] || '')).trim();
      } catch {
        folderPath = String(req.headers['x-r2-folder-path'] || '').trim();
      }
      try {
        rawFileName = decodeURIComponent(String(req.headers['x-r2-file-name'] || '')).trim().slice(0, 260);
      } catch {
        rawFileName = String(req.headers['x-r2-file-name'] || '').trim().slice(0, 260);
      }

      if (isIgnoredSystemFileName(rawFileName)) {
        res.status(400).json({ error: 'ملفات النظام مثل desktop.ini غير مسموح برفعها.' });
        return;
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.length < 1 || bodyBuffer.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' });
        return;
      }

      const contentType = normalizeAndValidateMime(req.headers['content-type'], rawFileName);
      if (!contentType) {
        res.status(400).json({ error: 'صيغة أو نوع الملف غير مسموح به.' });
        return;
      }

      const built = buildProjectArchiveObjectKey(projectCode, folderPath, rawFileName);
      if (!built) {
        res.status(400).json({ error: 'مسار الفولدر أو اسم الملف غير صالح.' });
        return;
      }

      const isIncomingFolder = built.folderPath
        .split('/')
        .some((seg) => seg.toUpperCase() === 'INCOMING');
      if (isIncomingFolder && (extractExtension(built.fileName) !== 'pdf' || contentType !== 'application/pdf')) {
        res.status(400).json({ error: 'فولدر INCOMING يقبل ملفات PDF فقط.' });
        return;
      }

      try {
        await r2.client.send(
          new PutObjectCommand({
            Bucket: r2.bucketName,
            Key: built.key,
            Body: bodyBuffer,
            ContentType: contentType,
            ContentLength: bodyBuffer.length
          })
        );
        res.json({
          key: built.key,
          fileName: built.fileName,
          folderPath: built.folderPath,
          contentType,
          size: bodyBuffer.length
        });
      } catch (err) {
        console.error('R2 archive upload error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'فشل رفع الملف إلى أرشيف المشروع.' });
      }
    }
  );

  // 6. Soft-delete object to dc/recycle-bin/{originalKey}; Admin-only explicit permanent delete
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
      const isPermanent = body.permanent === true;

      if (isPermanent) {
        const canPermanentlyDelete = await authorizeAdminPermanentDelete(req);
        if (!canPermanentlyDelete) {
          res.status(403).json({ error: FORBIDDEN_PERMANENT_DELETE_MESSAGE });
          return;
        }

        if (!isValidRecycleBinR2Key(key)) {
          res.status(400).json({
            error: 'الحذف النهائي متاح فقط للملفات الموجودة داخل سلة المهملات (dc/recycle-bin/).'
          });
          return;
        }

        try {
          await r2.client.send(
            new DeleteObjectCommand({
              Bucket: r2.bucketName,
              Key: key
            })
          );
          res.json({ deleted: true, permanentlyDeleted: true, key });
        } catch (err) {
          console.error('R2 permanent delete error:', err instanceof Error ? err.message : 'unknown');
          res.status(500).json({ error: 'تعذر الحذف النهائي للملف من سلة المهملات.' });
        }
        return;
      }

      if (typeof key === 'string' && key.startsWith(RECYCLE_BIN_PREFIX)) {
        res.status(400).json({
          error:
            'الملف موجود بالفعل داخل سلة المهملات ولا يمكن حذفه عبر مسار الحذف العادي. يتطلب الحذف النهائي صلاحية الأدمن وخيار الحذف النهائي الصريح.'
        });
        return;
      }

      const isArchiveKey = isValidProjectArchiveR2Key(key);
      if (!isValidDcR2Key(key) && !isArchiveKey) {
        res.status(400).json({ error: 'مسار الملف غير صالح للحذف.' });
        return;
      }

      const deleteAuth = isArchiveKey
        ? await authorizeAdminArchiveMutation(req)
        : await authorizeR2ObjectDelete(req, key);
      if (!deleteAuth.allowed) {
        res.status(403).json({
          error: isArchiveKey ? FORBIDDEN_ARCHIVE_ADMIN_MESSAGE : FORBIDDEN_DELETE_MESSAGE
        });
        return;
      }

      const recycleKey = `${RECYCLE_BIN_PREFIX}${key}`;
      const deletedAt = new Date().toISOString();
      const metadata: Record<string, string> = {
        'original-key': key,
        'deleted-at': deletedAt,
        'deleted-by-uid': req.firebaseUid || '',
        'deleted-by-name': encodeR2MetadataValue(
          deleteAuth.deletedByName || req.firebaseEmail || req.firebaseUid || ''
        )
      };
      if (req.firebaseEmail) {
        metadata['deleted-by-email'] = encodeR2MetadataValue(req.firebaseEmail);
      }

      try {
        const encodedCopySource = `${encodeURIComponent(r2.bucketName)}/${key
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/')}`;
        const inferredContentType =
          normalizeAndValidateMime(undefined, key) || 'application/octet-stream';

        // 1. Copy to dc/recycle-bin/{originalKey} FIRST
        try {
          await r2.client.send(
            new CopyObjectCommand({
              Bucket: r2.bucketName,
              CopySource: encodedCopySource,
              Key: recycleKey,
              MetadataDirective: 'REPLACE',
              ContentType: inferredContentType,
              Metadata: metadata
            })
          );
        } catch (copyErr: unknown) {
          const statusCode =
            typeof copyErr === 'object' &&
            copyErr !== null &&
            '$metadata' in copyErr &&
            typeof (copyErr as { $metadata?: { httpStatusCode?: number } }).$metadata
              ?.httpStatusCode === 'number'
              ? (copyErr as { $metadata: { httpStatusCode: number } }).$metadata.httpStatusCode
              : 500;
          if (statusCode === 404) {
            res.json({ deleted: true, movedToRecycleBin: false, alreadyMissing: true, key });
            return;
          }
          throw copyErr;
        }

        // 2. Delete original ONLY after copy succeeds
        await r2.client.send(
          new DeleteObjectCommand({
            Bucket: r2.bucketName,
            Key: key
          })
        );

        res.json({
          deleted: true,
          movedToRecycleBin: true,
          key,
          recycleKey,
          deletedAt
        });
      } catch (err) {
        console.error('R2 recycle-bin move error:', err instanceof Error ? err.message : 'unknown');
        res.status(500).json({ error: 'تعذر نقل الملف إلى سلة المهملات في Cloudflare R2.' });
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
