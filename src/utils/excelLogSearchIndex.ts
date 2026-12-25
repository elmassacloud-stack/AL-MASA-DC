import { SharedExcelLogFile, SubmittalStatusCode } from '../types';
import {
  analyzeWorkbook,
  parseDriveExcelWorkbook,
  ParsedWorkbookData,
  SheetOverrideConfig
} from './driveLogParser';
import { isStandaloneLogProjectId } from './excelLogAnalytics';

export interface IndexedExcelLogRow {
  sheetIndex: number;
  sheetName: string;
  rowIndex: number;
  code: string;
  baseCode: string;
  description: string;
  discipline: string;
  rev: string;
  revisionHistoryCount: number;
  statusCode: SubmittalStatusCode | 'OTHER';
  statusRaw: string;
  submissionDate: string;
  replyDate: string;
  location: string;
  remarks: string;
}

export interface IndexedExcelLogWorkbook {
  logId: string;
  versionKey: string;
  projectId: string;
  projectName: string;
  isStandalone: boolean;
  fileName: string;
  sourceLabel?: string;
  sheetsCount: number;
  totalRows: number;
  indexedAt: string;
  rows: IndexedExcelLogRow[];
}

export interface ExcelLogIndexSyncProgress {
  total: number;
  completed: number;
  failed: number;
  currentFileName?: string;
  isSyncing: boolean;
}

const DB_NAME = 'dc_excel_log_search_index_v1';
const DB_VERSION = 1;
const STORE_NAME = 'log_indexes';
const MAX_ROWS_PER_LOG = 25000;
const MAX_TEXT_LEN = 260;

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoryCache = new Map<string, IndexedExcelLogWorkbook>();
let memoryHydrated = false;
const listeners = new Set<() => void>();
const inFlightLogKeys = new Map<string, Promise<IndexedExcelLogWorkbook | null>>();

