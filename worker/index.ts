import { createLocalJWKSet, jwtVerify } from 'jose';
import type { JSONWebKeySet } from 'jose';
import {
  createR2PresignedGetUrl,
  createR2PresignedPutUrl,
  r2SignedCopyObject,
  r2SignedFetch,
  r2SignedListObjectsV2,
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

interface R2ListResultBinding {
  objects: Array<{
    key: string;
    size: number;
    uploaded?: Date;
  }>;
  truncated: boolean;
  cursor?: string;
}

interface R2BucketBinding {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream<Uint8Array>,
    options?: {
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    }
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectBodyBinding | null>;
  delete(keys: string | string[]): Promise<void>;
  list?(options?: {
    prefix?: string;
    cursor?: string;
    limit?: number;
  }): Promise<R2ListResultBinding>;
}

export interface WorkerEnv {
  ASSETS: AssetsBinding;
  R2_BUCKET?: R2BucketBinding;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_DATABASE_ID?: string;
  SUPER_ADMIN_EMAIL?: string;
}

const DEFAULT_FIREBASE_PROJECT_ID = 'gen-lang-client-0751190379';
const DEFAULT_FIREBASE_DATABASE_ID = 'ai-studio-dc-731fa181-7511-4cbc-af75-e665ff0247af';
const DEFAULT_SUPER_ADMIN_EMAIL = 'elmassacloud@gmail.com';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const FORBIDDEN_DELETE_MESSAGE = 'غير مصرح لك بحذف هذا الملف.';
const FORBIDDEN_PERMANENT_DELETE_MESSAGE =
  'الحذف النهائي من سلة المهملات محصور على حساب الأدمن فقط.';
const FORBIDDEN_ARCHIVE_ADMIN_MESSAGE =
  'أرشيف المشروع متاح لحساب الأدمن فقط.';

const R2_KEY_PREFIX = 'dc/';
const RECYCLE_BIN_PREFIX = 'dc/recycle-bin/';
const PROJECTS_ARCHIVE_PREFIX = 'dc/projects/';
const ARCHIVE_PROJECT_CODE_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const IGNORED_SYSTEM_FILENAMES = new Set(['desktop.ini', '.ds_store', 'thumbs.db', 'ehthumbs.db']);
const MAX_UPLOAD_BYTES = 53_000_000; // ~50.5 MB (covers 50 MiB with margin)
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

const R2_HEX_32_REGEX = /^[0-9a-fA-F]{32}$/;
const R2_HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;

function getR2Credentials(env: WorkerEnv): R2Credentials | null {
  let accessKeyId = cleanSecret(env.R2_ACCESS_KEY_ID);
  let secretAccessKey = cleanSecret(env.R2_SECRET_ACCESS_KEY);

  // Auto-normalize if the 32-char R2 Access Key ID and 64-char Secret Access Key were swapped
  if (R2_HEX_64_REGEX.test(accessKeyId) && R2_HEX_32_REGEX.test(secretAccessKey)) {
    [accessKeyId, secretAccessKey] = [secretAccessKey, accessKeyId];
  }

  const creds: R2Credentials = {
    accountId: cleanSecret(env.R2_ACCOUNT_ID),
    accessKeyId,
    secretAccessKey,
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

interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  idToken: string;
}

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  nullValue?: null;
  arrayValue?: {
    values?: FirestoreRestValue[];
  };
  mapValue?: {
    fields?: Record<string, FirestoreRestValue>;
  };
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

interface DeleteAuthResult {
  allowed: boolean;
  isAdmin: boolean;
  deletedByName: string;
}

async function verifyFirebaseAuth(
  request: Request,
  env: WorkerEnv
): Promise<VerifiedFirebaseUser | Response> {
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
      email: typeof result.payload.email === 'string' ? result.payload.email : undefined,
      emailVerified: result.payload.email_verified === true,
      idToken
    };
  } catch {
    return jsonResponse({ error: 'انتهت جلسة الدخول أو رمز المصادقة غير صالح.' }, 401);
  }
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
    if (typeof item?.stringValue === 'string') {
      out.push(item.stringValue);
    }
  }
  return out;
}

