import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import { SharedExcelLogChunk, SharedExcelLogFile, UserProfile, UserRole } from '../../types';
import { isSuperAdminEmail, MAX_PDF_FILE_SIZE_BYTES } from '../../config';
import {
  assertFirestoreWriteAvailable,
  auth,
  db,
  getFirestoreErrorCode,
  handleFirestoreError,
  isFirestoreQuotaExhausted,
  markFirestoreQuotaExhausted,
  OperationType
} from '../firebase';
import {
  base64ToArrayBuffer,
  getExcelMimeType
} from '../../utils/pdfUtils';
import { safeStorage, STORAGE_KEYS, stripUndefined } from './shared';
import {
  deleteCachedAttachmentBlobsByPrefix,
  getCachedAttachmentBlob,
  putCachedAttachmentBlob
} from '../../utils/attachmentBlobCache';
import { deleteR2Object, fetchR2FileBlob, uploadBlobToR2 } from '../r2Storage';

export interface ExcelLogsDomainContext {
  getCurrentUser: () => UserProfile | null;
  notify: () => void;
}

export function isExcelLogLoadingPausedForProject(info: {
  projectId?: string | null;
  projectName?: string | null;
  projectCode?: string | null;
}): boolean {
  const combined = `${info.projectId || ''} ${info.projectName || ''} ${info.projectCode || ''}`.toLowerCase();
  return (
    combined.includes('رافيل') ||
    combined.includes('راڤيل') ||
    combined.includes('ravel') ||
    combined.includes('ravil')
  );
}

export function getSharedExcelLogs(): SharedExcelLogFile[] {
  try {
    const raw = safeStorage.getItem(STORAGE_KEYS.EXCEL_LOGS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SharedExcelLogFile[]) : [];
  } catch {
    return [];
  }
}

export async function uploadSharedExcelLog(
  payload: {
    id: string;
    projectId: string;
    projectName: string;
    fileName: string;
    buffer: ArrayBuffer;
    sourceLabel?: string;
  },
  ctx: ExcelLogsDomainContext
): Promise<SharedExcelLogFile> {
  if (
    isExcelLogLoadingPausedForProject({
      projectId: payload.projectId,
      projectName: payload.projectName
    })
  ) {
    throw new Error('تم إيقاف تحميل ورفع شيت اللوج لموقع رافيل.');
  }

  assertFirestoreWriteAvailable();

  const firebaseUser = auth.currentUser;
  if (!firebaseUser) {
    throw new Error('يجب تسجيل الدخول أولاً لرفع وحفظ شيتات اللوج سحابياً.');
  }

  const totalBytes = payload.buffer.byteLength;
  if (totalBytes <= 0 || totalBytes > MAX_PDF_FILE_SIZE_BYTES) {
    throw new Error('حجم ملف Excel يتجاوز الحد الأقصى المسموح للمزامنة السحابية (25 ميجابايت).');
  }

  const activeUser = ctx.getCurrentUser();
  const isAdminActor =
    activeUser?.role === 'admin' || isSuperAdminEmail(firebaseUser.email || activeUser?.email);
  if (!isAdminActor) {
    throw new Error('تبويب اللوج متاح للأدمن فقط.');
  }
  const uploaderRole: UserRole = 'admin';
  const nowIso = new Date().toISOString();

  const safeId = payload.id
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  const safeProjectId = payload.projectId
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  const resolvedFileName = (payload.fileName || 'log.xlsx').trim().slice(0, 260) || 'log.xlsx';
  const excelMime = getExcelMimeType(resolvedFileName);

  const existingLogs = getSharedExcelLogs();
  const previousRecord = existingLogs.find((item) => item.id === safeId);

  const uploadRes = await uploadBlobToR2({
    category: 'excel-logs',
    scopeId: safeProjectId,
    fileId: `${safeId}-${Date.now().toString(36)}`,
    fileName: resolvedFileName,
    contentType: excelMime,
    data: payload.buffer
  });

  const record: SharedExcelLogFile = stripUndefined({
    id: safeId,
    projectId: safeProjectId,
    projectName: (payload.projectName || 'مشروع').trim().slice(0, 200) || 'مشروع',
    fileName: resolvedFileName,
    fileSizeBytes: Math.round(totalBytes),
    chunkCount: 0,
    storageMode: 'r2',
    r2Key: uploadRes.key,
    uploadedBy: firebaseUser.uid.slice(0, 128),
    uploaderName:
      (activeUser?.displayName || firebaseUser.displayName || firebaseUser.email || 'مستخدم')
        .trim()
        .slice(0, 150) || 'مستخدم',
    uploaderRole,
    sourceLabel: payload.sourceLabel ? payload.sourceLabel.trim().slice(0, 200) : undefined,
    createdAt: nowIso,
    updatedAt: nowIso
  });

  try {
    await setDoc(doc(db, 'excelLogs', safeId), record);
  } catch (error) {
    await deleteR2Object(uploadRes.key).catch(() => false);
    handleFirestoreError(error, OperationType.CREATE, `excelLogs/${safeId}`);
  }

  // Clean up previous R2 object if overwriting the same log ID with a new key
  if (previousRecord?.r2Key && previousRecord.r2Key !== uploadRes.key) {
    void deleteR2Object(previousRecord.r2Key);
  }

  const nextList = [record, ...existingLogs.filter((item) => item.id !== record.id)];
  safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, nextList);

  const cacheKey = `excellog-${record.id}-${record.updatedAt || record.createdAt}`;
  void deleteCachedAttachmentBlobsByPrefix(`excellog-${record.id}-`).then(() =>
    putCachedAttachmentBlob(cacheKey, new Blob([payload.buffer], { type: excelMime }))
  );

  ctx.notify();
  return record;
}

