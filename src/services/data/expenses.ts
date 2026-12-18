import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { PersonalExpense, ReportAttachment, ReportAttachmentChunk } from '../../types';
import {
  cachePdfBlobUrl,
  db,
  getCachedPdfBlobUrl,
  handleFirestoreError,
  OperationType,
  revokePdfBlobUrl
} from '../firebase';
import {
  base64ToBlob,
  PreparedReportAttachment
} from '../../utils/pdfUtils';
import { safeStorage, STORAGE_KEYS } from './shared';
import {
  deleteCachedAttachmentBlob,
  getCachedAttachmentBlob,
  putCachedAttachmentBlob
} from '../../utils/attachmentBlobCache';
import { deleteR2Object, fetchR2FileBlob, uploadBlobToR2, R2UploadProgressMeta } from '../r2Storage';

export function getPersonalExpenses(): PersonalExpense[] {
  try {
    const data = safeStorage.getItem(STORAGE_KEYS.PERSONAL_EXPENSES);
    if (!data) return [];
    const parsed = JSON.parse(data) as PersonalExpense[];
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter((item) => {
      if (!item || !item.id || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  } catch {
    return [];
  }
}

export async function uploadExpenseReceiptChunks(
  expenseId: string,
  item: PreparedReportAttachment,
  chunks: string[],
  onProgress?: (percent: number) => void
): Promise<string[]> {
  const writtenChunkIds: string[] = [];
  const totalChunks = Math.max(1, chunks.length);
  let uploadedChunks = 0;
  const BATCH_CONCURRENCY = 5;

  for (let start = 0; start < chunks.length; start += BATCH_CONCURRENCY) {
    const end = Math.min(start + BATCH_CONCURRENCY, chunks.length);
    const batchPromises: Promise<void>[] = [];

    for (let chunkIdx = start; chunkIdx < end; chunkIdx++) {
      const chunkId = `${item.attachmentId}_${chunkIdx}`;
      const chunkDoc: ReportAttachmentChunk = {
        attachmentId: item.attachmentId,
        index: chunkIdx,
        data: chunks[chunkIdx]
      };

      batchPromises.push(
        setDoc(doc(db, 'expenses', expenseId, 'chunks', chunkId), chunkDoc).then(() => {
          writtenChunkIds.push(chunkId);
          uploadedChunks += 1;
          const percent = Math.min(95, Math.round(15 + (uploadedChunks / totalChunks) * 80));
          onProgress?.(percent);
        })
      );
    }

    await Promise.all(batchPromises);
  }

  return writtenChunkIds;
}

export async function deleteExpenseChunksByIds(
  expenseId: string,
  chunkIds: string[]
): Promise<void> {
  for (const chunkId of chunkIds) {
    await deleteDoc(doc(db, 'expenses', expenseId, 'chunks', chunkId)).catch(() => undefined);
  }
}

export async function uploadExpenseReceiptToR2(
  expenseId: string,
  item: PreparedReportAttachment,
  onProgress?: (percent: number, meta?: R2UploadProgressMeta) => void,
  signal?: AbortSignal
): Promise<{ r2Key: string; contentType: string }> {
  const blob = item.blob;
  const uploadRes = await uploadBlobToR2({
    category: 'expenses',
    scopeId: expenseId,
    fileId: item.attachmentId,
    fileName: item.name,
    contentType: item.type || 'image/jpeg',
    data: blob,
    signal,
    onProgress: (_loaded, _total, pct, meta) => {
      onProgress?.(Math.min(95, Math.max(6, Math.round(6 + pct * 0.88))), meta);
    }
  });
  void putCachedAttachmentBlob(`exp-${expenseId}-${item.attachmentId}`, blob);
  return { r2Key: uploadRes.key, contentType: uploadRes.contentType };
}

export async function deleteExpenseReceiptChunks(
  expenseId: string,
  attachmentId?: string,
  knownChunkCount?: number,
  r2Key?: string
): Promise<void> {
  try {
    if (r2Key) {
      await deleteR2Object(r2Key).catch(() => false);
    }

    let chunkIds: string[] = [];
    if (knownChunkCount === 0) {
      chunkIds = [];
    } else if (
      attachmentId &&
      typeof knownChunkCount === 'number' &&
      Number.isInteger(knownChunkCount) &&
      knownChunkCount > 0 &&
      knownChunkCount <= 20
    ) {
      for (let idx = 0; idx < knownChunkCount; idx++) {
        chunkIds.push(`${attachmentId}_${idx}`);
      }
    } else if (attachmentId) {
      const snap = await getDocs(
        query(collection(db, 'expenses', expenseId, 'chunks'), where('attachmentId', '==', attachmentId))
      );
      chunkIds = snap.docs.map((d) => d.id);
    } else {
      const snap = await getDocs(collection(db, 'expenses', expenseId, 'chunks'));
      chunkIds = snap.docs.map((d) => d.id);
    }

    if (chunkIds.length > 0) {
      for (let i = 0; i < chunkIds.length; i += 400) {
        const batch = writeBatch(db);
        chunkIds.slice(i, i + 400).forEach((chunkId) => {
          batch.delete(doc(db, 'expenses', expenseId, 'chunks', chunkId));
        });
        await batch.commit();
      }
    }

    if (attachmentId) {
      const cacheKey = `exp-${expenseId}-${attachmentId}`;
      revokePdfBlobUrl(cacheKey);
      void deleteCachedAttachmentBlob(cacheKey);
    }
  } catch {
    // Ignore background cleanup errors
  }
}

export async function fetchExpenseReceiptUrl(
  expenseId: string,
  receipt: ReportAttachment
): Promise<string> {
  const resolvedMime =
    receipt.type ||
    (receipt.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

  // Cloudflare R2 storage path
  if (receipt.storageMode === 'r2' && receipt.r2Key) {
    const cacheKey = `exp-${expenseId}-${receipt.id || receipt.r2Key}`;
    const cached = getCachedPdfBlobUrl(cacheKey);
    if (cached) return cached;

    const persistedBlob = await getCachedAttachmentBlob(cacheKey);
    if (persistedBlob) {
      const url = URL.createObjectURL(persistedBlob);
      cachePdfBlobUrl(cacheKey, url);
      return url;
    }

    const blob = await fetchR2FileBlob(receipt.r2Key, {
      fileName: receipt.name,
      fallbackMimeType: resolvedMime
    });
    void putCachedAttachmentBlob(cacheKey, blob);
    const url = URL.createObjectURL(blob);
    cachePdfBlobUrl(cacheKey, url);
    return url;
  }

  // Legacy Firestore chunks fallback
  if (
    receipt.storageMode === 'firestore_chunks' ||
    (receipt.id && receipt.chunkCount && receipt.chunkCount > 0)
  ) {
    const cacheKey = `exp-${expenseId}-${receipt.id}`;
    const cached = getCachedPdfBlobUrl(cacheKey);
    if (cached) return cached;

    const persistedBlob = await getCachedAttachmentBlob(cacheKey);
    if (persistedBlob) {
      const url = URL.createObjectURL(persistedBlob);
      cachePdfBlobUrl(cacheKey, url);
      return url;
    }

    let chunkDocs: ReportAttachmentChunk[] = [];
    try {
      const snap = await getDocs(
        query(
          collection(db, 'expenses', expenseId, 'chunks'),
          where('attachmentId', '==', receipt.id)
        )
      );
      chunkDocs = snap.docs.map((d) => d.data() as ReportAttachmentChunk);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `expenses/${expenseId}/chunks`);
    }

    if (chunkDocs.length === 0) {
      throw new Error('تعذر العثور على ملف الفاتورة في قاعدة البيانات.');
    }

    chunkDocs.sort((a, b) => a.index - b.index);
    const fullBase64 = chunkDocs.map((c) => c.data).join('');
    const blob = base64ToBlob(fullBase64, resolvedMime);
    void putCachedAttachmentBlob(cacheKey, blob);
    const url = URL.createObjectURL(blob);
    cachePdfBlobUrl(cacheKey, url);
    return url;
  }

  if (
    receipt.url &&
    (receipt.url.startsWith('http://') ||
      receipt.url.startsWith('https://') ||
      receipt.url.startsWith('data:'))
  ) {
    return receipt.url;
  }

  throw new Error('تعذر فتح مرفق الفاتورة.');
}
