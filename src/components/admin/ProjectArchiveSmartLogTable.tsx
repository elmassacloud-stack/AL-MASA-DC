import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  FileSpreadsheet,
  FileText,
  FileWarning,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Upload,
  X
} from 'lucide-react';
import {
  ExcelLogAnalysisSummary,
  Project,
  SharedExcelLogFile,
  SubmittalStatusCode,
  UserProfile
} from '../../types';
import { dataService, formatFirestoreError } from '../../services/dataService';
import {
  isR2UploadAbortedError,
  ProjectArchiveFileItem,
  R2UploadProgressMeta,
  uploadProjectArchiveFile
} from '../../services/r2Storage';
import {
  analyzeWorkbook,
  ExtractedLogRow,
  LOG_CATEGORY_META,
  ParsedWorkbookData,
  parseDriveExcelWorkbook,
  SheetAnalytics,
  SheetOverrideConfig
} from '../../utils/driveLogParser';
import {
  loadAllStoredExcelFiles,
  saveStoredExcelFile,
  StoredProjectExcelFile
} from '../../utils/excelLogsStorage';
import { isExcelFile, isExcelFileName } from '../../utils/pdfUtils';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import {
  buildLinkedPdfFileName,
  getRowIncomingExpectation,
  IncomingExpectation,
  indexArchiveFilesForLogMatching,
  isIgnoredSystemFileName,
  matchLogRowToR2Files,
  RowR2MatchResult
} from '../../utils/archiveLogMatcher';
import { UploadProgressCard } from '../common/UploadProgressCard';
import { MobileFilterDrawer } from '../common/MobileFilterDrawer';

interface ProjectArchiveSmartLogTableProps {
  currentUser: UserProfile;
  project: Project;
  projectCode: string;
  canEdit: boolean;
  archiveFiles: ProjectArchiveFileItem[];
  onPreviewFile: (file: ProjectArchiveFileItem) => void;
  onArchiveFileUploaded: (file: ProjectArchiveFileItem) => void;
  onRefreshArchiveFiles: () => void;
}

interface SmartLogRowEntry {
  id: string;
  sheetIndex: number;
  sheetName: string;
  row: ExtractedLogRow;
  match: RowR2MatchResult;
  expectation: IncomingExpectation;
  isMissingIncoming: boolean;
}

interface PendingPdfUploadTarget {
  row: ExtractedLogRow;
  sheetName: string;
  targetFolder: string;
  code: string;
}

