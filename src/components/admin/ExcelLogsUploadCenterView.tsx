import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderPlus,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UploadCloud,
  X
} from 'lucide-react';
import {
  ExcelLogAnalysisSummary,
  Project,
  SharedExcelLogFile,
  UserProfile
} from '../../types';
import { MAX_PDF_FILE_SIZE_BYTES } from '../../config';
import { dataService, formatFirestoreError } from '../../services/dataService';
import { isR2UploadAbortedError, R2UploadProgressMeta } from '../../services/r2Storage';
import {
  canAccessTab,
  canUserEdit,
  getAccessibleProjects
} from '../../utils/accessControl';
import {
  buildStandaloneProjectsFromLogs,
  createStandaloneLogProjectId,
  formatRelativeDaysAr,
  formatShortArabicDate,
  isStandaloneLogProjectId,
  parseExcelLogAnalysisSummary,
  computeDaysSinceIso
} from '../../utils/excelLogAnalytics';
import {
  analyzeWorkbook,
  parseDriveExcelWorkbook,
  ParsedWorkbookData
} from '../../utils/driveLogParser';
import { formatFileSize } from '../../utils/pdfUtils';
import { UploadProgressCard } from '../common/UploadProgressCard';
import { GlassKpiCard, GlassKpiStage } from '../common/GlassKpiCards';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

interface ExcelLogsUploadCenterViewProps {
  currentUser: UserProfile;
  projects: Project[];
  onOpenDashboard?: () => void;
}

type CenterScopeFilter = 'standalone' | 'app' | 'all';

const ALLOWED_EXCEL_EXTENSIONS = ['.xlsx', '.xls', '.xlsm', '.csv'];

