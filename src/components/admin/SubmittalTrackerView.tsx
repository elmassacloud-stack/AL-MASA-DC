import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Search,
  AlertTriangle,
  History,
  Clock,
  Layers,
  ChevronDown,
  ChevronUp,
  Building,
  FileDown,
  Loader2,
  X,
  RefreshCw,
  CheckCircle2,
  Eye,
  EyeOff,
  Trash2,
  FileText,
  Copy,
  Check,
  Calendar,
  ArrowDownUp
} from 'lucide-react';
import { DailyReport, SubmittalStatusCode, Project } from '../../types';
import { StatusBadge } from '../common/StatusBadge';
import { MobileFilterDrawer } from '../common/MobileFilterDrawer';
import { DEFAULT_STALLED_DAYS_THRESHOLD, SUBMITTAL_STATUS_CONFIG } from '../../config';
import { dataService } from '../../services/dataService';
import {
  generateTabularSectionPdfBlob,
  triggerPdfDownload,
  TabularPdfSection,
  TabularPdfTone
} from '../../utils/pdfReportExporter';
import { normalizeSubmittalNumberKey } from '../../utils/submittalTracking';
import {
  AnalyzedSubmittal,
  analyzeSubmittalsWithSla,
  buildOverdueEscalationText,
  DOC_TYPE_LABELS,
  SlaSeverity,
  SubmittalDocTypeCode
} from '../../utils/submittalSla';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

interface Props {
  reports: DailyReport[];
  projects?: Project[];
  stalledDaysThreshold?: number;
  onUpdateStalledDays?: (days: number) => void;
  canEdit?: boolean;
  canExportPdf?: boolean;
  onOpenReport?: (reportId: string, projectId: string, submittalNumber?: string) => void;
  selectedProjectId?: string;
  projectSelectionTick?: number;
}

type GroupedSubmittal = AnalyzedSubmittal;
type DateWindowFilter = 'all' | '7d' | '30d' | '90d';
type SortMode = 'urgency' | 'newest' | 'highest_rev';
type SlaTierFilter = 'all' | SlaSeverity;

const RESPONSE_CODES: SubmittalStatusCode[] = ['A', 'B', 'C', 'D', 'H'];
let hasAutoSyncedTrackerReports = false;

