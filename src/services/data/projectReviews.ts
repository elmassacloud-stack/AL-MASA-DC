import {
  collection,
  doc,
  getDocs,
  query,
  where,
  writeBatch
} from 'firebase/firestore';
import { ProjectReviewItem, ReportAttachment, ReportAttachmentChunk, ReviewOnlyProject } from '../../types';
import {
  db,
  OperationType,
  handleFirestoreError,
  cachePdfBlobUrl,
  getCachedPdfBlobUrl,
  revokePdfBlobUrl
} from '../firebase';
import {
  base64ToBlob,
  isExcelFileName,
  getExcelMimeType,
  PreparedReportAttachment
} from '../../utils/pdfUtils';
import {
  deleteCachedAttachmentBlob,
  getCachedAttachmentBlob,
  putCachedAttachmentBlob
} from '../../utils/attachmentBlobCache';
import { safeStorage, STORAGE_KEYS } from './shared';
import { deleteR2Object, fetchR2FileBlob, uploadBlobToR2, R2UploadProgressMeta } from '../r2Storage';

export interface DefaultProjectReviewTemplateRow {
  defaultKey: string;
  category: string;
  itemName: string;
  sortOrder: number;
}

/**
 * The 13 built-in rows from «سجل متابعة البنود والموقف التنفيذي» for Dorrat Al-Karaz.
 * Rendered automatically in the UI without writing placeholder documents to Firestore
 * until a user explicitly edits a row or attaches a report.
 */
export const DORRAT_DEFAULT_REVIEW_TEMPLATE: readonly DefaultProjectReviewTemplateRow[] = [
  // اللوج (5)
  { defaultKey: 'log-description', category: 'اللوج', itemName: 'التوصيف', sortOrder: 10 },
  { defaultKey: 'log-code', category: 'اللوج', itemName: 'الكود', sortOrder: 20 },
  { defaultKey: 'log-hyperlink', category: 'اللوج', itemName: 'الهايبر لينك', sortOrder: 30 },
  { defaultKey: 'log-pouring-permits', category: 'اللوج', itemName: 'اذونات الصب', sortOrder: 40 },
  { defaultKey: 'log-exec-status', category: 'اللوج', itemName: 'الموقف التنفيذي', sortOrder: 50 },
  // الصبات (4)
  { defaultKey: 'pour-quantities-calc', category: 'الصبات', itemName: 'الكميات مع الحسابات', sortOrder: 110 },
  { defaultKey: 'pour-strength-content', category: 'الصبات', itemName: 'الإجهاد/المحتوي', sortOrder: 120 },
  { defaultKey: 'pour-crush-7d', category: 'الصبات', itemName: 'تقرير تكسير ٧ أيام', sortOrder: 130 },
  { defaultKey: 'pour-crush-28d', category: 'الصبات', itemName: 'تقرير تكسير ٢٨ يوم', sortOrder: 140 },
  // حصر كميات المخزن (2)
  { defaultKey: 'store-steel', category: 'حصر كميات المخزن', itemName: 'حديد', sortOrder: 210 },
  { defaultKey: 'store-cement', category: 'حصر كميات المخزن', itemName: 'أسمنت', sortOrder: 220 },
  // موقف الحصر والكميات (2)
  { defaultKey: 'qs-status', category: 'موقف الحصر والكميات', itemName: 'موقف الحصر', sortOrder: 310 },
  { defaultKey: 'qs-quantities-report', category: 'موقف الحصر والكميات', itemName: 'تقرير بالكميات', sortOrder: 320 }
] as const;

export function buildDefaultReviewDocId(projectId: string, defaultKey: string): string {
  const safeProj = projectId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60);
  const safeKey = defaultKey.replace(/[^a-z0-9_-]/g, '').slice(0, 48);
  return `rev-${safeProj}-${safeKey}`;
}

