import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import {
  SharedExcelLogChunk,
  SharedExcelLogFile,
  UserProfile,
  UserRole
} from '../../types';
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
import { base64ToArrayBuffer, getExcelMimeType } from '../../utils/pdfUtils';
import {
  canAccessProject,
  canAccessTab,
  canUserEdit,
  hasAllProjectsAccess
} from '../../utils/accessControl';
import {
  isStandaloneLogProjectId,
  STANDALONE_LOG_PROJECT_PREFIX
} from '../../utils/excelLogAnalytics';
import {
  chunkArray,
  normalizeAssignedProjectsList,
  safeStorage,
  STORAGE_KEYS,
  stripUndefined
} from './shared';
import {
  deleteCachedAttachmentBlobsByPrefix,
  getCachedAttachmentBlob,
  putCachedAttachmentBlob
} from '../../utils/attachmentBlobCache';
import {
  deleteR2Object,
  fetchR2FileBlob,
  R2UploadProgressMeta,
  uploadBlobToR2
} from '../r2Storage';
import {
  clearAllExcelLogSearchIndexes,
  deleteExcelLogSearchIndex,
  indexExcelLogFromBuffer
} from '../../utils/excelLogSearchIndex';

export interface ExcelLogsDomainContext {
  getCurrentUser: () => UserProfile | null;
  notify: () => void;
}

function canUserWriteExcelLogForProject(
  activeUser: UserProfile | null,
  projectId: string
): boolean {
  const fbEmail = auth.currentUser?.email || activeUser?.email;
  if (isSuperAdminEmail(fbEmail)) return true;
  if (!activeUser || activeUser.status === 'disabled') return false;
  if (!canUserEdit(activeUser)) return false;
  if (activeUser.role === 'admin') return true;
  if (isStandaloneLogProjectId(projectId)) {
    return canAccessTab(activeUser, 'excel-logs-upload-center');
  }
  return (
    (canAccessTab(activeUser, 'excel-logs') ||
      canAccessTab(activeUser, 'excel-logs-upload-center')) &&
    canAccessProject(activeUser, projectId)
  );
}

function clampAnalysisSummaryJson(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 49500) return trimmed;
  try {
    const parsed = JSON.parse(trimmed) as { sheets?: unknown[] } & Record<string, unknown>;
    if (Array.isArray(parsed.sheets)) {
      const compact = { ...parsed, sheets: parsed.sheets.slice(0, 60) };
      const serialized = JSON.stringify(compact);
      if (serialized.length <= 49500) return serialized;
      const minimal = { ...parsed, sheets: [] };
      const minimalStr = JSON.stringify(minimal);
      if (minimalStr.length <= 49500) return minimalStr;
    }
  } catch {
    // ignore malformed JSON
  }
  return undefined;
}

const EMPTY_SHARED_EXCEL_LOGS: SharedExcelLogFile[] = [];

export function getSharedExcelLogs(): SharedExcelLogFile[] {
  const parsed = safeStorage.getJson<SharedExcelLogFile[]>(
    STORAGE_KEYS.EXCEL_LOGS,
    EMPTY_SHARED_EXCEL_LOGS
  );
  return Array.isArray(parsed) ? parsed : EMPTY_SHARED_EXCEL_LOGS;
}

export async function fetchSharedExcelLogsFromFirestore(
  ctx: ExcelLogsDomainContext
): Promise<SharedExcelLogFile[]> {
  const activeUser = ctx.getCurrentUser();
  if (!activeUser || !auth.currentUser) {
    return getSharedExcelLogs();
  }
  if (isFirestoreQuotaExhausted()) {
    return getSharedExcelLogs();
  }

  const isAdminActor =
    activeUser.role === 'admin' || isSuperAdminEmail(auth.currentUser.email || activeUser.email);
  const canAccessDashboardOrUpload =
    isAdminActor ||
    canAccessTab(activeUser, 'excel-logs-dashboard') ||
    canAccessTab(activeUser, 'excel-logs-upload-center');

  if (!isAdminActor && !canAccessTab(activeUser, 'excel-logs') && !canAccessDashboardOrUpload) {
    return [];
  }

  const allProjAccess = hasAllProjectsAccess(activeUser);
  const assigned = normalizeAssignedProjectsList(activeUser.assignedProjects);
  const docsById = new Map<string, SharedExcelLogFile>();

  try {
    if (allProjAccess) {
      const snap = await getDocs(query(collection(db, 'excelLogs'), limit(200)));
      snap.docs.forEach((d) => {
        docsById.set(d.id, { ...(d.data() as SharedExcelLogFile), id: d.id });
      });
    } else {
      if (assigned.length > 0) {
        const batches = chunkArray(assigned, 30);
        for (const batchIds of batches) {
          const snap = await getDocs(
            query(collection(db, 'excelLogs'), where('projectId', 'in', batchIds), limit(200))
          );
          snap.docs.forEach((d) => {
            docsById.set(d.id, { ...(d.data() as SharedExcelLogFile), id: d.id });
          });
        }
      }
      if (canAccessDashboardOrUpload) {
        try {
          const standaloneSnap = await getDocs(
            query(
              collection(db, 'excelLogs'),
              where('projectId', '>=', STANDALONE_LOG_PROJECT_PREFIX),
              where('projectId', '<=', `${STANDALONE_LOG_PROJECT_PREFIX}~`),
              limit(100)
            )
          );
          standaloneSnap.docs.forEach((d) => {
            docsById.set(d.id, { ...(d.data() as SharedExcelLogFile), id: d.id });
          });
        } catch {
          // Non-fatal if user rules don't permit standalone query yet
        }
      }
    }
  } catch (error) {
    const code = getFirestoreErrorCode(error);
    if (code === 'resource-exhausted') {
      markFirestoreQuotaExhausted();
      return getSharedExcelLogs();
    }
    if (code === 'permission-denied') {
      return getSharedExcelLogs();
    }
    handleFirestoreError(error, OperationType.LIST, 'excelLogs');
  }

  const docs = Array.from(docsById.values());

  docs.sort((a, b) =>
    (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
  );
  safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, docs);
  ctx.notify();
  return docs;
}

