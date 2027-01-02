import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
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
  XCircle,
  Calendar,
  GitCompareArrows,
  Check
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
  formatRelativeDaysAr,
  formatShortArabicDate,
  isStandaloneLogProjectId,
  LogItemFilterGroup,
  ProjectLogAnalyticsRow
} from '../../utils/excelLogAnalytics';
import {
  generateTabularSectionPdfBlob,
  TabularPdfSection,
  triggerPdfDownload
} from '../../utils/pdfReportExporter';
import { GlassKpiStage, GlassKpiCard } from '../common/GlassKpiCards';
import { MobileFilterDrawer } from '../common/MobileFilterDrawer';
import {
  ExcelLogActiveItemChips,
  ExcelLogItemFilterPopover
} from './ExcelLogItemFilter';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

interface ExcelLogsDashboardViewProps {
  currentUser: UserProfile;
  projects: Project[];
  onOpenProjectExcelLog?: (projectId: string) => void;
  onOpenUploadCenter?: () => void;
}

type ProjectTableFilter = 'all' | 'analyzed' | 'needs_attention' | 'missing';
type ProjectSourceScope = 'all' | 'app' | 'standalone';
type ProjectSortKey = 'totalRows' | 'approvalRate' | 'pendingCount' | 'rejectedCount' | 'updatedAt' | 'name';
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
type LogFreshnessFilter = 'all' | '7d' | '30d' | 'stale';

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

  // Source scope filter (All vs App Projects vs Standalone Upload Center Projects)
  const [sourceScope, setSourceScope] = useState<ProjectSourceScope>('all');

  // Excluded projects filter (persisted per user)
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() =>
    loadExcludedIds(currentUser.id)
  );
  const [isExcludeMenuOpen, setIsExcludeMenuOpen] = useState<boolean>(false);
  const excludeMenuRef = useRef<HTMLDivElement | null>(null);

  // Hierarchical item / discipline filter (AND-combined with project scope)
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(() => new Set());

  // Table search, filter, freshness window, sort & side-by-side comparison
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [projectFilter, setProjectFilter] = useState<ProjectTableFilter>('all');
  const [freshnessFilter, setFreshnessFilter] = useState<LogFreshnessFilter>('all');
  const [staleDaysThreshold] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('dc_excel_logs_stale_days'));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 60) return saved;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_STALE_DAYS_THRESHOLD;
  });
  const [compareProjectIds, setCompareProjectIds] = useState<string[]>([]);
  const [sortKey, setSortKey] = useState<ProjectSortKey>('totalRows');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  // Interactive category drilldown, filter & bottleneck switch
  const [expandedCategoryCode, setExpandedCategoryCode] = useState<string | null>(null);
  const [categoryFilterMode, setCategoryFilterMode] = useState<CategoryFilterMode>('all');
  const [bottleneckMode, setBottleneckMode] = useState<BottleneckMode>('rejected');

  const toggleCompareProject = useCallback((projectId: string) => {
    setCompareProjectIds((prev) => {
      if (prev.includes(projectId)) {
        return prev.filter((id) => id !== projectId);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), projectId];
      }
      return [...prev, projectId];
    });
  }, []);

  // Re-load user-specific excluded IDs when user changes
  useEffect(() => {
    setExcludedIds(loadExcludedIds(currentUser.id));
  }, [currentUser.id]);

  // Close exclusion popover on outside click
  useEffect(() => {
    if (!isExcludeMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        excludeMenuRef.current &&
        !excludeMenuRef.current.contains(event.target as Node)
      ) {
        setIsExcludeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isExcludeMenuOpen]);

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

  const pilotProject = useMemo(
    () => dashboardProjects.find((p) => isArchivePilotProject(p)) || null,
    [dashboardProjects]
  );

  const canOpenRowAction = useCallback(
    (projectId: string) =>
      isStandaloneLogProjectId(projectId) ? canOpenUploadCenter : canOpenProjectLog,
    [canOpenUploadCenter, canOpenProjectLog]
  );

  const handleOpenRowAction = useCallback(
    (projectId: string) => {
      if (isStandaloneLogProjectId(projectId)) {
        onOpenUploadCenter?.();
      } else {
        onOpenProjectExcelLog?.(projectId);
      }
    },
    [onOpenUploadCenter, onOpenProjectExcelLog]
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

  const comparedRows = useMemo(() => {
    if (compareProjectIds.length === 0) return [];
    const byId = new Map(includedProjectRows.map((r) => [r.project.id, r]));
    return compareProjectIds
      .map((id) => byId.get(id))
      .filter((r): r is ProjectLogAnalyticsRow => Boolean(r && r.hasSummary));
  }, [compareProjectIds, includedProjectRows]);

  const handleAutoCompareTopProjects = () => {
    const topIds = includedProjectRows
      .filter((r) => r.hasSummary && r.totalRows > 0)
      .slice(0, 3)
      .map((r) => r.project.id);
    setCompareProjectIds(topIds);
  };

  // Filtered & sorted rows for the Projects Comparison Table
  const displayedProjectRows = useMemo(() => {
    const pq = prepareSmartSearchQuery(searchQuery);
    const filtered = includedProjectRows.filter((row) => {
      if (hasActiveItemFilter) {
        if (projectFilter === 'missing') {
          if (row.hasSummary && row.totalRows > 0) return false;
        } else if (projectFilter === 'all' || projectFilter === 'analyzed') {
          if (!row.hasSummary || row.totalRows <= 0) return false;
        }
      } else {
        if (projectFilter === 'analyzed' && !row.hasSummary) return false;
        if (projectFilter === 'missing' && row.hasLog) return false;
      }
      if (
        projectFilter === 'needs_attention' &&
        !(row.isStale || !row.hasLog || !row.hasSummary)
      ) {
        return false;
      }

      if (freshnessFilter === '7d') {
        if (row.daysSinceUpdate === null || row.daysSinceUpdate > 7) return false;
      } else if (freshnessFilter === '30d') {
        if (row.daysSinceUpdate === null || row.daysSinceUpdate > 30) return false;
      } else if (freshnessFilter === 'stale') {
        if (!row.isStale) return false;
      }

      if (!pq.norm) return true;
      return matchesSmartSearch(pq, [
        row.project.name,
        row.project.code,
        row.latestLog?.fileName
      ]);
    });

    const sorted = [...filtered].sort((a, b) => {
      let diff = 0;
      switch (sortKey) {
        case 'name':
          diff = a.project.name.localeCompare(b.project.name, 'ar');
          break;
        case 'approvalRate':
          diff = a.approvalRate - b.approvalRate;
          break;
        case 'pendingCount':
          diff = a.pendingCount - b.pendingCount;
          break;
        case 'rejectedCount':
          diff = a.rejectedCount - b.rejectedCount;
          break;
        case 'updatedAt':
          diff = (a.updatedAtIso || '').localeCompare(b.updatedAtIso || '');
          break;
        case 'totalRows':
        default:
          diff = a.totalRows - b.totalRows;
          break;
      }
      if (diff === 0) {
        return a.project.name.localeCompare(b.project.name, 'ar');
      }
      return sortDir === 'desc' ? -diff : diff;
    });

    return sorted;
  }, [includedProjectRows, projectFilter, freshnessFilter, searchQuery, sortKey, sortDir, hasActiveItemFilter]);

  const handleSortColumn = (key: ProjectSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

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
                    {kpis.excludedProjectsCount > 0 && (
                      <button
                        type="button"
                        onClick={clearExcludedProjects}
                        className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] hover:underline cursor-pointer"
                      >
                        تضمين الكل
                      </button>
                    )}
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
                    onClick={canOpen ? () => handleOpenRowAction(item.projectId) : undefined}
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

          {/* Side-by-Side Multi-Project Comparison Matrix (2 to 4 pinned projects) */}
          {comparedRows.length >= 2 && (
            <section className="bg-white dark:bg-[#131417] border border-blue-200 dark:border-[#3F434F] shadow-sm dark:shadow-none rounded-2xl p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitCompareArrows className="w-4 h-4 text-blue-600 dark:text-[#D6D8DE] shrink-0" />
                  <h2 className="text-xs sm:text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                    مقارنة متقدمة جنباً إلى جنب ({comparedRows.length} مشاريع)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setCompareProjectIds([])}
                  className="text-[11px] font-bold text-slate-500 dark:text-[#A3A6B0] hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>إغلاق المقارنة</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {(() => {
                  const maxApproval = Math.max(...comparedRows.map((r) => r.approvalRate));
                  return comparedRows.map((row) => {
                    const total = Math.max(1, row.totalRows);
                    const pendingPct = Math.round((row.pendingCount / total) * 100);
                    const rejectedPct = Math.round((row.rejectedCount / total) * 100);
                    const isTopApproval = row.approvalRate === maxApproval && maxApproval > 0;
                    return (
                      <div
                        key={`cmp-${row.project.id}`}
                        className="rounded-xl p-3.5 bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] space-y-2.5 flex flex-col justify-between"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F6] truncate">
                              {row.project.name}
                            </div>
                            <div className="text-[10.5px] text-[#64748B] dark:text-[#A3A6B0] mt-0.5">
                              تحديث: {formatCardUpdatedAgoAr(row.updatedAtIso)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleCompareProject(row.project.id)}
                            aria-label={`إزالة ${row.project.name} من المقارنة`}
                            className="p-1 rounded-md text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A3A6B0]">نسبة الاعتماد</span>
                            <span
                              dir="ltr"
                              className={`font-mono font-extrabold tabular-nums inline-flex items-center gap-1 ${
                                isTopApproval
                                  ? 'text-[#10B981]'
                                  : 'text-[#0F172A] dark:text-[#F4F4F6]'
                              }`}
                            >
                              {row.approvalRate}%
                              {isTopApproval && (
                                <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-[#10B981]/15 text-[#10B981] font-sans">
                                  الأعلى
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A3A6B0]">إجمالي البنود</span>
                            <span dir="ltr" className="font-mono font-bold tabular-nums text-[#0F172A] dark:text-[#F4F4F6]">
                              {row.totalRows.toLocaleString('en-US')} ({row.sheetsCount} شيت)
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A3A6B0]">مراجعة (W)</span>
                            <span dir="ltr" className="font-mono font-bold tabular-nums text-[#F59E0B]">
                              {row.pendingCount.toLocaleString('en-US')} ({pendingPct}%)
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A3A6B0]">مرفوض (C+D)</span>
                            <span dir="ltr" className="font-mono font-bold tabular-nums text-[#FF0000]">
                              {row.rejectedCount.toLocaleString('en-US')} ({rejectedPct}%)
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A3A6B0]">معلّق (H)</span>
                            <span dir="ltr" className="font-mono font-bold tabular-nums text-purple-600 dark:text-purple-400">
                              {row.holdCount.toLocaleString('en-US')}
                            </span>
                          </div>
                        </div>

                        {canOpenRowAction(row.project.id) && (
                          <button
                            type="button"
                            onClick={() => handleOpenRowAction(row.project.id)}
                            className="w-full py-1.5 rounded-lg bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] hover:border-blue-400 dark:hover:border-[#555A69] text-[11px] font-bold text-blue-600 dark:text-[#D6D8DE] inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                          >
                            <span>فتح اللوج</span>
                            <ArrowUpLeft className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            </section>
          )}

          {/* Projects Comparison Table */}
          <section className="bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] shadow-sm dark:shadow-none rounded-2xl overflow-hidden">
            <div className="p-3 sm:p-5 border-b border-[#E2E8F0] dark:border-[#2A2B30] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-3">
              <div className="hidden md:block">
                <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F4F4F6]">
                  جدول مقارنة المشاريع (<span className="font-mono tabular-nums">{displayedProjectRows.length}</span>)
                </h2>
                <p className="text-xs text-[#64748B] dark:text-[#A3A6B0] mt-0.5">
                  اضغط على عناوين الأعمدة للترتيب، أو حدد حتى 4 مشاريع للمقارنة جنباً إلى جنب.
                </p>
              </div>

              <MobileFilterDrawer
                label={`تصفية المشاريع (${displayedProjectRows.length})`}
                activeCount={
                  (searchQuery.trim() ? 1 : 0) +
                  (freshnessFilter !== 'all' ? 1 : 0) +
                  (projectFilter !== 'all' ? 1 : 0)
                }
                onReset={() => {
                  setSearchQuery('');
                  setFreshnessFilter('all');
                  setProjectFilter('all');
                }}
              >
              <div className="flex flex-wrap items-center gap-2">
                {/* Search input */}
                <div className="relative w-full sm:flex-initial sm:w-48">
                  <Search className="w-3.5 h-3.5 text-[#64748B] dark:text-[#A3A6B0] absolute right-2.5 top-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="بحث باسم المشروع أو الملف..."
                    className="w-full h-9 sm:h-8.5 pr-8 pl-3 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] text-xs text-[#0F172A] dark:text-[#F4F4F6] placeholder:text-[#94A3B8] dark:placeholder:text-[#7A7D87] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
                  />
                </div>

                {/* Freshness Time-Window Filter */}
                <div className="flex-1 sm:flex-initial inline-flex items-center gap-1 h-9 sm:h-8.5 px-2 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30]">
                  <Calendar className="w-3.5 h-3.5 text-[#64748B] dark:text-[#A3A6B0] shrink-0" />
                  <select
                    aria-label="تصفية اللوجات حسب حداثة التحديث"
                    value={freshnessFilter}
                    onChange={(e) => setFreshnessFilter(e.target.value as LogFreshnessFilter)}
                    className="w-full bg-transparent text-[11px] font-bold text-[#0F172A] dark:text-[#F4F4F6] focus:outline-none cursor-pointer"
                  >
                    <option value="all">كل فترات التحديث</option>
                    <option value="7d">محدّث آخر 7 أيام</option>
                    <option value="30d">محدّث آخر 30 يوم</option>
                    <option value="stale">متأخر التحديث (&gt;{staleDaysThreshold} يوم)</option>
                  </select>
                </div>

                {/* Quick Compare Top 3 Projects Button */}
                {includedProjectRows.filter((r) => r.hasSummary && r.totalRows > 0).length >= 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      compareProjectIds.length >= 2
                        ? setCompareProjectIds([])
                        : handleAutoCompareTopProjects()
                    }
                    className={`inline-flex items-center justify-center gap-1 h-9 sm:h-8.5 px-2.5 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      compareProjectIds.length >= 2
                        ? 'bg-[#F5B301] text-[#0B0D11] border-[#F5B301] dark:bg-[#F5B301] dark:text-[#0B0D11] dark:border-[#FFD04D]/60'
                        : 'bg-white dark:bg-[#1A1B1F] text-[#475569] dark:text-[#D6D8DE] border-[#E2E8F0] dark:border-[#2A2B30] hover:border-blue-400 dark:hover:border-[#555A69]'
                    }`}
                  >
                    <GitCompareArrows className="w-3.5 h-3.5" />
                    <span>
                      {compareProjectIds.length >= 2
                        ? `مقارنة (${compareProjectIds.length})`
                        : 'مقارنة سريعة'}
                    </span>
                  </button>
                )}

                {/* Segmented filter */}
                <div className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex items-center p-0.5 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] gap-0.5">
                  {(
                    [
                      { id: 'all', label: 'الكل' },
                      { id: 'analyzed', label: 'مُحلَّل' },
                      { id: 'needs_attention', label: 'متابعة', desktopLabel: 'بحاجة لمتابعة' },
                      { id: 'missing', label: 'بدون لوج' }
                    ] as Array<{ id: 'all' | 'analyzed' | 'needs_attention' | 'missing'; label: string; desktopLabel?: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setProjectFilter(opt.id)}
                      className={`min-h-[30px] sm:min-h-0 px-1.5 sm:px-2.5 py-1 rounded-md text-[10.5px] sm:text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap text-center ${
                        projectFilter === opt.id
                          ? 'bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] shadow-2xs dark:shadow-none'
                          : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6]'
                      }`}
                    >
                      <span className="sm:hidden">{opt.label}</span>
                      <span className="hidden sm:inline">{opt.desktopLabel || opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
              </MobileFilterDrawer>
            </div>

            {displayedProjectRows.length === 0 ? (
              <div className="p-8 text-center text-xs sm:text-sm text-[#64748B] dark:text-[#A3A6B0]">
                لا توجد مشاريع مطابقة لخيارات البحث أو التصفية الحالية.
              </div>
            ) : (
              <>
                {/* Sleek Mobile Project Log Cards (Zero Horizontal Scroll on Phones) */}
                <div className="sm:hidden divide-y divide-[#F1F5F9] dark:divide-[#2A2B30]">
                  {displayedProjectRows.map((row) => {
                    const total = Math.max(1, row.totalRows);
                    const appPct = row.hasSummary ? (row.approvedCount / total) * 100 : 0;
                    const penPct = row.hasSummary ? (row.pendingCount / total) * 100 : 0;
                    const rejPct = row.hasSummary ? (row.rejectedCount / total) * 100 : 0;

                    return (
                      <div
                        key={`mob-log-${row.project.id}`}
                        className="p-2.5 space-y-1.5 hover:bg-[#EFF6FF]/40 dark:hover:bg-[#15161A] transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11.5px] font-extrabold text-[#0F172A] dark:text-[#F4F4F6] truncate">
                                {row.project.name}
                              </span>
                              {row.isStandalone && (
                                <span className="px-1.5 py-0.2 rounded bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] text-[9px] font-bold shrink-0">
                                  لوج مستقل
                                </span>
                              )}
                            </div>
                            {!row.hasLog && (
                              <div className="mt-0.5 text-[10px] text-[#DC2626] dark:text-[#A3A6B0] font-semibold">
                                بدون لوج
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {row.hasSummary && (
                              <div className="text-left font-mono tabular-nums">
                                <div
                                  className={`text-xs font-extrabold leading-none ${
                                    row.approvalRate >= 75
                                      ? 'text-[#10B981]'
                                      : row.approvalRate >= 45
                                        ? 'text-[#F59E0B]'
                                        : 'text-[#FF0000]'
                                  }`}
                                >
                                  {row.approvalRate}%
                                </div>
                                <div className="text-[9.5px] text-[#64748B] dark:text-[#A3A6B0] mt-0.5">
                                  {row.totalRows.toLocaleString('en-US')} بند
                                </div>
                              </div>
                            )}
                            {canOpenRowAction(row.project.id) && (
                              <button
                                type="button"
                                onClick={() => handleOpenRowAction(row.project.id)}
                                className="px-2 py-1 rounded-lg border border-[#BFDBFE] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027] text-[#1D4ED8] dark:text-[#D6D8DE] text-[10.5px] font-bold inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
                              >
                                <span>
                                  {row.isStandalone ? 'تحديث' : row.hasLog ? 'فتح' : 'رفع'}
                                </span>
                                <ArrowUpLeft className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {row.hasSummary && (
                          <div className="space-y-1">
                            <div className="w-full h-1.5 rounded-full bg-[#F1F5F9] dark:bg-[#2A2B30] overflow-hidden flex">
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
                            </div>
                            <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums">
                              <span className="text-[#10B981] font-bold">
                                A+B: {row.approvedCount.toLocaleString('en-US')}
                              </span>
                              <span className="text-[#F59E0B] font-bold">
                                W: {row.pendingCount.toLocaleString('en-US')}
                              </span>
                              <span className="text-[#FF0000] font-bold">
                                C+D: {row.rejectedCount.toLocaleString('en-US')}
                              </span>
                              <span className="text-[#64748B] dark:text-[#A3A6B0]">
                                {row.sheetsCount} شيت
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop & Tablet Full Comparison Table */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-right border-collapse">
                    <thead>
                      <tr className="bg-[#F8FAFC] dark:bg-[#15161A] border-b border-[#E2E8F0] dark:border-[#2A2B30] text-[11px] font-extrabold text-[#475569] dark:text-[#A3A6B0]">
                        <th className="py-2.5 px-3 text-center whitespace-nowrap w-10" title="تحديد للمقارنة">
                          مقارنة
                        </th>
                        <th className="py-2.5 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('name')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] cursor-pointer"
                          >
                            <span>المشروع</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        <th className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('updatedAt')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] cursor-pointer"
                          >
                            <span>ملف اللوج وآخر تحديث</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        <th className="py-2.5 px-2.5 text-center whitespace-nowrap">الشيتات</th>
                        <th className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('totalRows')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] cursor-pointer"
                          >
                            <span>الإجمالي</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        <th className="py-2.5 px-2.5 text-center whitespace-nowrap">معتمد (A+B)</th>
                        <th className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('pendingCount')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] cursor-pointer"
                          >
                            <span>مراجعة (W)</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        <th className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('rejectedCount')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] cursor-pointer"
                          >
                            <span>مرفوض (C+D)</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        <th className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('approvalRate')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] cursor-pointer"
                          >
                            <span>نسبة الاعتماد</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        {(canOpenProjectLog || canOpenUploadCenter) && (
                          <th className="py-2.5 px-3 text-center whitespace-nowrap">إجراء</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#2A2B30] text-xs">
                      {displayedProjectRows.map((row) => (
                        <ProjectComparisonRow
                          key={row.project.id}
                          row={row}
                          isCompared={compareProjectIds.includes(row.project.id)}
                          onToggleCompare={() => toggleCompareProject(row.project.id)}
                          showActionColumn={canOpenProjectLog || canOpenUploadCenter}
                          canOpen={canOpenRowAction(row.project.id)}
                          onOpen={() => handleOpenRowAction(row.project.id)}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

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
                                      onClick={() => handleOpenRowAction(contrib.projectId)}
                                      className="text-[#1D4ED8] dark:text-[#D6D8DE] hover:underline font-sans font-bold cursor-pointer inline-flex items-center gap-0.5"
                                    >
                                      <span>
                                        {isStandaloneLogProjectId(contrib.projectId)
                                          ? 'مركز الرفع'
                                          : 'فتح'}
                                      </span>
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

                      return (
                        <div
                          key={item.id}
                          className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#EFF6FF]/50 dark:hover:bg-[#1A1B1F] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-[#0F172A] dark:text-[#F4F4F6] truncate">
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

                            {canOpenRowAction(item.projectId) && (
                              <button
                                type="button"
                                onClick={() => handleOpenRowAction(item.projectId)}
                                title={
                                  isStandaloneLogProjectId(item.projectId)
                                    ? `إدارة وتحديث لوج ${item.projectName} في مركز الرفع`
                                    : `فتح شيت اللوج لمشروع ${item.projectName}`
                                }
                                className="w-7 h-7 rounded-lg border border-[#E2E8F0] dark:border-[#2A2B30] flex items-center justify-center text-[#64748B] dark:text-[#A3A6B0] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] hover:border-[#BFDBFE] dark:hover:border-[#555A69] hover:bg-[#EFF6FF] dark:hover:bg-[#2C2F38] transition-colors cursor-pointer"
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

                        {canOpenRowAction(row.project.id) && (
                          <button
                            type="button"
                            onClick={() => handleOpenRowAction(row.project.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027] hover:bg-[#DBEAFE] dark:hover:bg-[#2C2F38] text-[11px] font-bold text-[#1D4ED8] dark:text-[#D6D8DE] dark:hover:text-[#F8F9FA] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            <span>
                              {row.isStandalone
                                ? 'تحديث الشيت'
                                : row.hasLog
                                  ? 'فتح اللوج'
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

interface ProjectComparisonRowProps {
  row: ProjectLogAnalyticsRow;
  isCompared: boolean;
  onToggleCompare: () => void;
  showActionColumn: boolean;
  canOpen: boolean;
  onOpen: () => void;
}

const ProjectComparisonRow: React.FC<ProjectComparisonRowProps> = ({
  row,
  isCompared,
  onToggleCompare,
  showActionColumn,
  canOpen,
  onOpen
}) => {
  const rateColor =
    !row.hasSummary
      ? 'text-[#94A3B8] dark:text-[#7A7D87]'
      : row.approvalRate >= 75
        ? 'text-[#10B981]'
        : row.approvalRate >= 45
          ? 'text-[#F59E0B]'
          : 'text-[#FF0000]';

  const barColor =
    row.approvalRate >= 75
      ? 'bg-[#10B981]'
      : row.approvalRate >= 45
        ? 'bg-[#F59E0B]'
        : 'bg-[#FF0000]';

  return (
    <tr
      className={`transition-colors ${
        isCompared
          ? 'bg-blue-50/50 dark:bg-[#1E2027]'
          : 'hover:bg-[#EFF6FF]/40 dark:hover:bg-[#1A1B1F]'
      }`}
    >
      <td className="py-3 px-3 text-center">
        {row.hasSummary ? (
          <button
            type="button"
            onClick={onToggleCompare}
            aria-pressed={isCompared}
            title={isCompared ? 'إزالة من المقارنة' : 'إضافة للمقارنة جنباً إلى جنب'}
            className={`w-6 h-6 rounded-md border inline-flex items-center justify-center transition-colors cursor-pointer ${
              isCompared
                ? 'bg-[#F5B301] border-[#F5B301] text-[#0B0D11] dark:bg-[#F5B301] dark:border-[#FFD04D]/60 dark:text-[#0B0D11]'
                : 'bg-white dark:bg-[#1A1B1F] border-[#CBD5E1] dark:border-[#34353D] text-transparent hover:border-blue-400 dark:hover:border-[#555A69]'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
          </button>
        ) : (
          <span className="text-[#CBD5E1] dark:text-[#3E4049]">—</span>
        )}
      </td>
      <td className="py-3 px-4">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-bold text-[#0F172A] dark:text-[#F4F4F6] leading-snug">
            {row.project.name}
          </span>
          {row.isStandalone && (
            <span className="px-1.5 py-0.2 rounded bg-[#EFF6FF] dark:bg-[#1E2027] border border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE] text-[9.5px] font-bold shrink-0">
              لوج مستقل
            </span>
          )}
        </div>
        {row.project.code && (
          <div dir="ltr" className="text-[10.5px] font-mono text-[#64748B] dark:text-[#A3A6B0] mt-0.5 text-right">
            {row.project.code}
          </div>
        )}
      </td>

      <td className="py-3 px-3 max-w-[260px]">
        {row.latestLog ? (
          <div className="min-w-0">
            <div
              className="font-semibold text-[#0F172A] dark:text-[#F4F4F6] truncate"
              title={row.latestLog.fileName}
            >
              {row.latestLog.fileName}
            </div>
            <div className="text-[11px] text-[#64748B] dark:text-[#A3A6B0] mt-0.5 flex flex-wrap items-center gap-x-1.5">
              <span className="font-mono tabular-nums">{formatShortArabicDate(row.updatedAtIso)}</span>
              {row.isStale && (
                <span className="text-[#7C3AED] dark:text-[#E8E9ED] font-bold">
                  ({formatRelativeDaysAr(row.daysSinceUpdate)})
                </span>
              )}
              {!row.hasSummary && (
                <span className="text-[#7C3AED] dark:text-[#E8E9ED] font-bold">
                  · بانتظار تحديث الملخص
                </span>
              )}
            </div>
          </div>
        ) : (
          <span className="text-[#DC2626] dark:text-[#A3A6B0] font-semibold">
            لا يوجد شيت لوج مرفوع
          </span>
        )}
      </td>

      <td className="py-3 px-2.5 text-center font-mono tabular-nums text-[#64748B] dark:text-[#A3A6B0]">
        {row.hasSummary ? row.sheetsCount : '—'}
      </td>

      <td className="py-3 px-2.5 text-center font-mono font-extrabold tabular-nums text-[#0F172A] dark:text-[#F4F4F6]">
        {row.hasSummary ? row.totalRows.toLocaleString('en-US') : '—'}
      </td>

      <td className="py-3 px-2.5 text-center font-mono font-bold tabular-nums text-[#10B981]">
        {row.hasSummary ? row.approvedCount.toLocaleString('en-US') : '—'}
      </td>

      <td className="py-3 px-2.5 text-center font-mono font-bold tabular-nums text-[#F59E0B]">
        {row.hasSummary ? row.pendingCount.toLocaleString('en-US') : '—'}
      </td>

      <td className="py-3 px-2.5 text-center font-mono font-bold tabular-nums text-[#FF0000]">
        {row.hasSummary ? row.rejectedCount.toLocaleString('en-US') : '—'}
      </td>

      <td className="py-3 px-2.5 text-center">
        {row.hasSummary ? (
          <div className="inline-flex flex-col items-center gap-1 min-w-[64px]">
            <span className={`font-mono font-extrabold tabular-nums ${rateColor}`}>
              {row.approvalRate}%
            </span>
            <div className="w-14 h-1.5 rounded-xs bg-[#F1F5F9] dark:bg-[#2A2B30] overflow-hidden">
              <div
                style={{ width: `${Math.min(100, Math.max(0, row.approvalRate))}%` }}
                className={`h-full ${barColor}`}
              />
            </div>
          </div>
        ) : (
          <span className="text-[#94A3B8] dark:text-[#7A7D87]">—</span>
        )}
      </td>

      {showActionColumn && (
        <td className="py-3 px-3 text-center">
          {canOpen ? (
            <button
              type="button"
              onClick={onOpen}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027] hover:bg-[#2563EB] dark:hover:bg-[#2C2F38] hover:border-[#2563EB] dark:hover:border-[#555A69] text-[#1D4ED8] dark:text-[#D6D8DE] hover:text-white dark:hover:text-[#F8F9FA] text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>
                {row.isStandalone ? 'إدارة / تحديث' : row.hasLog ? 'فتح اللوج' : 'رفع'}
              </span>
              <ArrowUpLeft className="w-3 h-3" />
            </button>
          ) : (
            <span className="text-[#94A3B8] dark:text-[#7A7D87]">—</span>
          )}
        </td>
      )}
    </tr>
  );
};