interface ActiveUploadState {
  label: string;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond?: number;
  etaSeconds?: number;
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const INITIAL_VISIBLE_ROWS = 80;

function parseSheetOverridesJson(raw?: string): Record<number, SheetOverrideConfig> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<number, SheetOverrideConfig> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const idx = Number(key);
      if (Number.isInteger(idx) && idx >= 0 && value && typeof value === 'object') {
        result[idx] = value as SheetOverrideConfig;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function buildAnalysisSummaryJson(
  workbook: ParsedWorkbookData,
  sheetOverrides: Record<number, SheetOverrideConfig>,
  excludedSheetIndices: number[]
): string {
  const analysis = analyzeWorkbook(workbook, sheetOverrides, excludedSheetIndices);
  const summary: ExcelLogAnalysisSummary = {
    sheetsCount: analysis.totals.sheetsCount,
    sheetNames: analysis.sheets.map((s) => s.sheetName),
    totalRows: analysis.totals.totalRows,
    totalRawRows: analysis.totals.totalRawRows,
    totalSupersededRevisions: analysis.totals.totalSupersededRevisions,
    approvedCount: analysis.totals.approvedCount,
    pendingCount: analysis.totals.pendingCount,
    rejectedCount: analysis.totals.rejectedCount,
    otherCount: analysis.totals.statusCounts.OTHER,
    approvalRate: analysis.totals.approvalRate,
    statusCounts: { ...analysis.totals.statusCounts },
    sheets: analysis.sheets.map((s) => ({
      sheetIndex: s.sheetIndex,
      sheetName: s.sheetName,
      totalRows: s.totalRows,
      rawRows: s.totalRawRows,
      supersededRevisions: s.supersededCount,
      approvedCount: s.approvedCount,
      pendingCount: s.pendingCount,
      rejectedCount: s.rejectedCount,
      otherCount: s.statusCounts.OTHER,
      approvalRate: s.approvalRate,
      lastCode: s.lastCode || '',
      statusCounts: { ...s.statusCounts }
    })),
    analyzedAt: new Date().toISOString()
  };
  return JSON.stringify(summary);
}

function formatArabicUpdatedAt(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(d);
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function resolveStatusDisplay(statusCode: SubmittalStatusCode | 'OTHER', statusRaw: string) {
  const rawTrim = (statusRaw || '').trim();
  const rawUpper = rawTrim.toUpperCase();

  if (statusCode === 'A') {
    return {
      codeLabel: 'A',
      subLabel: 'معتمد',
      badgeClass:
        'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
    };
  }
  if (statusCode === 'B') {
    return {
      codeLabel: 'B',
      subLabel: 'بملاحظات',
      badgeClass:
        'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800'
    };
  }
  if (statusCode === 'C') {
    const isRR = /R\s*&?\s*R|REVISE|RESUBMIT/i.test(rawUpper);
    return {
      codeLabel: isRR ? 'R&R (C)' : 'C',
      subLabel: 'إعادة تقديم',
      badgeClass:
        'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800'
    };
  }
  if (statusCode === 'D') {
    return {
      codeLabel: 'D',
      subLabel: 'مرفوض',
      badgeClass:
        'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
    };
  }
  if (statusCode === 'W') {
    return {
      codeLabel: 'Pending',
      subLabel: 'قيد المراجعة',
      badgeClass:
        'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800'
    };
  }
  if (statusCode === 'H') {
    return {
      codeLabel: 'H',
      subLabel: 'معلق',
      badgeClass:
        'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800'
    };
  }
  if (/R\s*&?\s*R|REVISE|RESUBMIT/i.test(rawUpper)) {
    return {
      codeLabel: 'R&R',
      subLabel: 'إعادة تقديم',
      badgeClass:
        'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800'
    };
  }
  if (/PEND|OPEN|WAIT|UNDER/i.test(rawUpper) || !rawTrim) {
    return {
      codeLabel: 'Pending',
      subLabel: rawTrim ? rawTrim : 'قيد الانتظار',
      badgeClass:
        'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800'
    };
  }
  return {
    codeLabel: rawTrim.slice(0, 18),
    subLabel: '',
    badgeClass:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
  };
}

export const ProjectArchiveSmartLogTable: React.FC<ProjectArchiveSmartLogTableProps> = ({
  currentUser,
  project,
  projectCode,
  canEdit,
  archiveFiles,
  onPreviewFile,
  onArchiveFileUploaded,
  onRefreshArchiveFiles
}) => {
  // Real-time Firestore cloud logs (shared source with "شيت اللوج")
  const [cloudLogs, setCloudLogs] = useState<SharedExcelLogFile[]>(() =>
    dataService.getSharedExcelLogs()
  );
  const [selectedLogId, setSelectedLogId] = useState<string>('');
  const [parsedWorkbook, setParsedWorkbook] = useState<ParsedWorkbookData | null>(null);
  const [loadedVersionKey, setLoadedVersionKey] = useState<string>('');
  const [hydratingLog, setHydratingLog] = useState<boolean>(true);
  const [logError, setLogError] = useState<string>('');

  // Table view controls
  const [activeSheetFilter, setActiveSheetFilter] = useState<'all' | number>('all');
  const [revisionMode, setRevisionMode] = useState<'latest' | 'all'>('latest');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'A' | 'B' | 'C' | 'W' | 'D' | 'H'>('ALL');
  const [attachmentFilter, setAttachmentFilter] = useState<'ALL' | 'LINKED' | 'MISSING' | 'WAITING'>('ALL');
  const [visibleCount, setVisibleCount] = useState<number>(INITIAL_VISIBLE_ROWS);

  // Quick PDF upload & Excel import states
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPdfTargetRef = useRef<PendingPdfUploadTarget | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [activeUpload, setActiveUpload] = useState<ActiveUploadState | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(
    null
  );

  const showNotice = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setNotice({ type, message });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6500);
    return () => window.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  // 1. Subscribe directly to dataService (Firestore real-time sync with "شيت اللوج")
  useEffect(() => {
    let active = true;
    const syncLogs = () => {
      if (!active) return;
      setCloudLogs(dataService.getSharedExcelLogs());
    };
    const unsubscribe = dataService.subscribe(syncLogs);

    (async () => {
      try {
        const fetched = await dataService.fetchSharedExcelLogsFromFirestore();
        if (active) {
          setCloudLogs(fetched);
        }
      } catch {
        // Silently keep cached logs if already available
      }
    })();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [currentUser.id]);

  // Filter logs strictly to this project ("تجربة"), newest updated first
  const projectLogs = useMemo(() => {
    return [...cloudLogs]
      .filter((log) => log.projectId === project.id)
      .sort((a, b) =>
        (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
      );
  }, [cloudLogs, project.id]);

  // Keep selectedLogId aligned with latest Firestore record
  const activeLog = useMemo(() => {
    if (projectLogs.length === 0) return null;
    if (selectedLogId) {
      const found = projectLogs.find((l) => l.id === selectedLogId);
      if (found) return found;
    }
    return projectLogs[0];
  }, [projectLogs, selectedLogId]);

  // 2. Hydrate active Excel workbook buffer (IndexedDB cache -> Cloudflare R2/Firestore chunks)
  useEffect(() => {
    let active = true;

    if (!activeLog) {
      setParsedWorkbook(null);
      setLoadedVersionKey('');
      setHydratingLog(false);
      setLogError('');
      return () => {
        active = false;
      };
    }

    const versionKey = `${activeLog.id}|${activeLog.updatedAt || activeLog.createdAt}|${activeLog.r2Key || ''}|${activeLog.fileName}|${activeLog.fileSizeBytes}`;
    if (versionKey === loadedVersionKey && parsedWorkbook) {
      setHydratingLog(false);
      return () => {
        active = false;
      };
    }

    const hydrate = async () => {
      setHydratingLog(true);
      setLogError('');
      try {
        const cachedList = await loadAllStoredExcelFiles();
        const cached = cachedList.find((item) => item.id === activeLog.id);
        const cacheMatches =
          Boolean(cached?.buffer) &&
          cached?.r2Key === activeLog.r2Key &&
          cached?.fileName === activeLog.fileName &&
          cached?.fileSize === activeLog.fileSizeBytes &&
          (!cached?.updatedAtIso ||
            cached.updatedAtIso === (activeLog.updatedAt || activeLog.createdAt));

        const buffer = cacheMatches
          ? cached!.buffer
          : await dataService.fetchSharedExcelLogBuffer(activeLog);

        if (!active) return;

        const workbook = await parseDriveExcelWorkbook(buffer, activeLog.fileName);
        if (!active) return;

        // Share cached buffer back into IndexedDB so both tabs benefit immediately
        if (!cacheMatches) {
          const updatedIso = activeLog.updatedAt || activeLog.createdAt;
          const cacheRecord: StoredProjectExcelFile = {
            id: activeLog.id,
            projectId: activeLog.projectId,
            fileName: activeLog.fileName,
            fileSize: activeLog.fileSizeBytes || buffer.byteLength,
            uploadedAt: formatArabicUpdatedAt(updatedIso),
            savedAtMs: Date.parse(updatedIso) || Date.now(),
            buffer,
            sheetOverrides: parseSheetOverridesJson(activeLog.sheetOverridesJson),
            excludedSheetIndices: Array.isArray(activeLog.excludedSheetIndices)
              ? activeLog.excludedSheetIndices
              : [],
            sourceLabel: activeLog.sourceLabel,
            uploadedBy: activeLog.uploadedBy,
            uploaderName: activeLog.uploaderName,
            isCloudSynced: true,
            updatedAtIso: updatedIso,
            r2Key: activeLog.r2Key
          };
          void saveStoredExcelFile(cacheRecord);
        }

        setParsedWorkbook(workbook);
        setLoadedVersionKey(versionKey);
      } catch (err) {
        if (!active) return;
        setLogError(
          formatFirestoreError(
            err,
            `تعذر قراءة ملف شيت اللوج «${activeLog.fileName}» من التخزين السحابي.`
          )
        );
      } finally {
        if (active) {
          setHydratingLog(false);
        }
      }
    };

    void hydrate();

    return () => {
      active = false;
    };
  }, [activeLog, loadedVersionKey, parsedWorkbook]);

  // 3. Analyze workbook with exact same overrides/exclusions stored in Firestore
  const sheetOverrides = useMemo(
    () => parseSheetOverridesJson(activeLog?.sheetOverridesJson),
    [activeLog?.sheetOverridesJson]
  );
  const excludedSheetIndices = useMemo(
    () => (Array.isArray(activeLog?.excludedSheetIndices) ? activeLog.excludedSheetIndices : []),
    [activeLog?.excludedSheetIndices]
  );

  const analyzedSheets: SheetAnalytics[] = useMemo(() => {
    if (!parsedWorkbook) return [];
    return analyzeWorkbook(parsedWorkbook, sheetOverrides, excludedSheetIndices).sheets;
  }, [parsedWorkbook, sheetOverrides, excludedSheetIndices]);

  // Reset sheet filter if selected sheet index no longer exists
  useEffect(() => {
    if (
      activeSheetFilter !== 'all' &&
      !analyzedSheets.some((s) => s.sheetIndex === activeSheetFilter)
    ) {
      setActiveSheetFilter('all');
    }
  }, [analyzedSheets, activeSheetFilter]);

  // 4. Pre-index Cloudflare R2 archive files (strictly 1_LOG/.../INCOMING, ignoring desktop.ini)
  const indexedArchiveFiles = useMemo(
    () => indexArchiveFilesForLogMatching(archiveFiles),
    [archiveFiles]
  );

  // Build unified smart rows with automatic R2 INCOMING PDF matching + status expectation
  const allSmartRows: SmartLogRowEntry[] = useMemo(() => {
    const entries: SmartLogRowEntry[] = [];
    for (const sheet of analyzedSheets) {
      if (activeSheetFilter !== 'all' && sheet.sheetIndex !== activeSheetFilter) {
        continue;
      }
      const sourceRows = revisionMode === 'all' ? sheet.allRows : sheet.latestRows;
      for (const row of sourceRows) {
        const match = matchLogRowToR2Files(row, sheet.sheetName, indexedArchiveFiles);
        const expectation = getRowIncomingExpectation(row.statusCode, row.statusRaw);
        const isMissingIncoming = expectation === 'expected' && !match.inFile;
        entries.push({
          id: `${sheet.sheetIndex}-${row.rowIndex}-${row.submittalNumber || row.baseCode}`,
          sheetIndex: sheet.sheetIndex,
          sheetName: sheet.sheetName,
          row,
          match,
          expectation,
          isMissingIncoming
        });
      }
    }
    return entries;
  }, [analyzedSheets, activeSheetFilter, revisionMode, indexedArchiveFiles]);

  // Stats across active scope (INCOMING-only phase)
  const linkStats = useMemo(() => {
    let total = allSmartRows.length;
    let inLinked = 0;
    let missingIncoming = 0;
    let waitingCount = 0;
    for (const entry of allSmartRows) {
      if (entry.expectation === 'waiting') {
        waitingCount += 1;
        continue;
      }
      if (entry.match.inFile) {
        inLinked += 1;
      } else if (entry.isMissingIncoming) {
        missingIncoming += 1;
      }
    }
    return { total, inLinked, missingIncoming, waitingCount };
  }, [allSmartRows]);

  // Apply search + status + linkage filters
  const filteredRows = useMemo(() => {
    const pq = prepareSmartSearchQuery(searchQuery);
    return allSmartRows.filter(({ sheetName, row, match, expectation, isMissingIncoming }) => {
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'W') {
          if (expectation !== 'waiting') return false;
        } else if (statusFilter === 'C') {
          const isRrOther =
            row.statusCode === 'OTHER' && /R\s*&?\s*R|REVISE|RESUBMIT/i.test(row.statusRaw);
          if (row.statusCode !== 'C' && !isRrOther) return false;
        } else if (row.statusCode !== statusFilter) {
          return false;
        }
      }

      if (attachmentFilter === 'LINKED' && (expectation === 'waiting' || !match.inFile)) {
        return false;
      }
      if (attachmentFilter === 'MISSING' && !isMissingIncoming) {
        return false;
      }
      if (attachmentFilter === 'WAITING' && expectation !== 'waiting') {
        return false;
      }

      if (pq.norm) {
        const matched = matchesSmartSearch(pq, [
          match.code,
          row.baseCode,
          row.description,
          row.discipline,
          row.location,
          row.statusRaw,
          row.statusCode,
          row.submissionDate,
          row.replyDate,
          row.rev,
          sheetName,
          match.inFile?.fileName
        ]);
        if (!matched) return false;
      }

      return true;
    });
  }, [allSmartRows, searchQuery, statusFilter, attachmentFilter]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_ROWS);
  }, [searchQuery, statusFilter, attachmentFilter, activeSheetFilter, revisionMode, activeLog?.id]);