export async function uploadSharedExcelLog(
  payload: {
    id: string;
    projectId: string;
    projectName: string;
    fileName: string;
    buffer: ArrayBuffer;
    file?: File;
    sourceLabel?: string;
    analysisSummaryJson?: string;
    sheetOverridesJson?: string;
    excludedSheetIndices?: number[];
    replaceLogId?: string;
    onProgress?: (progress: R2UploadProgressMeta) => void;
    signal?: AbortSignal;
  },
  ctx: ExcelLogsDomainContext
): Promise<SharedExcelLogFile> {
  assertFirestoreWriteAvailable();

  const firebaseUser = auth.currentUser;
  if (!firebaseUser) {
    throw new Error('يجب تسجيل الدخول أولاً لرفع وحفظ شيتات اللوج سحابياً.');
  }

  const totalBytes = payload.file ? payload.file.size : payload.buffer.byteLength;
  if (totalBytes <= 0 || totalBytes > MAX_PDF_FILE_SIZE_BYTES) {
    throw new Error('حجم ملف Excel يتجاوز الحد الأقصى المسموح للمزامنة السحابية (50 ميجابايت).');
  }

  const activeUser = ctx.getCurrentUser();
  const safeProjectId = payload.projectId
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);

  if (!canUserWriteExcelLogForProject(activeUser, safeProjectId)) {
    throw new Error('ليس لديك صلاحية رفع أو تحديث شيت اللوج لهذا المشروع.');
  }

  const isAdminActor =
    activeUser?.role === 'admin' || isSuperAdminEmail(firebaseUser.email || activeUser?.email);
  const uploaderRole: UserRole = isAdminActor ? 'admin' : 'site';
  const nowIso = new Date().toISOString();

  const targetIdRaw = payload.replaceLogId || payload.id;
  const safeId = targetIdRaw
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
    data: payload.file || payload.buffer,
    onProgress: payload.onProgress
      ? (loadedBytes, total, percent, meta) => {
          payload.onProgress?.(
            meta || {
              loadedBytes,
              totalBytes: total,
              percent
            }
          );
        }
      : undefined,
    signal: payload.signal
  });

  const safeOverridesJson =
    payload.sheetOverridesJson && payload.sheetOverridesJson.length <= 30000
      ? payload.sheetOverridesJson
      : undefined;
  const safeExcluded = Array.isArray(payload.excludedSheetIndices)
    ? payload.excludedSheetIndices.filter((n) => Number.isInteger(n) && n >= 0).slice(0, 200)
    : [];
  const safeAnalysisSummaryJson = clampAnalysisSummaryJson(payload.analysisSummaryJson);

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
    sheetOverridesJson: safeOverridesJson ?? '{}',
    excludedSheetIndices: safeExcluded,
    analysisSummaryJson: safeAnalysisSummaryJson,
    createdAt: previousRecord?.createdAt || nowIso,
    updatedAt: nowIso
  });

  try {
    await setDoc(doc(db, 'excelLogs', safeId), record);
  } catch (error) {
    await deleteR2Object(uploadRes.key).catch(() => false);
    handleFirestoreError(
      error,
      previousRecord ? OperationType.UPDATE : OperationType.CREATE,
      `excelLogs/${safeId}`
    );
  }

  // Clean up previous R2 object if replacing an existing log with a new R2 key
  if (previousRecord?.r2Key && previousRecord.r2Key !== uploadRes.key) {
    void deleteR2Object(previousRecord.r2Key).catch(() => false);
  }

  // Clean up legacy Firestore chunks if replacing an older chunked log
  if (previousRecord && previousRecord.chunkCount > 0) {
    void (async () => {
      try {
        const snap = await getDocs(collection(db, 'excelLogs', safeId, 'chunks'));
        const chunkIds = snap.docs.map((d) => d.id);
        for (let i = 0; i < chunkIds.length; i += 400) {
          const batch = writeBatch(db);
          chunkIds.slice(i, i + 400).forEach((chunkId) => {
            batch.delete(doc(db, 'excelLogs', safeId, 'chunks', chunkId));
          });
          await batch.commit();
        }
      } catch {
        // non-fatal legacy cleanup
      }
    })();
  }

  const nextList = [record, ...existingLogs.filter((item) => item.id !== record.id)];
  nextList.sort((a, b) =>
    (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
  );
  safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, nextList);

  const cacheKey = `excellog-${record.id}-${record.updatedAt || record.createdAt}`;
  void deleteCachedAttachmentBlobsByPrefix(`excellog-${record.id}-`).then(() =>
    putCachedAttachmentBlob(cacheKey, new Blob([payload.buffer], { type: excelMime }))
  );
  void indexExcelLogFromBuffer(record, payload.buffer);

  ctx.notify();
  return record;
}