export function getReviewProjects(): ReviewOnlyProject[] {
  try {
    const raw = safeStorage.getItem(STORAGE_KEYS.REVIEW_PROJECTS);
    if (!raw) return [];
    const parsed: ReviewOnlyProject[] = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Map<string, ReviewOnlyProject>();
    for (const item of parsed) {
      if (item && item.id) {
        seen.set(item.id, { ...item, isReviewOnly: true });
      }
    }
    return Array.from(seen.values()).sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      return (a.name || '').localeCompare(b.name || '', 'ar');
    });
  } catch {
    return [];
  }
}

export function getProjectReviews(): ProjectReviewItem[] {
  try {
    const raw = safeStorage.getItem(STORAGE_KEYS.PROJECT_REVIEWS);
    if (!raw) return [];
    const parsed: ProjectReviewItem[] = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Map<string, ProjectReviewItem>();
    for (const item of parsed) {
      if (item && item.id) {
        seen.set(item.id, item);
      }
    }
    return Array.from(seen.values()).sort((a, b) => {
      const ordA = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
      const ordB = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
      if (ordA !== ordB) return ordA - ordB;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });
  } catch {
    return [];
  }
}

export async function uploadProjectReviewReportChunks(
  reviewId: string,
  file: PreparedReportAttachment,
  chunks: string[],
  onProgress?: (percent: number) => void
): Promise<string[]> {
  const writtenChunkIds: string[] = [];
  const BATCH_SIZE = 10;
  for (let start = 0; start < chunks.length; start += BATCH_SIZE) {
    const slice = chunks.slice(start, start + BATCH_SIZE);
    const batch = writeBatch(db);
    const batchIds: string[] = [];
    for (let offset = 0; offset < slice.length; offset++) {
      const idx = start + offset;
      const chunkId = `${file.attachmentId}_${String(idx).padStart(4, '0')}`;
      const chunkDoc: ReportAttachmentChunk = {
        attachmentId: file.attachmentId,
        index: idx,
        data: slice[offset]
      };
      batch.set(doc(db, 'projectReviews', reviewId, 'chunks', chunkId), chunkDoc);
      batchIds.push(chunkId);
    }
    await batch.commit();
    writtenChunkIds.push(...batchIds);
    const done = Math.min(start + slice.length, chunks.length);
    onProgress?.(Math.min(92, Math.round(15 + (done / chunks.length) * 77)));
  }
  return writtenChunkIds;
}

export async function deleteProjectReviewChunksByIds(
  reviewId: string,
  chunkIds: string[]
): Promise<void> {
  if (!chunkIds.length) return;
  try {
    const batch = writeBatch(db);
    chunkIds.forEach((cid) => {
      batch.delete(doc(db, 'projectReviews', reviewId, 'chunks', cid));
    });
    await batch.commit();
  } catch {
    // best-effort rollback
  }
}

export async function uploadProjectReviewReportToR2(
  reviewId: string,
  file: PreparedReportAttachment,
  onProgress?: (percent: number, meta?: R2UploadProgressMeta) => void,
  signal?: AbortSignal
): Promise<{ r2Key: string; contentType: string }> {
  const fallbackMime = isExcelFileName(file.name)
    ? getExcelMimeType(file.name)
    : 'application/pdf';
  const resolvedMime = file.type || fallbackMime;
  const blob = file.blob;

  const uploadRes = await uploadBlobToR2({
    category: 'project-reviews',
    scopeId: reviewId,
    fileId: file.attachmentId,
    fileName: file.name,
    contentType: resolvedMime,
    data: blob,
    signal,
    onProgress: (_loaded, _total, pct, meta) => {
      onProgress?.(Math.min(95, Math.max(6, Math.round(6 + pct * 0.88))), meta);
    }
  });

  void putCachedAttachmentBlob(`project-review:${reviewId}:${file.attachmentId}`, blob);
  return { r2Key: uploadRes.key, contentType: uploadRes.contentType };
}