export const SubmittalTrackerView: React.FC<Props> = ({
  reports,
  projects = [],
  stalledDaysThreshold = DEFAULT_STALLED_DAYS_THRESHOLD,
  onUpdateStalledDays,
  canEdit: canEditProp,
  canExportPdf = false,
  onOpenReport,
  selectedProjectId,
  projectSelectionTick
}) => {
  const canEdit = canEditProp ?? Boolean(onUpdateStalledDays);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterProject, setFilterProject] = useState<string>(selectedProjectId || 'all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterSlaTier, setFilterSlaTier] = useState<SlaTierFilter>('all');
  const [filterDocType, setFilterDocType] = useState<'all' | SubmittalDocTypeCode>('all');
  const [filterDateWindow, setFilterDateWindow] = useState<DateWindowFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('urgency');
  // By default, exclude/hide all responded submittals (A/B/C/D/H) so only open Waiting (W) items remain
  const [hideResponded, setHideResponded] = useState<boolean>(true);
  const [thresholdDays, setThresholdDays] = useState<number>(stalledDaysThreshold);
  const [expandedSubmittals, setExpandedSubmittals] = useState<Set<string>>(new Set());

  // Sync & action states
  const [isSyncingReports, setIsSyncingReports] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<{ type: 'success' | 'info' | 'error'; message: string } | null>(null);
  const [activeActionKey, setActiveActionKey] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [busySubmittalKey, setBusySubmittalKey] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [copiedOverdueSummary, setCopiedOverdueSummary] = useState<boolean>(false);

  useEffect(() => {
    setFilterProject(selectedProjectId || 'all');
  }, [selectedProjectId, projectSelectionTick]);

  useEffect(() => {
    setThresholdDays(stalledDaysThreshold);
  }, [stalledDaysThreshold]);

  const handleSyncAllReports = useCallback(async (forceRefreshLatest: boolean, silentIfNoNew = false) => {
    setIsSyncingReports(true);
    try {
      const result = await dataService.syncAllReportsForTracker({
        forceRefreshLatest,
        maxPages: 12
      });
      if (result.quotaLimited) {
        setSyncNotice({
          type: 'info',
          message: `تمت المطابقة على ${result.totalReports} تقرير متاح حالياً (تم الوصول للحد اليومي مؤقتاً).`
        });
      } else if (!silentIfNoNew || result.loadedNew > 0) {
        setSyncNotice({
          type: 'success',
          message:
            result.loadedNew > 0
              ? `تم تحديث ومطابقة ${result.totalReports} تقرير (تم جلب ${result.loadedNew} تقرير إضافي) واستبعاد كل التقديمات التي تم الرد عليها.`
              : `تم تحديث ومطابقة كافة التقارير (${result.totalReports} تقرير) — البيانات محدثة بالكامل.`
        });
      }
    } catch {
      if (!silentIfNoNew) {
        setSyncNotice({
          type: 'error',
          message: 'تعذر تحديث التقارير من الخادم حالياً. حاول مرة أخرى.'
        });
      }
    } finally {
      setIsSyncingReports(false);
    }
  }, []);

  // Automatically pull older reports once per session so historical receivedWorks are never missed
  useEffect(() => {
    if (hasAutoSyncedTrackerReports) return;
    hasAutoSyncedTrackerReports = true;
    void handleSyncAllReports(false, true);
  }, [handleSyncAllReports]);

  // Analyze all submittals with unified SLA classification across loaded reports
  const { entriesCount: allEntriesCount, submittals: groupedSubmittals } = useMemo(
    () => analyzeSubmittalsWithSla(reports, thresholdDays),
    [reports, thresholdDays]
  );

  // Submittals pool respecting the hideResponded toggle
  const activeScopePool = useMemo(() => {
    if (!hideResponded) return groupedSubmittals;
    return groupedSubmittals.filter((s) => s.latestEntry.status === 'W');
  }, [groupedSubmittals, hideResponded]);

  // Unified projects list (all projects from props + any project referenced in reports) with live counts
  const projectOptions = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; code: string; count: number; stalledCount: number }
    >();

    projects.forEach((p) => {
      map.set(p.id, {
        id: p.id,
        name: p.name,
        code: p.code || '',
        count: 0,
        stalledCount: 0
      });
    });

    reports.forEach((r) => {
      if (r.projectId && !map.has(r.projectId)) {
        map.set(r.projectId, {
          id: r.projectId,
          name: r.projectName || r.projectId,
          code: '',
          count: 0,
          stalledCount: 0
        });
      }
    });

    activeScopePool.forEach((s) => {
      const existing = map.get(s.projectId);
      if (existing) {
        existing.count += 1;
        if (s.isStalled) existing.stalledCount += 1;
      } else {
        map.set(s.projectId, {
          id: s.projectId,
          name: s.projectName || s.projectId,
          code: '',
          count: 1,
          stalledCount: s.isStalled ? 1 : 0
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [projects, reports, activeScopePool]);

  // Project-scoped totals (across all statuses) for KPI & hidden responded counter
  const allProjectScopedSubmittals = useMemo(() => {
    if (filterProject === 'all') return groupedSubmittals;
    return groupedSubmittals.filter((s) => s.projectId === filterProject);
  }, [groupedSubmittals, filterProject]);

  const openWaitingCount = useMemo(
    () => allProjectScopedSubmittals.filter((s) => s.latestEntry.status === 'W').length,
    [allProjectScopedSubmittals]
  );

  const respondedCount = useMemo(
    () => allProjectScopedSubmittals.filter((s) => s.latestEntry.status !== 'W').length,
    [allProjectScopedSubmittals]
  );

  // Project-scoped active submittals (respects hideResponded)
  const projectScopedSubmittals = useMemo(() => {
    if (!hideResponded) return allProjectScopedSubmittals;
    return allProjectScopedSubmittals.filter((s) => s.latestEntry.status === 'W');
  }, [allProjectScopedSubmittals, hideResponded]);

  // SLA tier breakdown for currently selected project scope
  const projectSlaBreakdown = useMemo(() => {
    const open = allProjectScopedSubmittals.filter((s) => s.latestEntry.status === 'W');
    let critical = 0;
    let overdue = 0;
    let approaching = 0;
    let onTrack = 0;
    let totalDays = 0;
    let maxDays = 0;

    open.forEach((s) => {
      totalDays += s.stalledDays;
      if (s.stalledDays > maxDays) maxDays = s.stalledDays;
      if (s.slaSeverity === 'critical') critical += 1;
      else if (s.slaSeverity === 'overdue') overdue += 1;
      else if (s.slaSeverity === 'approaching') approaching += 1;
      else onTrack += 1;
    });

    return {
      critical,
      overdue,
      approaching,
      onTrack,
      avgDays: open.length > 0 ? Number((totalDays / open.length).toFixed(1)) : 0,
      maxDays
    };
  }, [allProjectScopedSubmittals]);

  // Document type counts within current project & hideResponded scope
  const docTypeOptions = useMemo(() => {
    const counts = new Map<SubmittalDocTypeCode, number>();
    projectScopedSubmittals.forEach((s) => {
      counts.set(s.docType, (counts.get(s.docType) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([code, count]) => ({ code, count, label: DOC_TYPE_LABELS[code] }))
      .sort((a, b) => b.count - a.count);
  }, [projectScopedSubmittals]);

  // Filtered by project, status, SLA tier, doc type, date window, and search query + sorted
  const filteredSubmittals = useMemo(() => {
    const pq = prepareSmartSearchQuery(searchQuery);
    const nowMs = Date.now();
    const maxAgeDays =
      filterDateWindow === '7d'
        ? 7
        : filterDateWindow === '30d'
          ? 30
          : filterDateWindow === '90d'
            ? 90
            : null;

    const filtered = projectScopedSubmittals.filter((s) => {
      if (filterStatus === 'stalled' && !s.isStalled) return false;
      if (filterStatus !== 'all' && filterStatus !== 'stalled' && s.latestEntry.status !== filterStatus) {
        return false;
      }
      if (filterSlaTier !== 'all' && s.slaSeverity !== filterSlaTier) return false;
      if (filterDocType !== 'all' && s.docType !== filterDocType) return false;
      if (maxAgeDays !== null) {
        const entryMs = new Date(s.latestEntry.reportDate).getTime();
        if (Number.isFinite(entryMs)) {
          const ageDays = Math.floor((nowMs - entryMs) / (1000 * 60 * 60 * 24));
          if (ageDays > maxAgeDays) return false;
        }
      }
      if (!pq.norm) return true;
      return matchesSmartSearch(pq, [
        s.submittalNumber,
        s.itemDescription,
        s.projectName,
        s.latestEntry.senderName,
        s.docType
      ]);
    });

    if (sortMode === 'newest') {
      return [...filtered].sort((a, b) =>
        (b.latestEntry.reportDate || '').localeCompare(a.latestEntry.reportDate || '')
      );
    }
    if (sortMode === 'highest_rev') {
      return [...filtered].sort(
        (a, b) =>
          b.latestEntry.rev - a.latestEntry.rev ||
          b.stalledDays - a.stalledDays
      );
    }
    return filtered;
  }, [
    projectScopedSubmittals,
    searchQuery,
    filterStatus,
    filterSlaTier,
    filterDocType,
    filterDateWindow,
    sortMode
  ]);

  // Stalled Submittals list (respects active project filter)
  const stalledSubmittals = useMemo(() => {
    return allProjectScopedSubmittals.filter((s) => s.isStalled);
  }, [allProjectScopedSubmittals]);

  const quickSampleCodes = useMemo(() => {
    return projectScopedSubmittals.slice(0, 3).map((s) => s.submittalNumber);
  }, [projectScopedSubmittals]);

  const hasActiveFilters =
    filterProject !== 'all' ||
    filterStatus !== 'all' ||
    filterSlaTier !== 'all' ||
    filterDocType !== 'all' ||
    filterDateWindow !== 'all' ||
    searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    setFilterProject('all');
    setFilterStatus('all');
    setFilterSlaTier('all');
    setFilterDocType('all');
    setFilterDateWindow('all');
    setSearchQuery('');
  };

  const handleCopyOverdueSummary = async () => {
    const selectedProj = projectOptions.find((p) => p.id === filterProject);
    const text = buildOverdueEscalationText(
      allProjectScopedSubmittals,
      thresholdDays,
      selectedProj ? selectedProj.name : 'كافة المشاريع'
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopiedOverdueSummary(true);
      setTimeout(() => setCopiedOverdueSummary(false), 2400);
    } catch {
      setSyncNotice({
        type: 'info',
        message: 'تعذر النسخ التلقائي للحافظة في هذا المتصفح.'
      });
    }
  };

  const handleStatusFilterChange = (nextStatus: string) => {
    setFilterStatus(nextStatus);
    if (nextStatus !== 'all' && nextStatus !== 'W' && nextStatus !== 'stalled') {
      setHideResponded(false);
      setFilterSlaTier('all');
    }
  };

  const toggleHideResponded = () => {
    setHideResponded((prev) => {
      const next = !prev;
      if (next && filterStatus !== 'all' && filterStatus !== 'W' && filterStatus !== 'stalled') {
        setFilterStatus('all');
      }
      return next;
    });
  };

  const toggleExpand = (subNo: string) => {
    setExpandedSubmittals((prev) => {
      const next = new Set(prev);
      if (next.has(subNo)) {
        next.delete(subNo);
      } else {
        next.add(subNo);
      }
      return next;
    });
  };

  const handleThresholdChange = (newVal: number) => {
    const val = Math.max(1, newVal);
    setThresholdDays(val);
    if (onUpdateStalledDays) {
      onUpdateStalledDays(val);
    }
  };

  // Record a consultant response code (A/B/C/D/H) directly on the latest report's receivedWorks
  const handleRecordResponseCode = async (sub: GroupedSubmittal, code: SubmittalStatusCode) => {
    if (!canEdit || busySubmittalKey) return;
    setBusySubmittalKey(sub.key);
    try {
      const targetReport = reports.find((r) => r.id === sub.latestEntry.reportId);
      if (!targetReport) {
        setSyncNotice({ type: 'error', message: 'لم يتم العثور على التقرير المرتبط بهذا التقديم.' });
        return;
      }

      const targetNorm = normalizeSubmittalNumberKey(sub.submittalNumber);
      const targetRev = sub.latestEntry.rev;

      const existingIdx = targetReport.receivedWorks.findIndex(
        (item) =>
          normalizeSubmittalNumberKey(item.submittalNumber) === targetNorm &&
          (Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0) === targetRev
      );

      const nextReceivedWorks = [...targetReport.receivedWorks];
      if (existingIdx !== -1) {
        nextReceivedWorks[existingIdx] = {
          ...nextReceivedWorks[existingIdx],
          status: code
        };
      } else {
        nextReceivedWorks.push({
          id: `rcv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          rowNumber: nextReceivedWorks.length + 1,
          itemDescription: sub.itemDescription,
          submittalNumber: sub.submittalNumber,
          rev: targetRev,
          status: code
        });
      }

      await dataService.updateDailyReport(targetReport.id, {
        receivedWorks: nextReceivedWorks
      });

      setActiveActionKey(null);
      setConfirmDeleteKey(null);
      setSyncNotice({
        type: 'success',
        message: `تم تسجيل الرد (${code}) للتقديم ${sub.submittalNumber} (REV ${targetRev}) وإزالته من قائمة الانتظار.`
      });
    } catch {
      setSyncNotice({
        type: 'error',
        message: 'تعذر حفظ الرد في قاعدة البيانات. تأكد من الاتصال وحاول مرة أخرى.'
      });
    } finally {
      setBusySubmittalKey(null);
    }
  };

  // Permanently remove matching W entries on this REV from submittedWorks of affected report(s)
  const handleDeleteWaitingSubmittal = async (sub: GroupedSubmittal) => {
    if (!canEdit || busySubmittalKey) return;
    setBusySubmittalKey(sub.key);
    try {
      const targetNorm = normalizeSubmittalNumberKey(sub.submittalNumber);
      const targetRev = sub.latestEntry.rev;

      const affectedReportIds = Array.from(
        new Set(
          sub.history
            .filter((entry) => entry.sourceType === 'submitted' && entry.rev === targetRev && entry.status === 'W')
            .map((entry) => entry.reportId)
        )
      );

      let updatedCount = 0;
      for (const reportId of affectedReportIds) {
        const rep = reports.find((r) => r.id === reportId);
        if (!rep) continue;

        const filteredSubmitted = rep.submittedWorks.filter((item) => {
          const itemNorm = normalizeSubmittalNumberKey(item.submittalNumber);
          const itemRev = Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0;
          const itemStatus = String(item.status || 'W').trim().toUpperCase();
          return !(itemNorm === targetNorm && itemRev === targetRev && itemStatus === 'W');
        });

        if (filteredSubmitted.length !== rep.submittedWorks.length) {
          await dataService.updateDailyReport(rep.id, {
            submittedWorks: filteredSubmitted
          });
          updatedCount += 1;
        }
      }

      setActiveActionKey(null);
      setConfirmDeleteKey(null);
      setSyncNotice({
        type: 'success',
        message:
          updatedCount > 0
            ? `تم حذف التقديم ${sub.submittalNumber} (REV ${targetRev}) من تتبع الانتظار (${updatedCount} تقرير).`
            : 'لم يتم العثور على سجل (W) مطابق للحذف.'
      });
    } catch {
      setSyncNotice({
        type: 'error',
        message: 'تعذر حذف التقديم من التقرير. حاول مرة أخرى.'
      });
    } finally {
      setBusySubmittalKey(null);
    }
  };

  const getStatusTone = (code: SubmittalStatusCode): TabularPdfTone => {
    if (code === 'A') return 'emerald';
    if (code === 'B') return 'teal';
    if (code === 'W') return 'amber';
    if (code === 'H') return 'indigo';
    if (code === 'C' || code === 'D') return 'rose';
    return 'slate';
  };

  const handleExportPdf = async () => {
    if (filteredSubmittals.length === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const selectedProj = projectOptions.find((p) => p.id === filterProject);
      const approvedCount = filteredSubmittals.filter(
        (s) => s.latestEntry.status === 'A' || s.latestEntry.status === 'B'
      ).length;
      const waitingCount = filteredSubmittals.filter((s) => s.latestEntry.status === 'W').length;
      const rejectedCount = filteredSubmittals.filter(
        (s) => s.latestEntry.status === 'C' || s.latestEntry.status === 'D'
      ).length;
      const filteredStalled = filteredSubmittals.filter((s) => s.isStalled);

      const sections: TabularPdfSection[] = [];
      if (filteredStalled.length > 0) {
        sections.push({
          title: `تقديمات متعثرة قيد المراجعة (W) لأكثر من ${thresholdDays} أيام (${filteredStalled.length})`,
          columns: [
            { header: 'م', width: '5%', align: 'center' },
            { header: 'رقم التقديم', width: '24%', align: 'center' },
            { header: 'المشروع', width: '20%' },
            { header: 'وصف البند', width: '27%' },
            { header: 'REV', width: '7%', align: 'center' },
            { header: 'آخر تاريخ', width: '10%', align: 'center' },
            { header: 'التأخير', width: '7%', align: 'center' }
          ],
          rows: filteredStalled.map((sub, idx) => [
            { text: String(idx + 1), bold: true, tone: 'slate' },
            { text: sub.submittalNumber, ltr: true, mono: true, bold: true, tone: 'blue' },
            { text: sub.projectName, bold: true },
            { text: sub.itemDescription },
            { text: `R${sub.latestEntry.rev}`, ltr: true, mono: true, bold: true },
            { text: sub.latestEntry.reportDate, ltr: true, mono: true },
            { text: '', badge: { label: `${sub.stalledDays} يوم`, tone: 'amber' } }
          ])
        });
      }

      sections.push({
        title: `سجل التقديمات الهندسية (${filteredSubmittals.length} تقديم فريد)`,
        columns: [
          { header: 'م', width: '4%', align: 'center' },
          { header: 'رقم التقديم', width: '22%', align: 'center' },
          { header: 'المشروع', width: '17%' },
          { header: 'وصف البند', width: '25%' },
          { header: 'آخر REV', width: '7%', align: 'center' },
          { header: 'الموقف', width: '11%', align: 'center' },
          { header: 'آخر تاريخ', width: '9%', align: 'center' },
          { header: 'السجل', width: '5%', align: 'center' }
        ],
        rows: filteredSubmittals.map((sub, idx) => {
          const cfg = SUBMITTAL_STATUS_CONFIG[sub.latestEntry.status];
          const statusShort = cfg?.labelAr?.split('(')[0]?.trim() || sub.latestEntry.status;
          return [
            { text: String(idx + 1), bold: true, tone: 'slate' },
            { text: sub.submittalNumber, ltr: true, mono: true, bold: true },
            { text: sub.projectName, bold: true },
            {
              text: sub.itemDescription,
              subtext:
                sub.latestEntry.sourceType === 'submitted'
                  ? `أعمال مقدمة · ${sub.latestEntry.senderName}`
                  : `أعمال مستلمة · ${sub.latestEntry.senderName}`
            },
            { text: `REV ${sub.latestEntry.rev}`, ltr: true, mono: true, bold: true },
            {
              text: sub.isStalled ? `متعثر (${sub.stalledDays} يوم)` : '',
              badge: {
                label: `${statusShort} (${sub.latestEntry.status})`,
                tone: getStatusTone(sub.latestEntry.status)
              }
            },
            { text: sub.latestEntry.reportDate, ltr: true, mono: true },
            { text: String(sub.history.length), mono: true, bold: true }
          ];
        })
      });

      const result = await generateTabularSectionPdfBlob({
        title: 'تقرير متتبع التقديمات الهندسية (Submittal Tracker)',
        subtitle: hideResponded
          ? 'حصر التقديمات المفتوحة قيد المراجعة (W) فقط مع استبعاد التقديمات التي تم الرد عليها'
          : 'حصر أرقام التقديمات، آخر مراجعة (REV)، المواقف الحالية، وتنبيهات التعثر قيد المراجعة',
        meta: [
          { label: 'نطاق المشروع', value: selectedProj ? selectedProj.name : 'كافة المشاريع' },
          { label: 'نطاق العرض', value: hideResponded ? 'قيد المراجعة فقط (استبعاد المردود عليه)' : 'كافة التقديمات' },
          ...(filterStatus !== 'all'
            ? [
                {
                  label: 'تصفية الموقف',
                  value:
                    filterStatus === 'stalled'
                      ? `متعثرة (> ${thresholdDays} أيام)`
                      : SUBMITTAL_STATUS_CONFIG[filterStatus as SubmittalStatusCode]?.labelAr || filterStatus
                }
              ]
            : []),
          { label: 'حد تعثر المراجعة', value: `${thresholdDays} أيام` },
          ...(searchQuery.trim() ? [{ label: 'بحث مخصص', value: searchQuery.trim() }] : [])
        ],
        kpis: [
          {
            label: 'إجمالي التقديمات المعروضة',
            value: filteredSubmittals.length,
            subtext: `من ${allEntriesCount} حركة مسجلة`,
            tone: 'blue'
          },
          {
            label: 'معتمد (A / B)',
            value: approvedCount,
            subtext: `${Math.round((approvedCount / Math.max(1, filteredSubmittals.length)) * 100)}% نسبة الاعتماد`,
            tone: 'emerald'
          },
          {
            label: 'قيد المراجعة (W)',
            value: waitingCount,
            subtext: `منها ${filteredStalled.length} متعثرة`,
            tone: 'amber'
          },
          {
            label: 'إعادة تقديم / مرفوض (C / D)',
            value: rejectedCount,
            subtext: 'تتطلب إعادة تقديم أو تعديل',
            tone: 'rose'
          }
        ],
        sections,
        fileName: `متتبع_التقديمات_${selectedProj ? selectedProj.code || selectedProj.name : 'الكل'}_${new Date().toISOString().slice(0, 10)}.pdf`
      });

      triggerPdfDownload(result.blob, result.fileName);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const renderQuickActionPanel = (sub: GroupedSubmittal) => {
    const isBusy = busySubmittalKey === sub.key;
    const isConfirmingDelete = confirmDeleteKey === sub.key;

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
            تسجيل كود الرد لـ REV {sub.latestEntry.rev} (يُغلق التقديم ويُزال من الانتظار):
          </span>
          <button
            type="button"
            onClick={() => {
              setActiveActionKey(null);
              setConfirmDeleteKey(null);
            }}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {RESPONSE_CODES.map((code) => {
            const cfg = SUBMITTAL_STATUS_CONFIG[code];
            const label = cfg?.labelAr?.split('(')[0]?.trim() || code;
            return (
              <button
                key={code}
                type="button"
                disabled={isBusy}
                onClick={() => void handleRecordResponseCode(sub, code)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 text-slate-800 dark:text-slate-100 disabled:opacity-50 cursor-pointer transition-colors flex items-center gap-1"
              >
                <span className="font-mono font-extrabold text-emerald-700 dark:text-emerald-400">{code}</span>
                <span className="text-[11px]">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
          {!isConfirmingDelete ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmDeleteKey(sub.key)}
              className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>حذف سجل الانتظار (W) نهائياً من التقرير</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 w-full justify-between">
              <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                تأكيد حذف سجل (W) لـ {sub.submittalNumber} (REV {sub.latestEntry.rev})؟
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleDeleteWaitingSubmittal(sub)}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                  <span>تأكيد الحذف</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConfirmDeleteKey(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Header Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Search className="w-5 h-5 text-blue-600" />
            <span>متتبع التقديمات الهندسية الشامل (Submittal Tracker)</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 font-medium">
            {hideResponded
              ? 'عرض التقديمات المفتوحة قيد المراجعة (W) فقط مع استبعاد كل ما تم الرد عليه تلقائياً'
              : 'تتبع دورة حياة أي تقديم، تاريخ مراجعاته (REV)، وتنبيهات التعثر قيد المراجعة (W)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
          {/* Refresh & Reconcile All Reports */}
          <button
            type="button"
            disabled={isSyncingReports}
            onClick={() => void handleSyncAllReports(true, false)}
            className="flex-1 sm:flex-none min-h-[40px] px-3 sm:px-3.5 py-2 bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] disabled:opacity-60 text-[#0B0D11] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncingReports ? 'animate-spin' : ''}`} />
            <span>{isSyncingReports ? 'جاري التحديث...' : 'تحديث ومطابقة كل التقارير'}</span>
          </button>

          {/* Stalled days configuration input */}
          <div className="flex items-center justify-between sm:justify-start gap-2 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs w-full sm:w-auto">
            <div className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-violet-500 shrink-0" />
              <span className="font-bold text-slate-700 dark:text-slate-300">حد تعثر المراجعة:</span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={60}
                value={thresholdDays}
                onChange={(e) => handleThresholdChange(parseInt(e.target.value) || 7)}
                className="w-14 px-2 py-1 bg-white dark:bg-slate-700 text-center font-bold font-mono rounded-lg border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
              />
              <span className="text-slate-700 dark:text-slate-300 font-medium">أيام</span>
            </div>
          </div>

          {canExportPdf && (
            <button
              type="button"
              disabled={filteredSubmittals.length === 0 || isExportingPdf}
              onClick={() => void handleExportPdf()}
              className="flex-1 sm:flex-none min-h-[40px] px-3 sm:px-3.5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
            >
              {isExportingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>{isExportingPdf ? 'جاري التصدير...' : `تصدير PDF (${filteredSubmittals.length})`}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Sync / Action Feedback Banner */}
      {syncNotice && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-bold border flex items-center justify-between gap-3 ${
            syncNotice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : syncNotice.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              : 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{syncNotice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setSyncNotice(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Responded Exclusion Status Bar + Interactive 4-Tier SLA Radar Strip */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-4 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="px-3 py-1.5 rounded-xl bg-[#F59E0B]/10 dark:bg-[#F59E0B]/15 border border-[#F59E0B]/35 text-[#F59E0B] font-bold flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>قيد المراجعة (W):</span>
              <span className="font-mono font-extrabold tabular-nums text-[#F59E0B]">{openWaitingCount}</span>
            </div>

            <div className="px-3 py-1.5 rounded-xl bg-[#10B981]/10 dark:bg-[#10B981]/15 border border-[#10B981]/35 text-[#10B981] font-bold flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{hideResponded ? 'تم الرد عليه ومستبعد:' : 'تم الرد عليه (A/B/C/D/H):'}</span>
              <span className="font-mono font-extrabold tabular-nums text-[#10B981]">{respondedCount}</span>
            </div>

            {openWaitingCount > 0 && (
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                متوسط الانتظار:{' '}
                <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {projectSlaBreakdown.avgDays}
                </strong>{' '}
                يوم · أطول انتظار:{' '}
                <strong className="font-mono tabular-nums text-rose-600 dark:text-rose-400">
                  {projectSlaBreakdown.maxDays}
                </strong>{' '}
                يوم
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={toggleHideResponded}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors flex items-center gap-1.5 cursor-pointer ${
              hideResponded
                ? 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
            }`}
          >
            {hideResponded ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            <span>
              {hideResponded
                ? `إظهار اللي اترد عليه (${respondedCount})`
                : 'إخفاء كل اللي اترد عليه (قيد المراجعة فقط)'}
            </span>
          </button>
        </div>

        {/* 4-Tier Clickable SLA Aging Radar */}
        {openWaitingCount > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
            {(
              [
                {
                  id: 'critical' as const,
                  label: `متأخر حرج (≥ ${thresholdDays * 2} يوم)`,
                  count: projectSlaBreakdown.critical,
                  activeClass:
                    'bg-rose-600 text-white border-rose-600 dark:bg-rose-600 dark:border-rose-500',
                  idleClass:
                    'bg-rose-50/70 dark:bg-rose-950/35 border-rose-200 dark:border-rose-900/70 text-rose-900 dark:text-rose-200 hover:border-rose-400'
                },
                {
                  id: 'overdue' as const,
                  label: `متجاوز المدة (${thresholdDays}–${thresholdDays * 2 - 1} يوم)`,
                  count: projectSlaBreakdown.overdue,
                  activeClass:
                    'bg-violet-600 text-white border-violet-600 dark:bg-violet-600 dark:border-violet-500',
                  idleClass:
                    'bg-violet-50/70 dark:bg-violet-950/35 border-violet-200 dark:border-violet-900/70 text-violet-900 dark:text-violet-200 hover:border-violet-400'
                },
                {
                  id: 'approaching' as const,
                  label: 'يقترب من التأخير (تنبيه مبكر)',
                  count: projectSlaBreakdown.approaching,
                  activeClass:
                    'bg-[#F5B301] text-[#0B0D11] border-[#F5B301] dark:bg-[#F5B301] dark:text-[#0B0D11] dark:border-[#F5B301]',
                  idleClass:
                    'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-[#F5B301]'
                },
                {
                  id: 'on_track' as const,
                  label: 'ضمن مدة الرد التعاقدية',
                  count: projectSlaBreakdown.onTrack,
                  activeClass:
                    'bg-emerald-600 text-white border-emerald-600',
                  idleClass:
                    'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200 hover:border-emerald-400'
                }
              ] as const
            ).map((tier) => {
              const isSelected = filterSlaTier === tier.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => {
                    setFilterSlaTier((prev) => (prev === tier.id ? 'all' : tier.id));
                    setFilterStatus('all');
                  }}
                  className={`px-3 py-2 rounded-xl border text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected ? tier.activeClass : tier.idleClass
                  }`}
                >
                  <span className="text-[11px] font-bold leading-snug truncate">{tier.label}</span>
                  <span
                    dir="ltr"
                    className={`px-2 py-0.5 rounded-lg font-mono tabular-nums text-xs font-extrabold shrink-0 ${
                      isSelected ? 'bg-black/15' : 'bg-white/80 dark:bg-black/25'
                    }`}
                  >
                    {tier.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* =========================================================================
          PROJECTS FILTER STRIP (ALL PROJECTS WITH SUBMITTAL COUNTS)
          ========================================================================= */}
      {projectOptions.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200">
              <Building className="w-4 h-4 text-blue-600 shrink-0" />
              <span>
                تصفية حسب المشروع ({projectOptions.length} مشروع —{' '}
                {hideResponded ? 'عداد قيد المراجعة فقط' : 'كافة التقديمات'})
              </span>
            </div>
            {filterProject !== 'all' && (
              <button
                type="button"
                onClick={() => setFilterProject('all')}
                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>عرض كافة المشاريع</span>
              </button>
            )}
          </div>

          <div className="flex md:flex-wrap gap-2 overflow-x-auto md:overflow-visible pb-1 md:pb-0 no-scrollbar">
            <button
              type="button"
              onClick={() => setFilterProject('all')}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
                filterProject === 'all'
                  ? 'bg-[#F5B301] text-[#0B0D11] border-[#F5B301] shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
              }`}
            >
              <span>كافة المشاريع</span>
              <span
                className={`px-1.5 py-0.5 rounded-md font-mono text-[11px] ${
                  filterProject === 'all'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {activeScopePool.length}
              </span>
            </button>

            {projectOptions.map((proj) => {
              const isSelected = filterProject === proj.id;
              return (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => setFilterProject(proj.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#F5B301] text-[#0B0D11] border-[#F5B301] shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                  }`}
                >
                  <span>{proj.name}</span>
                  {proj.code && (
                    <span
                      className={`font-mono text-[10px] ${
                        isSelected ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      ({proj.code})
                    </span>
                  )}
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-mono text-[11px] ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {proj.count}
                  </span>
                  {proj.stalledCount > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-extrabold ${
                        isSelected
                          ? 'bg-violet-300 text-violet-950'
                          : 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300'
                      }`}
                      title={`${proj.stalledCount} تقديم متعثر`}
                    >
                      {proj.stalledCount} متعثر
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* =========================================================================
          HIGHLIGHTED STALLED SUBMITTALS (W > N days)
          ========================================================================= */}
      {stalledSubmittals.length > 0 && (
        <div className="bg-violet-50/70 dark:bg-violet-950/40 rounded-2xl p-4 sm:p-5 border-2 border-violet-300 dark:border-violet-700 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-violet-500 text-white flex items-center justify-center font-bold shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base text-violet-900 dark:text-violet-200">
                  تقديمات متعثرة قيد المراجعة (W) لأكثر من {thresholdDays} أيام
                  {projectSlaBreakdown.critical > 0 && (
                    <span className="mr-2 px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-rose-600 text-white font-mono">
                      {projectSlaBreakdown.critical} حرج
                    </span>
                  )}
                </h3>
                <p className="text-xs text-violet-800 dark:text-violet-300">
                  يوجد {stalledSubmittals.length} تقديم لم يصدر عليه رد من الاستشاري المشرف، يلزم المتابعة العاجلة
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyOverdueSummary()}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                copiedOverdueSummary
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white dark:bg-slate-900 text-violet-900 dark:text-violet-200 border-violet-300 dark:border-violet-700 hover:bg-violet-100 dark:hover:bg-violet-900/50'
              }`}
            >
              {copiedOverdueSummary ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedOverdueSummary ? 'تم نسخ ملخص المتابعة!' : 'نسخ ملخص المتأخرات'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {stalledSubmittals.map((sub) => {
              const isActionOpen = activeActionKey === `stalled::${sub.key}`;
              const isCritical = sub.slaSeverity === 'critical';
              return (
                <div
                  key={sub.key}
                  className={`bg-white dark:bg-slate-900 p-3.5 rounded-xl border flex flex-col justify-between ${
                    isCritical
                      ? 'border-rose-300 dark:border-rose-800'
                      : 'border-violet-200 dark:border-violet-800'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-submittal font-mono font-bold text-sm text-blue-700 dark:text-blue-400">
                        {sub.submittalNumber}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                          isCritical
                            ? 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200 border-rose-300 dark:border-rose-800'
                            : 'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-300 border-violet-300 dark:border-violet-800'
                        }`}
                      >
                        {isCritical ? `حرج · ${sub.stalledDays} يوم` : `متعثر منذ ${sub.stalledDays} يوم`}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {sub.itemDescription}
                    </p>
                    <p className="text-xs text-slate-700 dark:text-slate-300 mt-1 font-medium">
                      المشروع: {sub.projectName} • آخر تحديث: {sub.latestEntry.reportDate} (REV {sub.latestEntry.rev})
                    </p>
                  </div>

                  {isActionOpen && canEdit && renderQuickActionPanel(sub)}

                  <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveActionKey(isActionOpen ? null : `stalled::${sub.key}`);
                          setConfirmDeleteKey(null);
                        }}
                        className="text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{isActionOpen ? 'إغلاق الإجراء' : 'تم الرد / حذف من التتبع'}</span>
                      </button>
                    ) : (
                      <span />
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenReport) {
                          onOpenReport(sub.latestEntry.reportId, sub.projectId, sub.submittalNumber);
                        } else {
                          setSearchQuery(sub.submittalNumber);
                          toggleExpand(sub.key);
                        }
                      }}
                      title={`الانتقال مباشرة إلى التقرير اليومي بتاريخ ${sub.latestEntry.reportDate}`}
                      className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      <span>عرض التقرير اليومي ({sub.latestEntry.reportDate})</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search, Project & Status Filter Toolbar */}
      <MobileFilterDrawer
        activeCount={
          (filterProject !== 'all' ? 1 : 0) +
          (filterStatus !== 'all' ? 1 : 0) +
          (filterSlaTier !== 'all' ? 1 : 0) +
          (filterDocType !== 'all' ? 1 : 0) +
          (filterDateWindow !== 'all' ? 1 : 0) +
          (searchQuery.trim() ? 1 : 0)
        }
        label="تصفية وبحث التقديمات"
        onReset={hasActiveFilters ? resetAllFilters : undefined}
      >
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-4 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          {projectOptions.length > 0 && (
            <select
              aria-label="تصفية التقديمات حسب المشروع"
              value={filterProject}
              onChange={(e) => setFilterProject(e.target.value)}
              className="h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white text-xs sm:text-sm font-bold md:w-60 cursor-pointer"
            >
              <option value="all">كافة المشاريع ({activeScopePool.length})</option>
              {projectOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.code ? `(${p.code})` : ''} — {p.count}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="تصفية حسب موقف الاعتماد"
            value={filterStatus}
            onChange={(e) => handleStatusFilterChange(e.target.value)}
            className="h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white text-xs sm:text-sm font-bold md:w-52 cursor-pointer"
          >
            <option value="all">{hideResponded ? 'كل المفتوح قيد المراجعة (W)' : 'كافة المواقف'}</option>
            <option value="W">قيد المراجعة (W)</option>
            <option value="stalled">متعثرة فقط (&gt; {thresholdDays} أيام)</option>
            <option value="A">معتمد (A)</option>
            <option value="B">معتمد بملاحظات (B)</option>
            <option value="C">إعادة تقديم (C)</option>
            <option value="D">مرفوض (D)</option>
            <option value="H">معلق (H)</option>
          </select>

          <div className="relative flex-1">
            <input
              type="text"
              placeholder="ابحث برقم التقديم، كود المخطط، أو وصف البند..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-11 pr-10 pl-4 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white text-xs sm:text-sm font-submittal"
            />
            <Search className="w-5 h-5 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="h-11 px-3.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <X className="w-4 h-4" />
              <span>إعادة ضبط</span>
            </button>
          )}
        </div>

        {/* Advanced Filters Row: Document Type + Time Period + Sort */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          {/* Document Type Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterDocType('all')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                filterDocType === 'all'
                  ? 'bg-[#F5B301] text-[#0B0D11] border-[#F5B301]'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
              }`}
            >
              كل الأنواع
            </button>
            {docTypeOptions.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setFilterDocType((prev) => (prev === opt.code ? 'all' : opt.code))}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  filterDocType === opt.code
                    ? 'bg-[#F5B301] text-[#0B0D11] border-[#F5B301]'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                }`}
              >
                <span dir="ltr" className="font-mono">{opt.code}</span>
                <span className="font-mono opacity-75">({opt.count})</span>
              </button>
            ))}
          </div>

          {/* Time Window & Sort Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                aria-label="تصفية التقديمات حسب الفترة الزمنية"
                value={filterDateWindow}
                onChange={(e) => setFilterDateWindow(e.target.value as DateWindowFilter)}
                className="bg-transparent text-[11px] font-bold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="all">كل الفترات</option>
                <option value="7d">آخر 7 أيام</option>
                <option value="30d">آخر 30 يوم</option>
                <option value="90d">آخر 90 يوم</option>
              </select>
            </div>

            <div className="inline-flex items-center gap-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1">
              <ArrowDownUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                aria-label="ترتيب التقديمات"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="bg-transparent text-[11px] font-bold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="urgency">الأكثر تأخيراً أولاً</option>
                <option value="newest">الأحدث تاريخاً</option>
                <option value="highest_rev">أعلى مراجعة (REV)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Dynamic quick-search sample codes from current project */}
        {quickSampleCodes.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap ml-1">
              بحث سريع:
            </span>
            {quickSampleCodes.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setSearchQuery(code)}
                className="px-2.5 py-1 rounded-lg text-xs font-mono bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800 whitespace-nowrap cursor-pointer hover:bg-blue-100"
              >
                {code}
              </button>
            ))}
          </div>
        )}
      </div>
      </MobileFilterDrawer>

      {/* Submittals List with History */}
      <div className="space-y-4">
        {filteredSubmittals.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-10 text-center border border-slate-200 dark:border-slate-800 space-y-2.5">
            {hideResponded && openWaitingCount === 0 && !searchQuery.trim() ? (
              <>
                <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto mb-1" />
                <p className="font-bold text-slate-800 dark:text-slate-200">
                  ممتاز! لا توجد أي تقديمات مفتوحة قيد المراجعة (W) حالياً
                </p>
                {respondedCount > 0 && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    تم استبعاد {respondedCount} تقديم تم الرد عليه بالفعل (A / B / C / D / H).
                  </p>
                )}
              </>
            ) : (
              <>
                <Search className="w-12 h-12 text-slate-400 mx-auto mb-1" />
                <p className="font-bold text-slate-700 dark:text-slate-300">
                  {searchQuery.trim()
                    ? `لم يتم العثور على أي تقديم مطابق لبحثك: "${searchQuery}"`
                    : 'لا توجد تقديمات مسجلة تطابق معايير التصفية الحالية'}
                </p>
              </>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-4 py-2 rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 text-xs font-bold hover:bg-blue-100 cursor-pointer"
                >
                  إعادة ضبط الفلاتر
                </button>
              )}
              {hideResponded && respondedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setHideResponded(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  إظهار التقديمات التي تم الرد عليها ({respondedCount})
                </button>
              )}
            </div>
          </div>
        ) : (
          filteredSubmittals.map((sub) => {
            const isExpanded = expandedSubmittals.has(sub.key);
            const isActionOpen = activeActionKey === `list::${sub.key}`;
            return (
              <div
                key={sub.key}
                className={`bg-white dark:bg-slate-900 rounded-2xl border transition-all shadow-xs ${
                  sub.isStalled
                    ? 'border-violet-300 dark:border-violet-800'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {/* Submittal Card Header */}
                <div
                  onClick={() => toggleExpand(sub.key)}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="flex items-start sm:items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
                      <Layers className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-submittal font-mono font-extrabold text-base sm:text-lg text-blue-700 dark:text-blue-400">
                          {sub.submittalNumber}
                        </span>
                        <span className="text-xs px-2 py-0.5 rounded-md font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          REV {sub.latestEntry.rev}
                        </span>
                        {sub.slaSeverity === 'critical' && (
                          <span className="text-xs px-2 py-0.5 rounded-md font-bold bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200 border border-rose-300 dark:border-rose-800">
                            متأخر حرج ({sub.stalledDays} يوم)
                          </span>
                        )}
                        {sub.slaSeverity === 'overdue' && (
                          <span className="text-xs px-2 py-0.5 rounded-md font-bold bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-300 border border-violet-300 dark:border-violet-800">
                            متعثر ({sub.stalledDays} يوم)
                          </span>
                        )}
                        {sub.slaSeverity === 'approaching' && (
                          <span className="text-xs px-2 py-0.5 rounded-md font-bold bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700">
                            يقترب من التأخير ({sub.stalledDays} يوم)
                          </span>
                        )}
                      </div>
                      <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-200 mt-1">
                        {sub.itemDescription}
                      </h3>
                      <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                        <Building className="w-3.5 h-3.5" />
                        <span>{sub.projectName}</span>
                        <span>•</span>
                        <span>آخر تحديث: {sub.latestEntry.reportDate}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 self-end sm:self-auto">
                    {canEdit && sub.latestEntry.status === 'W' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveActionKey(isActionOpen ? null : `list::${sub.key}`);
                          setConfirmDeleteKey(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 cursor-pointer whitespace-nowrap"
                      >
                        {isActionOpen ? 'إغلاق' : 'تم الرد / حذف'}
                      </button>
                    )}

                    <div className="text-right">
                      <span className="text-[11px] text-slate-700 dark:text-slate-300 block font-medium">
                        الموقف الحالي:
                      </span>
                      <StatusBadge status={sub.latestEntry.status} size="sm" />
                    </div>
                    <div className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500">
                      {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                    </div>
                  </div>
                </div>

                {/* Inline Quick Response / Delete Panel for Open W Submittals */}
                {isActionOpen && canEdit && sub.latestEntry.status === 'W' && (
                  <div className="px-4 sm:px-5 pb-4">{renderQuickActionPanel(sub)}</div>
                )}

                {/* Submittal History Timeline (Expanded) */}
                {isExpanded && (
                  <div className="border-t border-slate-200 dark:border-slate-800 p-4 sm:p-5 bg-slate-50/60 dark:bg-slate-800/30 space-y-3">
                    <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <History className="w-4 h-4 text-blue-600" />
                      <span>سجل وتاريخ التقديم عبر التقارير ({sub.history.length} مرات ظهور)</span>
                    </h4>

                    <div className="relative border-r-2 border-blue-500 dark:border-blue-600 mr-2 pr-4 space-y-3 text-xs">
                      {sub.history.map((entry, idx) => (
                        <div key={idx} className="relative">
                          {/* Dot on timeline */}
                          <div className="absolute -right-[21px] top-1.5 w-2.5 h-2.5 rounded-full bg-[#F5B301] ring-4 ring-white dark:ring-slate-900" />

                          <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {entry.reportDate}
                                </span>
                                <span className="px-2 py-0.5 rounded-md font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                                  REV {entry.rev}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md font-semibold ${
                                    entry.sourceType === 'submitted'
                                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                                      : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                  }`}
                                >
                                  {entry.sourceType === 'submitted' ? 'ضمن الأعمال المقدمة' : 'ضمن الأعمال المستلمة'}
                                </span>
                              </div>

                              <StatusBadge status={entry.status} size="sm" />
                            </div>

                            <p className="text-slate-600 dark:text-slate-400">{entry.itemDescription}</p>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                              <p className="text-[11px] text-slate-400">
                                المرسل: {entry.senderName} • المشروع: {entry.projectName}
                              </p>
                              {onOpenReport && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenReport(entry.reportId, entry.projectId, entry.submittalNumber)
                                  }
                                  className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                                >
                                  <FileText className="w-3.5 h-3.5 shrink-0" />
                                  <span>فتح التقرير اليومي</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
