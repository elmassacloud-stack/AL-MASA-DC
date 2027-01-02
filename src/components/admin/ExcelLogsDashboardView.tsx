import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  BarChart3,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileDown,
  FileImage,
  FileQuestion,
  FileSpreadsheet,
  FileText,
  Filter,
  FlaskConical,
  FolderOpen,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Loader2,
  Mail,
  PackageCheck,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  UploadCloud,
  Wrench,
  X,
  XCircle
} from 'lucide-react';
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip
} from 'recharts';
import { Project, SharedExcelLogFile, UserProfile } from '../../types';
import { dataService } from '../../services/dataService';
import {
  canAccessTab,
  getAccessibleProjects,
  isArchivePilotProject,
  canExportPdf
} from '../../utils/accessControl';
import {
  ALL_LOG_ITEM_FILTER_CHILD_IDS,
  buildExcelLogsDashboardModel,
  buildStandaloneProjectsFromLogs,
  computeLogItemFilterCounts,
  ExcelLogNavigationIntent,
  formatRelativeDaysAr,
  formatShortArabicDate,
  isStandaloneLogProjectId,
  LogItemFilterGroup
} from '../../utils/excelLogAnalytics';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import {
  generateTabularSectionPdfBlob,
  TabularPdfSection,
  triggerPdfDownload
} from '../../utils/pdfReportExporter';
import { GlassKpiStage, GlassKpiCard } from '../common/GlassKpiCards';
import {
  ExcelLogActiveItemChips,
  ExcelLogItemFilterPopover
} from './ExcelLogItemFilter';

interface ExcelLogsDashboardViewProps {
  currentUser: UserProfile;
  projects: Project[];
  onOpenProjectExcelLog?: (intent: ExcelLogNavigationIntent) => void;
  onOpenUploadCenter?: () => void;
}

type ProjectSourceScope = 'all' | 'app' | 'standalone';
type BottleneckMode = 'rejected' | 'pending';
type CategoryFilterMode = 'all' | 'high' | 'pending' | 'rejected';

interface CategoryVisualMeta {
  color: string;
  badgeTextColor: string;
  Icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
}

const CATEGORY_VISUAL_META: Record<string, CategoryVisualMeta> = {
  IR: { color: '#0EA5E9', badgeTextColor: '#FFFFFF', Icon: ClipboardCheck },
  LETTER: { color: '#6366F1', badgeTextColor: '#FFFFFF', Icon: Mail },
  TS: { color: '#14B8A6', badgeTextColor: '#FFFFFF', Icon: FlaskConical },
  OTHER: { color: '#8B5CF6', badgeTextColor: '#FFFFFF', Icon: LayoutGrid },
  SD: { color: '#3B82F6', badgeTextColor: '#FFFFFF', Icon: FileImage },
  CPR: { color: '#F97316', badgeTextColor: '#FFFFFF', Icon: ClipboardList },
  MS: { color: '#10B981', badgeTextColor: '#FFFFFF', Icon: PackageCheck },
  MIR: { color: '#10B981', badgeTextColor: '#FFFFFF', Icon: PackageCheck },
  QS: { color: '#6366F1', badgeTextColor: '#FFFFFF', Icon: FileSpreadsheet },
  BOQ: { color: '#8B5CF6', badgeTextColor: '#FFFFFF', Icon: FileSpreadsheet },
  RFI: { color: '#F43F5E', badgeTextColor: '#FFFFFF', Icon: FileQuestion },
  SWI: { color: '#EC4899', badgeTextColor: '#FFFFFF', Icon: Wrench },
  NCR: { color: '#EF4444', badgeTextColor: '#FFFFFF', Icon: ShieldAlert },
  DS: { color: '#4F46E5', badgeTextColor: '#FFFFFF', Icon: LayoutTemplate },
  MOS: { color: '#0EA5E9', badgeTextColor: '#FFFFFF', Icon: FileText },
  RFP: { color: '#F97316', badgeTextColor: '#FFFFFF', Icon: FileText },
  AS: { color: '#3B82F6', badgeTextColor: '#FFFFFF', Icon: FileImage },
  MOM: { color: '#6366F1', badgeTextColor: '#FFFFFF', Icon: FileText }
};

function getCategoryVisualMeta(code: string): CategoryVisualMeta {
  return (
    CATEGORY_VISUAL_META[code.toUpperCase()] ?? {
      color: '#8B5CF6',
      badgeTextColor: '#FFFFFF',
      Icon: FileText
    }
  );
}

function formatArabicCount(count: number, singular: string, dual: string, plural: string): string {
  if (count === 1) return singular;
  if (count === 2) return dual;
  if (count >= 3 && count <= 10) return plural;
  return singular;
}

const HIDDEN_CATEGORY_CARD_CODES = new Set([
  'LETTER',
  'TS',
  'OTHER',
  'RFI',
  'BOQ',
  'RFP'
]);
const DEFAULT_STALE_DAYS_THRESHOLD = 7;

function getExcludedStorageKey(userId: string): string {
  return `dc_excel_logs_dashboard_excluded_${userId}`;
}