  const displayedRows = useMemo(
    () => filteredRows.slice(0, visibleCount),
    [filteredRows, visibleCount]
  );

  // Trigger quick PDF upload strictly into the matching `1_LOG/.../INCOMING` folder
  const triggerQuickIncomingUpload = (entry: SmartLogRowEntry) => {
    if (!canEdit || activeUpload) return;
    pendingPdfTargetRef.current = {
      row: entry.row,
      sheetName: entry.sheetName,
      targetFolder: entry.match.inTargetFolder,
      code: entry.match.code || entry.row.baseCode || 'DOCUMENT'
    };
    pdfInputRef.current?.click();
  };

  const handleQuickPdfPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    const target = pendingPdfTargetRef.current;
    pendingPdfTargetRef.current = null;

    if (!picked || !target || !canEdit) return;

    if (isIgnoredSystemFileName(picked.name)) {
      showNotice('error', `تم تجاهل ملف النظام "${picked.name}". يرجى اختيار ملف PDF صالح.`);
      return;
    }
    if (picked.size <= 0) {
      showNotice('error', 'الملف المختار فارغ.');
      return;
    }
    if (picked.size > MAX_UPLOAD_BYTES) {
      showNotice('error', 'حجم الملف يتجاوز الحد الأقصى المسموح به (50 ميجابايت).');
      return;
    }