function readFsMap(fields: FirestoreFields | undefined, key: string): FirestoreFields | undefined {
  return fields?.[key]?.mapValue?.fields;
}

async function fetchFirestoreDocument(
  env: WorkerEnv,
  collectionName: string,
  docId: string,
  idToken: string
): Promise<FirestoreFields | null> {
  if (!SAFE_ID_REGEX.test(collectionName) || !SAFE_ID_REGEX.test(docId)) {
    return null;
  }

  const projectId = cleanSecret(env.FIREBASE_PROJECT_ID) || DEFAULT_FIREBASE_PROJECT_ID;
  const databaseId = cleanSecret(env.FIREBASE_DATABASE_ID) || DEFAULT_FIREBASE_DATABASE_ID;

  const url =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
    `/databases/${encodeURIComponent(databaseId)}` +
    `/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json'
      }
    });
    if (!res.ok) {
      return null;
    }

    const payload = (await res.json()) as { fields?: FirestoreFields };
    if (!payload || typeof payload !== 'object' || !payload.fields) {
      return null;
    }
    return payload.fields;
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

function userHasProjectAccess(user: AuthorizedUserProfile, projectId: string): boolean {
  if (!projectId) return false;
  return user.allProjects || user.assignedProjects.includes(projectId);
}

function userHasReviewProjectAccess(user: AuthorizedUserProfile, projectId: string): boolean {
  if (!projectId) return false;
  return user.reviewAllProjects || user.reviewAssignedProjects.includes(projectId);
}

function userHasExcelLogsTabAccess(user: AuthorizedUserProfile): boolean {
  return user.allowedTabs === null || user.allowedTabs.includes('excel-logs');
}

function isReportOwner(auth: VerifiedFirebaseUser, reportFields: FirestoreFields): boolean {
  const senderId = readFsString(reportFields, 'senderId');
  return Boolean(senderId && senderId === auth.uid);
}

function isSuperAdminUser(auth: VerifiedFirebaseUser, env: WorkerEnv): boolean {
  const superAdminEmail = (
    cleanSecret(env.SUPER_ADMIN_EMAIL) || DEFAULT_SUPER_ADMIN_EMAIL
  ).toLowerCase();
  return Boolean(
    auth.emailVerified && auth.email && auth.email.trim().toLowerCase() === superAdminEmail
  );
}

async function authorizeAdminRead(
  auth: VerifiedFirebaseUser,
  env: WorkerEnv
): Promise<boolean> {
  if (isSuperAdminUser(auth, env)) {
    return true;
  }

  const userFields = await fetchFirestoreDocument(env, 'users', auth.uid, auth.idToken);
  if (!userFields) {
    return false;
  }

  const user = parseUserProfile(userFields);
  return user.status !== 'disabled' && user.role === 'admin';
}

async function authorizeAdminPermanentDelete(
  auth: VerifiedFirebaseUser,
  env: WorkerEnv
): Promise<boolean> {
  if (isSuperAdminUser(auth, env)) {
    return true;
  }

  const userFields = await fetchFirestoreDocument(env, 'users', auth.uid, auth.idToken);
  if (!userFields) {
    return false;
  }

  const user = parseUserProfile(userFields);
  return user.status !== 'disabled' && user.accessMode !== 'view' && user.role === 'admin';
}

async function authorizeAdminArchiveMutation(
  auth: VerifiedFirebaseUser,
  env: WorkerEnv
): Promise<DeleteAuthResult> {
  const fallbackName = auth.email || auth.uid;
  if (isSuperAdminUser(auth, env)) {
    const userFields = await fetchFirestoreDocument(env, 'users', auth.uid, auth.idToken);
    const displayName = userFields ? readFsString(userFields, 'displayName') : '';
    return { allowed: true, isAdmin: true, deletedByName: displayName || fallbackName };
  }

  const userFields = await fetchFirestoreDocument(env, 'users', auth.uid, auth.idToken);
  if (!userFields) {
    return { allowed: false, isAdmin: false, deletedByName: fallbackName };
  }

  const user = parseUserProfile(userFields);
  const allowed = user.status !== 'disabled' && user.accessMode !== 'view' && user.role === 'admin';
  return {
    allowed,
    isAdmin: allowed,
    deletedByName: user.displayName || fallbackName
  };
}

async function authorizeR2ObjectDelete(
  auth: VerifiedFirebaseUser,
  key: string,
  env: WorkerEnv
): Promise<DeleteAuthResult> {
  const fallbackName = auth.email || auth.uid;

  // 1. Super Admin fast-path (mirrors isSuperAdmin() in firestore.rules)
  if (isSuperAdminUser(auth, env)) {
    const userFields = await fetchFirestoreDocument(env, 'users', auth.uid, auth.idToken);
    const displayName = userFields ? readFsString(userFields, 'displayName') : '';
    return {
      allowed: true,
      isAdmin: true,
      deletedByName: displayName || fallbackName
    };
  }

  // 2. Load caller's Firestore user profile using their verified ID token
  const userFields = await fetchFirestoreDocument(env, 'users', auth.uid, auth.idToken);
  if (!userFields) {
    return { allowed: false, isAdmin: false, deletedByName: fallbackName };
  }

  const user = parseUserProfile(userFields);
  const deletedByName = user.displayName || fallbackName;

  // Disabled or read-only ("view") accounts can never delete files
  if (user.status === 'disabled' || user.accessMode === 'view') {
    return { allowed: false, isAdmin: false, deletedByName };
  }

  // Active Admin editors have full delete authorization
  if (user.role === 'admin') {
    return { allowed: true, isAdmin: true, deletedByName };
  }

  // 3. Non-admin active editors: enforce record-level edit/delete permissions per category
  // Valid key format: dc/{category}/{scopeId}/{fileId}/{fileName}
  const parts = key.split('/');
  if (parts.length !== 5) {
    return { allowed: false, isAdmin: false, deletedByName };
  }
  const [, category, scopeId, fileId] = parts;

  let allowed = false;
  switch (category) {
    case 'deliverables': {
      // Key layout: dc/deliverables/{projectId}/{deliverableId}/{fileName}
      const docFields = await fetchFirestoreDocument(
        env,
        'siteDeliverables',
        fileId,
        auth.idToken
      );
      if (docFields) {
        const docProjectId = readFsString(docFields, 'projectId');
        const storedR2Key = readFsString(docFields, 'r2Key');
        allowed =
          (!docProjectId || docProjectId === scopeId) &&
          (!storedR2Key || storedR2Key === key) &&
          readFsString(docFields, 'senderId') === auth.uid;
      }
      break;
    }

    case 'expenses': {
      // Key layout: dc/expenses/{expenseId}/{attachmentId}/{fileName}
      const docFields = await fetchFirestoreDocument(env, 'expenses', scopeId, auth.idToken);
      if (docFields) {
        const isSettled = readFsBool(docFields, 'isSettled') === true;
        const reviewStatus = readFsString(docFields, 'reviewStatus');
        allowed =
          readFsString(docFields, 'userId') === auth.uid &&
          !isSettled &&
          reviewStatus !== 'approved';
      }
      break;
    }

    case 'reports': {
      // Key layout: dc/reports/{reportId}/{attachmentId}/{fileName}
      const docFields = await fetchFirestoreDocument(env, 'reports', scopeId, auth.idToken);
      if (docFields) {
        const projectId = readFsString(docFields, 'projectId');
        allowed = isReportOwner(auth, docFields) || userHasProjectAccess(user, projectId);
      }
      break;
    }

    case 'executed-works': {
      // Key layout: dc/executed-works/{workId}/{attachmentId}/{fileName}
      if (user.canAccessExecutedWorks) {
        const docFields = await fetchFirestoreDocument(
          env,
          'executedWorks',
          scopeId,
          auth.idToken
        );
        if (docFields) {
          const projectId = readFsString(docFields, 'projectId');
          allowed =
            userHasProjectAccess(user, projectId) &&
            readFsString(docFields, 'authorId') === auth.uid &&
            readFsString(docFields, 'reviewStatus') === 'pending';
        }
      }
      break;
    }

    case 'project-reviews': {
      // Key layout: dc/project-reviews/{reviewId}/{attachmentId}/{fileName}
      const docFields = await fetchFirestoreDocument(env, 'projectReviews', scopeId, auth.idToken);
      if (docFields) {
        const projectId = readFsString(docFields, 'projectId');
        allowed = userHasReviewProjectAccess(user, projectId);
      }
      break;
    }

    case 'excel-logs': {
      // Key layout: dc/excel-logs/{projectId}/{fileId}/{fileName}
      allowed = userHasExcelLogsTabAccess(user) && userHasProjectAccess(user, scopeId);
      break;
    }

    case 'tasks': {
      // Only Admin editors can delete task attachments, except an assignee replacing their own proof attachment
      const docFields = await fetchFirestoreDocument(env, 'tasks', scopeId, auth.idToken);
      if (docFields) {
        const projectId = readFsString(docFields, 'projectId');
        const assignedToUserId = readFsString(docFields, 'assignedToUserId');
        const proofAttachment = readFsMap(docFields, 'proofAttachment');
        allowed =
          userHasProjectAccess(user, projectId) &&
          (!assignedToUserId || assignedToUserId === auth.uid) &&
          Boolean(proofAttachment && readFsString(proofAttachment, 'r2Key') === key);
      }
      break;
    }

    default:
      allowed = false;
  }

  return { allowed, isAdmin: false, deletedByName };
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

  const projectCode = parts[0];
  if (!ARCHIVE_PROJECT_CODE_REGEX.test(projectCode)) return false;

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
  const originalKey = key.slice(RECYCLE_BIN_PREFIX.length);
  return isValidDcR2Key(originalKey) || isValidProjectArchiveR2Key(originalKey);
}

function buildRecycleBinKey(originalKey: string): string {
  return `${RECYCLE_BIN_PREFIX}${originalKey}`;
}

function encodeR2MetadataValue(value: string): string {
  const cleaned = value.replace(/[\r\n]/g, ' ').trim();
  if (!cleaned) return '';
  // Percent-encode non-ASCII characters (e.g. Arabic display names) so R2/S3 HTTP headers remain valid ASCII
  return encodeURIComponent(cleaned).slice(0, 256);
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
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' },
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
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' },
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
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' },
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
    const isArchiveKey = isValidProjectArchiveR2Key(key);
    if (!isValidDcR2Key(key) && !isArchiveKey) {
      return jsonResponse({ error: 'مسار الملف غير صالح.' }, 400);
    }
    if (isArchiveKey) {
      const canReadArchive = await authorizeAdminRead(authResult, env);
      if (!canReadArchive) {
        return jsonResponse({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE }, 403);
      }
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
    const isArchiveKey = isValidProjectArchiveR2Key(key);
    if (!isValidDcR2Key(key) && !isArchiveKey) {
      return jsonResponse({ error: 'مسار الملف غير صالح.' }, 400);
    }
    if (isArchiveKey) {
      const canReadArchive = await authorizeAdminRead(authResult, env);
      if (!canReadArchive) {
        return jsonResponse({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE }, 403);
      }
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

  // 5b. GET /api/storage/archive/list (Admin Only — lists files under dc/projects/{projectCode}/)
  if (pathname === '/api/storage/archive/list' && method === 'GET') {
    const canReadArchive = await authorizeAdminRead(authResult, env);
    if (!canReadArchive) {
      return jsonResponse({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE }, 403);
    }

    const creds = getR2Credentials(env);
    if (!creds && !env.R2_BUCKET?.list) {
      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    }

    const projectCode = (url.searchParams.get('projectCode') || '').trim();
    if (!ARCHIVE_PROJECT_CODE_REGEX.test(projectCode)) {
      return jsonResponse({ error: 'كود المشروع غير صالح.' }, 400);
    }

    const prefix = `${PROJECTS_ARCHIVE_PREFIX}${projectCode}/`;
    const collected: Array<{ key: string; size: number; lastModified: string }> = [];

    try {
      if (env.R2_BUCKET?.list) {
        let cursor: string | undefined;
        let pages = 0;
        do {
          const page = await env.R2_BUCKET.list({ prefix, cursor, limit: 1000 });
          for (const obj of page.objects) {
            collected.push({
              key: obj.key,
              size: obj.size,
              lastModified: obj.uploaded ? obj.uploaded.toISOString() : ''
            });
          }
          cursor = page.truncated ? page.cursor : undefined;
          pages += 1;
        } while (cursor && pages < 5 && collected.length < 5000);
      } else if (creds) {
        let token: string | undefined;
        let pages = 0;
        do {
          const listRes = await r2SignedListObjectsV2({
            creds,
            prefix,
            continuationToken: token,
            maxKeys: 1000
          });
          if (!listRes.ok || !listRes.result) {
            return jsonResponse({ error: 'تعذر قراءة ملفات الأرشيف من Cloudflare R2.' }, 502);
          }
          for (const obj of listRes.result.objects) {
            collected.push(obj);
          }
          token = listRes.result.isTruncated ? listRes.result.nextContinuationToken : undefined;
          pages += 1;
        } while (token && pages < 5 && collected.length < 5000);
      }

      const files = collected
        .filter((obj) => {
          if (!obj.key.startsWith(prefix) || obj.key.endsWith('/')) return false;
          const rel = obj.key.slice(prefix.length);
          const segments = rel.split('/');
          const name = segments[segments.length - 1] || '';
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

      return jsonResponse({
        projectCode,
        prefix,
        files
      });
    } catch {
      return jsonResponse({ error: 'تعذر قراءة ملفات الأرشيف من Cloudflare R2.' }, 500);
    }
  }

  // 5c. POST /api/storage/archive/presign-upload (Admin Editor Only — dc/projects/{projectCode}/{folderPath}/{fileName})
  if (pathname === '/api/storage/archive/presign-upload' && method === 'POST') {
    const adminAuth = await authorizeAdminArchiveMutation(authResult, env);
    if (!adminAuth.allowed) {
      return jsonResponse({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE }, 403);
    }

    const creds = getR2Credentials(env);
    if (!creds) {
      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    }

    const body = await parseJsonBody(request);
    if (!body) {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
    }

    const projectCode = typeof body.projectCode === 'string' ? body.projectCode.trim() : '';
    const folderPath = typeof body.folderPath === 'string' ? body.folderPath.trim() : '';
    const rawFileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 260) : '';
    const fileSizeBytes = Number(body.fileSizeBytes);

    if (isIgnoredSystemFileName(rawFileName)) {
      return jsonResponse({ error: 'ملفات النظام مثل desktop.ini غير مسموح برفعها.' }, 400);
    }

    if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < 1 || fileSizeBytes > MAX_UPLOAD_BYTES) {
      return jsonResponse(
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' },
        400
      );
    }

    const contentType = normalizeAndValidateMime(body.contentType, rawFileName);
    if (!contentType) {
      return jsonResponse({ error: 'صيغة أو نوع الملف غير مسموح به.' }, 400);
    }

    const built = buildProjectArchiveObjectKey(projectCode, folderPath, rawFileName);
    if (!built) {
      return jsonResponse({ error: 'مسار الفولدر أو اسم الملف غير صالح.' }, 400);
    }

    const isIncomingFolder = built.folderPath
      .split('/')
      .some((seg) => seg.toUpperCase() === 'INCOMING');
    if (isIncomingFolder && (extractExtension(built.fileName) !== 'pdf' || contentType !== 'application/pdf')) {
      return jsonResponse({ error: 'فولدر INCOMING يقبل ملفات PDF فقط.' }, 400);
    }

    try {
      const uploadUrl = await createR2PresignedPutUrl({
        creds,
        key: built.key,
        contentType,
        expiresInSeconds: PRESIGN_UPLOAD_TTL_SECONDS
      });

      return jsonResponse({
        uploadUrl,
        key: built.key,
        fileName: built.fileName,
        folderPath: built.folderPath,
        contentType,
        expiresInSeconds: PRESIGN_UPLOAD_TTL_SECONDS
      });
    } catch {
      return jsonResponse({ error: 'تعذر تجهيز رابط الرفع الآمن إلى أرشيف المشروع.' }, 500);
    }
  }

  // 5d. POST /api/storage/archive/upload (Admin Editor Only relay fallback)
  if (pathname === '/api/storage/archive/upload' && method === 'POST') {
    const adminAuth = await authorizeAdminArchiveMutation(authResult, env);
    if (!adminAuth.allowed) {
      return jsonResponse({ error: FORBIDDEN_ARCHIVE_ADMIN_MESSAGE }, 403);
    }

    const creds = getR2Credentials(env);
    if (!creds && !env.R2_BUCKET) {
      return jsonResponse({ error: 'إعدادات Cloudflare R2 غير مكتملة على الخادم.' }, 503);
    }

    const declaredLength = Number(request.headers.get('content-length') || '0');
    if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES) {
      return jsonResponse(
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' },
        400
      );
    }

    const projectCode = (request.headers.get('x-r2-project-code') || '').trim();
    let folderPath = '';
    let rawFileName = '';
    try {
      folderPath = decodeURIComponent(request.headers.get('x-r2-folder-path') || '').trim();
    } catch {
      folderPath = (request.headers.get('x-r2-folder-path') || '').trim();
    }
    try {
      rawFileName = decodeURIComponent(request.headers.get('x-r2-file-name') || '').trim().slice(0, 260);
    } catch {
      rawFileName = (request.headers.get('x-r2-file-name') || '').trim().slice(0, 260);
    }

    if (isIgnoredSystemFileName(rawFileName)) {
      return jsonResponse({ error: 'ملفات النظام مثل desktop.ini غير مسموح برفعها.' }, 400);
    }

    const contentType = normalizeAndValidateMime(request.headers.get('content-type'), rawFileName);
    if (!contentType) {
      return jsonResponse({ error: 'صيغة أو نوع الملف غير مسموح به.' }, 400);
    }

    const built = buildProjectArchiveObjectKey(projectCode, folderPath, rawFileName);
    if (!built) {
      return jsonResponse({ error: 'مسار الفولدر أو اسم الملف غير صالح.' }, 400);
    }

    const isIncomingFolder = built.folderPath
      .split('/')
      .some((seg) => seg.toUpperCase() === 'INCOMING');
    if (isIncomingFolder && (extractExtension(built.fileName) !== 'pdf' || contentType !== 'application/pdf')) {
      return jsonResponse({ error: 'فولدر INCOMING يقبل ملفات PDF فقط.' }, 400);
    }

    const bodyBuffer = await request.arrayBuffer();
    if (bodyBuffer.byteLength < 1 || bodyBuffer.byteLength > MAX_UPLOAD_BYTES) {
      return jsonResponse(
        { error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (50 ميجابايت).' },
        400
      );
    }

    try {
      if (env.R2_BUCKET) {
        await env.R2_BUCKET.put(built.key, bodyBuffer, {
          httpMetadata: { contentType }
        });
      } else if (creds) {
        const putRes = await r2SignedFetch({
          creds,
          method: 'PUT',
          key: built.key,
          body: bodyBuffer,
          contentType
        });
        if (!putRes.ok) {
          return jsonResponse({ error: 'فشل رفع الملف إلى أرشيف المشروع.' }, 502);
        }
      }

      return jsonResponse({
        key: built.key,
        fileName: built.fileName,
        folderPath: built.folderPath,
        contentType,
        size: bodyBuffer.byteLength
      });
    } catch {
      return jsonResponse({ error: 'فشل رفع الملف إلى أرشيف المشروع.' }, 500);
    }
  }

  // 6. DELETE /api/storage/object (Soft-delete to dc/recycle-bin/{originalKey}; Admin-only explicit permanent delete)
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
    const isPermanent = body.permanent === true;

    // A. Explicit Permanent Delete — Admin ONLY, strictly inside dc/recycle-bin/
    if (isPermanent) {
      const canPermanentlyDelete = await authorizeAdminPermanentDelete(authResult, env);
      if (!canPermanentlyDelete) {
        return jsonResponse({ error: FORBIDDEN_PERMANENT_DELETE_MESSAGE }, 403);
      }

      if (!isValidRecycleBinR2Key(key)) {
        return jsonResponse(
          { error: 'الحذف النهائي متاح فقط للملفات الموجودة داخل سلة المهملات (dc/recycle-bin/).' },
          400
        );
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
            return jsonResponse({ error: 'تعذر الحذف النهائي للملف من سلة المهملات.' }, 502);
          }
        }
        return jsonResponse({ deleted: true, permanentlyDeleted: true, key });
      } catch {
        return jsonResponse({ error: 'تعذر الحذف النهائي للملف من سلة المهملات.' }, 500);
      }
    }

    // B. Standard Delete — Never delete objects already inside dc/recycle-bin/
    if (typeof key === 'string' && key.startsWith(RECYCLE_BIN_PREFIX)) {
      return jsonResponse(
        {
          error:
            'الملف موجود بالفعل داخل سلة المهملات ولا يمكن حذفه عبر مسار الحذف العادي. يتطلب الحذف النهائي صلاحية الأدمن وخيار الحذف النهائي الصريح.'
        },
        400
      );
    }

    const isArchiveKey = isValidProjectArchiveR2Key(key);
    if (!isValidDcR2Key(key) && !isArchiveKey) {
      return jsonResponse({ error: 'مسار الملف غير صالح للحذف.' }, 400);
    }

    const deleteAuth = isArchiveKey
      ? await authorizeAdminArchiveMutation(authResult, env)
      : await authorizeR2ObjectDelete(authResult, key, env);
    if (!deleteAuth.allowed) {
      return jsonResponse(
        { error: isArchiveKey ? FORBIDDEN_ARCHIVE_ADMIN_MESSAGE : FORBIDDEN_DELETE_MESSAGE },
        403
      );
    }

    const recycleKey = buildRecycleBinKey(key);
    const deletedAt = new Date().toISOString();
    const recycleMetadata: Record<string, string> = {
      'original-key': key,
      'deleted-at': deletedAt,
      'deleted-by-uid': authResult.uid,
      'deleted-by-name': encodeR2MetadataValue(
        deleteAuth.deletedByName || authResult.email || authResult.uid
      )
    };
    if (authResult.email) {
      recycleMetadata['deleted-by-email'] = encodeR2MetadataValue(authResult.email);
    }

    try {
      if (env.R2_BUCKET) {
        // 1. Fetch source object from R2
        const existing = await env.R2_BUCKET.get(key);
        if (!existing) {
          return jsonResponse({
            deleted: true,
            movedToRecycleBin: false,
            alreadyMissing: true,
            key
          });
        }

        // 2. Copy to dc/recycle-bin/{originalKey} with deletion metadata FIRST
        await env.R2_BUCKET.put(recycleKey, existing.body, {
          httpMetadata: existing.httpMetadata,
          customMetadata: recycleMetadata
        });

        // 3. Delete original ONLY after copy succeeds
        await env.R2_BUCKET.delete(key);
      } else if (creds) {
        const inferredContentType =
          normalizeAndValidateMime(undefined, key) || 'application/octet-stream';

        // 1. Server-side CopyObject inside R2 to dc/recycle-bin/{originalKey} FIRST
        const copyRes = await r2SignedCopyObject({
          creds,
          sourceKey: key,
          destinationKey: recycleKey,
          contentType: inferredContentType,
          metadata: recycleMetadata
        });

        if (copyRes.status === 404) {
          return jsonResponse({
            deleted: true,
            movedToRecycleBin: false,
            alreadyMissing: true,
            key
          });
        }

        const copyBody = await copyRes.text();
        if (!copyRes.ok || copyBody.includes('<Error>')) {
          return jsonResponse(
            { error: 'تعذر نقل الملف إلى سلة المهملات في Cloudflare R2.' },
            502
          );
        }

        // 2. Delete original ONLY after copy succeeds
        const delRes = await r2SignedFetch({
          creds,
          method: 'DELETE',
          key
        });
        if (!delRes.ok && delRes.status !== 404) {
          return jsonResponse(
            { error: 'تم نسخ الملف إلى سلة المهملات لكن تعذر إزالة النسخة الأصلية.' },
            502
          );
        }
      }

      return jsonResponse({
        deleted: true,
        movedToRecycleBin: true,
        key,
        recycleKey,
        deletedAt
      });
    } catch {
      return jsonResponse({ error: 'تعذر نقل الملف إلى سلة المهملات في Cloudflare R2.' }, 500);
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