export async function fetchSharedExcelLogBuffer(log: SharedExcelLogFile): Promise<ArrayBuffer> {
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

export async function downloadSharedExcelLogFile(log: SharedExcelLogFile): Promise<void> {
  const buffer = await fetchSharedExcelLogBuffer(log);
  const excelMime = getExcelMimeType(log.fileName || 'log.xlsx');
  const blob = new Blob([buffer], { type: excelMime });
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = log.fileName || 'log.xlsx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

export async function updateSharedExcelLogMeta(
  logId: string,
  sheetOverrides: Record<string | number, unknown>,
  excludedSheetIndices: number[],
  ctx: ExcelLogsDomainContext,
  analysisSummaryJson?: string
): Promise<boolean> {
  const logs = getSharedExcelLogs();
  const target = logs.find((item) => item.id === logId);
  if (!target) return false;

  const activeUser = ctx.getCurrentUser();
  if (!canUserWriteExcelLogForProject(activeUser, target.projectId)) {
    return false;
  }

  const serializedOverrides = JSON.stringify(sheetOverrides || {});
  if (serializedOverrides.length > 30000) return false;
  const safeExcluded = (excludedSheetIndices || [])
    .filter((n) => Number.isInteger(n) && n >= 0)
    .slice(0, 200);
  const safeAnalysisSummaryJson = clampAnalysisSummaryJson(analysisSummaryJson);
  const updatedAt = new Date().toISOString();

  if (isFirestoreQuotaExhausted()) {
    return false;
  }

  const patch: Record<string, unknown> = {
    sheetOverridesJson: serializedOverrides,
    excludedSheetIndices: safeExcluded,
    updatedAt
  };
  if (safeAnalysisSummaryJson !== undefined) {
    patch.analysisSummaryJson = safeAnalysisSummaryJson;
  }

  try {
    await updateDoc(doc(db, 'excelLogs', logId), patch);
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
          ...(safeAnalysisSummaryJson !== undefined
            ? { analysisSummaryJson: safeAnalysisSummaryJson }
            : {}),
          updatedAt
        }
      : item
  );
  safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, updatedLogs);
  ctx.notify();
  return true;
}

export async function updateStandaloneExcelLogProjectInfo(
  logId: string,
  projectName: string,
  sourceLabel: string | undefined,
  ctx: ExcelLogsDomainContext
): Promise<boolean> {
  const logs = getSharedExcelLogs();
  const target = logs.find((item) => item.id === logId);
  if (!target) return false;

  const activeUser = ctx.getCurrentUser();
  if (!canUserWriteExcelLogForProject(activeUser, target.projectId)) {
    throw new Error('ليس لديك صلاحية تعديل بيانات هذا المشروع.');
  }

  assertFirestoreWriteAvailable();

  const cleanName = projectName.trim().slice(0, 200);
  if (!cleanName) {
    throw new Error('يرجى إدخال اسم المشروع.');
  }
  const cleanCode = (sourceLabel || '').trim().slice(0, 200);
  const updatedAt = new Date().toISOString();

  const patch: Record<string, unknown> = {
    projectName: cleanName,
    sourceLabel: cleanCode || null,
    updatedAt
  };

  try {
    await updateDoc(doc(db, 'excelLogs', logId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `excelLogs/${logId}`);
  }

  const updatedLogs = logs.map((item) =>
    item.id === logId
      ? {
          ...item,
          projectName: cleanName,
          sourceLabel: cleanCode || undefined,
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
  const targetLog = logs.find((item) => item.id === logId);
  const activeUser = ctx.getCurrentUser();
  const isAdminActor =
    activeUser?.role === 'admin' || isSuperAdminEmail(auth.currentUser?.email || activeUser?.email);

  const canDelete =
    isAdminActor ||
    (targetLog ? canUserWriteExcelLogForProject(activeUser, targetLog.projectId) : false);

  if (!canDelete) {
    throw new Error('ليس لديك صلاحية حذف شيت اللوج من قاعدة البيانات.');
  }

  assertFirestoreWriteAvailable();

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
  void deleteExcelLogSearchIndex(logId);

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
  void clearAllExcelLogSearchIndexes();

  safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, []);
  ctx.notify();
  return logDocs.length;
}