    const linkedName = buildLinkedPdfFileName(picked.name, target.row);
    const uploadFile =
      linkedName === picked.name
        ? picked
        : new File([picked], linkedName, {
            type: picked.type || 'application/pdf',
            lastModified: picked.lastModified
          });

    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setActiveUpload({
      label: `جاري رفع INCOMING للكود ${target.code} ← ${target.targetFolder}/${linkedName}`,
      loadedBytes: 0,
      totalBytes: uploadFile.size,
      percent: 0
    });

    try {
      const uploaded = await uploadProjectArchiveFile({
        projectCode,
        folderPath: target.targetFolder,
        file: uploadFile,
        signal: controller.signal,
        onProgress: (loadedBytes, totalBytes, percent, meta?: R2UploadProgressMeta) => {
          setActiveUpload({
            label: `جاري رفع INCOMING للكود ${target.code} ← ${target.targetFolder}/${linkedName}`,
            loadedBytes,
            totalBytes,
            percent,
            bytesPerSecond: meta?.bytesPerSecond,
            etaSeconds: meta?.etaSeconds
          });
        }
      });

      onArchiveFileUploaded(uploaded);
      showNotice(
        'success',
        `تم رفع وربط ملف INCOMING (${uploaded.fileName}) تلقائياً بالكود ${target.code} داخل ${target.targetFolder}.`
      );
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        showNotice('info', 'تم إلغاء رفع الملف وإعادة الحالة لوضعها الطبيعي.');
      } else {
        showNotice(
          'error',
          err instanceof Error && err.message ? err.message : 'تعذر رفع ملف PDF إلى Cloudflare R2.'
        );
      }
    } finally {
      uploadAbortRef.current = null;
      setActiveUpload(null);
    }
  };

  // Bidirectional Excel Import/Update (writes straight to shared "شيت اللوج" Firestore + R2!)
  const handleExcelLogPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canEdit) return;

    if (!isExcelFile(file) && !isExcelFileName(file.name)) {
      showNotice('error', 'يرجى اختيار ملف إكسيل صالح (.xlsx / .xls / .xlsm / .csv).');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      showNotice('error', 'حجم ملف الإكسيل يتجاوز الحد الأقصى المسموح به (50 ميجابايت).');
      return;
    }

    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setActiveUpload({
      label: `جاري تحديث شيت اللوج السحابي (${file.name})...`,
      loadedBytes: 0,
      totalBytes: file.size,
      percent: 0
    });

    try {
      const buffer = await file.arrayBuffer();
      const workbook = await parseDriveExcelWorkbook(buffer, file.name);
      if (workbook.sheets.length === 0) {
        showNotice('error', 'لم يتم العثور على شيتات صالحة داخل ملف الإكسيل.');
        return;
      }

      const replaceLogId = activeLog?.id;
      const newLogId = replaceLogId || `excel_log_${project.id}_${Date.now()}`;
      const analysisSummaryJson = buildAnalysisSummaryJson(workbook, {}, []);

      const savedRecord = await dataService.uploadSharedExcelLog({
        id: newLogId,
        projectId: project.id,
        projectName: project.name,
        fileName: file.name,
        buffer,
        file,
        sourceLabel: 'أرشيف المشروع — جدول اللوج الذكي',
        analysisSummaryJson,
        sheetOverridesJson: JSON.stringify({}),
        excludedSheetIndices: [],
        replaceLogId,
        signal: controller.signal,
        onProgress: (meta) => {
          setActiveUpload({
            label: `جاري حفظ شيت اللوج السحابي (${file.name})...`,
            loadedBytes: meta.loadedBytes,
            totalBytes: meta.totalBytes,
            percent: meta.percent,
            bytesPerSecond: meta.bytesPerSecond,
            etaSeconds: meta.etaSeconds
          });
        }
      });

      const updatedIso = savedRecord.updatedAt || savedRecord.createdAt;
      void saveStoredExcelFile({
        id: savedRecord.id,
        projectId: savedRecord.projectId,
        fileName: savedRecord.fileName,
        fileSize: savedRecord.fileSizeBytes || buffer.byteLength,
        uploadedAt: formatArabicUpdatedAt(updatedIso),
        savedAtMs: Date.parse(updatedIso) || Date.now(),
        buffer,
        sheetOverrides: {},
        excludedSheetIndices: [],
        sourceLabel: savedRecord.sourceLabel,
        uploadedBy: savedRecord.uploadedBy,
        uploaderName: savedRecord.uploaderName,
        isCloudSynced: true,
        updatedAtIso: updatedIso,
        r2Key: savedRecord.r2Key
      });

      setParsedWorkbook(workbook);
      setSelectedLogId(savedRecord.id);
      setLoadedVersionKey(
        `${savedRecord.id}|${updatedIso}|${savedRecord.r2Key || ''}|${savedRecord.fileName}|${savedRecord.fileSizeBytes}`
      );
      setCloudLogs(dataService.getSharedExcelLogs());
      showNotice(
        'success',
        `تم تحديث شيت اللوج «${file.name}» ومزامنته فوراً مع تبويب «شيت اللوج».`
      );
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        showNotice('info', 'تم إلغاء تحديث ملف الإكسيل.');
      } else {
        showNotice(
          'error',
          formatFirestoreError(err, 'تعذر حفظ شيت اللوج الجديد في السحابة.')
        );
      }
    } finally {
      uploadAbortRef.current = null;
      setActiveUpload(null);
    }
  };

  const hasActiveFilters =
    searchQuery.trim().length > 0 || statusFilter !== 'ALL' || attachmentFilter !== 'ALL';

  return (
    <div className="space-y-4">
      {/* Hidden inputs for quick PDF linking & bidirectional Excel import */}
      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleQuickPdfPicked}
        className="hidden"
      />
      <input
        ref={excelInputRef}
        type="file"
        accept=".xlsx,.xls,.xlsm,.csv"
        onChange={handleExcelLogPicked}
        className="hidden"
      />

      {/* Sync Source Bar + Compact KPI Strip (Frosted Glass Effect) */}
      <div className="relative overflow-hidden rounded-2xl border border-white/75 dark:border-white/12 bg-gradient-to-br from-white/55 via-white/35 to-sky-50/45 dark:from-slate-900/55 dark:via-slate-900/40 dark:to-slate-800/35 backdrop-blur-xl backdrop-saturate-150 p-4 shadow-[0_8px_32px_rgba(15,23,42,0.07),inset_0_1px_0_rgba(255,255,255,0.85),inset_0_-1px_0_rgba(255,255,255,0.35)] dark:shadow-[0_12px_36px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.12)] space-y-4">
        {/* Subtle Ambient Refraction Glows Behind Glass */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-14 -right-12 w-52 h-52 rounded-full bg-blue-400/20 dark:bg-blue-500/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 -left-12 w-56 h-56 rounded-full bg-emerald-400/20 dark:bg-emerald-500/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-64 h-24 rounded-full bg-cyan-300/12 dark:bg-cyan-400/8 blur-3xl"
        />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 dark:bg-emerald-500/20 border border-emerald-300/60 dark:border-emerald-400/25 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                  جدول اللوج الذكي (متزامن تلقائياً مع «شيت اللوج»)
                </h3>
                {activeLog && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/12 dark:bg-emerald-500/18 text-emerald-700 dark:text-emerald-300 border border-emerald-400/40 dark:border-emerald-400/25 backdrop-blur-md">
                    متصل بـ Firestore + R2
                  </span>
                )}
              </div>
              {activeLog ? (
                <p className="text-xs text-slate-600 dark:text-slate-300/85 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-100" dir="ltr">
                    {activeLog.fileName}
                  </span>
                  <span>•</span>
                  <span>آخر تحديث: {formatArabicUpdatedAt(activeLog.updatedAt || activeLog.createdAt)}</span>
                </p>
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-300/85 mt-0.5">
                  لا يوجد ملف إكسيل محفوظ لمشروع «{project.name}» في تبويب «شيت اللوج» حتى الآن.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {projectLogs.length > 1 && (
              <select
                value={activeLog?.id || ''}
                onChange={(e) => setSelectedLogId(e.target.value)}
                aria-label="اختيار ملف شيت اللوج"
                className="px-3 py-2 rounded-xl border border-white/75 dark:border-white/15 bg-white/50 dark:bg-slate-800/45 backdrop-blur-md text-xs font-bold text-slate-700 dark:text-slate-200 max-w-[220px] truncate shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
              >
                {projectLogs.map((log) => (
                  <option key={log.id} value={log.id}>
                    {log.fileName}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => {
                onRefreshArchiveFiles();
                void dataService.fetchSharedExcelLogsFromFirestore().then((list) => setCloudLogs(list));
              }}
              className="px-3 py-2 rounded-xl border border-white/80 dark:border-white/15 bg-white/55 dark:bg-slate-800/45 hover:bg-white/80 dark:hover:bg-slate-800/70 backdrop-blur-md text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all shadow-[0_2px_10px_rgba(15,23,42,0.05),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_4px_14px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)]"
              title="مزامنة شيت اللوج وملفات Cloudflare R2"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>مزامنة فورية</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={() => excelInputRef.current?.click()}
                disabled={Boolean(activeUpload)}
                className="px-3.5 py-2 rounded-xl bg-emerald-600/90 hover:bg-emerald-600 border border-emerald-300/40 backdrop-blur-md text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-[0_4px_16px_rgba(5,150,105,0.28),inset_0_1px_0_rgba(255,255,255,0.3)] cursor-pointer disabled:opacity-50 transition-all"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{activeLog ? 'تحديث شيت Excel' : 'استيراد شيت Excel'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Upload Progress Card */}
        {activeUpload && (
          <div className="relative z-10">
            <UploadProgressCard
              label={activeUpload.label}
              percent={activeUpload.percent}
              uploadedBytes={activeUpload.loadedBytes}
              totalBytes={activeUpload.totalBytes}
              bytesPerSecond={activeUpload.bytesPerSecond}
              etaSeconds={activeUpload.etaSeconds}
              canCancel
              onCancel={() => uploadAbortRef.current?.abort()}
            />
          </div>
        )}

        {/* Inline Notice */}
        {notice && (
          <div
            className={`relative z-10 px-3.5 py-2.5 rounded-xl border backdrop-blur-md text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 ${
              notice.type === 'success'
                ? 'bg-emerald-500/12 dark:bg-emerald-950/45 border-emerald-300/60 dark:border-emerald-700/60 text-emerald-800 dark:text-emerald-200'
                : notice.type === 'error'
                  ? 'bg-rose-500/12 dark:bg-rose-950/45 border-rose-300/60 dark:border-rose-700/60 text-rose-800 dark:text-rose-200'
                  : 'bg-blue-500/12 dark:bg-blue-950/45 border-blue-300/60 dark:border-blue-700/60 text-blue-800 dark:text-blue-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {notice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{notice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
              aria-label="إغلاق الإشعار"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Compact Metric Strip (Frosted Glass Tiles) */}
        {activeLog && parsedWorkbook && !hydratingLog && (
          <div className="relative z-10 grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <button
              type="button"
              onClick={() => setAttachmentFilter('ALL')}
              className={`p-3 rounded-xl border backdrop-blur-md text-right transition-all cursor-pointer ${
                attachmentFilter === 'ALL'
                  ? 'border-blue-300/80 dark:border-[#555A69] bg-blue-400/15 dark:bg-[#24262D] shadow-[0_4px_18px_rgba(37,99,235,0.12),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_6px_18px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)]'
                  : 'border-white/75 dark:border-white/12 bg-white/45 dark:bg-slate-800/35 hover:bg-white/65 dark:hover:bg-slate-800/55 shadow-[0_2px_12px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_4px_14px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.08)]'
              }`}
            >
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                إجمالي بنود اللوج
              </div>
              <div className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {linkStats.total.toLocaleString('en-US')}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setAttachmentFilter('LINKED')}
              className={`p-3 rounded-xl border backdrop-blur-md text-right transition-all cursor-pointer ${
                attachmentFilter === 'LINKED'
                  ? 'border-blue-400/80 dark:border-[#555A69] bg-blue-500/18 dark:bg-[#24262D] shadow-[0_4px_18px_rgba(37,99,235,0.16),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_6px_18px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.14)]'
                  : 'border-white/75 dark:border-white/12 bg-white/45 dark:bg-slate-800/35 hover:bg-white/65 dark:hover:bg-slate-800/55 shadow-[0_2px_12px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_4px_14px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.08)]'
              }`}
            >
              <div className="text-[11px] font-bold text-blue-700 dark:text-blue-400">
                مرفوعة في INCOMING
              </div>
              <div className="text-xl font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-300 mt-0.5">
                {linkStats.inLinked.toLocaleString('en-US')}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setAttachmentFilter('MISSING')}
              className={`p-3 rounded-xl border backdrop-blur-md text-right transition-all cursor-pointer ${
                attachmentFilter === 'MISSING'
                  ? 'border-rose-400/80 dark:border-[#555A69] bg-rose-500/16 dark:bg-[#24262D] shadow-[0_4px_18px_rgba(225,29,72,0.14),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_6px_18px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.14)]'
                  : 'border-white/75 dark:border-white/12 bg-white/45 dark:bg-slate-800/35 hover:bg-white/65 dark:hover:bg-slate-800/55 shadow-[0_2px_12px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_4px_14px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.08)]'
              }`}
            >
              <div className="text-[11px] font-bold text-rose-700 dark:text-rose-400">
                نواقص INCOMING (A/B/C/D)
              </div>
              <div className="text-xl font-extrabold font-mono tabular-nums text-rose-700 dark:text-rose-300 mt-0.5">
                {linkStats.missingIncoming.toLocaleString('en-US')}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setAttachmentFilter('WAITING')}
              className={`p-3 rounded-xl border backdrop-blur-md text-right transition-all cursor-pointer ${
                attachmentFilter === 'WAITING'
                  ? 'border-violet-400/80 dark:border-[#555A69] bg-violet-500/16 dark:bg-[#24262D] shadow-[0_4px_18px_rgba(124,58,237,0.14),inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[0_6px_18px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.14)]'
                  : 'border-white/75 dark:border-white/12 bg-white/45 dark:bg-slate-800/35 hover:bg-white/65 dark:hover:bg-slate-800/55 shadow-[0_2px_12px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_4px_14px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.08)]'
              }`}
            >
              <div className="text-[11px] font-bold text-violet-700 dark:text-violet-400">
                قيد الانتظار (W)
              </div>
              <div className="text-xl font-extrabold font-mono tabular-nums text-violet-700 dark:text-violet-300 mt-0.5">
                {linkStats.waitingCount.toLocaleString('en-US')}
              </div>
            </button>
          </div>
        )}
      </div>

      {/* Main Smart Log Table Card (Frosted Glass Effect) */}
      <div className="rounded-2xl border border-white/75 dark:border-white/12 bg-white/55 dark:bg-slate-900/50 backdrop-blur-xl backdrop-saturate-150 shadow-[0_8px_32px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_12px_36px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.1)] overflow-hidden">
        {hydratingLog ? (
          <div className="p-10 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
            <p className="text-xs sm:text-sm font-bold">
              جاري تحميل ومزامنة بيانات «شيت اللوج» وربطها بملفات Cloudflare R2...
            </p>
          </div>
        ) : logError ? (
          <div className="p-10 text-center space-y-3">
            <AlertCircle className="w-9 h-9 text-rose-500 mx-auto" />
            <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{logError}</p>
            <button
              type="button"
              onClick={() => setLoadedVersionKey('')}
              className="px-4 py-2 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold cursor-pointer"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : !activeLog || !parsedWorkbook ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
              <FileSpreadsheet className="w-7 h-7" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h4 className="text-sm sm:text-base font-extrabold text-slate-800 dark:text-slate-100">
                لم يتم رفع شيت لوج لمشروع «{project.name}» بعد
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                قم برفع ملف Excel من هنا أو من تبويب «شيت اللوج»، وسيظهر فوراً في كلا المكانين مع ربط تلقائي لكل كود بملفات PDF على Cloudflare R2.
              </p>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => excelInputRef.current?.click()}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>استيراد شيت Excel الآن</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Sheet Selector Tabs + Filters */}
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
              {/* Internal Excel Sheets Bar */}
              {analyzedSheets.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveSheetFilter('all')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        activeSheetFilter === 'all'
                          ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>كل الشيتات ({analyzedSheets.length})</span>
                    </button>

                    {analyzedSheets.map((sheet) => {
                      const rowCount =
                        revisionMode === 'all' ? sheet.allRows.length : sheet.latestRows.length;
                      const isActive = activeSheetFilter === sheet.sheetIndex;
                      return (
                        <button
                          key={sheet.sheetIndex}
                          type="button"
                          onClick={() => setActiveSheetFilter(sheet.sheetIndex)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                          }`}
                        >
                          <span className="truncate max-w-[160px]">{sheet.sheetName}</span>
                          <span
                            className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono tabular-nums ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {rowCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Latest vs All Revisions */}
                  <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setRevisionMode('latest')}
                      className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                        revisionMode === 'latest'
                          ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      آخر إصدار فقط
                    </button>
                    <button
                      type="button"
                      onClick={() => setRevisionMode('all')}
                      className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                        revisionMode === 'all'
                          ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      كل الإصدارات
                    </button>
                  </div>
                </div>
              )}

              {/* Search + Status Filter + Linkage Filter */}
              <MobileFilterDrawer
                activeCount={
                  (searchQuery.trim() ? 1 : 0) +
                  (statusFilter !== 'ALL' ? 1 : 0) +
                  (attachmentFilter !== 'ALL' ? 1 : 0)
                }
                label="تصفية وبحث بنود اللوج"
                onReset={() => {
                  setSearchQuery('');
                  setStatusFilter('ALL');
                  setAttachmentFilter('ALL');
                }}
              >
                <div className="flex flex-col lg:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ابحث بالكود (مثل SD_STR_0009 أو IR_ARCH_0001)، التوصيف، التخصص، أو التاريخ..."
                      className="w-full pr-10 pl-9 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F5B301]/60/30 focus:border-blue-500"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="مسح البحث"
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {/* Quick Missing INCOMING Filter */}
                    <button
                      type="button"
                      onClick={() =>
                        setAttachmentFilter((prev) => (prev === 'MISSING' ? 'ALL' : 'MISSING'))
                      }
                      className={`px-3 py-2 rounded-xl border text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        attachmentFilter === 'MISSING'
                          ? 'bg-rose-600 border-rose-600 text-white shadow-xs'
                          : 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70'
                      }`}
                    >
                      <FileWarning className="w-3.5 h-3.5 shrink-0" />
                      <span>نواقص INCOMING</span>
                      <span
                        className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono tabular-nums ${
                          attachmentFilter === 'MISSING'
                            ? 'bg-white/25 text-white'
                            : 'bg-rose-200/70 dark:bg-rose-900/70 text-rose-800 dark:text-rose-200'
                        }`}
                      >
                        {linkStats.missingIncoming.toLocaleString('en-US')}
                      </span>
                    </button>

                    {/* Status Filter */}
                    <div className="inline-flex items-center max-w-full overflow-x-auto no-scrollbar rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-0.5">
                      {(
                        [
                          { id: 'ALL', label: 'كل الحالات' },
                          { id: 'A', label: 'A' },
                          { id: 'B', label: 'B' },
                          { id: 'C', label: 'C / R&R' },
                          { id: 'W', label: 'W' },
                          { id: 'D', label: 'D' }
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setStatusFilter(opt.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                            statusFilter === opt.id
                              ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setStatusFilter('ALL');
                          setAttachmentFilter('ALL');
                        }}
                        className="px-2.5 py-2 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                      >
                        مسح الفلاتر
                      </button>
                    )}
                  </div>
                </div>
              </MobileFilterDrawer>
            </div>

            {/* Table Body */}
            {filteredRows.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <FileText className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  لا توجد بنود مطابقة للفلاتر الحالية
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  جرّب تعديل نص البحث أو إلغاء الفلاتر لعرض جميع صفوف شيت اللوج.
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-right border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 text-[11px] font-extrabold text-slate-500 dark:text-slate-400">
                        <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                        <th className="py-3 px-4">التوصيف</th>
                        <th className="py-3 px-3 whitespace-nowrap">تاريخ التقديم</th>
                        <th className="py-3 px-3 whitespace-nowrap">تاريخ الرد</th>
                        <th className="py-3 px-3 whitespace-nowrap">الحالة</th>
                        <th className="py-3 px-4 whitespace-nowrap text-left">
                          الملف المرفق (INCOMING)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
                      {displayedRows.map((entry) => {
                        const { row, match, sheetName, expectation, isMissingIncoming } = entry;
                        const statusMeta = resolveStatusDisplay(row.statusCode, row.statusRaw);
                        const catMeta = LOG_CATEGORY_META[row.docType] || LOG_CATEGORY_META.OTHER;

                        return (
                          <tr
                            key={entry.id}
                            className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            {/* Code */}
                            <td className="py-3 px-4 align-top whitespace-nowrap">
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="font-mono font-extrabold text-xs text-slate-900 dark:text-white"
                                    dir="ltr"
                                  >
                                    {match.code || '—'}
                                  </span>
                                  {row.rev && (
                                    <span
                                      className="px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800"
                                      dir="ltr"
                                    >
                                      R{row.rev.replace(/[^\d]/g, '') || row.rev}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1">
                                  <span
                                    className={`px-1.5 py-0.2 rounded-md text-[10px] font-bold border ${catMeta.badgeClass}`}
                                  >
                                    {catMeta.shortLabel}
                                  </span>
                                  {activeSheetFilter === 'all' && (
                                    <span className="px-1.5 py-0.2 rounded-md text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 truncate max-w-[110px]">
                                      {sheetName}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* Description */}
                            <td className="py-3 px-4 align-top max-w-[360px]">
                              <p className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 leading-relaxed line-clamp-2">
                                {row.description || '—'}
                              </p>
                              {(row.discipline || row.location) && (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                                  {[row.discipline, row.location].filter(Boolean).join(' • ')}
                                </p>
                              )}
                            </td>

                            {/* Submission Date */}
                            <td
                              className="py-3 px-3 align-top whitespace-nowrap font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300"
                              dir="ltr"
                            >
                              {row.submissionDate || '—'}
                            </td>

                            {/* Reply Date */}
                            <td
                              className="py-3 px-3 align-top whitespace-nowrap font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400"
                              dir="ltr"
                            >
                              {row.replyDate || '—'}
                            </td>

                            {/* Status */}
                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-extrabold ${statusMeta.badgeClass}`}
                                title={row.statusRaw || statusMeta.subLabel}
                              >
                                <span className="font-mono" dir="ltr">
                                  {statusMeta.codeLabel}
                                </span>
                                {statusMeta.subLabel && (
                                  <span className="font-semibold opacity-90">
                                    — {statusMeta.subLabel}
                                  </span>
                                )}
                              </span>
                            </td>

                            {/* R2 Linked Attachment (INCOMING ONLY) */}
                            <td className="py-3 px-4 align-top whitespace-nowrap">
                              <div className="flex flex-col items-end gap-1.5">
                                {expectation === 'waiting' ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-not-allowed"
                                      title="قيد الانتظار (W) — لم يرد بعد"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                      <span className="font-mono">IN</span>
                                    </button>
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-950/40 border border-violet-200/80 dark:border-violet-800/70 text-[10px] font-bold text-violet-800 dark:text-violet-300">
                                      <Clock className="w-3 h-3 shrink-0" />
                                      <span>قيد الانتظار (W) — لم يرد بعد</span>
                                    </span>
                                  </>
                                ) : match.inFile ? (
                                  <button
                                    type="button"
                                    onClick={() => onPreviewFile(match.inFile!)}
                                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white border border-[#F5B301]/70 hover:bg-[#F5B301] hover:text-[#0B0D11] dark:bg-[#1A1E26] dark:text-[#F1F5F9] dark:border-[#F5B301]/55 dark:hover:bg-[#F5B301] dark:hover:text-[#0B0D11] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
                                    title={`معاينة PDF (INCOMING): ${match.inFile.fileName}`}
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span className="font-mono">IN</span>
                                  </button>
                                ) : isMissingIncoming ? (
                                  <>
                                    {canEdit && (
                                      <button
                                        type="button"
                                        onClick={() => triggerQuickIncomingUpload(entry)}
                                        disabled={Boolean(activeUpload)}
                                        className="px-2.5 py-1.5 rounded-lg border border-dashed border-rose-300 dark:border-rose-700 bg-rose-50/80 dark:bg-rose-950/40 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:border-blue-400 text-rose-700 dark:text-rose-300 hover:text-blue-700 dark:hover:text-blue-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                                        title={`رفع PDF وربطه داخل ${match.inTargetFolder}`}
                                      >
                                        <Upload className="w-3.5 h-3.5" />
                                        <span>رفع IN</span>
                                      </button>
                                    )}
                                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-rose-600 dark:text-rose-400">
                                      <FileWarning className="w-3 h-3 shrink-0" />
                                      <span>ناقص في INCOMING</span>
                                    </span>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    disabled
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 text-xs font-bold inline-flex items-center gap-1.5 cursor-not-allowed"
                                    title="لا يوجد ملف INCOMING مطابق"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span className="font-mono">IN</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                  {displayedRows.map((entry) => {
                    const { row, match, sheetName, expectation, isMissingIncoming } = entry;
                    const statusMeta = resolveStatusDisplay(row.statusCode, row.statusRaw);

                    return (
                      <div key={entry.id} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="font-mono font-extrabold text-xs text-slate-900 dark:text-white"
                                dir="ltr"
                              >
                                {match.code || '—'}
                              </span>
                              {row.rev && (
                                <span
                                  className="px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300"
                                  dir="ltr"
                                >
                                  R{row.rev.replace(/[^\d]/g, '') || row.rev}
                                </span>
                              )}
                              <span className="text-[10px] font-semibold text-slate-400">
                                {sheetName}
                              </span>
                            </div>
                          </div>

                          <span
                            className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold shrink-0 ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.codeLabel}
                          </span>
                        </div>

                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-relaxed">
                          {row.description || '—'}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>
                            التقديم:{' '}
                            <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200" dir="ltr">
                              {row.submissionDate || '—'}
                            </strong>
                          </span>
                          <span>
                            الرد:{' '}
                            <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200" dir="ltr">
                              {row.replyDate || '—'}
                            </strong>
                          </span>
                        </div>

                        {expectation === 'waiting' ? (
                          <div className="space-y-2 pt-1">
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-[11px] font-bold text-violet-800 dark:text-violet-300">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>قيد الانتظار (W) — لم يرد بعد</span>
                            </div>
                            <button
                              type="button"
                              disabled
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-not-allowed"
                            >
                              <Eye className="w-4 h-4" />
                              <span className="font-mono">IN</span>
                            </button>
                          </div>
                        ) : match.inFile ? (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => onPreviewFile(match.inFile!)}
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 text-white border border-[#F5B301]/70 hover:bg-[#F5B301] hover:text-[#0B0D11] dark:bg-[#1A1E26] dark:text-[#F1F5F9] dark:border-[#F5B301]/55 dark:hover:bg-[#F5B301] dark:hover:text-[#0B0D11] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <Eye className="w-4 h-4" />
                              <span>معاينة IN</span>
                            </button>
                          </div>
                        ) : isMissingIncoming ? (
                          <div className="space-y-2 pt-1">
                            <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-rose-600 dark:text-rose-400">
                              <FileWarning className="w-3.5 h-3.5 shrink-0" />
                              <span>ناقص في INCOMING</span>
                            </div>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => triggerQuickIncomingUpload(entry)}
                                disabled={Boolean(activeUpload)}
                                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-dashed border-rose-300 dark:border-rose-700 bg-rose-50/80 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <Upload className="w-4 h-4" />
                                <span>رفع PDF إلى INCOMING</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="pt-1">
                            <button
                              type="button"
                              disabled
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-not-allowed"
                            >
                              <Eye className="w-4 h-4" />
                              <span className="font-mono">IN</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Pagination / Load More */}
                {filteredRows.length > visibleCount && (
                  <div className="p-4 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-900/60">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      عرض{' '}
                      <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {displayedRows.length}
                      </strong>{' '}
                      من أصل{' '}
                      <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {filteredRows.length}
                      </strong>{' '}
                      بند
                    </span>
                    <button
                      type="button"
                      onClick={() => setVisibleCount((prev) => prev + 100)}
                      className="px-4 py-2 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold cursor-pointer transition-colors"
                    >
                      عرض 100 بند إضافي
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
