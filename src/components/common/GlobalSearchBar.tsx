import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Search,
  X,
  FileText,
  FileSpreadsheet,
  Paperclip,
  Hash,
  ArrowUpLeft,
  History,
  Layers,
  RefreshCw,
  Loader2,
  Eye,
  Download,
  Copy,
  Check,
  BarChart3,
  CloudUpload,
  Building2,
  ChevronDown
} from 'lucide-react';
import {
  AppTabId,
  DailyReport,
  Project,
  SharedExcelLogFile,
  SubmittalStatusCode,
  UserProfile
} from '../../types';
import { canAccessProject, canAccessTab } from '../../utils/accessControl';
import {
  isStandaloneLogProjectId,
  parseExcelLogAnalysisSummary
} from '../../utils/excelLogAnalytics';
import {
  ExcelLogIndexSyncProgress,
  getExcelLogVersionKey,
  getInMemoryExcelLogSearchIndexes,
  IndexedExcelLogRow,
  IndexedExcelLogWorkbook,
  loadAllCachedExcelLogIndexes,
  subscribeExcelLogSearchIndex,
  syncExcelLogSearchIndexes
} from '../../utils/excelLogSearchIndex';
import { dataService } from '../../services/dataService';
import {
  buildSmartSearchTarget,
  PrecomputedSmartTarget,
  prepareSmartSearchQuery,
  scorePrecomputedSmartTarget,
  scoreSmartSearch
} from '../../utils/smartSearch';

export type GlobalSearchScope = 'all' | 'excel-logs' | 'daily-reports';

export type GlobalSearchCategoryId =
  | 'excel-log-rows'
  | 'excel-log-sheets'
  | 'report-submittals'
  | 'daily-reports'
  | 'report-attachments';

export interface GlobalSearchResultTarget {
  tabId: AppTabId;
  projectId?: string;
  reportId?: string;
  submittalNumber?: string;
  taskId?: string;
  queryHint?: string;
  section?: 'boq' | 'daily';
  logId?: string;
  sheetIndex?: number;
  sheetName?: string;
}

interface ExcelLogRowPreviewData {
  log: SharedExcelLogFile;
  row: IndexedExcelLogRow;
  projectName: string;
  isStandalone: boolean;
}

interface SearchResultItem {
  id: string;
  category: GlobalSearchCategoryId;
  scope: 'excel-logs' | 'daily-reports';
  projectId?: string;
  projectName?: string;
  title: string;
  subtitle?: string;
  codeBadge?: string;
  revBadge?: string;
  statusCode?: SubmittalStatusCode | 'OTHER';
  isStandalone?: boolean;
  tabLabel: string;
  score: number;
  target?: GlobalSearchResultTarget;
  previewRow?: ExcelLogRowPreviewData;
}

interface ProjectFilterOption {
  projectId: string;
  projectName: string;
  count: number;
  isStandalone: boolean;
}

interface SearchGroup {
  id: GlobalSearchCategoryId;
  label: string;
  totalCount: number;
  topScore: number;
  items: SearchResultItem[];
}

interface GlobalSearchBarProps {
  currentUser: UserProfile;
  projects: Project[];
  reports: DailyReport[];
  sharedLogs: SharedExcelLogFile[];
  onSelectResult: (target: GlobalSearchResultTarget) => void;
}

interface PreparedLogRowEntry {
  log: SharedExcelLogFile;
  row: IndexedExcelLogRow;
  projectName: string;
  isStandalone: boolean;
  target: PrecomputedSmartTarget;
}

const MAX_PER_GROUP = 7;
const MAX_SCORED_LOG_ROWS_CANDIDATES = 650;
const RECENT_SEARCHES_KEY = 'almasa_global_search_recent_v1';
const MAX_RECENT_SEARCHES = 6;

const ARABIC_MONTH_KEYWORDS: Record<string, string> = {
  '01': 'يناير jan january',
  '02': 'فبراير feb february',
  '03': 'مارس mar march',
  '04': 'ابريل apr april',
  '05': 'مايو may',
  '06': 'يونيو jun june',
  '07': 'يوليو jul july',
  '08': 'اغسطس aug august',
  '09': 'سبتمبر sep september',
  '10': 'اكتوبر oct october',
  '11': 'نوفمبر nov november',
  '12': 'ديسمبر dec december'
};

function getLocalIsoDateOffset(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function expandDateSearchAliases(dateStr?: string | null, todayIso?: string, yesterdayIso?: string): string {
  const clean = (dateStr || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  if (!m) return clean;
  const [, year, month, day] = m;
  const iso = `${year}-${month}-${day}`;
  const dayNum = String(Number(day));
  const monthNum = String(Number(month));
  const parts = [
    iso,
    `${day}/${month}/${year}`,
    `${day}-${month}-${year}`,
    `${day}/${month}`,
    `${day}-${month}`,
    `${dayNum}/${monthNum}`,
    `${dayNum}-${monthNum}`,
    `${day} ${month}`,
    ARABIC_MONTH_KEYWORDS[month] || ''
  ];
  if (todayIso && iso === todayIso) {
    parts.push('اليوم النهارده النهاردة نهارده today');
  }
  if (yesterdayIso && iso === yesterdayIso) {
    parts.push('امس أمس امبارح مبارح البارح yesterday');
  }
  return parts.filter(Boolean).join(' ');
}

function getSubmittalStatusSearchAliases(status?: SubmittalStatusCode | string): string {
  switch (String(status || '').toUpperCase()) {
    case 'A':
      return 'A معتمد مقبول موافق عليه approved';
    case 'B':
      return 'B معتمد بملاحظات بملاحظات ملاحظات approved comments';
    case 'W':
      return 'W معلق انتظار بانتظار قيد المراجعة مراجعة waiting pending review';
    case 'C':
      return 'C مرفوض اعادة تقديم تعديل revise resubmit rejected';
    case 'D':
      return 'D مرفوض مرفوض نهائي rejected';
    case 'H':
      return 'H موقوف معلق مؤقتا hold';
    default:
      return String(status || '');
  }
}

function getReportStatusSearchAliases(status?: DailyReport['status']): string {
  if (status === 'reviewed') return 'معتمد مراجع تمت المراجعة reviewed approved';
  if (status === 'needs_revision') return 'يتطلب تعديل تعديل معاد مرفوض revision';
  return 'مقدم مرسل بانتظار المراجعة قيد المراجعة معلق submitted pending';
}

function getStatusBadgeMeta(status?: SubmittalStatusCode | 'OTHER' | string): {
  label: string;
  className: string;
} | null {
  switch (String(status || '').toUpperCase()) {
    case 'A':
      return {
        label: 'A',
        className:
          'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
      };
    case 'B':
      return {
        label: 'B',
        className:
          'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30'
      };
    case 'W':
      return {
        label: 'W',
        className:
          'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30'
      };
    case 'C':
      return {
        label: 'C',
        className:
          'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30'
      };
    case 'D':
      return {
        label: 'D',
        className:
          'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30'
      };
    case 'H':
      return {
        label: 'H',
        className:
          'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-700/60 dark:text-zinc-300 dark:border-zinc-600'
      };
    default:
      return null;
  }
}

function getStatusFullArabicLabel(status?: SubmittalStatusCode | 'OTHER' | string): string {
  switch (String(status || '').toUpperCase()) {
    case 'A':
      return 'معتمد (A)';
    case 'B':
      return 'معتمد بملاحظات (B)';
    case 'W':
      return 'قيد المراجعة (W)';
    case 'C':
      return 'إعادة تقديم / تعديل (C)';
    case 'D':
      return 'مرفوض (D)';
    case 'H':
      return 'موقوف مؤقتاً (H)';
    default:
      return 'غير محدد';
  }
}

function loadRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

function saveRecentSearches(items: string[]): void {
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES)));
  } catch {
    // ignore storage errors
  }
}

