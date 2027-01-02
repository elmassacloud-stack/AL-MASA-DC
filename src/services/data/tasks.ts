import { collection, getDocs, query, where } from 'firebase/firestore';
import { ProjectTask, TaskAttachment, TaskAttachmentChunk } from '../../types';
import {
  cachePdfBlobUrl,
  db,
  getCachedPdfBlobUrl,
  handleFirestoreError,
  OperationType
} from '../firebase';
import {
  base64ToBlob,
  getExcelMimeType,
  isExcelFileName,
  PreparedTaskAttachment
} from '../../utils/pdfUtils';
import { safeStorage, STORAGE_KEYS, TaskUploadProgress } from './shared';
import {
  getCachedAttachmentBlob,
  putCachedAttachmentBlob
} from '../../utils/attachmentBlobCache';
import { deleteR2Object, fetchR2FileBlob, uploadBlobToR2 } from '../r2Storage';

const EMPTY_TASKS: ProjectTask[] = [];

export function getTasksRaw(): ProjectTask[] {
  const parsed = safeStorage.getJson<ProjectTask[]>(STORAGE_KEYS.TASKS, EMPTY_TASKS);
  return Array.isArray(parsed) ? parsed : EMPTY_TASKS;
}

export function getTasks(): ProjectTask[] {
  return getTasksRaw();
}

export async function uploadTaskAttachmentsToR2(
  taskId: string,
  preparedFiles: { item: PreparedTaskAttachment; expiresAtMs: number }[],
  onProgress?: (progress: TaskUploadProgress) => void,
  signal?: AbortSignal
): Promise<{
  uploaded: Array<{ item: PreparedTaskAttachment; r2Key: string; contentType: string }>;
  uploadedKeys: string[];
}> {
  const uploaded: Array<{ item: PreparedTaskAttachment; r2Key: string; contentType: string }> = [];
  const uploadedKeys: string[] = [];
  const totalFiles = preparedFiles.length;
  const totalBytes = Math.max(
    1,
    preparedFiles.reduce((sum, entry) => sum + entry.item.fileSizeBytes, 0)
  );
  let completedBytes = 0;

  try {
    for (let fileIdx = 0; fileIdx < preparedFiles.length; fileIdx++) {
      const { item, expiresAtMs } = preparedFiles[fileIdx];
      const blob = item.blob;

      const uploadRes = await uploadBlobToR2({
        category: 'tasks',
        scopeId: taskId,
        fileId: item.attachmentId,
        fileName: item.name,
        contentType: item.mimeType || 'application/octet-stream',
        data: blob,
        signal,
        onProgress: (loadedBytes, _total, _pct, meta) => {
          const aggregateLoaded = Math.min(totalBytes, completedBytes + loadedBytes);
          const percent = Math.min(95, Math.max(6, Math.round(6 + (aggregateLoaded / totalBytes) * 88)));
          const remainingBytes = Math.max(0, totalBytes - aggregateLoaded);
          const bps = meta?.bytesPerSecond;
          const etaSeconds =
            bps && bps > 0 ? remainingBytes / bps : meta?.etaSeconds;
          onProgress?.({
            percent,
            currentFileIndex: fileIdx + 1,
            totalFiles,
            currentFileName: item.name,
            uploadedChunks: fileIdx,
            totalChunks: totalFiles,
            uploadedBytes: aggregateLoaded,
            totalBytes,
            bytesPerSecond: bps,
            etaSeconds,
            stage: 'uploading'
          });
        }
      });

      completedBytes += item.fileSizeBytes;
      uploadedKeys.push(uploadRes.key);
      uploaded.push({
        item,
        r2Key: uploadRes.key,
        contentType: uploadRes.contentType
      });

      void putCachedAttachmentBlob(`task-${taskId}-${item.attachmentId}`, blob);
    }

    return { uploaded, uploadedKeys };
  } catch (error) {
    if (uploadedKeys.length > 0) {
      await Promise.allSettled(uploadedKeys.map((key) => deleteR2Object(key)));
    }
    throw error;
  }
}

export async function fetchTaskAttachmentUrl(
  taskId: string,
  attachment: TaskAttachment
): Promise<string> {
  const cacheKey = `task-${taskId}-${attachment.id}`;
  const cached = getCachedPdfBlobUrl(cacheKey);
  if (cached) return cached;

  const persistedBlob = await getCachedAttachmentBlob(cacheKey);
  if (persistedBlob) {
    const url = URL.createObjectURL(persistedBlob);
    cachePdfBlobUrl(cacheKey, url);
    return url;
  }

  const resolvedMime =
    attachment.mimeType ||
    (attachment.fileFormat === 'excel' || isExcelFileName(attachment.name)
      ? getExcelMimeType(attachment.name)
      : attachment.fileFormat === 'pdf' || attachment.name.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : 'application/octet-stream');

  // Cloudflare R2 storage path
  if (attachment.storageMode === 'r2' && attachment.r2Key) {
    const blob = await fetchR2FileBlob(attachment.r2Key, {
      fileName: attachment.name,
      fallbackMimeType: resolvedMime
    });
    void putCachedAttachmentBlob(cacheKey, blob);
    const url = URL.createObjectURL(blob);
    cachePdfBlobUrl(cacheKey, url);
    return url;
  }

  // Legacy Firestore chunks fallback
  let chunkDocs: TaskAttachmentChunk[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'tasks', taskId, 'chunks'), where('attachmentId', '==', attachment.id))
    );
    chunkDocs = snap.docs.map((d) => d.data() as TaskAttachmentChunk);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `tasks/${taskId}/chunks`);
  }

  if (chunkDocs.length === 0) {
    throw new Error('تعذر العثور على بيانات المرفق في قاعدة البيانات (ربما تم حذفه).');
  }

  chunkDocs.sort((a, b) => a.index - b.index);
  const fullBase64 = chunkDocs.map((c) => c.data).join('');
  const blob = base64ToBlob(fullBase64, resolvedMime);
  void putCachedAttachmentBlob(cacheKey, blob);
  const url = URL.createObjectURL(blob);
  cachePdfBlobUrl(cacheKey, url);
  return url;
}