export async function fetchSharedExcelLogBuffer(log: SharedExcelLogFile): Promise<ArrayBuffer> {
  if (
    isExcelLogLoadingPausedForProject({
      projectId: log.projectId,
      projectName: log.projectName
    })
  ) {
    throw new Error('تم إيقاف تحميل شيت اللوج لموقع رافيل.');
  }

  const cacheKey = `excellog-${log.id}-${log.updatedAt || log.createdAt}`;
  const persistedBlob = await getCachedAttachmentBlob(cacheKey);
  if (persistedBlob) {
    return persistedBlob.arrayBuffer();
  }

  // Cloudflare R2 storage path
  if (log.storageMode === 'r2' && log.r2Key) {
    const excelMime = getExcelMimeType(log.fileName || 'log.xlsx');
    const blob = await fetchR2FileBlob(log.r2Key, {
      fileName: log.fileName,
      fallbackMimeType: excelMime
    });
    void putCachedAttachmentBlob(cacheKey, blob);
    return blob.arrayBuffer();
  }

  // Legacy Firestore chunks fallback
  let chunkDocs: SharedExcelLogChunk[] = [];
  try {
    const snap = await getDocs(collection(db, 'excelLogs', log.id, 'chunks'));
    chunkDocs = snap.docs.map((d) => d.data() as SharedExcelLogChunk);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `excelLogs/${log.id}/chunks`);
  }

  if (chunkDocs.length === 0) {
    throw new Error(`لم يتم العثور على محتوى ملف اللوج «${log.fileName}» في قاعدة البيانات.`);
  }

  chunkDocs.sort((a, b) => a.index - b.index);
  const fullBase64 = chunkDocs.map((c) => c.data).join('');
  const buffer = base64ToArrayBuffer(fullBase64);
  void putCachedAttachmentBlob(
    cacheKey,
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    })
  );
  return buffer;
}

export async function updateSharedExcelLogMeta(
  logId: string,
  sheetOverrides: Record<number, unknown>,
  excludedSheetIndices: number[],
  ctx: ExcelLogsDomainContext
): Promise<boolean> {
  const logs = getSharedExcelLogs();
  const target = logs.find((item) => item.id === logId);
  if (!target) return false;

  const activeUser = ctx.getCurrentUser();
  const isAdminActor =
    activeUser?.role === 'admin' || isSuperAdminEmail(auth.currentUser?.email || activeUser?.email);
  if (!isAdminActor) {
    return false;
  }

  const serializedOverrides = JSON.stringify(sheetOverrides || {});
  if (serializedOverrides.length > 30000) return false;
  const safeExcluded = (excludedSheetIndices || [])
    .filter((n) => Number.isInteger(n) && n >= 0)
    .slice(0, 200);
  const updatedAt = new Date().toISOString();

  if (isFirestoreQuotaExhausted()) {
    return false;
  }

  try {
    await updateDoc(doc(db, 'excelLogs', logId), {
      sheetOverridesJson: serializedOverrides,
      excludedSheetIndices: safeExcluded,
      updatedAt
    });
  } catch (error) {
    if (getFirestoreErrorCode(error) === 'resource-exhausted') {
      markFirestoreQuotaExhausted();
    }
    return false;
  }

  const updatedLogs = logs.map((item) =>
    item.id === logId
      ? {
          ...item,
          sheetOverridesJson: serializedOverrides,
          excludedSheetIndices: safeExcluded,
          updatedAt
        }
      : item
  );
  safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, updatedLogs);
  ctx.notify();
  return true;
}

