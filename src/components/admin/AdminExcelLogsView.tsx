import React, { useState, useMemo, useRef, useEffect } from 'react';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import {
  FileSpreadsheet,
  Upload,
  Search,
  Download,
  SlidersHorizontal,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Eye,
  X,
  Trash2,
  Layers,
  Plus,
  Copy,
  Check,
  Hash,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  PieChart as PieChartIcon,
  LayoutGrid,
  Calendar,
  GitBranch,
  RotateCcw,
  Building2,
  CloudDownload,
  FileDown,
  Share2,
  Printer,
  RefreshCw,
  FileText,
  Clock,
  XCircle
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';
import {
  UserProfile,
  SubmittalStatusCode,
  Project,
  SiteDeliverable,
  DailyReport,
  ReportAttachment,
  SharedExcelLogFile,
  ExcelLogAnalysisSummary
} from '../../types';
import { SUBMITTAL_STATUS_CONFIG, MAX_PDF_FILE_SIZE_BYTES } from '../../config';
import { dataService, formatFirestoreError } from '../../services/dataService';
import {
  R2UploadProgressMeta,
  isR2UploadAbortedError,
  uploadBlobToR2,
  fetchR2FileBlob,
  deleteR2Object,
  listProjectArchiveFiles,
  uploadProjectArchiveFile,
  ProjectArchiveFileItem
} from '../../services/r2Storage';
import { UploadProgressCard } from '../common/UploadProgressCard';
import { GlassKpiStage, GlassKpiCard } from '../common/GlassKpiCards';
import { MobileFilterDrawer } from '../common/MobileFilterDrawer';
import {
  parseDriveExcelWorkbook,
  getEffectiveSheetHeaders,
  autoDetectColumnMapping,
  analyzeWorkbook,
  summarizeAnalyzedSheets,
  normalizeCodeGroupKey,
  resolveLatestRowsPerSerial,
  buildWorkbookDateSummary,
  isDateFilterActive,
  describeDateFilter,
  exportExtractedLogsToExcel,
  exportWorkbookSummaryToExcel,
  ARABIC_MONTH_NAMES,
  ParsedWorkbookData,
  LogColumnMapping,
  ExtractedLogRow,
  SheetOverrideConfig,
  SheetAnalytics,
  DateFilterConfig,
  DateFilterMode
} from '../../utils/driveLogParser';
import {
  WorkbookSheetFilterPopover,
  WorkbookActiveSheetChips
} from './ExcelLogItemFilter';
import {
  formatFileSize,
  getExcelMimeType,
  isExcelFile,
  isExcelFileName,
  validateUploadedFile
} from '../../utils/pdfUtils';
import {
  SheetScanFileMeta,
  StoredProjectExcelFile,
  loadAllStoredExcelFiles,
  saveStoredExcelFile,
  deleteStoredExcelFile,
  clearAllStoredExcelFiles
} from '../../utils/excelLogsStorage';
import {
  getAccessibleProjects,
  canAccessProject,
  canAccessTab,
  canUserEdit,
  canAccessProjectArchive,
  resolveArchiveProjectCode,
  canExportPdf
} from '../../utils/accessControl';
import {
  buildStandaloneProjectsFromLogs,
  classifyLogSheetCategory,
  doesSheetMatchItemFilter,
  ExcelLogNavigationIntent,
  isStandaloneLogProjectId
} from '../../utils/excelLogAnalytics';
import {
  buildLinkedPdfFileName,
  indexArchiveFilesForLogMatching,
  isIgnoredSystemFileName,
  matchLogRowToR2Files,
  matchSheetSummaryToR2Incoming,
  normalizeCodeForMatching,
  RowR2MatchResult
} from '../../utils/archiveLogMatcher';
import { ArchiveFilePreviewModal } from './ArchiveFilePreviewModal';
import {
  generateExcelLogsAllProjectsPdfBlob,
  generateExcelLogsWorkbookPdfBlob,
  generateExcelLogsSheetPdfBlob,
  buildExcelLogsSheetPrintableHtmlChunks,
  triggerPdfDownload,
  shareOrDownloadPdf,
  printHtmlViaHiddenIframe
} from '../../utils/pdfReportExporter';
import { saveSearchIndexFromParsedWorkbook } from '../../utils/excelLogSearchIndex';

interface Props {
  currentUser: UserProfile;
  projects: Project[];
  siteDeliverables?: SiteDeliverable[];
  reports?: DailyReport[];
  selectedProjectId?: string;
  projectSelectionTick?: number;
  initialTargetLogId?: string;
  initialTargetSheetIndex?: number;
  initialTargetSheetName?: string;
  initialSearchQuery?: string;
  searchNavigationTick?: number;
  dashboardNavIntent?: ExcelLogNavigationIntent | null;
  onOpenDashboard?: () => void;
  onDismissDashboardContext?: () => void;
}

interface UploadedExcelWorkbook {
  id: string;
  projectId: string;
  fileName: string;
  fileSize: number;
  uploadedAt: string;
  savedAtMs: number;
  buffer?: ArrayBuffer;
  sourceLabel?: string;
  remoteKey?: string;
  uploadedBy?: string;
  uploaderName?: string;
  r2Key?: string;
  storageMode?: 'firestore_chunks' | 'r2';
  updatedAtIso?: string;
  isCloudSynced?: boolean;
  cloudRecord?: SharedExcelLogFile;
  workbook: ParsedWorkbookData;
  sheetOverrides: Record<number, SheetOverrideConfig>;
  sheetScanFiles?: Record<string, SheetScanFileMeta>;
  excludedSheetIndices: number[];
}

function formatCloudUpdatedAtArabic(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 16);
  try {
    return dt.toLocaleString('ar-EG', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

const SCAN_FILES_META_KEY = '__scanFiles__';

function parseSheetOverridesJson(raw?: string): Record<number, SheetOverrideConfig> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<number, SheetOverrideConfig> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (key === SCAN_FILES_META_KEY) continue;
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

function parseSheetScanFilesJson(raw?: string): Record<string, SheetScanFileMeta> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const scans = (parsed as Record<string, unknown>)[SCAN_FILES_META_KEY];
    if (!scans || typeof scans !== 'object') return {};
    const result: Record<string, SheetScanFileMeta> = {};
    for (const [key, value] of Object.entries(scans as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const item = value as Partial<SheetScanFileMeta>;
      if (typeof item.fileName === 'string' && typeof item.r2Key === 'string' && item.r2Key) {
        result[key] = {
          fileName: item.fileName,
          r2Key: item.r2Key,
          ...(typeof item.fileSize === 'number' ? { fileSize: item.fileSize } : {}),
          ...(typeof item.uploadedAt === 'string' ? { uploadedAt: item.uploadedAt } : {}),
          ...(typeof item.uploadedByName === 'string' ? { uploadedByName: item.uploadedByName } : {})
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function buildOverridesPayloadWithScans(
  overrides: Record<number, SheetOverrideConfig>,
  scanFiles?: Record<string, SheetScanFileMeta>
): Record<string | number, unknown> {
  const payload: Record<string | number, unknown> = { ...overrides };
  if (scanFiles && Object.keys(scanFiles).length > 0) {
    payload[SCAN_FILES_META_KEY] = scanFiles;
  }
  return payload;
}

function parseAnalysisSummaryJson(raw?: string): ExcelLogAnalysisSummary | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ExcelLogAnalysisSummary>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.totalRows !== 'number') {
      return null;
    }
    return {
      sheetsCount: typeof parsed.sheetsCount === 'number' ? parsed.sheetsCount : 0,
      sheetNames: Array.isArray(parsed.sheetNames) ? parsed.sheetNames.filter((s): s is string => typeof s === 'string') : [],
      totalRows: parsed.totalRows,
      totalRawRows: typeof parsed.totalRawRows === 'number' ? parsed.totalRawRows : parsed.totalRows,
      totalSupersededRevisions:
        typeof parsed.totalSupersededRevisions === 'number' ? parsed.totalSupersededRevisions : 0,
      approvedCount: typeof parsed.approvedCount === 'number' ? parsed.approvedCount : 0,
      pendingCount: typeof parsed.pendingCount === 'number' ? parsed.pendingCount : 0,
      rejectedCount: typeof parsed.rejectedCount === 'number' ? parsed.rejectedCount : 0,
      otherCount: typeof parsed.otherCount === 'number' ? parsed.otherCount : 0,
      approvalRate: typeof parsed.approvalRate === 'number' ? parsed.approvalRate : 0,
      statusCounts: {
        A: parsed.statusCounts?.A ?? 0,
        B: parsed.statusCounts?.B ?? 0,
        W: parsed.statusCounts?.W ?? 0,
        C: parsed.statusCounts?.C ?? 0,
        D: parsed.statusCounts?.D ?? 0,
        H: parsed.statusCounts?.H ?? 0,
        OTHER: parsed.statusCounts?.OTHER ?? 0
      },
      sheets: Array.isArray(parsed.sheets) ? parsed.sheets : [],
      analyzedAt: typeof parsed.analyzedAt === 'string' ? parsed.analyzedAt : ''
    };
  } catch {
    return null;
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

interface RemoteProjectExcelSource {
  key: string;
  projectId: string;
  fileName: string;
  fileSize?: number;
  sourceType: 'deliverable' | 'report';
  sourceLabel: string;
  dateLabel: string;
  senderName: string;
  deliverable?: SiteDeliverable;
  reportId?: string;
  attachment?: ReportAttachment;
}

const MAPPING_FIELD_LABELS: { key: keyof LogColumnMapping; label: string }[] = [
  { key: 'submittalNumber', label: 'الكود / رقم التقديم' },
  { key: 'lastCode', label: 'Last Code (آخر كود)' },
  { key: 'description', label: 'وصف البند / الموضوع' },
  { key: 'status', label: 'الموقف / كود الاعتماد' },
  { key: 'rev', label: 'المراجعة (REV)' },
  { key: 'discipline', label: 'التخصص' },
  { key: 'docType', label: 'النوع' },
  { key: 'submissionDate', label: 'تاريخ التقديم' },
  { key: 'replyDate', label: 'تاريخ الرد' },
  { key: 'location', label: 'الموقع / الدور' },
  { key: 'remarks', label: 'ملاحظات' }
];

const ROWS_PER_PAGE = 100;

const DEFAULT_DATE_FILTER: DateFilterConfig = {
  mode: 'all',
  field: 'submissionDate',
  year: '',
  month: '',
  quarter: '1',
  fromDate: '',
  toDate: ''
};

const ARABIC_MONTH_OPTIONS: { value: string; label: string }[] = [
  { value: '01', label: '01 — يناير' },
  { value: '02', label: '02 — فبراير' },
  { value: '03', label: '03 — مارس' },
  { value: '04', label: '04 — أبريل' },
  { value: '05', label: '05 — مايو' },
  { value: '06', label: '06 — يونيو' },
  { value: '07', label: '07 — يوليو' },
  { value: '08', label: '08 — أغسطس' },
  { value: '09', label: '09 — سبتمبر' },
  { value: '10', label: '10 — أكتوبر' },
  { value: '11', label: '11 — نوفمبر' },
  { value: '12', label: '12 — ديسمبر' }
];

const STATUS_CHART_META: {
  key: SubmittalStatusCode | 'OTHER';
  label: string;
  shortLabel: string;
  color: string;
}[] = [
  { key: 'A', label: 'A — معتمد', shortLabel: 'معتمد (A)', color: 'var(--chart-code-a)' },
  { key: 'B', label: 'B — معتمد بملاحظات', shortLabel: 'بملاحظات (B)', color: 'var(--chart-code-b)' },
  { key: 'W', label: 'W — تحت المراجعة', shortLabel: 'مراجعة (W)', color: 'var(--chart-code-w)' },
  { key: 'C', label: 'C — يُعاد التقديم', shortLabel: 'إعادة تقديم (C)', color: 'var(--chart-code-c)' },
  { key: 'D', label: 'D — مرفوض', shortLabel: 'مرفوض (D)', color: 'var(--chart-code-d)' },
  { key: 'H', label: 'H — معلق (Hold)', shortLabel: 'معلق (H)', color: 'var(--chart-code-h)' },
  { key: 'OTHER', label: 'أخرى / غير مصنف', shortLabel: 'أخرى', color: 'var(--chart-code-other)' }
];

const SHEET_SHARE_COLORS = [
  'var(--chart-series-1)',
  'var(--chart-series-2)',
  'var(--chart-series-3)',
  'var(--chart-series-4)',
  'var(--chart-series-5)',
  'var(--chart-series-6)',
  'var(--chart-series-7)',
  'var(--chart-series-8)'
];

interface ChartTooltipItem {
  name?: string | number;
  value?: number | string;
  color?: string;
  payload?: {
    fullName?: string;
    name?: string;
    percent?: number;
    fill?: string;
    [key: string]: unknown;
  };
}

const ExcelChartTooltip: React.FC<{
  active?: boolean;
  payload?: ChartTooltipItem[];
  label?: string | number;
  unit?: string;
}> = ({ active, payload, label, unit = 'بند' }) => {
  if (!active || !payload || payload.length === 0) return null;
  const visibleItems = payload.filter((item) => Number(item.value || 0) > 0);
  const itemsToShow = visibleItems.length > 0 ? visibleItems : payload;
  const title =
    itemsToShow[0]?.payload?.fullName ||
    (label !== undefined && label !== '' ? String(label) : String(itemsToShow[0]?.name || ''));
  const totalValue =
    itemsToShow.length > 1
      ? itemsToShow.reduce((acc, item) => acc + (Number(item.value) || 0), 0)
      : null;

  return (
    <div
      dir="rtl"
      className="bg-white dark:bg-[#1A1B1F] border border-[#BFDBFE] dark:border-[#34353D] rounded-xl shadow-md dark:shadow-none px-3.5 py-2.5 text-xs min-w-[165px] text-[#0F172A] dark:text-[#F4F4F6]"
    >
      {title && (
        <div className="font-bold text-[#0F172A] dark:text-[#F4F4F6] pb-1.5 mb-1.5 border-b border-[#EFF6FF] dark:border-[#2A2B30] truncate max-w-[240px]">
          {title}
        </div>
      )}
      <div className="space-y-1">
        {itemsToShow.map((item, idx) => {
          const swatchColor =
            item.color || (typeof item.payload?.fill === 'string' ? item.payload.fill : 'var(--chart-in-progress)');
          return (
            <div key={`${item.name}-${idx}`} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-[#64748B] dark:text-[#A3A6B0] font-medium">
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: swatchColor }}
                />
                <span>{String(item.name || '')}</span>
              </span>
              <span className="font-mono tabular-nums font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                {Number(item.value || 0).toLocaleString('en-US')}
                {typeof item.payload?.percent === 'number'
                  ? ` (${item.payload.percent}%)`
                  : ` ${unit}`}
              </span>
            </div>
          );
        })}
      </div>
      {totalValue !== null && (
        <div className="mt-1.5 pt-1.5 border-t border-[#E2E8F0] dark:border-[#2A2B30] flex items-center justify-between gap-4 font-bold text-[#0F172A] dark:text-[#F4F4F6]">
          <span>الإجمالي</span>
          <span className="font-mono tabular-nums">
            {totalValue.toLocaleString('en-US')} {unit}
          </span>
        </div>
      )}
    </div>
  );
};

export const AdminExcelLogsView: React.FC<Props> = ({
  currentUser,
  projects,
  siteDeliverables = [],
  reports = [],
  selectedProjectId,
  projectSelectionTick,
  initialTargetLogId,
  initialTargetSheetIndex,
  initialTargetSheetName,
  initialSearchQuery,
  searchNavigationTick,
  dashboardNavIntent,
  onOpenDashboard,
  onDismissDashboardContext
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const consumedSearchNavTickRef = useRef<number | null>(null);
  const consumedDashboardNonceRef = useRef<number | null>(null);
  const uploadTargetProjectIdRef = useRef<string | null>(null);
  const uploadReplaceLogIdRef = useRef<string | null>(null);
  const uploadedFilesRef = useRef<UploadedExcelWorkbook[]>([]);
  const storedCacheMapRef = useRef<Map<string, StoredProjectExcelFile>>(new Map());
  const storedCacheLoadedRef = useRef<boolean>(false);
  const inFlightHydrationKeysRef = useRef<Set<string>>(new Set());
  const uploadAbortControllerRef = useRef<AbortController | null>(null);

  const isAdmin = currentUser.role === 'admin';
  const canEdit = canUserEdit(currentUser);
  const allowPdfExport = canExportPdf(currentUser);
  const canViewStandaloneLogs =
    isAdmin ||
    canAccessTab(currentUser, 'excel-logs-dashboard') ||
    canAccessTab(currentUser, 'excel-logs-upload-center');

  const canAccessLogProject = (projectId?: string | null): boolean => {
    if (!projectId) return false;
    if (canAccessProject(currentUser, projectId)) return true;
    return canViewStandaloneLogs && isStandaloneLogProjectId(projectId);
  };

  // Cloud-synced Firestore metadata + hydrated parsed workbooks (Cloudflare R2 + IndexedDB cache)
  const [cloudLogs, setCloudLogs] = useState<SharedExcelLogFile[]>(() =>
    dataService.getSharedExcelLogs()
  );

  // Projects strictly scoped to the user's authorized projects + standalone Upload Center log projects
  const sortedProjects = useMemo(() => {
    const accessible = getAccessibleProjects(currentUser, projects).sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      return a.name.localeCompare(b.name, 'ar');
    });
    if (!canViewStandaloneLogs) return accessible;
    const accessibleIds = new Set(accessible.map((p) => p.id));
    const standalone = buildStandaloneProjectsFromLogs(cloudLogs, accessibleIds);
    if (
      dashboardNavIntent?.standaloneProject &&
      !accessibleIds.has(dashboardNavIntent.standaloneProject.id) &&
      !standalone.some((p) => p.id === dashboardNavIntent.standaloneProject?.id)
    ) {
      standalone.push(dashboardNavIntent.standaloneProject);
    }
    return [...accessible, ...standalone];
  }, [currentUser, projects, cloudLogs, canViewStandaloneLogs, dashboardNavIntent?.standaloneProject]);

  // Selected project tab: 'all' (accessible sites overview) or a specific authorized Project ID
  const [selectedProjectTab, setSelectedProjectTab] = useState<string>(() => {
    if (dashboardNavIntent?.projectId) {
      return dashboardNavIntent.projectId;
    }
    if (selectedProjectId && sortedProjects.some((p) => p.id === selectedProjectId)) {
      return selectedProjectId;
    }
    return sortedProjects.length > 0 ? sortedProjects[0].id : 'all';
  });
  const [projectTabSearch, setProjectTabSearch] = useState<string>('');
  const [activeFileByProject, setActiveFileByProject] = useState<Record<string, string>>({});
  const [cloudSyncedReady, setCloudSyncedReady] = useState<boolean>(false);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedExcelWorkbook[]>([]);
  const [isHydratingSaved, setIsHydratingSaved] = useState<boolean>(true);
  const [isFetchingCloudProject, setIsFetchingCloudProject] = useState<boolean>(false);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<R2UploadProgressMeta | null>(null);
  const [uploadProgressLabel, setUploadProgressLabel] = useState<string>('');
  const [downloadingLogId, setDownloadingLogId] = useState<string | null>(null);
  const [loadingRemoteKey, setLoadingRemoteKey] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmClearAllLogs, setConfirmClearAllLogs] = useState<boolean>(false);
  const [isClearingAllLogs, setIsClearingAllLogs] = useState<boolean>(false);

  // Per-sheet SCAN PDF upload & preview state
  const scanFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingScanSheetRef = useRef<{ sheetIndex: number; sheetName: string } | null>(null);
  const [uploadingScanSheetIndex, setUploadingScanSheetIndex] = useState<number | null>(null);
  const [loadingScanSheetIndex, setLoadingScanSheetIndex] = useState<number | null>(null);
  const [scanPreviewTarget, setScanPreviewTarget] = useState<{
    sheetIndex: number;
    sheetName: string;
    meta: SheetScanFileMeta;
  } | null>(null);
  const [scanPreviewBlobUrl, setScanPreviewBlobUrl] = useState<string | null>(null);

  // Unified Project Archive INCOMING matching & preview state (pilot project "تجربة" / Admin only)
  const [archiveFiles, setArchiveFiles] = useState<ProjectArchiveFileItem[]>([]);
  const [archivePreviewFile, setArchivePreviewFile] = useState<ProjectArchiveFileItem | null>(null);
  const [uploadingArchiveScanKey, setUploadingArchiveScanKey] = useState<string | null>(null);
  const pendingArchiveScanRef = useRef<{
    row: ExtractedLogRow;
    sheetName: string;
    targetFolder: string;
    uploadKey: string;
  } | null>(null);
  const archiveScanInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (scanPreviewBlobUrl) {
        URL.revokeObjectURL(scanPreviewBlobUrl);
      }
    };
  }, [scanPreviewBlobUrl]);

  useEffect(() => {
    uploadedFilesRef.current = uploadedFiles;
  }, [uploadedFiles]);

  // View mode: 'overview' (all sheets dashboard), 'dates' (date filter & timeline), or sheet index
  const [activeView, setActiveView] = useState<'overview' | 'dates' | number>('overview');
  const [selectedSheetIndices, setSelectedSheetIndices] = useState<Set<number>>(() => new Set());
  const [showMappingPanel, setShowMappingPanel] = useState<boolean>(false);

  // Overview Recharts controls
  const [overviewBarScope, setOverviewBarScope] = useState<'sheets' | 'files'>('sheets');
  const [overviewBarStyle, setOverviewBarStyle] = useState<'status' | 'total'>('status');

  // Global workbook Date Filter & Timeline state
  const [dateFilter, setDateFilter] = useState<DateFilterConfig>(DEFAULT_DATE_FILTER);
  const [timelineGranularity, setTimelineGranularity] = useState<'month' | 'year'>('month');

  // Table Filters for individual sheet view
  const [revisionViewMode, setRevisionViewMode] = useState<'latest' | 'all'>('latest');
  const [tableSearch, setTableSearch] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterDiscipline, setFilterDiscipline] = useState<string>('all');
  const [visibleCount, setVisibleCount] = useState<number>(ROWS_PER_PAGE);

  // Table Filters for Overview Master Summary Table (mirrors sub-sheet filters across all internal sheets)
  const [overviewTableSearch, setOverviewTableSearch] = useState<string>('');
  const [overviewFilterStatus, setOverviewFilterStatus] = useState<string>('all');
  const [overviewFilterDiscipline, setOverviewFilterDiscipline] = useState<string>('all');
  const [overviewMatchedVisibleCount, setOverviewMatchedVisibleCount] = useState<number>(ROWS_PER_PAGE);

  // Row inspector, PDF export & copy feedback
  const [inspectRow, setInspectRow] = useState<ExtractedLogRow | null>(null);
  const [copiedCodeKey, setCopiedCodeKey] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isSheetPdfModalOpen, setIsSheetPdfModalOpen] = useState<boolean>(false);
  const [sheetPdfIncludeRows, setSheetPdfIncludeRows] = useState<boolean>(true);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3500);
  };

  const handleCopyCode = (value: string, key: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value);
    setCopiedCodeKey(key);
    window.setTimeout(() => {
      setCopiedCodeKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  // Subscribe to real-time Firestore excelLogs updates and trigger initial cloud fetch on mount
  useEffect(() => {
    let active = true;
    const syncFromService = () => {
      if (!active) return;
      setCloudLogs(dataService.getSharedExcelLogs());
    };
    const unsub = dataService.subscribe(syncFromService);

    (async () => {
      try {
        const fetched = await dataService.fetchSharedExcelLogsFromFirestore();
        if (active) {
          setCloudLogs(fetched);
        }
      } catch {
        // Fallback silently to cached metadata
      } finally {
        if (active) {
          setCloudSyncedReady(true);
        }
      }
    })();

    return () => {
      active = false;
      unsub();
    };
  }, [currentUser.id]);

  // Ensure selectedProjectTab stays valid if projects or user permissions change dynamically
  useEffect(() => {
    if (sortedProjects.length === 0) {
      if (selectedProjectTab !== 'all') setSelectedProjectTab('all');
      return;
    }
    if (!isAdmin && sortedProjects.length === 1 && selectedProjectTab === 'all') {
      setSelectedProjectTab(sortedProjects[0].id);
      return;
    }
    if (
      selectedProjectTab !== 'all' &&
      !sortedProjects.some((p) => p.id === selectedProjectTab)
    ) {
      setSelectedProjectTab(sortedProjects[0].id);
    }
  }, [sortedProjects, selectedProjectTab, isAdmin]);

  const persistEntryToStorage = (entry: UploadedExcelWorkbook) => {
    if (entry.buffer) {
      const storedRecord: StoredProjectExcelFile = {
        id: entry.id,
        projectId: entry.projectId,
        fileName: entry.fileName,
        fileSize: entry.fileSize,
        uploadedAt: entry.uploadedAt,
        savedAtMs: entry.savedAtMs,
        buffer: entry.buffer,
        sheetOverrides: entry.sheetOverrides,
        sheetScanFiles: entry.sheetScanFiles,
        excludedSheetIndices: entry.excludedSheetIndices,
        sourceLabel: entry.sourceLabel,
        uploadedBy: entry.uploadedBy,
        uploaderName: entry.uploaderName,
        isCloudSynced: entry.isCloudSynced ?? false,
        updatedAtIso: entry.updatedAtIso,
        r2Key: entry.r2Key
      };
      storedCacheMapRef.current.set(entry.id, storedRecord);
      void saveStoredExcelFile(storedRecord);
    }
  };

  // Cloud logs strictly scoped to the user's authorized projects + standalone logs (sorted newest updatedAt first)
  const accessibleCloudLogs = useMemo(() => {
    return [...cloudLogs]
      .filter((log) => canAccessLogProject(log.projectId))
      .sort((a, b) =>
        (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudLogs, currentUser, canViewStandaloneLogs]);

  // Hydrate IndexedDB cache + automatically load the active project's latest Excel log(s) from Firestore + R2
  useEffect(() => {
    let active = true;

    const hydrateCloudLogsForActiveScope = async () => {
      try {
        // 1. Load IndexedDB cache once
        if (!storedCacheLoadedRef.current) {
          const stored = await loadAllStoredExcelFiles();
          storedCacheLoadedRef.current = true;
          const cacheMap = new Map<string, StoredProjectExcelFile>();
          for (const rec of stored) {
            if (canAccessLogProject(rec.projectId)) {
              cacheMap.set(rec.id, rec);
            }
          }
          storedCacheMapRef.current = cacheMap;
        }

        const cloudById = new Map<string, SharedExcelLogFile>();
        for (const log of accessibleCloudLogs) {
          cloudById.set(log.id, log);
        }

        // 2. Reconcile already-loaded entries with latest Firestore metadata (overrides, deletions)
        if (cloudSyncedReady) {
          setUploadedFiles((prev) => {
            let changed = false;
            const next: UploadedExcelWorkbook[] = [];
            for (const item of prev) {
              const cloud = cloudById.get(item.id);
              if (item.isCloudSynced && !cloud) {
                changed = true;
                void deleteStoredExcelFile(item.id);
                storedCacheMapRef.current.delete(item.id);
                continue;
              }
              if (cloud) {
                const parsedOverrides = parseSheetOverridesJson(cloud.sheetOverridesJson);
                const parsedScanFiles = parseSheetScanFilesJson(cloud.sheetOverridesJson);
                const parsedExcluded = Array.isArray(cloud.excludedSheetIndices)
                  ? cloud.excludedSheetIndices
                  : [];
                const sameBinary =
                  item.r2Key === cloud.r2Key &&
                  item.fileName === cloud.fileName &&
                  item.fileSize === cloud.fileSizeBytes;
                if (
                  sameBinary &&
                  (item.updatedAtIso !== (cloud.updatedAt || cloud.createdAt) ||
                    item.cloudRecord !== cloud)
                ) {
                  changed = true;
                  const updatedEntry: UploadedExcelWorkbook = {
                    ...item,
                    updatedAtIso: cloud.updatedAt || cloud.createdAt,
                    uploadedAt: formatCloudUpdatedAtArabic(cloud.updatedAt || cloud.createdAt),
                    sheetOverrides: parsedOverrides,
                    sheetScanFiles: parsedScanFiles,
                    excludedSheetIndices: parsedExcluded,
                    cloudRecord: cloud
                  };
                  next.push(updatedEntry);
                  continue;
                }
              }
              next.push(item);
            }
            return changed ? next : prev;
          });
        }

        // 3. Determine which cloud logs need immediate workbook hydration (active project first)
        const targetLogs =
          selectedProjectTab !== 'all'
            ? accessibleCloudLogs.filter((l) => l.projectId === selectedProjectTab)
            : [];

        const logsToHydrate = targetLogs.filter((log) => {
          const existing = uploadedFilesRef.current.find((u) => u.id === log.id);
          const versionKey = `${log.id}|${log.updatedAt || log.createdAt}|${log.r2Key || ''}`;
          if (inFlightHydrationKeysRef.current.has(versionKey)) return false;
          if (!existing) return true;
          // Re-fetch if file binary (r2Key / fileName / fileSizeBytes) was replaced on another device
          return (
            existing.r2Key !== log.r2Key ||
            existing.fileName !== log.fileName ||
            existing.fileSize !== log.fileSizeBytes
          );
        });

        if (logsToHydrate.length > 0 && active) {
          setIsFetchingCloudProject(true);
        }

        const newlyHydrated: UploadedExcelWorkbook[] = [];
        for (const log of logsToHydrate) {
          if (!active) break;
          const versionKey = `${log.id}|${log.updatedAt || log.createdAt}|${log.r2Key || ''}`;
          inFlightHydrationKeysRef.current.add(versionKey);
          try {
            const cached = storedCacheMapRef.current.get(log.id);
            const cacheMatchesCloud =
              cached &&
              cached.buffer &&
              cached.r2Key === log.r2Key &&
              cached.fileName === log.fileName &&
              cached.fileSize === log.fileSizeBytes &&
              (!cached.updatedAtIso || cached.updatedAtIso === (log.updatedAt || log.createdAt));

            const buffer = cacheMatchesCloud
              ? cached.buffer
              : await dataService.fetchSharedExcelLogBuffer(log);

            if (!active) break;
            const parsed = await parseDriveExcelWorkbook(buffer, log.fileName);
            if (!active || parsed.sheets.length === 0) continue;

            const updatedIso = log.updatedAt || log.createdAt;
            const savedAtMs = Date.parse(updatedIso) || Date.now();
            const entry: UploadedExcelWorkbook = {
              id: log.id,
              projectId: log.projectId,
              fileName: log.fileName,
              fileSize: log.fileSizeBytes || buffer.byteLength,
              uploadedAt: formatCloudUpdatedAtArabic(updatedIso),
              savedAtMs,
              buffer,
              sourceLabel: log.sourceLabel,
              uploadedBy: log.uploadedBy,
              uploaderName: log.uploaderName,
              r2Key: log.r2Key,
              storageMode: log.storageMode,
              updatedAtIso: updatedIso,
              isCloudSynced: true,
              cloudRecord: log,
              workbook: parsed,
              sheetOverrides: parseSheetOverridesJson(log.sheetOverridesJson),
              sheetScanFiles: parseSheetScanFilesJson(log.sheetOverridesJson),
              excludedSheetIndices: Array.isArray(log.excludedSheetIndices)
                ? log.excludedSheetIndices
                : []
            };
            persistEntryToStorage(entry);
            void saveSearchIndexFromParsedWorkbook(
              log,
              parsed,
              entry.sheetOverrides,
              entry.excludedSheetIndices
            );
            newlyHydrated.push(entry);
          } catch (err) {
            if (active) {
              setUploadError(
                formatFirestoreError(
                  err,
                  `تعذر تحميل شيت اللوج «${log.fileName}» من التخزين السحابي.`
                )
              );
            }
          } finally {
            inFlightHydrationKeysRef.current.delete(versionKey);
          }
        }

        if (active && newlyHydrated.length > 0) {
          setUploadedFiles((prev) => {
            const byId = new Map<string, UploadedExcelWorkbook>();
            for (const item of prev) byId.set(item.id, item);
            for (const item of newlyHydrated) byId.set(item.id, item);
            return Array.from(byId.values()).sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));
          });

          const firstNew = newlyHydrated[0];
          setActiveFileByProject((prev) => ({
            ...prev,
            [firstNew.projectId]: prev[firstNew.projectId] || firstNew.id
          }));

          if (selectedProjectTab === firstNew.projectId) {
            setActiveFileId((prevId) => {
              const stillValid =
                prevId &&
                (newlyHydrated.some((n) => n.id === prevId) ||
                  uploadedFilesRef.current.some(
                    (u) => u.id === prevId && u.projectId === firstNew.projectId
                  ));
              if (stillValid) return prevId;
              const visibleIndices = firstNew.workbook.sheets
                .map((_, i) => i)
                .filter((i) => !firstNew.excludedSheetIndices.includes(i));
              setActiveView(visibleIndices.length === 1 ? visibleIndices[0] : 'overview');
              return firstNew.id;
            });
          }
        }
      } finally {
        if (active) {
          setIsFetchingCloudProject(false);
          if (cloudSyncedReady) {
            setIsHydratingSaved(false);
          }
        }
      }
    };

    void hydrateCloudLogsForActiveScope();
    return () => {
      active = false;
    };
  }, [accessibleCloudLogs, cloudSyncedReady, selectedProjectTab, currentUser]);

  const resetSheetFilters = () => {
    setRevisionViewMode('latest');
    setTableSearch('');
    setFilterStatus('all');
    setFilterDiscipline('all');
    setVisibleCount(ROWS_PER_PAGE);
    setShowMappingPanel(false);
  };

  const resetOverviewFilters = () => {
    setOverviewTableSearch('');
    setOverviewFilterStatus('all');
    setOverviewFilterDiscipline('all');
    setOverviewMatchedVisibleCount(ROWS_PER_PAGE);
  };

  const openSheetTab = (
    sheetIndex: number,
    presetFilters?: { status?: string; search?: string; discipline?: string }
  ) => {
    setActiveView(sheetIndex);
    resetSheetFilters();
    if (presetFilters) {
      if (presetFilters.status && presetFilters.status !== 'all') {
        setFilterStatus(presetFilters.status);
      }
      if (presetFilters.search && presetFilters.search.trim()) {
        setTableSearch(presetFilters.search.trim());
      }
      if (presetFilters.discipline && presetFilters.discipline !== 'all') {
        setFilterDiscipline(presetFilters.discipline);
      }
    }
  };

  const selectWorkbookEntry = (entry: UploadedExcelWorkbook) => {
    setActiveFileId(entry.id);
    setActiveFileByProject((prev) => ({ ...prev, [entry.projectId]: entry.id }));
    setSelectedSheetIndices(new Set());
    resetSheetFilters();
    resetOverviewFilters();
    setOverviewBarScope('sheets');
    const visibleIndices = entry.workbook.sheets
      .map((_, i) => i)
      .filter((i) => !entry.excludedSheetIndices.includes(i));
    // If workbook has multiple visible internal sheets (or 0), land on the Overview;
    // if exactly 1 visible sheet, jump straight into that sheet.
    setActiveView(visibleIndices.length === 1 ? visibleIndices[0] : 'overview');
  };

  const selectProjectTab = (projectId: string) => {
    setSelectedProjectTab(projectId);
    setUploadError(null);
    setSelectedSheetIndices(new Set());
    resetSheetFilters();
    resetOverviewFilters();
    setOverviewBarScope('sheets');
    setInspectRow(null);

    if (projectId === 'all') {
      setActiveFileId(null);
      setActiveView('overview');
      return;
    }

    const projectFiles = uploadedFiles.filter((f) => f.projectId === projectId);
    if (projectFiles.length === 0) {
      setActiveFileId(null);
      setActiveView('overview');
      return;
    }

    const preferredId = activeFileByProject[projectId];
    const targetEntry = projectFiles.find((f) => f.id === preferredId) || projectFiles[0];
    selectWorkbookEntry(targetEntry);
  };

  // Sync active project tab immediately when user selects a project from the right sidebar
  const didMountProjectSyncRef = useRef<boolean>(false);
  useEffect(() => {
    if (!didMountProjectSyncRef.current) {
      didMountProjectSyncRef.current = true;
      return;
    }
    if (dashboardNavIntent && consumedDashboardNonceRef.current !== dashboardNavIntent.nonce) {
      return;
    }
    const targetTab =
      selectedProjectId && sortedProjects.some((p) => p.id === selectedProjectId)
        ? selectedProjectId
        : 'all';
    selectProjectTab(targetTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId, projectSelectionTick]);

  // Contextual drill-down from "لوحة تحليل اللوجات" (ExcelLogsDashboardView)
  useEffect(() => {
    if (!dashboardNavIntent) return;
    if (consumedDashboardNonceRef.current === dashboardNavIntent.nonce) return;

    // Immediately switch to target project so cloud hydration fetches its workbook right away
    if (selectedProjectTab !== dashboardNavIntent.projectId) {
      setSelectedProjectTab(dashboardNavIntent.projectId);
    }

    const projectWorkbooks = uploadedFiles.filter(
      (f) => f.projectId === dashboardNavIntent.projectId
    );
    const targetEntry = projectWorkbooks[0];

    if (!targetEntry) {
      // Wait for cloud hydration unless cloud sync finished and project has zero logs
      const hasCloudForProject = accessibleCloudLogs.some(
        (l) => l.projectId === dashboardNavIntent.projectId
      );
      if (cloudSyncedReady && !hasCloudForProject) {
        consumedDashboardNonceRef.current = dashboardNavIntent.nonce;
        setActiveFileId(null);
        setActiveView('overview');
        setSelectedSheetIndices(new Set());
        resetSheetFilters();
        resetOverviewFilters();
      }
      return;
    }

    consumedDashboardNonceRef.current = dashboardNavIntent.nonce;
    setSelectedProjectTab(targetEntry.projectId);
    setActiveFileId(targetEntry.id);
    setActiveFileByProject((prev) => ({ ...prev, [targetEntry.projectId]: targetEntry.id }));
    setUploadError(null);
    setInspectRow(null);

    const sheets = targetEntry.workbook.sheets;
    const visibleSheetIndices = sheets
      .map((_, i) => i)
      .filter((i) => !targetEntry.excludedSheetIndices.includes(i));

    // 1. Direct sheet jump (e.g. from Bottlenecks Radar)
    if (dashboardNavIntent.sheetName) {
      const targetNameNorm = dashboardNavIntent.sheetName.trim().toLowerCase();
      const matchedIdx = sheets.findIndex(
        (s, idx) =>
          !targetEntry.excludedSheetIndices.includes(idx) &&
          s.name.trim().toLowerCase() === targetNameNorm
      );
      if (matchedIdx !== -1) {
        setSelectedSheetIndices(new Set());
        resetOverviewFilters();
        openSheetTab(matchedIdx, {
          status: dashboardNavIntent.statusFilter
        });
        return;
      }
    }

    // 2. Category and/or active hierarchical item filter carry-over -> pre-filter sheets in Overview
    const itemIdSet =
      dashboardNavIntent.itemFilterIds && dashboardNavIntent.itemFilterIds.length > 0
        ? new Set(dashboardNavIntent.itemFilterIds)
        : null;
    const categoryUpper = dashboardNavIntent.categoryCode?.trim().toUpperCase() || null;

    const matchedSheetIndices = new Set<number>();
    if (itemIdSet || categoryUpper) {
      for (const idx of visibleSheetIndices) {
        const sName = sheets[idx]?.name || '';
        const matchesCat = categoryUpper
          ? classifyLogSheetCategory(sName).code.toUpperCase() === categoryUpper
          : true;
        const matchesItem = itemIdSet
          ? doesSheetMatchItemFilter(sName, itemIdSet)
          : true;
        if (matchesCat && matchesItem) {
          matchedSheetIndices.add(idx);
        }
      }
    }

    resetSheetFilters();
    resetOverviewFilters();
    setSelectedSheetIndices(
      matchedSheetIndices.size > 0 && matchedSheetIndices.size < visibleSheetIndices.length
        ? matchedSheetIndices
        : new Set()
    );
    if (dashboardNavIntent.statusFilter) {
      setOverviewFilterStatus(dashboardNavIntent.statusFilter);
    }
    setActiveView(
      matchedSheetIndices.size === 1 && !dashboardNavIntent.statusFilter
        ? Array.from(matchedSheetIndices)[0]
        : 'overview'
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dashboardNavIntent, uploadedFiles, accessibleCloudLogs, cloudSyncedReady]);

  // Deep-link from Header Global Search directly into a specific workbook, sheet tab, and filtered row code
  useEffect(() => {
    if (!searchNavigationTick || consumedSearchNavTickRef.current === searchNavigationTick) {
      return;
    }

    const targetProject =
      selectedProjectId && sortedProjects.some((p) => p.id === selectedProjectId)
        ? selectedProjectId
        : selectedProjectTab;

    const projectWorkbooks = uploadedFiles.filter(
      (f) =>
        (initialTargetLogId && f.id === initialTargetLogId) ||
        (targetProject && targetProject !== 'all' && f.projectId === targetProject)
    );

    const targetEntry =
      (initialTargetLogId
        ? projectWorkbooks.find((f) => f.id === initialTargetLogId)
        : undefined) || projectWorkbooks[0];

    if (!targetEntry) {
      // Wait for cloud hydration of this project's workbook to finish
      return;
    }

    consumedSearchNavTickRef.current = searchNavigationTick;
    setSelectedProjectTab(targetEntry.projectId);
    setActiveFileId(targetEntry.id);
    setActiveFileByProject((prev) => ({ ...prev, [targetEntry.projectId]: targetEntry.id }));

    const sheets = targetEntry.workbook.sheets;
    let resolvedSheetIdx: number | null = null;
    if (
      typeof initialTargetSheetIndex === 'number' &&
      initialTargetSheetIndex >= 0 &&
      initialTargetSheetIndex < sheets.length &&
      !targetEntry.excludedSheetIndices.includes(initialTargetSheetIndex)
    ) {
      resolvedSheetIdx = initialTargetSheetIndex;
    } else if (initialTargetSheetName) {
      const targetNameNorm = initialTargetSheetName.trim().toLowerCase();
      const matchedIdx = sheets.findIndex(
        (s, idx) =>
          !targetEntry.excludedSheetIndices.includes(idx) &&
          s.name.trim().toLowerCase() === targetNameNorm
      );
      if (matchedIdx !== -1) {
        resolvedSheetIdx = matchedIdx;
      }
    }

    if (resolvedSheetIdx !== null) {
      openSheetTab(resolvedSheetIdx, {
        search: initialSearchQuery?.trim() || undefined
      });
    } else {
      resetSheetFilters();
      resetOverviewFilters();
      setActiveView('overview');
      if (initialSearchQuery?.trim()) {
        setOverviewTableSearch(initialSearchQuery.trim());
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    searchNavigationTick,
    uploadedFiles,
    selectedProjectId,
    initialTargetLogId,
    initialTargetSheetIndex,
    initialTargetSheetName,
    initialSearchQuery
  ]);

  const triggerUploadForProject = (projectId?: string, replaceLogId?: string | null) => {
    if (!canEdit) return;
    if (sortedProjects.length === 0) {
      setUploadError('لا توجد مشاريع مصرح لك بالوصول إليها حالياً لرفع شيتات اللوج.');
      return;
    }
    const resolvedTarget =
      projectId ||
      (selectedProjectTab !== 'all'
        ? selectedProjectTab
        : sortedProjects[0]?.id || '');
    if (!resolvedTarget || !canAccessLogProject(resolvedTarget)) {
      setUploadError('ليس لديك صلاحية رفع شيتات على هذا المشروع.');
      return;
    }
    uploadTargetProjectIdRef.current = resolvedTarget;
    uploadReplaceLogIdRef.current = replaceLogId ?? null;
    fileInputRef.current?.click();
  };

  const triggerReplaceUploadForProject = (projectId?: string, explicitLogId?: string) => {
    const resolvedProjectId =
      projectId ||
      (selectedProjectTab !== 'all' ? selectedProjectTab : sortedProjects[0]?.id || '');
    if (!resolvedProjectId) return;
    const targetLogId =
      explicitLogId ||
      activeFileByProject[resolvedProjectId] ||
      uploadedFiles.find((f) => f.projectId === resolvedProjectId)?.id ||
      accessibleCloudLogs.find((l) => l.projectId === resolvedProjectId)?.id ||
      null;
    triggerUploadForProject(resolvedProjectId, targetLogId);
  };

  const handleCancelExcelUpload = () => {
    uploadAbortControllerRef.current?.abort();
  };

  // Discover Excel files already uploaded on the website (Deliverables & Daily Report Attachments) per authorized project
  const remoteExcelSourcesByProject = useMemo(() => {
    const map: Record<string, RemoteProjectExcelSource[]> = {};
    const addSource = (src: RemoteProjectExcelSource) => {
      if (!canAccessProject(currentUser, src.projectId)) return;
      if (!map[src.projectId]) map[src.projectId] = [];
      map[src.projectId].push(src);
    };

    for (const deliv of siteDeliverables) {
      if (!canAccessProject(currentUser, deliv.projectId)) continue;
      if (deliv.fileFormat === 'excel' || isExcelFileName(deliv.fileName)) {
        addSource({
          key: `deliv:${deliv.id}`,
          projectId: deliv.projectId,
          fileName: deliv.fileName,
          fileSize: deliv.fileSizeBytes,
          sourceType: 'deliverable',
          sourceLabel: 'تسليمات الموقع',
          dateLabel: (deliv.createdAt || '').slice(0, 10),
          senderName: deliv.senderName,
          deliverable: deliv
        });
      }
    }

    for (const rep of reports) {
      if (!canAccessProject(currentUser, rep.projectId)) continue;
      if (!rep.attachments || rep.attachments.length === 0) continue;
      for (let i = 0; i < rep.attachments.length; i++) {
        const att = rep.attachments[i];
        if (!isExcelFileName(att.name)) continue;
        addSource({
          key: `rep:${rep.id}:${att.id || i}`,
          projectId: rep.projectId,
          fileName: att.name,
          fileSize: att.size,
          sourceType: 'report',
          sourceLabel: `تقرير يومي (${rep.reportDate})`,
          dateLabel: rep.reportDate,
          senderName: rep.senderName,
          reportId: rep.id,
          attachment: att
        });
      }
    }

    return map;
  }, [siteDeliverables, reports, currentUser]);

  // Uploaded files strictly restricted to projects the current user can access (including standalone logs when permitted)
  const accessibleUploadedFiles = useMemo(() => {
    return uploadedFiles.filter((f) => canAccessLogProject(f.projectId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadedFiles, currentUser, canViewStandaloneLogs]);

  const activeProject = useMemo(
    () =>
      selectedProjectTab !== 'all'
        ? sortedProjects.find((p) => p.id === selectedProjectTab) || null
        : null,
    [sortedProjects, selectedProjectTab]
  );

  // Files belonging ONLY to the currently selected project tab (within accessible scope)
  const projectUploadedFiles = useMemo(() => {
    if (selectedProjectTab === 'all') return accessibleUploadedFiles;
    return accessibleUploadedFiles.filter((f) => f.projectId === selectedProjectTab);
  }, [accessibleUploadedFiles, selectedProjectTab]);

  // Visible projects in tab bar (filtered by optional quick search when many projects exist)
  const visibleProjectTabs = useMemo(() => {
    const pq = prepareSmartSearchQuery(projectTabSearch);
    if (!pq.norm) return sortedProjects;
    return sortedProjects.filter((p) => matchesSmartSearch(pq, [p.name, p.code]));
  }, [sortedProjects, projectTabSearch]);

  // Files count map per project (combines loaded workbooks + cloud-saved Firestore logs)
  const fileCountByProject = useMemo(() => {
    const idsByProject: Record<string, Set<string>> = {};
    for (const f of accessibleUploadedFiles) {
      if (!idsByProject[f.projectId]) idsByProject[f.projectId] = new Set();
      idsByProject[f.projectId].add(f.id);
    }
    for (const c of accessibleCloudLogs) {
      if (!idsByProject[c.projectId]) idsByProject[c.projectId] = new Set();
      idsByProject[c.projectId].add(c.id);
    }
    const counts: Record<string, number> = {};
    for (const [pid, set] of Object.entries(idsByProject)) {
      counts[pid] = set.size;
    }
    return counts;
  }, [accessibleUploadedFiles, accessibleCloudLogs]);

  const activeProjectCloudLogs = useMemo(() => {
    if (selectedProjectTab === 'all') return accessibleCloudLogs;
    return accessibleCloudLogs.filter((l) => l.projectId === selectedProjectTab);
  }, [accessibleCloudLogs, selectedProjectTab]);

  const dateFilterActive = useMemo(() => isDateFilterActive(dateFilter), [dateFilter]);
  const activeDateFilterLabel = useMemo(() => describeDateFilter(dateFilter), [dateFilter]);

  // Unfiltered sheets across all accessible uploaded project workbooks for discovering available years/dates
  const allProjectsUnfilteredSheets = useMemo(() => {
    const sheets: SheetAnalytics[] = [];
    for (const file of accessibleUploadedFiles) {
      const analysis = analyzeWorkbook(
        file.workbook,
        file.sheetOverrides,
        file.excludedSheetIndices
      );
      sheets.push(...analysis.sheets);
    }
    return sheets;
  }, [accessibleUploadedFiles]);

  // Date metadata across all projects (available years, earliest/latest date, reply dates)
  const allProjectsDateMeta = useMemo(() => {
    return buildWorkbookDateSummary(allProjectsUnfilteredSheets, 'year', dateFilter.field);
  }, [allProjectsUnfilteredSheets, dateFilter.field]);

  // Cross-project summary for the 'كل المشاريع' overview tab (uses loaded workbooks + Firestore cloud summaries)
  const allProjectsOverview = useMemo(() => {
    const activeFilterArg = dateFilterActive ? dateFilter : undefined;

    const perProject = sortedProjects.map((project) => {
      const files = accessibleUploadedFiles.filter((f) => f.projectId === project.id);
      const projectCloudList = accessibleCloudLogs.filter((c) => c.projectId === project.id);
      const remoteCount = (remoteExcelSourcesByProject[project.id] || []).length;

      const uniqueFileIds = new Set<string>([
        ...files.map((f) => f.id),
        ...projectCloudList.map((c) => c.id)
      ]);
      const filesCount = uniqueFileIds.size;

      // If full parsed workbooks are in memory for this project, run full live analysis (supports date filter)
      if (files.length > 0) {
        let sheetsCount = 0;
        const orderedFiles = [...files].sort((a, b) => (a.savedAtMs || 0) - (b.savedAtMs || 0));
        const projectScopedEntries: Array<{ scopeKey: string; row: ExtractedLogRow }> = [];

        for (const file of orderedFiles) {
          const analysis = analyzeWorkbook(
            file.workbook,
            file.sheetOverrides,
            file.excludedSheetIndices,
            activeFilterArg
          );
          sheetsCount += analysis.totals.sheetsCount;
          for (const sheet of analysis.sheets) {
            for (const row of sheet.allRows) {
              const rawSerial = (row.baseCode || row.submittalNumber || '').trim();
              const isStructuredSerial =
                Boolean(rawSerial) &&
                /[A-Za-z\u0600-\u06FF]/.test(rawSerial) &&
                /\d/.test(rawSerial);
              const scopeKey = isStructuredSerial
                ? normalizeCodeGroupKey(rawSerial)
                : rawSerial
                  ? `${file.id}::${sheet.sheetName}::${normalizeCodeGroupKey(rawSerial)}`
                  : `${file.id}::${sheet.sheetName}::__row_${row.rowIndex}`;
              projectScopedEntries.push({ scopeKey, row });
            }
          }
        }

        const projectSerialSummary = resolveLatestRowsPerSerial(
          projectScopedEntries.map((entry) => entry.row),
          {
            keyBuilder: (_row, idx) => projectScopedEntries[idx].scopeKey
          }
        );

        return {
          project,
          filesCount,
          remoteCount,
          sheetsCount,
          totalRows: projectSerialSummary.latestRows.length,
          approvedCount: projectSerialSummary.approvedCount,
          pendingCount: projectSerialSummary.pendingCount,
          rejectedCount: projectSerialSummary.rejectedCount,
          otherCount: projectSerialSummary.statusCounts.OTHER,
          approvalRate: projectSerialSummary.approvalRate,
          latestFileName: files[0]?.fileName || projectCloudList[0]?.fileName || ''
        };
      }

      // Otherwise use the Firestore-saved analysisSummaryJson so cross-device overview is instant
      if (projectCloudList.length > 0 && !dateFilterActive) {
        const latestCloud = projectCloudList[0];
        const summary = parseAnalysisSummaryJson(latestCloud.analysisSummaryJson);
        if (summary) {
          return {
            project,
            filesCount,
            remoteCount,
            sheetsCount: summary.sheetsCount,
            totalRows: summary.totalRows,
            approvedCount: summary.approvedCount,
            pendingCount: summary.pendingCount,
            rejectedCount: summary.rejectedCount,
            otherCount: summary.otherCount,
            approvalRate: summary.approvalRate,
            latestFileName: latestCloud.fileName
          };
        }
      }

      return {
        project,
        filesCount,
        remoteCount,
        sheetsCount: 0,
        totalRows: 0,
        approvedCount: 0,
        pendingCount: 0,
        rejectedCount: 0,
        otherCount: 0,
        approvalRate: 0,
        latestFileName: projectCloudList[0]?.fileName || ''
      };
    });

    const chartData = perProject
      .filter((p) => p.totalRows > 0)
      .map((p) => ({
        projectId: p.project.id,
        name:
          p.project.name.length > 18 ? p.project.name.slice(0, 17) + '…' : p.project.name,
        fullName: p.project.name,
        معتمد: p.approvedCount,
        'تحت المراجعة': p.pendingCount,
        'تعديل / مرفوض': p.rejectedCount,
        أخرى: p.otherCount
      }));

    const totals = {
      projectsCount: sortedProjects.length,
      projectsWithLogs: perProject.filter((p) => p.filesCount > 0).length,
      filesCount: perProject.reduce((acc, p) => acc + p.filesCount, 0),
      sheetsCount: perProject.reduce((acc, p) => acc + p.sheetsCount, 0),
      totalRows: perProject.reduce((acc, p) => acc + p.totalRows, 0),
      approvedCount: perProject.reduce((acc, p) => acc + p.approvedCount, 0),
      pendingCount: perProject.reduce((acc, p) => acc + p.pendingCount, 0),
      rejectedCount: perProject.reduce((acc, p) => acc + p.rejectedCount, 0)
    };

    return { perProject, chartData, totals };
  }, [
    sortedProjects,
    accessibleUploadedFiles,
    accessibleCloudLogs,
    remoteExcelSourcesByProject,
    dateFilter,
    dateFilterActive
  ]);

  const handleLocalFilesSelected = async (
    fileList: FileList | File[],
    explicitProjectId?: string,
    explicitReplaceLogId?: string | null
  ) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const targetProjectId =
      explicitProjectId ||
      uploadTargetProjectIdRef.current ||
      (selectedProjectTab !== 'all'
        ? selectedProjectTab
        : sortedProjects[0]?.id || '');
    const replaceLogId =
      explicitReplaceLogId !== undefined ? explicitReplaceLogId : uploadReplaceLogIdRef.current;
    uploadTargetProjectIdRef.current = null;
    uploadReplaceLogIdRef.current = null;

    if (!targetProjectId || !canAccessProject(currentUser, targetProjectId)) {
      setUploadError('ليس لديك صلاحية رفع شيتات على هذا المشروع. يرجى اختيار أحد مشاريعك المصرح بها.');
      return;
    }

    const targetProjectName =
      sortedProjects.find((p) => p.id === targetProjectId)?.name || 'المشروع';

    setUploadError(null);
    setIsParsing(true);

    const newlyLoaded: UploadedExcelWorkbook[] = [];
    const errors: string[] = [];
    let wasAborted = false;

    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      try {
        await validateUploadedFile(file, {
          allowedFormats: ['xlsx', 'xls', 'csv'],
          maxSizeBytes: MAX_PDF_FILE_SIZE_BYTES,
          contextLabel: 'شيتات اللوج'
        });
      } catch (valErr) {
        errors.push(
          valErr instanceof Error
            ? valErr.message
            : `الملف «${file.name}» غير صالح أو غير مدعوم (.xlsx / .xls / .xlsm / .csv).`
        );
        continue;
      }

      const controller = new AbortController();
      uploadAbortControllerRef.current = controller;

      try {
        // Yield briefly so the loading indicator paints before parsing large multi-sheet files
        await new Promise((resolve) => window.setTimeout(resolve, 16));
        const buffer = await file.arrayBuffer();
        const parsed = await parseDriveExcelWorkbook(buffer, file.name);
        if (parsed.sheets.length === 0) {
          errors.push(`لم يتم العثور على أوراق عمل داخل «${file.name}».`);
          continue;
        }

        const analysisSummaryJson = buildAnalysisSummaryJson(parsed, {}, []);
        const nowMs = Date.now();
        const effectiveReplaceId = idx === 0 && replaceLogId ? replaceLogId : undefined;
        const entryId =
          effectiveReplaceId ||
          'xl-' + nowMs.toString(36) + '-' + Math.random().toString(36).slice(2, 6);

        setUploadProgressLabel(
          effectiveReplaceId
            ? `جاري رفع النسخة المحدّثة «${file.name}» إلى السحابة...`
            : `جاري رفع «${file.name}» إلى السحابة...`
        );
        setUploadProgress({
          loadedBytes: 0,
          totalBytes: file.size,
          percent: 0,
          bytesPerSecond: 0
        });

        const cloudRecord = await dataService.uploadSharedExcelLog({
          id: entryId,
          projectId: targetProjectId,
          projectName: targetProjectName,
          fileName: file.name,
          buffer,
          file,
          analysisSummaryJson,
          sheetOverridesJson: '{}',
          excludedSheetIndices: [],
          replaceLogId: effectiveReplaceId,
          onProgress: (p) => setUploadProgress(p),
          signal: controller.signal
        });

        const updatedIso = cloudRecord.updatedAt || cloudRecord.createdAt;
        const entry: UploadedExcelWorkbook = {
          id: cloudRecord.id,
          projectId: cloudRecord.projectId,
          fileName: cloudRecord.fileName,
          fileSize: cloudRecord.fileSizeBytes || file.size,
          uploadedAt: formatCloudUpdatedAtArabic(updatedIso),
          savedAtMs: Date.parse(updatedIso) || nowMs,
          buffer,
          sourceLabel: cloudRecord.sourceLabel,
          uploadedBy: cloudRecord.uploadedBy,
          uploaderName: cloudRecord.uploaderName,
          r2Key: cloudRecord.r2Key,
          storageMode: cloudRecord.storageMode,
          updatedAtIso: updatedIso,
          isCloudSynced: true,
          cloudRecord,
          workbook: parsed,
          sheetOverrides: {},
          excludedSheetIndices: []
        };
        newlyLoaded.push(entry);
        persistEntryToStorage(entry);
      } catch (err) {
        if (isR2UploadAbortedError(err)) {
          wasAborted = true;
          break;
        }
        const detail = err instanceof Error ? err.message : '';
        if (/password|encrypt/i.test(detail)) {
          errors.push(
            `الملف «${file.name}» محمي بكلمة مرور ولا يمكن قراءته تلقائياً. يرجى فتحه في Excel وإلغاء كلمة المرور ثم إعادة رفعه.`
          );
        } else {
          errors.push(
            formatFirestoreError(
              err,
              `تعذر قراءة أو رفع الملف «${file.name}»${detail ? ` (${detail})` : ''}.`
            )
          );
        }
      } finally {
        if (uploadAbortControllerRef.current === controller) {
          uploadAbortControllerRef.current = null;
        }
      }
    }

    if (newlyLoaded.length > 0) {
      setUploadedFiles((prev) => {
        const replacedIds = new Set(newlyLoaded.map((item) => item.id));
        const remaining = prev.filter((item) => !replacedIds.has(item.id));
        return [...newlyLoaded, ...remaining];
      });
      if (selectedProjectTab !== targetProjectId && sortedProjects.some((p) => p.id === targetProjectId)) {
        setSelectedProjectTab(targetProjectId);
      }
      selectWorkbookEntry(newlyLoaded[0]);
      const firstSheetsCount = newlyLoaded[0].workbook.sheets.length;
      showToast(
        replaceLogId
          ? `تم تحديث وحفظ النسخة الجديدة «${newlyLoaded[0].fileName}» (${firstSheetsCount} ورقة) سحابياً لموقع «${targetProjectName}».`
          : newlyLoaded.length === 1
            ? `تم رفع وحفظ «${newlyLoaded[0].fileName}» (${firstSheetsCount} ورقة) سحابياً لموقع «${targetProjectName}».`
            : `تم رفع وحفظ ${newlyLoaded.length} ملفات Excel سحابياً لموقع «${targetProjectName}».`
      );
    }

    if (wasAborted) {
      setUploadError('تم إلغاء رفع ملف Excel بناءً على طلبك.');
    } else if (errors.length > 0) {
      setUploadError(errors.join(' '));
    }

    setUploadProgress(null);
    setUploadProgressLabel('');
    setIsParsing(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Load & parse an Excel file already uploaded on the website (Site Deliverables or Daily Report) and sync to cloud if editable
  const handleLoadRemoteProjectExcel = async (source: RemoteProjectExcelSource) => {
    const existing = uploadedFiles.find(
      (f) => f.projectId === source.projectId && f.remoteKey === source.key
    );
    if (existing) {
      selectWorkbookEntry(existing);
      return;
    }

    setUploadError(null);
    setLoadingRemoteKey(source.key);
    try {
      let url = '';
      if (source.sourceType === 'deliverable' && source.deliverable) {
        url = await dataService.fetchSiteDeliverablePdfUrl(source.deliverable);
      } else if (source.sourceType === 'report' && source.reportId && source.attachment) {
        url = await dataService.fetchReportAttachmentUrl(source.reportId, source.attachment);
      }
      if (!url) {
        throw new Error('تعذر جلب رابط الملف من قاعدة البيانات.');
      }

      const resp = await fetch(url);
      if (!resp.ok) {
        throw new Error('تعذر تحميل بيانات ملف Excel.');
      }
      const buffer = await resp.arrayBuffer();
      const parsed = await parseDriveExcelWorkbook(buffer, source.fileName);
      if (parsed.sheets.length === 0) {
        throw new Error(`لم يتم العثور على أوراق عمل داخل «${source.fileName}».`);
      }

      const nowMs = Date.now();
      const entryId = 'xl-' + nowMs.toString(36) + '-' + Math.random().toString(36).slice(2, 6);
      const projectName =
        sortedProjects.find((p) => p.id === source.projectId)?.name || 'المشروع';

      let entry: UploadedExcelWorkbook;
      if (canEdit) {
        const analysisSummaryJson = buildAnalysisSummaryJson(parsed, {}, []);
        const cloudRecord = await dataService.uploadSharedExcelLog({
          id: entryId,
          projectId: source.projectId,
          projectName,
          fileName: source.fileName,
          buffer,
          sourceLabel: source.sourceLabel,
          analysisSummaryJson,
          sheetOverridesJson: '{}',
          excludedSheetIndices: []
        });
        const updatedIso = cloudRecord.updatedAt || cloudRecord.createdAt;
        entry = {
          id: cloudRecord.id,
          projectId: cloudRecord.projectId,
          fileName: cloudRecord.fileName,
          fileSize: cloudRecord.fileSizeBytes || buffer.byteLength,
          uploadedAt: formatCloudUpdatedAtArabic(updatedIso),
          savedAtMs: Date.parse(updatedIso) || nowMs,
          buffer,
          sourceLabel: cloudRecord.sourceLabel,
          remoteKey: source.key,
          uploadedBy: cloudRecord.uploadedBy,
          uploaderName: cloudRecord.uploaderName,
          r2Key: cloudRecord.r2Key,
          storageMode: cloudRecord.storageMode,
          updatedAtIso: updatedIso,
          isCloudSynced: true,
          cloudRecord,
          workbook: parsed,
          sheetOverrides: {},
          excludedSheetIndices: []
        };
      } else {
        entry = {
          id: entryId,
          projectId: source.projectId,
          fileName: source.fileName,
          fileSize: source.fileSize || buffer.byteLength,
          uploadedAt: formatCloudUpdatedAtArabic(new Date(nowMs).toISOString()),
          savedAtMs: nowMs,
          buffer,
          sourceLabel: source.sourceLabel,
          remoteKey: source.key,
          uploadedBy: currentUser.id,
          uploaderName: currentUser.displayName,
          isCloudSynced: false,
          workbook: parsed,
          sheetOverrides: {},
          excludedSheetIndices: []
        };
      }

      setUploadedFiles((prev) => [entry, ...prev.filter((item) => item.id !== entry.id)]);
      persistEntryToStorage(entry);
      selectWorkbookEntry(entry);
      showToast(
        canEdit
          ? `تم استيراد وحفظ «${source.fileName}» (${parsed.sheets.length} ورقة) سحابياً من ${source.sourceLabel}.`
          : `تم فتح «${source.fileName}» (${parsed.sheets.length} ورقة) من ${source.sourceLabel}.`
      );
    } catch (err) {
      setUploadError(formatFirestoreError(err, 'تعذر فتح ملف Excel المرفوع على الموقع.'));
    } finally {
      setLoadingRemoteKey(null);
    }
  };

  const handleDownloadOriginalExcel = async (entry: UploadedExcelWorkbook) => {
    setUploadError(null);
    setDownloadingLogId(entry.id);
    try {
      if (entry.buffer) {
        const mime = getExcelMimeType(entry.fileName || 'log.xlsx');
        const blob = new Blob([entry.buffer], { type: mime });
        const objectUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = entry.fileName || 'log.xlsx';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
        showToast(`تم تحميل الملف الأصلي «${entry.fileName}».`);
        return;
      }

      const cloudRecord =
        entry.cloudRecord || accessibleCloudLogs.find((c) => c.id === entry.id);
      if (!cloudRecord) {
        throw new Error('لم يتم العثور على مرجع الملف في التخزين السحابي.');
      }
      await dataService.downloadSharedExcelLogFile(cloudRecord);
      showToast(`تم تحميل الملف الأصلي «${entry.fileName}» من التخزين السحابي.`);
    } catch (err) {
      setUploadError(formatFirestoreError(err, 'تعذر تحميل الملف الأصلي من التخزين السحابي.'));
    } finally {
      setDownloadingLogId(null);
    }
  };

  const handleRemoveUploadedFile = async (id: string) => {
    const target = uploadedFilesRef.current.find((item) => item.id === id);
    const isCloud =
      Boolean(target?.isCloudSynced) || accessibleCloudLogs.some((c) => c.id === id);

    setUploadError(null);
    if (isCloud) {
      try {
        await dataService.deleteSharedExcelLog(id);
      } catch (err) {
        setUploadError(formatFirestoreError(err, 'تعذر حذف شيت اللوج من السحابة.'));
        return;
      }
    }

    storedCacheMapRef.current.delete(id);
    void deleteStoredExcelFile(id);
    setUploadedFiles((prev) => {
      const removed = prev.find((item) => item.id === id);
      const next = prev.filter((item) => item.id !== id);
      if (activeFileId === id) {
        const sameProjectFiles = removed
          ? next.filter((item) => item.projectId === removed.projectId)
          : next;
        if (sameProjectFiles.length > 0) {
          selectWorkbookEntry(sameProjectFiles[0]);
        } else {
          setActiveFileId(null);
          setActiveView('overview');
        }
      }
      return next;
    });
    showToast('تم حذف شيت اللوج بنجاح.');
  };

  const handleDeleteAllExcelLogs = async () => {
    if (!isAdmin || !canEdit || isClearingAllLogs) return;
    setIsClearingAllLogs(true);
    setUploadError(null);
    try {
      await dataService.deleteAllSharedExcelLogs();
      await clearAllStoredExcelFiles();
      storedCacheMapRef.current.clear();
      setUploadedFiles([]);
      setActiveFileId(null);
      setActiveFileByProject({});
      setActiveView('overview');
      setConfirmClearAllLogs(false);
      showToast('تم حذف جميع شيتات اللوج من التخزين السحابي وقاعدة البيانات بنجاح.');
    } catch (err) {
      setUploadError(formatFirestoreError(err, 'تعذر حذف شيتات اللوج من السحابة.'));
      setConfirmClearAllLogs(false);
    } finally {
      setIsClearingAllLogs(false);
    }
  };

  const activeEntry = useMemo(() => {
    if (selectedProjectTab === 'all') return null;
    const found = projectUploadedFiles.find((f) => f.id === activeFileId);
    return found || projectUploadedFiles[0] || null;
  }, [selectedProjectTab, projectUploadedFiles, activeFileId]);

  const activeArchiveProject = useMemo(
    () => (activeEntry ? projects.find((p) => p.id === activeEntry.projectId) || null : null),
    [activeEntry, projects]
  );

  const isArchiveUnifiedMode = useMemo(
    () => canAccessProjectArchive(currentUser, activeArchiveProject),
    [currentUser, activeArchiveProject]
  );

  const archiveProjectCode = useMemo(
    () =>
      activeArchiveProject && isArchiveUnifiedMode
        ? resolveArchiveProjectCode(activeArchiveProject)
        : '',
    [activeArchiveProject, isArchiveUnifiedMode]
  );

  useEffect(() => {
    let cancelled = false;
    if (!isArchiveUnifiedMode || !archiveProjectCode) {
      setArchiveFiles([]);
      return;
    }
    const loadArchive = async () => {
      try {
        const res = await listProjectArchiveFiles(archiveProjectCode);
        if (cancelled) return;
        const sanitized = (res.files || []).filter(
          (item) => item && item.fileName && !isIgnoredSystemFileName(item.fileName)
        );
        setArchiveFiles(sanitized);
      } catch {
        if (!cancelled) setArchiveFiles([]);
      }
    };
    void loadArchive();
    return () => {
      cancelled = true;
    };
  }, [isArchiveUnifiedMode, archiveProjectCode]);

  const indexedArchiveIncoming = useMemo(
    () => (isArchiveUnifiedMode ? indexArchiveFilesForLogMatching(archiveFiles) : []),
    [isArchiveUnifiedMode, archiveFiles]
  );

  const triggerArchiveIncomingScanUpload = (
    row: ExtractedLogRow,
    sheetName: string,
    targetFolder: string,
    uploadKey: string
  ) => {
    if (!canEdit || !isArchiveUnifiedMode || !archiveProjectCode) return;
    pendingArchiveScanRef.current = { row, sheetName, targetFolder, uploadKey };
    if (archiveScanInputRef.current) {
      archiveScanInputRef.current.value = '';
      archiveScanInputRef.current.click();
    }
  };

  const handleArchiveScanFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = pendingArchiveScanRef.current;
    pendingArchiveScanRef.current = null;
    if (!file || !target || !canEdit || !isArchiveUnifiedMode || !archiveProjectCode) return;

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setUploadError('يرجى اختيار ملف PDF صالح لملف الـ SCAN.');
      return;
    }
    if (file.size > MAX_PDF_FILE_SIZE_BYTES) {
      setUploadError(
        `حجم ملف الـ SCAN يتجاوز الحد المسموح (${Math.round(MAX_PDF_FILE_SIZE_BYTES / (1024 * 1024))} ميجابايت).`
      );
      return;
    }

    const linkedName = buildLinkedPdfFileName(file.name, target.row);
    const linkedFile =
      linkedName !== file.name
        ? new File([file], linkedName, { type: 'application/pdf' })
        : file;

    setUploadError(null);
    setUploadingArchiveScanKey(target.uploadKey);
    try {
      const uploadedItem = await uploadProjectArchiveFile({
        projectCode: archiveProjectCode,
        folderPath: target.targetFolder,
        file: linkedFile
      });
      setArchiveFiles((prev) => [
        uploadedItem,
        ...prev.filter((item) => item.key !== uploadedItem.key)
      ]);
      showToast(`تم رفع ملف SCAN وربطه داخل ${target.targetFolder} بنجاح.`);
    } catch (err) {
      setUploadError(
        formatFirestoreError(err, 'تعذر رفع ملف الـ SCAN إلى أرشيف المشروع (INCOMING).')
      );
    } finally {
      setUploadingArchiveScanKey(null);
    }
  };

  const renderUnifiedArchiveScanButton = (
    match: RowR2MatchResult,
    referenceRow: ExtractedLogRow,
    sheetName: string,
    uploadKey: string
  ) => {
    if (uploadingArchiveScanKey === uploadKey) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1B1F] text-[#64748B] dark:text-[#A3A6B0] text-xs font-bold">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] dark:text-[#D6D8DE]" />
          <span>جاري الرفع...</span>
        </span>
      );
    }
    if (match.inFile) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setArchivePreviewFile(match.inFile!);
          }}
          className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm dark:shadow-none cursor-pointer transition-colors"
          title={`معاينة PDF (INCOMING): ${match.inFile.fileName}`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>SCAN</span>
        </button>
      );
    }
    if (canEdit) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            triggerArchiveIncomingScanUpload(
              referenceRow,
              sheetName,
              match.inTargetFolder,
              uploadKey
            );
          }}
          title={`رفع PDF وربطه داخل ${match.inTargetFolder}`}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-[#1D4ED8] dark:text-[#D6D8DE] border border-dashed border-[#BFDBFE] dark:border-[#3F434F] text-xs font-bold cursor-pointer transition-colors"
        >
          <Upload className="w-3 h-3 shrink-0" />
          <span>إضافة SCAN</span>
        </button>
      );
    }
    return <span className="text-[#94A3B8] dark:text-[#7A7D87]">—</span>;
  };

  // Unfiltered analysis used to discover all available years/dates across the workbook
  const unfilteredWorkbookAnalysis = useMemo(() => {
    if (!activeEntry) return null;
    return analyzeWorkbook(
      activeEntry.workbook,
      activeEntry.sheetOverrides,
      activeEntry.excludedSheetIndices
    );
  }, [activeEntry]);

  // Full multi-sheet analysis across all active (non-deleted) internal sheets with active date filter
  const baseWorkbookAnalysis = useMemo(() => {
    if (!activeEntry) return null;
    if (!dateFilterActive) return unfilteredWorkbookAnalysis;
    return analyzeWorkbook(
      activeEntry.workbook,
      activeEntry.sheetOverrides,
      activeEntry.excludedSheetIndices,
      dateFilter
    );
  }, [activeEntry, dateFilter, dateFilterActive, unfilteredWorkbookAnalysis]);

  // Filtered workbook analysis when user selects specific sheets/groups from the hierarchical sheet filter
  const workbookAnalysis = useMemo(() => {
    if (!baseWorkbookAnalysis) return null;
    if (selectedSheetIndices.size === 0) return baseWorkbookAnalysis;
    const filteredSheets = baseWorkbookAnalysis.sheets.filter((s) =>
      selectedSheetIndices.has(s.sheetIndex)
    );
    if (filteredSheets.length === baseWorkbookAnalysis.sheets.length) {
      return baseWorkbookAnalysis;
    }
    return summarizeAnalyzedSheets(filteredSheets);
  }, [baseWorkbookAnalysis, selectedSheetIndices]);

  // Sheet filter toggle handlers (matching ExcelLogItemFilterPopover UX)
  const toggleWorkbookSheetFilter = (sheetIndex: number) => {
    setSelectedSheetIndices((prev) => {
      const next = new Set(prev);
      if (next.has(sheetIndex)) {
        next.delete(sheetIndex);
      } else {
        next.add(sheetIndex);
      }
      return next;
    });
    if (typeof activeView === 'number') {
      setActiveView('overview');
    }
  };

  const toggleWorkbookSheetGroupFilter = (sheetIndices: number[]) => {
    setSelectedSheetIndices((prev) => {
      const next = new Set(prev);
      const allGroupSelected =
        sheetIndices.length > 0 && sheetIndices.every((idx) => next.has(idx));
      if (allGroupSelected) {
        sheetIndices.forEach((idx) => next.delete(idx));
      } else {
        sheetIndices.forEach((idx) => next.add(idx));
      }
      return next;
    });
    if (typeof activeView === 'number') {
      setActiveView('overview');
    }
  };

  const removeWorkbookSheetGroupFilter = (sheetIndices: number[]) => {
    setSelectedSheetIndices((prev) => {
      const next = new Set(prev);
      sheetIndices.forEach((idx) => next.delete(idx));
      return next;
    });
  };

  const selectAllWorkbookSheetsFilter = () => {
    if (!baseWorkbookAnalysis) return;
    setSelectedSheetIndices(new Set(baseWorkbookAnalysis.sheets.map((s) => s.sheetIndex)));
    if (typeof activeView === 'number') {
      setActiveView('overview');
    }
  };

  const clearAllWorkbookSheetsFilter = () => {
    setSelectedSheetIndices(new Set());
  };

  // Full date metadata (available years, earliest/latest date, reply dates availability)
  const fullDateMeta = useMemo(() => {
    if (!unfilteredWorkbookAnalysis) return null;
    return buildWorkbookDateSummary(
      unfilteredWorkbookAnalysis.sheets,
      'year',
      dateFilter.field
    );
  }, [unfilteredWorkbookAnalysis, dateFilter.field]);

  // Filtered timeline summary (monthly or yearly) for the Date Analytics tab
  const dateTimelineSummary = useMemo(() => {
    if (!workbookAnalysis) return null;
    return buildWorkbookDateSummary(
      workbookAnalysis.sheets,
      timelineGranularity,
      dateFilter.field
    );
  }, [workbookAnalysis, timelineGranularity, dateFilter.field]);

  const activeSheetAnalytics: SheetAnalytics | null = useMemo(() => {
    if (!baseWorkbookAnalysis || typeof activeView !== 'number') return null;
    return baseWorkbookAnalysis.sheets.find((s) => s.sheetIndex === activeView) || null;
  }, [baseWorkbookAnalysis, activeView]);

  const activeRawSheet = useMemo(() => {
    if (!activeEntry || typeof activeView !== 'number') return null;
    if (activeEntry.excludedSheetIndices.includes(activeView)) return null;
    return activeEntry.workbook.sheets[activeView] || null;
  }, [activeEntry, activeView]);

  const effectiveDateMeta = selectedProjectTab === 'all' ? allProjectsDateMeta : fullDateMeta;

  const applyQuickRangePreset = (preset: 'last7' | 'last30' | 'last90' | 'thisMonth' | 'thisYear') => {
    const baseStr = effectiveDateMeta?.latestDate || new Date().toISOString().slice(0, 10);
    const [y, m, d] = baseStr.split('-').map(Number);
    const endDate = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    const toISO = (dt: Date) => dt.toISOString().slice(0, 10);

    if (preset === 'thisMonth') {
      const yr = String(endDate.getUTCFullYear());
      const mo = String(endDate.getUTCMonth() + 1).padStart(2, '0');
      setDateFilter((prev) => ({ ...prev, mode: 'month', year: yr, month: mo }));
      return;
    }
    if (preset === 'thisYear') {
      const yr = String(endDate.getUTCFullYear());
      setDateFilter((prev) => ({ ...prev, mode: 'year', year: yr }));
      return;
    }

    const daysBack = preset === 'last7' ? 6 : preset === 'last30' ? 29 : 89;
    const startDate = new Date(endDate.getTime() - daysBack * 86400 * 1000);
    setDateFilter((prev) => ({
      ...prev,
      mode: 'range',
      fromDate: toISO(startDate),
      toDate: toISO(endDate)
    }));
  };

  const handleDateModeChange = (mode: DateFilterMode) => {
    const defaultYear =
      dateFilter.year || effectiveDateMeta?.availableYears[0] || String(new Date().getFullYear());
    const defaultMonth =
      dateFilter.month ||
      (effectiveDateMeta?.latestDate
        ? effectiveDateMeta.latestDate.slice(5, 7)
        : String(new Date().getMonth() + 1).padStart(2, '0'));

    if (mode === 'all') {
      setDateFilter((prev) => ({ ...DEFAULT_DATE_FILTER, field: prev.field }));
    } else if (mode === 'year') {
      setDateFilter((prev) => ({ ...prev, mode: 'year', year: defaultYear }));
    } else if (mode === 'month') {
      setDateFilter((prev) => ({ ...prev, mode: 'month', year: defaultYear, month: defaultMonth }));
    } else if (mode === 'quarter') {
      setDateFilter((prev) => ({ ...prev, mode: 'quarter', year: defaultYear }));
    } else {
      setDateFilter((prev) => ({
        ...prev,
        mode: 'range',
        fromDate: prev.fromDate || effectiveDateMeta?.earliestDate || '',
        toDate: prev.toDate || effectiveDateMeta?.latestDate || ''
      }));
    }
  };

  const deletedSheetsList = useMemo(() => {
    if (!activeEntry || activeEntry.excludedSheetIndices.length === 0) return [];
    return activeEntry.excludedSheetIndices
      .map((idx) => ({
        sheetIndex: idx,
        sheetName: activeEntry.workbook.sheets[idx]?.name || `Sheet ${idx + 1}`
      }))
      .sort((a, b) => a.sheetIndex - b.sheetIndex);
  }, [activeEntry]);

  const syncEntryMetaToCloud = (updated: UploadedExcelWorkbook) => {
    persistEntryToStorage(updated);
    if (canEdit && updated.isCloudSynced) {
      const summaryJson = buildAnalysisSummaryJson(
        updated.workbook,
        updated.sheetOverrides,
        updated.excludedSheetIndices
      );
      void dataService.updateSharedExcelLogMeta(
        updated.id,
        buildOverridesPayloadWithScans(updated.sheetOverrides, updated.sheetScanFiles),
        updated.excludedSheetIndices,
        summaryJson
      );
    }
  };

  const triggerScanPdfUpload = (sheetIndex: number, sheetName: string) => {
    if (!canEdit || !activeEntry) return;
    pendingScanSheetRef.current = { sheetIndex, sheetName };
    if (scanFileInputRef.current) {
      scanFileInputRef.current.value = '';
      scanFileInputRef.current.click();
    }
  };

  const handleScanPdfFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetSheet = pendingScanSheetRef.current;
    pendingScanSheetRef.current = null;
    if (!file || !targetSheet || !activeEntry || !canEdit) return;

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setUploadError('يرجى اختيار ملف PDF صالح لملف الـ SCAN.');
      return;
    }
    if (file.size > MAX_PDF_FILE_SIZE_BYTES) {
      setUploadError(
        `حجم ملف الـ SCAN يتجاوز الحد المسموح (${Math.round(MAX_PDF_FILE_SIZE_BYTES / (1024 * 1024))} ميجابايت).`
      );
      return;
    }

    const entryId = activeEntry.id;
    const projectId = activeEntry.projectId;
    const sheetKey = String(targetSheet.sheetIndex);
    const previousScanKey = activeEntry.sheetScanFiles?.[sheetKey]?.r2Key;

    setUploadError(null);
    setUploadingScanSheetIndex(targetSheet.sheetIndex);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_') || `scan_${sheetKey}.pdf`;
      const uploadRes = await uploadBlobToR2({
        category: 'excel-logs',
        scopeId: projectId,
        fileId: `scan_${Date.now()}_${sheetKey}`,
        fileName: safeName,
        contentType: 'application/pdf',
        data: file
      });

      const scanMeta: SheetScanFileMeta = {
        fileName: file.name,
        r2Key: uploadRes.key,
        fileSize: uploadRes.size || file.size,
        uploadedAt: new Date().toISOString(),
        uploadedByName: currentUser.displayName
      };

      setUploadedFiles((prev) =>
        prev.map((entry) => {
          if (entry.id !== entryId) return entry;
          const updated: UploadedExcelWorkbook = {
            ...entry,
            sheetScanFiles: {
              ...(entry.sheetScanFiles || {}),
              [sheetKey]: scanMeta
            }
          };
          syncEntryMetaToCloud(updated);
          return updated;
        })
      );

      if (previousScanKey && previousScanKey !== uploadRes.key) {
        void deleteR2Object(previousScanKey).catch(() => undefined);
      }

      if (
        scanPreviewTarget &&
        scanPreviewTarget.sheetIndex === targetSheet.sheetIndex
      ) {
        const blobUrl = URL.createObjectURL(file);
        setScanPreviewBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return blobUrl;
        });
        setScanPreviewTarget({
          sheetIndex: targetSheet.sheetIndex,
          sheetName: targetSheet.sheetName,
          meta: scanMeta
        });
      }

      showToast(`تم رفع ملف SCAN للورقة «${targetSheet.sheetName}» بنجاح.`);
    } catch (err) {
      setUploadError(
        formatFirestoreError(err, 'تعذر رفع ملف الـ SCAN إلى التخزين السحابي.')
      );
    } finally {
      setUploadingScanSheetIndex(null);
    }
  };

  const handleOpenScanPdfPreview = async (
    sheetIndex: number,
    sheetName: string,
    meta: SheetScanFileMeta
  ) => {
    setUploadError(null);
    setLoadingScanSheetIndex(sheetIndex);
    try {
      const blob = await fetchR2FileBlob(meta.r2Key, {
        fileName: meta.fileName,
        fallbackMimeType: 'application/pdf'
      });
      const pdfBlob =
        blob.type === 'application/pdf'
          ? blob
          : new Blob([blob], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(pdfBlob);
      setScanPreviewBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return blobUrl;
      });
      setScanPreviewTarget({ sheetIndex, sheetName, meta });
    } catch (err) {
      setUploadError(
        formatFirestoreError(err, 'تعذر فتح معاينة ملف الـ SCAN من السحابة.')
      );
    } finally {
      setLoadingScanSheetIndex(null);
    }
  };

  const handleCloseScanPreview = () => {
    setScanPreviewTarget(null);
    setScanPreviewBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  };

  const handleDownloadScanPdf = () => {
    if (!scanPreviewTarget || !scanPreviewBlobUrl) return;
    const a = document.createElement('a');
    a.href = scanPreviewBlobUrl;
    a.download = scanPreviewTarget.meta.fileName || 'scan.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleRemoveScanPdf = (sheetIndex: number, sheetName: string) => {
    if (!canEdit || !activeEntry) return;
    const sheetKey = String(sheetIndex);
    const oldKey = activeEntry.sheetScanFiles?.[sheetKey]?.r2Key;
    const entryId = activeEntry.id;

    setUploadedFiles((prev) =>
      prev.map((entry) => {
        if (entry.id !== entryId) return entry;
        const nextScans = { ...(entry.sheetScanFiles || {}) };
        delete nextScans[sheetKey];
        const updated: UploadedExcelWorkbook = {
          ...entry,
          sheetScanFiles: nextScans
        };
        syncEntryMetaToCloud(updated);
        return updated;
      })
    );

    if (oldKey) {
      void deleteR2Object(oldKey).catch(() => undefined);
    }
    if (scanPreviewTarget?.sheetIndex === sheetIndex) {
      handleCloseScanPreview();
    }
    showToast(`تمت إزالة ملف SCAN من الورقة «${sheetName}».`);
  };

  const handleDeleteInternalSheet = (sheetIndex: number, sheetName: string) => {
    if (!canEdit) return;
    if (!activeEntry) return;
    setUploadedFiles((prev) =>
      prev.map((entry) => {
        if (entry.id !== activeEntry.id) return entry;
        if (entry.excludedSheetIndices.includes(sheetIndex)) return entry;
        const updated = {
          ...entry,
          excludedSheetIndices: [...entry.excludedSheetIndices, sheetIndex]
        };
        syncEntryMetaToCloud(updated);
        return updated;
      })
    );
    setSelectedSheetIndices((prev) => {
      if (!prev.has(sheetIndex)) return prev;
      const next = new Set(prev);
      next.delete(sheetIndex);
      return next;
    });
    if (activeView === sheetIndex) {
      setActiveView('overview');
      resetSheetFilters();
      setInspectRow(null);
    }
    showToast(`تم حذف الورقة الداخلية «${sheetName}» من التحليل.`);
  };

  const handleRestoreInternalSheet = (sheetIndex: number, sheetName: string) => {
    if (!activeEntry) return;
    setUploadedFiles((prev) =>
      prev.map((entry) => {
        if (entry.id !== activeEntry.id) return entry;
        const updated = {
          ...entry,
          excludedSheetIndices: entry.excludedSheetIndices.filter((i) => i !== sheetIndex)
        };
        syncEntryMetaToCloud(updated);
        return updated;
      })
    );
    showToast(`تمت استعادة الورقة الداخلية «${sheetName}» إلى التحليل.`);
  };

  const handleRestoreAllInternalSheets = () => {
    if (!activeEntry || activeEntry.excludedSheetIndices.length === 0) return;
    const count = activeEntry.excludedSheetIndices.length;
    setUploadedFiles((prev) =>
      prev.map((entry) => {
        if (entry.id !== activeEntry.id) return entry;
        const updated = { ...entry, excludedSheetIndices: [] };
        syncEntryMetaToCloud(updated);
        return updated;
      })
    );
    showToast(`تمت استعادة جميع الأوراق المحذوفة (${count}).`);
  };

  // Update per-sheet header row or column mapping override (live-updates both sheet & overview)
  const updateActiveSheetOverride = (nextConfig: SheetOverrideConfig) => {
    if (!activeEntry || typeof activeView !== 'number') return;
    const sheetIdx = activeView;
    setUploadedFiles((prev) =>
      prev.map((entry) => {
        if (entry.id !== activeEntry.id) return entry;
        const updated = {
          ...entry,
          sheetOverrides: {
            ...entry.sheetOverrides,
            [sheetIdx]: nextConfig
          }
        };
        syncEntryMetaToCloud(updated);
        return updated;
      })
    );
  };

  const resetActiveSheetOverride = () => {
    if (!activeEntry || typeof activeView !== 'number') return;
    const sheetIdx = activeView;
    setUploadedFiles((prev) =>
      prev.map((entry) => {
        if (entry.id !== activeEntry.id) return entry;
        const copy = { ...entry.sheetOverrides };
        delete copy[sheetIdx];
        const updated = { ...entry, sheetOverrides: copy };
        syncEntryMetaToCloud(updated);
        return updated;
      })
    );
  };

  const handleHeaderRowChange = (newRowIdx: number) => {
    if (!activeRawSheet) return;
    const headers = getEffectiveSheetHeaders(activeRawSheet, newRowIdx);
    const samples = activeRawSheet.rawRows.slice(newRowIdx + 1, newRowIdx + 36);
    updateActiveSheetOverride({
      headerRowIndex: newRowIdx,
      mapping: autoDetectColumnMapping(headers, samples)
    });
  };

  const handleColumnMappingChange = (key: keyof LogColumnMapping, colIdx: number) => {
    if (!activeSheetAnalytics) return;
    updateActiveSheetOverride({
      headerRowIndex: activeSheetAnalytics.headerRowIndex,
      mapping: {
        ...activeSheetAnalytics.mapping,
        [key]: colIdx
      }
    });
  };

  // Independent per-serial latest-revision verification for the active sheet:
  // evaluates each serial's revisions separately so rejected (C/D) counts reflect ONLY the latest revision per serial.
  const activeSheetSerialSummary = useMemo(() => {
    if (!activeSheetAnalytics) return null;
    return resolveLatestRowsPerSerial(activeSheetAnalytics.allRows);
  }, [activeSheetAnalytics]);

  // Filtered rows for the active individual sheet (defaults strictly to latest revision per serial)
  const filteredRows = useMemo(() => {
    if (!activeSheetAnalytics) return [];
    const sourceRows =
      revisionViewMode === 'latest'
        ? activeSheetSerialSummary?.latestRows || activeSheetAnalytics.latestRows
        : activeSheetAnalytics.allRows;
    const pq = prepareSmartSearchQuery(tableSearch);
    return sourceRows.filter((row) => {
      if (filterStatus === 'REJECTED') {
        if (row.statusCode !== 'C' && row.statusCode !== 'D') return false;
      } else if (filterStatus !== 'all' && row.statusCode !== filterStatus) {
        return false;
      }
      if (filterDiscipline !== 'all' && row.discipline !== filterDiscipline) return false;
      if (pq.norm) {
        const matched = matchesSmartSearch(pq, [
          row.submittalNumber,
          row.lastCode,
          row.description,
          row.discipline,
          row.location,
          row.statusRaw,
          row.remarks,
          ...Object.values(row.rawCells)
        ]);
        if (!matched) return false;
      }
      return true;
    });
  }, [
    activeSheetAnalytics,
    activeSheetSerialSummary,
    revisionViewMode,
    filterStatus,
    filterDiscipline,
    tableSearch
  ]);

  // All revisions belonging to the currently inspected serial (matched by canonical serial key)
  const inspectedCodeRevisions = useMemo(() => {
    if (!inspectRow || !activeSheetAnalytics) return [];
    const targetSerial = (inspectRow.baseCode || inspectRow.submittalNumber || '').trim();
    if (!targetSerial) return [];
    const targetKey = normalizeCodeGroupKey(targetSerial);
    return activeSheetAnalytics.allRows
      .filter((r) => {
        const rowSerial = (r.baseCode || r.submittalNumber || '').trim();
        return rowSerial ? normalizeCodeGroupKey(rowSerial) === targetKey : false;
      })
      .sort((a, b) => {
        if (a.revNumber !== b.revNumber) return a.revNumber - b.revNumber;
        return a.rowIndex - b.rowIndex;
      });
  }, [inspectRow, activeSheetAnalytics]);

  // Determine which structured columns actually contain real data in this sheet
  const tableColFlags = useMemo(() => {
    if (!activeSheetAnalytics) {
      return {
        code: false,
        description: false,
        discipline: false,
        rev: false,
        lastCode: false,
        status: false,
        submissionDate: false,
        replyDate: false
      };
    }
    const rows = activeSheetAnalytics.allRows;
    const m = activeSheetAnalytics.mapping;
    return {
      code: m.submittalNumber >= 0 || rows.some((r) => Boolean(r.submittalNumber)),
      description: rows.some((r) => Boolean(r.description || r.location)),
      discipline: m.discipline >= 0 && rows.some((r) => Boolean(r.discipline)),
      rev:
        activeSheetAnalytics.supersededCount > 0 || rows.some((r) => Boolean(r.rev)),
      lastCode: m.lastCode >= 0 && rows.some((r) => Boolean(r.lastCode)),
      status:
        activeSheetAnalytics.hasStatusColumn &&
        rows.some((r) => Boolean(r.statusRaw || r.statusCode !== 'OTHER')),
      submissionDate: m.submissionDate >= 0 && rows.some((r) => Boolean(r.submissionDate)),
      replyDate: m.replyDate >= 0 && rows.some((r) => Boolean(r.replyDate))
    };
  }, [activeSheetAnalytics]);

  // Column dropdown options containing ONLY columns with real headers or real data
  const populatedMappingOptions = useMemo(() => {
    if (!activeSheetAnalytics || !activeRawSheet) return [];
    const headerRow = activeRawSheet.rawRows[activeSheetAnalytics.headerRowIndex] || [];
    const dataRows = activeRawSheet.rawRows.slice(
      activeSheetAnalytics.headerRowIndex + 1,
      activeSheetAnalytics.headerRowIndex + 200
    );
    const mappedSet = new Set<number>(Object.values(activeSheetAnalytics.mapping));
    return activeSheetAnalytics.headers
      .map((label, colIdx) => {
        const hasRealHeader = Boolean((headerRow[colIdx] || '').trim());
        const hasData = dataRows.some((r) => Boolean((r[colIdx] || '').trim()));
        return { colIdx, label, keep: hasRealHeader || hasData || mappedSet.has(colIdx) };
      })
      .filter((item) => item.keep);
  }, [activeSheetAnalytics, activeRawSheet]);

  // Determine whether the active sheet uses standard DC columns or custom raw columns
  const useCustomColumnsTable = useMemo(() => {
    if (!activeSheetAnalytics) return false;
    const m = activeSheetAnalytics.mapping;
    return m.submittalNumber === -1 && m.lastCode === -1 && m.description === -1 && m.status === -1;
  }, [activeSheetAnalytics]);

  const customVisibleHeaders = useMemo(() => {
    if (!activeSheetAnalytics) return [];
    return activeSheetAnalytics.headers
      .filter(
        (h) =>
          h.trim().length > 0 &&
          activeSheetAnalytics.allRows.some((r) => Boolean(r.rawCells[h]))
      )
      .slice(0, 8);
  }, [activeSheetAnalytics]);

  // Chart data for comparing all non-empty internal sheets
  const overviewChartData = useMemo(() => {
    if (!workbookAnalysis) return [];
    return workbookAnalysis.sheets
      .filter((s) => s.totalRows > 0)
      .map((s) => ({
        sheetIndex: s.sheetIndex,
        name: s.sheetName.length > 16 ? s.sheetName.slice(0, 15) + '…' : s.sheetName,
        fullName: s.sheetName,
        معتمد: s.approvedCount,
        'تحت المراجعة': s.pendingCount,
        'تعديل / مرفوض': s.rejectedCount,
        أخرى: s.statusCounts.OTHER,
        الإجمالي: s.totalRows
      }));
  }, [workbookAnalysis]);

  // Submittals status distribution Donut data across the active workbook
  const overviewStatusDonutData = useMemo(() => {
    if (!workbookAnalysis) return { items: [], hasStatuses: false, total: 0 };
    const counts = workbookAnalysis.totals.statusCounts;
    const classifiedTotal = counts.A + counts.B + counts.W + counts.C + counts.D + counts.H;
    const hasStatuses = classifiedTotal > 0;
    const total = workbookAnalysis.totals.totalRows;

    if (hasStatuses) {
      const items = STATUS_CHART_META.map((meta) => {
        const value = counts[meta.key];
        return {
          statusKey: meta.key,
          name: meta.label,
          shortLabel: meta.shortLabel,
          fullName: meta.label,
          value,
          fill: meta.color,
          percent: total > 0 ? Math.round((value / total) * 100) : 0
        };
      }).filter((item) => item.value > 0);
      return { items, hasStatuses: true, total };
    }

    // Fallback: share of rows per internal sheet when workbook has no status column
    const items = workbookAnalysis.sheets
      .filter((s) => s.totalRows > 0)
      .slice(0, 8)
      .map((s, idx) => ({
        statusKey: 'OTHER' as const,
        sheetIndex: s.sheetIndex,
        name: s.sheetName,
        shortLabel: s.sheetName,
        fullName: s.sheetName,
        value: s.totalRows,
        fill: SHEET_SHARE_COLORS[idx % SHEET_SHARE_COLORS.length],
        percent: total > 0 ? Math.round((s.totalRows / total) * 100) : 0
      }));
    return { items, hasStatuses: false, total };
  }, [workbookAnalysis]);

  // Aggregated disciplines across all sheets for the Overview filter bar
  const overviewDisciplines = useMemo(() => {
    if (!workbookAnalysis) return [] as Array<{ name: string; count: number }>;
    const map = new Map<string, number>();
    for (const s of workbookAnalysis.sheets) {
      for (const d of s.disciplines) {
        map.set(d.name, (map.get(d.name) || 0) + d.count);
      }
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [workbookAnalysis]);

  const overviewHasAnyStatusColumn = useMemo(
    () => Boolean(workbookAnalysis?.sheets.some((s) => s.hasStatusColumn)),
    [workbookAnalysis]
  );

  const overviewFilterActive = Boolean(
    overviewTableSearch.trim() ||
      overviewFilterStatus !== 'all' ||
      overviewFilterDiscipline !== 'all'
  );

  // Filtered sheets & cross-sheet matching rows for the Overview Master Summary Table
  const { filteredOverviewSheets, overviewMatchedRows } = useMemo(() => {
    if (!workbookAnalysis) {
      return {
        filteredOverviewSheets: [] as Array<{ sheet: SheetAnalytics; matchedCount: number }>,
        overviewMatchedRows: [] as Array<{
          sheetIndex: number;
          sheetName: string;
          row: ExtractedLogRow;
        }>
      };
    }

    const pq = prepareSmartSearchQuery(overviewTableSearch);
    const sheetsOut: Array<{ sheet: SheetAnalytics; matchedCount: number }> = [];
    const matchedRowsOut: Array<{
      sheetIndex: number;
      sheetName: string;
      row: ExtractedLogRow;
    }> = [];

    for (const s of workbookAnalysis.sheets) {
      if (!overviewFilterActive) {
        sheetsOut.push({ sheet: s, matchedCount: s.totalRows });
        continue;
      }

      const sheetHeaderMatchesSearch =
        Boolean(pq.norm) &&
        matchesSmartSearch(pq, [s.sheetName, s.lastCode, s.nextSuggestedCode]);

      const matched = s.latestRows.filter((row) => {
        if (overviewFilterStatus === 'REJECTED') {
          if (row.statusCode !== 'C' && row.statusCode !== 'D') {
            return false;
          }
        } else if (overviewFilterStatus !== 'all' && row.statusCode !== overviewFilterStatus) {
          return false;
        }
        if (overviewFilterDiscipline !== 'all' && row.discipline !== overviewFilterDiscipline) {
          return false;
        }
        if (pq.norm && !sheetHeaderMatchesSearch) {
          const isMatch = matchesSmartSearch(pq, [
            row.submittalNumber,
            row.lastCode,
            row.description,
            row.discipline,
            row.location,
            row.statusRaw,
            row.remarks,
            ...Object.values(row.rawCells)
          ]);
          if (!isMatch) return false;
        }
        return true;
      });

      const includeByHeaderOnly =
        sheetHeaderMatchesSearch &&
        overviewFilterStatus === 'all' &&
        overviewFilterDiscipline === 'all';

      if (matched.length > 0 || includeByHeaderOnly) {
        sheetsOut.push({ sheet: s, matchedCount: matched.length });
        for (const row of matched) {
          matchedRowsOut.push({
            sheetIndex: s.sheetIndex,
            sheetName: s.sheetName,
            row
          });
        }
      }
    }

    return {
      filteredOverviewSheets: sheetsOut,
      overviewMatchedRows: matchedRowsOut
    };
  }, [
    workbookAnalysis,
    overviewFilterActive,
    overviewTableSearch,
    overviewFilterStatus,
    overviewFilterDiscipline
  ]);

  // Multi-file comparison chart data (sheet counts & submittals per uploaded file in active project)
  const filesComparisonChartData = useMemo(() => {
    if (projectUploadedFiles.length < 2) return [];
    return projectUploadedFiles.map((entry) => {
      const analysis = analyzeWorkbook(
        entry.workbook,
        entry.sheetOverrides,
        entry.excludedSheetIndices,
        dateFilterActive ? dateFilter : undefined
      );
      const shortName =
        entry.fileName.replace(/\.[^/.]+$/, '').length > 16
          ? entry.fileName.replace(/\.[^/.]+$/, '').slice(0, 15) + '…'
          : entry.fileName.replace(/\.[^/.]+$/, '');
      return {
        fileId: entry.id,
        name: shortName,
        fullName: entry.fileName,
        'عدد الشيتات': analysis.totals.sheetsCount,
        'إجمالي البنود': analysis.totals.totalRows,
        معتمد: analysis.totals.approvedCount,
        'تحت المراجعة': analysis.totals.pendingCount,
        'تعديل / مرفوض': analysis.totals.rejectedCount
      };
    });
  }, [projectUploadedFiles, dateFilter, dateFilterActive]);

  // Individual Sheet Donut & Secondary Bar chart data (strictly per-serial latest revision)
  const activeSheetStatusDonutData = useMemo(() => {
    if (!activeSheetAnalytics || !activeSheetSerialSummary || activeSheetSerialSummary.latestRows.length === 0) {
      return [];
    }
    const counts = activeSheetSerialSummary.statusCounts;
    const total = activeSheetSerialSummary.latestRows.length;
    return STATUS_CHART_META.map((meta) => {
      const value = counts[meta.key];
      return {
        statusKey: meta.key,
        name: meta.label,
        shortLabel: meta.shortLabel,
        fullName: meta.label,
        value,
        fill: meta.color,
        percent: total > 0 ? Math.round((value / total) * 100) : 0
      };
    }).filter((item) => item.value > 0);
  }, [activeSheetAnalytics, activeSheetSerialSummary]);

  const activeSheetSecondaryBarData = useMemo(() => {
    if (!activeSheetAnalytics) return { mode: 'none' as const, items: [] };
    if (activeSheetAnalytics.disciplines.length > 0) {
      return {
        mode: 'disciplines' as const,
        items: activeSheetAnalytics.disciplines.slice(0, 10).map((d) => ({
          key: d.name,
          name: d.name.length > 14 ? d.name.slice(0, 13) + '…' : d.name,
          fullName: d.name,
          البنود: d.count
        }))
      };
    }
    if (activeSheetAnalytics.prefixBreakdown.length > 1) {
      return {
        mode: 'prefixes' as const,
        items: activeSheetAnalytics.prefixBreakdown.slice(0, 10).map((p) => ({
          key: p.prefix,
          name: p.prefix.length > 14 ? p.prefix.slice(0, 13) + '…' : p.prefix,
          fullName: p.prefix,
          البنود: p.count
        }))
      };
    }
    return { mode: 'none' as const, items: [] };
  }, [activeSheetAnalytics]);

  const handleExportActiveSheet = () => {
    if (!activeEntry || !activeSheetAnalytics || filteredRows.length === 0) return;
    exportExtractedLogsToExcel(filteredRows, activeEntry.fileName, activeSheetAnalytics.sheetName);
    showToast(
      `تم تصدير ${filteredRows.length} سجل من ورقة «${activeSheetAnalytics.sheetName}» بنجاح.`
    );
  };

  const handleExportWorkbookSummary = () => {
    if (!activeEntry || !workbookAnalysis) return;
    exportWorkbookSummaryToExcel(activeEntry.fileName, workbookAnalysis.sheets);
    showToast(
      `تم تصدير تقرير التحليل الشامل لـ ${workbookAnalysis.sheets.length} ورقة داخلية بنجاح.`
    );
  };

  const handleExportAllProjectsPdf = async () => {
    if (isExportingPdf || allProjectsOverview.perProject.length === 0) return;
    setIsExportingPdf(true);
    setUploadError(null);
    try {
      const result = await generateExcelLogsAllProjectsPdfBlob({
        periodLabel: dateFilterActive ? activeDateFilterLabel : 'كافة الفترات',
        items: allProjectsOverview.perProject.map((p) => ({
          projectName: p.project.name,
          projectCode: p.project.code,
          filesCount: p.filesCount,
          sheetsCount: p.sheetsCount,
          totalRows: p.totalRows,
          approvedCount: p.approvedCount,
          pendingCount: p.pendingCount,
          rejectedCount: p.rejectedCount,
          otherCount: p.otherCount,
          approvalRate: p.approvalRate,
          latestFileName: p.latestFileName
        })),
        totals: allProjectsOverview.totals
      });
      triggerPdfDownload(result.blob, result.fileName);
      showToast(`تم تصدير تقرير جميع المشاريع بصيغة PDF بنجاح (${result.pageCount} صفحة).`);
    } catch (err) {
      setUploadError(formatFirestoreError(err, 'تعذر إنشاء ملف PDF. يرجى المحاولة مرة أخرى.'));
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportWorkbookPdf = async () => {
    if (isExportingPdf || !activeEntry || !workbookAnalysis || workbookAnalysis.sheets.length === 0) {
      return;
    }
    setIsExportingPdf(true);
    setUploadError(null);
    try {
      const result = await generateExcelLogsWorkbookPdfBlob({
        projectName: activeProject?.name || 'مشروع غير محدد',
        projectCode: activeProject?.code,
        fileName: activeEntry.fileName,
        periodLabel: dateFilterActive ? activeDateFilterLabel : 'كافة الفترات',
        totals: workbookAnalysis.totals,
        sheets: workbookAnalysis.sheets,
        timelineBuckets: activeView === 'dates' ? dateTimelineSummary?.buckets : undefined
      });
      triggerPdfDownload(result.blob, result.fileName);
      showToast(
        `تم تصدير التحليل الشامل لـ ${workbookAnalysis.sheets.length} ورقة بصيغة PDF (${result.pageCount} صفحة).`
      );
    } catch (err) {
      setUploadError(formatFirestoreError(err, 'تعذر إنشاء ملف PDF. يرجى المحاولة مرة أخرى.'));
    } finally {
      setIsExportingPdf(false);
    }
  };

  const buildActiveSheetPdfFilterSummary = (): string => {
    const parts: string[] = [];
    parts.push(revisionViewMode === 'latest' ? 'أحدث مراجعة (REV) فقط' : 'كافة المراجعات (بما فيها السابقة)');
    if (dateFilterActive) parts.push(`الفترة: ${activeDateFilterLabel}`);
    if (filterStatus !== 'all') {
      parts.push(
        `الموقف: ${filterStatus === 'REJECTED' ? 'مرفوض / إعادة تقديم (C+D)' : filterStatus}`
      );
    }
    if (filterDiscipline !== 'all') parts.push(`التخصص: ${filterDiscipline}`);
    if (tableSearch.trim()) parts.push(`بحث: «${tableSearch.trim()}»`);
    return parts.join('  ·  ');
  };

  const handleExportActiveSheetPdf = async (action: 'download' | 'share' | 'print') => {
    if (isExportingPdf || !activeEntry || !activeSheetAnalytics) return;

    const sheetOptions = {
      projectName: activeProject?.name || 'مشروع غير محدد',
      projectCode: activeProject?.code,
      fileName: activeEntry.fileName,
      sheet: activeSheetAnalytics,
      serialSummary: activeSheetSerialSummary,
      rows: filteredRows,
      includeRowsTable: sheetPdfIncludeRows,
      filterSummary: buildActiveSheetPdfFilterSummary()
    };

    if (action === 'print') {
      const htmlChunks = buildExcelLogsSheetPrintableHtmlChunks({
        ...sheetOptions,
        singleDocument: true
      });
      printHtmlViaHiddenIframe(htmlChunks[0]);
      setIsSheetPdfModalOpen(false);
      return;
    }

    setIsExportingPdf(true);
    setUploadError(null);
    try {
      const result = await generateExcelLogsSheetPdfBlob(sheetOptions);
      if (action === 'share') {
        const outcome = await shareOrDownloadPdf(
          result.blob,
          result.fileName,
          `تقرير ورقة ${activeSheetAnalytics.sheetName} — ${sheetOptions.projectName}`
        );
        showToast(
          outcome === 'shared'
            ? `تم تجهيز ومشاركة ملف PDF (${result.pageCount} صفحة).`
            : `تم تحميل ملف PDF لورقة «${activeSheetAnalytics.sheetName}» (${result.pageCount} صفحة).`
        );
      } else {
        triggerPdfDownload(result.blob, result.fileName);
        showToast(
          `تم تصدير تقرير ورقة «${activeSheetAnalytics.sheetName}» إلى PDF بنجاح (${result.pageCount} صفحة).`
        );
      }
      setIsSheetPdfModalOpen(false);
    } catch (err) {
      setUploadError(formatFirestoreError(err, 'تعذر إنشاء ملف PDF للورقة. يرجى المحاولة مرة أخرى.'));
    } finally {
      setIsExportingPdf(false);
    }
  };

  const renderStatusText = (code: SubmittalStatusCode | 'OTHER', raw: string) => {
    if (code !== 'OTHER' && SUBMITTAL_STATUS_CONFIG[code]) {
      const meta = SUBMITTAL_STATUS_CONFIG[code];
      const badgeClass =
        code === 'A' || code === 'B'
          ? 'bg-[#ECFDF5] text-[#059669] border-[#A7F3D0] dark:bg-[#1E2027] dark:text-[#E8E9ED] dark:border-[#3F434F]'
          : code === 'W'
            ? 'bg-[#F5F3FF] text-[#7C3AED] border-[#DDD6FE] dark:bg-[#1E2027] dark:text-[#E8E9ED] dark:border-[#3F434F]'
            : code === 'C' || code === 'D'
              ? 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA] dark:bg-[#1E2027] dark:text-[#A3A6B0] dark:border-[#3F434F]'
              : 'bg-[#FFF7ED] text-[#EA580C] border-[#FED7AA] dark:bg-[#1E2027] dark:text-[#E8E9ED] dark:border-[#3F434F]';
      return (
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-bold text-xs ${badgeClass}`}
          title={raw || meta.labelAr}
        >
          <span className="font-mono tabular-nums">{meta.code}</span>
          <span className="opacity-50">·</span>
          <span>{meta.labelAr}</span>
        </span>
      );
    }
    return (
      <span className="text-xs font-medium text-[#64748B] dark:text-[#A3A6B0]">
        {raw || '—'}
      </span>
    );
  };

  const activeProjectRemoteSources = activeProject
    ? remoteExcelSourcesByProject[activeProject.id] || []
    : [];

  return (
    <div className="space-y-4 sm:space-y-5 max-w-7xl mx-auto pb-16 bg-[#F8FAFC] dark:bg-transparent p-2 sm:p-5 dark:p-0 rounded-2xl text-[#0F172A] dark:text-[#F4F4F6]">
      {/* Hidden File Input */}
      {canEdit && (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".xlsx,.xls,.xlsm,.xlsb,.xltx,.xltm,.ods,.csv,.tsv"
          onChange={(e) => {
            if (e.target.files) {
              handleLocalFilesSelected(e.target.files);
            }
          }}
          className="hidden"
        />
      )}

      {/* Contextual Return Banner when navigated from "لوحة تحليل اللوجات" */}
      {dashboardNavIntent && onOpenDashboard && (
        <div className="bg-[#EFF6FF] dark:bg-[#131417] border border-[#BFDBFE] dark:border-[#3F434F] dark:border-r-4 dark:border-r-[#F5B301] rounded-xl px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs dark:shadow-none">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={onOpenDashboard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#F5B301] dark:hover:bg-[#FACC15] text-white dark:text-[#0B0D11] text-xs font-extrabold transition-colors cursor-pointer shrink-0 shadow-2xs"
            >
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              <span>العودة إلى لوحة تحليل اللوجات</span>
            </button>
            {dashboardNavIntent.sourceLabel && (
              <div className="flex items-center gap-1.5 text-xs text-[#1E3A8A] dark:text-[#D6D8DE] min-w-0">
                <span className="font-semibold text-[#64748B] dark:text-[#9699A4] shrink-0">
                  تم الفتح من:
                </span>
                <span className="font-bold truncate">{dashboardNavIntent.sourceLabel}</span>
                {dashboardNavIntent.statusFilter && (
                  <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#34353D] text-[10.5px] font-mono font-bold text-[#1D4ED8] dark:text-[#F5B301] shrink-0">
                    {dashboardNavIntent.statusFilter === 'REJECTED'
                      ? 'فلتر: C / D'
                      : `فلتر: ${dashboardNavIntent.statusFilter}`}
                  </span>
                )}
              </div>
            )}
          </div>
          {onDismissDashboardContext && (
            <button
              type="button"
              onClick={onDismissDashboardContext}
              title="إغلاق شريط العودة"
              aria-label="إغلاق شريط العودة"
              className="p-1 rounded-lg text-[#64748B] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F8F9FA] hover:bg-white/70 dark:hover:bg-[#222329] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Page Header */}
      <div className="bg-white dark:bg-[#131417] rounded-xl sm:rounded-2xl p-2.5 sm:p-5 border border-[#E2E8F0] dark:border-[#2F3037] dark:border-r-4 dark:border-r-[#4A4E5C] shadow-sm dark:shadow-none flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="w-6 h-6 sm:w-10 sm:h-10 rounded-md sm:rounded-xl bg-[#EFF6FF] dark:bg-[#1E2027] text-[#1D4ED8] dark:text-[#D6D8DE] border border-[#BFDBFE] dark:border-[#3F434F] flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-lg font-bold text-[#0F172A] dark:text-[#F4F4F6] leading-tight flex flex-wrap items-center gap-2">
              <span>شيتات اللوج حسب المواقع والمشاريع (Excel Logs)</span>
            </h2>
            <p className="text-[10px] sm:text-sm text-[#64748B] dark:text-[#A3A6B0] mt-0.5 leading-tight sm:leading-relaxed line-clamp-1 sm:line-clamp-none">
              تحليل واستعراض أوراق اللوج وحالات التقديمات على آخر Revision لكل مشروع
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto shrink-0">
          {onOpenDashboard && (
            <button
              type="button"
              onClick={onOpenDashboard}
              className="flex-1 sm:flex-none min-h-[38px] sm:min-h-[44px] px-2.5 sm:px-3.5 py-1.5 sm:py-2 bg-[#EFF6FF] hover:bg-[#DBEAFE] dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#F4F4F6] rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap touch-manipulation"
            >
              <BarChart3 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#2563EB] dark:text-[#F5B301]" />
              <span>لوحة تحليل اللوجات</span>
            </button>
          )}

          {canEdit && (
            <>
              {isAdmin && (uploadedFiles.length > 0 || accessibleCloudLogs.length > 0) && (
                <button
                  type="button"
                  disabled={isClearingAllLogs || isParsing}
                  onClick={() => setConfirmClearAllLogs(true)}
                  className="flex-1 sm:flex-none min-h-[38px] sm:min-h-[44px] px-2.5 sm:px-3.5 py-1.5 sm:py-2 bg-[#FEF2F2] hover:bg-red-100 dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] border border-[#FECACA] dark:border-[#3F434F] disabled:opacity-50 text-[#DC2626] dark:text-[#D6D8DE] rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap touch-manipulation"
                >
                  {isClearingAllLogs ? (
                    <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  )}
                  <span>حذف كل شيتات اللوج</span>
                </button>
              )}

              {activeProject && (projectUploadedFiles.length > 0 || activeProjectCloudLogs.length > 0) ? (
                <>
                  <button
                    type="button"
                    disabled={isParsing || sortedProjects.length === 0}
                    onClick={() => triggerReplaceUploadForProject(activeProject.id, activeEntry?.id)}
                    className="flex-1 sm:flex-none min-h-[38px] sm:min-h-[44px] px-2.5 sm:px-4 py-1.5 sm:py-2 bg-[#2563EB] hover:bg-[#1D4ED8] active:bg-[#1E40AF] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] dark:active:bg-[#333742] disabled:opacity-50 disabled:cursor-not-allowed text-white dark:text-[#F8F9FA] rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap touch-manipulation shadow-sm dark:shadow-none"
                  >
                    {isParsing ? (
                      <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    )}
                    <span>رفع نسخة محدّثة</span>
                  </button>
                  <button
                    type="button"
                    disabled={isParsing || sortedProjects.length === 0}
                    onClick={() => triggerUploadForProject(activeProject.id, null)}
                    className="flex-1 sm:flex-none min-h-[38px] sm:min-h-[44px] px-2.5 sm:px-3.5 py-1.5 sm:py-2 bg-[#F1F5F9] hover:bg-[#E2E8F0] dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] border border-[#E2E8F0] dark:border-[#2A2B30] disabled:opacity-50 disabled:cursor-not-allowed text-[#475569] dark:text-[#F4F4F6] rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap touch-manipulation"
                  >
                    <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span>إضافة ملف آخر</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={isParsing || sortedProjects.length === 0}
                  onClick={() => triggerUploadForProject(undefined, null)}
                  className="flex-1 sm:flex-none min-h-[38px] sm:min-h-[44px] px-3 sm:px-4 py-1.5 sm:py-2 bg-[#2563EB] hover:bg-[#1D4ED8] active:bg-[#1E40AF] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] dark:active:bg-[#333742] disabled:opacity-50 disabled:cursor-not-allowed text-white dark:text-[#F8F9FA] rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap touch-manipulation shadow-sm dark:shadow-none"
                >
                  {isParsing ? (
                    <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  )}
                  <span>
                    {activeProject
                      ? `رفع Excel لـ «${activeProject.name.length > 22 ? activeProject.name.slice(0, 21) + '…' : activeProject.name}»`
                      : 'رفع ملف Excel من الجهاز'}
                  </span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* =====================================================================
          INTERNAL PROJECTS / SITES TABS BAR (Scoped to User's Authorized Projects)
          ===================================================================== */}
      <div className="bg-white dark:bg-[#131417] rounded-2xl p-3.5 sm:p-4 border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6]">
            <Building2 className="w-4 h-4 text-[#2563EB] dark:text-[#D6D8DE] shrink-0" />
            <span>
              {isAdmin
                ? `مواقع ومشاريع النظام (${sortedProjects.length})`
                : `المشاريع المصرح لك بها (${sortedProjects.length})`}
            </span>
            {activeProject && (
              <>
                <span className="text-[#CBD5E1] dark:text-[#34353D]" aria-hidden="true">
                  /
                </span>
                <span className="text-[#1D4ED8] dark:text-[#D6D8DE] truncate max-w-[260px]">
                  {activeProject.name}
                </span>
                <span className="font-mono text-[11px] text-[#64748B] dark:text-[#A3A6B0]">
                  {activeProject.code}
                </span>
              </>
            )}
          </div>

          {sortedProjects.length > 6 && (
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-[#64748B] dark:text-[#7A7D87] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={projectTabSearch}
                onChange={(e) => setProjectTabSearch(e.target.value)}
                placeholder="بحث في المواقع..."
                className="w-full h-8 pr-8 pl-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] text-xs text-[#0F172A] dark:text-[#F4F4F6] placeholder:text-[#94A3B8] dark:placeholder:text-[#7A7D87] outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-0.5 px-0.5">
          {/* All Accessible Projects Summary Tab (shown for Admins or Site Users with 2+ assigned projects) */}
          {(isAdmin || sortedProjects.length > 1) && (
            <>
              <button
                type="button"
                onClick={() => selectProjectTab('all')}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                  selectedProjectTab === 'all'
                    ? 'bg-[#2563EB] dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-[#2563EB] dark:border-[#3F434F] shadow-sm dark:shadow-none'
                    : 'bg-[#F1F5F9] dark:bg-[#1A1B1F] text-[#475569] dark:text-[#A3A6B0] border-transparent dark:border-[#2A2B30] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] dark:hover:border-[#555A69]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span>{isAdmin ? 'كل المشاريع' : 'كل مشاريعي'}</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    selectedProjectTab === 'all'
                      ? 'text-blue-100 dark:text-[#D6D8DE]'
                      : 'text-[#64748B] dark:text-[#7A7D87]'
                  }`}
                >
                  ({sortedProjects.length})
                </span>
              </button>

              {sortedProjects.length > 0 && (
                <span className="h-5 w-px bg-[#E2E8F0] dark:bg-[#2A2B30] shrink-0 mx-0.5" />
              )}
            </>
          )}

          {/* Dedicated Internal Tab for Every Project Registered on the Website */}
          {visibleProjectTabs.map((project) => {
            const isSelected = selectedProjectTab === project.id;
            const localFilesCount = fileCountByProject[project.id] || 0;
            const remoteFilesCount = (remoteExcelSourcesByProject[project.id] || []).length;
            return (
              <button
                key={project.id}
                type="button"
                onClick={() => selectProjectTab(project.id)}
                title={`${project.name} (${project.code}) — ${localFilesCount} ملف لوج محمّل`}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                  isSelected
                    ? 'bg-[#2563EB] dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-[#2563EB] dark:border-[#3F434F] shadow-sm dark:shadow-none'
                    : 'bg-white dark:bg-[#1A1B1F] text-[#475569] dark:text-[#A3A6B0] border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA]'
                }`}
              >
                <span className="max-w-[200px] truncate">{project.name}</span>
                {isStandaloneLogProjectId(project.id) && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold shrink-0 ${
                      isSelected
                        ? 'bg-white/20 text-white dark:bg-[#333742] dark:text-[#F5B301]'
                        : 'bg-[#EFF6FF] dark:bg-[#24262D] text-[#1D4ED8] dark:text-[#D6D8DE]'
                    }`}
                  >
                    مستقل
                  </span>
                )}
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    isSelected
                      ? 'text-blue-100 dark:text-[#D6D8DE]'
                      : 'text-[#64748B] dark:text-[#7A7D87]'
                  }`}
                >
                  {localFilesCount > 0
                    ? `${localFilesCount} ملف`
                    : remoteFilesCount > 0
                      ? `${remoteFilesCount} بالموقع`
                      : project.code}
                </span>
              </button>
            );
          })}

          {sortedProjects.length === 0 && (
            <span className="text-xs text-[#64748B] dark:text-[#A3A6B0] px-2">
              لا توجد مشاريع مضافة على الموقع بعد — يمكنك إضافتها من تبويب «المشاريع».
            </span>
          )}
        </div>
      </div>

      {/* Cloud Upload Progress Card */}
      {uploadProgress && (
        <UploadProgressCard
          label={uploadProgressLabel || 'جاري رفع ملف Excel إلى السحابة...'}
          percent={uploadProgress.percent}
          uploadedBytes={uploadProgress.loadedBytes}
          totalBytes={uploadProgress.totalBytes}
          bytesPerSecond={uploadProgress.bytesPerSecond}
          etaSeconds={uploadProgress.etaSeconds}
          canCancel
          onCancel={handleCancelExcelUpload}
        />
      )}

      {/* Toast */}
      {toastMsg && (
        <div className="p-3 bg-[#ECFDF5] dark:bg-[#1E2027] border border-[#A7F3D0] dark:border-[#3F434F] rounded-xl text-[#047857] dark:text-[#E8E9ED] text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-[#10B981] dark:text-[#E8E9ED]" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Error Alert */}
      {uploadError && (
        <div className="p-3.5 bg-[#FEF2F2] dark:bg-[#1E2027] border border-[#FECACA] dark:border-[#3F434F] rounded-xl text-[#DC2626] dark:text-[#D6D8DE] text-xs font-bold flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#EF4444] dark:text-[#A3A6B0]" />
            <span>{uploadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="text-[#EF4444] hover:text-[#B91C1C] dark:text-[#A3A6B0] dark:hover:text-red-300 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =====================================================================
          ALL PROJECTS OVERVIEW TAB (selectedProjectTab === 'all')
          ===================================================================== */}
      {selectedProjectTab === 'all' && (
        <div className="space-y-5">
          {/* Cross-Projects Date Filter Panel */}
          <MobileFilterDrawer
            activeCount={dateFilterActive ? 1 : 0}
            label="فلتر التاريخ والفترات"
            summary={dateFilterActive ? activeDateFilterLabel : undefined}
            onReset={
              dateFilterActive
                ? () => setDateFilter((prev) => ({ ...DEFAULT_DATE_FILTER, field: prev.field }))
                : undefined
            }
          >
          <div className="bg-white dark:bg-[#131417] rounded-2xl p-3.5 sm:p-5 border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Calendar className="w-4 h-4 text-[#2563EB] dark:text-[#D6D8DE] shrink-0" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                  فلتر التاريخ والفترات عبر كل المشاريع
                </h3>
                {allProjectsDateMeta.earliestDate && allProjectsDateMeta.latestDate && (
                  <span className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#A3A6B0]">
                    ({allProjectsDateMeta.earliestDate} ← {allProjectsDateMeta.latestDate} ·{' '}
                    {allProjectsDateMeta.datedCount} بند مؤرخ)
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {allProjectsDateMeta.hasReplyDates && (
                  <div className="inline-flex items-center p-1 rounded-xl bg-[#F1F5F9] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] text-[11px]">
                    <button
                      type="button"
                      onClick={() => setDateFilter((prev) => ({ ...prev, field: 'submissionDate' }))}
                      className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                        dateFilter.field === 'submissionDate'
                          ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-xs dark:shadow-none'
                          : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                      }`}
                    >
                      تاريخ التقديم
                    </button>
                    <button
                      type="button"
                      onClick={() => setDateFilter((prev) => ({ ...prev, field: 'replyDate' }))}
                      className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                        dateFilter.field === 'replyDate'
                          ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-xs dark:shadow-none'
                          : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                      }`}
                    >
                      تاريخ الرد
                    </button>
                  </div>
                )}

                {dateFilterActive && (
                  <button
                    type="button"
                    onClick={() =>
                      setDateFilter((prev) => ({ ...DEFAULT_DATE_FILTER, field: prev.field }))
                    }
                    className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold text-[#DC2626] dark:text-[#D6D8DE] hover:bg-[#FEF2F2] dark:hover:bg-[#2C2F38] inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>إلغاء الفلتر</span>
                  </button>
                )}

                {allowPdfExport && (
                  <button
                    type="button"
                    disabled={isExportingPdf || allProjectsOverview.totals.filesCount === 0}
                    onClick={() => void handleExportAllProjectsPdf()}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] disabled:opacity-50 text-white dark:text-[#F8F9FA] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shadow-xs dark:shadow-none"
                    title="تصدير ملخص جميع المشاريع كملف PDF"
                  >
                    {isExportingPdf ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileDown className="w-3.5 h-3.5" />
                    )}
                    <span>تصدير تقرير PDF</span>
                  </button>
                )}
              </div>
            </div>

            {/* Mode Selector Buttons */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'كل الفترات' },
                  { id: 'year', label: 'حسب السنة' },
                  { id: 'month', label: 'حسب الشهر' },
                  { id: 'quarter', label: 'حسب الربع (Q1–Q4)' },
                  { id: 'range', label: 'فترة مخصصة (من – إلى)' }
                ] as { id: DateFilterMode; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleDateModeChange(m.id)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    dateFilter.mode === m.id
                      ? 'bg-[#2563EB] dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-[#2563EB] dark:border-[#3F434F]'
                      : 'bg-[#F1F5F9] dark:bg-[#1A1B1F] text-[#475569] dark:text-[#A3A6B0] border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Mode: By Year */}
            {dateFilter.mode === 'year' && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-bold text-[#475569] dark:text-[#A3A6B0]">
                  اختر السنة:
                </span>
                {allProjectsDateMeta.availableYears.length > 0 ? (
                  allProjectsDateMeta.availableYears.map((yr) => (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => setDateFilter((prev) => ({ ...prev, year: yr }))}
                      className={`px-3.5 py-1.5 rounded-lg font-mono tabular-nums text-xs font-bold border transition-colors cursor-pointer ${
                        dateFilter.year === yr
                          ? 'bg-[#2563EB] dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-[#2563EB] dark:border-[#3F434F]'
                          : 'bg-white dark:bg-[#1A1B1F] text-[#475569] dark:text-[#A3A6B0] border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA]'
                      }`}
                    >
                      {yr}
                    </button>
                  ))
                ) : (
                  <input
                    type="number"
                    min={2000}
                    max={2099}
                    value={dateFilter.year}
                    onChange={(e) =>
                      setDateFilter((prev) => ({ ...prev, year: e.target.value }))
                    }
                    placeholder="2026"
                    className="h-9 w-28 px-3 rounded-lg bg-white dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] font-mono text-xs text-[#0F172A] dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
                  />
                )}
              </div>
            )}

            {/* Mode: By Month */}
            {dateFilter.mode === 'month' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1 text-xs">
                <div>
                  <label className="block font-bold text-[#475569] dark:text-[#A3A6B0] mb-1">
                    السنة
                  </label>
                  <select
                    value={dateFilter.year}
                    onChange={(e) =>
                      setDateFilter((prev) => ({ ...prev, year: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] font-mono font-bold text-[#0F172A] dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
                  >
                    <option value="">كل السنوات</option>
                    {allProjectsDateMeta.availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-[#475569] dark:text-[#A3A6B0] mb-1">
                    الشهر
                  </label>
                  <select
                    value={dateFilter.month}
                    onChange={(e) =>
                      setDateFilter((prev) => ({ ...prev, month: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] font-bold text-[#0F172A] dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
                  >
                    <option value="">كل الشهور</option>
                    {ARABIC_MONTH_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Mode: By Quarter */}
            {dateFilter.mode === 'quarter' && (
              <div className="space-y-2.5 pt-1 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#475569] dark:text-[#A3A6B0]">السنة:</span>
                  <select
                    value={dateFilter.year}
                    onChange={(e) =>
                      setDateFilter((prev) => ({ ...prev, year: e.target.value }))
                    }
                    className="h-9 px-3 rounded-lg bg-white dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] font-mono font-bold text-[#0F172A] dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
                  >
                    <option value="">كل السنوات</option>
                    {allProjectsDateMeta.availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: '1', label: 'الربع الأول Q1', sub: 'يناير – مارس' },
                      { id: '2', label: 'الربع الثاني Q2', sub: 'أبريل – يونيو' },
                      { id: '3', label: 'الربع الثالث Q3', sub: 'يوليو – سبتمبر' },
                      { id: '4', label: 'الربع الرابع Q4', sub: 'أكتوبر – ديسمبر' }
                    ] as { id: '1' | '2' | '3' | '4'; label: string; sub: string }[]
                  ).map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setDateFilter((prev) => ({ ...prev, quarter: q.id }))}
                      className={`p-2.5 rounded-xl border text-right transition-colors cursor-pointer ${
                        dateFilter.quarter === q.id
                          ? 'bg-[#2563EB] dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-[#2563EB] dark:border-[#3F434F]'
                          : 'bg-white dark:bg-[#1A1B1F] text-[#0F172A] dark:text-[#F4F4F6] border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38]'
                      }`}
                    >
                      <div className="font-bold text-xs">{q.label}</div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          dateFilter.quarter === q.id
                            ? 'text-blue-100 dark:text-[#D6D8DE]'
                            : 'text-[#64748B] dark:text-[#A3A6B0]'
                        }`}
                      >
                        {q.sub}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Mode: Custom Date Range */}
            {dateFilter.mode === 'range' && (
              <div className="space-y-3 pt-1 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#475569] dark:text-[#A3A6B0] mb-1">
                      من تاريخ
                    </label>
                    <input
                      type="date"
                      value={dateFilter.fromDate}
                      onChange={(e) =>
                        setDateFilter((prev) => ({ ...prev, fromDate: e.target.value }))
                      }
                      className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] font-mono font-bold text-[#0F172A] dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#475569] dark:text-[#A3A6B0] mb-1">
                      إلى تاريخ
                    </label>
                    <input
                      type="date"
                      value={dateFilter.toDate}
                      onChange={(e) =>
                        setDateFilter((prev) => ({ ...prev, toDate: e.target.value }))
                      }
                      className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] font-mono font-bold text-[#0F172A] dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#A3A6B0] ml-1">
                    اختصارات سريعة:
                  </span>
                  {(
                    [
                      { id: 'last7', label: 'آخر 7 أيام' },
                      { id: 'last30', label: 'آخر 30 يوماً' },
                      { id: 'last90', label: 'آخر 90 يوماً' },
                      { id: 'thisMonth', label: 'آخر شهر بالملفات' },
                      { id: 'thisYear', label: 'آخر سنة بالملفات' }
                    ] as {
                      id: 'last7' | 'last30' | 'last90' | 'thisMonth' | 'thisYear';
                      label: string;
                    }[]
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyQuickRangePreset(preset.id)}
                      className="px-2.5 py-1 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1B1F] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] text-[#475569] dark:text-[#A3A6B0] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] border border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69] text-[11px] font-bold cursor-pointer transition-colors"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Active Filter Footer */}
            {(dateFilterActive || allProjectsDateMeta.undatedCount > 0) && (
              <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#2A2B30] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="text-[#475569] dark:text-[#A3A6B0] tabular-nums">
                  الفترة المعروضة:{' '}
                  <strong className="text-[#1D4ED8] dark:text-[#D6D8DE]">
                    {activeDateFilterLabel}
                  </strong>
                  {allProjectsDateMeta.undatedCount > 0 && !dateFilterActive && (
                    <span className="text-[#64748B] dark:text-[#7A7D87] mr-2">
                      (يوجد {allProjectsDateMeta.undatedCount} بند بدون تاريخ)
                    </span>
                  )}
                </div>
                {dateFilterActive && (
                  <button
                    type="button"
                    onClick={() =>
                      setDateFilter((prev) => ({ ...DEFAULT_DATE_FILTER, field: prev.field }))
                    }
                    className="text-xs font-bold text-[#DC2626] dark:text-[#A3A6B0] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>إلغاء فلتر التاريخ (عرض الكل)</span>
                  </button>
                )}
              </div>
            )}
          </div>
          </MobileFilterDrawer>

          {/* Global Cross-Projects KPI Strip */}
          <GlassKpiStage columns={4} ariaLabel="ملخص شيتات اللوج عبر المشاريع">
            <GlassKpiCard
              tint="blue"
              title="المشاريع والمواقع المسجلة"
              icon={<Building2 className="w-[18px] h-[18px]" />}
              value={allProjectsOverview.totals.projectsCount.toLocaleString('en-US')}
              largeNumber
              calmGrayNote
              note={`${allProjectsOverview.totals.projectsWithLogs} موقع بها شيتات لوج محمّلة`}
            />

            <GlassKpiCard
              tint="pink"
              title="ملفات اللوج والأوراق الداخلية"
              icon={<FileSpreadsheet className="w-[18px] h-[18px]" />}
              value={allProjectsOverview.totals.filesCount.toLocaleString('en-US')}
              largeNumber
              calmGrayNote
              note={`${allProjectsOverview.totals.sheetsCount} ورقة داخلية إجمالاً`}
            />

            <GlassKpiCard
              tint="teal"
              title="إجمالي البنود المعتمدة (A / B)"
              icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
              value={allProjectsOverview.totals.approvedCount.toLocaleString('en-US')}
              largeNumber
              note={`من أصل ${allProjectsOverview.totals.totalRows} بند (آخر REV)${dateFilterActive ? ' · ضمن الفترة' : ''}`}
            />

            <GlassKpiCard
              tint="amber"
              title="تحت المراجعة / إعادة تقديم"
              icon={<Clock className="w-[18px] h-[18px]" />}
              value={allProjectsOverview.totals.pendingCount.toLocaleString('en-US')}
              unit={`/ ${allProjectsOverview.totals.rejectedCount} مرفوض`}
              largeNumber
              note={
                dateFilterActive ? `ضمن: ${activeDateFilterLabel}` : 'عبر جميع المواقع المحلّلة'
              }
            />
          </GlassKpiStage>

          {/* Cross-Project Recharts Comparison Chart */}
          {allProjectsOverview.chartData.length > 0 ? (
            <div className="bg-white dark:bg-[#131417] rounded-2xl p-4 sm:p-5 border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6] flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#2563EB] dark:text-[#D6D8DE]" />
                  <span>
                    مقارنة حالة التقديمات عبر المشاريع
                    {dateFilterActive ? ` — ${activeDateFilterLabel}` : ''}
                  </span>
                </h3>
                <span className="text-xs text-[#64748B] dark:text-[#A3A6B0]">
                  اضغط على أي مشروع في الرسم البياني لفتح تبويبه الداخلي
                </span>
              </div>
              <div className="h-64 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={allProjectsOverview.chartData}
                    margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 11, fill: 'var(--chart-tick)' }}
                      axisLine={{ stroke: 'var(--chart-grid)' }}
                      tickLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{
                        fontSize: 11,
                        fill: 'var(--chart-tick)',
                        fontFamily: "'Inter', sans-serif"
                      }}
                      axisLine={false}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--chart-cursor)' }}
                      content={<ExcelChartTooltip />}
                    />
                    <Bar
                      dataKey="معتمد"
                      stackId="proj"
                      fill="var(--chart-completed)"
                      maxBarSize={48}
                      className="cursor-pointer"
                      onClick={(barData: { payload?: { projectId?: string } }) => {
                        const pid = barData?.payload?.projectId;
                        if (pid) selectProjectTab(pid);
                      }}
                    />
                    <Bar
                      dataKey="تحت المراجعة"
                      stackId="proj"
                      fill="var(--chart-in-progress)"
                      maxBarSize={48}
                      className="cursor-pointer"
                      onClick={(barData: { payload?: { projectId?: string } }) => {
                        const pid = barData?.payload?.projectId;
                        if (pid) selectProjectTab(pid);
                      }}
                    />
                    <Bar
                      dataKey="تعديل / مرفوض"
                      stackId="proj"
                      fill="var(--chart-overdue)"
                      maxBarSize={48}
                      className="cursor-pointer"
                      onClick={(barData: { payload?: { projectId?: string } }) => {
                        const pid = barData?.payload?.projectId;
                        if (pid) selectProjectTab(pid);
                      }}
                    />
                    <Bar
                      dataKey="أخرى"
                      stackId="proj"
                      fill="#71717A"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={48}
                      className="cursor-pointer"
                      onClick={(barData: { payload?: { projectId?: string } }) => {
                        const pid = barData?.payload?.projectId;
                        if (pid) selectProjectTab(pid);
                      }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            accessibleUploadedFiles.length > 0 &&
            dateFilterActive && (
              <div className="bg-white dark:bg-[#131417] rounded-2xl p-6 border border-dashed border-[#CBD5E1] dark:border-[#34353D] text-center space-y-2.5">
                <p className="text-xs font-bold text-[#475569] dark:text-[#A3A6B0]">
                  لا توجد بنود مطابقة للفترة الزمنية المحددة ({activeDateFilterLabel}) عبر المشاريع المحمّلة.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setDateFilter((prev) => ({ ...DEFAULT_DATE_FILTER, field: prev.field }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-xs font-bold cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>عرض كل الفترات</span>
                </button>
              </div>
            )
          )}

          {/* Directory Cards of All Website Projects */}
          <div className="bg-white dark:bg-[#131417] rounded-2xl p-4 sm:p-5 border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6] flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#2563EB] dark:text-[#D6D8DE]" />
                <span>دليل تبويبات المواقع ({allProjectsOverview.perProject.length})</span>
              </h3>
              <span className="text-xs text-[#64748B] dark:text-[#A3A6B0]">
                اختر أي موقع للدخول إلى تبويب شيتات اللوج الخاص به
              </span>
            </div>

            {allProjectsOverview.perProject.length === 0 ? (
              <div className="py-10 text-center text-xs font-bold text-[#64748B] dark:text-[#A3A6B0] rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#34353D]">
                لا توجد مشاريع مسجلة على الموقع حالياً. أضف مشاريعك من تبويب «المشاريع» لتظهر هنا تلقائياً.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {allProjectsOverview.perProject.map((item) => {
                  return (
                  <div
                    key={item.project.id}
                    onClick={() => selectProjectTab(item.project.id)}
                    className="group rounded-xl border border-[#E2E8F0] dark:border-[#2A2B30] bg-white dark:bg-[#15161A] hover:border-[#BFDBFE] dark:hover:border-[#555A69] hover:shadow-md dark:hover:shadow-none transition-all p-4 flex flex-col justify-between gap-3 cursor-pointer shadow-sm dark:shadow-none"
                  >
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F6] group-hover:text-[#1D4ED8] dark:group-hover:text-[#F8F9FA] transition-colors leading-snug">
                          {item.project.name}
                        </h4>
                        <span className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#A3A6B0] shrink-0">
                          {item.project.code}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] flex flex-wrap items-center gap-x-1.5 tabular-nums">
                        <span>{item.project.status === 'active' ? 'مشروع نشط' : 'مكتمل'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{`${item.filesCount} ملف لوج`}</span>
                        {item.sheetsCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.sheetsCount} ورقة</span>
                          </>
                        )}
                        {item.remoteCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#1D4ED8] dark:text-[#D6D8DE] font-semibold">
                              {item.remoteCount} Excel مرفوع بالموقع
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {item.totalRows > 0 ? (
                      <div className="pt-2.5 border-t border-[#F1F5F9] dark:border-[#2A2B30] flex items-center justify-between text-xs font-mono tabular-nums">
                        <div className="flex items-center gap-2.5">
                          <span className="font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                            {item.totalRows} بند
                          </span>
                          <span className="text-[#10B981] font-bold">
                            معتمد: {item.approvedCount}
                          </span>
                          <span className="text-[#F59E0B] font-bold">
                            W: {item.pendingCount}
                          </span>
                        </div>
                        <span className="font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                          {item.approvalRate}%
                        </span>
                      </div>
                    ) : (
                      <div className="pt-2.5 border-t border-[#F1F5F9] dark:border-[#2A2B30] text-[11px] text-[#64748B] dark:text-[#A3A6B0]">
                        {item.filesCount > 0 && dateFilterActive
                          ? 'لا توجد بنود في الفترة الزمنية المحددة'
                          : 'لم يتم رفع شيتات لوج لهذا الموقع بعد'}
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectProjectTab(item.project.id);
                        }}
                        className="flex-1 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-[#1D4ED8] dark:text-[#D6D8DE] border border-[#BFDBFE] dark:border-[#3F434F] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <span>فتح التبويب</span>
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (item.filesCount > 0) {
                              triggerReplaceUploadForProject(item.project.id);
                            } else {
                              triggerUploadForProject(item.project.id, null);
                            }
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors shrink-0 whitespace-nowrap"
                        >
                          {item.filesCount > 0 ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>رفع نسخة محدّثة</span>
                            </>
                          ) : (
                            <>
                              <Upload className="w-3.5 h-3.5" />
                              <span>رفع Excel</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          SINGLE PROJECT WORKSPACE (selectedProjectTab === project.id)
          ===================================================================== */}
      {selectedProjectTab !== 'all' && (
        <>
          {/* Site-Uploaded Excel Files Available on the Website for This Project */}
          {activeProjectRemoteSources.length > 0 && (
            <div className="bg-white dark:bg-[#131417] rounded-2xl p-3.5 sm:p-4 border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                  <CloudDownload className="w-4 h-4 text-[#10B981] dark:text-[#E8E9ED] shrink-0" />
                  <span>
                    ملفات Excel مرفوعة على الموقع لمشروع «{activeProject?.name}» (
                    {activeProjectRemoteSources.length})
                  </span>
                </div>
                <span className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] hidden sm:inline">
                  اضغط لفتحها وتحليلها مباشرة داخل هذا التبويب
                </span>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {activeProjectRemoteSources.map((src) => {
                  const isLoadingThis = loadingRemoteKey === src.key;
                  const alreadyImported = projectUploadedFiles.some(
                    (f) => f.remoteKey === src.key
                  );
                  return (
                    <button
                      key={src.key}
                      type="button"
                      disabled={isLoadingThis}
                      onClick={() => handleLoadRemoteProjectExcel(src)}
                      className="px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-[#2A2B30] bg-[#F8FAFC] dark:bg-[#15161A] hover:border-[#2563EB] dark:hover:border-[#555A69] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] transition-colors flex items-center gap-2.5 cursor-pointer shrink-0 max-w-[300px] text-right disabled:opacity-60"
                    >
                      {isLoadingThis ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] dark:text-[#D6D8DE] shrink-0" />
                      ) : (
                        <FileSpreadsheet className="w-4 h-4 text-[#10B981] dark:text-[#E8E9ED] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div
                          className="text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6] truncate"
                          title={src.fileName}
                        >
                          {src.fileName}
                        </div>
                        <div className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] truncate">
                          {src.sourceLabel} · {src.senderName}
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] shrink-0 whitespace-nowrap">
                        {alreadyImported ? 'مفتوح' : 'تحليل'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Empty State Dropzone OR Compact Uploaded Workbooks Bar for This Project */}
          {(isHydratingSaved || isFetchingCloudProject) && projectUploadedFiles.length === 0 ? (
            <div className="bg-white dark:bg-[#131417] rounded-2xl p-8 border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none flex items-center justify-center gap-2.5 text-xs font-bold text-[#64748B] dark:text-[#A3A6B0]">
              <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] dark:text-[#D6D8DE]" />
              <span>جاري جلب وتحليل آخر شيت لوج محفوظ للمشروع من السحابة...</span>
            </div>
          ) : projectUploadedFiles.length === 0 ? (
            <div className="bg-white dark:bg-[#131417] rounded-2xl p-5 sm:p-6 border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none">
              {!canEdit ? (
                <div className="rounded-xl p-8 sm:p-10 text-center bg-[#F8FAFC] dark:bg-[#0E0F12] border border-[#E2E8F0] dark:border-[#2A2B30] space-y-2 max-w-lg mx-auto">
                  <div className="w-12 h-12 rounded-xl bg-[#F5F3FF] dark:bg-[#1E2027] border border-[#DDD6FE] dark:border-[#3F434F] text-[#7C3AED] dark:text-[#D6D8DE] flex items-center justify-center mx-auto">
                    <FileSpreadsheet className="w-6 h-6" />
                  </div>
                  <div className="font-bold text-sm sm:text-base text-[#0F172A] dark:text-[#F4F4F6]">
                    لا توجد شيتات لوج مرفوعة لهذا المشروع حالياً
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-[#A3A6B0] leading-relaxed">
                    حسابك في وضع القراءة فقط (VIEW). عند توفر ملفات Excel للمشروع ستظهر هنا للاستعراض والتصفية والتصدير.
                  </p>
                </div>
              ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.length) {
                    handleLocalFilesSelected(e.dataTransfer.files, selectedProjectTab, null);
                  }
                }}
                onClick={() => {
                  if (!isParsing) triggerUploadForProject(selectedProjectTab, null);
                }}
                className={`border-2 border-dashed rounded-xl p-8 sm:p-12 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-[#2563EB] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027]'
                    : 'border-[#CBD5E1] dark:border-[#2F3037] hover:border-[#2563EB] dark:hover:border-[#555A69] bg-[#F8FAFC] dark:bg-[#0E0F12] hover:bg-[#EFF6FF]/40 dark:hover:bg-[#2C2F38]/5'
                }`}
              >
                {isParsing ? (
                  <div className="flex items-center justify-center gap-2 text-[#1D4ED8] dark:text-[#D6D8DE] font-bold text-sm py-4">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>جاري قراءة جميع الأوراق الداخلية ورفع الملف إلى السحابة...</span>
                  </div>
                ) : (
                  <div className="space-y-2.5 max-w-lg mx-auto">
                    <div className="w-12 h-12 rounded-xl bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] flex items-center justify-center mx-auto">
                      <Upload className="w-6 h-6" />
                    </div>
                    <div className="font-bold text-sm sm:text-base text-[#0F172A] dark:text-[#F4F4F6]">
                      {activeProject
                        ? `ارفع شيت اللوج الخاص بموقع «${activeProject.name}» هنا`
                        : 'اختر ملف Excel من جهازك أو اسحبه وأفلته هنا'}
                    </div>
                    <p className="text-xs text-[#64748B] dark:text-[#A3A6B0] leading-relaxed">
                      سيتم رفع الملف وحفظه سحابياً بشكل دائم داخل تبويب هذا المشروع، وقراءة كل شيت داخلي باسمه الحقيقي
                      وتحليل آخر كود وحالات الاعتماد على آخر Revision فقط.
                    </p>
                    <div
                      className="text-[11px] font-mono text-[#64748B] dark:text-[#7A7D87] pt-1"
                      dir="ltr"
                    >
                      .xlsx · .xls · .xlsm · .csv (حتى 50.00 MB)
                    </div>
                  </div>
                )}
              </div>
              )}
            </div>
          ) : (
            /* Compact Uploaded Files Bar + Drag-and-Drop Support (Scoped to Active Project) */
            <div
              onDragOver={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files?.length) {
                  handleLocalFilesSelected(e.dataTransfer.files, selectedProjectTab, null);
                }
              }}
              className={`bg-white dark:bg-[#131417] rounded-2xl p-3.5 sm:p-4 border shadow-sm dark:shadow-none transition-colors ${
                isDragging && canEdit
                  ? 'border-[#2563EB] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027]'
                  : 'border-[#E2E8F0] dark:border-[#2A2B30]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                  ملفات لوج «{activeProject?.name || 'الموقع'}» ({projectUploadedFiles.length})
                </span>
                <div className="flex items-center gap-2">
                  {canEdit && (
                    <button
                      type="button"
                      disabled={isParsing}
                      onClick={() =>
                        triggerReplaceUploadForProject(selectedProjectTab, activeEntry?.id)
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>رفع نسخة محدّثة</span>
                    </button>
                  )}
                  {canEdit && (
                    <span className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] hidden sm:inline">
                      أو اسحب وأفلت ملفاً جديداً هنا
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {projectUploadedFiles.map((item) => {
                  const isSelected = activeEntry?.id === item.id;
                  const canDeleteItem = canEdit;
                  return (
                    <div
                      key={item.id}
                      onClick={() => selectWorkbookEntry(item)}
                      className={`px-3 py-2 rounded-xl border transition-colors flex items-center gap-2.5 cursor-pointer shrink-0 max-w-[300px] ${
                        isSelected
                          ? 'bg-[#EFF6FF] dark:bg-[#1E2027] border-[#2563EB] dark:border-[#3F434F] shadow-xs dark:shadow-none'
                          : 'bg-[#F8FAFC] dark:bg-[#15161A] border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69]'
                      }`}
                    >
                      <FileSpreadsheet
                        className={`w-4 h-4 shrink-0 ${
                          isSelected
                            ? 'text-[#1D4ED8] dark:text-[#D6D8DE]'
                            : 'text-[#10B981] dark:text-[#E8E9ED]'
                        }`}
                      />
                      <div className="min-w-0">
                        <div
                          className="text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6] truncate"
                          title={item.fileName}
                        >
                          {item.fileName}
                        </div>
                        <div className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] font-mono tabular-nums whitespace-nowrap">
                          {item.workbook.sheets.length - item.excludedSheetIndices.length} ورقة ·{' '}
                          {formatFileSize(item.fileSize)}
                        </div>
                        {item.uploaderName && (
                          <div className="text-[10px] text-[#64748B] dark:text-[#7A7D87] truncate">
                            بواسطة: {item.uploaderName}
                          </div>
                        )}
                      </div>
                      {canDeleteItem && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRemoveUploadedFile(item.id);
                          }}
                          title="إزالة الملف"
                          className="p-1 rounded-md text-[#94A3B8] dark:text-[#7A7D87] hover:text-[#EF4444] dark:hover:text-[#F8F9FA] hover:bg-[#FEF2F2] dark:hover:bg-[#2C2F38] cursor-pointer shrink-0 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* =====================================================================
          MULTI-SHEET WORKBOOK ANALYTICS WORKBENCH
          ===================================================================== */}
      {selectedProjectTab !== 'all' && activeEntry && workbookAnalysis && (
        <div className="bg-white dark:bg-[#131417] rounded-2xl border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none overflow-hidden">
          {/* Workbook Top Bar + Internal Sheet Tabs */}
          <div className="p-4 sm:p-5 border-b border-[#E2E8F0] dark:border-[#2A2B30] space-y-3.5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F4F4F6] truncate">
                  {activeEntry.fileName}
                </div>
                <div className="text-xs text-[#64748B] dark:text-[#A3A6B0] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                  <span>
                    <strong className="font-mono text-[#0F172A] dark:text-[#F4F4F6]">
                      {workbookAnalysis.totals.sheetsCount}
                    </strong>{' '}
                    ورقة داخلية
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    <strong className="font-mono text-[#0F172A] dark:text-[#F4F4F6]">
                      {workbookAnalysis.totals.totalRows}
                    </strong>{' '}
                    بند (آخر REV فقط)
                  </span>
                  {workbookAnalysis.totals.totalSupersededRevisions > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        مستبعد{' '}
                        <strong className="font-mono text-[#475569] dark:text-[#D6D8DE]">
                          {workbookAnalysis.totals.totalSupersededRevisions}
                        </strong>{' '}
                        مراجعة سابقة (من{' '}
                        <span className="font-mono">{workbookAnalysis.totals.totalRawRows}</span> صف)
                      </span>
                    </>
                  )}
                  {activeEntry.uploadedAt && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>آخر تحديث: {activeEntry.uploadedAt}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  disabled={downloadingLogId === activeEntry.id}
                  onClick={() => void handleDownloadOriginalExcel(activeEntry)}
                  className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer border bg-[#F8FAFC] dark:bg-[#1A1B1F] hover:bg-[#EFF6FF] dark:hover:bg-[#2A2B30] text-[#0F172A] dark:text-[#F4F4F6] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69] transition-colors whitespace-nowrap disabled:opacity-50"
                  title="تحميل ملف Excel الأصلي من التخزين السحابي"
                >
                  {downloadingLogId === activeEntry.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] dark:text-[#D6D8DE]" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#D6D8DE]" />
                  )}
                  <span>تحميل الملف الأصلي</span>
                </button>

                {typeof activeView === 'number' && activeSheetAnalytics && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowMappingPanel((prev) => !prev)}
                      className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer border transition-colors whitespace-nowrap ${
                        showMappingPanel
                          ? 'bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] border-[#2563EB] dark:border-[#3F434F]'
                          : 'bg-[#F8FAFC] dark:bg-[#1A1B1F] hover:bg-[#EFF6FF] dark:hover:bg-[#2A2B30] text-[#475569] dark:text-[#F4F4F6] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69]'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>ضبط أعمدة الورقة</span>
                    </button>

                    {canEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          handleDeleteInternalSheet(
                            activeSheetAnalytics.sheetIndex,
                            activeSheetAnalytics.sheetName
                          )
                        }
                        className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer border border-[#FECACA] dark:border-[#3F434F] bg-[#FEF2F2] hover:bg-[#FEE2E2] dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-[#DC2626] dark:text-[#D6D8DE] transition-colors whitespace-nowrap"
                        title="حذف هذه الورقة الداخلية من التحليل"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف الورقة</span>
                      </button>
                    )}
                  </>
                )}

                {typeof activeView !== 'number' ? (
                  <>
                    {allowPdfExport && (
                      <button
                        type="button"
                        disabled={isExportingPdf || workbookAnalysis.sheets.length === 0}
                        onClick={() => void handleExportWorkbookPdf()}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] disabled:opacity-50 text-white dark:text-[#F8F9FA] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shadow-xs dark:shadow-none"
                      >
                        {isExportingPdf ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileDown className="w-3.5 h-3.5" />
                        )}
                        <span>تصدير PDF</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={workbookAnalysis.sheets.length === 0}
                      onClick={handleExportWorkbookSummary}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#10B981] hover:bg-[#059669] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] disabled:opacity-50 text-white dark:text-[#F8F9FA] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shadow-xs dark:shadow-none"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير التحليل الشامل (Excel)</span>
                    </button>
                  </>
                ) : (
                  <>
                    {allowPdfExport && (
                      <button
                        type="button"
                        disabled={isExportingPdf || !activeSheetAnalytics}
                        onClick={() => {
                          setSheetPdfIncludeRows(filteredRows.length > 0);
                          setIsSheetPdfModalOpen(true);
                        }}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] disabled:opacity-50 text-white dark:text-[#F8F9FA] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shadow-xs dark:shadow-none"
                      >
                        {isExportingPdf ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileDown className="w-3.5 h-3.5" />
                        )}
                        <span>تصدير PDF</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={filteredRows.length === 0}
                      onClick={handleExportActiveSheet}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#10B981] hover:bg-[#059669] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] disabled:opacity-50 text-white dark:text-[#F8F9FA] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shadow-xs dark:shadow-none"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير Excel ({filteredRows.length})</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Compact View Switcher + Hierarchical Sheet/Items Filter Popover */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setActiveView('overview');
                  setShowMappingPanel(false);
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                  activeView === 'overview'
                    ? 'bg-[#2563EB] dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-[#2563EB] dark:border-[#3F434F] shadow-xs dark:shadow-none'
                    : 'bg-[#F1F5F9] dark:bg-[#1A1B1F] text-[#475569] dark:text-[#A3A6B0] border-transparent dark:border-[#2A2B30] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span>تحليل كل الأوراق ({workbookAnalysis.sheets.length})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveView('dates');
                  setShowMappingPanel(false);
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                  activeView === 'dates'
                    ? 'bg-[#2563EB] dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-[#2563EB] dark:border-[#3F434F] shadow-xs dark:shadow-none'
                    : dateFilterActive
                      ? 'bg-[#EFF6FF] dark:bg-[#1E2027] text-[#1D4ED8] dark:text-[#D6D8DE] border-[#BFDBFE] dark:border-[#3F434F]'
                      : 'bg-[#F1F5F9] dark:bg-[#1A1B1F] text-[#475569] dark:text-[#A3A6B0] border-transparent dark:border-[#2A2B30] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA]'
                }`}
              >
                <Calendar className="w-3.5 h-3.5 shrink-0" />
                <span>التاريخ والفترات</span>
                {dateFilterActive && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      activeView === 'dates' ? 'bg-white dark:bg-[#F8F9FA]' : 'bg-[#2563EB] dark:bg-[#B8BCC7]'
                    }`}
                  />
                )}
              </button>

              <span className="h-5 w-px bg-[#E2E8F0] dark:bg-[#2A2B30] shrink-0 mx-0.5 hidden sm:inline-block" />

              {baseWorkbookAnalysis && (
                <WorkbookSheetFilterPopover
                  sheets={baseWorkbookAnalysis.sheets}
                  selectedSheetIndices={selectedSheetIndices}
                  activeSheetIndex={typeof activeView === 'number' ? activeView : null}
                  canEdit={canEdit}
                  onToggleSheet={toggleWorkbookSheetFilter}
                  onToggleGroup={toggleWorkbookSheetGroupFilter}
                  onSelectAll={selectAllWorkbookSheetsFilter}
                  onClearAll={clearAllWorkbookSheetsFilter}
                  onOpenSheet={(sheetIndex) => openSheetTab(sheetIndex)}
                  onDeleteSheet={canEdit ? handleDeleteInternalSheet : undefined}
                />
              )}

              {typeof activeView === 'number' && activeSheetAnalytics && (
                <div className="inline-flex items-center gap-1.5 min-h-[38px] pr-3 pl-1.5 py-1.5 rounded-lg bg-[#2563EB] dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border border-[#2563EB] dark:border-[#3F434F] text-xs font-bold">
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 opacity-90" />
                  <span dir="ltr" className="font-mono">
                    {activeSheetAnalytics.sheetName}
                  </span>
                  <span dir="ltr" className="font-mono tabular-nums text-[11px] opacity-80">
                    ({activeSheetAnalytics.totalRows})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveView('overview');
                      setShowMappingPanel(false);
                    }}
                    title="العودة لتحليل كل الأوراق"
                    aria-label="إغلاق الورقة والعودة لكل الأوراق"
                    className="p-1 rounded-md hover:bg-black/15 dark:hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Removable Active Sheet Filter Chips (mirrors ExcelLogActiveItemChips) */}
            {baseWorkbookAnalysis && (
              <WorkbookActiveSheetChips
                sheets={baseWorkbookAnalysis.sheets}
                selectedSheetIndices={selectedSheetIndices}
                onRemoveGroup={removeWorkbookSheetGroupFilter}
                onRemoveSheet={toggleWorkbookSheetFilter}
                onOpenSheet={(sheetIndex) => openSheetTab(sheetIndex)}
                onClearAll={clearAllWorkbookSheetsFilter}
              />
            )}

            {/* Restore Deleted Internal Sheets Strip (Only shown if user deleted sheets) */}
            {deletedSheetsList.length > 0 && (
              <div className="pt-2.5 border-t border-[#F1F5F9] dark:border-[#2A2B30] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#A3A6B0]">
                    أوراق محذوفة ({deletedSheetsList.length}):
                  </span>
                  {deletedSheetsList.map((item) => (
                    <button
                      key={`deleted-${item.sheetIndex}`}
                      type="button"
                      onClick={() => handleRestoreInternalSheet(item.sheetIndex, item.sheetName)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#F8FAFC] dark:bg-[#1A1B1F] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] text-[#475569] dark:text-[#A3A6B0] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] border border-[#E2E8F0] dark:border-[#2A2B30] hover:border-[#BFDBFE] dark:hover:border-[#555A69] text-[11px] font-semibold cursor-pointer transition-colors"
                      title={`استعادة الورقة «${item.sheetName}»`}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{item.sheetName}</span>
                    </button>
                  ))}
                </div>
                {deletedSheetsList.length > 1 && (
                  <button
                    type="button"
                    onClick={handleRestoreAllInternalSheets}
                    className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>استعادة الكل</span>
                  </button>
                )}
              </div>
            )}

            {/* Active Date Filter Strip (Visible on Overview & Individual Sheet views when filtered) */}
            {dateFilterActive && activeView !== 'dates' && (
              <div className="pt-2.5 border-t border-[#F1F5F9] dark:border-[#2A2B30] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-[#1D4ED8] dark:text-[#D6D8DE] font-bold">
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    فلتر التاريخ النشط: {activeDateFilterLabel}{' '}
                    <span className="font-normal text-[#64748B] dark:text-[#A3A6B0]">
                      ({dateFilter.field === 'replyDate' ? 'تاريخ الرد' : 'تاريخ التقديم'})
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveView('dates')}
                    className="px-2.5 py-1 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] font-bold cursor-pointer transition-colors"
                  >
                    تعديل الفترة
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDateFilter((prev) => ({ ...DEFAULT_DATE_FILTER, field: prev.field }))
                    }
                    className="px-2.5 py-1 rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] text-[#475569] dark:text-[#A3A6B0] font-bold cursor-pointer transition-colors"
                  >
                    إلغاء الفلتر
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* =================================================================
              VIEW D: DATE FILTERING & TIMELINE ANALYTICS TAB (التاريخ والفترات)
              ================================================================= */}
          {activeView === 'dates' && dateTimelineSummary && fullDateMeta && (
            <div className="p-4 sm:p-6 space-y-6 dark:bg-[#0B0C0E]">
              {/* Date Filter Controls Card */}
              <MobileFilterDrawer
                activeCount={dateFilterActive ? 1 : 0}
                label="فلتر التاريخ والفترة الزمنية"
                summary={dateFilterActive ? activeDateFilterLabel : undefined}
                onReset={
                  dateFilterActive
                    ? () => setDateFilter((prev) => ({ ...DEFAULT_DATE_FILTER, field: prev.field }))
                    : undefined
                }
              >
              <div className="p-3.5 sm:p-5 rounded-xl bg-slate-50/80 dark:bg-[#131417] border border-slate-200 dark:border-[#2A2B30] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-[#F4F4F6] flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-indigo-600 dark:text-[#D6D8DE]" />
                      <span>فلترة وتحليل البيانات حسب التاريخ والفترة الزمنية</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-[#A3A6B0] mt-0.5 tabular-nums">
                      {fullDateMeta.earliestDate && fullDateMeta.latestDate
                        ? `نطاق التواريخ بالملف: من ${fullDateMeta.earliestDate} إلى ${fullDateMeta.latestDate} · ${fullDateMeta.datedCount} بند مؤرخ`
                        : 'لم يتم العثور على تواريخ مقروءة في الأوراق — يمكنك ضبط عمود «تاريخ التقديم» من داخل أي ورقة.'}
                    </p>
                  </div>

                  {fullDateMeta.hasReplyDates && (
                    <div className="inline-flex items-center p-1 rounded-xl bg-white dark:bg-[#1A1B1F] border border-slate-200 dark:border-[#2A2B30] w-fit shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setDateFilter((prev) => ({ ...prev, field: 'submissionDate' }))
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          dateFilter.field === 'submissionDate'
                            ? 'bg-indigo-600 dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA]'
                            : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-[#F4F4F6]'
                        }`}
                      >
                        تاريخ التقديم
                      </button>
                      <button
                        type="button"
                        onClick={() => setDateFilter((prev) => ({ ...prev, field: 'replyDate' }))}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          dateFilter.field === 'replyDate'
                            ? 'bg-indigo-600 dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA]'
                            : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-[#F4F4F6]'
                        }`}
                      >
                        تاريخ الرد
                      </button>
                    </div>
                  )}
                </div>

                {/* Mode Selector Tabs */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'كل الفترات' },
                      { id: 'year', label: 'حسب السنة' },
                      { id: 'month', label: 'حسب الشهر' },
                      { id: 'quarter', label: 'حسب الربع (Q1–Q4)' },
                      { id: 'range', label: 'فترة مخصصة (من – إلى)' }
                    ] as { id: DateFilterMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleDateModeChange(m.id)}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                        dateFilter.mode === m.id
                          ? 'bg-indigo-600 dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-indigo-600 dark:border-[#3F434F]'
                          : 'bg-white dark:bg-[#1A1B1F] text-slate-700 dark:text-[#A3A6B0] border-slate-200 dark:border-[#2A2B30] hover:border-indigo-400 dark:hover:border-[#555A69] dark:hover:text-[#F8F9FA]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {/* Dynamic Inputs Based on Selected Mode */}
                {dateFilter.mode === 'year' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs font-bold text-slate-600 dark:text-[#A3A6B0]">
                      اختر السنة:
                    </span>
                    {fullDateMeta.availableYears.length > 0 ? (
                      fullDateMeta.availableYears.map((yr) => (
                        <button
                          key={yr}
                          type="button"
                          onClick={() => setDateFilter((prev) => ({ ...prev, year: yr }))}
                          className={`px-3.5 py-1.5 rounded-lg font-mono tabular-nums text-xs font-bold border transition-colors cursor-pointer ${
                            dateFilter.year === yr
                              ? 'bg-slate-900 dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-slate-900 dark:border-[#3F434F]'
                              : 'bg-white dark:bg-[#1A1B1F] text-slate-700 dark:text-[#A3A6B0] border-slate-300 dark:border-[#2A2B30] hover:border-indigo-400 dark:hover:border-[#555A69]'
                          }`}
                        >
                          {yr}
                        </button>
                      ))
                    ) : (
                      <input
                        type="number"
                        min={2000}
                        max={2099}
                        value={dateFilter.year}
                        onChange={(e) =>
                          setDateFilter((prev) => ({ ...prev, year: e.target.value }))
                        }
                        placeholder="2026"
                        className="h-9 w-28 px-3 rounded-lg bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] font-mono text-xs dark:text-[#F4F4F6]"
                      />
                    )}
                  </div>
                )}

                {dateFilter.mode === 'month' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1 text-xs">
                    <div>
                      <label className="block font-bold text-slate-600 dark:text-[#A3A6B0] mb-1">
                        السنة
                      </label>
                      <select
                        value={dateFilter.year}
                        onChange={(e) =>
                          setDateFilter((prev) => ({ ...prev, year: e.target.value }))
                        }
                        className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] font-mono font-bold dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-[#555A69]/40 dark:focus:border-[#555A69]"
                      >
                        <option value="">كل السنوات</option>
                        {fullDateMeta.availableYears.map((yr) => (
                          <option key={yr} value={yr}>
                            {yr}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-600 dark:text-[#A3A6B0] mb-1">
                        الشهر
                      </label>
                      <select
                        value={dateFilter.month}
                        onChange={(e) =>
                          setDateFilter((prev) => ({ ...prev, month: e.target.value }))
                        }
                        className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] font-bold dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-[#555A69]/40 dark:focus:border-[#555A69]"
                      >
                        <option value="">كل الشهور</option>
                        {ARABIC_MONTH_OPTIONS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {dateFilter.mode === 'quarter' && (
                  <div className="space-y-2.5 pt-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-600 dark:text-[#A3A6B0]">السنة:</span>
                      <select
                        value={dateFilter.year}
                        onChange={(e) =>
                          setDateFilter((prev) => ({ ...prev, year: e.target.value }))
                        }
                        className="h-9 px-3 rounded-lg bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] font-mono font-bold dark:text-[#F4F4F6]"
                      >
                        <option value="">كل السنوات</option>
                        {fullDateMeta.availableYears.map((yr) => (
                          <option key={yr} value={yr}>
                            {yr}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(
                        [
                          { id: '1', label: 'الربع الأول Q1', sub: 'يناير – مارس' },
                          { id: '2', label: 'الربع الثاني Q2', sub: 'أبريل – يونيو' },
                          { id: '3', label: 'الربع الثالث Q3', sub: 'يوليو – سبتمبر' },
                          { id: '4', label: 'الربع الرابع Q4', sub: 'أكتوبر – ديسمبر' }
                        ] as { id: '1' | '2' | '3' | '4'; label: string; sub: string }[]
                      ).map((q) => (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setDateFilter((prev) => ({ ...prev, quarter: q.id }))}
                          className={`p-2.5 rounded-xl border text-right transition-colors cursor-pointer ${
                            dateFilter.quarter === q.id
                              ? 'bg-indigo-600 dark:bg-[#24262D] text-white dark:text-[#F8F9FA] border-indigo-600 dark:border-[#3F434F]'
                              : 'bg-white dark:bg-[#1A1B1F] text-slate-800 dark:text-[#F4F4F6] border-slate-200 dark:border-[#2A2B30] hover:border-indigo-400 dark:hover:border-[#555A69]'
                          }`}
                        >
                          <div className="font-bold text-xs">{q.label}</div>
                          <div
                            className={`text-[11px] mt-0.5 ${
                              dateFilter.quarter === q.id
                                ? 'text-indigo-100 dark:text-[#D6D8DE]'
                                : 'text-slate-500 dark:text-[#A3A6B0]'
                            }`}
                          >
                            {q.sub}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {dateFilter.mode === 'range' && (
                  <div className="space-y-3 pt-1 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-slate-600 dark:text-[#A3A6B0] mb-1">
                          من تاريخ
                        </label>
                        <input
                          type="date"
                          value={dateFilter.fromDate}
                          onChange={(e) =>
                            setDateFilter((prev) => ({ ...prev, fromDate: e.target.value }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] font-mono font-bold dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-[#555A69]/40 dark:focus:border-[#555A69]"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-600 dark:text-[#A3A6B0] mb-1">
                          إلى تاريخ
                        </label>
                        <input
                          type="date"
                          value={dateFilter.toDate}
                          onChange={(e) =>
                            setDateFilter((prev) => ({ ...prev, toDate: e.target.value }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] font-mono font-bold dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-[#555A69]/40 dark:focus:border-[#555A69]"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-[#A3A6B0] ml-1">
                        اختصارات سريعة:
                      </span>
                      {(
                        [
                          { id: 'last7', label: 'آخر 7 أيام' },
                          { id: 'last30', label: 'آخر 30 يوماً' },
                          { id: 'last90', label: 'آخر 90 يوماً' },
                          { id: 'thisMonth', label: 'آخر شهر بالملف' },
                          { id: 'thisYear', label: 'آخر سنة بالملف' }
                        ] as {
                          id: 'last7' | 'last30' | 'last90' | 'thisMonth' | 'thisYear';
                          label: string;
                        }[]
                      ).map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyQuickRangePreset(preset.id)}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1A1B1F] hover:bg-indigo-50 dark:hover:bg-[#2C2F38] text-slate-700 dark:text-[#A3A6B0] hover:text-indigo-700 dark:hover:text-[#F8F9FA] border border-slate-200 dark:border-[#2A2B30] dark:hover:border-[#555A69] text-[11px] font-bold cursor-pointer transition-colors"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Active Filter Status & Reset Footer */}
                <div className="pt-2.5 border-t border-slate-200/80 dark:border-[#2A2B30] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-600 dark:text-[#A3A6B0] tabular-nums">
                    الفترة المعروضة:{' '}
                    <strong className="text-indigo-700 dark:text-[#D6D8DE]">
                      {activeDateFilterLabel}
                    </strong>
                    {dateTimelineSummary.undatedCount > 0 && !dateFilterActive && (
                      <span className="text-slate-400 dark:text-[#7A7D87] mr-2">
                        (يوجد {dateTimelineSummary.undatedCount} بند بدون تاريخ)
                      </span>
                    )}
                  </div>
                  {dateFilterActive && (
                    <button
                      type="button"
                      onClick={() =>
                        setDateFilter((prev) => ({ ...DEFAULT_DATE_FILTER, field: prev.field }))
                      }
                      className="text-xs font-bold text-rose-600 dark:text-[#A3A6B0] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>إلغاء فلتر التاريخ (عرض الكل)</span>
                    </button>
                  )}
                </div>
              </div>
              </MobileFilterDrawer>

              {/* Period KPI Summary Cards */}
              <GlassKpiStage columns={4} ariaLabel="ملخص الفترة الزمنية">
                <GlassKpiCard
                  tint="blue"
                  title="إجمالي البنود في الفترة (آخر REV)"
                  icon={<Layers className="w-[18px] h-[18px]" />}
                  value={workbookAnalysis.totals.totalRows.toLocaleString('en-US')}
                  largeNumber
                  calmGrayNote
                  note={`عبر ${workbookAnalysis.totals.nonEmptySheetsCount} ورقة بها بيانات`}
                />

                <GlassKpiCard
                  tint="teal"
                  title="معتمد (A / B)"
                  icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
                  value={workbookAnalysis.totals.approvedCount.toLocaleString('en-US')}
                  unit={`${workbookAnalysis.totals.approvalRate}%`}
                  largeNumber
                  note={`A: ${workbookAnalysis.totals.statusCounts.A} · B: ${workbookAnalysis.totals.statusCounts.B}`}
                />

                <GlassKpiCard
                  tint="amber"
                  title="تحت المراجعة (W)"
                  icon={<Clock className="w-[18px] h-[18px]" />}
                  value={workbookAnalysis.totals.pendingCount.toLocaleString('en-US')}
                  largeNumber
                  note="بانتظار رد الاستشاري"
                />

                <GlassKpiCard
                  tint="red"
                  title="إعادة تقديم / مرفوض (C / D)"
                  icon={<XCircle className="w-[18px] h-[18px]" />}
                  value={workbookAnalysis.totals.rejectedCount.toLocaleString('en-US')}
                  largeNumber
                  tintedNumber
                  note={`C: ${workbookAnalysis.totals.statusCounts.C} · D: ${workbookAnalysis.totals.statusCounts.D}`}
                />
              </GlassKpiStage>

              {/* Timeline Chart + Period Breakdown Table */}
              {dateTimelineSummary.buckets.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-xl border border-dashed border-slate-300 dark:border-[#34353D] bg-slate-50/60 dark:bg-[#131417] text-xs font-bold text-slate-500 dark:text-[#A3A6B0]">
                  لا توجد بنود مطابقة للفترة الزمنية المحددة. جرّب توسيع الفترة أو الضغط على «كل الفترات».
                </div>
              ) : (
                <>
                  {/* Timeline Chart */}
                  <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-[#2A2B30] dark:bg-[#131417] dark:p-4 dark:rounded-xl dark:border">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-[#F4F4F6] flex items-center gap-2">
                        <BarChart3 className="w-4 h-4 text-indigo-600 dark:text-[#D6D8DE]" />
                        <span>
                          التوزيع الزمني للتقديمات ({timelineGranularity === 'month' ? 'شهري' : 'سنوي'})
                        </span>
                      </h4>
                      <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-[#1A1B1F] border border-slate-200 dark:border-[#2A2B30] w-fit">
                        <button
                          type="button"
                          onClick={() => setTimelineGranularity('month')}
                          className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            timelineGranularity === 'month'
                              ? 'bg-white dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-indigo-600 dark:text-[#F8F9FA] shadow-xs dark:shadow-none'
                              : 'text-slate-600 dark:text-[#A3A6B0]'
                          }`}
                        >
                          حسب الشهر
                        </button>
                        <button
                          type="button"
                          onClick={() => setTimelineGranularity('year')}
                          className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            timelineGranularity === 'year'
                              ? 'bg-white dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-indigo-600 dark:text-[#F8F9FA] shadow-xs dark:shadow-none'
                              : 'text-slate-600 dark:text-[#A3A6B0]'
                          }`}
                        >
                          حسب السنة
                        </button>
                      </div>
                    </div>

                    <div className="h-64 w-full" dir="ltr">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={dateTimelineSummary.buckets.map((b) => ({
                            name:
                              timelineGranularity === 'month' && b.month
                                ? `${ARABIC_MONTH_NAMES[b.month] || b.month} ${b.year.slice(2)}`
                                : b.label,
                            fullName: b.label,
                            معتمد: b.approved,
                            'تحت المراجعة': b.pending,
                            'تعديل / مرفوض': b.rejected,
                            أخرى: b.other
                          }))}
                          margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                          <XAxis
                            dataKey="name"
                            tick={{ fontSize: 11, fill: 'var(--chart-tick)' }}
                            axisLine={{ stroke: 'var(--chart-grid)' }}
                            tickLine={false}
                            interval="preserveStartEnd"
                          />
                          <YAxis
                            tick={{
                              fontSize: 11,
                              fill: 'var(--chart-tick)',
                              fontFamily: "'Inter', sans-serif"
                            }}
                            axisLine={false}
                            tickLine={false}
                            allowDecimals={false}
                          />
                          <Tooltip
                            cursor={{ fill: 'var(--chart-cursor)' }}
                            content={<ExcelChartTooltip />}
                          />
                          <Bar dataKey="معتمد" stackId="t" fill="var(--chart-completed)" />
                          <Bar dataKey="تحت المراجعة" stackId="t" fill="var(--chart-in-progress)" />
                          <Bar dataKey="تعديل / مرفوض" stackId="t" fill="var(--chart-overdue)" />
                          <Bar dataKey="أخرى" stackId="t" fill="#71717A" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Period-by-Period Summary Table */}
                  <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-[#2A2B30]">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-[#F4F4F6]">
                      جدول التحليل {timelineGranularity === 'month' ? 'الشهري' : 'السنوي'} (
                      {dateTimelineSummary.buckets.length} فترة)
                    </h4>
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#2A2B30] dark:bg-[#131417]">
                      <table className="w-full text-xs text-right border-collapse">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-[#15161A] text-slate-700 dark:text-[#A3A6B0] font-bold border-b border-slate-200 dark:border-[#2A2B30]">
                            <th className="px-3 py-2.5 whitespace-nowrap">الفترة</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">الإجمالي</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">A</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">B</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">W</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">C / D</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">H</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">الاعتماد</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">فلترة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-[#2A2B30]">
                          {dateTimelineSummary.buckets.map((b) => (
                            <tr
                              key={b.key}
                              className="hover:bg-slate-50/80 dark:hover:bg-[#1A1B1F] transition-colors"
                            >
                              <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-[#F4F4F6] whitespace-nowrap">
                                {b.label}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums font-bold text-center text-slate-900 dark:text-[#F4F4F6]">
                                {b.total}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#10B981] font-bold">
                                {b.statusCounts.A}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#10B981] font-bold">
                                {b.statusCounts.B}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#F59E0B] font-bold">
                                {b.statusCounts.W}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#FF0000] font-bold">
                                {b.rejected}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-purple-700 dark:text-[#E8E9ED] font-semibold">
                                {b.statusCounts.H}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center font-bold text-slate-800 dark:text-[#F4F4F6]">
                                {b.approvalRate}%
                              </td>
                              <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (timelineGranularity === 'year') {
                                      setDateFilter((prev) => ({
                                        ...prev,
                                        mode: 'year',
                                        year: b.year
                                      }));
                                    } else {
                                      setDateFilter((prev) => ({
                                        ...prev,
                                        mode: 'month',
                                        year: b.year,
                                        month: b.month || ''
                                      }));
                                    }
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-indigo-700 dark:text-[#D6D8DE] font-bold cursor-pointer transition-colors"
                                >
                                  تطبيق
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Per-Sheet Breakdown Inside Selected Period */}
                  <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-[#2A2B30]">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-[#F4F4F6]">
                      نتائج الأوراق الداخلية ضمن «{activeDateFilterLabel}»
                    </h4>
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#2A2B30] dark:bg-[#131417]">
                      <table className="w-full text-xs text-right border-collapse">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-[#15161A] text-slate-700 dark:text-[#A3A6B0] font-bold border-b border-slate-200 dark:border-[#2A2B30]">
                            <th className="px-3 py-2.5 whitespace-nowrap">اسم الورقة</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">
                              العدد في الفترة
                            </th>
                            <th className="px-3 py-2.5 whitespace-nowrap">آخر كود بالفترة</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">A</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">B</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">W</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">C / D</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">H</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">الاعتماد</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">عرض</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-[#2A2B30]">
                          {workbookAnalysis.sheets.map((s) => (
                            <tr
                              key={`date-sheet-${s.sheetIndex}`}
                              className="hover:bg-slate-50/80 dark:hover:bg-[#1A1B1F] transition-colors"
                            >
                              <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-[#F4F4F6] whitespace-nowrap">
                                {s.sheetName}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums font-bold text-center text-slate-900 dark:text-[#F4F4F6]">
                                {s.totalRows}
                              </td>
                              <td
                                dir="ltr"
                                className="px-3 py-2.5 font-mono tabular-nums font-bold text-slate-700 dark:text-[#D6D8DE] whitespace-nowrap text-right"
                              >
                                {s.lastCode || '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#10B981] font-bold">
                                {s.hasStatusColumn ? s.statusCounts.A : '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#10B981] font-bold">
                                {s.hasStatusColumn ? s.statusCounts.B : '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#F59E0B] font-bold">
                                {s.hasStatusColumn ? s.statusCounts.W : '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#FF0000] font-bold">
                                {s.hasStatusColumn ? s.rejectedCount : '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center text-purple-700 dark:text-[#E8E9ED] font-semibold">
                                {s.hasStatusColumn ? s.statusCounts.H : '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-center font-bold text-slate-800 dark:text-[#F4F4F6]">
                                {s.hasStatusColumn ? `${s.approvalRate}%` : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openSheetTab(s.sheetIndex)}
                                  className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-blue-700 dark:text-[#D6D8DE] font-bold cursor-pointer transition-colors"
                                >
                                  فتح الورقة
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* =================================================================
              VIEW A: ALL INTERNAL SHEETS OVERVIEW DASHBOARD
              ================================================================= */}
          {activeView === 'overview' && (
            <div className="p-4 sm:p-6 space-y-6 bg-[#F8FAFC] dark:bg-[#0B0C0E]">
              {workbookAnalysis.sheets.length === 0 ? (
                <div className="py-12 px-4 text-center rounded-xl border border-dashed border-[#E2E8F0] dark:border-[#34353D] bg-white dark:bg-[#131417] shadow-sm dark:shadow-none space-y-3">
                  <div className="text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                    تم حذف جميع الأوراق الداخلية من هذا الملف
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-[#A3A6B0]">
                    يمكنك استعادة أي ورقة من الشريط العلوي أو استعادة جميع الأوراق دفعة واحدة.
                  </p>
                  <button
                    type="button"
                    onClick={handleRestoreAllInternalSheets}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-xs font-bold cursor-pointer transition-colors shadow-sm dark:shadow-none"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>استعادة جميع الأوراق المحذوفة</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Global Workbook KPI Strip */}
                  <GlassKpiStage columns={5} ariaLabel="ملخص أوراق ملف اللوج">
                    <GlassKpiCard
                      tint="blue"
                      title="الأوراق الداخلية بالملف"
                      icon={<FileSpreadsheet className="w-[18px] h-[18px]" />}
                      value={workbookAnalysis.totals.sheetsCount.toLocaleString('en-US')}
                      largeNumber
                      calmGrayNote
                      note={`${workbookAnalysis.totals.nonEmptySheetsCount} ورقة بها بيانات`}
                    />

                    <GlassKpiCard
                      tint="pink"
                      title="إجمالي البنود (آخر REV)"
                      icon={<Layers className="w-[18px] h-[18px]" />}
                      value={workbookAnalysis.totals.totalRows.toLocaleString('en-US')}
                      largeNumber
                      calmGrayNote
                      note={
                        workbookAnalysis.totals.totalSupersededRevisions > 0
                          ? `من ${workbookAnalysis.totals.totalRawRows} صف · مستبعد ${workbookAnalysis.totals.totalSupersededRevisions} مراجعة قديمة`
                          : `${workbookAnalysis.totals.totalUniqueCodes} كود فريد · ${workbookAnalysis.totals.totalRevisions} بند به مراجعات`
                      }
                    />

                    <GlassKpiCard
                      tint="teal"
                      title="معتمد (A / B)"
                      icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
                      value={workbookAnalysis.totals.approvedCount.toLocaleString('en-US')}
                      unit={`${workbookAnalysis.totals.approvalRate}%`}
                      largeNumber
                      note={`A: ${workbookAnalysis.totals.statusCounts.A} · B: ${workbookAnalysis.totals.statusCounts.B}`}
                    />

                    <GlassKpiCard
                      tint="amber"
                      title="تحت المراجعة (W)"
                      icon={<Clock className="w-[18px] h-[18px]" />}
                      value={workbookAnalysis.totals.pendingCount.toLocaleString('en-US')}
                      largeNumber
                      note="بانتظار رد الاستشاري"
                    />

                    <GlassKpiCard
                      tint="red"
                      title="إعادة تقديم / مرفوض (C / D)"
                      icon={<XCircle className="w-[18px] h-[18px]" />}
                      value={workbookAnalysis.totals.rejectedCount.toLocaleString('en-US')}
                      largeNumber
                      tintedNumber
                      spanTwoTablet
                      note={`C: ${workbookAnalysis.totals.statusCounts.C} · D: ${workbookAnalysis.totals.statusCounts.D}`}
                    />
                  </GlassKpiStage>

              {/* Interactive Recharts Visual Analytics: Status Distribution Donut + Sheets/Files Bar Chart */}
              {(overviewStatusDonutData.items.length > 0 || overviewChartData.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch pt-1">
                  {/* Donut Chart: Submittals Status Distribution (or Sheet Share fallback) */}
                  <div className="lg:col-span-5 rounded-xl border border-[#E2E8F0] dark:border-[#2A2B30] bg-white dark:bg-[#131417] shadow-sm dark:shadow-none p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6] flex items-center gap-2">
                        <PieChartIcon className="w-4 h-4 text-[#2563EB] dark:text-[#D6D8DE] shrink-0" />
                        <span>
                          {overviewStatusDonutData.hasStatuses
                            ? 'توزيع حالات التقديمات (Submittals)'
                            : 'توزيع البنود عبر الأوراق الداخلية'}
                        </span>
                      </h3>
                      <span className="px-2 py-0.5 rounded-md bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] text-[11px] font-mono tabular-nums font-bold shrink-0">
                        {overviewStatusDonutData.total} بند
                      </span>
                    </div>

                    <div className="relative h-52 w-full" dir="ltr">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <circle
                            cx="50%"
                            cy="50%"
                            r={70}
                            fill="none"
                            stroke="var(--chart-track)"
                            strokeWidth={28}
                          />
                          <Pie
                            data={overviewStatusDonutData.items}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={56}
                            outerRadius={84}
                            paddingAngle={2}
                            strokeWidth={0}
                          >
                            {overviewStatusDonutData.items.map((entry, idx) => (
                              <Cell key={`donut-${entry.name}-${idx}`} fill={entry.fill} />
                            ))}
                          </Pie>
                          <Tooltip content={<ExcelChartTooltip />} />
                        </PieChart>
                      </ResponsiveContainer>
                      {/* Center Summary Metric */}
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                        <span className="text-xl font-extrabold font-mono tabular-nums text-[#0F172A] dark:text-[#F4F4F6]">
                          {overviewStatusDonutData.hasStatuses
                            ? `${workbookAnalysis.totals.approvalRate}%`
                            : workbookAnalysis.totals.nonEmptySheetsCount}
                        </span>
                        <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#A3A6B0]">
                          {overviewStatusDonutData.hasStatuses ? 'نسبة الاعتماد' : 'ورقة نشطة'}
                        </span>
                      </div>
                    </div>

                    {/* Clean Tabular Legend */}
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 pt-2.5 border-t border-[#E2E8F0] dark:border-[#2A2B30] text-xs">
                      {overviewStatusDonutData.items.map((item, idx) => (
                        <div
                          key={`lg-${item.name}-${idx}`}
                          className="flex items-center justify-between gap-2 min-w-0"
                        >
                          <span className="inline-flex items-center gap-1.5 text-[#64748B] dark:text-[#A3A6B0] font-medium truncate">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{ backgroundColor: item.fill }}
                            />
                            <span className="truncate">{item.shortLabel}</span>
                          </span>
                          <span
                            className="font-mono tabular-nums font-extrabold text-[#0F172A] dark:text-[#F4F4F6] shrink-0"
                            style={overviewStatusDonutData.hasStatuses ? { color: item.fill } : undefined}
                          >
                            {item.value}
                            <span className="text-[10px] font-normal text-[#64748B] dark:text-[#7A7D87] mr-1">
                              ({item.percent}%)
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Bar Chart: Internal Sheets Distribution OR Uploaded Files Comparison */}
                  <div className="lg:col-span-7 rounded-xl border border-[#E2E8F0] dark:border-[#2A2B30] bg-white dark:bg-[#131417] shadow-sm dark:shadow-none p-4 flex flex-col justify-between gap-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6] flex items-center gap-2">
                        <BarChart3 className="w-4 h-4 text-[#2563EB] dark:text-[#D6D8DE] shrink-0" />
                        <span>
                          {overviewBarScope === 'files' && filesComparisonChartData.length >= 2
                            ? 'مقارنة الملفات المرفوعة (عدد الشيتات والبنود)'
                            : 'توزيع عدد التقديمات ومواقفها حسب الأوراق'}
                        </span>
                      </h3>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {filesComparisonChartData.length >= 2 && (
                          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] text-[11px] font-bold">
                            <button
                              type="button"
                              onClick={() => setOverviewBarScope('sheets')}
                              className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                overviewBarScope === 'sheets'
                                  ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-xs dark:shadow-none'
                                  : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                              }`}
                            >
                              الأوراق الداخلية
                            </button>
                            <button
                              type="button"
                              onClick={() => setOverviewBarScope('files')}
                              className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                overviewBarScope === 'files'
                                  ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-xs dark:shadow-none'
                                  : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                              }`}
                            >
                              الملفات ({projectUploadedFiles.length})
                            </button>
                          </div>
                        )}

                        {overviewBarScope === 'sheets' && overviewStatusDonutData.hasStatuses && (
                          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] text-[11px] font-bold">
                            <button
                              type="button"
                              onClick={() => setOverviewBarStyle('status')}
                              className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                overviewBarStyle === 'status'
                                  ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-xs dark:shadow-none'
                                  : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                              }`}
                            >
                              حسب الحالة
                            </button>
                            <button
                              type="button"
                              onClick={() => setOverviewBarStyle('total')}
                              className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                overviewBarStyle === 'total'
                                  ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-xs dark:shadow-none'
                                  : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                              }`}
                            >
                              الإجمالي
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="h-60 w-full" dir="ltr">
                      <ResponsiveContainer width="100%" height="100%">
                        {overviewBarScope === 'files' && filesComparisonChartData.length >= 2 ? (
                          <BarChart
                            data={filesComparisonChartData}
                            margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                            <XAxis
                              dataKey="name"
                              tick={{ fontSize: 11, fill: 'var(--chart-tick)' }}
                              axisLine={{ stroke: 'var(--chart-grid)' }}
                              tickLine={false}
                              interval={0}
                            />
                            <YAxis
                              tick={{
                                fontSize: 11,
                                fill: 'var(--chart-tick)',
                                fontFamily: "'Inter', sans-serif"
                              }}
                              axisLine={false}
                              tickLine={false}
                              allowDecimals={false}
                            />
                            <Tooltip
                              cursor={{ fill: 'var(--chart-cursor)' }}
                              content={<ExcelChartTooltip unit="" />}
                            />
                            <Bar
                              dataKey="عدد الشيتات"
                              fill="var(--chart-in-progress)"
                              radius={[4, 4, 0, 0]}
                              className="cursor-pointer"
                              onClick={(barData: { payload?: { fileId?: string } }) => {
                                const fid = barData?.payload?.fileId;
                                const found = projectUploadedFiles.find((f) => f.id === fid);
                                if (found) selectWorkbookEntry(found);
                              }}
                            />
                            <Bar
                              dataKey="إجمالي البنود"
                              fill="var(--chart-completed)"
                              radius={[4, 4, 0, 0]}
                              className="cursor-pointer"
                              onClick={(barData: { payload?: { fileId?: string } }) => {
                                const fid = barData?.payload?.fileId;
                                const found = projectUploadedFiles.find((f) => f.id === fid);
                                if (found) selectWorkbookEntry(found);
                              }}
                            />
                          </BarChart>
                        ) : (
                          <BarChart
                            data={overviewChartData}
                            margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                            <XAxis
                              dataKey="name"
                              tick={{ fontSize: 11, fill: 'var(--chart-tick)' }}
                              axisLine={{ stroke: 'var(--chart-grid)' }}
                              tickLine={false}
                              interval="preserveStartEnd"
                            />
                            <YAxis
                              tick={{
                                fontSize: 11,
                                fill: 'var(--chart-tick)',
                                fontFamily: "'Inter', sans-serif"
                              }}
                              axisLine={false}
                              tickLine={false}
                              allowDecimals={false}
                            />
                            <Tooltip
                              cursor={{ fill: 'var(--chart-cursor)' }}
                              content={<ExcelChartTooltip />}
                            />
                            {overviewBarStyle === 'total' || !overviewStatusDonutData.hasStatuses ? (
                              <Bar
                                dataKey="الإجمالي"
                                fill="var(--chart-in-progress)"
                                radius={[6, 6, 0, 0]}
                                maxBarSize={48}
                                className="cursor-pointer"
                                onClick={(barData: { payload?: { sheetIndex?: number }; sheetIndex?: number }) => {
                                  const idx = barData?.payload?.sheetIndex ?? barData?.sheetIndex;
                                  if (typeof idx === 'number') openSheetTab(idx);
                                }}
                              />
                            ) : (
                              <>
                                <Bar
                                  dataKey="معتمد"
                                  stackId="a"
                                  fill="var(--chart-completed)"
                                  maxBarSize={48}
                                  className="cursor-pointer"
                                  onClick={(barData: { payload?: { sheetIndex?: number }; sheetIndex?: number }) => {
                                    const idx = barData?.payload?.sheetIndex ?? barData?.sheetIndex;
                                    if (typeof idx === 'number') openSheetTab(idx);
                                  }}
                                />
                                <Bar
                                  dataKey="تحت المراجعة"
                                  stackId="a"
                                  fill="var(--chart-in-progress)"
                                  maxBarSize={48}
                                  className="cursor-pointer"
                                  onClick={(barData: { payload?: { sheetIndex?: number }; sheetIndex?: number }) => {
                                    const idx = barData?.payload?.sheetIndex ?? barData?.sheetIndex;
                                    if (typeof idx === 'number') openSheetTab(idx);
                                  }}
                                />
                                <Bar
                                  dataKey="تعديل / مرفوض"
                                  stackId="a"
                                  fill="var(--chart-overdue)"
                                  maxBarSize={48}
                                  className="cursor-pointer"
                                  onClick={(barData: { payload?: { sheetIndex?: number }; sheetIndex?: number }) => {
                                    const idx = barData?.payload?.sheetIndex ?? barData?.sheetIndex;
                                    if (typeof idx === 'number') openSheetTab(idx);
                                  }}
                                />
                                <Bar
                                  dataKey="أخرى"
                                  stackId="a"
                                  fill="#71717A"
                                  radius={[4, 4, 0, 0]}
                                  maxBarSize={48}
                                  className="cursor-pointer"
                                  onClick={(barData: { payload?: { sheetIndex?: number }; sheetIndex?: number }) => {
                                    const idx = barData?.payload?.sheetIndex ?? barData?.sheetIndex;
                                    if (typeof idx === 'number') openSheetTab(idx);
                                  }}
                                />
                              </>
                            )}
                          </BarChart>
                        )}
                      </ResponsiveContainer>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#E2E8F0] dark:border-[#2A2B30] text-[11px] text-[#64748B] dark:text-[#A3A6B0]">
                      {overviewBarScope === 'files' && filesComparisonChartData.length >= 2 ? (
                        <div className="flex items-center gap-3">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-[#2563EB] dark:bg-[#38BDF8]" />
                            عدد الشيتات
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981] dark:bg-[#10B981]" />
                            إجمالي البنود
                          </span>
                        </div>
                      ) : overviewBarStyle === 'status' && overviewStatusDonutData.hasStatuses ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981]" />
                            معتمد (A/B)
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-[#8B5CF6]" />
                            تحت المراجعة (W)
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-[#F43F5E]" />
                            تعديل/مرفوض (C/D)
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-xs bg-[#64748B]" />
                            أخرى
                          </span>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-[#2563EB] dark:bg-[#38BDF8]" />
                          إجمالي البنود بكل ورقة
                        </span>
                      )}
                      <span className="text-[#64748B] dark:text-[#7A7D87]">
                        {overviewBarScope === 'files' && filesComparisonChartData.length >= 2
                          ? 'اضغط على أي عمود للتبديل إلى الملف'
                          : 'اضغط على أي عمود لفتح الورقة مباشرة'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Per-Sheet Analytical Cards Grid (Each Named by Its Internal Sheet Name) */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F4F4F6] flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#2563EB] dark:text-[#D6D8DE]" />
                    <span>تحليل الأوراق الداخلية حسب الاسم وآخر كود (آخر Revision لكل كود فقط)</span>
                  </h3>
                  <span className="text-xs text-[#64748B] dark:text-[#A3A6B0]">
                    اضغط على أي ورقة لفتح جدولها التفصيلي
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  {workbookAnalysis.sheets.map((sheet) => {
                    const statusBase =
                      sheet.approvedCount + sheet.pendingCount + sheet.rejectedCount;
                    const approvedPct =
                      statusBase > 0 ? Math.round((sheet.approvedCount / statusBase) * 100) : 0;
                    const pendingPct =
                      statusBase > 0 ? Math.round((sheet.pendingCount / statusBase) * 100) : 0;
                    const rejectedPct =
                      statusBase > 0 ? Math.max(0, 100 - approvedPct - pendingPct) : 0;

                    const copyLastKey = `card-last-${sheet.sheetIndex}`;
                    const copyNextKey = `card-next-${sheet.sheetIndex}`;

                    return (
                      <div
                        key={`${sheet.sheetIndex}-${sheet.sheetName}`}
                        onClick={() => openSheetTab(sheet.sheetIndex)}
                        className="group rounded-xl border border-[#E2E8F0] dark:border-[#2A2B30] bg-white dark:bg-[#131417] shadow-sm dark:shadow-none hover:border-[#2563EB] dark:hover:border-[#555A69] hover:shadow-md dark:hover:shadow-none transition-all p-4 flex flex-col justify-between gap-3.5 cursor-pointer"
                      >
                        {/* Top: Exact Internal Sheet Name & Count */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4
                              className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F4F4F6] truncate group-hover:text-[#1D4ED8] dark:group-hover:text-[#F8F9FA] transition-colors"
                              title={sheet.sheetName}
                            >
                              {sheet.sheetName}
                            </h4>
                            <div className="text-xs text-[#64748B] dark:text-[#A3A6B0] mt-0.5 tabular-nums flex flex-wrap items-center gap-x-1.5">
                              <span>
                                العدد (آخر REV):{' '}
                                <strong className="font-mono text-[#0F172A] dark:text-[#F4F4F6]">
                                  {sheet.totalRows}
                                </strong>
                              </span>
                              {sheet.supersededCount > 0 ? (
                                <>
                                  <span>·</span>
                                  <span title={`إجمالي الصفوف الخام بالشيت: ${sheet.totalRawRows}`}>
                                    مستبعد{' '}
                                    <strong className="font-mono text-[#0F172A] dark:text-[#F4F4F6]">
                                      {sheet.supersededCount}
                                    </strong>{' '}
                                    مراجعة قديمة
                                  </span>
                                </>
                              ) : (
                                sheet.revisionsCount > 0 && (
                                  <>
                                    <span>·</span>
                                    <span>
                                      مراجعات:{' '}
                                      <strong className="font-mono text-[#0F172A] dark:text-[#F4F4F6]">
                                        {sheet.revisionsCount}
                                      </strong>
                                    </span>
                                  </>
                                )
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteInternalSheet(sheet.sheetIndex, sheet.sheetName);
                                }}
                                title={`حذف الورقة «${sheet.sheetName}»`}
                                aria-label={`حذف الورقة ${sheet.sheetName}`}
                                className="p-1.5 rounded-lg text-[#94A3B8] dark:text-[#7A7D87] hover:text-[#EF4444] dark:hover:text-[#F8F9FA] hover:bg-[#FEF2F2] dark:hover:bg-[#2C2F38] cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <span className="text-xs font-bold text-[#1D4ED8] dark:text-[#D6D8DE] inline-flex items-center gap-1">
                              <span>فتح</span>
                              <ArrowLeft className="w-3.5 h-3.5" />
                            </span>
                          </div>
                        </div>

                        {/* Middle: Last Code & Next Suggested Code */}
                        <div className="pt-2.5 border-t border-[#F1F5F9] dark:border-[#2A2B30] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#A3A6B0] shrink-0">
                              آخر كود
                            </span>
                            {sheet.lastCode ? (
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  dir="ltr"
                                  className="font-mono tabular-nums text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6] truncate"
                                  title={sheet.lastCode}
                                >
                                  {sheet.lastCode}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleCopyCode(sheet.lastCode, copyLastKey);
                                  }}
                                  className="p-1 rounded-md text-[#94A3B8] dark:text-[#7A7D87] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] cursor-pointer shrink-0 transition-colors"
                                  title="نسخ آخر كود"
                                >
                                  {copiedCodeKey === copyLastKey ? (
                                    <Check className="w-3.5 h-3.5 text-[#10B981] dark:text-[#E8E9ED]" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs text-[#94A3B8] dark:text-[#7A7D87]">لا يوجد عمود كود</span>
                            )}
                          </div>

                          {sheet.nextSuggestedCode && (
                            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F]">
                              <span className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] shrink-0">
                                الكود التالي
                              </span>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  dir="ltr"
                                  className="font-mono tabular-nums text-xs font-extrabold text-[#1D4ED8] dark:text-[#D6D8DE] truncate"
                                  title={sheet.nextSuggestedCode}
                                >
                                  {sheet.nextSuggestedCode}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleCopyCode(sheet.nextSuggestedCode, copyNextKey);
                                  }}
                                  className="p-1 rounded-md text-[#1D4ED8] dark:text-[#D6D8DE] hover:bg-[#DBEAFE] dark:hover:bg-[#2C2F38] cursor-pointer shrink-0 transition-colors"
                                  title="نسخ الكود التالي المقترح"
                                >
                                  {copiedCodeKey === copyNextKey ? (
                                    <Check className="w-3.5 h-3.5 text-[#10B981] dark:text-[#E8E9ED]" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>
                          )}

                          {sheet.prefixBreakdown.length > 1 && (
                            <div className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] flex items-center justify-between">
                              <span>سلاسل الأكواد داخل الورقة</span>
                              <span className="font-mono tabular-nums font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                                {sheet.prefixBreakdown.length} سلسلة
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Bottom: Status Progress Bar & Data Breakdown */}
                        <div className="pt-2.5 border-t border-[#F1F5F9] dark:border-[#2A2B30] space-y-2">
                          {sheet.hasStatusColumn && statusBase > 0 ? (
                            <>
                              <div className="h-2 w-full rounded-full bg-[#F1F5F9] dark:bg-[#2A2B30] overflow-hidden flex">
                                {approvedPct > 0 && (
                                  <div
                                    style={{ width: `${approvedPct}%` }}
                                    className="bg-[#10B981] h-full"
                                    title={`معتمد: ${sheet.approvedCount}`}
                                  />
                                )}
                                {pendingPct > 0 && (
                                  <div
                                    style={{ width: `${pendingPct}%` }}
                                    className="bg-[#F59E0B] h-full"
                                    title={`تحت المراجعة: ${sheet.pendingCount}`}
                                  />
                                )}
                                {rejectedPct > 0 && (
                                  <div
                                    style={{ width: `${rejectedPct}%` }}
                                    className="bg-[#FF0000] h-full"
                                    title={`مرفوض/تعديل: ${sheet.rejectedCount}`}
                                  />
                                )}
                              </div>
                              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                                <div className="flex items-center gap-2 text-[#64748B] dark:text-[#A3A6B0]">
                                  <span className="text-[#10B981] font-bold">
                                    A:{sheet.statusCounts.A}
                                  </span>
                                  <span className="text-[#10B981] font-bold">
                                    B:{sheet.statusCounts.B}
                                  </span>
                                  <span className="text-[#F59E0B] font-bold">
                                    W:{sheet.statusCounts.W}
                                  </span>
                                  <span className="text-[#FF0000] font-bold">
                                    C/D:{sheet.rejectedCount}
                                  </span>
                                  {sheet.statusCounts.H > 0 && (
                                    <span className="text-[#EA580C] dark:text-[#E8E9ED] font-bold">
                                      H:{sheet.statusCounts.H}
                                    </span>
                                  )}
                                </div>
                                <span className="font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                                  {sheet.approvalRate}%
                                </span>
                              </div>
                            </>
                          ) : (
                            <div className="flex items-center justify-between text-[11px] text-[#64748B] dark:text-[#A3A6B0] tabular-nums">
                              <span>
                                الأعمدة المقروءة: <strong className="font-mono text-[#0F172A] dark:text-[#F4F4F6]">{sheet.headers.length}</strong>
                              </span>
                              <span>
                                {sheet.latestSubmissionDate
                                  ? `آخر تاريخ: ${sheet.latestSubmissionDate}`
                                  : sheet.totalRows === 0
                                    ? 'ورقة فارغة'
                                    : 'بيانات بدون عمود موقف'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Master Summary Table of All Internal Sheets */}
              <div className="pt-4 border-t border-slate-200 dark:border-[#2A2B30] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-[#F4F4F6]">
                      جدول الملخص التنفيذي لجميع الأوراق الداخلية
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums font-bold px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-[#1A1B1F] text-slate-600 dark:text-[#D6D8DE] dark:border dark:border-[#2A2B30]">
                      {filteredOverviewSheets.length} / {workbookAnalysis.sheets.length} ورقة
                    </span>
                    {overviewFilterActive && (
                      <span className="text-[11px] font-mono tabular-nums font-bold px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-[#1E2027] text-blue-700 dark:text-[#D6D8DE] border border-blue-200 dark:border-[#3F434F]">
                        {overviewMatchedRows.length} سجل مطابق
                      </span>
                    )}
                  </div>
                  {overviewFilterActive && (
                    <button
                      type="button"
                      onClick={resetOverviewFilters}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] text-slate-700 dark:text-[#F4F4F6] dark:border dark:border-[#2A2B30] cursor-pointer transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>إعادة ضبط الفلتر</span>
                    </button>
                  )}
                </div>

                {/* Overview Filters Toolbar (mirrors sub-sheet filters: search, approval status, discipline) */}
                <MobileFilterDrawer
                  activeCount={
                    (overviewTableSearch.trim() ? 1 : 0) +
                    (overviewFilterStatus !== 'all' ? 1 : 0) +
                    (overviewFilterDiscipline !== 'all' ? 1 : 0)
                  }
                  label="تصفية وبحث الأوراق والبنود"
                  onReset={overviewFilterActive ? resetOverviewFilters : undefined}
                >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="relative sm:col-span-1">
                    <Search className="w-4 h-4 text-slate-400 dark:text-[#A3A6B0] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={overviewTableSearch}
                      onChange={(e) => {
                        setOverviewTableSearch(e.target.value);
                        setOverviewMatchedVisibleCount(ROWS_PER_PAGE);
                      }}
                      placeholder="بحث في الأوراق، الأكواد، أو الوصف..."
                      className="w-full h-10 pr-9 pl-3 bg-slate-50 dark:bg-[#15161A] border border-slate-300 dark:border-[#2A2B30] rounded-xl dark:text-[#F4F4F6] dark:placeholder-[#7A7D87] outline-none focus:ring-2 focus:ring-[#F5B301]/60 dark:focus:ring-[#555A69]/40"
                    />
                  </div>

                  {overviewHasAnyStatusColumn && (
                    <select
                      aria-label="تصفية حسب حالة الاعتماد"
                      value={overviewFilterStatus}
                      onChange={(e) => {
                        setOverviewFilterStatus(e.target.value);
                        setOverviewMatchedVisibleCount(ROWS_PER_PAGE);
                      }}
                      className="h-10 px-3 bg-slate-50 dark:bg-[#15161A] border border-slate-300 dark:border-[#2A2B30] rounded-xl font-bold dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#F5B301]/60 dark:focus:ring-[#555A69]/40 cursor-pointer"
                    >
                      <option value="all">كل مواقف الاعتماد</option>
                      <option value="A">
                        A — معتمد ({workbookAnalysis.totals.statusCounts.A})
                      </option>
                      <option value="B">
                        B — معتمد بملاحظات ({workbookAnalysis.totals.statusCounts.B})
                      </option>
                      <option value="W">
                        W — تحت المراجعة ({workbookAnalysis.totals.statusCounts.W})
                      </option>
                      <option value="REJECTED">
                        C + D — مرفوض / إعادة تقديم ({workbookAnalysis.totals.rejectedCount})
                      </option>
                      <option value="C">
                        C — يُعاد التقديم ({workbookAnalysis.totals.statusCounts.C})
                      </option>
                      <option value="D">
                        D — مرفوض ({workbookAnalysis.totals.statusCounts.D})
                      </option>
                      <option value="H">
                        H — معلق ({workbookAnalysis.totals.statusCounts.H})
                      </option>
                      {workbookAnalysis.totals.statusCounts.OTHER > 0 && (
                        <option value="OTHER">
                          أخرى ({workbookAnalysis.totals.statusCounts.OTHER})
                        </option>
                      )}
                    </select>
                  )}

                  {overviewDisciplines.length > 0 && (
                    <select
                      aria-label="تصفية حسب التخصص"
                      value={overviewFilterDiscipline}
                      onChange={(e) => {
                        setOverviewFilterDiscipline(e.target.value);
                        setOverviewMatchedVisibleCount(ROWS_PER_PAGE);
                      }}
                      className="h-10 px-3 bg-slate-50 dark:bg-[#15161A] border border-slate-300 dark:border-[#2A2B30] rounded-xl font-bold dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#F5B301]/60 dark:focus:ring-[#555A69]/40 cursor-pointer"
                    >
                      <option value="all">
                        كل التخصصات ({overviewDisciplines.length})
                      </option>
                      {overviewDisciplines.map((d) => (
                        <option key={d.name} value={d.name}>
                          {d.name} ({d.count})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                </MobileFilterDrawer>

                {filteredOverviewSheets.length === 0 ? (
                  <div className="py-10 text-center text-xs font-bold text-slate-500 dark:text-[#A3A6B0] bg-slate-50 dark:bg-[#131417] rounded-xl border border-dashed border-slate-300 dark:border-[#2A2B30] space-y-2.5">
                    <div>لا توجد أوراق أو بنود مطابقة لمعايير التصفية الحالية.</div>
                    <button
                      type="button"
                      onClick={resetOverviewFilters}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white border border-[#F5B301]/70 hover:bg-[#F5B301] hover:text-[#0B0D11] dark:bg-[#1A1E26] dark:text-[#F1F5F9] dark:border-[#F5B301]/55 dark:hover:bg-[#F5B301] dark:hover:text-[#0B0D11] font-bold cursor-pointer transition-colors"
                    >
                      عرض جميع الأوراق
                    </button>
                  </div>
                ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#2A2B30]">
                  <table className="w-full text-xs text-right border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-[#15161A] text-slate-700 dark:text-[#D6D8DE] font-bold border-b border-slate-200 dark:border-[#2A2B30]">
                        <th className="px-3 py-2.5 whitespace-nowrap">اسم الورقة الداخلية</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">
                          {overviewFilterActive ? 'المطابق / الإجمالي' : 'العدد (آخر REV)'}
                        </th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">صفوف الشيت</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">آخر كود</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">الكود التالي</th>
                        <th className="px-3 py-2.5 whitespace-nowrap min-w-[180px] max-w-[280px]">التوصيف</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">A</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">B</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">W</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">C / D</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">H</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">الاعتماد</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">آخر تاريخ</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">SCAN</th>
                        <th className="px-3 py-2.5 whitespace-nowrap text-center">عرض</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#2A2B30] dark:bg-[#131417]">
                      {filteredOverviewSheets.map(({ sheet: s, matchedCount }) => {
                        const summaryArchiveMatch = isArchiveUnifiedMode
                          ? matchSheetSummaryToR2Incoming(
                              s.sheetName,
                              s.lastCode,
                              s.rows,
                              indexedArchiveIncoming
                            )
                          : null;
                        const targetNormalizedCode = normalizeCodeForMatching(s.lastCode || '').baseCompact;
                        const summaryReferenceRow =
                          summaryArchiveMatch?.referenceRow ||
                          (targetNormalizedCode
                            ? s.rows.find(
                                (r) =>
                                  normalizeCodeForMatching(
                                    r.submittalNumber || r.lastCode || r.baseCode || ''
                                  ).baseCompact === targetNormalizedCode
                              )
                            : undefined) ||
                          s.rows[s.rows.length - 1];
                        const summaryDescription =
                          (summaryReferenceRow?.description || '').trim() ||
                          [...s.rows]
                            .reverse()
                            .find((r) => (r.description || '').trim())
                            ?.description?.trim() ||
                          '';

                        return (
                        <tr
                          key={`row-${s.sheetIndex}-${s.sheetName}`}
                          className="hover:bg-slate-50/80 dark:hover:bg-[#1A1B1F] transition-colors"
                        >
                          <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-[#F4F4F6] whitespace-nowrap">
                            {s.sheetName}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums font-bold text-center text-slate-900 dark:text-[#F4F4F6] whitespace-nowrap">
                            {overviewFilterActive ? (
                              <span>
                                <span className="text-blue-600 dark:text-[#D6D8DE]">{matchedCount}</span>
                                <span className="text-slate-400 dark:text-[#7A7D87] font-normal"> / {s.totalRows}</span>
                              </span>
                            ) : (
                              s.totalRows
                            )}
                          </td>
                          <td
                            className="px-3 py-2.5 font-mono tabular-nums text-center text-slate-600 dark:text-[#A3A6B0] whitespace-nowrap"
                            title={
                              s.supersededCount > 0
                                ? `تم استبعاد ${s.supersededCount} مراجعة قديمة من التحليل`
                                : 'لا توجد مراجعات مكررة مستبعدة'
                            }
                          >
                            <span>{s.totalRawRows}</span>
                            {s.supersededCount > 0 && (
                              <span className="text-[10px] text-slate-400 dark:text-[#7A7D87] mr-1">
                                (-{s.supersededCount})
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {s.lastCode ? (
                              <div className="inline-flex items-center gap-1.5">
                                <span
                                  dir="ltr"
                                  className="font-mono tabular-nums font-bold text-slate-900 dark:text-[#F4F4F6]"
                                >
                                  {s.lastCode}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyCode(s.lastCode, `tbl-last-${s.sheetIndex}`)}
                                  className="p-1 text-slate-400 hover:text-blue-600 dark:text-[#A3A6B0] dark:hover:text-[#F8F9FA] cursor-pointer"
                                  title="نسخ آخر كود"
                                >
                                  {copiedCodeKey === `tbl-last-${s.sheetIndex}` ? (
                                    <Check className="w-3 h-3 text-emerald-600 dark:text-[#E8E9ED]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="text-slate-400 dark:text-[#7A7D87]">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {s.nextSuggestedCode ? (
                              <div className="inline-flex items-center gap-1.5">
                                <span
                                  dir="ltr"
                                  className="font-mono tabular-nums font-bold text-blue-600 dark:text-[#D6D8DE]"
                                >
                                  {s.nextSuggestedCode}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyCode(s.nextSuggestedCode, `tbl-next-${s.sheetIndex}`)
                                  }
                                  className="p-1 text-slate-400 hover:text-blue-600 dark:text-[#A3A6B0] dark:hover:text-[#F8F9FA] cursor-pointer"
                                  title="نسخ الكود التالي"
                                >
                                  {copiedCodeKey === `tbl-next-${s.sheetIndex}` ? (
                                    <Check className="w-3 h-3 text-emerald-600 dark:text-[#E8E9ED]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="text-slate-400 dark:text-[#7A7D87]">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 min-w-[180px] max-w-[280px]">
                            {summaryDescription ? (
                              <div
                                className="line-clamp-2 font-medium text-slate-700 dark:text-[#D6D8DE] leading-relaxed"
                                title={summaryDescription}
                              >
                                {summaryDescription}
                              </div>
                            ) : (
                              <span className="text-slate-400 dark:text-[#7A7D87]">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#10B981] font-bold">
                            {s.hasStatusColumn ? s.statusCounts.A : '—'}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#10B981] font-bold">
                            {s.hasStatusColumn ? s.statusCounts.B : '—'}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#F59E0B] font-bold">
                            {s.hasStatusColumn ? s.statusCounts.W : '—'}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-center text-[#FF0000] font-bold">
                            {s.hasStatusColumn ? s.rejectedCount : '—'}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-center text-purple-700 dark:text-[#E8E9ED] font-semibold">
                            {s.hasStatusColumn ? s.statusCounts.H : '—'}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-center font-bold text-slate-800 dark:text-[#F4F4F6]">
                            {s.hasStatusColumn ? `${s.approvalRate}%` : '—'}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-[#A3A6B0] whitespace-nowrap">
                            {s.latestSubmissionDate || '—'}
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            {summaryArchiveMatch
                              ? renderUnifiedArchiveScanButton(
                                  summaryArchiveMatch.match,
                                  summaryArchiveMatch.referenceRow,
                                  s.sheetName,
                                  `summary-${s.sheetIndex}`
                                )
                              : (() => {
                                  const scanMeta = activeEntry.sheetScanFiles?.[String(s.sheetIndex)];
                                  const isUploadingThis = uploadingScanSheetIndex === s.sheetIndex;
                                  const isLoadingThis = loadingScanSheetIndex === s.sheetIndex;
                                  if (isUploadingThis) {
                                    return (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1A1B1F] text-slate-600 dark:text-[#D6D8DE] font-bold">
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        <span>جاري الرفع...</span>
                                      </span>
                                    );
                                  }
                                  if (scanMeta) {
                                    return (
                                      <button
                                        type="button"
                                        disabled={isLoadingThis}
                                        onClick={() =>
                                          void handleOpenScanPdfPreview(s.sheetIndex, s.sheetName, scanMeta)
                                        }
                                        title={`فتح ملف SCAN: ${scanMeta.fileName}`}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-rose-700 dark:text-[#A3A6B0] border border-rose-200/80 dark:border-[#3F434F] font-bold cursor-pointer transition-colors disabled:opacity-60"
                                      >
                                        {isLoadingThis ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <FileText className="w-3.5 h-3.5 shrink-0" />
                                        )}
                                        <span>SCAN</span>
                                      </button>
                                    );
                                  }
                                  if (canEdit) {
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => triggerScanPdfUpload(s.sheetIndex, s.sheetName)}
                                        title={`إضافة ملف SCAN PDF للورقة «${s.sheetName}»`}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 dark:bg-[#1A1B1F] dark:hover:bg-[#2C2F38] text-slate-600 hover:text-blue-700 dark:text-[#D6D8DE] dark:hover:text-[#F8F9FA] border border-dashed border-slate-300 dark:border-[#34353D] font-bold cursor-pointer transition-colors"
                                      >
                                        <Upload className="w-3 h-3 shrink-0" />
                                        <span>إضافة SCAN</span>
                                      </button>
                                    );
                                  }
                                  return <span className="text-slate-400 dark:text-[#7A7D87]">—</span>;
                                })()}
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  openSheetTab(
                                    s.sheetIndex,
                                    overviewFilterActive
                                      ? {
                                          status: overviewFilterStatus,
                                          search: overviewTableSearch,
                                          discipline: overviewFilterDiscipline
                                        }
                                      : undefined
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-blue-700 dark:text-[#D6D8DE] dark:border dark:border-[#3F434F] font-bold cursor-pointer transition-colors"
                              >
                                التفاصيل
                              </button>
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteInternalSheet(s.sheetIndex, s.sheetName)}
                                  title={`حذف الورقة «${s.sheetName}»`}
                                  aria-label={`حذف الورقة ${s.sheetName}`}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:text-[#A3A6B0] dark:hover:text-[#F8F9FA] dark:hover:bg-[#2C2F38] cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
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
                )}

                {/* Cross-Sheet Matching Records Table (shown automatically when Overview filters are active) */}
                {overviewFilterActive && overviewMatchedRows.length > 0 && (
                  <div className="pt-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-[#F4F4F6]">
                        السجلات المطابقة عبر جميع الأوراق الداخلية
                      </h4>
                      <span className="text-[11px] font-mono tabular-nums font-bold text-slate-500 dark:text-[#A3A6B0]">
                        عرض {Math.min(overviewMatchedVisibleCount, overviewMatchedRows.length)} من{' '}
                        {overviewMatchedRows.length} سجل
                      </span>
                    </div>
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#2A2B30]">
                      <table className="w-full text-xs text-right border-collapse">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-[#15161A] text-slate-700 dark:text-[#D6D8DE] font-bold border-b border-slate-200 dark:border-[#2A2B30]">
                            <th className="px-3 py-2.5 whitespace-nowrap">الورقة</th>
                            <th className="px-3 py-2.5 whitespace-nowrap">الكود / رقم التقديم</th>
                            <th className="px-3 py-2.5 min-w-[200px]">وصف البند</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">REV</th>
                            <th className="px-3 py-2.5 whitespace-nowrap">الموقف</th>
                            <th className="px-3 py-2.5 whitespace-nowrap">تاريخ التقديم</th>
                            <th className="px-3 py-2.5 whitespace-nowrap">تاريخ الرد</th>
                            {isArchiveUnifiedMode && (
                              <th className="px-3 py-2.5 whitespace-nowrap text-center">SCAN</th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-[#2A2B30] dark:bg-[#131417]">
                          {overviewMatchedRows
                            .slice(0, overviewMatchedVisibleCount)
                            .map(({ sheetIndex, sheetName, row }) => (
                              <tr
                                key={`ov-match-${sheetIndex}-${row.rowIndex}`}
                                onClick={() => setInspectRow(row)}
                                className="hover:bg-blue-50/50 dark:hover:bg-[#1A1B1F] cursor-pointer transition-colors"
                              >
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openSheetTab(sheetIndex, {
                                        status: overviewFilterStatus,
                                        search: overviewTableSearch,
                                        discipline: overviewFilterDiscipline
                                      });
                                    }}
                                    className="font-bold text-blue-700 dark:text-[#D6D8DE] hover:underline cursor-pointer"
                                  >
                                    {sheetName}
                                  </button>
                                </td>
                                <td
                                  dir="ltr"
                                  className="px-3 py-2.5 font-mono tabular-nums font-bold text-slate-900 dark:text-[#F4F4F6] whitespace-nowrap text-right"
                                >
                                  {row.submittalNumber || '—'}
                                </td>
                                <td className="px-3 py-2.5 text-slate-800 dark:text-[#D6D8DE]">
                                  <div className="font-medium line-clamp-2">
                                    {row.description || '—'}
                                  </div>
                                  {row.discipline && (
                                    <div className="text-[11px] text-slate-500 dark:text-[#A3A6B0] mt-0.5">
                                      التخصص: {row.discipline}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 font-mono tabular-nums font-bold text-center text-slate-700 dark:text-[#D6D8DE] whitespace-nowrap">
                                  {row.rev || '—'}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  {renderStatusText(row.statusCode, row.statusRaw)}
                                </td>
                                <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-[#A3A6B0] whitespace-nowrap">
                                  {row.submissionDate || '—'}
                                </td>
                                <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-[#A3A6B0] whitespace-nowrap">
                                  {row.replyDate || '—'}
                                </td>
                                {isArchiveUnifiedMode && (
                                  <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                    {renderUnifiedArchiveScanButton(
                                      matchLogRowToR2Files(row, sheetName, indexedArchiveIncoming),
                                      row,
                                      sheetName,
                                      `ov-match-${sheetIndex}-${row.rowIndex}`
                                    )}
                                  </td>
                                )}
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    {overviewMatchedRows.length > overviewMatchedVisibleCount && (
                      <div className="text-center pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setOverviewMatchedVisibleCount((prev) => prev + ROWS_PER_PAGE)
                          }
                          className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] dark:border dark:border-[#2A2B30] text-xs font-bold text-slate-700 dark:text-[#F4F4F6] cursor-pointer transition-colors"
                        >
                          عرض المزيد ({overviewMatchedRows.length - overviewMatchedVisibleCount}{' '}
                          سجل متبقي)
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
                </>
              )}
            </div>
          )}

          {/* =================================================================
              VIEW B: INDIVIDUAL INTERNAL SHEET DEEP ANALYSIS & DATA TABLE
              ================================================================= */}
          {typeof activeView === 'number' && activeSheetAnalytics && activeRawSheet && (
            <div className="p-4 sm:p-6 space-y-5 dark:bg-[#0B0C0E]">
              {/* Collapsible Column Mapping Panel */}
              {showMappingPanel && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#131417] border border-slate-200 dark:border-[#2A2B30] space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-800 dark:text-[#F4F4F6]">
                      ضبط صف العناوين وربط الأعمدة لورقة «{activeSheetAnalytics.sheetName}»:
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="font-semibold text-slate-600 dark:text-[#D6D8DE]">
                        صف العناوين:
                      </label>
                      <select
                        value={activeSheetAnalytics.headerRowIndex}
                        onChange={(e) => handleHeaderRowChange(Number(e.target.value))}
                        className="h-9 px-2.5 rounded-lg bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] font-mono font-bold dark:text-[#F4F4F6]"
                      >
                        {activeRawSheet.rawRows.slice(0, 20).map((r, rIdx) => (
                          <option key={rIdx} value={rIdx}>
                            صف {rIdx + 1} —{' '}
                            {r
                              .filter((c) => c.trim())
                              .slice(0, 3)
                              .join(' | ')
                              .slice(0, 42) || '(فارغ)'}
                          </option>
                        ))}
                      </select>
                      {activeEntry.sheetOverrides[activeSheetAnalytics.sheetIndex] && (
                        <button
                          type="button"
                          onClick={resetActiveSheetOverride}
                          className="h-9 px-2.5 rounded-lg bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] text-slate-700 dark:text-[#D6D8DE] hover:bg-slate-100 dark:hover:bg-[#2A2B30] font-bold inline-flex items-center gap-1 cursor-pointer"
                          title="إعادة الكشف التلقائي"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>تلقائي</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                    {MAPPING_FIELD_LABELS.map(({ key, label }) => (
                      <div key={key}>
                        <label className="block font-semibold text-slate-600 dark:text-[#D6D8DE] mb-1">
                          {label}
                        </label>
                        <select
                          value={activeSheetAnalytics.mapping[key]}
                          onChange={(e) => handleColumnMappingChange(key, Number(e.target.value))}
                          className="w-full h-9 px-2 rounded-lg bg-white dark:bg-[#1A1B1F] border border-slate-300 dark:border-[#2A2B30] text-xs dark:text-[#F4F4F6]"
                        >
                          <option value={-1}>— غير مرتبط —</option>
                          {populatedMappingOptions.map((opt) => (
                            <option key={opt.colIdx} value={opt.colIdx}>
                              {opt.colIdx + 1}. {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Sheet Hero Analytics Strip: Last Code, Next Code, Counts, Status */}
              <GlassKpiStage columns={4} ariaLabel="ملخص شيت اللوج">
                {/* Last Code Card */}
                <GlassKpiCard
                  title={`آخر كود في «${activeSheetAnalytics.sheetName}»`}
                  value={activeSheetAnalytics.lastCode || 'غير متوفر'}
                  codeValue
                  codeTitle={activeSheetAnalytics.lastCode || '—'}
                  icon={<Hash className="w-[18px] h-[18px]" />}
                  tint="blue"
                  calmGrayNote
                  headerAction={
                    activeSheetAnalytics.lastCode ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopyCode(activeSheetAnalytics.lastCode, 'sheet-hero-last');
                        }}
                        className="text-[11px] text-blue-600 dark:text-[#D6D8DE] hover:underline inline-flex items-center gap-1 cursor-pointer font-bold shrink-0"
                      >
                        {copiedCodeKey === 'sheet-hero-last' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600 dark:text-[#E8E9ED]" />
                            <span>تم</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>نسخ</span>
                          </>
                        )}
                      </button>
                    ) : undefined
                  }
                  note={
                    activeSheetAnalytics.latestSubmissionDate ||
                    activeSheetAnalytics.latestReplyDate
                      ? `آخر تاريخ: ${activeSheetAnalytics.latestSubmissionDate || activeSheetAnalytics.latestReplyDate}`
                      : activeSheetAnalytics.lastRowCode &&
                        activeSheetAnalytics.lastRowCode !== activeSheetAnalytics.lastCode
                      ? `آخر صف: ${activeSheetAnalytics.lastRowCode}`
                      : 'مرجع آخر تقديم مسجل'
                  }
                />

                {/* Next Suggested Code Card */}
                <GlassKpiCard
                  title="الكود التالي المقترح"
                  value={activeSheetAnalytics.nextSuggestedCode || '—'}
                  codeValue
                  codeTitle={activeSheetAnalytics.nextSuggestedCode || '—'}
                  tintedNumber
                  icon={<GitBranch className="w-[18px] h-[18px]" />}
                  tint="indigo"
                  headerAction={
                    activeSheetAnalytics.nextSuggestedCode ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopyCode(
                            activeSheetAnalytics.nextSuggestedCode,
                            'sheet-hero-next'
                          );
                        }}
                        className="text-[11px] text-indigo-600 dark:text-[#D6D8DE] hover:underline inline-flex items-center gap-1 cursor-pointer font-bold shrink-0"
                      >
                        {copiedCodeKey === 'sheet-hero-next' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600 dark:text-[#E8E9ED]" />
                            <span>تم</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>نسخ</span>
                          </>
                        )}
                      </button>
                    ) : undefined
                  }
                  note={
                    activeSheetAnalytics.prefixBreakdown.length > 1
                      ? `يوجد ${activeSheetAnalytics.prefixBreakdown.length} سلاسل أكواد بالورقة`
                      : 'تسلسل تلقائي بناءً على آخر رقم'
                  }
                />

                {/* Total Count & Revisions Card */}
                <GlassKpiCard
                  title="العدد في التحليل (آخر REV فقط)"
                  value={
                    activeSheetSerialSummary?.uniqueSerialsCount ??
                    activeSheetAnalytics.totalRows
                  }
                  unit="بند"
                  icon={<Layers className="w-[18px] h-[18px]" />}
                  tint="amber"
                  calmGrayNote
                  note={
                    (activeSheetSerialSummary?.supersededCount ??
                      activeSheetAnalytics.supersededCount) > 0
                      ? `من ${activeSheetAnalytics.totalRawRows} صف · مستبعد ${activeSheetSerialSummary?.supersededCount ?? activeSheetAnalytics.supersededCount} مراجعة قديمة`
                      : `${activeSheetSerialSummary?.uniqueSerialsCount ?? activeSheetAnalytics.uniqueCodesCount} كود فريد · ${activeSheetSerialSummary?.revisionsCount ?? activeSheetAnalytics.revisionsCount} مراجعة`
                  }
                />

                {/* Status Summary Card (strictly per-serial latest revision) */}
                <GlassKpiCard
                  title={
                    activeSheetAnalytics.hasStatusColumn ? 'موقف الاعتماد' : 'معلومات الورقة'
                  }
                  icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
                  tint="emerald"
                  customBody={
                    activeSheetAnalytics.hasStatusColumn ? (
                      <div className="space-y-1.5">
                        <div className="flex items-baseline gap-1.5" dir="ltr">
                          <span className="font-mono text-2xl font-bold text-[#10B981] tabular-nums">
                            {activeSheetSerialSummary?.approvalRate ??
                              activeSheetAnalytics.approvalRate}
                            %
                          </span>
                          <span className="text-xs font-semibold text-slate-600 dark:text-[#A3A6B0]">
                            معتمد
                          </span>
                        </div>
                        <div
                          dir="ltr"
                          className="flex flex-wrap items-baseline justify-end gap-2 font-mono tabular-nums text-xs font-extrabold"
                        >
                          <span className="text-[#10B981]">
                            A:
                            {activeSheetSerialSummary?.statusCounts.A ??
                              activeSheetAnalytics.statusCounts.A}
                          </span>
                          <span className="text-[#10B981]">
                            B:
                            {activeSheetSerialSummary?.statusCounts.B ??
                              activeSheetAnalytics.statusCounts.B}
                          </span>
                          <span className="text-[#F59E0B]">
                            W:
                            {activeSheetSerialSummary?.statusCounts.W ??
                              activeSheetAnalytics.statusCounts.W}
                          </span>
                          <span className="text-[#FF0000]">
                            C/D:
                            {activeSheetSerialSummary?.rejectedCount ??
                              activeSheetAnalytics.rejectedCount}
                          </span>
                          <span className="text-purple-700 dark:text-[#E8E9ED]">
                            H:
                            {activeSheetSerialSummary?.statusCounts.H ??
                              activeSheetAnalytics.statusCounts.H}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-2xl font-bold text-slate-900 dark:text-[#F4F4F6] tabular-nums">
                          {activeSheetAnalytics.headers.length}
                        </span>
                        <span className="text-xs text-slate-600 dark:text-[#A3A6B0]">عمود</span>
                      </div>
                    )
                  }
                  note={
                    activeSheetAnalytics.hasStatusColumn
                      ? `C: ${activeSheetSerialSummary?.statusCounts.C ?? activeSheetAnalytics.statusCounts.C} · D: ${activeSheetSerialSummary?.statusCounts.D ?? activeSheetAnalytics.statusCounts.D} · H: ${activeSheetSerialSummary?.statusCounts.H ?? activeSheetAnalytics.statusCounts.H}${
                          (activeSheetSerialSummary?.statusCounts.OTHER ??
                            activeSheetAnalytics.statusCounts.OTHER) > 0
                            ? ` · أخرى: ${activeSheetSerialSummary?.statusCounts.OTHER ?? activeSheetAnalytics.statusCounts.OTHER}`
                            : ''
                        }`
                      : activeSheetAnalytics.latestSubmissionDate || 'بدون عمود موقف'
                  }
                />
              </GlassKpiStage>

              {/* Interactive Recharts Panel for This Internal Sheet */}
              {activeSheetAnalytics.totalRows > 0 &&
                (activeSheetAnalytics.hasStatusColumn ||
                  activeSheetSecondaryBarData.mode !== 'none') && (
                  <div
                    className={`grid grid-cols-1 gap-4 items-stretch ${
                      activeSheetAnalytics.hasStatusColumn &&
                      activeSheetSecondaryBarData.mode !== 'none'
                        ? 'lg:grid-cols-12'
                        : ''
                    }`}
                  >
                    {activeSheetAnalytics.hasStatusColumn &&
                      activeSheetStatusDonutData.length > 0 && (
                        <div
                          className={`${
                            activeSheetSecondaryBarData.mode !== 'none' ? 'lg:col-span-5' : ''
                          } rounded-xl border border-slate-200 dark:border-[#2A2B30] bg-slate-50/40 dark:bg-[#131417] p-4 flex flex-col justify-between gap-3`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-[#F4F4F6] flex items-center gap-1.5">
                              <PieChartIcon className="w-4 h-4 text-emerald-600 dark:text-[#E8E9ED] shrink-0" />
                              <span>توزيع حالات التقديمات بالورقة</span>
                            </h4>
                            {filterStatus !== 'all' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setFilterStatus('all');
                                  setVisibleCount(ROWS_PER_PAGE);
                                }}
                                className="text-[11px] font-bold text-blue-600 dark:text-[#D6D8DE] hover:underline cursor-pointer"
                              >
                                عرض الكل
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-500 dark:text-[#A3A6B0]">
                                اضغط للفلترة
                              </span>
                            )}
                          </div>

                          <div className="relative h-48 w-full" dir="ltr">
                            <ResponsiveContainer width="100%" height="100%">
                              <PieChart>
                                <circle
                                  cx="50%"
                                  cy="50%"
                                  r={63}
                                  fill="none"
                                  stroke="var(--chart-track)"
                                  strokeWidth={26}
                                />
                                <Pie
                                  data={activeSheetStatusDonutData}
                                  dataKey="value"
                                  nameKey="name"
                                  cx="50%"
                                  cy="50%"
                                  innerRadius={50}
                                  outerRadius={76}
                                  paddingAngle={2}
                                  strokeWidth={0}
                                  className="cursor-pointer"
                                  onClick={(slice: {
                                    statusKey?: string;
                                    payload?: { statusKey?: string };
                                  }) => {
                                    const sk = slice?.statusKey || slice?.payload?.statusKey;
                                    if (sk) {
                                      setFilterStatus((prev) => (prev === sk ? 'all' : sk));
                                      setVisibleCount(ROWS_PER_PAGE);
                                    }
                                  }}
                                >
                                  {activeSheetStatusDonutData.map((entry) => (
                                    <Cell
                                      key={`sheet-donut-${entry.statusKey}`}
                                      fill={entry.fill}
                                      opacity={
                                        filterStatus === 'all' || filterStatus === entry.statusKey
                                          ? 1
                                          : 0.35
                                      }
                                    />
                                  ))}
                                </Pie>
                                <Tooltip content={<ExcelChartTooltip />} />
                              </PieChart>
                            </ResponsiveContainer>
                            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                              <span className="text-lg font-extrabold font-mono tabular-nums text-slate-900 dark:text-[#F4F4F6]">
                                {activeSheetAnalytics.approvalRate}%
                              </span>
                              <span className="text-[10px] font-semibold text-slate-500 dark:text-[#A3A6B0]">
                                نسبة الاعتماد
                              </span>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-200/80 dark:border-[#2A2B30] text-xs">
                            {activeSheetStatusDonutData.map((item) => {
                              const isSelected = filterStatus === item.statusKey;
                              return (
                                <button
                                  key={`sheet-lg-${item.statusKey}`}
                                  type="button"
                                  onClick={() => {
                                    setFilterStatus(isSelected ? 'all' : item.statusKey);
                                    setVisibleCount(ROWS_PER_PAGE);
                                  }}
                                  className={`flex items-center justify-between gap-2 px-2 py-1 rounded-lg transition-colors cursor-pointer text-right ${
                                    isSelected
                                      ? 'bg-blue-50 dark:bg-[#1E2027] ring-1 ring-blue-400 dark:ring-[#555A69]/40'
                                      : 'hover:bg-slate-100 dark:hover:bg-[#1A1B1F]'
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-[#D6D8DE] truncate">
                                    <span
                                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                                      style={{ backgroundColor: item.fill }}
                                    />
                                    <span className="truncate">{item.shortLabel}</span>
                                  </span>
                                  <span
                                    className="font-mono tabular-nums font-extrabold shrink-0"
                                    style={{ color: item.fill }}
                                  >
                                    {item.value}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    {activeSheetSecondaryBarData.mode !== 'none' && (
                      <div
                        className={`${
                          activeSheetAnalytics.hasStatusColumn ? 'lg:col-span-7' : ''
                        } rounded-xl border border-slate-200 dark:border-[#2A2B30] bg-slate-50/40 dark:bg-[#131417] p-4 flex flex-col justify-between gap-3`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-[#F4F4F6] flex items-center gap-1.5">
                            <BarChart3 className="w-4 h-4 text-blue-600 dark:text-[#D6D8DE] shrink-0" />
                            <span>
                              {activeSheetSecondaryBarData.mode === 'disciplines'
                                ? 'توزيع التقديمات حسب التخصص'
                                : 'توزيع التقديمات حسب سلاسل الأكواد'}
                            </span>
                          </h4>
                          {activeSheetSecondaryBarData.mode === 'disciplines' &&
                            filterDiscipline !== 'all' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFilterDiscipline('all');
                                  setVisibleCount(ROWS_PER_PAGE);
                                }}
                                className="text-[11px] font-bold text-blue-600 dark:text-[#D6D8DE] hover:underline cursor-pointer"
                              >
                                إلغاء فلتر التخصص
                              </button>
                            )}
                        </div>

                        <div className="h-52 w-full" dir="ltr">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={activeSheetSecondaryBarData.items}
                              margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                            >
                              <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                              <XAxis
                                dataKey="name"
                                tick={{ fontSize: 11, fill: 'var(--chart-tick)' }}
                                axisLine={{ stroke: 'var(--chart-grid)' }}
                                tickLine={false}
                                interval="preserveStartEnd"
                              />
                              <YAxis
                                tick={{
                                  fontSize: 11,
                                  fill: 'var(--chart-tick)',
                                  fontFamily: "'Inter', sans-serif"
                                }}
                                axisLine={false}
                                tickLine={false}
                                allowDecimals={false}
                              />
                              <Tooltip
                                cursor={{ fill: 'var(--chart-cursor)' }}
                                content={<ExcelChartTooltip />}
                              />
                              <Bar
                                dataKey="البنود"
                                fill="var(--chart-in-progress)"
                                radius={[5, 5, 0, 0]}
                                maxBarSize={42}
                                className={
                                  activeSheetSecondaryBarData.mode === 'disciplines'
                                    ? 'cursor-pointer'
                                    : ''
                                }
                                onClick={(barData: { payload?: { key?: string } }) => {
                                  if (activeSheetSecondaryBarData.mode !== 'disciplines') return;
                                  const key = barData?.payload?.key;
                                  if (key) {
                                    setFilterDiscipline((prev) => (prev === key ? 'all' : key));
                                    setVisibleCount(ROWS_PER_PAGE);
                                  }
                                }}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}
                  </div>
                )}

              {/* Multi-Prefix Last Code Breakdown (Shown when a sheet has multiple code series) */}
              {activeSheetAnalytics.prefixBreakdown.length > 1 && (
                <div className="space-y-2.5 pt-1">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-[#F4F4F6]">
                    آخر كود والعدد حسب سلسلة التكويد داخل «{activeSheetAnalytics.sheetName}»
                  </h4>
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#2A2B30]">
                    <table className="w-full text-xs text-right border-collapse">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-[#15161A] text-slate-600 dark:text-[#D6D8DE] font-bold border-b border-slate-200 dark:border-[#2A2B30]">
                          <th className="px-3 py-2 whitespace-nowrap">سلسلة / بادئة الكود</th>
                          <th className="px-3 py-2 whitespace-nowrap text-center">العدد</th>
                          <th className="px-3 py-2 whitespace-nowrap text-center">فريد</th>
                          <th className="px-3 py-2 whitespace-nowrap">آخر تاريخ</th>
                          <th className="px-3 py-2 whitespace-nowrap">الكود التالي</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#2A2B30] dark:bg-[#131417]">
                        {activeSheetAnalytics.prefixBreakdown.map((p, idx) => (
                          <tr
                            key={`${p.prefix}-${idx}`}
                            className="hover:bg-slate-50/80 dark:hover:bg-[#1A1B1F]"
                          >
                            <td
                              dir="ltr"
                              className="px-3 py-2 font-mono font-bold text-slate-800 dark:text-[#F4F4F6] text-right whitespace-nowrap"
                            >
                              {p.prefix}
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums font-bold text-center text-slate-900 dark:text-[#F4F4F6]">
                              {p.count}
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums text-center text-slate-500 dark:text-[#A3A6B0]">
                              {p.uniqueCount}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {p.latestDate ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <Calendar className="w-3 h-3 text-slate-400 dark:text-[#A3A6B0] shrink-0" />
                                  <span
                                    dir="ltr"
                                    className="font-mono tabular-nums font-bold text-slate-900 dark:text-[#F4F4F6]"
                                  >
                                    {p.latestDate}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400 dark:text-[#7A7D87]">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {p.nextCode ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <span
                                    dir="ltr"
                                    className="font-mono tabular-nums font-bold text-blue-600 dark:text-[#D6D8DE]"
                                  >
                                    {p.nextCode}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyCode(p.nextCode, `pfx-next-${idx}`)}
                                    className="p-1 text-slate-400 hover:text-blue-600 dark:text-[#A3A6B0] dark:hover:text-[#F8F9FA] cursor-pointer"
                                    title="نسخ الكود التالي"
                                  >
                                    {copiedCodeKey === `pfx-next-${idx}` ? (
                                      <Check className="w-3 h-3 text-emerald-600 dark:text-[#E8E9ED]" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-400 dark:text-[#7A7D87]">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Disciplines Breakdown (Interactive Filter Row) */}
              {activeSheetAnalytics.disciplines.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800 dark:text-[#F4F4F6]">
                      توزيع التخصصات داخل الورقة ({activeSheetAnalytics.disciplines.length})
                    </span>
                    {filterDiscipline !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setFilterDiscipline('all')}
                        className="text-blue-600 dark:text-[#D6D8DE] font-bold hover:underline cursor-pointer"
                      >
                        عرض كل التخصصات
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {activeSheetAnalytics.disciplines.slice(0, 14).map((d) => {
                      const active = filterDiscipline === d.name;
                      return (
                        <button
                          key={d.name}
                          type="button"
                          onClick={() => {
                            setFilterDiscipline(active ? 'all' : d.name);
                            setVisibleCount(ROWS_PER_PAGE);
                          }}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-[#F5B301] text-[#0B0D11] border-[#F5B301] dark:bg-[#F5B301] dark:text-[#0B0D11] dark:border-[#FFD04D]/60'
                              : 'bg-slate-50 dark:bg-[#15161A] text-slate-700 dark:text-[#D6D8DE] border-slate-200 dark:border-[#2A2B30] hover:border-blue-400 dark:hover:border-[#555A69]'
                          }`}
                        >
                          <span>{d.name}</span>
                          <span
                            className={`mr-1.5 font-mono tabular-nums ${
                              active ? 'text-blue-100 dark:text-[#D6D8DE]' : 'text-slate-400 dark:text-[#A3A6B0]'
                            }`}
                          >
                            {d.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Custom Status Values Breakdown (if the sheet uses non-A/B/C/D/W labels) */}
              {activeSheetAnalytics.customStatusBreakdown.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-[#A3A6B0] border-t border-slate-100 dark:border-[#2A2B30] pt-2.5">
                  <span className="font-bold text-slate-700 dark:text-[#D6D8DE]">
                    قيم حالة إضافية بالورقة:
                  </span>
                  {activeSheetAnalytics.customStatusBreakdown.map((item) => (
                    <span key={item.label} className="tabular-nums">
                      {item.label}: <strong className="font-mono dark:text-[#F4F4F6]">{item.count}</strong>
                    </span>
                  ))}
                </div>
              )}

              {/* Revision Deduplication Toggle (Shown when older revisions were excluded) */}
              {activeSheetAnalytics.supersededCount > 0 && (
                <div className="pt-3 border-t border-slate-200 dark:border-[#2A2B30] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-[#131417] border border-slate-200 dark:border-[#2A2B30] w-fit">
                    <button
                      type="button"
                      onClick={() => {
                        setRevisionViewMode('latest');
                        setVisibleCount(ROWS_PER_PAGE);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        revisionViewMode === 'latest'
                          ? 'bg-white dark:bg-[#1A1B1F] text-blue-600 dark:text-[#D6D8DE] shadow-xs dark:shadow-none dark:border dark:border-[#3F434F]'
                          : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-[#F4F4F6]'
                      }`}
                    >
                      آخر Revision فقط ({activeSheetAnalytics.latestRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRevisionViewMode('all');
                        setVisibleCount(ROWS_PER_PAGE);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        revisionViewMode === 'all'
                          ? 'bg-white dark:bg-[#1A1B1F] text-blue-600 dark:text-[#D6D8DE] shadow-xs dark:shadow-none dark:border dark:border-[#3F434F]'
                          : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-[#F4F4F6]'
                      }`}
                    >
                      كل الصفوف والمراجعات ({activeSheetAnalytics.allRows.length})
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#A3A6B0]">
                    جميع الأرقام والنسب بالأعلى محسوبة على{' '}
                    <strong className="text-slate-700 dark:text-[#F4F4F6]">
                      آخر Revision لكل كود فقط
                    </strong>{' '}
                    (تم استبعاد{' '}
                    <span className="font-mono tabular-nums font-bold dark:text-[#F4F4F6]">
                      {activeSheetAnalytics.supersededCount}
                    </span>{' '}
                    مراجعة قديمة).
                  </div>
                </div>
              )}

              {/* Filters Toolbar */}
              <MobileFilterDrawer
                activeCount={
                  (tableSearch.trim() ? 1 : 0) +
                  (filterStatus !== 'all' ? 1 : 0) +
                  (filterDiscipline !== 'all' ? 1 : 0)
                }
                label="تصفية وبحث صفوف الورقة"
                onReset={
                  tableSearch.trim() || filterStatus !== 'all' || filterDiscipline !== 'all'
                    ? () => {
                        setTableSearch('');
                        setFilterStatus('all');
                        setFilterDiscipline('all');
                        setVisibleCount(ROWS_PER_PAGE);
                      }
                    : undefined
                }
              >
              <div
                className={`grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs ${
                  activeSheetAnalytics.supersededCount > 0
                    ? ''
                    : 'pt-2 border-t border-slate-200 dark:border-[#2A2B30]'
                }`}
              >
                <div className="relative sm:col-span-1">
                  <Search className="w-4 h-4 text-slate-400 dark:text-[#A3A6B0] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => {
                      setTableSearch(e.target.value);
                      setVisibleCount(ROWS_PER_PAGE);
                    }}
                    placeholder="بحث في كل أعمدة الورقة..."
                    className="w-full h-10 pr-9 pl-3 bg-slate-50 dark:bg-[#15161A] border border-slate-300 dark:border-[#2A2B30] rounded-xl dark:text-[#F4F4F6] dark:placeholder-[#7A7D87] outline-none focus:ring-2 focus:ring-[#F5B301]/60 dark:focus:ring-[#555A69]/40"
                  />
                </div>

                {activeSheetAnalytics.hasStatusColumn && (
                  <select
                    value={filterStatus}
                    onChange={(e) => {
                      setFilterStatus(e.target.value);
                      setVisibleCount(ROWS_PER_PAGE);
                    }}
                    className="h-10 px-3 bg-slate-50 dark:bg-[#15161A] border border-slate-300 dark:border-[#2A2B30] rounded-xl font-bold dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#F5B301]/60 dark:focus:ring-[#555A69]/40"
                  >
                    <option value="all">كل مواقف الاعتماد</option>
                    <option value="A">
                      A — معتمد ({activeSheetSerialSummary?.statusCounts.A ?? activeSheetAnalytics.statusCounts.A})
                    </option>
                    <option value="B">
                      B — معتمد بملاحظات ({activeSheetSerialSummary?.statusCounts.B ?? activeSheetAnalytics.statusCounts.B})
                    </option>
                    <option value="W">
                      W — تحت المراجعة ({activeSheetSerialSummary?.statusCounts.W ?? activeSheetAnalytics.statusCounts.W})
                    </option>
                    <option value="REJECTED">
                      C + D — مرفوض / إعادة تقديم (
                      {(activeSheetSerialSummary?.statusCounts.C ?? activeSheetAnalytics.statusCounts.C) +
                        (activeSheetSerialSummary?.statusCounts.D ?? activeSheetAnalytics.statusCounts.D)}
                      )
                    </option>
                    <option value="C">
                      C — يُعاد التقديم ({activeSheetSerialSummary?.statusCounts.C ?? activeSheetAnalytics.statusCounts.C})
                    </option>
                    <option value="D">
                      D — مرفوض ({activeSheetSerialSummary?.statusCounts.D ?? activeSheetAnalytics.statusCounts.D})
                    </option>
                    <option value="H">
                      H — معلق ({activeSheetSerialSummary?.statusCounts.H ?? activeSheetAnalytics.statusCounts.H})
                    </option>
                    {(activeSheetSerialSummary?.statusCounts.OTHER ?? activeSheetAnalytics.statusCounts.OTHER) > 0 && (
                      <option value="OTHER">
                        أخرى ({activeSheetSerialSummary?.statusCounts.OTHER ?? activeSheetAnalytics.statusCounts.OTHER})
                      </option>
                    )}
                  </select>
                )}

                {activeSheetAnalytics.disciplines.length > 0 && (
                  <select
                    value={filterDiscipline}
                    onChange={(e) => {
                      setFilterDiscipline(e.target.value);
                      setVisibleCount(ROWS_PER_PAGE);
                    }}
                    className="h-10 px-3 bg-slate-50 dark:bg-[#15161A] border border-slate-300 dark:border-[#2A2B30] rounded-xl font-bold dark:text-[#F4F4F6] outline-none focus:ring-2 focus:ring-[#F5B301]/60 dark:focus:ring-[#555A69]/40"
                  >
                    <option value="all">
                      كل التخصصات ({activeSheetAnalytics.disciplines.length})
                    </option>
                    {activeSheetAnalytics.disciplines.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name} ({d.count})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              </MobileFilterDrawer>

              {/* Sheet Data Table */}
              {filteredRows.length === 0 ? (
                <div className="py-10 text-center text-xs font-bold text-slate-500 dark:text-[#A3A6B0] bg-slate-50 dark:bg-[#131417] rounded-xl border border-dashed border-slate-300 dark:border-[#2A2B30]">
                  {activeSheetAnalytics.totalRows === 0
                    ? `الورقة «${activeSheetAnalytics.sheetName}» لا تحتوي على صفوف بيانات.`
                    : 'لا توجد صفوف مطابقة لمعايير البحث الحالية. يمكنك تعديل الفلاتر أو ضبط أعمدة الورقة.'}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-[#A3A6B0]">
                    <span className="sm:hidden">اسحب الجدول أفقياً لعرض باقي الأعمدة</span>
                    <span className="font-mono tabular-nums font-bold">
                      عرض {Math.min(visibleCount, filteredRows.length)} من {filteredRows.length} سجل
                    </span>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#2A2B30]">
                    {useCustomColumnsTable ? (
                      /* Dynamic Raw Columns Table for custom sheets */
                      <table className="w-full text-xs text-right border-collapse">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-[#15161A] text-slate-700 dark:text-[#D6D8DE] font-bold border-b border-slate-200 dark:border-[#2A2B30]">
                            <th className="px-3 py-2.5 whitespace-nowrap">صف</th>
                            {customVisibleHeaders.map((h) => (
                              <th key={h} className="px-3 py-2.5 whitespace-nowrap">
                                {h}
                              </th>
                            ))}
                            {isArchiveUnifiedMode && (
                              <th className="px-3 py-2.5 whitespace-nowrap text-center">SCAN</th>
                            )}
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">تفاصيل</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-[#2A2B30] bg-white dark:bg-[#131417]">
                          {filteredRows.slice(0, visibleCount).map((row) => (
                            <tr
                              key={row.rowIndex}
                              className="hover:bg-slate-50/80 dark:hover:bg-[#1A1B1F] transition-colors"
                            >
                              <td className="px-3 py-2.5 font-mono tabular-nums text-slate-400 dark:text-[#7A7D87] whitespace-nowrap">
                                {row.rowIndex}
                              </td>
                              {customVisibleHeaders.map((h) => (
                                <td
                                  key={h}
                                  className="px-3 py-2.5 text-slate-800 dark:text-[#D6D8DE] max-w-xs truncate"
                                  title={row.rawCells[h] || ''}
                                >
                                  {row.rawCells[h] || '—'}
                                </td>
                              ))}
                              {isArchiveUnifiedMode && (
                                <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                  {renderUnifiedArchiveScanButton(
                                    matchLogRowToR2Files(
                                      row,
                                      activeSheetAnalytics.sheetName,
                                      indexedArchiveIncoming
                                    ),
                                    row,
                                    activeSheetAnalytics.sheetName,
                                    `custom-${activeSheetAnalytics.sheetIndex}-${row.rowIndex}`
                                  )}
                                </td>
                              )}
                              <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setInspectRow(row)}
                                  title="عرض كل أعمدة الصف"
                                  className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-blue-700 dark:text-[#D6D8DE] cursor-pointer transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      /* Standard Structured Log Table */
                      <table className="w-full text-xs text-right border-collapse">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-[#15161A] text-slate-700 dark:text-[#D6D8DE] font-bold border-b border-slate-200 dark:border-[#2A2B30]">
                            <th className="px-3 py-2.5 whitespace-nowrap">صف</th>
                            {tableColFlags.code && (
                              <th className="px-3 py-2.5 whitespace-nowrap">الكود / رقم التقديم</th>
                            )}
                            {tableColFlags.description && (
                              <th className="px-3 py-2.5 min-w-[220px]">وصف البند</th>
                            )}
                            {tableColFlags.discipline && (
                              <th className="px-3 py-2.5 whitespace-nowrap">التخصص</th>
                            )}
                            {tableColFlags.rev && (
                              <th className="px-3 py-2.5 whitespace-nowrap text-center">REV</th>
                            )}
                            {tableColFlags.lastCode && (
                              <th className="px-3 py-2.5 whitespace-nowrap">Last Code</th>
                            )}
                            {tableColFlags.status && (
                              <th className="px-3 py-2.5 whitespace-nowrap">الموقف</th>
                            )}
                            {tableColFlags.submissionDate && (
                              <th className="px-3 py-2.5 whitespace-nowrap">تاريخ التقديم</th>
                            )}
                            {tableColFlags.replyDate && (
                              <th className="px-3 py-2.5 whitespace-nowrap">تاريخ الرد</th>
                            )}
                            {isArchiveUnifiedMode && (
                              <th className="px-3 py-2.5 whitespace-nowrap text-center">SCAN</th>
                            )}
                            <th className="px-3 py-2.5 whitespace-nowrap text-center">تفاصيل</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-[#2A2B30] bg-white dark:bg-[#131417]">
                          {filteredRows.slice(0, visibleCount).map((row) => {
                            const isSuperseded = !row.isLatestRevision;
                            return (
                              <tr
                                key={row.rowIndex}
                                className={`hover:bg-slate-50/80 dark:hover:bg-[#1A1B1F] transition-colors ${
                                  isSuperseded
                                    ? 'opacity-60 bg-slate-50/60 dark:bg-[#15161A]/50'
                                    : ''
                                }`}
                              >
                                <td className="px-3 py-2.5 font-mono tabular-nums text-slate-400 dark:text-[#7A7D87] whitespace-nowrap">
                                  {row.rowIndex}
                                </td>
                                {tableColFlags.code && (
                                  <td
                                    dir="ltr"
                                    className="px-3 py-2.5 font-mono tabular-nums font-bold text-slate-900 dark:text-[#F4F4F6] whitespace-nowrap text-left"
                                  >
                                    <div>{row.submittalNumber || '—'}</div>
                                    {isSuperseded && (
                                      <div
                                        dir="rtl"
                                        className="font-sans text-[10px] font-semibold text-slate-500 dark:text-[#A3A6B0] mt-0.5 text-right"
                                      >
                                        مراجعة سابقة (مستبعدة)
                                      </div>
                                    )}
                                  </td>
                                )}
                                {tableColFlags.description && (
                                  <td className="px-3 py-2.5 text-slate-800 dark:text-[#D6D8DE] max-w-md">
                                    <div className="line-clamp-2 font-medium">
                                      {row.description || '—'}
                                    </div>
                                    {row.location && (
                                      <div className="text-[11px] text-slate-500 dark:text-[#A3A6B0] mt-0.5 truncate">
                                        الموقع: {row.location}
                                      </div>
                                    )}
                                  </td>
                                )}
                                {tableColFlags.discipline && (
                                  <td className="px-3 py-2.5 text-slate-700 dark:text-[#D6D8DE] whitespace-nowrap">
                                    {row.discipline || '—'}
                                  </td>
                                )}
                                {tableColFlags.rev && (
                                  <td className="px-3 py-2.5 font-mono tabular-nums text-center whitespace-nowrap">
                                    <div className="font-bold text-slate-800 dark:text-[#F4F4F6]">
                                      {row.rev || '—'}
                                    </div>
                                    {row.revisionHistoryCount > 1 && (
                                      <div className="font-sans text-[10px] font-medium text-slate-500 dark:text-[#A3A6B0] mt-0.5">
                                        {isSuperseded
                                          ? 'مستبدل'
                                          : `الأحدث (${row.revisionHistoryCount} مراجعات)`}
                                      </div>
                                    )}
                                  </td>
                                )}
                                {tableColFlags.lastCode && (
                                  <td className="px-3 py-2.5 whitespace-nowrap">
                                    {!tableColFlags.status && activeSheetAnalytics.hasStatusColumn ? (
                                      renderStatusText(row.statusCode, row.lastCode || row.statusRaw)
                                    ) : (
                                      <span
                                        dir="ltr"
                                        className="font-mono tabular-nums font-bold text-slate-800 dark:text-[#F4F4F6]"
                                      >
                                        {row.lastCode || '—'}
                                      </span>
                                    )}
                                  </td>
                                )}
                                {tableColFlags.status && (
                                  <td className="px-3 py-2.5 whitespace-nowrap">
                                    {renderStatusText(row.statusCode, row.statusRaw)}
                                  </td>
                                )}
                                {tableColFlags.submissionDate && (
                                  <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-[#A3A6B0] whitespace-nowrap">
                                    {row.submissionDate || '—'}
                                  </td>
                                )}
                                {tableColFlags.replyDate && (
                                  <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-[#A3A6B0] whitespace-nowrap">
                                    {row.replyDate || '—'}
                                  </td>
                                )}
                                {isArchiveUnifiedMode && (
                                  <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                    {renderUnifiedArchiveScanButton(
                                      matchLogRowToR2Files(
                                        row,
                                        activeSheetAnalytics.sheetName,
                                        indexedArchiveIncoming
                                      ),
                                      row,
                                      activeSheetAnalytics.sheetName,
                                      `detail-${activeSheetAnalytics.sheetIndex}-${row.rowIndex}`
                                    )}
                                  </td>
                                )}
                                <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => setInspectRow(row)}
                                    title={
                                      row.revisionHistoryCount > 1
                                        ? 'عرض تفاصيل الصف وسجل المراجعات'
                                        : 'عرض كل أعمدة الصف'
                                    }
                                    className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-blue-700 dark:text-[#D6D8DE] cursor-pointer transition-colors"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {filteredRows.length > visibleCount && (
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-[#A3A6B0] pt-1">
                      <span className="tabular-nums">
                        عرض {Math.min(visibleCount, filteredRows.length)} من أصل{' '}
                        {filteredRows.length} سجل
                      </span>
                      <button
                        type="button"
                        onClick={() => setVisibleCount((prev) => prev + ROWS_PER_PAGE)}
                        className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] dark:border dark:border-[#2A2B30] text-slate-800 dark:text-[#F4F4F6] font-bold cursor-pointer"
                      >
                        عرض {ROWS_PER_PAGE} صف إضافي
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Full Row Inspector Modal */}
      {inspectRow && (
        <div
          className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setInspectRow(null)}
        >
          <div
            className="bg-white dark:bg-[#131417] w-full max-w-2xl max-h-[92dvh] sm:max-h-[85vh] rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-[#2A2B30] flex flex-col overflow-hidden pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-[#2A2B30]">
              <div>
                <h3 className="font-bold text-slate-900 dark:text-[#F4F4F6] text-sm sm:text-base">
                  تفاصيل الصف رقم {inspectRow.rowIndex}
                  {activeSheetAnalytics ? ` — ${activeSheetAnalytics.sheetName}` : ''}
                </h3>
                {inspectRow.submittalNumber && (
                  <div
                    dir="ltr"
                    className="font-mono text-xs font-bold text-blue-600 dark:text-[#D6D8DE] mt-0.5 text-right"
                  >
                    {inspectRow.submittalNumber}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInspectRow(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:text-[#A3A6B0] dark:hover:text-[#F4F4F6] cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Revision History for Codes with Multiple Revisions */}
              {inspectedCodeRevisions.length > 1 && (
                <div className="rounded-xl border border-slate-200 dark:border-[#2A2B30] bg-slate-50/70 dark:bg-[#15161A] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 dark:text-[#F4F4F6] flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5 text-blue-600 dark:text-[#D6D8DE]" />
                      <span>سجل المراجعات لهذا الكود ({inspectedCodeRevisions.length})</span>
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-[#A3A6B0]">
                      التحليل يعتمد آخر مراجعة فقط
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200/80 dark:divide-[#2A2B30]">
                    {inspectedCodeRevisions.map((revRow) => {
                      const isCurrent = revRow.rowIndex === inspectRow.rowIndex;
                      return (
                        <button
                          key={revRow.rowIndex}
                          type="button"
                          onClick={() => setInspectRow(revRow)}
                          className={`w-full py-2 px-2.5 text-right flex flex-wrap items-center justify-between gap-2 transition-colors cursor-pointer rounded-lg ${
                            isCurrent
                              ? 'bg-blue-50 dark:bg-[#1E2027]'
                              : 'hover:bg-white dark:hover:bg-[#1A1B1F]'
                          }`}
                        >
                          <div className="flex items-center gap-2 font-mono tabular-nums">
                            <span className="font-bold text-slate-900 dark:text-[#F4F4F6]">
                              {revRow.rev
                                ? /^(rev|r)[\s._-]*\d/i.test(revRow.rev.trim())
                                  ? revRow.rev.trim().toUpperCase()
                                  : `REV ${revRow.rev}`
                                : 'REV 00'}
                            </span>
                            <span className="text-slate-400 dark:text-[#7A7D87]">·</span>
                            <span className="text-slate-500 dark:text-[#A3A6B0]">
                              صف {revRow.rowIndex}
                            </span>
                            {revRow.submissionDate && (
                              <>
                                <span className="text-slate-400 dark:text-[#7A7D87]">·</span>
                                <span className="text-slate-500 dark:text-[#A3A6B0]">
                                  {revRow.submissionDate}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5">
                            {renderStatusText(revRow.statusCode, revRow.statusRaw)}
                            <span
                              className={`text-[11px] font-bold ${
                                revRow.isLatestRevision
                                  ? 'text-emerald-700 dark:text-[#E8E9ED]'
                                  : 'text-slate-400 dark:text-[#7A7D87]'
                              }`}
                            >
                              {revRow.isLatestRevision ? 'الأحدث (معتمد بالتحليل)' : 'مراجعة سابقة'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="divide-y divide-slate-100 dark:divide-[#2A2B30]">
                {Object.entries(inspectRow.rawCells).map(([colName, val]) => (
                  <div
                    key={colName}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-1.5"
                  >
                    <span className="font-bold text-slate-500 dark:text-[#A3A6B0] sm:w-1/3 shrink-0">
                      {colName}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-[#F4F4F6] sm:w-2/3 break-words">
                      {val}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Confirm Delete All Uploaded Excel Logs Modal */}
      {confirmClearAllLogs && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-black/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => {
            if (!isClearingAllLogs) setConfirmClearAllLogs(false);
          }}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#131417] rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-[#2A2B30] shadow-2xl p-5 pb-safe space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-[#1E2027] text-red-600 dark:text-[#A3A6B0] dark:border dark:border-[#3F434F] flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F6]">
                  تأكيد حذف جميع شيتات اللوج
                </h3>
                <p className="text-xs text-slate-600 dark:text-[#A3A6B0] leading-relaxed">
                  سيتم حذف جميع ملفات Excel المحفوظة سحابياً في تبويب <strong className="font-mono dark:text-[#F4F4F6]">شيتات اللوج</strong> من التخزين السحابي وقاعدة البيانات بشكل نهائي. لا يمكن التراجع عن هذا الإجراء.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-[#2A2B30]">
              <button
                type="button"
                disabled={isClearingAllLogs}
                onClick={() => setConfirmClearAllLogs(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] dark:border dark:border-[#2A2B30] text-slate-700 dark:text-[#F4F4F6] cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isClearingAllLogs}
                onClick={() => void handleDeleteAllExcelLogs()}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 dark:bg-[#1A1B1F] dark:hover:bg-[#26221C] dark:border dark:border-[#3F434F] text-white dark:text-[#E8E9ED] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isClearingAllLogs ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>جاري الحذف...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>نعم، حذف الكل نهائياً</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Active Sheet PDF Export Options Modal */}
      {isSheetPdfModalOpen && activeSheetAnalytics && activeEntry && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-black/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => {
            if (!isExportingPdf) setIsSheetPdfModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-[#131417] rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-[#2A2B30] shadow-2xl p-5 pb-safe max-h-[92dvh] overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-[#2A2B30] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-100 dark:bg-[#1E2027] text-rose-600 dark:text-[#A3A6B0] dark:border dark:border-[#3F434F] flex items-center justify-center shrink-0">
                  <FileDown className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F6]">
                    تصدير تقرير الورقة إلى PDF
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#A3A6B0]">
                    ورقة «{activeSheetAnalytics.sheetName}» — {activeProject?.name || activeEntry.fileName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => setIsSheetPdfModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:text-[#A3A6B0] dark:hover:text-[#F4F4F6] cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-[#D6D8DE]">
                محتوى ملف PDF المطلوب:
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={filteredRows.length === 0 || isExportingPdf}
                  onClick={() => setSheetPdfIncludeRows(true)}
                  className={`p-3 rounded-xl border text-right transition-all cursor-pointer disabled:opacity-50 ${
                    sheetPdfIncludeRows
                      ? 'bg-rose-50 dark:bg-[#1E2027] border-rose-500 dark:border-[#3F434F] text-rose-900 dark:text-[#F4F4F6]'
                      : 'bg-slate-50 dark:bg-[#15161A] border-slate-200 dark:border-[#2A2B30] text-slate-700 dark:text-[#D6D8DE]'
                  }`}
                >
                  <div className="text-xs font-bold">تقرير كامل + جدول البنود</div>
                  <div className="text-[11px] opacity-80 mt-0.5 tabular-nums">
                    المؤشرات + التوزيع + {filteredRows.length} بند مطابق للفلتر
                  </div>
                </button>
                <button
                  type="button"
                  disabled={isExportingPdf}
                  onClick={() => setSheetPdfIncludeRows(false)}
                  className={`p-3 rounded-xl border text-right transition-all cursor-pointer disabled:opacity-50 ${
                    !sheetPdfIncludeRows
                      ? 'bg-rose-50 dark:bg-[#1E2027] border-rose-500 dark:border-[#3F434F] text-rose-900 dark:text-[#F4F4F6]'
                      : 'bg-slate-50 dark:bg-[#15161A] border-slate-200 dark:border-[#2A2B30] text-slate-700 dark:text-[#D6D8DE]'
                  }`}
                >
                  <div className="text-xs font-bold">ملخص تنفيذي سريع</div>
                  <div className="text-[11px] opacity-80 mt-0.5">
                    صفحة واحدة بالمؤشرات ونسب الاعتماد والتخصصات
                  </div>
                </button>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#15161A] border border-slate-200 dark:border-[#2A2B30] text-[11px] text-slate-600 dark:text-[#A3A6B0]">
                <strong className="dark:text-[#F4F4F6]">النطاق المطبق:</strong> {buildActiveSheetPdfFilterSummary()}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-[#2A2B30]">
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => void handleExportActiveSheetPdf('print')}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] dark:border dark:border-[#2A2B30] text-slate-700 dark:text-[#F4F4F6] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => void handleExportActiveSheetPdf('share')}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 text-white border border-[#F5B301]/70 hover:bg-[#F5B301] hover:text-[#0B0D11] dark:bg-[#1A1E26] dark:text-[#F1F5F9] dark:border-[#F5B301]/55 dark:hover:bg-[#F5B301] dark:hover:text-[#0B0D11] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>مشاركة PDF</span>
              </button>
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => void handleExportActiveSheetPdf('download')}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
              >
                {isExportingPdf ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>جاري تجهيز PDF...</span>
                  </>
                ) : (
                  <>
                    <FileDown className="w-3.5 h-3.5" />
                    <span>تحميل ملف PDF</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Hidden PDF File Input for per-sheet SCAN upload */}
      <input
        ref={scanFileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={(e) => void handleScanPdfFileSelected(e)}
        className="hidden"
      />

      {/* SCAN PDF Preview Modal */}
      {scanPreviewTarget && scanPreviewBlobUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 dark:bg-black/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={handleCloseScanPreview}
        >
          <div
            className="w-full max-w-5xl h-[92dvh] sm:h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131417] border-t sm:border border-slate-200 dark:border-[#2A2B30] shadow-2xl overflow-hidden pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-[#2A2B30] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-[#1E2027] text-rose-600 dark:text-[#A3A6B0] dark:border dark:border-[#3F434F] flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-[#F4F4F6] truncate">
                    SCAN — {scanPreviewTarget.sheetName}
                  </h3>
                  <p dir="ltr" className="text-[11px] font-mono text-slate-500 dark:text-[#A3A6B0] truncate text-right">
                    {scanPreviewTarget.meta.fileName}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {canEdit && (
                  <>
                    <button
                      type="button"
                      disabled={uploadingScanSheetIndex === scanPreviewTarget.sheetIndex}
                      onClick={() =>
                        triggerScanPdfUpload(
                          scanPreviewTarget.sheetIndex,
                          scanPreviewTarget.sheetName
                        )
                      }
                      className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] dark:border dark:border-[#2A2B30] text-slate-700 dark:text-[#F4F4F6] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>استبدال</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleRemoveScanPdf(
                          scanPreviewTarget.sheetIndex,
                          scanPreviewTarget.sheetName
                        )
                      }
                      className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-50 hover:bg-rose-100 dark:bg-[#1E2027] dark:hover:bg-[#2C2F38] text-rose-700 dark:text-[#A3A6B0] dark:border dark:border-[#3F434F] flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleDownloadScanPdf}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-900 text-white border border-[#F5B301]/70 hover:bg-[#F5B301] hover:text-[#0B0D11] dark:bg-[#1A1E26] dark:text-[#F1F5F9] dark:border-[#F5B301]/55 dark:hover:bg-[#F5B301] dark:hover:text-[#0B0D11] flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleCloseScanPreview}
                  aria-label="إغلاق معاينة الـ SCAN"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-[#A3A6B0] dark:hover:text-[#F4F4F6] dark:hover:bg-[#1A1B1F] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 bg-slate-100 dark:bg-[#0B0C0E] min-h-0">
              <iframe
                src={scanPreviewBlobUrl}
                title={`SCAN ${scanPreviewTarget.sheetName}`}
                className="w-full h-full border-0"
              />
            </div>
          </div>
        </div>
      )}
      {/* Hidden PDF File Input for unified archive INCOMING SCAN upload */}
      <input
        ref={archiveScanInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={(e) => void handleArchiveScanFileSelected(e)}
        className="hidden"
      />

      {/* Shared Project Archive PDF Preview Modal (same modal as IN button in أرشيف المشروع) */}
      <ArchiveFilePreviewModal
        file={archivePreviewFile}
        onClose={() => setArchivePreviewFile(null)}
        onDownloadError={(msg) => setUploadError(msg)}
      />
    </div>
  );
};