function notifyIndexListeners(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeExcelLogSearchIndex(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getExcelLogVersionKey(log: SharedExcelLogFile): string {
  return `${log.updatedAt || log.createdAt || ''}|${log.r2Key || ''}|${log.fileSizeBytes || 0}`;
}

function truncateText(val?: string | null, maxLen = MAX_TEXT_LEN): string {
  if (!val) return '';
  const cleaned = String(val).replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function parseSheetOverridesSafely(raw?: string): Record<number, SheetOverrideConfig> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, SheetOverrideConfig>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<number, SheetOverrideConfig> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && idx >= 0 && v && typeof v === 'object') {
        out[idx] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function openIndexDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'logId' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

async function putIndexedWorkbook(record: IndexedExcelLogWorkbook): Promise<void> {
  memoryCache.set(record.logId, record);
  const db = await openIndexDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  notifyIndexListeners();
}

export async function deleteExcelLogSearchIndex(logId: string): Promise<void> {
  if (!logId) return;
  const existed = memoryCache.delete(logId);
  const db = await openIndexDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(logId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  if (existed) notifyIndexListeners();
}

export async function clearAllExcelLogSearchIndexes(): Promise<void> {
  memoryCache.clear();
  const db = await openIndexDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  notifyIndexListeners();
}

export function getInMemoryExcelLogSearchIndexes(): Map<string, IndexedExcelLogWorkbook> {
  return new Map(memoryCache);
}

export async function loadAllCachedExcelLogIndexes(): Promise<Map<string, IndexedExcelLogWorkbook>> {
  if (memoryHydrated) {
    return new Map(memoryCache);
  }
  const db = await openIndexDb();
  if (db) {
    const records = await new Promise<IndexedExcelLogWorkbook[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const list = Array.isArray(req.result) ? (req.result as IndexedExcelLogWorkbook[]) : [];
          resolve(list);
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const rec of records) {
      if (rec && typeof rec.logId === 'string' && Array.isArray(rec.rows)) {
        if (!memoryCache.has(rec.logId)) {
          memoryCache.set(rec.logId, rec);
        }
      }
    }
  }
  memoryHydrated = true;
  return new Map(memoryCache);
}

export async function pruneStaleExcelLogIndexes(validLogIds: Set<string>): Promise<void> {
  if (!memoryHydrated) {
    await loadAllCachedExcelLogIndexes();
  }
  const staleIds: string[] = [];
  for (const logId of memoryCache.keys()) {
    if (!validLogIds.has(logId)) {
      staleIds.push(logId);
    }
  }
  if (staleIds.length === 0) return;

  staleIds.forEach((id) => memoryCache.delete(id));
  const db = await openIndexDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        staleIds.forEach((id) => store.delete(id));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  notifyIndexListeners();
}

/**
 * Extracts a compact, searchable row index from an already-parsed Excel workbook.
 */
export function buildSearchIndexFromParsedWorkbook(
  log: SharedExcelLogFile,
  workbook: ParsedWorkbookData,
  overrides?: Record<number, SheetOverrideConfig>,
  excludedSheetIndices?: number[]
): IndexedExcelLogWorkbook {
  const effectiveOverrides = overrides ?? parseSheetOverridesSafely(log.sheetOverridesJson);
  const effectiveExcluded = excludedSheetIndices ?? log.excludedSheetIndices ?? [];
  const analyzed = analyzeWorkbook(workbook, effectiveOverrides, effectiveExcluded);

  const rows: IndexedExcelLogRow[] = [];
  for (const sheet of analyzed.sheets) {
    const sourceRows = sheet.rows.length > 0 ? sheet.rows : sheet.allRows;
    for (const row of sourceRows) {
      if (rows.length >= MAX_ROWS_PER_LOG) break;
      const code = truncateText(row.submittalNumber || row.lastCode || row.baseCode, 100);
      const description = truncateText(row.description, MAX_TEXT_LEN);
      const remarks = truncateText(row.remarks, 180);
      if (!code && !description && !remarks) continue;

      rows.push({
        sheetIndex: sheet.sheetIndex,
        sheetName: truncateText(sheet.sheetName, 90),
        rowIndex: row.rowIndex,
        code,
        baseCode: truncateText(row.baseCode || code, 100),
        description,
        discipline: truncateText(row.discipline, 60),
        rev: truncateText(row.rev, 24),
        revisionHistoryCount: row.revisionHistoryCount || 1,
        statusCode: row.statusCode || 'OTHER',
        statusRaw: truncateText(row.statusRaw, 40),
        submissionDate: truncateText(row.submissionDate, 32),
        replyDate: truncateText(row.replyDate, 32),
        location: truncateText(row.location, 100),
        remarks
      });
    }
    if (rows.length >= MAX_ROWS_PER_LOG) break;
  }

  return {
    logId: log.id,
    versionKey: getExcelLogVersionKey(log),
    projectId: log.projectId,
    projectName: truncateText(log.projectName, 160),
    isStandalone: isStandaloneLogProjectId(log.projectId),
    fileName: truncateText(log.fileName, 200),
    sourceLabel: log.sourceLabel ? truncateText(log.sourceLabel, 120) : undefined,
    sheetsCount: analyzed.sheets.length,
    totalRows: rows.length,
    indexedAt: new Date().toISOString(),
    rows
  };
}

export async function saveSearchIndexFromParsedWorkbook(
  log: SharedExcelLogFile,
  workbook: ParsedWorkbookData,
  overrides?: Record<number, SheetOverrideConfig>,
  excludedSheetIndices?: number[]
): Promise<IndexedExcelLogWorkbook> {
  const indexRecord = buildSearchIndexFromParsedWorkbook(
    log,
    workbook,
    overrides,
    excludedSheetIndices
  );
  await putIndexedWorkbook(indexRecord);
  return indexRecord;
}

export async function indexExcelLogFromBuffer(
  log: SharedExcelLogFile,
  buffer: ArrayBuffer
): Promise<IndexedExcelLogWorkbook | null> {
  try {
    const workbook = await parseDriveExcelWorkbook(buffer, log.fileName || 'log.xlsx');
    return await saveSearchIndexFromParsedWorkbook(log, workbook);
  } catch {
    return null;
  }
}

export async function indexSingleSharedExcelLog(
  log: SharedExcelLogFile,
  fetchBufferFn: (target: SharedExcelLogFile) => Promise<ArrayBuffer>,
  forceRefresh = false
): Promise<IndexedExcelLogWorkbook | null> {
  const versionKey = getExcelLogVersionKey(log);
  const existing = memoryCache.get(log.id);
  if (!forceRefresh && existing && existing.versionKey === versionKey) {
    return existing;
  }

  const jobKey = `${log.id}::${versionKey}`;
  const inFlight = inFlightLogKeys.get(jobKey);
  if (inFlight) return inFlight;

  const task = (async () => {
    try {
      const buffer = await fetchBufferFn(log);
      return await indexExcelLogFromBuffer(log, buffer);
    } catch {
      return null;
    } finally {
      inFlightLogKeys.delete(jobKey);
    }
  })();

  inFlightLogKeys.set(jobKey, task);
  return task;
}

/**
 * Ensures all accessible shared Excel logs have up-to-date local row search indexes.
 * Uses controlled concurrency (2 workbooks at a time) so UI stays smooth and results appear progressively.
 */
export async function syncExcelLogSearchIndexes(
  logs: SharedExcelLogFile[],
  fetchBufferFn: (target: SharedExcelLogFile) => Promise<ArrayBuffer>,
  options?: {
    forceRefresh?: boolean;
    concurrency?: number;
    signal?: AbortSignal;
    onProgress?: (progress: ExcelLogIndexSyncProgress) => void;
  }
): Promise<void> {
  await loadAllCachedExcelLogIndexes();

  // Keep only the latest log per projectId if multiple exist, or index all unique log IDs
  const uniqueLogs: SharedExcelLogFile[] = [];
  const seenIds = new Set<string>();
  for (const log of logs) {
    if (!log?.id || seenIds.has(log.id)) continue;
    seenIds.add(log.id);
    uniqueLogs.push(log);
  }

  // Sync metadata changes (like renamed standalone project) without re-downloading
  for (const log of uniqueLogs) {
    const cached = memoryCache.get(log.id);
    if (
      cached &&
      cached.versionKey === getExcelLogVersionKey(log) &&
      (cached.projectName !== log.projectName || cached.sourceLabel !== log.sourceLabel)
    ) {
      await putIndexedWorkbook({
        ...cached,
        projectName: truncateText(log.projectName, 160),
        sourceLabel: log.sourceLabel ? truncateText(log.sourceLabel, 120) : undefined
      });
    }
  }

  const pendingLogs = options?.forceRefresh
    ? uniqueLogs
    : uniqueLogs.filter((log) => {
        const cached = memoryCache.get(log.id);
        return !cached || cached.versionKey !== getExcelLogVersionKey(log);
      });

  if (pendingLogs.length === 0) {
    options?.onProgress?.({
      total: uniqueLogs.length,
      completed: uniqueLogs.length,
      failed: 0,
      isSyncing: false
    });
    return;
  }

  const total = pendingLogs.length;
  let completed = 0;
  let failed = 0;
  const concurrency = Math.max(1, Math.min(3, options?.concurrency ?? 2));
  let cursor = 0;

  options?.onProgress?.({
    total,
    completed: 0,
    failed: 0,
    currentFileName: pendingLogs[0]?.fileName,
    isSyncing: true
  });

  const worker = async () => {
    while (cursor < pendingLogs.length) {
      if (options?.signal?.aborted) return;
      const idx = cursor++;
      const log = pendingLogs[idx];
      if (!log) return;

      options?.onProgress?.({
        total,
        completed,
        failed,
        currentFileName: log.fileName,
        isSyncing: true
      });

      const res = await indexSingleSharedExcelLog(log, fetchBufferFn, Boolean(options?.forceRefresh));
      if (!res) {
        failed += 1;
      }
      completed += 1;

      options?.onProgress?.({
        total,
        completed,
        failed,
        currentFileName: log.fileName,
        isSyncing: completed < total && !options?.signal?.aborted
      });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, pendingLogs.length) }, () => worker()));

  options?.onProgress?.({
    total,
    completed,
    failed,
    isSyncing: false
  });
}