function loadExcludedIds(userId: string): Set<string> {
  try {
    const raw = localStorage.getItem(getExcludedStorageKey(userId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

function saveExcludedIds(userId: string, ids: Set<string>): void {
  try {
    localStorage.setItem(getExcludedStorageKey(userId), JSON.stringify(Array.from(ids)));
  } catch {
    // ignore storage errors
  }
}

interface SavedDashboardViewState {
  sourceScope: ProjectSourceScope;
  selectedItemIds: string[];
  expandedCategoryCode: string | null;
  categoryFilterMode: CategoryFilterMode;
  bottleneckMode: BottleneckMode;
}

const DASHBOARD_VIEW_STATE_CACHE = new Map<string, SavedDashboardViewState>();

function formatCardUpdatedAgoAr(iso?: string | null): string {
  if (!iso) return '—';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return formatShortArabicDate(iso);
  const diffMs = Date.now() - ts;
  if (diffMs < 0) return 'الآن';
  const diffMinutes = Math.floor(diffMs / 60000);
  if (diffMinutes < 2) return 'الآن';
  if (diffMinutes < 60) return `منذ ${diffMinutes} دقيقة`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours === 1) return 'منذ ساعة';
  if (diffHours === 2) return 'منذ ساعتين';
  if (diffHours <= 10) return `منذ ${diffHours} ساعات`;
  if (diffHours < 24) return `منذ ${diffHours} ساعة`;
  const diffDays = Math.floor(diffHours / 24);
  return formatRelativeDaysAr(diffDays);
}

export const ExcelLogsDashboardView: React.FC<ExcelLogsDashboardViewProps> = ({
  currentUser,
  projects,
  onOpenProjectExcelLog,
  onOpenUploadCenter
}) => {
  const allowPdfExport = canExportPdf(currentUser);
  const accessibleProjects = useMemo(
    () =>
      getAccessibleProjects(currentUser, projects).sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return a.name.localeCompare(b.name, 'ar');
      }),
    [currentUser, projects]
  );

  const accessibleProjectIds = useMemo(
    () => new Set(accessibleProjects.map((p) => p.id)),
    [accessibleProjects]
  );

  const canOpenProjectLog = Boolean(
    onOpenProjectExcelLog && canAccessTab(currentUser, 'excel-logs')
  );

  const canOpenUploadCenter = Boolean(
    onOpenUploadCenter && canAccessTab(currentUser, 'excel-logs-upload-center')
  );

  const [sharedLogs, setSharedLogs] = useState<SharedExcelLogFile[]>(() =>
    dataService.getSharedExcelLogs()
  );
  const [isLoadingCloud, setIsLoadingCloud] = useState<boolean>(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  // Restore per-user dashboard filter state when returning from Excel Log screen
  const savedViewState = DASHBOARD_VIEW_STATE_CACHE.get(currentUser.id);

  // Source scope filter (All vs App Projects vs Standalone Upload Center Projects)
  const [sourceScope, setSourceScope] = useState<ProjectSourceScope>(
    () => savedViewState?.sourceScope ?? 'all'
  );

  // Excluded projects filter (persisted per user)
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() =>
    loadExcludedIds(currentUser.id)
  );
  const [isExcludeMenuOpen, setIsExcludeMenuOpen] = useState<boolean>(false);
  const excludeMenuRef = useRef<HTMLDivElement | null>(null);

  // Quick Switcher ("فتح شيت لوج") popover state
  const [isQuickSwitchOpen, setIsQuickSwitchOpen] = useState<boolean>(false);
  const [quickSwitchSearch, setQuickSwitchSearch] = useState<string>('');
  const quickSwitchRef = useRef<HTMLDivElement | null>(null);

  // Hierarchical item / discipline filter (AND-combined with project scope)
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
    () => new Set(savedViewState?.selectedItemIds ?? [])
  );

  // Stale threshold for freshness & coverage alerts
  const [staleDaysThreshold] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('dc_excel_logs_stale_days'));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 60) return saved;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_STALE_DAYS_THRESHOLD;
  });

  // Interactive category drilldown, filter & bottleneck switch
  const [expandedCategoryCode, setExpandedCategoryCode] = useState<string | null>(
    () => savedViewState?.expandedCategoryCode ?? null
  );
  const [categoryFilterMode, setCategoryFilterMode] = useState<CategoryFilterMode>(
    () => savedViewState?.categoryFilterMode ?? 'all'
  );
  const [bottleneckMode, setBottleneckMode] = useState<BottleneckMode>(
    () => savedViewState?.bottleneckMode ?? 'rejected'
  );

  // Persist current dashboard view state in memory per user so "Back to Dashboard" restores it seamlessly
  useEffect(() => {
    DASHBOARD_VIEW_STATE_CACHE.set(currentUser.id, {
      sourceScope,
      selectedItemIds: Array.from(selectedItemIds),
      expandedCategoryCode,
      categoryFilterMode,
      bottleneckMode
    });
  }, [
    currentUser.id,
    sourceScope,
    selectedItemIds,
    expandedCategoryCode,
    categoryFilterMode,
    bottleneckMode
  ]);

  // Re-load user-specific excluded IDs when user changes
  useEffect(() => {
    setExcludedIds(loadExcludedIds(currentUser.id));
  }, [currentUser.id]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!isExcludeMenuOpen && !isQuickSwitchOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        isExcludeMenuOpen &&
        excludeMenuRef.current &&
        !excludeMenuRef.current.contains(event.target as Node)
      ) {
        setIsExcludeMenuOpen(false);
      }
      if (
        isQuickSwitchOpen &&
        quickSwitchRef.current &&
        !quickSwitchRef.current.contains(event.target as Node)
      ) {
        setIsQuickSwitchOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsExcludeMenuOpen(false);
        setIsQuickSwitchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExcludeMenuOpen, isQuickSwitchOpen]);

  // Keep synced with dataService updates
  useEffect(() => {
    const unsubscribe = dataService.subscribe(() => {
      setSharedLogs(dataService.getSharedExcelLogs());
    });
    return unsubscribe;
  }, []);

  const refreshFromCloud = useCallback(async () => {
    setIsLoadingCloud(true);
    setLoadError(null);
    try {
      const freshLogs = await dataService.fetchSharedExcelLogsFromFirestore();
      setSharedLogs(freshLogs);
    } catch {
      setLoadError('تعذر تحديث بيانات اللوجات من السحابة حالياً. يتم عرض آخر نسخة محفوظة.');
    } finally {
      setIsLoadingCloud(false);
      setHasLoadedOnce(true);
    }
  }, []);

  useEffect(() => {
    void refreshFromCloud();
  }, [refreshFromCloud, currentUser.id]);

  // Derive virtual projects for standalone logs uploaded via Upload Center (not in main app projects)
  const standaloneProjects = useMemo(
    () => buildStandaloneProjectsFromLogs(sharedLogs, accessibleProjectIds),
    [sharedLogs, accessibleProjectIds]
  );

  const dashboardProjects = useMemo(() => {
    if (sourceScope === 'app') return accessibleProjects;
    if (sourceScope === 'standalone') return standaloneProjects;
    return [...accessibleProjects, ...standaloneProjects];
  }, [accessibleProjects, standaloneProjects, sourceScope]);

  const dashboardProjectIds = useMemo(
    () => new Set(dashboardProjects.map((p) => p.id)),
    [dashboardProjects]
  );

  // Strictly scope logs to currently active dashboard projects (accessible app + standalone logs)
  const scopedLogs = useMemo(
    () => sharedLogs.filter((log) => dashboardProjectIds.has(log.projectId)),
    [sharedLogs, dashboardProjectIds]
  );

  // Clean excluded IDs against currently active dashboard projects
  const effectiveExcludedIds = useMemo(() => {
    const clean = new Set<string>();
    excludedIds.forEach((id) => {
      if (dashboardProjectIds.has(id)) clean.add(id);
    });
    return clean;
  }, [excludedIds, dashboardProjectIds]);

  const toggleProjectExcluded = (projectId: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      saveExcludedIds(currentUser.id, next);
      return next;
    });
  };

  const clearExcludedProjects = () => {
    const empty = new Set<string>();
    setExcludedIds(empty);
    saveExcludedIds(currentUser.id, empty);
  };

  const toggleAllProjectsIncluded = () => {
    const allIds = Array.from(dashboardProjectIds);
    const allCurrentlyIncluded = allIds.length > 0 && effectiveExcludedIds.size === 0;
    const next = allCurrentlyIncluded ? new Set<string>(allIds) : new Set<string>();
    setExcludedIds(next);
    saveExcludedIds(currentUser.id, next);
  };

  const pilotProject = useMemo(
    () => dashboardProjects.find((p) => isArchivePilotProject(p)) || null,
    [dashboardProjects]
  );

  const projectLookupMap = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of accessibleProjects) map.set(p.id, p);
    for (const p of standaloneProjects) map.set(p.id, p);
    return map;
  }, [accessibleProjects, standaloneProjects]);

  const canOpenRowAction = useCallback(
    (projectId: string, options?: { preferUploadCenter?: boolean }) => {
      if (options?.preferUploadCenter && isStandaloneLogProjectId(projectId)) {
        return canOpenUploadCenter;
      }
      return canOpenProjectLog || (isStandaloneLogProjectId(projectId) && canOpenUploadCenter);
    },
    [canOpenUploadCenter, canOpenProjectLog]
  );

  const handleOpenRowAction = useCallback(
    (
      projectId: string,
      context?: {
        sheetName?: string;
        statusFilter?: ExcelLogNavigationIntent['statusFilter'];
        categoryCode?: string;
        carryActiveItems?: boolean;
        sourceLabel?: string;
        preferUploadCenter?: boolean;
      }
    ) => {
      const isStandalone = isStandaloneLogProjectId(projectId);
      if (context?.preferUploadCenter && isStandalone) {
        onOpenUploadCenter?.();
        return;
      }
      if (!canOpenProjectLog) {
        if (isStandalone && canOpenUploadCenter) {
          onOpenUploadCenter?.();
        }
        return;
      }
      const proj = projectLookupMap.get(projectId);
      const carryItems =
        context?.carryActiveItems && selectedItemIds.size > 0
          ? Array.from(selectedItemIds)
          : undefined;
      onOpenProjectExcelLog?.({
        projectId,
        projectName: proj?.name,
        isStandalone,
        standaloneProject: isStandalone ? proj : undefined,
        sheetName: context?.sheetName,
        statusFilter: context?.statusFilter,
        categoryCode: context?.categoryCode,
        itemFilterIds: carryItems,
        sourceLabel: context?.sourceLabel,
        nonce: Date.now()
      });
    },
    [
      canOpenProjectLog,
      canOpenUploadCenter,
      onOpenProjectExcelLog,
      onOpenUploadCenter,
      projectLookupMap,
      selectedItemIds
    ]
  );

  const toggleItemChild = useCallback((childId: string) => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(childId)) {
        next.delete(childId);
      } else {
        next.add(childId);
      }
      return next;
    });
  }, []);

  const toggleItemParent = useCallback((group: LogItemFilterGroup) => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      const allChildrenChecked = group.children.every((c) => next.has(c.id));
      if (allChildrenChecked) {
        group.children.forEach((c) => next.delete(c.id));
      } else {
        group.children.forEach((c) => next.add(c.id));
      }
      return next;
    });
  }, []);

  const removeItemParent = useCallback((group: LogItemFilterGroup) => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      group.children.forEach((c) => next.delete(c.id));
      return next;
    });
  }, []);

  const selectAllItems = useCallback(() => {
    setSelectedItemIds(new Set(ALL_LOG_ITEM_FILTER_CHILD_IDS));
  }, []);

  const clearAllItems = useCallback(() => {
    setSelectedItemIds(new Set());
  }, []);

  const hasActiveItemFilter = selectedItemIds.size > 0;

  // Faceted record counts per parent & sub-item within active project scope
  const itemFilterCounts = useMemo(
    () => computeLogItemFilterCounts(dashboardProjects, scopedLogs, effectiveExcludedIds),
    [dashboardProjects, scopedLogs, effectiveExcludedIds]
  );

  const model = useMemo(
    () =>
      buildExcelLogsDashboardModel(
        dashboardProjects,
        scopedLogs,
        effectiveExcludedIds,
        staleDaysThreshold,
        selectedItemIds
      ),
    [dashboardProjects, scopedLogs, effectiveExcludedIds, staleDaysThreshold, selectedItemIds]
  );

  const { kpis, includedProjectRows, allProjectRows, categories, topRejectedSheets, topPendingSheets, staleOrMissingProjects } =
    model;

  // Quick Switcher filtered projects (sorted: projects with analyzed logs first)
  const quickSwitchProjects = useMemo(() => {
    const pq = prepareSmartSearchQuery(quickSwitchSearch);
    const ordered = [...allProjectRows].sort((a, b) => {
      if (a.hasLog !== b.hasLog) return a.hasLog ? -1 : 1;
      if (a.isStandalone !== b.isStandalone) return a.isStandalone ? 1 : -1;
      return a.project.name.localeCompare(b.project.name, 'ar');
    });
    if (!pq.norm) return ordered;
    return ordered.filter((row) =>
      matchesSmartSearch(pq, [row.project.name, row.project.code, row.latestLog?.fileName])
    );
  }, [allProjectRows, quickSwitchSearch]);

  // Per-project donut cards data for projects with analyzed logs
  const chartData = useMemo(
    () =>
      includedProjectRows
        .filter((row) => row.hasSummary && row.totalRows > 0)
        .slice(0, 12)
        .map((row) => {
          const preciseRate = Number(
            ((row.approvedCount / Math.max(1, row.totalRows)) * 100).toFixed(1)
          );
          return {
            projectId: row.project.id,
            fullName: row.project.name,
            updatedAtIso: row.updatedAtIso,
            approved: row.approvedCount,
            pending: row.pendingCount,
            rejected: row.rejectedCount,
            hold: row.holdCount,
            total: row.totalRows,
            approvalRate: row.approvalRate,
            approvalRatePrecise: preciseRate
          };
        }),
    [includedProjectRows]
  );

  const handleExportPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const sections: TabularPdfSection[] = [
        {
          title: `مقارنة أداء شيتات اللوج حسب المشروع (${includedProjectRows.length} مشروع)`,
          columns: [
            { header: 'م', width: '4%', align: 'center' },
            { header: 'المشروع / الموقع', width: '24%' },
            { header: 'ملف اللوج وآخر تحديث', width: '22%' },
            { header: 'الشيتات', width: '7%', align: 'center' },
            { header: 'الإجمالي', width: '9%', align: 'center' },
            { header: 'معتمد (A+B)', width: '10%', align: 'center' },
            { header: 'مراجعة (W)', width: '8%', align: 'center' },
            { header: 'مرفوض (C+D)', width: '8%', align: 'center' },
            { header: 'نسبة الاعتماد', width: '8%', align: 'center' }
          ],
          rows: includedProjectRows.map((row, idx) => [
            { text: String(idx + 1), mono: true, tone: 'slate' },
            {
              text: row.project.name,
              bold: true,
              subtext: row.isStandalone
                ? row.project.code
                  ? `${row.project.code} · لوج مستقل`
                  : 'لوج مستقل'
                : row.project.code || undefined
            },
            row.latestLog
              ? {
                  text: row.latestLog.fileName,
                  subtext: `${formatShortArabicDate(row.updatedAtIso)} · ${row.latestLog.uploaderName || 'مستخدم'}${row.isStale ? ' (متأخر التحديث)' : ''}`
                }
              : {
                  text: 'لا يوجد شيت لوج مرفوع',
                  tone: 'rose'
                },
            { text: row.hasSummary ? String(row.sheetsCount) : '—', mono: true },
            { text: row.hasSummary ? row.totalRows.toLocaleString('en-US') : '—', mono: true, bold: true },
            {
              text: row.hasSummary ? row.approvedCount.toLocaleString('en-US') : '—',
              mono: true,
              bold: true,
              tone: 'emerald'
            },
            {
              text: row.hasSummary ? row.pendingCount.toLocaleString('en-US') : '—',
              mono: true,
              tone: row.pendingCount > 0 ? 'amber' : 'slate'
            },
            {
              text: row.hasSummary ? row.rejectedCount.toLocaleString('en-US') : '—',
              mono: true,
              tone: row.rejectedCount > 0 ? 'rose' : 'slate'
            },
            row.hasSummary
              ? {
                  text: `${row.approvalRate}%`,
                  mono: true,
                  bold: true,
                  tone: row.approvalRate >= 75 ? 'emerald' : row.approvalRate >= 45 ? 'amber' : 'rose'
                }
              : { text: '—', tone: 'slate' }
          ])
        }
      ];

      if (categories.length > 0) {
        sections.push({
          title: `التحليل المجمّع حسب نوع المستند / الشيت (${categories.length} تصنيف)`,
          columns: [
            { header: 'التصنيف', width: '28%' },
            { header: 'المشاريع', width: '9%', align: 'center' },
            { header: 'الشيتات', width: '9%', align: 'center' },
            { header: 'الإجمالي', width: '11%', align: 'center' },
            { header: 'معتمد (A+B)', width: '11%', align: 'center' },
            { header: 'قيد المراجعة (W)', width: '11%', align: 'center' },
            { header: 'مرفوض (C+D)', width: '11%', align: 'center' },
            { header: 'نسبة الاعتماد', width: '10%', align: 'center' }
          ],
          rows: categories.map((cat) => [
            { text: cat.labelAr, bold: true },
            { text: String(cat.projectsCount), mono: true },
            { text: String(cat.sheetsCount), mono: true },
            { text: cat.totalRows.toLocaleString('en-US'), mono: true, bold: true },
            { text: cat.approvedCount.toLocaleString('en-US'), mono: true, tone: 'emerald' },
            { text: cat.pendingCount.toLocaleString('en-US'), mono: true, tone: 'amber' },
            { text: cat.rejectedCount.toLocaleString('en-US'), mono: true, tone: 'rose' },
            {
              text: `${cat.approvalRate}%`,
              mono: true,
              bold: true,
              tone: cat.approvalRate >= 75 ? 'emerald' : cat.approvalRate >= 45 ? 'amber' : 'rose'
            }
          ])
        });
      }

      if (topRejectedSheets.length > 0) {
        sections.push({
          title: 'أعلى الشيتات في عدد البنود المرفوضة وإعادة التقديم (C + D)',
          columns: [
            { header: 'المشروع', width: '28%' },
            { header: 'الشيت', width: '24%' },
            { header: 'آخر كود', width: '16%', align: 'center' },
            { header: 'الإجمالي', width: '10%', align: 'center' },
            { header: 'مرفوض (C+D)', width: '11%', align: 'center' },
            { header: 'نسبة الاعتماد', width: '11%', align: 'center' }
          ],
          rows: topRejectedSheets.map((item) => [
            { text: item.projectName, bold: true },
            { text: item.sheetName, subtext: item.categoryLabelAr },
            { text: item.lastCode || '—', ltr: true, mono: true },
            { text: item.totalRows.toLocaleString('en-US'), mono: true },
            { text: item.rejectedCount.toLocaleString('en-US'), mono: true, bold: true, tone: 'rose' },
            { text: `${item.approvalRate}%`, mono: true }
          ])
        });
      }

      if (staleOrMissingProjects.length > 0) {
        sections.push({
          title: `تنبيهات حداثة اللوجات والتغطية (${staleOrMissingProjects.length} مشروع)`,
          columns: [
            { header: 'المشروع', width: '34%' },
            { header: 'الحالة', width: '24%', align: 'center' },
            { header: 'آخر تحديث', width: '20%', align: 'center' },
            { header: 'آخر رافع للملف', width: '22%' }
          ],
          rows: staleOrMissingProjects.map((row) => [
            { text: row.project.name, bold: true, subtext: row.project.code || undefined },
            !row.hasLog
              ? { text: '', badge: { label: 'بدون شيت لوج', tone: 'rose' } }
              : !row.hasSummary
                ? { text: '', badge: { label: 'بحاجة لفتح اللوج للتحليل', tone: 'amber' } }
                : {
                    text: '',
                    badge: {
                      label: `لم يُحدّث ${formatRelativeDaysAr(row.daysSinceUpdate)}`,
                      tone: 'amber'
                    }
                  },
            { text: formatShortArabicDate(row.updatedAtIso), mono: true },
            { text: row.latestLog?.uploaderName || '—' }
          ])
        });
      }

      const result = await generateTabularSectionPdfBlob({
        title: 'التقرير التنفيذي المجمّع — لوحة تحليل اللوجات',
        subtitle:
          kpis.excludedProjectsCount > 0
            ? `تحليل موحّد لعدد ${kpis.totalProjects} مشروع (مع استبعاد ${kpis.excludedProjectsCount} مشروع من المؤشرات)`
            : `تحليل موحّد لجميع المشاريع المصرح بها (${kpis.totalProjects} مشروع)`,
        meta: [
          { label: 'المستخدم', value: currentUser.displayName || currentUser.email },
          { label: 'تغطية اللوجات', value: `${kpis.projectsWithLog} من ${kpis.totalProjects} مشروع (${kpis.coverageRate}%)` },
          { label: 'إجمالي الشيتات المحلّلة', value: String(kpis.totalSheets) },
          ...(hasActiveItemFilter
            ? [{ label: 'فلتر البنود النشط', value: `${selectedItemIds.size} بند محدد` }]
            : [])
        ],
        kpis: [
          {
            label: 'إجمالي البنود (آخر Rev)',
            value: kpis.totalRows.toLocaleString('en-US'),
            subtext:
              kpis.totalSupersededRevisions > 0
                ? `${kpis.totalSupersededRevisions.toLocaleString('en-US')} مراجعة سابقة مُلغاة`
                : `${kpis.totalSheets} شيت داخلي`,
            tone: 'blue'
          },
          {
            label: 'نسبة الاعتماد (A + B)',
            value: `${kpis.approvalRate}%`,
            subtext: `${kpis.approvedCount.toLocaleString('en-US')} بند معتمد`,
            tone: 'emerald'
          },
          {
            label: 'قيد المراجعة (W)',
            value: kpis.pendingCount.toLocaleString('en-US'),
            subtext: `${kpis.pendingRate}% من الإجمالي`,
            tone: 'amber'
          },
          {
            label: 'مرفوض / إعادة تقديم (C + D)',
            value: kpis.rejectedCount.toLocaleString('en-US'),
            subtext: `${kpis.rejectedRate}% · معلّق (H): ${kpis.holdCount}`,
            tone: 'rose'
          }
        ],
        sections,
        fileName: `Excel_Logs_Executive_Dashboard_${new Date().toISOString().slice(0, 10)}.pdf`,
        landscape: true
      });

      triggerPdfDownload(result.blob, result.fileName);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const activeBottlenecks =
    bottleneckMode === 'rejected' ? topRejectedSheets : topPendingSheets;

  const isInitialSkeleton = isLoadingCloud && !hasLoadedOnce && scopedLogs.length === 0;

  return (
    <div className="w-full space-y-2.5 sm:space-y-5 bg-[#F8FAFC] dark:bg-transparent p-1 sm:p-5 dark:p-0 rounded-2xl text-[#0F172A] dark:text-[#F4F4F6]">
      {/* Top Executive Toolbar */}
      <div className="bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2F3037] dark:border-r-4 dark:border-r-[#4A4E5C] shadow-sm dark:shadow-none rounded-xl sm:rounded-2xl p-2.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 sm:gap-4">
          <div className="flex items-center sm:items-start gap-2 sm:gap-3 min-w-0">
            <div className="w-6 h-6 sm:w-10 sm:h-10 rounded-md sm:rounded-lg bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] flex items-center justify-center shrink-0 sm:mt-0.5">
              <BarChart3 className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[12.5px] sm:text-xl font-extrabold text-[#0F172A] dark:text-[#F4F4F6] tracking-tight leading-tight">
                لوحة تحليل اللوجات
              </h1>
              <p className="text-[10px] sm:text-sm text-[#64748B] dark:text-[#A3A6B0] mt-0.5 leading-tight sm:leading-snug truncate sm:whitespace-normal">
                <span className="hidden sm:inline">رؤية تنفيذية موحّدة لشيتات اللوج المرفوعة عبر </span>
                <span className="font-mono font-bold text-[#0F172A] dark:text-[#F4F4F6] tabular-nums">
                  {kpis.totalProjects}
                </span>{' '}
                <span>مشروع</span>
                {standaloneProjects.length > 0 && sourceScope === 'all' && (
                  <span className="text-[#1D4ED8] dark:text-[#D6D8DE] font-semibold">
                    {' '}
                    (<span className="font-mono tabular-nums">{standaloneProjects.length}</span> مستقل)
                  </span>
                )}
                {kpis.excludedProjectsCount > 0 && (
                  <span className="text-[#1D4ED8] dark:text-[#D6D8DE] font-semibold">
                    {' '}
                    (<span className="hidden sm:inline">تم </span>استبعاد{' '}
                    <span className="font-mono tabular-nums">{kpis.excludedProjectsCount}</span>
                    <span className="hidden sm:inline"> مؤقتاً</span>)
                  </span>
                )}
                {kpis.latestUpdateIso && (
                  <span className="text-[#64748B] dark:text-[#A3A6B0]">
                    {' '}
                    · <span className="hidden sm:inline">آخر تحديث سحابي: </span>
                    <span className="font-mono tabular-nums">
                      {formatShortArabicDate(kpis.latestUpdateIso)}
                    </span>
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full lg:w-auto shrink-0">
            {/* Exclude Projects Popover Control */}
            <div className="relative min-w-0" ref={excludeMenuRef}>
              <button
                type="button"
                onClick={() => setIsExcludeMenuOpen((prev) => !prev)}
                className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-lg border text-[11px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  kpis.excludedProjectsCount > 0
                    ? 'bg-[#EFF6FF] dark:bg-[#1E2027] border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE]'
                    : 'bg-white dark:bg-[#1A1B1F] border-[#E2E8F0] dark:border-[#2A2B30] text-[#475569] dark:text-[#F4F4F6] hover:bg-[#EFF6FF] dark:hover:bg-[#222329] hover:border-[#BFDBFE] dark:hover:border-[#34353D] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">نطاق المشاريع</span>
                {kpis.excludedProjectsCount > 0 && (
                  <span
                    dir="ltr"
                    className="font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#BFDBFE] dark:bg-[#1E2027] text-[#1D4ED8] dark:text-[#D6D8DE] text-[9.5px] sm:text-[10px] leading-none"
                  >
                    -{kpis.excludedProjectsCount}
                  </span>
                )}
              </button>

              {isExcludeMenuOpen && (
                <div className="fixed inset-x-3 top-20 sm:inset-auto sm:absolute sm:left-0 sm:top-full sm:mt-2 sm:w-80 z-40 bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] rounded-xl shadow-xl dark:shadow-black/60 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0] dark:border-[#2A2B30]">
                    <span className="text-xs font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                      المشاريع الداخلة في التحليل
                    </span>
                    <button
                      type="button"
                      onClick={toggleAllProjectsIncluded}
                      className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] hover:underline cursor-pointer"
                    >
                      {kpis.excludedProjectsCount === 0 ? 'إلغاء الكل' : 'تحديد الكل'}
                    </button>
                  </div>

                  {pilotProject && (
                    <button
                      type="button"
                      onClick={() => toggleProjectExcluded(pilotProject.id)}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#EFF6FF] dark:bg-[#1E2027] hover:bg-[#DBEAFE] dark:hover:bg-[#2C2F38] border border-[#BFDBFE] dark:border-[#3F434F] text-xs font-bold text-[#1D4ED8] dark:text-[#D6D8DE] cursor-pointer"
                    >
                      <span>
                        {effectiveExcludedIds.has(pilotProject.id)
                          ? `إعادة تضمين مشروع «${pilotProject.name}»`
                          : `استبعاد المشروع التجريبي «${pilotProject.name}»`}
                      </span>
                      <span className="text-[10px] font-mono text-[#1D4ED8] dark:text-[#D6D8DE]">
                        {effectiveExcludedIds.has(pilotProject.id) ? 'مُستبعد' : 'مُضمّن'}
                      </span>
                    </button>
                  )}

                  <div className="max-h-56 overflow-y-auto space-y-1 pl-1">
                    {allProjectRows.length > 0 && (() => {
                      const allIncluded = kpis.excludedProjectsCount === 0;
                      const someIncluded =
                        kpis.excludedProjectsCount > 0 &&
                        kpis.excludedProjectsCount < allProjectRows.length;
                      return (
                        <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1B1F] hover:bg-[#EFF6FF] dark:hover:bg-[#222329] border border-[#E2E8F0] dark:border-[#2A2B30] cursor-pointer text-xs font-extrabold">
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={allIncluded}
                              ref={(el) => {
                                if (el) el.indeterminate = someIncluded;
                              }}
                              onChange={toggleAllProjectsIncluded}
                              className="w-3.5 h-3.5 rounded border-[#CBD5E1] dark:border-[#34353D] text-[#2563EB] dark:text-[#D6D8DE] accent-[#2563EB] dark:accent-[#D6D8DE] focus:ring-[#2563EB] dark:focus:ring-[#555A69]/40 cursor-pointer shrink-0"
                            />
                            <span className="truncate text-[#0F172A] dark:text-[#F4F4F6]">
                              {allIncluded ? 'إلغاء الكل' : 'تحديد الكل'}
                            </span>
                          </div>
                          <span className="text-[10.5px] font-mono tabular-nums text-[#64748B] dark:text-[#A3A6B0] shrink-0">
                            {allProjectRows.length - kpis.excludedProjectsCount}/{allProjectRows.length}
                          </span>
                        </label>
                      );
                    })()}
                    {allProjectRows.map((row) => {
                      const included = !row.isExcluded;
                      return (
                        <label
                          key={row.project.id}
                          className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[#EFF6FF] dark:hover:bg-[#1A1B1F] cursor-pointer text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={included}
                              onChange={() => toggleProjectExcluded(row.project.id)}
                              className="w-3.5 h-3.5 rounded border-[#CBD5E1] dark:border-[#34353D] text-[#2563EB] dark:text-[#D6D8DE] accent-[#2563EB] dark:accent-[#D6D8DE] focus:ring-[#2563EB] dark:focus:ring-[#555A69]/40 cursor-pointer shrink-0"
                            />
                            <span className="truncate font-semibold text-[#0F172A] dark:text-[#F4F4F6]">
                              {row.project.name}
                            </span>
                            {row.isStandalone && (
                              <span className="px-1.5 py-0.2 rounded bg-[#EFF6FF] dark:bg-[#1E2027] text-[#1D4ED8] dark:text-[#D6D8DE] text-[9.5px] font-bold shrink-0">
                                مستقل
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#A3A6B0] shrink-0">
                            {row.hasSummary ? row.totalRows.toLocaleString('en-US') : '—'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Hierarchical Item / Discipline Filter Popover */}
            <ExcelLogItemFilterPopover
              selectedItemIds={selectedItemIds}
              counts={itemFilterCounts}
              onToggleChild={toggleItemChild}
              onToggleParent={toggleItemParent}
              onSelectAll={selectAllItems}
              onClearAll={clearAllItems}
            />

            {/* Quick Switcher: Open any project's Excel Log in 1 click */}
            {canOpenProjectLog && allProjectRows.length > 0 && (
              <div className="relative min-w-0" ref={quickSwitchRef}>
                <button
                  type="button"
                  onClick={() => {
                    setIsQuickSwitchOpen((prev) => !prev);
                    setIsExcludeMenuOpen(false);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-lg border text-[11px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    isQuickSwitchOpen
                      ? 'bg-[#EFF6FF] dark:bg-[#24262D] border-[#2563EB] dark:border-[#555A69] text-[#1D4ED8] dark:text-[#F8F9FA]'
                      : 'bg-white dark:bg-[#1A1B1F] border-[#E2E8F0] dark:border-[#2A2B30] text-[#0F172A] dark:text-[#F4F4F6] hover:bg-[#EFF6FF] dark:hover:bg-[#222329] hover:border-[#BFDBFE] dark:hover:border-[#3F434F] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA]'
                  }`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#F5B301] shrink-0" />
                  <span>فتح شيت لوج</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform shrink-0 ${
                      isQuickSwitchOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isQuickSwitchOpen && (
                  <div className="fixed inset-x-3 top-20 sm:inset-auto sm:absolute sm:left-0 sm:top-full sm:mt-2 sm:w-80 z-40 bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] rounded-xl shadow-xl dark:shadow-black/60 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0] dark:border-[#2A2B30]">
                      <span className="text-xs font-extrabold text-[#0F172A] dark:text-[#F4F4F6] flex items-center gap-1.5">
                        <FileSpreadsheet className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#F5B301]" />
                        <span>انتقال سريع إلى شيت اللوج</span>
                      </span>
                      <span className="text-[10.5px] font-mono tabular-nums text-[#64748B] dark:text-[#A3A6B0]">
                        {quickSwitchProjects.length} مشروع
                      </span>
                    </div>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#94A3B8] dark:text-[#7A7D87] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={quickSwitchSearch}
                        onChange={(e) => setQuickSwitchSearch(e.target.value)}
                        placeholder="بحث باسم المشروع أو ملف اللوج..."
                        autoFocus
                        className="w-full h-8 pr-8 pl-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] text-xs text-[#0F172A] dark:text-[#F4F4F6] placeholder:text-[#94A3B8] dark:placeholder:text-[#7A7D87] outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40"
                      />
                    </div>

                    <div className="max-h-64 overflow-y-auto space-y-1 pl-0.5">
                      {quickSwitchProjects.length === 0 ? (
                        <div className="py-5 text-center text-xs text-[#64748B] dark:text-[#A3A6B0]">
                          لا توجد مشاريع مطابقة للبحث.
                        </div>
                      ) : (
                        quickSwitchProjects.map((row) => (
                          <button
                            key={`qs-${row.project.id}`}
                            type="button"
                            onClick={() => {
                              setIsQuickSwitchOpen(false);
                              setQuickSwitchSearch('');
                              handleOpenRowAction(row.project.id, {
                                carryActiveItems: hasActiveItemFilter,
                                sourceLabel: hasActiveItemFilter
                                  ? 'الانتقال السريع (مع فلتر البنود النشط)'
                                  : 'الانتقال السريع من لوحة تحليل اللوجات'
                              });
                            }}
                            className="w-full text-right flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg hover:bg-[#EFF6FF] dark:hover:bg-[#1E2027] border border-transparent hover:border-[#BFDBFE] dark:hover:border-[#34353D] transition-colors cursor-pointer group"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6] group-hover:text-[#1D4ED8] dark:group-hover:text-[#F8F9FA] truncate">
                                  {row.project.name}
                                </span>
                                {row.isStandalone && (
                                  <span className="px-1.5 py-0.2 rounded bg-[#EFF6FF] dark:bg-[#24262D] text-[#1D4ED8] dark:text-[#D6D8DE] text-[9.5px] font-bold shrink-0">
                                    مستقل
                                  </span>
                                )}
                              </div>
                              <div className="text-[10.5px] text-[#64748B] dark:text-[#A3A6B0] truncate mt-0.5">
                                {row.hasSummary
                                  ? `${row.sheetsCount} شيت · ${row.totalRows.toLocaleString('en-US')} بند · اعتماد ${row.approvalRate}%`
                                  : row.hasLog
                                    ? row.latestLog?.fileName || 'ملف لوج مرفوع'
                                    : 'لا يوجد شيت لوج مرفوع'}
                              </div>
                            </div>
                            <ArrowUpLeft className="w-3.5 h-3.5 text-[#94A3B8] dark:text-[#7A7D87] group-hover:text-[#2563EB] dark:group-hover:text-[#F5B301] shrink-0 transition-colors" />
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {canOpenUploadCenter && (
              <button
                type="button"
                onClick={() => onOpenUploadCenter?.()}
                className="inline-flex items-center justify-center gap-1.5 h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-[#BFDBFE] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027] hover:bg-[#DBEAFE] dark:hover:bg-[#2C2F38] text-[#1D4ED8] dark:text-[#D6D8DE] text-[11px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span>مركز الرفع</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void refreshFromCloud()}
              disabled={isLoadingCloud}
              className="inline-flex items-center justify-center gap-1.5 h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-[#E2E8F0] dark:border-[#2A2B30] bg-white dark:bg-[#1A1B1F] hover:bg-[#EFF6FF] dark:hover:bg-[#222329] hover:border-[#BFDBFE] dark:hover:border-[#34353D] text-[#475569] dark:text-[#F4F4F6] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] text-[11px] sm:text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingCloud ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>

            {allowPdfExport && (
              <button
                type="button"
                onClick={() => void handleExportPdf()}
                disabled={isExportingPdf || includedProjectRows.length === 0}
                className="inline-flex items-center justify-center gap-1.5 h-8.5 sm:h-9 px-3 sm:px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-[11px] sm:text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shadow-sm dark:shadow-none"
              >
                {isExportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                <span>{isExportingPdf ? 'جاري التجهيز...' : 'تصدير PDF'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Source Scope Switcher (visible when standalone logs exist) */}
        {standaloneProjects.length > 0 && (
          <div className="mt-2.5 pt-2.5 border-t border-[#F1F5F9] dark:border-[#222329] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#64748B] dark:text-[#A3A6B0]">
              مصدر البيانات المعروضة:
            </span>
            <div className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex items-center p-0.5 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] gap-0.5">
              {(
                [
                  {
                    id: 'all',
                    label: `الكل (${accessibleProjects.length + standaloneProjects.length})`
                  },
                  {
                    id: 'app',
                    label: `التطبيق (${accessibleProjects.length})`,
                    desktopLabel: `مشاريع التطبيق (${accessibleProjects.length})`
                  },
                  {
                    id: 'standalone',
                    label: `مستقلة (${standaloneProjects.length})`,
                    desktopLabel: `لوجات مستقلة (${standaloneProjects.length})`
                  }
                ] as Array<{ id: 'all' | 'app' | 'standalone'; label: string; desktopLabel?: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSourceScope(opt.id)}
                  className={`min-h-[30px] sm:min-h-0 px-2 sm:px-2.5 py-1 rounded-md text-[10.5px] sm:text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap text-center ${
                    sourceScope === opt.id
                      ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA]'
                      : 'text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                  }`}
                >
                  <span className="sm:hidden">{opt.label}</span>
                  <span className="hidden sm:inline">{opt.desktopLabel || opt.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {loadError && (
          <div className="mt-3 flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F5F3FF] dark:bg-[#1E2027] border border-[#DDD6FE] dark:border-[#3F434F] text-xs font-semibold text-[#6D28D9] dark:text-[#E8E9ED]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#8B5CF6] dark:text-[#D6D8DE]" />
              <span>{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => setLoadError(null)}
              className="p-0.5 hover:opacity-75 cursor-pointer"
              aria-label="إغلاق التنبيه"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Removable Active Item Filter Chips */}
      <ExcelLogActiveItemChips
        selectedItemIds={selectedItemIds}
        counts={itemFilterCounts}
        onRemoveParent={removeItemParent}
        onRemoveChild={toggleItemChild}
        onClearAll={clearAllItems}
      />

      {/* Empty State: No Accessible Projects and No Standalone Logs */}
      {accessibleProjects.length === 0 && standaloneProjects.length === 0 ? (
        <div className="bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none rounded-xl p-10 text-center space-y-3">
          <Building2 className="w-10 h-10 text-[#CBD5E1] dark:text-[#52545C] mx-auto" />
          <div>
            <h2 className="text-base font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
              لا توجد مشاريع أو شيتات لوج مرفوعة حالياً
            </h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-[#A3A6B0] mt-1 max-w-md mx-auto">
              يمكنك إضافة أي مشروع مستقل ورفع شيت الإكسل الخاص به من مركز رفع اللوجات ليتم تحليله وعرضه هنا تلقائياً.
            </p>
          </div>
          {canOpenUploadCenter && (
            <button
              type="button"
              onClick={() => onOpenUploadCenter?.()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-xs font-extrabold cursor-pointer transition-colors"
            >
              <UploadCloud className="w-4 h-4" />
              <span>الانتقال إلى مركز رفع اللوجات</span>
            </button>
          )}
        </div>
      ) : isInitialSkeleton ? (
        /* Loading Skeleton matching final KPI + panel geometry */
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-36 rounded-2xl bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none p-4 animate-pulse"
              >
                <div className="h-3 w-24 bg-[#E2E8F0] dark:bg-[#2A2B30] rounded mb-4" />
                <div className="h-7 w-20 bg-[#E2E8F0] dark:bg-[#2A2B30] rounded mb-2" />
                <div className="h-2.5 w-32 bg-[#F1F5F9] dark:bg-[#1A1B1F] rounded" />
              </div>
            ))}
          </div>
          <div className="h-72 rounded-xl bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none animate-pulse" />
        </div>
      ) : (
        <>
          {/* 5-Metric Executive KPI Strip — Unified Frosted Obsidian Glass in Dark Mode */}
          <GlassKpiStage columns={5} ariaLabel="ملخص مؤشرات اللوجات">
            {/* KPI 1: Total Submittals */}
            <GlassKpiCard
              title="إجمالي البنود (آخر Rev)"
              value={kpis.totalRows.toLocaleString('en-US')}
              largeNumber
              darkValueColor="cyan"
              calmGrayNote
              note={`${kpis.totalSheets} شيت داخلي${
                kpis.totalSupersededRevisions > 0
                  ? ` · ${kpis.totalSupersededRevisions.toLocaleString('en-US')} Rev قديم`
                  : ''
              }`}
              icon={<Layers className="w-[18px] h-[18px]" />}
              tint="blue"
            />

            {/* KPI 2: Approval Rate */}
            <GlassKpiCard
              title="نسبة الاعتماد (A + B)"
              value={`${kpis.approvalRate}%`}
              largeNumber
              darkValueColor="emerald"
              note={`${kpis.approvedCount.toLocaleString('en-US')} بند معتمد (A: ${kpis.statusCounts.A.toLocaleString('en-US')} · B: ${kpis.statusCounts.B.toLocaleString('en-US')})`}
              icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
              tint="teal"
            />

            {/* KPI 3: Pending (W) */}
            <GlassKpiCard
              title="قيد المراجعة (W)"
              value={kpis.pendingCount.toLocaleString('en-US')}
              largeNumber
              darkValueColor="amber"
              note={`يمثل ${kpis.pendingRate}% من إجمالي البنود`}
              icon={<Clock className="w-[18px] h-[18px]" />}
              tint="amber"
            />

            {/* KPI 4: Rejected (C + D) */}
            <GlassKpiCard
              title="مرفوض / إعادة تقديم (C+D)"
              value={kpis.rejectedCount.toLocaleString('en-US')}
              largeNumber
              tintedNumber
              darkValueColor="red"
              note={`${kpis.rejectedRate}% · معلّق (H): ${kpis.holdCount.toLocaleString('en-US')}`}
              icon={<XCircle className="w-[18px] h-[18px]" />}
              tint="red"
            />

            {/* KPI 5: Log Coverage */}
            <GlassKpiCard
              title="تغطية المشاريع باللوجات"
              value={kpis.projectsWithLog}
              unit={`/ ${kpis.totalProjects}`}
              isFraction
              largeNumber
              darkValueColor="sky"
              spanTwoTablet
              calmGrayNote
              headerAction={
                <span className="font-mono tabular-nums text-[10.5px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] px-1.5 py-0.5 rounded-md shrink-0">
                  {kpis.coverageRate}%
                </span>
              }
              note={
                hasActiveItemFilter
                  ? kpis.projectsWithoutLog > 0
                    ? `${kpis.projectsWithoutLog} بدون تطابق للبنود المختارة`
                    : 'كافة المشاريع تحتوي البنود المختارة'
                  : `${
                      kpis.projectsWithoutLog > 0
                        ? `${kpis.projectsWithoutLog} بدون لوج`
                        : 'تغطية مكتملة'
                    }${kpis.staleProjectsCount > 0 ? ` · ${kpis.staleProjectsCount} متأخر التحديث` : ''}`
              }
              icon={<FileSpreadsheet className="w-[18px] h-[18px]" />}
              tint="pink"
            />
          </GlassKpiStage>

          {/* Per-Project Donut Summary Cards Grid */}
          {chartData.length > 0 && (
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {chartData.map((item) => {
                const knownSum = item.approved + item.pending + item.rejected + item.hold;
                const otherCount = Math.max(0, item.total - knownSum);
                const slices = [
                  { name: 'معتمد (A+B)', value: item.approved, color: '#10B981' },
                  { name: 'مراجعة (W)', value: item.pending, color: '#F59E0B' },
                  { name: 'مرفوض (C+D)', value: item.rejected, color: '#FF0000' },
                  { name: 'معلّق (H)', value: item.hold, color: '#38BDF8' },
                  ...(otherCount > 0
                    ? [{ name: 'أخرى', value: otherCount, color: '#64748B' }]
                    : [])
                ].filter((s) => s.value > 0);

                const canOpen = canOpenRowAction(item.projectId);
                const rateBadgeTone =
                  item.approvalRatePrecise >= 75
                    ? 'bg-[#10B981]/12 text-[#10B981] border-[#10B981]/35 dark:bg-[#10B981]/15 dark:text-[#10B981] dark:border-[#10B981]/40'
                    : item.approvalRatePrecise >= 45
                      ? 'bg-[#F59E0B]/12 text-[#F59E0B] border-[#F59E0B]/35 dark:bg-[#F59E0B]/15 dark:text-[#F59E0B] dark:border-[#F59E0B]/40'
                      : 'bg-[#FF0000]/12 text-[#FF0000] border-[#FF0000]/35 dark:bg-[#FF0000]/15 dark:text-[#FF0000] dark:border-[#FF0000]/40';

                const legendStats = [
                  { label: 'معتمد', value: item.approved, color: '#10B981' },
                  { label: 'مراجعة', value: item.pending, color: '#F59E0B' },
                  { label: 'مرفوض', value: item.rejected, color: '#FF0000' },
                  { label: 'معلّق', value: item.hold, color: '#38BDF8' }
                ];

                return (
                  <article
                    key={`donut-card-${item.projectId}`}
                    onClick={
                      canOpen
                        ? () =>
                            handleOpenRowAction(item.projectId, {
                              carryActiveItems: hasActiveItemFilter,
                              sourceLabel: hasActiveItemFilter
                                ? `بطاقة المشروع · مع فلتر البنود النشط`
                                : `بطاقة المشروع (${item.fullName})`
                            })
                        : undefined
                    }
                    className={`bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] shadow-xs dark:shadow-none rounded-2xl p-5 flex flex-col justify-between transition-all ${
                      canOpen
                        ? 'cursor-pointer hover:border-blue-300 dark:hover:border-[#3F434F] hover:shadow-sm dark:hover:shadow-none'
                        : ''
                    }`}
                  >
                    {/* Top Row: Project Name + Last Updated + Approval Rate Badge */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h3
                          className="text-[15px] font-extrabold text-[#0F172A] dark:text-[#F8F9FA] truncate leading-snug"
                          title={item.fullName}
                        >
                          {item.fullName}
                        </h3>
                        <p className="text-xs font-medium text-[#64748B] dark:text-[#9699A4] mt-1">
                          تحديث: {formatCardUpdatedAgoAr(item.updatedAtIso)}
                        </p>
                      </div>

                      <span
                        className={`px-3 py-1 rounded-full border text-xs font-extrabold whitespace-nowrap shrink-0 tabular-nums ${rateBadgeTone}`}
                      >
                        اعتماد <span dir="ltr" className="font-mono">{item.approvalRatePrecise}%</span>
                      </span>
                    </div>

                    {/* Center Donut Chart */}
                    <div className="relative w-full h-[196px] my-3" dir="ltr">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={slices}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={62}
                            outerRadius={86}
                            startAngle={90}
                            endAngle={-270}
                            paddingAngle={slices.length > 1 ? 2.5 : 0}
                            stroke="none"
                            isAnimationActive={false}
                          >
                            {slices.map((slice) => (
                              <Cell key={slice.name} fill={slice.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            content={({ active, payload }) => {
                              if (!active || !payload || payload.length === 0) return null;
                              const entry = payload[0].payload as {
                                name: string;
                                value: number;
                                color: string;
                              };
                              const pct = Number(
                                ((entry.value / Math.max(1, item.total)) * 100).toFixed(1)
                              );
                              return (
                                <div
                                  dir="rtl"
                                  className="bg-white dark:bg-[#1A1B1F] border border-[#D8E1EE] dark:border-[#2F3037] rounded-xl shadow-lg px-3 py-2 text-xs text-[#0F172A] dark:text-[#F4F4F6] flex items-center gap-2"
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: entry.color }}
                                  />
                                  <span className="font-bold">{entry.name}:</span>
                                  <span dir="ltr" className="font-mono font-extrabold tabular-nums">
                                    {entry.value.toLocaleString('en-US')} ({pct}%)
                                  </span>
                                </div>
                              );
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>

                      {/* Centered Total Overlay */}
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                        <span className="text-xs font-semibold text-[#64748B] dark:text-[#9699A4]">
                          الإجمالي
                        </span>
                        <span
                          dir="ltr"
                          className="text-2xl font-extrabold font-mono tabular-nums text-[#0F172A] dark:text-[#F8F9FA] tracking-tight mt-0.5"
                        >
                          {item.total.toLocaleString('en-US')}
                        </span>
                      </div>
                    </div>

                    {/* Hairline Divider */}
                    <div className="border-t border-[#E2E8F0] dark:border-[#24262D] mb-3.5" />

                    {/* 2x2 Status Breakdown Grid */}
                    <div className="grid grid-cols-2 gap-2.5">
                      {legendStats.map((stat) => (
                        <div
                          key={stat.label}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8FAFC] dark:bg-[#191B21] border border-[#E2E8F0] dark:border-[#2A2D36]"
                        >
                          <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#475569] dark:text-[#D6D8DE] whitespace-nowrap">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: stat.color }}
                            />
                            <span>{stat.label}</span>
                          </span>
                          <span
                            dir="ltr"
                            className="font-mono tabular-nums text-xs sm:text-[13px] font-extrabold"
                            style={{ color: stat.color }}
                          >
                            {stat.value.toLocaleString('en-US')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </article>
                );
              })}
            </section>
          )}

          {/* Document Categories Distribution — Responsive 4-Column Cards Grid */}
          <section className="bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none rounded-2xl p-4 sm:p-5 space-y-4">
            {(() => {
              const visibleCategories = categories.filter(
                (cat) => !HIDDEN_CATEGORY_CARD_CODES.has(cat.code.toUpperCase())
              );
              const filteredCategories = visibleCategories.filter((cat) => {
                if (categoryFilterMode === 'high') return cat.approvalRate > 60;
                if (categoryFilterMode === 'pending') return cat.pendingCount > 0;
                if (categoryFilterMode === 'rejected')
                  return cat.rejectedCount > 0 || cat.code.toUpperCase() === 'NCR';
                return true;
              });

              const expandedCategory =
                filteredCategories.find((c) => c.code === expandedCategoryCode) ?? null;

              return (
                <>
                  {/* Section Header + Category Filter Pills */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3.5 border-b border-[#E2E8F0] dark:border-[#2A2B30]">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Filter className="w-4 h-4 text-[#2563EB] dark:text-[#D6D8DE] shrink-0" />
                        <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                          توزيع حالة البنود والمستندات حسب التصنيف
                        </h2>
                        <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] font-bold">
                          {filteredCategories.length} تصنيف
                        </span>
                      </div>
                      <p className="text-xs text-[#64748B] dark:text-[#A3A6B0] mt-1">
                        تجميع تلقائي للشيتات والمستندات المتشابهة عبر المشاريع — اضغط على أي بطاقة لعرض مساهمة كل مشروع.
                      </p>
                    </div>

                    <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F1F5F9] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] self-start lg:self-auto shrink-0">
                      {(
                        [
                          { id: 'all', label: 'الكل' },
                          { id: 'high', label: 'اعتماد عالي' },
                          { id: 'pending', label: 'قيد المراجعة' },
                          { id: 'rejected', label: 'مرفوض' }
                        ] as { id: CategoryFilterMode; label: string }[]
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setCategoryFilterMode(tab.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            categoryFilterMode === tab.id
                              ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-2xs dark:shadow-none'
                              : 'text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredCategories.length === 0 ? (
                    <div className="py-10 px-4 text-center text-xs text-[#64748B] dark:text-[#A3A6B0] flex flex-col items-center justify-center gap-2">
                      <FolderOpen className="w-8 h-8 text-[#CBD5E1] dark:text-[#52545C]" />
                      <span>
                        {categories.length === 0
                          ? 'لا توجد شيتات محلّلة بعد لعرض توزيع التصنيفات.'
                          : 'لا توجد تصنيفات مطابقة للفلتر المحدد حالياً.'}
                      </span>
                    </div>
                  ) : (
                    <>
                      {/* 4-Column Responsive Cards Grid (4 desktop, 2 tablet, 1 mobile) */}
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
                        {filteredCategories.map((cat) => {
                          const isExpanded = expandedCategoryCode === cat.code;
                          const total = Math.max(1, cat.totalRows);
                          const appPct = (cat.approvedCount / total) * 100;
                          const penPct = (cat.pendingCount / total) * 100;
                          const rejPct = (cat.rejectedCount / total) * 100;
                          const hasStatusBarData =
                            cat.approvedCount > 0 || cat.pendingCount > 0 || cat.rejectedCount > 0;

                          const visual = getCategoryVisualMeta(cat.code);
                          const CategoryIcon = visual.Icon;
                          const cleanTitle = cat.labelAr
                            .replace(new RegExp(`\\s*\\(${cat.code}\\)\\s*$`, 'i'), '')
                            .trim();

                          const isHighApproval = cat.approvalRate > 60;
                          const isMidApproval = cat.approvalRate >= 15 && cat.approvalRate <= 60;
                          const isRedLow =
                            !isHighApproval &&
                            !isMidApproval &&
                            (cat.code.toUpperCase() === 'NCR' || cat.rejectedCount > 0);

                          const approvalPillClass = isHighApproval
                            ? 'bg-[#10B981]/12 text-[#10B981] border-[#10B981]/35'
                            : isMidApproval
                              ? 'bg-[#F59E0B]/12 text-[#F59E0B] border-[#F59E0B]/35'
                              : isRedLow
                                ? 'bg-[#FF0000]/12 text-[#FF0000] border-[#FF0000]/35'
                                : 'bg-[#64748B]/12 text-[#475569] dark:text-[#94A3B8] border-[#64748B]/30';

                          return (
                            <button
                              key={cat.code}
                              type="button"
                              onClick={() =>
                                setExpandedCategoryCode(isExpanded ? null : cat.code)
                              }
                              aria-expanded={isExpanded}
                              className={`group w-full text-right rounded-2xl p-4 border flex flex-col justify-between gap-3.5 transition-all cursor-pointer ${
                                isExpanded
                                  ? 'bg-white dark:bg-[#1A1D24] border-[#2563EB] dark:border-[#555A69] shadow-sm dark:shadow-none'
                                  : 'bg-[#F8FAFC] dark:bg-[#17191F] border-[#E2E8F0] dark:border-[#2A2B30] hover:bg-white dark:hover:bg-[#1B1E25] hover:border-[#BFDBFE] dark:hover:border-[#3F434F]'
                              }`}
                            >
                              {/* 1. Header: Colored Code Badge + Arabic Name (Right) & Expressive Icon (Left) */}
                              <div className="flex items-center justify-between gap-2.5 w-full">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <span
                                    dir="ltr"
                                    className="px-2 py-0.5 rounded-md font-mono text-[11px] font-extrabold tracking-wide shrink-0 leading-tight"
                                    style={{
                                      backgroundColor: visual.color,
                                      color: visual.badgeTextColor
                                    }}
                                  >
                                    {cat.code}
                                  </span>
                                  <span
                                    className="text-[13px] font-extrabold text-[#0F172A] dark:text-[#F4F4F6] truncate leading-snug"
                                    title={cleanTitle}
                                  >
                                    {cleanTitle}
                                  </span>
                                </div>

                                <span
                                  aria-hidden="true"
                                  className="w-7 h-7 rounded-lg border border-[#E2E8F0] dark:border-[#2A2D36] bg-white dark:bg-[#131417] flex items-center justify-center shrink-0"
                                >
                                  <CategoryIcon
                                    className="w-3.5 h-3.5"
                                    style={{ color: visual.color }}
                                  />
                                </span>
                              </div>

                              {/* 2. Body: Large Total Count (Right) & Dynamic Approval Rate Pill (Left) */}
                              <div className="flex items-center justify-between gap-2 w-full">
                                <span
                                  dir="ltr"
                                  className="font-mono text-2xl sm:text-[26px] font-extrabold tabular-nums text-[#0F172A] dark:text-[#F8F9FA] leading-none tracking-tight"
                                >
                                  {cat.totalRows.toLocaleString('en-US')}
                                </span>

                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-extrabold whitespace-nowrap shrink-0 tabular-nums ${approvalPillClass}`}
                                >
                                  {isHighApproval && (
                                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                                  )}
                                  <span dir="ltr" className="font-mono">
                                    {cat.approvalRate}%
                                  </span>
                                  <span>اعتماد</span>
                                </span>
                              </div>

                              {/* 3. Stacked Progress Bar + Status Numbers */}
                              <div className="w-full space-y-2">
                                <div className="w-full h-2 rounded-full bg-[#E2E8F0] dark:bg-[#262932] overflow-hidden flex">
                                  {hasStatusBarData && (
                                    <>
                                      {appPct > 0 && (
                                        <div
                                          style={{ width: `${appPct}%` }}
                                          className="bg-[#10B981] h-full"
                                        />
                                      )}
                                      {penPct > 0 && (
                                        <div
                                          style={{ width: `${penPct}%` }}
                                          className="bg-[#F59E0B] h-full"
                                        />
                                      )}
                                      {rejPct > 0 && (
                                        <div
                                          style={{ width: `${rejPct}%` }}
                                          className="bg-[#FF0000] h-full"
                                        />
                                      )}
                                    </>
                                  )}
                                </div>

                                <div
                                  dir="ltr"
                                  className="flex items-center justify-between gap-1.5 text-[11px] font-mono tabular-nums"
                                >
                                  <span className="truncate">
                                    <span className="text-[#10B981]/85">A/B:</span>{' '}
                                    <strong className="font-extrabold text-[#10B981]">
                                      {cat.approvedCount.toLocaleString('en-US')}
                                    </strong>
                                  </span>
                                  <span className="truncate">
                                    <span className="text-[#F59E0B]/85">W:</span>{' '}
                                    <strong className="font-extrabold text-[#F59E0B]">
                                      {cat.pendingCount.toLocaleString('en-US')}
                                    </strong>
                                  </span>
                                  <span className="truncate">
                                    <span className="text-[#FF0000]/85">C/D:</span>{' '}
                                    <strong className="font-extrabold text-[#FF0000]">
                                      {cat.rejectedCount.toLocaleString('en-US')}
                                    </strong>
                                  </span>
                                </div>
                              </div>

                              {/* 4. Footer: Projects & Sheets Metadata */}
                              <div className="w-full pt-2.5 border-t border-[#E2E8F0] dark:border-[#24262D] flex items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#8E929E]">
                                <span className="truncate">
                                  <span className="font-mono tabular-nums font-semibold">
                                    {cat.projectsCount}
                                  </span>{' '}
                                  {formatArabicCount(cat.projectsCount, 'مشروع', 'مشروعان', 'مشاريع')}{' '}
                                  •{' '}
                                  <span className="font-mono tabular-nums font-semibold">
                                    {cat.sheetsCount}
                                  </span>{' '}
                                  {formatArabicCount(cat.sheetsCount, 'شيت', 'شيتان', 'شيتات')}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-[#475569] dark:text-[#D6D8DE] shrink-0" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8] dark:text-[#6E7280] group-hover:text-[#475569] dark:group-hover:text-[#D6D8DE] shrink-0 transition-colors" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Expanded Per-Project Contribution Panel for Selected Category */}
                      {expandedCategory && (
                        <div className="rounded-2xl bg-[#F8FAFC] dark:bg-[#0E0F12] border border-[#E2E8F0] dark:border-[#2A2B30] p-4 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0] dark:border-[#2A2B30]">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                dir="ltr"
                                className="px-2 py-0.5 rounded-md font-mono text-[11px] font-extrabold shrink-0"
                                style={{
                                  backgroundColor: getCategoryVisualMeta(expandedCategory.code).color,
                                  color: getCategoryVisualMeta(expandedCategory.code).badgeTextColor
                                }}
                              >
                                {expandedCategory.code}
                              </span>
                              <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F6] truncate">
                                مساهمة المشاريع في {expandedCategory.labelAr}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setExpandedCategoryCode(null)}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#64748B] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F8F9FA] cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>إغلاق</span>
                            </button>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                            {expandedCategory.contributions.map((contrib) => (
                              <div
                                key={contrib.projectId}
                                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#24262D] text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-[#0F172A] dark:text-[#F4F4F6] truncate">
                                    {contrib.projectName}
                                  </div>
                                  <div className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] truncate mt-0.5">
                                    {contrib.sheetNames.join(' · ')}
                                  </div>
                                </div>
                                <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums shrink-0">
                                  <span className="font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                                    {contrib.totalRows.toLocaleString('en-US')}
                                  </span>
                                  <span className="text-[#10B981] font-bold">
                                    {contrib.approvalRate}%
                                  </span>
                                  <span className="text-[#F59E0B] font-bold">
                                    W:{contrib.pendingCount}
                                  </span>
                                  <span className="text-[#FF0000] font-bold">
                                    C/D:{contrib.rejectedCount}
                                  </span>
                                  {canOpenRowAction(contrib.projectId) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleOpenRowAction(contrib.projectId, {
                                          categoryCode: expandedCategory.code,
                                          carryActiveItems: hasActiveItemFilter,
                                          sourceLabel: `تصنيف ${expandedCategory.code} — ${expandedCategory.labelAr}`
                                        })
                                      }
                                      className="text-[#1D4ED8] dark:text-[#D6D8DE] hover:underline font-sans font-bold cursor-pointer inline-flex items-center gap-0.5"
                                    >
                                      <span>فتح اللوج</span>
                                      <ArrowUpLeft className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </>
              );
            })()}
          </section>

          {/* Bottom Split: Bottlenecks Radar + Freshness & Coverage Alerts */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
            {/* Bottlenecks Radar */}
            <section className="bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-[#E2E8F0] dark:border-[#2A2B30] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#EF4444] dark:text-[#A3A6B0] shrink-0" />
                    <h2 className="text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                      رادار الاختناقات
                    </h2>
                  </div>

                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30]">
                    <button
                      type="button"
                      onClick={() => setBottleneckMode('rejected')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                        bottleneckMode === 'rejected'
                          ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-2xs dark:shadow-none'
                          : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                      }`}
                    >
                      الأعلى رفضاً (C+D)
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottleneckMode('pending')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                        bottleneckMode === 'pending'
                          ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-2xs dark:shadow-none'
                          : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                      }`}
                    >
                      الأعلى انتظاراً (W)
                    </button>
                  </div>
                </div>

                {activeBottlenecks.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#A3A6B0]">
                    {bottleneckMode === 'rejected'
                      ? 'لا توجد بنود مرفوضة (C/D) مسجّلة في الشيتات المحلّلة حالياً.'
                      : 'لا توجد بنود معلّقة للمراجعة (W) في الشيتات المحلّلة حالياً.'}
                  </div>
                ) : (
                  <div className="divide-y divide-[#F1F5F9] dark:divide-[#2A2B30]">
                    {activeBottlenecks.map((item) => {
                      const metricCount =
                        bottleneckMode === 'rejected'
                          ? item.rejectedCount
                          : item.pendingCount;
                      const metricPct =
                        item.totalRows > 0
                          ? Math.round((metricCount / item.totalRows) * 100)
                          : 0;

                      const canOpenBottleneck = canOpenRowAction(item.projectId);
                      const openBottleneckSheet = () =>
                        handleOpenRowAction(item.projectId, {
                          sheetName: item.sheetName,
                          statusFilter: bottleneckMode === 'rejected' ? 'REJECTED' : 'W',
                          sourceLabel:
                            bottleneckMode === 'rejected'
                              ? `رادار الاختناقات · الأعلى رفضاً (${item.sheetName})`
                              : `رادار الاختناقات · الأعلى انتظاراً (${item.sheetName})`
                        });

                      return (
                        <div
                          key={item.id}
                          onClick={canOpenBottleneck ? openBottleneckSheet : undefined}
                          className={`px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#EFF6FF]/50 dark:hover:bg-[#1A1B1F] transition-colors ${
                            canOpenBottleneck ? 'cursor-pointer group' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-[#0F172A] dark:text-[#F4F4F6] group-hover:text-[#1D4ED8] dark:group-hover:text-[#F8F9FA] truncate transition-colors">
                              {item.sheetName}
                            </div>
                            <div className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] truncate mt-0.5">
                              {item.projectName}
                              {item.lastCode && (
                                <span
                                  dir="ltr"
                                  className="inline-block font-mono text-[10px] text-[#1D4ED8] dark:text-[#D6D8DE] font-semibold mr-1.5"
                                >
                                  · {item.lastCode}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-left font-mono tabular-nums">
                              <div
                                className={`text-sm font-extrabold ${
                                  bottleneckMode === 'rejected'
                                    ? 'text-[#FF0000]'
                                    : 'text-[#F59E0B]'
                                }`}
                              >
                                {metricCount.toLocaleString('en-US')}
                              </div>
                              <div className="text-[10px] text-[#64748B] dark:text-[#A3A6B0]">
                                {metricPct}% من {item.totalRows}
                              </div>
                            </div>

                            {canOpenBottleneck && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openBottleneckSheet();
                                }}
                                title={`فتح ورقة «${item.sheetName}» مفلترة على ${
                                  bottleneckMode === 'rejected' ? 'المرفوض (C/D)' : 'قيد المراجعة (W)'
                                }`}
                                className="w-7 h-7 rounded-lg border border-[#E2E8F0] dark:border-[#2A2B30] flex items-center justify-center text-[#64748B] dark:text-[#A3A6B0] group-hover:text-[#1D4ED8] dark:group-hover:text-[#F8F9FA] group-hover:border-[#BFDBFE] dark:group-hover:border-[#555A69] group-hover:bg-[#EFF6FF] dark:group-hover:bg-[#2C2F38] transition-colors cursor-pointer"
                              >
                                <ArrowUpLeft className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Freshness & Coverage Alerts */}
              <section className="bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-[#E2E8F0] dark:border-[#2A2B30] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#8B5CF6] dark:text-[#D6D8DE] shrink-0" />
                    <h2 className="text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                      حداثة اللوجات والتنبيهات
                    </h2>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#A3A6B0]">
                    {staleOrMissingProjects.length} تنبيه
                  </span>
                </div>

                {staleOrMissingProjects.length === 0 ? (
                  <div className="p-6 text-center space-y-1.5">
                    <CheckCircle2 className="w-7 h-7 text-[#10B981] dark:text-[#E8E9ED] mx-auto" />
                    <div className="text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6]">
                      جميع المشاريع محدّثة ومحلّلة بالكامل
                    </div>
                    <p className="text-[11px] text-[#64748B] dark:text-[#A3A6B0]">
                      كل مشروع لديه شيت لوج محدّث خلال آخر <span className="font-mono tabular-nums">{staleDaysThreshold}</span> أيام.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F1F5F9] dark:divide-[#2A2B30] max-h-80 overflow-y-auto">
                    {staleOrMissingProjects.map((row) => (
                      <div
                        key={row.project.id}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#0F172A] dark:text-[#F4F4F6] truncate">
                            {row.project.name}
                          </div>
                          <div className="text-[11px] mt-0.5">
                            {!row.hasLog ? (
                              <span className="text-[#DC2626] dark:text-[#A3A6B0] font-semibold">
                                لا يوجد شيت لوج مرفوع حتى الآن
                              </span>
                            ) : !row.hasSummary ? (
                              <span className="text-[#7C3AED] dark:text-[#E8E9ED] font-semibold">
                                يحتاج فتح شيت اللوج مرة واحدة لتحديث الملخص التحليلي
                              </span>
                            ) : (
                              <span className="text-[#7C3AED] dark:text-[#E8E9ED] font-semibold">
                                آخر تحديث {formatRelativeDaysAr(row.daysSinceUpdate)} (
                                <span className="font-mono tabular-nums">
                                  {formatShortArabicDate(row.updatedAtIso)}
                                </span>
                                )
                                {row.latestLog?.uploaderName
                                  ? ` · ${row.latestLog.uploaderName}`
                                  : ''}
                              </span>
                            )}
                          </div>
                        </div>

                        {canOpenRowAction(row.project.id, {
                          preferUploadCenter: row.isStandalone && !row.hasLog
                        }) && (
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenRowAction(row.project.id, {
                                preferUploadCenter: row.isStandalone && !row.hasLog,
                                sourceLabel: `حداثة اللوجات والتنبيهات (${row.project.name})`
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027] hover:bg-[#DBEAFE] dark:hover:bg-[#2C2F38] text-[11px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] dark:hover:text-[#F8F9FA] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            <span>
                              {row.hasLog
                                ? 'فتح اللوج'
                                : row.isStandalone
                                  ? 'رفع الشيت'
                                  : 'رفع لوج'}
                            </span>
                            <ArrowUpLeft className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
          </div>
        </>
      )}
    </div>
  );
};