function getCategoryIcon(category: GlobalSearchCategoryId) {
  switch (category) {
    case 'excel-log-rows':
      return <FileSpreadsheet className="w-4 h-4 text-violet-600 dark:text-[#D6D8DE] shrink-0" />;
    case 'excel-log-sheets':
      return <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    case 'report-submittals':
      return <Hash className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
    case 'daily-reports':
      return <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
    case 'report-attachments':
      return <Paperclip className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />;
  }
}

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({
  currentUser,
  projects,
  reports,
  sharedLogs,
  onSelectResult
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<GlobalSearchScope>('all');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
  const [isProjectMenuOpen, setIsProjectMenuOpen] = useState(false);
  const [isDesktopOpen, setIsDesktopOpen] = useState(false);
  const [isMobileModalOpen, setIsMobileModalOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [indexedWorkbooks, setIndexedWorkbooks] = useState<Map<string, IndexedExcelLogWorkbook>>(
    () => getInMemoryExcelLogSearchIndexes()
  );
  const [syncProgress, setSyncProgress] = useState<ExcelLogIndexSyncProgress | null>(null);
  const [previewModalData, setPreviewModalData] = useState<ExcelLogRowPreviewData | null>(null);
  const [isDownloadingPreview, setIsDownloadingPreview] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const desktopContainerRef = useRef<HTMLDivElement | null>(null);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);
  const hasAutoSyncedSignatureRef = useRef<string>('');

  const isAdmin = currentUser.role === 'admin';
  const canExcelLogsTab = canAccessTab(currentUser, 'excel-logs');
  const canExcelLogsDashboard = canAccessTab(currentUser, 'excel-logs-dashboard');
  const canExcelLogsUploadCenter = canAccessTab(currentUser, 'excel-logs-upload-center');
  const canSearchExcelLogs =
    isAdmin || canExcelLogsTab || canExcelLogsDashboard || canExcelLogsUploadCenter;
  const canReportsTab = canAccessTab(currentUser, 'reports');
  const canMySubmissions = canAccessTab(currentUser, 'my-submissions');
  const canSearchReports = canReportsTab || canMySubmissions;

  // Accessible uploaded Excel logs (latest per project or all distinct logs authorized for the user)
  const accessibleLogs = useMemo(() => {
    if (!canSearchExcelLogs) return [];
    const list: SharedExcelLogFile[] = [];
    for (const log of sharedLogs) {
      if (!log?.id || !log.projectId) continue;
      if (isStandaloneLogProjectId(log.projectId)) {
        if (isAdmin || canExcelLogsDashboard || canExcelLogsUploadCenter) {
          list.push(log);
        }
      } else if (canAccessProject(currentUser, log.projectId)) {
        list.push(log);
      }
    }
    return list;
  }, [
    canSearchExcelLogs,
    sharedLogs,
    isAdmin,
    canExcelLogsDashboard,
    canExcelLogsUploadCenter,
    currentUser
  ]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      map.set(p.id, p.name);
    }
    return map;
  }, [projects]);

  // Baseline uploaded projects (from uploaded Excel logs + accessible daily reports)
  const baseUploadedProjects = useMemo(() => {
    const map = new Map<
      string,
      {
        projectId: string;
        projectName: string;
        logsCount: number;
        reportsCount: number;
        isStandalone: boolean;
      }
    >();

    for (const log of accessibleLogs) {
      if (!log.projectId) continue;
      const standalone = isStandaloneLogProjectId(log.projectId);
      const name =
        (!standalone && projectNameById.get(log.projectId)) ||
        log.projectName ||
        'مشروع';
      const existing = map.get(log.projectId);
      if (existing) {
        existing.logsCount += 1;
      } else {
        map.set(log.projectId, {
          projectId: log.projectId,
          projectName: name,
          logsCount: 1,
          reportsCount: 0,
          isStandalone: standalone
        });
      }
    }

    if (canSearchReports) {
      for (const r of reports) {
        if (!r.projectId) continue;
        const accessible = canAccessProject(currentUser, r.projectId) || r.senderId === currentUser.id;
        if (!accessible) continue;
        const name = projectNameById.get(r.projectId) || r.projectName || 'مشروع';
        const existing = map.get(r.projectId);
        if (existing) {
          existing.reportsCount += 1;
        } else {
          map.set(r.projectId, {
            projectId: r.projectId,
            projectName: name,
            logsCount: 0,
            reportsCount: 1,
            isStandalone: false
          });
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if ((b.logsCount > 0 ? 1 : 0) !== (a.logsCount > 0 ? 1 : 0)) {
        return b.logsCount > 0 ? 1 : -1;
      }
      return a.projectName.localeCompare(b.projectName, 'ar');
    });
  }, [accessibleLogs, projectNameById, canSearchReports, reports, currentUser]);

  // Hydrate IndexedDB cache on mount and subscribe to live index updates
  useEffect(() => {
    let active = true;
    void loadAllCachedExcelLogIndexes().then((loaded) => {
      if (active) setIndexedWorkbooks(loaded);
    });
    const unsubscribe = subscribeExcelLogSearchIndex(() => {
      if (active) setIndexedWorkbooks(getInMemoryExcelLogSearchIndexes());
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const triggerIndexSync = useCallback(
    (forceRefresh = false) => {
      if (!canSearchExcelLogs || accessibleLogs.length === 0) return;
      syncAbortRef.current?.abort();
      const controller = new AbortController();
      syncAbortRef.current = controller;

      void syncExcelLogSearchIndexes(
        accessibleLogs,
        (log) => dataService.fetchSharedExcelLogBuffer(log),
        {
          forceRefresh,
          concurrency: 2,
          signal: controller.signal,
          onProgress: (prog) => {
            if (!controller.signal.aborted) {
              setSyncProgress(prog);
            }
          }
        }
      );
    },
    [canSearchExcelLogs, accessibleLogs]
  );

  // Automatically sync missing/updated Excel log indexes when user opens search
  const isSearchOpen = isDesktopOpen || isMobileModalOpen;
  const accessibleLogsSignature = useMemo(
    () => accessibleLogs.map((l) => `${l.id}:${getExcelLogVersionKey(l)}`).join('|'),
    [accessibleLogs]
  );

  useEffect(() => {
    if (!isSearchOpen || !canSearchExcelLogs || accessibleLogs.length === 0) return;
    const hasMissing = accessibleLogs.some((log) => {
      const cached = indexedWorkbooks.get(log.id);
      return !cached || cached.versionKey !== getExcelLogVersionKey(log);
    });
    if (!hasMissing) return;
    if (hasAutoSyncedSignatureRef.current === accessibleLogsSignature) return;
    hasAutoSyncedSignatureRef.current = accessibleLogsSignature;
    triggerIndexSync(false);
  }, [
    isSearchOpen,
    canSearchExcelLogs,
    accessibleLogs,
    indexedWorkbooks,
    accessibleLogsSignature,
    triggerIndexSync
  ]);

  useEffect(() => {
    return () => {
      syncAbortRef.current?.abort();
    };
  }, []);

  // Pre-build SmartSearchTargets for indexed Excel log rows once per index update (instant bilingual + phonetic + fuzzy search)
  const preparedLogRows = useMemo<PreparedLogRowEntry[]>(() => {
    if (!canSearchExcelLogs || accessibleLogs.length === 0) return [];
    const entries: PreparedLogRowEntry[] = [];

    for (const log of accessibleLogs) {
      const wb = indexedWorkbooks.get(log.id);
      if (!wb || !Array.isArray(wb.rows) || wb.rows.length === 0) continue;
      const resolvedProjectName =
        (!isStandaloneLogProjectId(log.projectId) && projectNameById.get(log.projectId)) ||
        log.projectName ||
        wb.projectName ||
        'مشروع';
      const standalone = isStandaloneLogProjectId(log.projectId);

      for (const row of wb.rows) {
        const target = buildSmartSearchTarget(
          [row.code, row.description],
          [
            row.sheetName,
            resolvedProjectName,
            row.discipline,
            row.rev ? `rev ${row.rev} ${row.rev}` : '',
            `${getSubmittalStatusSearchAliases(row.statusCode)} ${row.statusRaw}`,
            `${row.submissionDate} ${row.replyDate}`,
            row.location,
            row.remarks,
            log.fileName
          ]
        );

        entries.push({
          log,
          row,
          projectName: resolvedProjectName,
          isStandalone: standalone,
          target
        });
      }
    }

    return entries;
  }, [canSearchExcelLogs, accessibleLogs, indexedWorkbooks, projectNameById]);

  const indexStats = useMemo(() => {
    let indexedLogsCount = 0;
    let totalRowsCount = 0;
    for (const log of accessibleLogs) {
      const wb = indexedWorkbooks.get(log.id);
      if (wb && wb.versionKey === getExcelLogVersionKey(log)) {
        indexedLogsCount += 1;
        totalRowsCount += wb.totalRows;
      } else if (wb) {
        totalRowsCount += wb.totalRows;
      }
    }
    return {
      totalLogs: accessibleLogs.length,
      indexedLogs: indexedLogsCount,
      totalRows: totalRowsCount
    };
  }, [accessibleLogs, indexedWorkbooks]);

  const preparedQuery = useMemo(() => prepareSmartSearchQuery(query), [query]);
  const normQuery = preparedQuery.norm;

  const recordRecentSearch = useCallback((term: string) => {
    const cleaned = term.trim();
    if (!cleaned || cleaned.length < 2) return;
    setRecentSearches((prev) => {
      const next = [cleaned, ...prev.filter((item) => item !== cleaned)].slice(0, MAX_RECENT_SEARCHES);
      saveRecentSearches(next);
      return next;
    });
  }, []);

  const removeRecentSearch = useCallback((term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item !== term);
      saveRecentSearches(next);
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    saveRecentSearches([]);
  }, []);

  const rawSearchLists = useMemo(() => {
    if (!normQuery) {
      return {
        excelLogRowsAll: [] as SearchResultItem[],
        excelLogSheetsAll: [] as SearchResultItem[],
        reportSubmittalsAll: [] as SearchResultItem[],
        dailyReportsAll: [] as SearchResultItem[],
        reportAttachmentsAll: [] as SearchResultItem[]
      };
    }

    const todayIso = getLocalIsoDateOffset(0);
    const yesterdayIso = getLocalIsoDateOffset(-1);

    const excelLogRowsAll: SearchResultItem[] = [];
    const excelLogSheetsAll: SearchResultItem[] = [];
    const reportSubmittalsAll: SearchResultItem[] = [];
    const dailyReportsAll: SearchResultItem[] = [];
    const reportAttachmentsAll: SearchResultItem[] = [];

    // 1. Uploaded Excel Log Rows (Deep Row-Level Bilingual + Phonetic + Fuzzy Search)
    if (canSearchExcelLogs && preparedLogRows.length > 0) {
      let scoredCandidates = 0;
      let selectedProjectHits = 0;

      for (let i = 0; i < preparedLogRows.length; i++) {
        const entry = preparedLogRows[i];
        const isSelectedProj =
          selectedProjectId !== 'all' && entry.log.projectId === selectedProjectId;

        if (scoredCandidates >= MAX_SCORED_LOG_ROWS_CANDIDATES) {
          if (selectedProjectId === 'all' || selectedProjectHits >= 120) {
            break;
          }
          if (!isSelectedProj) {
            continue;
          }
        }

        const rowScore = scorePrecomputedSmartTarget(preparedQuery, entry.target, true);

        if (rowScore > 0) {
          scoredCandidates += 1;
          if (isSelectedProj) selectedProjectHits += 1;

          const canDeepLinkToExcelTab = !entry.isStandalone && canExcelLogsTab;
          const dateHint = entry.row.submissionDate || entry.row.replyDate || '';
          const subtitleParts = [
            entry.projectName,
            entry.row.sheetName,
            entry.row.discipline || undefined,
            dateHint || undefined
          ].filter(Boolean);

          excelLogRowsAll.push({
            id: `logrow:${entry.log.id}:${entry.row.sheetIndex}:${entry.row.rowIndex}:${entry.row.code}`,
            category: 'excel-log-rows',
            scope: 'excel-logs',
            projectId: entry.log.projectId,
            projectName: entry.projectName,
            title: entry.row.description || entry.row.code || entry.row.sheetName,
            subtitle: subtitleParts.join(' • '),
            codeBadge: entry.row.code || undefined,
            revBadge: entry.row.rev ? `Rev ${entry.row.rev}` : undefined,
            statusCode: entry.row.statusCode,
            isStandalone: entry.isStandalone,
            tabLabel: canDeepLinkToExcelTab ? 'شيت اللوج' : 'معاينة البند',
            score: rowScore,
            target: canDeepLinkToExcelTab
              ? {
                  tabId: 'excel-logs',
                  projectId: entry.log.projectId,
                  logId: entry.log.id,
                  sheetIndex: entry.row.sheetIndex,
                  sheetName: entry.row.sheetName,
                  queryHint: entry.row.code || entry.row.description
                }
              : undefined,
            previewRow: {
              log: entry.log,
              row: entry.row,
              projectName: entry.projectName,
              isStandalone: entry.isStandalone
            }
          });
        }
      }
    }

    // 2. Uploaded Excel Log Files & Internal Sheets (Instant metadata search from analysisSummaryJson)
    if (canSearchExcelLogs && accessibleLogs.length > 0) {
      for (const log of accessibleLogs) {
        const standalone = isStandaloneLogProjectId(log.projectId);
        const resolvedProjectName =
          (!standalone && projectNameById.get(log.projectId)) || log.projectName || 'مشروع';
        const canDeepLinkToExcelTab = !standalone && canExcelLogsTab;
        const summary = parseExcelLogAnalysisSummary(log.analysisSummaryJson);

        // File / Project log match
        const fileScore = scoreSmartSearch(
          preparedQuery,
          [log.fileName, resolvedProjectName, log.sourceLabel],
          [log.uploaderName, summary ? summary.sheetNames.join(' ') : ''],
          true
        );
        if (fileScore > 0) {
          const targetTab: AppTabId | null = canDeepLinkToExcelTab
            ? 'excel-logs'
            : canExcelLogsDashboard
              ? 'excel-logs-dashboard'
              : canExcelLogsUploadCenter
                ? 'excel-logs-upload-center'
                : null;

          if (targetTab) {
            excelLogSheetsAll.push({
              id: `logfile:${log.id}`,
              category: 'excel-log-sheets',
              scope: 'excel-logs',
              projectId: log.projectId,
              projectName: resolvedProjectName,
              title: log.fileName,
              subtitle: [
                resolvedProjectName,
                summary ? `${summary.sheetsCount} ورقة • ${summary.totalRows.toLocaleString('en-US')} بند` : undefined
              ]
                .filter(Boolean)
                .join(' • '),
              codeBadge: log.sourceLabel || undefined,
              isStandalone: standalone,
              tabLabel:
                targetTab === 'excel-logs'
                  ? 'شيت اللوج'
                  : targetTab === 'excel-logs-dashboard'
                    ? 'لوحة اللوجات'
                    : 'مركز الرفع',
              score: fileScore,
              target: {
                tabId: targetTab,
                projectId: targetTab === 'excel-logs' ? log.projectId : undefined,
                logId: log.id
              }
            });
          }
        }

        // Individual internal sheet names & lastCode match
        if (summary?.sheets?.length) {
          for (const sheet of summary.sheets) {
            const sheetScore = scoreSmartSearch(
              preparedQuery,
              [sheet.sheetName, sheet.lastCode],
              [resolvedProjectName, log.fileName],
              true
            );
            if (sheetScore > 0) {
              const targetTab: AppTabId | null = canDeepLinkToExcelTab
                ? 'excel-logs'
                : canExcelLogsDashboard
                  ? 'excel-logs-dashboard'
                  : canExcelLogsUploadCenter
                    ? 'excel-logs-upload-center'
                    : null;

              if (targetTab) {
                excelLogSheetsAll.push({
                  id: `logsheet:${log.id}:${sheet.sheetIndex}:${sheet.sheetName}`,
                  category: 'excel-log-sheets',
                  scope: 'excel-logs',
                  projectId: log.projectId,
                  projectName: resolvedProjectName,
                  title: `${sheet.sheetName} — ${resolvedProjectName}`,
                  subtitle: [
                    `${sheet.totalRows.toLocaleString('en-US')} بند`,
                    `اعتماد ${sheet.approvalRate}%`,
                    sheet.lastCode ? `آخر كود: ${sheet.lastCode}` : undefined
                  ]
                    .filter(Boolean)
                    .join(' • '),
                  codeBadge: sheet.lastCode || sheet.sheetName,
                  isStandalone: standalone,
                  tabLabel: targetTab === 'excel-logs' ? 'شيت اللوج' : 'لوحة اللوجات',
                  score: sheetScore,
                  target: {
                    tabId: targetTab,
                    projectId: targetTab === 'excel-logs' ? log.projectId : undefined,
                    logId: log.id,
                    sheetIndex: sheet.sheetIndex,
                    sheetName: sheet.sheetName
                  }
                });
              }
            }
          }
        }
      }
    }

    // 3. Daily Reports, Report Submittals, and Report Attachments
    if (canSearchReports) {
      for (const r of reports) {
        const accessible = canAccessProject(currentUser, r.projectId) || r.senderId === currentUser.id;
        if (!accessible) continue;

        const reportTab: AppTabId | null = canReportsTab
          ? 'reports'
          : canMySubmissions && r.senderId === currentUser.id
            ? 'my-submissions'
            : null;
        if (!reportTab) continue;

        const reportDateAliases = expandDateSearchAliases(r.reportDate, todayIso, yesterdayIso);
        const reportStatusAliases = getReportStatusSearchAliases(r.status);

        // Daily Report match
        const reportScore = scoreSmartSearch(
          preparedQuery,
          [r.reportDate, r.projectName],
          [reportDateAliases, reportStatusAliases, r.senderName, r.senderEmail, r.notes],
          true
        );
        if (reportScore > 0) {
          dailyReportsAll.push({
            id: `report:${r.id}`,
            category: 'daily-reports',
            scope: 'daily-reports',
            projectId: r.projectId,
            projectName: r.projectName,
            title: `تقرير يومي — ${r.projectName}`,
            subtitle: [r.senderName, r.notes ? r.notes.slice(0, 65) : undefined]
              .filter(Boolean)
              .join(' • '),
            codeBadge: r.reportDate,
            tabLabel: reportTab === 'reports' ? 'التقارير اليومية' : 'تقديماتي',
            score: reportScore,
            target: {
              tabId: reportTab,
              projectId: r.projectId,
              reportId: r.id
            }
          });
        }

        // Submittal / IR / Ref No inside Daily Report
        const works = [...(r.submittedWorks || []), ...(r.receivedWorks || [])];
        const seenSub = new Set<string>();
        for (const item of works) {
          const code = item.submittalNumber?.trim();
          const desc = item.itemDescription?.trim();
          if (!code && !desc) continue;
          const dedupKey = `${(code || '').toLowerCase()}::${item.rev ?? ''}::${(desc || '').slice(0, 30)}`;
          if (seenSub.has(dedupKey)) continue;
          const subScore = scoreSmartSearch(
            preparedQuery,
            [code, desc],
            [r.projectName, getSubmittalStatusSearchAliases(item.status), reportDateAliases, r.senderName],
            true
          );
          if (subScore > 0) {
            seenSub.add(dedupKey);
            reportSubmittalsAll.push({
              id: `sub:report:${r.id}:${dedupKey}`,
              category: 'report-submittals',
              scope: 'daily-reports',
              projectId: r.projectId,
              projectName: r.projectName,
              title: desc || code || 'تقديمة',
              subtitle: `${r.projectName} • ${r.reportDate}`,
              codeBadge: code || undefined,
              revBadge: item.rev ? `Rev ${item.rev}` : undefined,
              statusCode: item.status,
              tabLabel: reportTab === 'reports' ? 'التقارير اليومية' : 'تقديماتي',
              score: subScore,
              target: {
                tabId: reportTab,
                projectId: r.projectId,
                reportId: r.id,
                submittalNumber: code || undefined
              }
            });
          }
        }

        // Daily Report Attachments
        for (const att of r.attachments || []) {
          if (!att?.name) continue;
          const attScore = scoreSmartSearch(
            preparedQuery,
            [att.name],
            [r.projectName, reportDateAliases],
            true
          );
          if (attScore > 0) {
            reportAttachmentsAll.push({
              id: `att:report:${r.id}:${att.id || att.name}`,
              category: 'report-attachments',
              scope: 'daily-reports',
              projectId: r.projectId,
              projectName: r.projectName,
              title: att.name,
              subtitle: `مرفق تقرير يومي • ${r.projectName} • ${r.reportDate}`,
              tabLabel: reportTab === 'reports' ? 'التقارير اليومية' : 'تقديماتي',
              score: attScore,
              target: {
                tabId: reportTab,
                projectId: r.projectId,
                reportId: r.id
              }
            });
          }
        }
      }
    }

    return {
      excelLogRowsAll,
      excelLogSheetsAll,
      reportSubmittalsAll,
      dailyReportsAll,
      reportAttachmentsAll
    };
  }, [
    normQuery,
    preparedQuery,
    selectedProjectId,
    canSearchExcelLogs,
    canSearchReports,
    canExcelLogsTab,
    canExcelLogsDashboard,
    canExcelLogsUploadCenter,
    canReportsTab,
    canMySubmissions,
    preparedLogRows,
    accessibleLogs,
    projectNameById,
    reports,
    currentUser
  ]);

  // Dynamic Project Filter Options:
  // - When searching: ONLY projects that have results matching the current query (within active scope), sorted by match count
  // - When idle (empty query): uploaded projects (with uploaded logs and/or daily reports)
  const projectFilterOptions = useMemo<ProjectFilterOption[]>(() => {
    if (!normQuery) {
      return baseUploadedProjects
        .filter((p) => {
          if (scope === 'excel-logs') return p.logsCount > 0;
          if (scope === 'daily-reports') return p.reportsCount > 0;
          return p.logsCount > 0 || p.reportsCount > 0;
        })
        .map((p) => ({
          projectId: p.projectId,
          projectName: p.projectName,
          count:
            scope === 'excel-logs'
              ? p.logsCount
              : scope === 'daily-reports'
                ? p.reportsCount
                : p.logsCount + p.reportsCount,
          isStandalone: p.isStandalone
        }));
    }

    const pools: SearchResultItem[][] =
      scope === 'excel-logs'
        ? [rawSearchLists.excelLogRowsAll, rawSearchLists.excelLogSheetsAll]
        : scope === 'daily-reports'
          ? [
              rawSearchLists.reportSubmittalsAll,
              rawSearchLists.dailyReportsAll,
              rawSearchLists.reportAttachmentsAll
            ]
          : [
              rawSearchLists.excelLogRowsAll,
              rawSearchLists.excelLogSheetsAll,
              rawSearchLists.reportSubmittalsAll,
              rawSearchLists.dailyReportsAll,
              rawSearchLists.reportAttachmentsAll
            ];

    const map = new Map<string, ProjectFilterOption>();
    for (const list of pools) {
      for (const item of list) {
        if (!item.projectId) continue;
        const existing = map.get(item.projectId);
        if (existing) {
          existing.count += 1;
        } else {
          map.set(item.projectId, {
            projectId: item.projectId,
            projectName:
              item.projectName ||
              projectNameById.get(item.projectId) ||
              'مشروع',
            count: 1,
            isStandalone: Boolean(item.isStandalone || isStandaloneLogProjectId(item.projectId))
          });
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.projectName.localeCompare(b.projectName, 'ar');
    });
  }, [normQuery, scope, rawSearchLists, baseUploadedProjects, projectNameById]);

  const totalProjectsFacetMatches = useMemo(
    () => projectFilterOptions.reduce((sum, p) => sum + p.count, 0),
    [projectFilterOptions]
  );

  const selectedProjectLabel = useMemo(() => {
    if (selectedProjectId === 'all') return null;
    const fromOptions = projectFilterOptions.find((p) => p.projectId === selectedProjectId);
    if (fromOptions) return fromOptions.projectName;
    const fromBase = baseUploadedProjects.find((p) => p.projectId === selectedProjectId);
    if (fromBase) return fromBase.projectName;
    return projectNameById.get(selectedProjectId) || 'مشروع محدد';
  }, [selectedProjectId, projectFilterOptions, baseUploadedProjects, projectNameById]);

  // Apply selectedProjectId filter on top of raw search lists
  const searchResultsBundle = useMemo(() => {
    const filterByProject = (list: SearchResultItem[]) =>
      selectedProjectId === 'all'
        ? list
        : list.filter((item) => item.projectId === selectedProjectId);

    const excelLogRows = filterByProject(rawSearchLists.excelLogRowsAll);
    const excelLogSheets = filterByProject(rawSearchLists.excelLogSheetsAll);
    const reportSubmittals = filterByProject(rawSearchLists.reportSubmittalsAll);
    const dailyReports = filterByProject(rawSearchLists.dailyReportsAll);
    const reportAttachments = filterByProject(rawSearchLists.reportAttachmentsAll);

    const rawGroups: Array<{
      id: GlobalSearchCategoryId;
      label: string;
      list: SearchResultItem[];
    }> = [
      { id: 'excel-log-rows', label: 'بنود شيتات اللوج المرفوعة', list: excelLogRows },
      { id: 'excel-log-sheets', label: 'ملفات وأوراق شيتات اللوج', list: excelLogSheets },
      { id: 'report-submittals', label: 'تقديمات التقارير اليومية (Submittal / IR)', list: reportSubmittals },
      { id: 'daily-reports', label: 'التقارير اليومية', list: dailyReports },
      { id: 'report-attachments', label: 'مرفقات التقارير اليومية', list: reportAttachments }
    ];

    const allGroups = rawGroups
      .filter((g) => g.list.length > 0)
      .map((g, orderIdx) => {
        const sorted = [...g.list].sort((a, b) => b.score - a.score);
        return {
          id: g.id,
          label: g.label,
          totalCount: sorted.length,
          topScore: sorted[0]?.score ?? 0,
          orderIdx,
          items: sorted.slice(0, MAX_PER_GROUP)
        };
      })
      .sort((a, b) => (b.topScore !== a.topScore ? b.topScore - a.topScore : a.orderIdx - b.orderIdx))
      .map(({ orderIdx: _orderIdx, ...rest }) => rest);

    const excelLogsTotal = excelLogRows.length + excelLogSheets.length;
    const dailyReportsTotal =
      reportSubmittals.length + dailyReports.length + reportAttachments.length;

    return {
      allGroups,
      excelLogsTotal,
      dailyReportsTotal
    };
  }, [rawSearchLists, selectedProjectId]);

  const groups = useMemo(() => {
    if (scope === 'all') return searchResultsBundle.allGroups;
    if (scope === 'excel-logs') {
      return searchResultsBundle.allGroups.filter(
        (g) => g.id === 'excel-log-rows' || g.id === 'excel-log-sheets'
      );
    }
    return searchResultsBundle.allGroups.filter(
      (g) =>
        g.id === 'report-submittals' ||
        g.id === 'daily-reports' ||
        g.id === 'report-attachments'
    );
  }, [scope, searchResultsBundle.allGroups]);

  const flatItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const itemIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    flatItems.forEach((item, idx) => map.set(item.id, idx));
    return map;
  }, [flatItems]);

  const totalMatches = useMemo(
    () => groups.reduce((sum, g) => sum + g.totalCount, 0),
    [groups]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [normQuery, scope, selectedProjectId]);

  const closeAll = useCallback(() => {
    setIsDesktopOpen(false);
    setIsMobileModalOpen(false);
    setIsProjectMenuOpen(false);
  }, []);

  const handleSelect = useCallback(
    (item: SearchResultItem) => {
      recordRecentSearch(query);
      if (item.target) {
        onSelectResult(item.target);
        closeAll();
        setQuery('');
      } else if (item.previewRow) {
        setPreviewModalData(item.previewRow);
        setCopiedCode(false);
        closeAll();
      }
    },
    [onSelectResult, closeAll, query, recordRecentSearch]
  );

  const handleOpenQuickPreview = useCallback(
    (e: React.MouseEvent, preview: ExcelLogRowPreviewData) => {
      e.stopPropagation();
      recordRecentSearch(query);
      setPreviewModalData(preview);
      setCopiedCode(false);
      closeAll();
    },
    [closeAll, query, recordRecentSearch]
  );

  const handleDownloadPreviewLog = async () => {
    if (!previewModalData || isDownloadingPreview) return;
    setIsDownloadingPreview(true);
    try {
      await dataService.downloadSharedExcelLogFile(previewModalData.log);
    } catch {
      // ignore download errors silently in quick preview
    } finally {
      setIsDownloadingPreview(false);
    }
  };

  const handleCopyPreviewCode = async () => {
    const text = previewModalData?.row.code || previewModalData?.row.baseCode;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  // Global Ctrl+K / Cmd+K shortcut + mobile dock trigger event
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (window.innerWidth < 768) {
          setIsMobileModalOpen(true);
        } else {
          desktopInputRef.current?.focus();
          setIsDesktopOpen(true);
        }
      }
    };
    const handleOpenSearchEvent = () => {
      if (window.innerWidth < 768) {
        setIsMobileModalOpen(true);
      } else {
        desktopInputRef.current?.focus();
        setIsDesktopOpen(true);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    window.addEventListener('tiemas:open-global-search', handleOpenSearchEvent);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
      window.removeEventListener('tiemas:open-global-search', handleOpenSearchEvent);
    };
  }, []);

  // Click outside desktop dropdown
  useEffect(() => {
    if (!isDesktopOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (desktopContainerRef.current && !desktopContainerRef.current.contains(e.target as Node)) {
        setIsDesktopOpen(false);
        setIsProjectMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isDesktopOpen]);

  // Click outside project filter menu
  useEffect(() => {
    if (!isProjectMenuOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target as Node)) {
        setIsProjectMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isProjectMenuOpen]);

  // Autofocus mobile modal input
  useEffect(() => {
    if (isMobileModalOpen) {
      const timer = setTimeout(() => {
        mobileInputRef.current?.focus();
      }, 30);
      return () => clearTimeout(timer);
    }
  }, [isMobileModalOpen]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAll();
      return;
    }
    if (flatItems.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIsDesktopOpen(true);
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const targetItem = flatItems[activeIndex] || flatItems[0];
      if (targetItem) handleSelect(targetItem);
    }
  };

  const renderScopeBar = () => (
    <div className="px-3 py-2 border-b border-slate-100 dark:border-[#2A2B30] bg-slate-50/70 dark:bg-[#131417] flex flex-wrap items-center justify-between gap-2 shrink-0 relative z-20">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="inline-flex items-center gap-1 bg-slate-200/70 dark:bg-[#1A1B1F] p-0.5 rounded-lg">
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
              scope === 'all'
                ? 'bg-white dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-slate-900 dark:text-[#F8F9FA] shadow-xs'
                : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            الكل
            {normQuery && (
              <span className="mr-1 text-[10px] opacity-80 tabular-nums">
                ({searchResultsBundle.excelLogsTotal + searchResultsBundle.dailyReportsTotal})
              </span>
            )}
          </button>
          {canSearchExcelLogs && (
            <button
              type="button"
              onClick={() => setScope('excel-logs')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                scope === 'excel-logs'
                  ? 'bg-white dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-slate-900 dark:text-[#F8F9FA] shadow-xs'
                  : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileSpreadsheet className="w-3 h-3" />
              <span>شيتات اللوج</span>
              {normQuery && (
                <span className="text-[10px] opacity-80 tabular-nums">
                  ({searchResultsBundle.excelLogsTotal})
                </span>
              )}
            </button>
          )}
          {canSearchReports && (
            <button
              type="button"
              onClick={() => setScope('daily-reports')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                scope === 'daily-reports'
                  ? 'bg-white dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-slate-900 dark:text-[#F8F9FA] shadow-xs'
                  : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileText className="w-3 h-3" />
              <span>التقارير اليومية</span>
              {normQuery && (
                <span className="text-[10px] opacity-80 tabular-nums">
                  ({searchResultsBundle.dailyReportsTotal})
                </span>
              )}
            </button>
          )}
        </div>

        {/* Dynamic Project Filter (right next to Daily Reports) */}
        <div ref={projectMenuRef} className="relative">
          <div
            className={`inline-flex items-center rounded-lg border transition-colors ${
              selectedProjectId !== 'all'
                ? 'bg-violet-50 dark:bg-[#1E2027] border-violet-300 dark:border-[#3F434F] text-violet-800 dark:text-[#D6D8DE]'
                : 'bg-slate-200/70 dark:bg-[#1A1B1F] border-slate-200/80 dark:border-[#2A2B30] text-slate-700 dark:text-[#D6D8DE] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <button
              type="button"
              onClick={() => setIsProjectMenuOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold cursor-pointer"
              title="تصفية النتائج حسب المشروع"
            >
              <Building2 className="w-3 h-3 shrink-0" />
              <span className="max-w-[125px] truncate">
                {selectedProjectLabel || 'المشروع'}
              </span>
              {selectedProjectId === 'all' && normQuery && projectFilterOptions.length > 0 && (
                <span className="px-1 py-0.2 rounded bg-violet-100 dark:bg-[#1E2027] text-violet-800 dark:text-[#D6D8DE] text-[10px] font-extrabold tabular-nums">
                  {projectFilterOptions.length}
                </span>
              )}
              <ChevronDown
                className={`w-3 h-3 shrink-0 transition-transform ${
                  isProjectMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {selectedProjectId !== 'all' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedProjectId('all');
                  setIsProjectMenuOpen(false);
                }}
                title="إلغاء فلتر المشروع"
                aria-label="إلغاء فلتر المشروع"
                className="pl-1.5 pr-1 py-1 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {isProjectMenuOpen && (
            <div className="absolute top-full mt-1.5 right-0 w-64 max-h-64 overflow-y-auto rounded-xl bg-white dark:bg-[#131417] border border-slate-200 dark:border-[#2A2B30] shadow-2xl z-50 py-1 text-right">
              <div className="px-3 py-1.5 border-b border-slate-100 dark:border-[#2A2B30] flex items-center justify-between text-[10px] font-bold text-slate-500 dark:text-[#A3A6B0]">
                <span>
                  {normQuery ? 'المشاريع المرتبطة بكلمة البحث' : 'المشاريع المرفوعة'}
                </span>
                <span className="tabular-nums">{projectFilterOptions.length}</span>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedProjectId('all');
                  setIsProjectMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-[11px] font-bold transition-colors cursor-pointer ${
                  selectedProjectId === 'all'
                    ? 'bg-blue-50 dark:bg-[#1E2027] text-blue-700 dark:text-[#D6D8DE]'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1E1F24]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {selectedProjectId === 'all' ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <span className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>كل المشاريع</span>
                </span>
                {normQuery && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#222329] text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
                    {totalProjectsFacetMatches}
                  </span>
                )}
              </button>

              {projectFilterOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-[11px] text-slate-400 dark:text-slate-500">
                  {normQuery
                    ? 'لا توجد مشاريع مرتبطة بكلمة البحث الحالية'
                    : 'لا توجد مشاريع مرفوعة حالياً'}
                </div>
              ) : (
                <div className="divide-y divide-slate-100/70 dark:divide-[#202127]">
                  {projectFilterOptions.map((proj) => {
                    const isSelected = selectedProjectId === proj.projectId;
                    return (
                      <button
                        key={proj.projectId}
                        type="button"
                        onClick={() => {
                          setSelectedProjectId(proj.projectId);
                          setIsProjectMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-violet-50 dark:bg-[#1E2027] text-violet-800 dark:text-[#D6D8DE] font-bold'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1E1F24]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          {isSelected ? (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                          )}
                          <span className="truncate">{proj.projectName}</span>
                          {proj.isStandalone && (
                            <span className="px-1 py-0.2 rounded bg-violet-50 dark:bg-violet-500/10 border border-violet-200/70 dark:border-violet-500/25 text-[9px] font-bold text-violet-700 dark:text-violet-300 shrink-0">
                              مركز الرفع
                            </span>
                          )}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#222329] text-[10px] font-bold text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                          {proj.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {canSearchExcelLogs && indexStats.totalLogs > 0 && (
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 dark:text-[#A3A6B0]">
          {syncProgress?.isSyncing ? (
            <span className="inline-flex items-center gap-1 text-violet-700 dark:text-[#D6D8DE]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>
                فهرسة اللوجات ({syncProgress.completed}/{syncProgress.total})
              </span>
            </span>
          ) : (
            <>
              <span className="tabular-nums">
                مُفهرس: {indexStats.indexedLogs}/{indexStats.totalLogs} لوج
                {indexStats.totalRows > 0
                  ? ` (${indexStats.totalRows.toLocaleString('en-US')} بند)`
                  : ''}
              </span>
              <button
                type="button"
                onClick={() => triggerIndexSync(true)}
                title="إعادة فهرسة شيتات اللوج المرفوعة"
                className="p-1 rounded-md hover:bg-slate-200/80 dark:hover:bg-[#2A2B30] text-slate-500 hover:text-slate-800 dark:text-[#A3A6B0] dark:hover:text-[#F8F9FA] transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );

  const renderResultsList = () => {
    if (!normQuery) {
      return (
        <div className={`flex flex-col min-h-0 flex-1 ${isProjectMenuOpen ? 'min-h-[260px]' : ''}`}>
          {renderScopeBar()}
          <div className="p-3 space-y-2.5 overflow-y-auto">
            {recentSearches.length > 0 && (
              <div className="space-y-1.5">
                <div className="px-1.5 flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    <span>آخر عمليات البحث</span>
                  </span>
                  <button
                    type="button"
                    onClick={clearRecentSearches}
                    className="text-[11px] font-semibold text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                  >
                    مسح الكل
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 px-1">
                  {recentSearches.map((term) => (
                    <div
                      key={term}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-[#1A1B1F] border border-slate-200/80 dark:border-[#2A2B30] text-xs text-slate-700 dark:text-slate-200 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(term);
                          setIsDesktopOpen(true);
                        }}
                        className="px-2.5 py-1 hover:bg-blue-50 dark:hover:bg-[#2C2F38] hover:text-blue-700 dark:hover:text-[#F8F9FA] font-semibold cursor-pointer transition-colors"
                      >
                        {term}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRecentSearch(term);
                        }}
                        aria-label={`حذف ${term}`}
                        className="pl-1.5 pr-1 py-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="px-2 py-2.5 text-center text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              ابحث داخل <span className="font-bold text-slate-700 dark:text-[#D6D8DE]">شيتات اللوج المرفوعة</span> و<span className="font-bold text-slate-700 dark:text-slate-200">التقارير اليومية</span> برقم الكود (<span dir="ltr" className="font-mono font-bold">IR / SD / MS / RFI</span>)، الوصف، اسم الورقة، الحالة (<span className="font-bold">معتمد / معلق / مرفوض</span>)، أو التاريخ (<span className="font-bold">اليوم / أمس</span>).
            </div>
          </div>
        </div>
      );
    }

    if (groups.length === 0) {
      return (
        <div className="flex flex-col min-h-0 flex-1">
          {renderScopeBar()}
          <div className="px-4 py-8 text-center overflow-y-auto">
            <Search className="w-7 h-7 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
            <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
              لا توجد نتائج مطابقة لـ «{query.trim()}»
              {selectedProjectLabel ? ` داخل مشروع «${selectedProjectLabel}»` : ''}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              {syncProgress?.isSyncing
                ? 'جاري استكمال فهرسة شيتات اللوج، ستظهر النتائج تلقائياً فور اكتمال الفهرسة...'
                : 'جرّب البحث بجزء من الكود أو كلمة أخرى، أو بدّل بين شيتات اللوج والتقارير اليومية.'}
            </p>
            {selectedProjectId !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedProjectId('all')}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-50 dark:bg-[#1E2027] border border-violet-300 dark:border-[#3F434F] text-violet-800 dark:text-[#D6D8DE] text-xs font-bold hover:bg-violet-100 dark:hover:bg-[#2C2F38] transition-colors cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>البحث في كل المشاريع ({totalProjectsFacetMatches})</span>
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col min-h-0 flex-1">
        {renderScopeBar()}
        <div className="divide-y divide-slate-100 dark:divide-[#2A2B30] overflow-y-auto flex-1">
          {groups.map((group) => (
            <div key={group.id} className="py-1.5">
              <div className="px-3.5 py-1 flex items-center justify-between gap-2 text-[11px] font-bold text-slate-500 dark:text-[#A3A6B0]">
                <span>{group.label}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1E1F24] text-slate-600 dark:text-slate-300 tabular-nums">
                  {group.totalCount}
                </span>
              </div>
              <div className="space-y-0.5 px-1.5">
                {group.items.map((item) => {
                  const idx = itemIndexMap.get(item.id) ?? -1;
                  const isActive = idx === activeIndex;
                  const statusMeta = getStatusBadgeMeta(item.statusCode);
                  return (
                    <div
                      key={item.id}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(item)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelect(item);
                        }
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-right transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-blue-50 dark:bg-[#1E2027] text-blue-950 dark:text-[#F4F4F6]'
                          : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1A1B1F]'
                      }`}
                    >
                      <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#1E1F24] flex items-center justify-center shrink-0">
                        {getCategoryIcon(item.category)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          {item.codeBadge && (
                            <span
                              dir="ltr"
                              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#222329] border border-slate-200/80 dark:border-[#34353D] text-[10px] font-mono font-bold text-slate-800 dark:text-[#D6D8DE] shrink-0"
                            >
                              {item.codeBadge}
                            </span>
                          )}
                          {statusMeta && (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-extrabold shrink-0 ${statusMeta.className}`}
                            >
                              {statusMeta.label}
                            </span>
                          )}
                          {item.revBadge && (
                            <span
                              dir="ltr"
                              className="px-1 py-0.5 rounded bg-slate-100 dark:bg-[#1E1F24] text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-400 shrink-0"
                            >
                              {item.revBadge}
                            </span>
                          )}
                          {item.isStandalone && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-50 dark:bg-violet-500/10 border border-violet-200/80 dark:border-violet-500/25 text-[9px] font-bold text-violet-700 dark:text-violet-300 shrink-0">
                              <CloudUpload className="w-2.5 h-2.5" />
                              مركز الرفع
                            </span>
                          )}
                          <span
                            dir={item.category === 'report-attachments' ? 'ltr' : 'auto'}
                            className={`text-xs font-bold truncate ${
                              item.category === 'report-attachments' ? 'font-mono' : ''
                            }`}
                          >
                            {item.title}
                          </span>
                        </div>
                        {item.subtitle && (
                          <p className="text-[11px] text-slate-500 dark:text-[#A3A6B0] truncate mt-0.5">
                            {item.subtitle}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0 text-[10px] font-bold text-slate-500 dark:text-[#A3A6B0]">
                        {item.previewRow && item.target && (
                          <button
                            type="button"
                            onClick={(e) => handleOpenQuickPreview(e, item.previewRow!)}
                            title="معاينة سريعة لتفاصيل البند"
                            className="p-1 rounded-md hover:bg-slate-200/80 dark:hover:bg-[#2A2B30] text-slate-500 hover:text-blue-700 dark:text-[#A3A6B0] dark:hover:text-[#F8F9FA] transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <span className="hidden sm:inline">{item.tabLabel}</span>
                        <ArrowUpLeft className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="px-3.5 py-2 bg-slate-50/80 dark:bg-[#131417] flex items-center justify-between text-[11px] text-slate-500 dark:text-[#A3A6B0]">
            <span>
              إجمالي النتائج:{' '}
              <strong className="text-slate-700 dark:text-slate-200 tabular-nums">
                {totalMatches}
              </strong>
            </span>
            <span className="hidden sm:inline">↑↓ للتنقل • Enter للفتح • Esc للإغلاق</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop / Tablet Inline Search Bar */}
      <div
        ref={desktopContainerRef}
        className="hidden md:block relative flex-1 min-w-0 max-w-md mx-1 lg:mx-3"
      >
        <div
          className={`flex items-center gap-2 h-9 px-3 rounded-xl border transition-all ${
            isDesktopOpen
              ? 'bg-white dark:bg-[#15161A] border-blue-500 dark:border-[#3F434F] ring-2 ring-blue-500/20 dark:ring-[#555A69]/40'
              : 'bg-slate-100/90 dark:bg-[#131417] border-slate-200/80 dark:border-[#2A2B30] hover:border-slate-300 dark:hover:border-[#3A3B44]'
          }`}
        >
          <Search className="w-4 h-4 text-slate-400 dark:text-[#A3A6B0] shrink-0" />
          <input
            ref={desktopInputRef}
            type="text"
            value={query}
            onFocus={() => setIsDesktopOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsDesktopOpen(true);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="بحث في شيتات اللوج والتقارير اليومية..."
            aria-label="بحث في شيتات اللوج المرفوعة والتقارير اليومية"
            className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          {syncProgress?.isSyncing && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-500 dark:text-[#D6D8DE] shrink-0" />
          )}
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                desktopInputRef.current?.focus();
              }}
              className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
              aria-label="مسح البحث"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd
              dir="ltr"
              className="hidden xl:inline-flex items-center px-1.5 py-0.5 rounded bg-white/80 dark:bg-[#1E1F24] border border-slate-200 dark:border-[#2F3037] text-[10px] font-mono font-bold text-slate-400 shrink-0"
            >
              Ctrl+K
            </kbd>
          )}
        </div>

        {isDesktopOpen && (
          <div className="absolute top-full mt-2 right-0 w-[min(94vw,660px)] max-h-[72vh] flex flex-col rounded-2xl bg-white dark:bg-[#0E0F12] border border-slate-200 dark:border-[#2A2B30] shadow-2xl z-50">
            {renderResultsList()}
          </div>
        )}
      </div>

      {/* Mobile Compact Search Trigger */}
      <button
        type="button"
        onClick={() => setIsMobileModalOpen(true)}
        className="md:hidden w-7 h-7 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg sm:rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors touch-manipulation shrink-0 cursor-pointer"
        aria-label="بحث في شيتات اللوج والتقارير اليومية"
        title="بحث في شيتات اللوج والتقارير اليومية"
      >
        <Search className="w-4 h-4 sm:w-5 sm:h-5" />
      </button>

      {/* Mobile Full-Width Search Overlay */}
      {isMobileModalOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden bg-slate-950/65 backdrop-blur-xs flex flex-col p-3"
          onClick={closeAll}
        >
          <div
            className="w-full max-h-[86vh] flex flex-col rounded-2xl bg-white dark:bg-[#0E0F12] border border-slate-200 dark:border-[#2A2B30] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-b border-slate-200 dark:border-[#2A2B30] flex items-center gap-2">
              <Search className="w-4 h-4 text-blue-600 dark:text-[#D6D8DE] shrink-0" />
              <input
                ref={mobileInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="بحث في شيتات اللوج والتقارير اليومية..."
                aria-label="بحث في شيتات اللوج المرفوعة والتقارير اليومية"
                className="w-full min-w-0 bg-transparent text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    mobileInputRef.current?.focus();
                  }}
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  aria-label="مسح البحث"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={closeAll}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1E1F24] text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
              >
                إغلاق
              </button>
            </div>
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{renderResultsList()}</div>
          </div>
        </div>
      )}

      {/* Quick Row Preview Modal (for Standalone Upload Center logs or quick peek) */}
      {previewModalData && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPreviewModalData(null)}
        >
          <div
            className="w-full max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131417] border-t sm:border border-slate-200 dark:border-[#2A2B30] shadow-2xl text-right pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-[#2A2B30] flex items-start justify-between gap-3 bg-slate-50/80 dark:bg-[#15161A]">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <FileSpreadsheet className="w-4 h-4 text-violet-600 dark:text-[#D6D8DE] shrink-0" />
                  <span className="text-xs font-extrabold text-slate-900 dark:text-[#F4F4F6] truncate">
                    تفاصيل بند شيت اللوج
                  </span>
                  {previewModalData.isStandalone && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-500/15 border border-violet-200 dark:border-violet-500/30 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                      <CloudUpload className="w-3 h-3" />
                      مشروع مستقل (مركز الرفع)
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-[#A3A6B0] mt-1 truncate">
                  {previewModalData.projectName} • {previewModalData.log.fileName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModalData(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#2A2B30] transition-colors cursor-pointer shrink-0"
                aria-label="إغلاق المعاينة"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 space-y-3.5 max-h-[68vh] overflow-y-auto">
              {/* Primary Code + Status strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-[#1A1B1F] border border-slate-200/80 dark:border-[#2A2B30]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    dir="ltr"
                    className="text-sm font-mono font-extrabold text-slate-900 dark:text-[#D6D8DE]"
                  >
                    {previewModalData.row.code || 'بدون كود'}
                  </span>
                  {previewModalData.row.rev && (
                    <span
                      dir="ltr"
                      className="px-2 py-0.5 rounded bg-slate-200/80 dark:bg-[#2A2B30] text-[11px] font-mono font-bold text-slate-700 dark:text-slate-300"
                    >
                      Rev {previewModalData.row.rev}
                    </span>
                  )}
                  {previewModalData.row.code && (
                    <button
                      type="button"
                      onClick={() => void handleCopyPreviewCode()}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#2A2B30] cursor-pointer transition-colors"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-500" />
                          <span>تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>نسخ</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg border text-xs font-extrabold ${
                    getStatusBadgeMeta(previewModalData.row.statusCode)?.className ||
                    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700'
                  }`}
                >
                  {getStatusFullArabicLabel(previewModalData.row.statusCode)}
                </span>
              </div>

              {/* Description */}
              {previewModalData.row.description && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-[#A3A6B0]">
                    وصف البند
                  </div>
                  <p className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-[#F4F4F6] leading-relaxed bg-slate-50/70 dark:bg-[#15161A] p-3 rounded-xl border border-slate-200/70 dark:border-[#2A2B30]">
                    {previewModalData.row.description}
                  </p>
                </div>
              )}

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#15161A] border border-slate-200/70 dark:border-[#2A2B30]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A3A6B0]">الورقة الداخلية</div>
                  <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                    {previewModalData.row.sheetName}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#15161A] border border-slate-200/70 dark:border-[#2A2B30]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A3A6B0]">التخصص</div>
                  <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                    {previewModalData.row.discipline || '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#15161A] border border-slate-200/70 dark:border-[#2A2B30]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A3A6B0]">رقم الصف في الشيت</div>
                  <div className="text-xs font-mono font-extrabold text-slate-800 dark:text-slate-100 mt-0.5">
                    #{previewModalData.row.rowIndex}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#15161A] border border-slate-200/70 dark:border-[#2A2B30]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A3A6B0]">تاريخ التقديم</div>
                  <div dir="ltr" className="text-xs font-mono font-bold text-slate-800 dark:text-slate-100 mt-0.5 text-right">
                    {previewModalData.row.submissionDate || '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#15161A] border border-slate-200/70 dark:border-[#2A2B30]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A3A6B0]">تاريخ الرد</div>
                  <div dir="ltr" className="text-xs font-mono font-bold text-slate-800 dark:text-slate-100 mt-0.5 text-right">
                    {previewModalData.row.replyDate || '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#15161A] border border-slate-200/70 dark:border-[#2A2B30]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A3A6B0]">الموقع / المنطقة</div>
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                    {previewModalData.row.location || '—'}
                  </div>
                </div>
              </div>

              {previewModalData.row.remarks && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-[#A3A6B0]">ملاحظات</div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-[#15161A] p-2.5 rounded-xl border border-slate-200/70 dark:border-[#2A2B30]">
                    {previewModalData.row.remarks}
                  </p>
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div className="px-4 py-3 border-t border-slate-200 dark:border-[#2A2B30] bg-slate-50/80 dark:bg-[#15161A] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {!previewModalData.isStandalone && canExcelLogsTab && (
                  <button
                    type="button"
                    onClick={() => {
                      const d = previewModalData;
                      setPreviewModalData(null);
                      onSelectResult({
                        tabId: 'excel-logs',
                        projectId: d.log.projectId,
                        logId: d.log.id,
                        sheetIndex: d.row.sheetIndex,
                        sheetName: d.row.sheetName,
                        queryHint: d.row.code || d.row.description
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-xs font-extrabold cursor-pointer transition-colors"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>فتح في شيت اللوج</span>
                  </button>
                )}
                {canExcelLogsDashboard && (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewModalData(null);
                      onSelectResult({ tabId: 'excel-logs-dashboard' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-200/80 hover:bg-slate-200 dark:bg-[#222329] dark:hover:bg-[#2A2B30] text-slate-800 dark:text-slate-100 text-xs font-bold cursor-pointer transition-colors"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>لوحة تحليل اللوجات</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownloadPreviewLog()}
                  disabled={isDownloadingPreview}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-[#34353D] bg-white dark:bg-[#1A1B1F] hover:bg-slate-50 dark:hover:bg-[#202127] text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
                >
                  {isDownloadingPreview ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>تحميل الشيت</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModalData(null)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer transition-colors"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
