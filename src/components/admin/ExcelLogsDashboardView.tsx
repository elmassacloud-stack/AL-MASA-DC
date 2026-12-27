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
  Clock,
  FileDown,
  FileSpreadsheet,
  Filter,
  FolderOpen,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  UploadCloud,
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
  isArchivePilotProject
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
  const [staleDaysThreshold, setStaleDaysThreshold] = useState<number>(() => {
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

  // Interactive category drilldown & bottleneck switch
  const [expandedCategoryCode, setExpandedCategoryCode] = useState<string | null>(null);
  const [bottleneckMode, setBottleneckMode] = useState<BottleneckMode>('rejected');

  const handleUpdateStaleDays = (nextVal: number) => {
    const safe = Math.min(60, Math.max(1, Number.isFinite(nextVal) ? Math.round(nextVal) : DEFAULT_STALE_DAYS_THRESHOLD));
    setStaleDaysThreshold(safe);
    try {
      localStorage.setItem('dc_excel_logs_stale_days', String(safe));
    } catch {
      // ignore storage errors
    }
  };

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

  // Automatic attention radar: stale logs OR high pending (W >= 20%) OR high rejection (C+D >= 15%)
  const highRiskLogAlerts = useMemo(() => {
    return includedProjectRows
      .filter((row) => {
        if (!row.hasLog || !row.hasSummary) return false;
        const pendingRatio = row.totalRows > 0 ? (row.pendingCount / row.totalRows) * 100 : 0;
        const rejectedRatio = row.totalRows > 0 ? (row.rejectedCount / row.totalRows) * 100 : 0;
        return row.isStale || pendingRatio >= 20 || rejectedRatio >= 15;
      })
      .map((row) => {
        const pendingRatio = row.totalRows > 0 ? Math.round((row.pendingCount / row.totalRows) * 100) : 0;
        const rejectedRatio = row.totalRows > 0 ? Math.round((row.rejectedCount / row.totalRows) * 100) : 0;
        return { row, pendingRatio, rejectedRatio };
      })
      .sort(
        (a, b) =>
          Number(b.row.isStale) - Number(a.row.isStale) ||
          b.pendingRatio + b.rejectedRatio - (a.pendingRatio + a.rejectedRatio)
      );
  }, [includedProjectRows]);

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

  // Status distribution segments
  const statusSegments = useMemo(() => {
    const total = Math.max(1, kpis.totalRows);
    const items = [
      {
        code: 'A',
        label: 'معتمد (A)',
        count: kpis.statusCounts.A,
        pct: Math.round((kpis.statusCounts.A / total) * 100),
        barClass: 'bg-[#10B981]',
        swatchClass: 'bg-[#10B981]'
      },
      {
        code: 'B',
        label: 'معتمد بملاحظات (B)',
        count: kpis.statusCounts.B,
        pct: Math.round((kpis.statusCounts.B / total) * 100),
        barClass: 'bg-[#34D399]',
        swatchClass: 'bg-[#34D399]'
      },
      {
        code: 'W',
        label: 'قيد المراجعة (W)',
        count: kpis.statusCounts.W,
        pct: Math.round((kpis.statusCounts.W / total) * 100),
        barClass: 'bg-[#F59E0B]',
        swatchClass: 'bg-[#F59E0B]'
      },
      {
        code: 'C',
        label: 'إعادة تقديم (C)',
        count: kpis.statusCounts.C,
        pct: Math.round((kpis.statusCounts.C / total) * 100),
        barClass: 'bg-[#F97316]',
        swatchClass: 'bg-[#F97316]'
      },
      {
        code: 'D',
        label: 'مرفوض (D)',
        count: kpis.statusCounts.D,
        pct: Math.round((kpis.statusCounts.D / total) * 100),
        barClass: 'bg-[#EF4444]',
        swatchClass: 'bg-[#EF4444]'
      },
      {
        code: 'H',
        label: 'معلّق (H)',
        count: kpis.statusCounts.H,
        pct: Math.round((kpis.statusCounts.H / total) * 100),
        barClass: 'bg-[#FB923C]',
        swatchClass: 'bg-[#FB923C]'
      }
    ];
    if (kpis.statusCounts.OTHER > 0) {
      items.push({
        code: 'OTHER',
        label: 'حالات أخرى',
        count: kpis.statusCounts.OTHER,
        pct: Math.round((kpis.statusCounts.OTHER / total) * 100),
        barClass: 'bg-[#94A3B8]',
        swatchClass: 'bg-[#94A3B8]'
      });
    }
    return items;
  }, [kpis]);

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
    <div className="w-full space-y-2.5 sm:space-y-5 bg-[#F8FAFC] dark:bg-transparent p-1 sm:p-5 dark:p-0 rounded-2xl text-[#0F172A] dark:text-[#F4F4F5]">
      {/* Top Executive Toolbar */}
      <div className="bg-white dark:bg-[#141414] border border-[#E2E8F0] dark:border-[#2E2E2E] dark:border-r-4 dark:border-r-[#F59E0B] shadow-sm dark:shadow-none rounded-xl sm:rounded-2xl p-2.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 sm:gap-4">
          <div className="flex items-center sm:items-start gap-2 sm:gap-3 min-w-0">
            <div className="w-6 h-6 sm:w-10 sm:h-10 rounded-md sm:rounded-lg bg-[#EFF6FF] dark:bg-[#F59E0B]/10 border border-[#BFDBFE] dark:border-[#F59E0B]/25 text-[#1D4ED8] dark:text-[#F59E0B] flex items-center justify-center shrink-0 sm:mt-0.5">
              <BarChart3 className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[12.5px] sm:text-xl font-extrabold text-[#0F172A] dark:text-[#F4F4F5] tracking-tight leading-tight">
                لوحة تحليل اللوجات
              </h1>
              <p className="text-[10px] sm:text-sm text-[#64748B] dark:text-[#A1A1AA] mt-0.5 leading-tight sm:leading-snug truncate sm:whitespace-normal">
                <span className="hidden sm:inline">رؤية تنفيذية موحّدة لشيتات اللوج المرفوعة عبر </span>
                <span className="font-mono font-bold text-[#0F172A] dark:text-[#F4F4F5] tabular-nums">
                  {kpis.totalProjects}
                </span>{' '}
                <span>مشروع</span>
                {standaloneProjects.length > 0 && sourceScope === 'all' && (
                  <span className="text-[#1D4ED8] dark:text-[#F59E0B] font-semibold">
                    {' '}
                    (<span className="font-mono tabular-nums">{standaloneProjects.length}</span> مستقل)
                  </span>
                )}
                {kpis.excludedProjectsCount > 0 && (
                  <span className="text-[#1D4ED8] dark:text-[#F59E0B] font-semibold">
                    {' '}
                    (<span className="hidden sm:inline">تم </span>استبعاد{' '}
                    <span className="font-mono tabular-nums">{kpis.excludedProjectsCount}</span>
                    <span className="hidden sm:inline"> مؤقتاً</span>)
                  </span>
                )}
                {kpis.latestUpdateIso && (
                  <span className="text-[#64748B] dark:text-[#A1A1AA]">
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
                    ? 'bg-[#EFF6FF] dark:bg-[#F59E0B]/10 border-[#BFDBFE] dark:border-[#F59E0B]/35 text-[#1D4ED8] dark:text-[#F59E0B]'
                    : 'bg-white dark:bg-[#1A1A1A] border-[#E2E8F0] dark:border-[#262626] text-[#475569] dark:text-[#F4F4F5] hover:bg-[#EFF6FF] dark:hover:bg-[#222222] hover:border-[#BFDBFE] dark:hover:border-[#333333] hover:text-[#1D4ED8] dark:hover:text-[#F5B301]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">نطاق المشاريع</span>
                {kpis.excludedProjectsCount > 0 && (
                  <span
                    dir="ltr"
                    className="font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#BFDBFE] dark:bg-[#F59E0B]/20 text-[#1D4ED8] dark:text-[#F59E0B] text-[9.5px] sm:text-[10px] leading-none"
                  >
                    -{kpis.excludedProjectsCount}
                  </span>
                )}
              </button>

              {isExcludeMenuOpen && (
                <div className="fixed inset-x-3 top-20 sm:inset-auto sm:absolute sm:left-0 sm:top-full sm:mt-2 sm:w-80 z-40 bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] rounded-xl shadow-xl dark:shadow-black/60 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0] dark:border-[#262626]">
                    <span className="text-xs font-extrabold text-[#0F172A] dark:text-[#F4F4F5]">
                      المشاريع الداخلة في التحليل
                    </span>
                    {kpis.excludedProjectsCount > 0 && (
                      <button
                        type="button"
                        onClick={clearExcludedProjects}
                        className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#F59E0B] hover:underline cursor-pointer"
                      >
                        تضمين الكل
                      </button>
                    )}
                  </div>

                  {pilotProject && (
                    <button
                      type="button"
                      onClick={() => toggleProjectExcluded(pilotProject.id)}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#EFF6FF] dark:bg-[#F59E0B]/10 hover:bg-[#DBEAFE] dark:hover:bg-[#F59E0B]/15 border border-[#BFDBFE] dark:border-[#F59E0B]/30 text-xs font-bold text-[#1D4ED8] dark:text-[#F59E0B] cursor-pointer"
                    >
                      <span>
                        {effectiveExcludedIds.has(pilotProject.id)
                          ? `إعادة تضمين مشروع «${pilotProject.name}»`
                          : `استبعاد المشروع التجريبي «${pilotProject.name}»`}
                      </span>
                      <span className="text-[10px] font-mono text-[#1D4ED8] dark:text-[#F59E0B]">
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
                          className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[#EFF6FF] dark:hover:bg-[#1A1A1A] cursor-pointer text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={included}
                              onChange={() => toggleProjectExcluded(row.project.id)}
                              className="w-3.5 h-3.5 rounded border-[#CBD5E1] dark:border-[#333333] text-[#2563EB] dark:text-[#F59E0B] accent-[#2563EB] dark:accent-[#F59E0B] focus:ring-[#2563EB] dark:focus:ring-[#F59E0B] cursor-pointer shrink-0"
                            />
                            <span className="truncate font-semibold text-[#0F172A] dark:text-[#F4F4F5]">
                              {row.project.name}
                            </span>
                            {row.isStandalone && (
                              <span className="px-1.5 py-0.2 rounded bg-[#EFF6FF] dark:bg-[#F59E0B]/15 text-[#1D4ED8] dark:text-[#F59E0B] text-[9.5px] font-bold shrink-0">
                                مستقل
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#A1A1AA] shrink-0">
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
                className="inline-flex items-center justify-center gap-1.5 h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-[#BFDBFE] dark:border-[#F59E0B]/35 bg-[#EFF6FF] dark:bg-[#F59E0B]/10 hover:bg-[#DBEAFE] dark:hover:bg-[#F59E0B]/20 text-[#1D4ED8] dark:text-[#F59E0B] text-[11px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span>مركز الرفع</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void refreshFromCloud()}
              disabled={isLoadingCloud}
              className="inline-flex items-center justify-center gap-1.5 h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-[#E2E8F0] dark:border-[#262626] bg-white dark:bg-[#1A1A1A] hover:bg-[#EFF6FF] dark:hover:bg-[#222222] hover:border-[#BFDBFE] dark:hover:border-[#333333] text-[#475569] dark:text-[#F4F4F5] hover:text-[#1D4ED8] dark:hover:text-[#F59E0B] text-[11px] sm:text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingCloud ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportPdf()}
              disabled={isExportingPdf || includedProjectRows.length === 0}
              className="inline-flex items-center justify-center gap-1.5 h-8.5 sm:h-9 px-3 sm:px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#DC2626] dark:hover:bg-[#B91C1C] text-white text-[11px] sm:text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shadow-sm dark:shadow-none"
            >
              {isExportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              <span>{isExportingPdf ? 'جاري التجهيز...' : 'تصدير PDF'}</span>
            </button>
          </div>
        </div>

        {/* Source Scope Switcher (visible when standalone logs exist) */}
        {standaloneProjects.length > 0 && (
          <div className="mt-2.5 pt-2.5 border-t border-[#F1F5F9] dark:border-[#222222] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#64748B] dark:text-[#A1A1AA]">
              مصدر البيانات المعروضة:
            </span>
            <div className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex items-center p-0.5 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1A1A] border border-[#E2E8F0] dark:border-[#262626] gap-0.5">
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
                      ? 'bg-[#2563EB] dark:bg-[#F59E0B] text-white dark:text-[#0A0A0A]'
                      : 'text-[#475569] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-[#F4F4F5]'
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
          <div className="mt-3 flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FFFBEB] dark:bg-[#F59E0B]/10 border border-[#FDE68A] dark:border-[#F59E0B]/30 text-xs font-semibold text-[#B45309] dark:text-[#FBBF24]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#F59E0B]" />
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
        <div className="bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] shadow-sm dark:shadow-none rounded-xl p-10 text-center space-y-3">
          <Building2 className="w-10 h-10 text-[#CBD5E1] dark:text-[#52525B] mx-auto" />
          <div>
            <h2 className="text-base font-extrabold text-[#0F172A] dark:text-[#F4F4F5]">
              لا توجد مشاريع أو شيتات لوج مرفوعة حالياً
            </h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-[#A1A1AA] mt-1 max-w-md mx-auto">
              يمكنك إضافة أي مشروع مستقل ورفع شيت الإكسل الخاص به من مركز رفع اللوجات ليتم تحليله وعرضه هنا تلقائياً.
            </p>
          </div>
          {canOpenUploadCenter && (
            <button
              type="button"
              onClick={() => onOpenUploadCenter?.()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#F59E0B] dark:hover:bg-[#D97706] text-white dark:text-[#0A0A0A] text-xs font-extrabold cursor-pointer transition-colors"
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
                className="h-36 rounded-2xl bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] shadow-sm dark:shadow-none p-4 animate-pulse"
              >
                <div className="h-3 w-24 bg-[#E2E8F0] dark:bg-[#262626] rounded mb-4" />
                <div className="h-7 w-20 bg-[#E2E8F0] dark:bg-[#262626] rounded mb-2" />
                <div className="h-2.5 w-32 bg-[#F1F5F9] dark:bg-[#1A1A1A] rounded" />
              </div>
            ))}
          </div>
          <div className="h-72 rounded-xl bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] shadow-sm dark:shadow-none animate-pulse" />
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
              note={`${kpis.approvedCount.toLocaleString('en-US')} بند معتمد (A: ${kpis.statusCounts.A.toLocaleString('en-US')} · B: ${kpis.statusCounts.B.toLocaleString('en-US')})`}
              icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
              tint="teal"
            />

            {/* KPI 3: Pending (W) */}
            <GlassKpiCard
              title="قيد المراجعة (W)"
              value={kpis.pendingCount.toLocaleString('en-US')}
              largeNumber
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
              spanTwoTablet
              calmGrayNote
              headerAction={
                <span className="font-mono tabular-nums text-[10.5px] font-bold text-[#1D4ED8] dark:text-[#F59E0B] bg-[#EFF6FF] dark:bg-[#F59E0B]/10 border border-[#BFDBFE] dark:border-[#F59E0B]/25 px-1.5 py-0.5 rounded-md shrink-0">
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

          {/* Automatic Log Freshness & High-Backlog Alert Strip */}
          {highRiskLogAlerts.length > 0 && (
            <section className="bg-amber-50/70 dark:bg-[#17130E] border border-amber-200 dark:border-amber-900/50 rounded-2xl p-3.5 sm:p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-[#F59E0B] shrink-0" />
                  <h2 className="text-xs sm:text-sm font-extrabold text-amber-950 dark:text-[#F4F4F5]">
                    تنبيهات متابعة اللوجات ({highRiskLogAlerts.length} مشروع يحتاج مراجعة)
                  </h2>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-bold text-amber-900 dark:text-amber-300">
                  <span>حد تأخر تحديث اللوج:</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={staleDaysThreshold}
                    onChange={(e) => handleUpdateStaleDays(parseInt(e.target.value, 10) || 7)}
                    aria-label="حد أيام تأخر تحديث اللوج"
                    className="w-12 h-7 px-1.5 rounded-lg bg-white dark:bg-[#1E1E1E] border border-amber-300 dark:border-[#333333] text-center font-mono font-extrabold text-slate-900 dark:text-white"
                  />
                  <span>أيام</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {highRiskLogAlerts.slice(0, 6).map(({ row, pendingRatio, rejectedRatio }) => (
                  <button
                    key={`risk-${row.project.id}`}
                    type="button"
                    onClick={() => canOpenRowAction(row.project.id) && handleOpenRowAction(row.project.id)}
                    className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#121212] border border-amber-200/90 dark:border-[#2C2C2C] hover:border-amber-400 dark:hover:border-[#F59E0B] text-right transition-colors cursor-pointer flex items-center gap-2 text-[11px]"
                  >
                    <span className="font-extrabold text-slate-900 dark:text-[#F4F4F5] max-w-[140px] truncate">
                      {row.project.name}
                    </span>
                    <div className="flex items-center gap-1 font-mono tabular-nums">
                      {row.isStale && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300 text-[10px] font-bold">
                          تحديث {formatRelativeDaysAr(row.daysSinceUpdate)}
                        </span>
                      )}
                      {pendingRatio >= 20 && (
                        <span className="px-1.5 py-0.5 rounded bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300 text-[10px] font-bold">
                          W {pendingRatio}%
                        </span>
                      )}
                      {rejectedRatio >= 15 && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300 text-[10px] font-bold">
                          C+D {rejectedRatio}%
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Status Breakdown Strip */}
          {kpis.totalRows > 0 && (
            <section className="bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] shadow-sm dark:shadow-none rounded-2xl p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <h2 className="text-xs sm:text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F5]">
                  التوزيع الإجمالي لحالات الاعتماد عبر جميع المشاريع
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#A1A1AA]">
                  {kpis.totalRows.toLocaleString('en-US')} بند فعلي
                </span>
              </div>

              <div className="w-full h-3 rounded-md bg-[#F1F5F9] dark:bg-[#262626] overflow-hidden flex">
                {statusSegments.map((seg) =>
                  seg.count > 0 ? (
                    <div
                      key={seg.code}
                      style={{ width: `${(seg.count / Math.max(1, kpis.totalRows)) * 100}%` }}
                      className={`${seg.barClass} h-full transition-all`}
                      title={`${seg.label}: ${seg.count.toLocaleString('en-US')} (${seg.pct}%)`}
                    />
                  ) : null
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                {statusSegments.map((seg) => (
                  <div key={seg.code} className="flex items-center gap-1.5 text-xs">
                    <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${seg.swatchClass}`} />
                    <span className="text-[#475569] dark:text-[#A1A1AA] font-semibold">
                      {seg.label}:
                    </span>
                    <span className="font-mono font-bold tabular-nums text-[#0F172A] dark:text-[#F4F4F5]">
                      {seg.count.toLocaleString('en-US')}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#64748B] dark:text-[#A1A1AA]">
                      ({seg.pct}%)
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Per-Project Donut Summary Cards Grid */}
          {chartData.length > 0 && (
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {chartData.map((item) => {
                const knownSum = item.approved + item.pending + item.rejected + item.hold;
                const otherCount = Math.max(0, item.total - knownSum);
                const slices = [
                  { name: 'معتمد (A+B)', value: item.approved, color: '#10C982' },
                  { name: 'مراجعة (W)', value: item.pending, color: '#F5B301' },
                  { name: 'مرفوض (C+D)', value: item.rejected, color: '#F44664' },
                  { name: 'معلّق (H)', value: item.hold, color: '#A855F7' },
                  ...(otherCount > 0
                    ? [{ name: 'أخرى', value: otherCount, color: '#64748B' }]
                    : [])
                ].filter((s) => s.value > 0);

                const canOpen = canOpenRowAction(item.projectId);
                const rateBadgeTone =
                  item.approvalRatePrecise >= 75
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-[#10D189] dark:border-emerald-500/35'
                    : item.approvalRatePrecise >= 45
                      ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/35'
                      : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/35';

                const legendStats = [
                  { label: 'معتمد', value: item.approved, color: '#10C982' },
                  { label: 'مراجعة', value: item.pending, color: '#F5B301' },
                  { label: 'مرفوض', value: item.rejected, color: '#F44664' },
                  { label: 'معلّق', value: item.hold, color: '#A855F7' }
                ];

                return (
                  <article
                    key={`donut-card-${item.projectId}`}
                    onClick={canOpen ? () => handleOpenRowAction(item.projectId) : undefined}
                    className={`bg-white dark:bg-[#11151B] border border-[#D8E1EE] dark:border-[#232A33] shadow-xs dark:shadow-none rounded-2xl p-5 flex flex-col justify-between transition-all ${
                      canOpen
                        ? 'cursor-pointer hover:border-blue-300 dark:hover:border-[#343E4C] hover:shadow-sm dark:hover:shadow-none'
                        : ''
                    }`}
                  >
                    {/* Top Row: Project Name + Last Updated + Approval Rate Badge */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h3
                          className="text-[15px] font-extrabold text-[#0F172A] dark:text-[#F4F4F5] truncate leading-snug"
                          title={item.fullName}
                        >
                          {item.fullName}
                        </h3>
                        <p className="text-xs font-medium text-[#64748B] dark:text-[#8E99A8] mt-1">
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
                                  className="bg-white dark:bg-[#1A2029] border border-[#D8E1EE] dark:border-[#2F3946] rounded-xl shadow-lg px-3 py-2 text-xs text-[#0F172A] dark:text-[#F4F4F5] flex items-center gap-2"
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
                        <span className="text-xs font-semibold text-[#64748B] dark:text-[#8E99A8]">
                          الإجمالي
                        </span>
                        <span
                          dir="ltr"
                          className="text-2xl font-extrabold font-mono tabular-nums text-[#0F172A] dark:text-white tracking-tight mt-0.5"
                        >
                          {item.total.toLocaleString('en-US')}
                        </span>
                      </div>
                    </div>

                    {/* Hairline Divider */}
                    <div className="border-t border-[#E2E8F0] dark:border-[#232A33] mb-3.5" />

                    {/* 2x2 Status Breakdown Grid */}
                    <div className="grid grid-cols-2 gap-2.5">
                      {legendStats.map((stat) => (
                        <div
                          key={stat.label}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8FAFC] dark:bg-[#161B22] border border-[#E2E8F0] dark:border-[#242B35]"
                        >
                          <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#475569] dark:text-[#CBD5E1] whitespace-nowrap">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: stat.color }}
                            />
                            <span>{stat.label}</span>
                          </span>
                          <span
                            dir="ltr"
                            className="font-mono tabular-nums text-xs sm:text-[13px] font-extrabold text-[#0F172A] dark:text-white"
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
            <section className="bg-white dark:bg-[#121212] border border-blue-200 dark:border-[#F59E0B]/35 shadow-sm dark:shadow-none rounded-2xl p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitCompareArrows className="w-4 h-4 text-blue-600 dark:text-[#F59E0B] shrink-0" />
                  <h2 className="text-xs sm:text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F5]">
                    مقارنة متقدمة جنباً إلى جنب ({comparedRows.length} مشاريع)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setCompareProjectIds([])}
                  className="text-[11px] font-bold text-slate-500 dark:text-[#A1A1AA] hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center gap-1 cursor-pointer"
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
                        className="rounded-xl p-3.5 bg-[#F8FAFC] dark:bg-[#171717] border border-[#E2E8F0] dark:border-[#262626] space-y-2.5 flex flex-col justify-between"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F5] truncate">
                              {row.project.name}
                            </div>
                            <div className="text-[10.5px] text-[#64748B] dark:text-[#A1A1AA] mt-0.5">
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
                            <span className="text-[#64748B] dark:text-[#A1A1AA]">نسبة الاعتماد</span>
                            <span
                              dir="ltr"
                              className={`font-mono font-extrabold tabular-nums inline-flex items-center gap-1 ${
                                isTopApproval
                                  ? 'text-emerald-600 dark:text-[#34D399]'
                                  : 'text-[#0F172A] dark:text-[#F4F4F5]'
                              }`}
                            >
                              {row.approvalRate}%
                              {isTopApproval && (
                                <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-[#34D399] font-sans">
                                  الأعلى
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A1A1AA]">إجمالي البنود</span>
                            <span dir="ltr" className="font-mono font-bold tabular-nums text-[#0F172A] dark:text-[#F4F4F5]">
                              {row.totalRows.toLocaleString('en-US')} ({row.sheetsCount} شيت)
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A1A1AA]">مراجعة (W)</span>
                            <span dir="ltr" className="font-mono font-bold tabular-nums text-amber-600 dark:text-[#F5B301]">
                              {row.pendingCount.toLocaleString('en-US')} ({pendingPct}%)
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A1A1AA]">مرفوض (C+D)</span>
                            <span dir="ltr" className="font-mono font-bold tabular-nums text-rose-600 dark:text-[#F87171]">
                              {row.rejectedCount.toLocaleString('en-US')} ({rejectedPct}%)
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#64748B] dark:text-[#A1A1AA]">معلّق (H)</span>
                            <span dir="ltr" className="font-mono font-bold tabular-nums text-purple-600 dark:text-purple-400">
                              {row.holdCount.toLocaleString('en-US')}
                            </span>
                          </div>
                        </div>

                        {canOpenRowAction(row.project.id) && (
                          <button
                            type="button"
                            onClick={() => handleOpenRowAction(row.project.id)}
                            className="w-full py-1.5 rounded-lg bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#2A2A2A] hover:border-blue-400 dark:hover:border-[#F59E0B] text-[11px] font-bold text-blue-600 dark:text-[#F59E0B] inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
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
          <section className="bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] shadow-sm dark:shadow-none rounded-2xl overflow-hidden">
            <div className="p-3 sm:p-5 border-b border-[#E2E8F0] dark:border-[#262626] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-3">
              <div className="hidden md:block">
                <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F4F4F5]">
                  جدول مقارنة المشاريع (<span className="font-mono tabular-nums">{displayedProjectRows.length}</span>)
                </h2>
                <p className="text-xs text-[#64748B] dark:text-[#A1A1AA] mt-0.5">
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
                  <Search className="w-3.5 h-3.5 text-[#64748B] dark:text-[#A1A1AA] absolute right-2.5 top-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="بحث باسم المشروع أو الملف..."
                    className="w-full h-9 sm:h-8.5 pr-8 pl-3 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1A1A] border border-[#E2E8F0] dark:border-[#262626] text-xs text-[#0F172A] dark:text-[#F4F4F5] placeholder:text-[#94A3B8] dark:placeholder:text-[#71717A] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#F59E0B]/30 focus:border-[#2563EB] dark:focus:border-[#F59E0B]"
                  />
                </div>

                {/* Freshness Time-Window Filter */}
                <div className="flex-1 sm:flex-initial inline-flex items-center gap-1 h-9 sm:h-8.5 px-2 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1A1A] border border-[#E2E8F0] dark:border-[#262626]">
                  <Calendar className="w-3.5 h-3.5 text-[#64748B] dark:text-[#A1A1AA] shrink-0" />
                  <select
                    aria-label="تصفية اللوجات حسب حداثة التحديث"
                    value={freshnessFilter}
                    onChange={(e) => setFreshnessFilter(e.target.value as LogFreshnessFilter)}
                    className="w-full bg-transparent text-[11px] font-bold text-[#0F172A] dark:text-[#F4F4F5] focus:outline-none cursor-pointer"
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
                        ? 'bg-blue-600 text-white border-blue-600 dark:bg-[#F59E0B] dark:text-[#0A0A0A] dark:border-[#F59E0B]'
                        : 'bg-white dark:bg-[#1A1A1A] text-[#475569] dark:text-[#D4D4D8] border-[#E2E8F0] dark:border-[#262626] hover:border-blue-400 dark:hover:border-[#F59E0B]'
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
                <div className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex items-center p-0.5 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1A1A] border border-[#E2E8F0] dark:border-[#262626] gap-0.5">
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
                          ? 'bg-[#2563EB] dark:bg-[#F59E0B] text-white dark:text-[#0A0A0A] shadow-2xs dark:shadow-none'
                          : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-[#F4F4F5]'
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
              <div className="p-8 text-center text-xs sm:text-sm text-[#64748B] dark:text-[#A1A1AA]">
                لا توجد مشاريع مطابقة لخيارات البحث أو التصفية الحالية.
              </div>
            ) : (
              <>
                {/* Sleek Mobile Project Log Cards (Zero Horizontal Scroll on Phones) */}
                <div className="sm:hidden divide-y divide-[#F1F5F9] dark:divide-[#262626]">
                  {displayedProjectRows.map((row) => {
                    const total = Math.max(1, row.totalRows);
                    const appPct = row.hasSummary ? (row.approvedCount / total) * 100 : 0;
                    const penPct = row.hasSummary ? (row.pendingCount / total) * 100 : 0;
                    const rejPct = row.hasSummary ? (row.rejectedCount / total) * 100 : 0;

                    return (
                      <div
                        key={`mob-log-${row.project.id}`}
                        className="p-2.5 space-y-1.5 hover:bg-[#EFF6FF]/40 dark:hover:bg-[#161616] transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11.5px] font-extrabold text-[#0F172A] dark:text-[#F4F4F5] truncate">
                                {row.project.name}
                              </span>
                              {row.isStandalone && (
                                <span className="px-1.5 py-0.2 rounded bg-[#EFF6FF] dark:bg-[#F59E0B]/15 border border-[#BFDBFE] dark:border-[#F59E0B]/30 text-[#1D4ED8] dark:text-[#F59E0B] text-[9px] font-bold shrink-0">
                                  لوج مستقل
                                </span>
                              )}
                            </div>
                            {!row.hasLog && (
                              <div className="mt-0.5 text-[10px] text-[#DC2626] dark:text-[#F87171] font-semibold">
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
                                      ? 'text-[#059669] dark:text-[#34D399]'
                                      : row.approvalRate >= 45
                                        ? 'text-[#D97706] dark:text-[#FBBF24]'
                                        : 'text-[#DC2626] dark:text-[#F87171]'
                                  }`}
                                >
                                  {row.approvalRate}%
                                </div>
                                <div className="text-[9.5px] text-[#64748B] dark:text-[#A1A1AA] mt-0.5">
                                  {row.totalRows.toLocaleString('en-US')} بند
                                </div>
                              </div>
                            )}
                            {canOpenRowAction(row.project.id) && (
                              <button
                                type="button"
                                onClick={() => handleOpenRowAction(row.project.id)}
                                className="px-2 py-1 rounded-lg border border-[#BFDBFE] dark:border-[#F59E0B]/30 bg-[#EFF6FF] dark:bg-[#F59E0B]/10 text-[#1D4ED8] dark:text-[#F59E0B] text-[10.5px] font-bold inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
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
                            <div className="w-full h-1.5 rounded-full bg-[#F1F5F9] dark:bg-[#262626] overflow-hidden flex">
                              {appPct > 0 && (
                                <div
                                  style={{ width: `${appPct}%` }}
                                  className="bg-[#10B981] dark:bg-[#34D399] h-full"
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
                                  className="bg-[#EF4444] dark:bg-[#F87171] h-full"
                                />
                              )}
                            </div>
                            <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums">
                              <span className="text-[#059669] dark:text-[#34D399] font-semibold">
                                A+B: {row.approvedCount.toLocaleString('en-US')}
                              </span>
                              <span className="text-[#D97706] dark:text-[#FBBF24] font-semibold">
                                W: {row.pendingCount.toLocaleString('en-US')}
                              </span>
                              <span className="text-[#DC2626] dark:text-[#F87171] font-semibold">
                                C+D: {row.rejectedCount.toLocaleString('en-US')}
                              </span>
                              <span className="text-[#64748B] dark:text-[#A1A1AA]">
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
                      <tr className="bg-[#F8FAFC] dark:bg-[#161616] border-b border-[#E2E8F0] dark:border-[#262626] text-[11px] font-extrabold text-[#475569] dark:text-[#A1A1AA]">
                        <th className="py-2.5 px-3 text-center whitespace-nowrap w-10" title="تحديد للمقارنة">
                          مقارنة
                        </th>
                        <th className="py-2.5 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('name')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F59E0B] cursor-pointer"
                          >
                            <span>المشروع</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        <th className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('updatedAt')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F59E0B] cursor-pointer"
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
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F59E0B] cursor-pointer"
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
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F59E0B] cursor-pointer"
                          >
                            <span>مراجعة (W)</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        <th className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('rejectedCount')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F59E0B] cursor-pointer"
                          >
                            <span>مرفوض (C+D)</span>
                            <ArrowDownUp className="w-3 h-3 opacity-60" />
                          </button>
                        </th>
                        <th className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleSortColumn('approvalRate')}
                            className="inline-flex items-center gap-1 hover:text-[#1D4ED8] dark:hover:text-[#F59E0B] cursor-pointer"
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
                    <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#262626] text-xs">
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

          {/* Bottom Split: Document Categories + Bottlenecks & Freshness Radar */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Document Type / Sheet Categories Analysis (7 cols) */}
            <section className="xl:col-span-7 bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] shadow-sm dark:shadow-none rounded-2xl overflow-hidden flex flex-col">
              <div className="hidden md:block p-4 sm:p-5 border-b border-[#E2E8F0] dark:border-[#262626]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Filter className="w-4 h-4 text-[#2563EB] dark:text-[#F59E0B] shrink-0" />
                    <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-[#F4F4F5]">
                      التحليل المجمّع حسب نوع المستند / الشيت
                    </h2>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md bg-[#EFF6FF] dark:bg-[#F59E0B]/10 border border-[#BFDBFE] dark:border-[#F59E0B]/25 text-[#1D4ED8] dark:text-[#F59E0B] font-bold">
                    {categories.length} تصنيف
                  </span>
                </div>
                <p className="text-xs text-[#64748B] dark:text-[#A1A1AA] mt-1">
                  تجميع تلقائي للشيتات المتشابهة (IR، SD، MIR، RFI، MOS...) عبر المشاريع — اضغط على أي تصنيف لعرض مساهمة كل مشروع.
                </p>
              </div>

              {categories.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#64748B] dark:text-[#A1A1AA] flex-1 flex flex-col items-center justify-center">
                  <FolderOpen className="w-8 h-8 text-[#CBD5E1] dark:text-[#52525B] mb-2" />
                  <span>لا توجد شيتات محلّلة بعد لعرض توزيع الأنواع.</span>
                </div>
              ) : (
                <div className="divide-y divide-[#F1F5F9] dark:divide-[#262626]">
                  {categories.map((cat) => {
                    const isExpanded = expandedCategoryCode === cat.code;
                    const total = Math.max(1, cat.totalRows);
                    const appPct = (cat.approvedCount / total) * 100;
                    const penPct = (cat.pendingCount / total) * 100;
                    const rejPct = (cat.rejectedCount / total) * 100;

                    return (
                      <div key={cat.code}>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCategoryCode(isExpanded ? null : cat.code)
                          }
                          aria-expanded={isExpanded}
                          className="w-full text-right px-4 sm:px-5 py-3 hover:bg-[#EFF6FF]/50 dark:hover:bg-[#1A1A1A] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="w-12 text-center py-0.5 rounded bg-[#EFF6FF] dark:bg-[#F59E0B]/10 border border-[#BFDBFE] dark:border-[#F59E0B]/25 font-mono text-[11px] font-extrabold text-[#1D4ED8] dark:text-[#F59E0B] shrink-0">
                                {cat.code}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#F4F4F5] truncate">
                                  {cat.labelAr}
                                </div>
                                <div className="text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
                                  <span className="font-mono tabular-nums">{cat.projectsCount}</span> مشروع ·{' '}
                                  <span className="font-mono tabular-nums">{cat.sheetsCount}</span> شيت
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 sm:gap-4 shrink-0">
                              <div className="text-left">
                                <div className="font-mono text-xs sm:text-sm font-extrabold tabular-nums text-[#0F172A] dark:text-[#F4F4F5]">
                                  {cat.totalRows.toLocaleString('en-US')}
                                </div>
                                <div
                                  className={`font-mono text-[11px] font-bold tabular-nums ${
                                    cat.approvalRate >= 75
                                      ? 'text-[#059669] dark:text-[#34D399]'
                                      : cat.approvalRate >= 45
                                        ? 'text-[#D97706] dark:text-[#FBBF24]'
                                        : 'text-[#DC2626] dark:text-[#F87171]'
                                  }`}
                                >
                                  {cat.approvalRate}% اعتماد
                                </div>
                              </div>
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-[#64748B] dark:text-[#A1A1AA]" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-[#64748B] dark:text-[#A1A1AA]" />
                              )}
                            </div>
                          </div>

                          {/* Compact proportional stacked progress bar */}
                          <div className="mt-2.5 flex items-center gap-3">
                            <div className="flex-1 h-2 rounded-xs bg-[#F1F5F9] dark:bg-[#262626] overflow-hidden flex">
                              {appPct > 0 && (
                                <div
                                  style={{ width: `${appPct}%` }}
                                  className="bg-[#10B981] dark:bg-[#34D399] h-full"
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
                                  className="bg-[#EF4444] dark:bg-[#F87171] h-full"
                                />
                              )}
                            </div>
                            <div className="hidden sm:flex items-center gap-2.5 text-[11px] font-mono tabular-nums shrink-0">
                              <span className="text-[#059669] dark:text-[#34D399] font-semibold">
                                A/B:{cat.approvedCount}
                              </span>
                              <span className="text-[#D97706] dark:text-[#FBBF24] font-semibold">
                                W:{cat.pendingCount}
                              </span>
                              <span className="text-[#DC2626] dark:text-[#F87171] font-semibold">
                                C/D:{cat.rejectedCount}
                              </span>
                            </div>
                          </div>
                        </button>

                        {/* Expanded per-project breakdown */}
                        {isExpanded && (
                          <div className="bg-[#F8FAFC] dark:bg-[#0F0F0F] border-t border-[#E2E8F0] dark:border-[#262626] px-4 sm:px-5 py-2.5 space-y-1.5">
                            {cat.contributions.map((contrib) => (
                              <div
                                key={contrib.projectId}
                                className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b last:border-b-0 border-[#E2E8F0] dark:border-[#262626] text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-bold text-[#0F172A] dark:text-[#F4F4F5] truncate">
                                    {contrib.projectName}
                                  </div>
                                  <div className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] truncate">
                                    {contrib.sheetNames.join(' · ')}
                                  </div>
                                </div>
                                <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums shrink-0">
                                  <span className="font-bold text-[#0F172A] dark:text-[#F4F4F5]">
                                    {contrib.totalRows}
                                  </span>
                                  <span className="text-[#059669] dark:text-[#34D399] font-semibold">
                                    {contrib.approvalRate}%
                                  </span>
                                  <span className="text-[#D97706] dark:text-[#FBBF24] font-semibold">
                                    W:{contrib.pendingCount}
                                  </span>
                                  <span className="text-[#DC2626] dark:text-[#F87171] font-semibold">
                                    C/D:{contrib.rejectedCount}
                                  </span>
                                  {canOpenRowAction(contrib.projectId) && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenRowAction(contrib.projectId)}
                                      className="text-[#1D4ED8] dark:text-[#F59E0B] hover:underline font-sans font-bold cursor-pointer inline-flex items-center gap-0.5"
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
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Right Column: Bottlenecks + Freshness Alerts (5 cols) */}
            <div className="xl:col-span-5 space-y-5">
              {/* Bottlenecks Radar */}
              <section className="bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] shadow-sm dark:shadow-none rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-[#E2E8F0] dark:border-[#262626] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#EF4444] dark:text-[#F87171] shrink-0" />
                    <h2 className="text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F5]">
                      رادار الاختناقات
                    </h2>
                  </div>

                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F5F9] dark:bg-[#1A1A1A] border border-[#E2E8F0] dark:border-[#262626]">
                    <button
                      type="button"
                      onClick={() => setBottleneckMode('rejected')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                        bottleneckMode === 'rejected'
                          ? 'bg-[#2563EB] dark:bg-[#F59E0B] text-white dark:text-[#0A0A0A] shadow-2xs dark:shadow-none'
                          : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-[#F4F4F5]'
                      }`}
                    >
                      الأعلى رفضاً (C+D)
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottleneckMode('pending')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                        bottleneckMode === 'pending'
                          ? 'bg-[#2563EB] dark:bg-[#F59E0B] text-white dark:text-[#0A0A0A] shadow-2xs dark:shadow-none'
                          : 'bg-[#F1F5F9] dark:bg-transparent text-[#475569] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-[#F4F4F5]'
                      }`}
                    >
                      الأعلى انتظاراً (W)
                    </button>
                  </div>
                </div>

                {activeBottlenecks.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#A1A1AA]">
                    {bottleneckMode === 'rejected'
                      ? 'لا توجد بنود مرفوضة (C/D) مسجّلة في الشيتات المحلّلة حالياً.'
                      : 'لا توجد بنود معلّقة للمراجعة (W) في الشيتات المحلّلة حالياً.'}
                  </div>
                ) : (
                  <div className="divide-y divide-[#F1F5F9] dark:divide-[#262626]">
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
                          className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#EFF6FF]/50 dark:hover:bg-[#1A1A1A] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-[#0F172A] dark:text-[#F4F4F5] truncate">
                              {item.sheetName}
                            </div>
                            <div className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] truncate mt-0.5">
                              {item.projectName}
                              {item.lastCode && (
                                <span
                                  dir="ltr"
                                  className="inline-block font-mono text-[10px] text-[#1D4ED8] dark:text-[#F59E0B] font-semibold mr-1.5"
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
                                    ? 'text-[#EF4444] dark:text-[#F87171]'
                                    : 'text-[#F59E0B] dark:text-[#FBBF24]'
                                }`}
                              >
                                {metricCount.toLocaleString('en-US')}
                              </div>
                              <div className="text-[10px] text-[#64748B] dark:text-[#A1A1AA]">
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
                                className="w-7 h-7 rounded-lg border border-[#E2E8F0] dark:border-[#262626] flex items-center justify-center text-[#64748B] dark:text-[#A1A1AA] hover:text-[#1D4ED8] dark:hover:text-[#F59E0B] hover:border-[#BFDBFE] dark:hover:border-[#F59E0B]/40 hover:bg-[#EFF6FF] dark:hover:bg-[#F59E0B]/10 transition-colors cursor-pointer"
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
              <section className="bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#262626] shadow-sm dark:shadow-none rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-[#E2E8F0] dark:border-[#262626] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#F59E0B] shrink-0" />
                    <h2 className="text-sm font-extrabold text-[#0F172A] dark:text-[#F4F4F5]">
                      حداثة اللوجات والتنبيهات
                    </h2>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#A1A1AA]">
                    {staleOrMissingProjects.length} تنبيه
                  </span>
                </div>

                {staleOrMissingProjects.length === 0 ? (
                  <div className="p-6 text-center space-y-1.5">
                    <CheckCircle2 className="w-7 h-7 text-[#10B981] dark:text-[#34D399] mx-auto" />
                    <div className="text-xs font-bold text-[#0F172A] dark:text-[#F4F4F5]">
                      جميع المشاريع محدّثة ومحلّلة بالكامل
                    </div>
                    <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
                      كل مشروع لديه شيت لوج محدّث خلال آخر <span className="font-mono tabular-nums">{staleDaysThreshold}</span> أيام.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F1F5F9] dark:divide-[#262626] max-h-80 overflow-y-auto">
                    {staleOrMissingProjects.map((row) => (
                      <div
                        key={row.project.id}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#0F172A] dark:text-[#F4F4F5] truncate">
                            {row.project.name}
                          </div>
                          <div className="text-[11px] mt-0.5">
                            {!row.hasLog ? (
                              <span className="text-[#DC2626] dark:text-[#F87171] font-semibold">
                                لا يوجد شيت لوج مرفوع حتى الآن
                              </span>
                            ) : !row.hasSummary ? (
                              <span className="text-[#D97706] dark:text-[#FBBF24] font-semibold">
                                يحتاج فتح شيت اللوج مرة واحدة لتحديث الملخص التحليلي
                              </span>
                            ) : (
                              <span className="text-[#D97706] dark:text-[#FBBF24] font-semibold">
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
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] dark:border-[#F59E0B]/30 bg-[#EFF6FF] dark:bg-[#F59E0B]/10 hover:bg-[#DBEAFE] dark:hover:bg-[#F59E0B] text-[11px] font-bold text-[#1D4ED8] dark:text-[#F59E0B] dark:hover:text-[#0A0A0A] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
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
      ? 'text-[#94A3B8] dark:text-[#71717A]'
      : row.approvalRate >= 75
        ? 'text-[#059669] dark:text-[#34D399]'
        : row.approvalRate >= 45
          ? 'text-[#D97706] dark:text-[#FBBF24]'
          : 'text-[#DC2626] dark:text-[#F87171]';

  const barColor =
    row.approvalRate >= 75
      ? 'bg-[#10B981] dark:bg-[#34D399]'
      : row.approvalRate >= 45
        ? 'bg-[#F59E0B]'
        : 'bg-[#EF4444] dark:bg-[#F87171]';

  return (
    <tr
      className={`transition-colors ${
        isCompared
          ? 'bg-blue-50/50 dark:bg-[#F59E0B]/8'
          : 'hover:bg-[#EFF6FF]/40 dark:hover:bg-[#1A1A1A]'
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
                ? 'bg-blue-600 border-blue-600 text-white dark:bg-[#F59E0B] dark:border-[#F59E0B] dark:text-[#0A0A0A]'
                : 'bg-white dark:bg-[#1A1A1A] border-[#CBD5E1] dark:border-[#333333] text-transparent hover:border-blue-400 dark:hover:border-[#F59E0B]'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
          </button>
        ) : (
          <span className="text-[#CBD5E1] dark:text-[#3F3F46]">—</span>
        )}
      </td>
      <td className="py-3 px-4">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-bold text-[#0F172A] dark:text-[#F4F4F5] leading-snug">
            {row.project.name}
          </span>
          {row.isStandalone && (
            <span className="px-1.5 py-0.2 rounded bg-[#EFF6FF] dark:bg-[#F59E0B]/15 border border-[#BFDBFE] dark:border-[#F59E0B]/30 text-[#1D4ED8] dark:text-[#F59E0B] text-[9.5px] font-bold shrink-0">
              لوج مستقل
            </span>
          )}
        </div>
        {row.project.code && (
          <div dir="ltr" className="text-[10.5px] font-mono text-[#64748B] dark:text-[#A1A1AA] mt-0.5 text-right">
            {row.project.code}
          </div>
        )}
      </td>

      <td className="py-3 px-3 max-w-[260px]">
        {row.latestLog ? (
          <div className="min-w-0">
            <div
              className="font-semibold text-[#0F172A] dark:text-[#F4F4F5] truncate"
              title={row.latestLog.fileName}
            >
              {row.latestLog.fileName}
            </div>
            <div className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] mt-0.5 flex flex-wrap items-center gap-x-1.5">
              <span className="font-mono tabular-nums">{formatShortArabicDate(row.updatedAtIso)}</span>
              {row.isStale && (
                <span className="text-[#D97706] dark:text-[#FBBF24] font-bold">
                  ({formatRelativeDaysAr(row.daysSinceUpdate)})
                </span>
              )}
              {!row.hasSummary && (
                <span className="text-[#D97706] dark:text-[#FBBF24] font-bold">
                  · بانتظار تحديث الملخص
                </span>
              )}
            </div>
          </div>
        ) : (
          <span className="text-[#DC2626] dark:text-[#F87171] font-semibold">
            لا يوجد شيت لوج مرفوع
          </span>
        )}
      </td>

      <td className="py-3 px-2.5 text-center font-mono tabular-nums text-[#64748B] dark:text-[#A1A1AA]">
        {row.hasSummary ? row.sheetsCount : '—'}
      </td>

      <td className="py-3 px-2.5 text-center font-mono font-extrabold tabular-nums text-[#0F172A] dark:text-[#F4F4F5]">
        {row.hasSummary ? row.totalRows.toLocaleString('en-US') : '—'}
      </td>

      <td className="py-3 px-2.5 text-center font-mono font-bold tabular-nums text-[#059669] dark:text-[#34D399]">
        {row.hasSummary ? row.approvedCount.toLocaleString('en-US') : '—'}
      </td>

      <td className="py-3 px-2.5 text-center font-mono font-bold tabular-nums text-[#D97706] dark:text-[#FBBF24]">
        {row.hasSummary ? row.pendingCount.toLocaleString('en-US') : '—'}
      </td>

      <td className="py-3 px-2.5 text-center font-mono font-bold tabular-nums text-[#DC2626] dark:text-[#F87171]">
        {row.hasSummary ? row.rejectedCount.toLocaleString('en-US') : '—'}
      </td>

      <td className="py-3 px-2.5 text-center">
        {row.hasSummary ? (
          <div className="inline-flex flex-col items-center gap-1 min-w-[64px]">
            <span className={`font-mono font-extrabold tabular-nums ${rateColor}`}>
              {row.approvalRate}%
            </span>
            <div className="w-14 h-1.5 rounded-xs bg-[#F1F5F9] dark:bg-[#262626] overflow-hidden">
              <div
                style={{ width: `${Math.min(100, Math.max(0, row.approvalRate))}%` }}
                className={`h-full ${barColor}`}
              />
            </div>
          </div>
        ) : (
          <span className="text-[#94A3B8] dark:text-[#71717A]">—</span>
        )}
      </td>

      {showActionColumn && (
        <td className="py-3 px-3 text-center">
          {canOpen ? (
            <button
              type="button"
              onClick={onOpen}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] dark:border-[#F59E0B]/30 bg-[#EFF6FF] dark:bg-[#F59E0B]/10 hover:bg-[#2563EB] dark:hover:bg-[#F59E0B] hover:border-[#2563EB] dark:hover:border-[#F59E0B] text-[#1D4ED8] dark:text-[#F59E0B] hover:text-white dark:hover:text-[#0A0A0A] text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>
                {row.isStandalone ? 'إدارة / تحديث' : row.hasLog ? 'فتح اللوج' : 'رفع'}
              </span>
              <ArrowUpLeft className="w-3 h-3" />
            </button>
          ) : (
            <span className="text-[#94A3B8] dark:text-[#71717A]">—</span>
          )}
        </td>
      )}
    </tr>
  );
};