export async function deleteSharedExcelLog(
  logId: string,
  ctx: ExcelLogsDomainContext
): Promise<boolean> {
  const logs = getSharedExcelLogs();
  const activeUser = ctx.getCurrentUser();
  const isAdminActor =
    activeUser?.role === 'admin' || isSuperAdminEmail(auth.currentUser?.email || activeUser?.email);

  if (!isAdminActor) {
    throw new Error('يمكن للأدمن فقط حذف شيت اللوج من قاعدة البيانات.');
  }

  assertFirestoreWriteAvailable();

  const targetLog = logs.find((item) => item.id === logId);

  if (targetLog?.r2Key) {
    await deleteR2Object(targetLog.r2Key).catch(() => false);
  }

  try {
    let chunkIds: string[] = [];
    if (targetLog && targetLog.chunkCount === 0) {
      chunkIds = [];
    } else if (
      targetLog &&
      typeof targetLog.chunkCount === 'number' &&
      Number.isInteger(targetLog.chunkCount) &&
      targetLog.chunkCount > 0 &&
      targetLog.chunkCount <= 200
    ) {
      for (let idx = 0; idx < targetLog.chunkCount; idx++) {
        chunkIds.push(`chunk-${idx}`);
      }
    } else {
      const snap = await getDocs(collection(db, 'excelLogs', logId, 'chunks'));
      chunkIds = snap.docs.map((d) => d.id);
    }

    if (chunkIds.length > 0) {
      for (let i = 0; i < chunkIds.length; i += 400) {
        const batch = writeBatch(db);
        chunkIds.slice(i, i + 400).forEach((chunkId) => {
          batch.delete(doc(db, 'excelLogs', logId, 'chunks', chunkId));
        });
        await batch.commit();
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `excelLogs/${logId}/chunks`);
  }

  try {
    await deleteDoc(doc(db, 'excelLogs', logId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `excelLogs/${logId}`);
  }

  void deleteCachedAttachmentBlobsByPrefix(`excellog-${logId}-`);

  const remaining = logs.filter((item) => item.id !== logId);
  safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, remaining);
  ctx.notify();
  return true;
}

export async function deleteAllSharedExcelLogs(
  ctx: ExcelLogsDomainContext
): Promise<number> {
  const activeUser = ctx.getCurrentUser();
  const isAdminActor =
    activeUser?.role === 'admin' || isSuperAdminEmail(auth.currentUser?.email || activeUser?.email);

  if (!isAdminActor) {
    throw new Error('يمكن للأدمن فقط حذف جميع شيتات اللوج من قاعدة البيانات.');
  }

  assertFirestoreWriteAvailable();

  let logDocs: Array<{ id: string; chunkCount?: number; r2Key?: string }> = [];
  try {
    const snap = await getDocs(collection(db, 'excelLogs'));
    logDocs = snap.docs.map((d) => {
      const data = d.data() as Partial<SharedExcelLogFile>;
      return {
        id: d.id,
        chunkCount: data.chunkCount,
        r2Key: data.r2Key
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'excelLogs');
  }

  for (const logEntry of logDocs) {
    const logId = logEntry.id;
    if (logEntry.r2Key) {
      await deleteR2Object(logEntry.r2Key).catch(() => false);
    }
    try {
      let chunkIds: string[] = [];
      if (logEntry.chunkCount === 0) {
        chunkIds = [];
      } else if (
        typeof logEntry.chunkCount === 'number' &&
        Number.isInteger(logEntry.chunkCount) &&
        logEntry.chunkCount > 0 &&
        logEntry.chunkCount <= 200
      ) {
        for (let idx = 0; idx < logEntry.chunkCount; idx++) {
          chunkIds.push(`chunk-${idx}`);
        }
      } else {
        const chunksSnap = await getDocs(collection(db, 'excelLogs', logId, 'chunks'));
        chunkIds = chunksSnap.docs.map((d) => d.id);
      }

      if (chunkIds.length > 0) {
        for (let i = 0; i < chunkIds.length; i += 400) {
          const batch = writeBatch(db);
          chunkIds.slice(i, i + 400).forEach((chunkId) => {
            batch.delete(doc(db, 'excelLogs', logId, 'chunks', chunkId));
          });
          await batch.commit();
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `excelLogs/${logId}/chunks`);
    }

    try {
      await deleteDoc(doc(db, 'excelLogs', logId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `excelLogs/${logId}`);
    }
  }

  void deleteCachedAttachmentBlobsByPrefix('excellog-');

  safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, []);
  ctx.notify();
  return logDocs.length;
}