function isSupportedExcelFile(file: File): boolean {
  const lower = (file.name || '').toLowerCase();
  return ALLOWED_EXCEL_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function deriveProjectNameFromFileName(fileName: string): string {
  return (fileName || '')
    .replace(/\.(xlsx|xls|xlsm|csv)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function buildAnalysisSummaryJsonFromWorkbook(workbook: ParsedWorkbookData): string {
  const analysis = analyzeWorkbook(workbook, {}, []);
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

interface ManagedLogEntry {
  projectId: string;
  projectName: string;
  projectCode: string;
  isStandalone: boolean;
  latestLog: SharedExcelLogFile | null;
  summary: ExcelLogAnalysisSummary | null;
  updatedAtIso: string | null;
  daysSinceUpdate: number | null;
}

export const ExcelLogsUploadCenterView: React.FC<ExcelLogsUploadCenterViewProps> = ({
  currentUser,
  projects,
  onOpenDashboard
}) => {
  const canEdit = canUserEdit(currentUser);
  const canOpenDashboard = Boolean(
    onOpenDashboard && canAccessTab(currentUser, 'excel-logs-dashboard')
  );

  const accessibleAppProjects = useMemo(
    () =>
      getAccessibleProjects(currentUser, projects).sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return a.name.localeCompare(b.name, 'ar');
      }),
    [currentUser, projects]
  );

  const accessibleAppProjectIds = useMemo(
    () => new Set(accessibleAppProjects.map((p) => p.id)),
    [accessibleAppProjects]
  );

  const [sharedLogs, setSharedLogs] = useState<SharedExcelLogFile[]>(() =>
    dataService.getSharedExcelLogs()
  );
  const [isLoadingCloud, setIsLoadingCloud] = useState<boolean>(false);
  const [scopeFilter, setScopeFilter] = useState<CenterScopeFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // New standalone project upload form
  const [newProjectName, setNewProjectName] = useState<string>('');
  const [newProjectCode, setNewProjectCode] = useState<string>('');
  const [selectedNewFile, setSelectedNewFile] = useState<File | null>(null);
  const [isDraggingNew, setIsDraggingNew] = useState<boolean>(false);
  const newFileInputRef = useRef<HTMLInputElement | null>(null);

  // Replace/update existing project log hidden file input
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<ManagedLogEntry | null>(null);

  // Upload progress & status feedback
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadProgressLabel, setUploadProgressLabel] = useState<string>('');
  const [uploadProgress, setUploadProgress] = useState<R2UploadProgressMeta | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  // Inline edit (rename standalone project)
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [editNameValue, setEditNameValue] = useState<string>('');
  const [editCodeValue, setEditCodeValue] = useState<string>('');
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);

  // Inline delete confirmation & busy IDs
  const [confirmDeleteLogId, setConfirmDeleteLogId] = useState<string | null>(null);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);
  const [downloadingLogId, setDownloadingLogId] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = dataService.subscribe(() => {
      setSharedLogs(dataService.getSharedExcelLogs());
    });
    return unsubscribe;
  }, []);

  const refreshFromCloud = useCallback(async () => {
    setIsLoadingCloud(true);
    try {
      const fresh = await dataService.fetchSharedExcelLogsFromFirestore();
      setSharedLogs(fresh);
    } catch {
      setFeedbackError('تعذر تحديث قائمة اللوجات من السحابة حالياً.');
    } finally {
      setIsLoadingCloud(false);
    }
  }, []);

  useEffect(() => {
    void refreshFromCloud();
  }, [refreshFromCloud, currentUser.id]);

  // Build latest log map per projectId
  const latestLogByProject = useMemo(() => {
    const map = new Map<string, SharedExcelLogFile>();
    for (const log of sharedLogs) {
      if (!log.projectId) continue;
      const prev = map.get(log.projectId);
      const prevTime = prev?.updatedAt || prev?.createdAt || '';
      const currTime = log.updatedAt || log.createdAt || '';
      if (!prev || currTime >= prevTime) {
        map.set(log.projectId, log);
      }
    }
    return map;
  }, [sharedLogs]);

  const standaloneProjects = useMemo(
    () => buildStandaloneProjectsFromLogs(sharedLogs, accessibleAppProjectIds),
    [sharedLogs, accessibleAppProjectIds]
  );

  const allManagedEntries = useMemo<ManagedLogEntry[]>(() => {
    const nowMs = Date.now();
    const toEntry = (project: Project, isStandalone: boolean): ManagedLogEntry => {
      const latestLog = latestLogByProject.get(project.id) || null;
      const summary = latestLog ? parseExcelLogAnalysisSummary(latestLog.analysisSummaryJson) : null;
      const updatedAtIso = latestLog ? latestLog.updatedAt || latestLog.createdAt || null : null;
      return {
        projectId: project.id,
        projectName: project.name,
        projectCode: project.code || '',
        isStandalone,
        latestLog,
        summary,
        updatedAtIso,
        daysSinceUpdate: computeDaysSinceIso(updatedAtIso, nowMs)
      };
    };

    const standaloneEntries = standaloneProjects.map((p) => toEntry(p, true));
    const appEntries = accessibleAppProjects.map((p) => toEntry(p, false));

    standaloneEntries.sort((a, b) =>
      (b.updatedAtIso || '').localeCompare(a.updatedAtIso || '')
    );
    appEntries.sort((a, b) => {
      if (Boolean(a.latestLog) !== Boolean(b.latestLog)) return a.latestLog ? -1 : 1;
      return (b.updatedAtIso || '').localeCompare(a.updatedAtIso || '');
    });

    return [...standaloneEntries, ...appEntries];
  }, [standaloneProjects, accessibleAppProjects, latestLogByProject]);

  const stats = useMemo(() => {
    let standaloneCount = 0;
    let appWithLogCount = 0;
    let totalRows = 0;
    let totalSheets = 0;

    for (const entry of allManagedEntries) {
      if (entry.isStandalone) standaloneCount += 1;
      else if (entry.latestLog) appWithLogCount += 1;
      if (entry.summary) {
        totalRows += entry.summary.totalRows;
        totalSheets += entry.summary.sheetsCount;
      }
    }

    return {
      standaloneCount,
      appTotalCount: accessibleAppProjects.length,
      appWithLogCount,
      totalRows,
      totalSheets
    };
  }, [allManagedEntries, accessibleAppProjects.length]);

  const filteredEntries = useMemo(() => {
    const pq = prepareSmartSearchQuery(searchQuery);
    return allManagedEntries.filter((entry) => {
      if (scopeFilter === 'standalone' && !entry.isStandalone) return false;
      if (scopeFilter === 'app' && entry.isStandalone) return false;
      if (!pq.norm) return true;
      return matchesSmartSearch(pq, [
        entry.projectName,
        entry.projectCode,
        entry.latestLog?.fileName
      ]);
    });
  }, [allManagedEntries, scopeFilter, searchQuery]);

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort();
  };

  const executeExcelUpload = async (params: {
    file: File;
    projectId: string;
    projectName: string;
    projectCode?: string;
    replaceLogId?: string;
    onDone?: () => void;
  }) => {
    const { file, projectId, projectName, projectCode, replaceLogId, onDone } = params;
    setFeedbackError(null);
    setFeedbackSuccess(null);

    if (!isSupportedExcelFile(file)) {
      setFeedbackError('صيغة الملف غير مدعومة. يرجى اختيار ملف Excel بصيغة .xlsx أو .xls أو .xlsm أو .csv.');
      return;
    }
    if (file.size <= 0 || file.size > MAX_PDF_FILE_SIZE_BYTES) {
      setFeedbackError('حجم الملف يتجاوز الحد الأقصى المسموح للمزامنة السحابية (50 ميجابايت).');
      return;
    }

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setIsUploading(true);
    setUploadProgressLabel(`جاري قراءة وتحليل شيت اللوج «${file.name}»...`);
    setUploadProgress({
      loadedBytes: 0,
      totalBytes: file.size,
      percent: 5,
      bytesPerSecond: 0
    });

    try {
      await new Promise((resolve) => window.setTimeout(resolve, 20));
      const buffer = await file.arrayBuffer();
      const parsed = await parseDriveExcelWorkbook(buffer, file.name);
      if (parsed.sheets.length === 0) {
        throw new Error(`لم يتم العثور على أوراق عمل صالحة داخل «${file.name}».`);
      }

      const analysisSummaryJson = buildAnalysisSummaryJsonFromWorkbook(parsed);
      const parsedSummary = parseExcelLogAnalysisSummary(analysisSummaryJson);

      const entryId =
        replaceLogId ||
        'xl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);

      setUploadProgressLabel(
        replaceLogId
          ? `جاري رفع النسخة المحدّثة لمشروع «${projectName}» إلى السحابة...`
          : `جاري رفع وحفظ شيت «${projectName}» سحابياً...`
      );
      setUploadProgress({
        loadedBytes: 0,
        totalBytes: file.size,
        percent: 12,
        bytesPerSecond: 0
      });

      await dataService.uploadSharedExcelLog({
        id: entryId,
        projectId,
        projectName,
        fileName: file.name,
        buffer,
        file,
        sourceLabel: projectCode?.trim() || undefined,
        analysisSummaryJson,
        sheetOverridesJson: '{}',
        excludedSheetIndices: [],
        replaceLogId,
        onProgress: (p) => setUploadProgress(p),
        signal: controller.signal
      });

      const rowsInfo = parsedSummary
        ? ` — تم تحليل ${parsedSummary.sheetsCount} شيت (${parsedSummary.totalRows.toLocaleString('en-US')} بند، نسبة الاعتماد ${parsedSummary.approvalRate}%)`
        : '';
      setFeedbackSuccess(
        `${replaceLogId ? 'تم تحديث' : 'تم رفع وحفظ'} شيت اللوج لمشروع «${projectName}» سحابياً بنجاح${rowsInfo}.`
      );
      onDone?.();
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        setFeedbackError('تم إلغاء عملية الرفع.');
      } else {
        setFeedbackError(formatFirestoreError(err));
      }
    } finally {
      uploadAbortRef.current = null;
      setIsUploading(false);
      setUploadProgress(null);
      setUploadProgressLabel('');
    }
  };

  const handleSelectNewFile = (file: File | null) => {
    if (!file) return;
    setFeedbackError(null);
    if (!isSupportedExcelFile(file)) {
      setFeedbackError('صيغة الملف غير مدعومة. يرجى اختيار ملف .xlsx أو .xls أو .xlsm أو .csv.');
      return;
    }
    setSelectedNewFile(file);
    if (!newProjectName.trim()) {
      setNewProjectName(deriveProjectNameFromFileName(file.name));
    }
  };

  const handleSubmitNewStandalone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanName = newProjectName.trim();
    if (!cleanName) {
      setFeedbackError('يرجى إدخال اسم المشروع أولاً.');
      return;
    }
    if (!selectedNewFile) {
      setFeedbackError('يرجى اختيار ملف شيت اللوج (Excel) للمشروع.');
      return;
    }

    const newProjectId = createStandaloneLogProjectId();
    await executeExcelUpload({
      file: selectedNewFile,
      projectId: newProjectId,
      projectName: cleanName,
      projectCode: newProjectCode.trim() || undefined,
      onDone: () => {
        setNewProjectName('');
        setNewProjectCode('');
        setSelectedNewFile(null);
        if (newFileInputRef.current) newFileInputRef.current.value = '';
      }
    });
  };

  const triggerReplaceUpload = (entry: ManagedLogEntry) => {
    if (!canEdit || isUploading) return;
    setReplaceTarget(entry);
    if (replaceFileInputRef.current) {
      replaceFileInputRef.current.value = '';
      replaceFileInputRef.current.click();
    }
  };

  const handleReplaceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = replaceTarget;
    setReplaceTarget(null);
    if (!file || !target) return;

    await executeExcelUpload({
      file,
      projectId: target.projectId,
      projectName: target.projectName,
      projectCode: target.projectCode || undefined,
      replaceLogId: target.latestLog?.id
    });
  };

  const startInlineEdit = (entry: ManagedLogEntry) => {
    if (!entry.latestLog || !entry.isStandalone) return;
    setEditingLogId(entry.latestLog.id);
    setEditNameValue(entry.projectName);
    setEditCodeValue(entry.projectCode);
    setFeedbackError(null);
  };

  const saveInlineEdit = async (logId: string) => {
    const cleanName = editNameValue.trim();
    if (!cleanName) {
      setFeedbackError('اسم المشروع لا يمكن أن يكون فارغاً.');
      return;
    }
    setIsSavingEdit(true);
    setFeedbackError(null);
    try {
      await dataService.updateStandaloneExcelLogProjectInfo(
        logId,
        cleanName,
        editCodeValue.trim() || undefined
      );
      setEditingLogId(null);
      setFeedbackSuccess(`تم تحديث اسم المشروع إلى «${cleanName}» سحابياً.`);
    } catch (err) {
      setFeedbackError(formatFirestoreError(err));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async (entry: ManagedLogEntry) => {
    if (!entry.latestLog) return;
    const logId = entry.latestLog.id;
    setDeletingLogId(logId);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      await dataService.deleteSharedExcelLog(logId);
      setConfirmDeleteLogId(null);
      setFeedbackSuccess(
        entry.isStandalone
          ? `تم حذف المشروع المستقل «${entry.projectName}» وشيت اللوج الخاص به نهائياً من السحابة.`
          : `تم حذف شيت اللوج الخاص بمشروع «${entry.projectName}» من السحابة.`
      );
    } catch (err) {
      setFeedbackError(formatFirestoreError(err));
    } finally {
      setDeletingLogId(null);
    }
  };

  const handleDownloadLog = async (log: SharedExcelLogFile) => {
    setDownloadingLogId(log.id);
    setFeedbackError(null);
    try {
      await dataService.downloadSharedExcelLogFile(log);
    } catch (err) {
      setFeedbackError(formatFirestoreError(err));
    } finally {
      setDownloadingLogId(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 pb-12" dir="rtl">
      {/* Hidden input for updating/replacing an existing project's Excel sheet */}
      <input
        ref={replaceFileInputRef}
        type="file"
        accept=".xlsx,.xls,.xlsm,.csv"
        className="hidden"
        onChange={handleReplaceFileChange}
      />

      {/* Executive Header Card */}
      <section className="bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] rounded-xl sm:rounded-2xl p-2.5 sm:p-5 shadow-xs dark:shadow-none">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-4">
          <div className="flex items-start gap-2 sm:gap-3 min-w-0">
            <div className="w-6 h-6 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] text-[#2563EB] dark:text-[#D6D8DE] flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
              <UploadCloud className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-[12.5px] sm:text-xl font-extrabold text-[#0F172A] dark:text-[#F4F4F6] leading-tight">
                مركز رفع اللوجات
              </h1>
              <p className="text-[10px] sm:text-sm text-[#64748B] dark:text-[#A3A6B0] mt-0.5 truncate sm:whitespace-normal">
                إضافة مشاريع تحليل مستقلة (خارج التطبيق) أو تحديث شيتات مشاريع التطبيق ومزامنتها سحابياً مع لوحة تحليل اللوجات
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={() => void refreshFromCloud()}
              disabled={isLoadingCloud}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-lg bg-white dark:bg-[#1A1B1F] hover:bg-[#F8FAFC] dark:hover:bg-[#2A2B30] border border-[#E2E8F0] dark:border-[#2A2B30] text-[11px] sm:text-xs font-bold text-[#334155] dark:text-[#F4F4F6] transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingCloud ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>

            {canOpenDashboard && (
              <button
                type="button"
                onClick={onOpenDashboard}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-[11px] sm:text-xs font-extrabold transition-colors cursor-pointer shadow-xs dark:shadow-none whitespace-nowrap"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>لوحة تحليل اللوجات</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Top KPI Summary Cards */}
      <GlassKpiStage columns={4} ariaLabel="ملخص مركز رفع اللوجات">
        <GlassKpiCard
          tint="amber"
          title="مشاريع تحليل مستقلة"
          icon={<Sparkles className="w-[18px] h-[18px]" />}
          value={stats.standaloneCount}
          largeNumber
          darkValueColor="lavender"
          note="مضافة خارج مشاريع التطبيق"
          headerAction={
            <span className="font-mono text-[10px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] px-1.5 py-0.5 rounded-md shrink-0">
              سحابي
            </span>
          }
        />
        <GlassKpiCard
          tint="blue"
          title="مشاريع التطبيق المرفوعة"
          icon={<Building2 className="w-[18px] h-[18px]" />}
          value={stats.appWithLogCount}
          unit={`/ ${stats.appTotalCount}`}
          isFraction
          largeNumber
          darkValueColor="mint"
          darkColorUnit
          calmGrayNote
          note="مشاريع مسجلة في المنظومة"
        />
        <GlassKpiCard
          tint="teal"
          title="إجمالي البنود المحلّلة"
          icon={<Layers className="w-[18px] h-[18px]" />}
          value={stats.totalRows.toLocaleString('en-US')}
          largeNumber
          darkValueColor="cyan"
          note="على آخر Revision فعلي"
        />
        <GlassKpiCard
          tint="pink"
          title="إجمالي الشيتات الداخلية"
          icon={<FileSpreadsheet className="w-[18px] h-[18px]" />}
          value={stats.totalSheets.toLocaleString('en-US')}
          largeNumber
          darkValueColor="red"
          calmGrayNote
          note="عبر كافة الملفات المرفوعة"
        />
      </GlassKpiStage>

      {/* Feedback Alerts */}
      {feedbackError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 p-3 sm:p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-semibold"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{feedbackError}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackError(null)}
            className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div className="flex items-start justify-between gap-3 p-3 sm:p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{feedbackSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackSuccess(null)}
            className="p-0.5 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Active Upload Progress */}
      {isUploading && uploadProgress && (
        <UploadProgressCard
          label={uploadProgressLabel || 'جاري رفع شيت اللوج...'}
          percent={uploadProgress.percent}
          uploadedBytes={uploadProgress.loadedBytes}
          totalBytes={uploadProgress.totalBytes}
          bytesPerSecond={uploadProgress.bytesPerSecond}
          etaSeconds={uploadProgress.etaSeconds}
          onCancel={handleCancelUpload}
        />
      )}

      {/* Add Standalone External Project & Upload Excel Sheet */}
      {canEdit && (
        <section className="bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 shadow-xs dark:shadow-none">
          <div className="flex items-center gap-2 mb-3 sm:mb-4">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] text-[#2563EB] dark:text-[#D6D8DE] flex items-center justify-center shrink-0">
              <FolderPlus className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs sm:text-base font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                إضافة مشروع تحليل مستقل ورفع شيت اللوج
              </h2>
              <p className="text-[10.5px] sm:text-xs text-[#64748B] dark:text-[#A3A6B0]">
                يُحفظ المشروع سحابياً ويُقرأ تلقائياً داخل «لوحة تحليل اللوجات» دون إضافته إلى قائمة مشاريع التطبيق أو التقارير اليومية.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitNewStandalone} className="space-y-3 sm:space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3">
              <div className="md:col-span-7">
                <label className="block text-[11px] sm:text-xs font-bold text-[#334155] dark:text-[#D6D8DE] mb-1">
                  اسم المشروع <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  maxLength={180}
                  placeholder="مثال: أبراج العلمين أو مستشفى دار الفؤاد"
                  className="w-full h-9 sm:h-10 px-3 rounded-lg sm:rounded-xl bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#CBD5E1] dark:border-[#34353D] text-xs sm:text-sm text-[#0F172A] dark:text-[#F4F4F6] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#F5B301]/60/30 dark:focus:ring-[#555A69]/40 focus:border-blue-500 dark:focus:border-[#555A69]"
                />
              </div>

              <div className="md:col-span-5">
                <label className="block text-[11px] sm:text-xs font-bold text-[#334155] dark:text-[#D6D8DE] mb-1">
                  كود المشروع (اختياري)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={newProjectCode}
                  onChange={(e) => setNewProjectCode(e.target.value)}
                  maxLength={60}
                  placeholder="EXT-01"
                  className="w-full h-9 sm:h-10 px-3 rounded-lg sm:rounded-xl bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#CBD5E1] dark:border-[#34353D] text-xs sm:text-sm font-mono text-[#0F172A] dark:text-[#F4F4F6] placeholder:text-[#94A3B8] text-right focus:outline-none focus:ring-2 focus:ring-[#F5B301]/60/30 dark:focus:ring-[#555A69]/40 focus:border-blue-500 dark:focus:border-[#555A69]"
                />
              </div>
            </div>

            {/* Drag & Drop File Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingNew(true);
              }}
              onDragLeave={() => setIsDraggingNew(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingNew(false);
                const dropped = e.dataTransfer.files?.[0] || null;
                handleSelectNewFile(dropped);
              }}
              onClick={() => !isUploading && newFileInputRef.current?.click()}
              className={`rounded-xl border-2 border-dashed p-4 sm:p-5 text-center transition-all cursor-pointer ${
                isDraggingNew
                  ? 'border-[#2563EB] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027]'
                  : selectedNewFile
                    ? 'border-emerald-400 dark:border-emerald-500/60 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : 'border-[#CBD5E1] dark:border-[#34353D] bg-[#F8FAFC]/70 dark:bg-[#15161A] hover:border-[#2563EB]/60 dark:hover:border-[#555A69]'
              }`}
            >
              <input
                ref={newFileInputRef}
                type="file"
                accept=".xlsx,.xls,.xlsm,.csv"
                className="hidden"
                onChange={(e) => handleSelectNewFile(e.target.files?.[0] || null)}
              />

              {selectedNewFile ? (
                <div className="flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div className="text-center sm:text-right min-w-0">
                    <p
                      dir="ltr"
                      className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6] truncate max-w-[260px] sm:max-w-md"
                    >
                      {selectedNewFile.name}
                    </p>
                    <p className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] font-mono tabular-nums">
                      {formatFileSize(selectedNewFile.size)} · جاهز للتحليل والرفع السحابي
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedNewFile(null);
                      if (newFileInputRef.current) newFileInputRef.current.value = '';
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1E1F24] border border-[#E2E8F0] dark:border-[#34353D] text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                  >
                    تغيير الملف
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5">
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white dark:bg-[#1E1F24] border border-[#E2E8F0] dark:border-[#34353D] text-[#2563EB] dark:text-[#D6D8DE] flex items-center justify-center shadow-2xs dark:shadow-none">
                    <Upload className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                    اسحب شيت اللوج هنا أو اضغط لاختيار ملف Excel
                  </p>
                  <p dir="ltr" className="text-[10.5px] sm:text-xs font-mono text-[#64748B] dark:text-[#A3A6B0]">
                    .xlsx · .xls · .xlsm · .csv (Max 50 MB)
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="submit"
                disabled={isUploading || !newProjectName.trim() || !selectedNewFile}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-10 px-4 sm:px-5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-xs sm:text-sm font-extrabold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-xs dark:shadow-none"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري التحليل والرفع...</span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="w-4 h-4" />
                    <span>تحليل ورفع سحابي للمشروع</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Managed Logs List (Standalone + App Projects) */}
      <section className="space-y-2.5 dark:space-y-0 dark:bg-[#131417] dark:border dark:border-[#2A2B30] dark:rounded-xl sm:dark:rounded-2xl dark:overflow-hidden">
        <div className="p-3 sm:p-5 bg-white rounded-xl sm:rounded-2xl border border-[#D8E1EE] shadow-xs dark:bg-transparent dark:rounded-none dark:border-0 dark:border-b dark:border-[#2A2B30] dark:shadow-none flex flex-col md:flex-row md:items-center md:justify-between gap-2.5 sm:gap-3">
          <div className="w-full md:w-auto grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `الكل (${allManagedEntries.length})` },
                { id: 'standalone', label: `مستقلة (${stats.standaloneCount})`, desktopLabel: `لوجات مستقلة (${stats.standaloneCount})` },
                { id: 'app', label: `التطبيق (${stats.appTotalCount})`, desktopLabel: `مشاريع التطبيق (${stats.appTotalCount})` }
              ] as Array<{ id: CenterScopeFilter; label: string; desktopLabel?: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScopeFilter(tab.id)}
                className={`min-h-[34px] sm:min-h-0 px-2 sm:px-3 py-1.5 rounded-lg text-[10.5px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap text-center ${
                  scopeFilter === tab.id
                    ? 'bg-[#0F172A] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA]'
                    : 'bg-[#F1F5F9] dark:bg-[#1A1B1F] text-[#475569] dark:text-[#A3A6B0] hover:bg-[#E2E8F0] dark:hover:bg-[#2A2B30]'
                }`}
              >
                <span className="sm:hidden">{tab.label}</span>
                <span className="hidden sm:inline">{tab.desktopLabel || tab.label}</span>
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث باسم المشروع أو اسم الملف..."
              className="w-full h-8 sm:h-9 pr-8 pl-3 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] text-xs text-[#0F172A] dark:text-[#F4F4F6] placeholder:text-[#94A3B8] focus:outline-none focus:border-blue-500 dark:focus:border-[#555A69]"
            />
          </div>
        </div>

        {filteredEntries.length === 0 ? (
          <div className="p-8 sm:p-12 text-center bg-white rounded-xl sm:rounded-2xl border border-[#D8E1EE] dark:bg-transparent dark:rounded-none dark:border-0">
            <FileSpreadsheet className="w-9 h-9 mx-auto text-[#CBD5E1] dark:text-[#3E4049] mb-2" />
            <p className="text-xs sm:text-sm font-bold text-[#475569] dark:text-[#A3A6B0]">
              {scopeFilter === 'standalone'
                ? 'لا توجد مشاريع تحليل مستقلة مرفوعة بعد'
                : 'لا توجد نتائج مطابقة للبحث الحالي'}
            </p>
            {scopeFilter === 'standalone' && canEdit && (
              <p className="text-[11px] text-[#94A3B8] dark:text-[#7A7D87] mt-1">
                استخدم نموذج الإضافة أعلاه لرفع شيت لوج لأي مشروع خارجي وسيظهر فوراً في لوحة تحليل اللوجات.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2.5 dark:space-y-0 dark:divide-y dark:divide-[#202127]">
            {filteredEntries.map((entry) => {
              const log = entry.latestLog;
              const summary = entry.summary;
              const isEditingThis = Boolean(log && editingLogId === log.id);
              const isConfirmingDelete = Boolean(log && confirmDeleteLogId === log.id);
              const isDeletingThis = Boolean(log && deletingLogId === log.id);
              const isDownloadingThis = Boolean(log && downloadingLogId === log.id);
              const canMutateEntry =
                canEdit &&
                (currentUser.role === 'admin' ||
                  isStandaloneLogProjectId(entry.projectId) ||
                  accessibleAppProjectIds.has(entry.projectId));

              return (
                <div
                  key={entry.projectId}
                  className="p-3.5 sm:p-4 bg-white rounded-xl sm:rounded-2xl border border-[#D4DFEC] hover:border-[#B6C7DC] dark:bg-transparent dark:rounded-none dark:border-0 dark:hover:bg-[#1A1B1F] transition-all"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                    {/* Project Identity & Metadata */}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      {isEditingThis && log ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={editNameValue}
                            onChange={(e) => setEditNameValue(e.target.value)}
                            maxLength={180}
                            className="h-8 px-2.5 rounded-lg bg-white dark:bg-[#1A1B1F] border border-blue-400 dark:border-[#3F434F] text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6] flex-1 min-w-[160px]"
                            placeholder="اسم المشروع"
                          />
                          <input
                            type="text"
                            dir="ltr"
                            value={editCodeValue}
                            onChange={(e) => setEditCodeValue(e.target.value)}
                            maxLength={60}
                            className="h-8 px-2.5 rounded-lg bg-white dark:bg-[#1A1B1F] border border-[#CBD5E1] dark:border-[#34353D] text-xs font-mono text-[#0F172A] dark:text-[#F4F4F6] w-28 text-right"
                            placeholder="الكود"
                          />
                          <button
                            type="button"
                            disabled={isSavingEdit}
                            onClick={() => void saveInlineEdit(log.id)}
                            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                          >
                            {isSavingEdit ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>حفظ</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingLogId(null)}
                            className="h-8 px-2 rounded-lg bg-slate-100 dark:bg-[#2A2B30] text-slate-600 dark:text-[#A3A6B0] text-xs font-bold cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                          <h3 className="text-xs sm:text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                            {entry.projectName}
                          </h3>
                          {entry.projectCode && (
                            <span
                              dir="ltr"
                              className="px-1.5 py-0.5 rounded bg-[#F1F5F9] dark:bg-[#1E1F24] border border-[#E2E8F0] dark:border-[#2F3037] text-[10px] font-mono font-bold text-[#475569] dark:text-[#A3A6B0]"
                            >
                              {entry.projectCode}
                            </span>
                          )}
                          {entry.isStandalone ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 dark:bg-[#1E2027] border border-violet-200 dark:border-[#3F434F] text-[10px] font-bold text-violet-700 dark:text-[#D6D8DE]">
                              <Sparkles className="w-2.5 h-2.5" />
                              لوج مستقل
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-sky-500/10 border border-blue-200 dark:border-sky-500/25 text-[10px] font-bold text-blue-700 dark:text-sky-300">
                              <Building2 className="w-2.5 h-2.5" />
                              مشروع بالتطبيق
                            </span>
                          )}
                        </div>
                      )}

                      {log ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] sm:text-xs text-[#64748B] dark:text-[#A3A6B0]">
                          <span dir="ltr" className="font-mono font-semibold text-[#334155] dark:text-[#D6D8DE] truncate max-w-[230px] sm:max-w-xs">
                            {log.fileName}
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatFileSize(log.fileSizeBytes)}
                          </span>
                          <span>
                            آخر تحديث: {formatShortArabicDate(entry.updatedAtIso)} ({formatRelativeDaysAr(entry.daysSinceUpdate)})
                          </span>
                          {log.uploaderName && <span>بواسطة: {log.uploaderName}</span>}
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#94A3B8] dark:text-[#7A7D87]">
                          لم يتم رفع شيت لوج لهذا المشروع بعد.
                        </p>
                      )}

                      {/* Analyzed Metrics Strip */}
                      {summary && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10.5px] font-bold">
                          <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] dark:bg-[#1A1B1F] text-[#334155] dark:text-[#E8E9ED] font-mono tabular-nums">
                            {summary.sheetsCount} شيت
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] dark:bg-[#1A1B1F] text-[#0F172A] dark:text-[#F4F4F6] font-mono tabular-nums">
                            {summary.totalRows.toLocaleString('en-US')} بند
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-[#E8E9ED] font-mono tabular-nums">
                            اعتماد {summary.approvalRate}% ({summary.approvedCount.toLocaleString('en-US')})
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-[#E8E9ED] font-mono tabular-nums">
                            مراجعة {summary.pendingCount.toLocaleString('en-US')}
                          </span>
                          {summary.rejectedCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-[#A3A6B0] font-mono tabular-nums">
                              مرفوض {summary.rejectedCount.toLocaleString('en-US')}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Row Actions */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {canMutateEntry && (
                        <button
                          type="button"
                          disabled={isUploading}
                          onClick={() => triggerReplaceUpload(entry)}
                          className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{log ? 'تحديث الشيت' : 'رفع الشيت'}</span>
                        </button>
                      )}

                      {canMutateEntry && entry.isStandalone && log && !isEditingThis && (
                        <button
                          type="button"
                          onClick={() => startInlineEdit(entry)}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#F1F5F9] dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] border border-[#E2E8F0] dark:border-[#2F3037] text-[#475569] dark:text-[#D6D8DE] text-[11px] font-bold transition-colors cursor-pointer"
                          title="تعديل اسم أو كود المشروع"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">تعديل</span>
                        </button>
                      )}

                      {log && (
                        <button
                          type="button"
                          disabled={isDownloadingThis}
                          onClick={() => void handleDownloadLog(log)}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#F1F5F9] dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] border border-[#E2E8F0] dark:border-[#2F3037] text-[#475569] dark:text-[#D6D8DE] text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                          title="تنزيل ملف الإكسيل"
                        >
                          {isDownloadingThis ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span className="hidden sm:inline">تنزيل</span>
                        </button>
                      )}

                      {canMutateEntry && log && (
                        isConfirmingDelete ? (
                          <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-lg px-2 py-1">
                            <span className="text-[10.5px] font-bold text-rose-700 dark:text-rose-300">
                              تأكيد الحذف؟
                            </span>
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => void handleConfirmDelete(entry)}
                              className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-extrabold cursor-pointer disabled:opacity-60"
                            >
                              {isDeletingThis ? '...' : 'نعم'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteLogId(null)}
                              className="px-1.5 py-0.5 rounded bg-white dark:bg-[#2A2B30] text-[#475569] dark:text-[#A3A6B0] text-[10.5px] font-bold cursor-pointer"
                            >
                              لا
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteLogId(log.id)}
                            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 text-[11px] font-bold transition-colors cursor-pointer"
                            title="حذف شيت اللوج"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">حذف</span>
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