export async function deleteProjectReviewAttachmentChunks(
  reviewId: string,
  attachmentId: string,
  chunkCount?: number,
  r2Key?: string
): Promise<void> {
  const cacheKey = `project-review:${reviewId}:${attachmentId}`;
  revokePdfBlobUrl(cacheKey);
  void deleteCachedAttachmentBlob(cacheKey);

  try {
    if (r2Key) {
      await deleteR2Object(r2Key).catch(() => false);
    }

    const chunkIds: string[] = [];
    if (chunkCount === 0) {
      // R2-backed review attachment has 0 Firestore chunks
    } else if (typeof chunkCount === 'number' && chunkCount > 0) {
      for (let idx = 0; idx < chunkCount; idx++) {
        chunkIds.push(`${attachmentId}_${String(idx).padStart(4, '0')}`);
      }
    } else {
      const snap = await getDocs(
        query(
          collection(db, 'projectReviews', reviewId, 'chunks'),
          where('attachmentId', '==', attachmentId)
        )
      );
      snap.docs.forEach((d) => chunkIds.push(d.id));
    }
    if (chunkIds.length > 0) {
      const batch = writeBatch(db);
      chunkIds.forEach((cid) => {
        batch.delete(doc(db, 'projectReviews', reviewId, 'chunks', cid));
      });
      await batch.commit();
    }
  } catch {
    // ignore chunk cleanup errors
  }
}

export async function fetchProjectReviewReportUrl(
  reviewId: string,
  attachment: ReportAttachment
): Promise<string> {
  const mimeType =
    attachment.type ||
    (isExcelFileName(attachment.name)
      ? getExcelMimeType(attachment.name)
      : 'application/pdf');

  // Cloudflare R2 storage path
  if (attachment.storageMode === 'r2' && attachment.r2Key) {
    const attId = attachment.id || attachment.r2Key;
    const cacheKey = `project-review:${reviewId}:${attId}`;
    const cachedMem = getCachedPdfBlobUrl(cacheKey);
    if (cachedMem) return cachedMem;

    const cachedBlob = await getCachedAttachmentBlob(cacheKey);
    if (cachedBlob) {
      const url = URL.createObjectURL(cachedBlob);
      cachePdfBlobUrl(cacheKey, url);
      return url;
    }

    const blob = await fetchR2FileBlob(attachment.r2Key, {
      fileName: attachment.name,
      fallbackMimeType: mimeType
    });
    void putCachedAttachmentBlob(cacheKey, blob);
    const url = URL.createObjectURL(blob);
    cachePdfBlobUrl(cacheKey, url);
    return url;
  }

  if (
    attachment.storageMode !== 'firestore_chunks' &&
    attachment.url &&
    (attachment.url.startsWith('http://') ||
      attachment.url.startsWith('https://') ||
      attachment.url.startsWith('data:'))
  ) {
    return attachment.url;
  }

  // Legacy Firestore chunks fallback
  const attId = attachment.id || attachment.name;
  const cacheKey = `project-review:${reviewId}:${attId}`;
  const cachedMem = getCachedPdfBlobUrl(cacheKey);
  if (cachedMem) return cachedMem;

  const cachedBlob = await getCachedAttachmentBlob(cacheKey);
  if (cachedBlob) {
    const url = URL.createObjectURL(cachedBlob);
    cachePdfBlobUrl(cacheKey, url);
    return url;
  }

  try {
    const snap = await getDocs(
      query(
        collection(db, 'projectReviews', reviewId, 'chunks'),
        where('attachmentId', '==', attId)
      )
    );
    if (snap.empty) {
      throw new Error('لم يتم العثور على ملف التقرير المرفق على الخادم.');
    }
    const chunks = snap.docs
      .map((d) => d.data() as ReportAttachmentChunk)
      .sort((a, b) => a.index - b.index);

    const base64 = chunks.map((c) => c.data).join('');
    const blob = base64ToBlob(base64, mimeType);
    void putCachedAttachmentBlob(cacheKey, blob);
    const url = URL.createObjectURL(blob);
    cachePdfBlobUrl(cacheKey, url);
    return url;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `projectReviews/${reviewId}/chunks`);
    throw error;
  }
}
