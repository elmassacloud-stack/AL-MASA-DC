import React, { useState, useMemo, useRef } from 'react';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import {
  Plus,
  Search,
  Edit2,
  Trash2,
  X,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileDown,
  Upload,
  Loader2,
  ClipboardList,
  Target,
  TrendingUp,
  Download,
  Hammer,
  History,
  Info,
  Calendar,
  Filter,
  User as UserIcon,
  ArrowUpRight,
  RotateCcw
} from 'lucide-react';
import {
  BoqWorkItem,
  BoqChangeType,
  ExecutedWork,
  Project,
  UserProfile,
  WorkDiscipline
} from '../../types';
import { WORK_DISCIPLINE_CONFIG } from '../../config';
import { dataService, formatFirestoreError } from '../../services/dataService';
import { GlassKpiStage, GlassKpiCard } from './GlassKpiCards';
import { MobileFilterDrawer } from './MobileFilterDrawer';
import {
  BoqProgressExportRow,
  exportBoqProgressToExcel,
  downloadBoqTemplateExcel,
  parseBoqItemsFromExcelFile,
  ParsedBoqImportRow
} from '../../utils/exportUtils';
import {
  generateTabularSectionPdfBlob,
  triggerPdfDownload
} from '../../utils/pdfReportExporter';
import { canExportPdf } from '../../utils/accessControl';

interface BoqProgressSectionProps {
  currentUser: UserProfile;
  projects: Project[];
  boqItems: BoqWorkItem[];
  executedWorks: ExecutedWork[];
  canEdit: boolean;
  filterProjectId: string;
  onChangeFilterProjectId: (projectId: string) => void;
  onQuickLogWork: (item: BoqWorkItem) => void;
  onViewLinkedEntries: (item: BoqWorkItem, dateRange?: { from?: string; to?: string }) => void;
}

type StatusFilter = 'all' | 'in_progress' | 'completed' | 'with_obstacles' | 'overrun';
type PeriodPreset = 'all' | 'today' | 'last7' | 'last30' | 'thisMonth' | 'custom';

interface UnifiedChangeEvent {
  id: string;
  boqItemId: string;
  boqItemName: string;
  projectId: string;
  projectName: string;
  unit: string;
  date: string; // YYYY-MM-DD
  timestamp: string;
  source: 'daily' | 'boq_edit';
  changeType?: BoqChangeType;
  actorId: string;
  actorName: string;
  quantityDelta: number;
  summary: string;
  locationArea?: string;
}

const COMMON_UNITS = ['م³', 'م²', 'م.ط', 'طن', 'كجم', 'عدد', 'مقطوعية', 'نقطة'];

const formatQty = (val: number): string => {
  if (!Number.isFinite(val)) return '0';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  });
};

const formatLocalIsoDate = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const getTodayIsoDate = (): string => formatLocalIsoDate(new Date());

const getDaysAgoIsoDate = (daysAgo: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return formatLocalIsoDate(d);
};

const getMonthStartIsoDate = (): string => {
  const d = new Date();
  d.setDate(1);
  return formatLocalIsoDate(d);
};

const getSevenDaysAgoIsoDate = (): string => getDaysAgoIsoDate(6);

export const BoqProgressSection: React.FC<BoqProgressSectionProps> = ({
  currentUser,
  projects,
  boqItems,
  executedWorks,
  canEdit,
  filterProjectId,
  onChangeFilterProjectId,
  onQuickLogWork,
  onViewLinkedEntries
}) => {
  const isAdmin = currentUser.role === 'admin';
  const allowPdfExport = canExportPdf(currentUser);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterDiscipline, setFilterDiscipline] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Period Progress Filter (From Date -> To Date + Presets + Engineer + Changed-Only)
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('all');
  const [periodFrom, setPeriodFrom] = useState<string>('');
  const [periodTo, setPeriodTo] = useState<string>('');
  const [filterEngineerId, setFilterEngineerId] = useState<string>('all');
  const [onlyChangedInPeriod, setOnlyChangedInPeriod] = useState<boolean>(false);

  // Period Change Log Modal (null = closed, 'all' = all filtered BOQ items, or specific boqItemId)
  const [historyModalTargetId, setHistoryModalTargetId] = useState<string | null>(null);

  // Add/Edit BOQ Item Modal
  const [isItemModalOpen, setIsItemModalOpen] = useState<boolean>(false);
  const [editingItem, setEditingItem] = useState<BoqWorkItem | null>(null);
  const [formProjectId, setFormProjectId] = useState<string>(
    filterProjectId !== 'all' ? filterProjectId : projects[0]?.id || ''
  );
  const [formItemName, setFormItemName] = useState<string>('');
  const [formDiscipline, setFormDiscipline] = useState<WorkDiscipline>('civil_structural');
  const [formUnit, setFormUnit] = useState<string>('م³');
  const [formTotalQty, setFormTotalQty] = useState<string>('');
  const [formOpeningQty, setFormOpeningQty] = useState<string>('');
  const [formWeeklyTarget, setFormWeeklyTarget] = useState<string>('');
  const [formObstacles, setFormObstacles] = useState<string>('');
  const [formChangeDate, setFormChangeDate] = useState<string>(() => getTodayIsoDate());
  const [formError, setFormError] = useState<string | null>(null);
  const [isSavingItem, setIsSavingItem] = useState<boolean>(false);

  // Delete confirmation
  const [deletingItem, setDeletingItem] = useState<BoqWorkItem | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Excel Import Modal
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [importProjectId, setImportProjectId] = useState<string>(
    filterProjectId !== 'all' ? filterProjectId : projects[0]?.id || ''
  );
  const [importDefaultDiscipline, setImportDefaultDiscipline] =
    useState<WorkDiscipline>('civil_structural');
  const [importDefaultUnit, setImportDefaultUnit] = useState<string>('م³');
  const [parsedImportRows, setParsedImportRows] = useState<ParsedBoqImportRow[]>([]);
  const [importFileName, setImportFileName] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  // Export state
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setFeedbackBanner(msg);
    window.setTimeout(() => setFeedbackBanner((prev) => (prev === msg ? null : prev)), 4000);
  };

  const applyPeriodPreset = (preset: PeriodPreset) => {
    setPeriodPreset(preset);
    const today = getTodayIsoDate();
    if (preset === 'all') {
      setPeriodFrom('');
      setPeriodTo('');
      setOnlyChangedInPeriod(false);
    } else if (preset === 'today') {
      setPeriodFrom(today);
      setPeriodTo(today);
    } else if (preset === 'last7') {
      setPeriodFrom(getDaysAgoIsoDate(6));
      setPeriodTo(today);
    } else if (preset === 'last30') {
      setPeriodFrom(getDaysAgoIsoDate(29));
      setPeriodTo(today);
    } else if (preset === 'thisMonth') {
      setPeriodFrom(getMonthStartIsoDate());
      setPeriodTo(today);
    }
  };

  // Normalize reversed dates automatically so users never get empty results if from > to
  const normalizedRange = useMemo(() => {
    const f = periodFrom.trim();
    const t = periodTo.trim();
    if (f && t && f > t) {
      return { from: t, to: f };
    }
    return { from: f, to: t };
  }, [periodFrom, periodTo]);

  const isPeriodActive = Boolean(normalizedRange.from || normalizedRange.to);
  const isActivityFilterActive = isPeriodActive || filterEngineerId !== 'all';

  const periodRangeLabel = useMemo(() => {
    const { from, to } = normalizedRange;
    if (from && to) {
      return from === to ? `يوم ${from}` : `من ${from} إلى ${to}`;
    }
    if (from) return `من ${from} حتى الآن`;
    if (to) return `حتى ${to}`;
    return 'كافة الفترات';
  }, [normalizedRange]);

  // Unique engineers who contributed daily entries or direct BOQ edits
  const engineerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const work of executedWorks) {
      if (work.boqItemId && work.authorId && work.authorName) {
        map.set(work.authorId, work.authorName);
      }
    }
    for (const item of boqItems) {
      for (const ch of item.changeHistory || []) {
        if (ch.actorId && ch.actorName) {
          map.set(ch.actorId, ch.actorName);
        }
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [executedWorks, boqItems]);

  // Precompute automatic cumulative rollup + period progress & modification events per BOQ item
  const computedRows = useMemo(() => {
    const weekCutoff = getSevenDaysAgoIsoDate();
    const { from: rangeFrom, to: rangeTo } = normalizedRange;

    const inPeriod = (dateStr: string): boolean => {
      if (!dateStr) return false;
      if (rangeFrom && dateStr < rangeFrom) return false;
      if (rangeTo && dateStr > rangeTo) return false;
      return true;
    };

    const dailyByBoq = new Map<
      string,
      {
        totalDaily: number;
        weekDaily: number;
        count: number;
        lastDate: string;
        allEvents: UnifiedChangeEvent[];
      }
    >();

    const boqLookup = new Map<string, BoqWorkItem>();
    for (const item of boqItems) {
      boqLookup.set(item.id, item);
    }

    for (const work of executedWorks) {
      if (!work.boqItemId) continue;
      const qty =
        typeof work.quantity === 'number' && Number.isFinite(work.quantity) ? work.quantity : 0;
      const entry = dailyByBoq.get(work.boqItemId) || {
        totalDaily: 0,
        weekDaily: 0,
        count: 0,
        lastDate: '',
        allEvents: []
      };
      entry.totalDaily += qty;
      if (work.workDate >= weekCutoff) {
        entry.weekDaily += qty;
      }
      entry.count += 1;
      if (work.workDate > entry.lastDate) {
        entry.lastDate = work.workDate;
      }

      const targetBoq = boqLookup.get(work.boqItemId);
      entry.allEvents.push({
        id: `daily_${work.id}`,
        boqItemId: work.boqItemId,
        boqItemName: targetBoq?.itemName || work.boqItemName || work.workDescription,
        projectId: work.projectId,
        projectName: work.projectName,
        unit: targetBoq?.unit || work.unit || 'م³',
        date: work.workDate,
        timestamp: work.updatedAt || work.createdAt,
        source: 'daily',
        actorId: work.authorId,
        actorName: work.authorName,
        quantityDelta: qty,
        summary: work.workDescription,
        locationArea: work.locationArea
      });

      dailyByBoq.set(work.boqItemId, entry);
    }

    return boqItems.map((item) => {
      const linked = dailyByBoq.get(item.id);
      const opening = item.openingExecutedQuantity || 0;
      const dailyTotal = linked?.totalDaily || 0;
      const executedQuantity = Math.round((opening + dailyTotal) * 1000) / 1000;
      const remainingQuantity = Math.max(
        0,
        Math.round((item.totalQuantity - executedQuantity) * 1000) / 1000
      );
      const overrunQuantity = Math.max(
        0,
        Math.round((executedQuantity - item.totalQuantity) * 1000) / 1000
      );
      const rawPercent = item.totalQuantity > 0 ? (executedQuantity / item.totalQuantity) * 100 : 0;
      const completionPercent = Math.min(100, Math.round(rawPercent * 10) / 10);
      const actualPercent = Math.round(rawPercent * 10) / 10;

      // Combine daily execution entries + direct BOQ item edits into one chronological audit trail
      const directEditEvents: UnifiedChangeEvent[] = (item.changeHistory || []).map((ch) => ({
        id: ch.id,
        boqItemId: item.id,
        boqItemName: item.itemName,
        projectId: item.projectId,
        projectName: item.projectName,
        unit: item.unit,
        date: ch.date,
        timestamp: ch.timestamp,
        source: 'boq_edit',
        changeType: ch.type,
        actorId: ch.actorId,
        actorName: ch.actorName,
        quantityDelta: Number.isFinite(ch.quantityDelta) ? ch.quantityDelta : 0,
        summary: ch.summary
      }));

      const allItemEvents: UnifiedChangeEvent[] = [
        ...(linked?.allEvents || []),
        ...directEditEvents
      ].sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return b.timestamp.localeCompare(a.timestamp);
      });

      const periodEvents = allItemEvents.filter((ev) => {
        if (isPeriodActive && !inPeriod(ev.date)) return false;
        if (filterEngineerId !== 'all' && ev.actorId !== filterEngineerId) return false;
        return true;
      });

      const periodDailyQty = periodEvents
        .filter((ev) => ev.source === 'daily')
        .reduce((sum, ev) => sum + ev.quantityDelta, 0);
      const periodManualDelta = periodEvents
        .filter((ev) => ev.source === 'boq_edit')
        .reduce((sum, ev) => sum + ev.quantityDelta, 0);
      const periodAddedQuantity = Math.round((periodDailyQty + periodManualDelta) * 1000) / 1000;
      const periodProgressPercent =
        item.totalQuantity > 0
          ? Math.round((periodAddedQuantity / item.totalQuantity) * 1000) / 10
          : 0;

      // Also include direct manual quantity deltas from the last 7 days into thisWeekExecuted
      const weekManualDelta = directEditEvents
        .filter((ev) => ev.date >= weekCutoff)
        .reduce((sum, ev) => sum + ev.quantityDelta, 0);
      const thisWeekExecuted =
        Math.round(((linked?.weekDaily || 0) + weekManualDelta) * 1000) / 1000;

      const contributorSet = new Set<string>();
      periodEvents.forEach((ev) => {
        if (ev.actorName) contributorSet.add(ev.actorName);
      });

      return {
        item,
        openingQuantity: opening,
        dailyLoggedQuantity: Math.round(dailyTotal * 1000) / 1000,
        executedQuantity,
        remainingQuantity,
        overrunQuantity,
        completionPercent,
        actualPercent,
        thisWeekExecuted,
        linkedEntriesCount: linked?.count || 0,
        lastWorkDate: linked?.lastDate || '',
        allEvents: allItemEvents,
        periodEvents,
        periodDailyQty: Math.round(periodDailyQty * 1000) / 1000,
        periodManualDelta: Math.round(periodManualDelta * 1000) / 1000,
        periodAddedQuantity,
        periodProgressPercent,
        periodChangesCount: periodEvents.length,
        periodContributors: Array.from(contributorSet)
      };
    });
  }, [boqItems, executedWorks, normalizedRange, isPeriodActive, filterEngineerId]);

  // Apply filters
  const filteredRows = useMemo(() => {
    const pq = prepareSmartSearchQuery(searchQuery);
    return computedRows.filter((row) => {
      const { item, completionPercent, overrunQuantity, periodChangesCount } = row;
      if (filterProjectId !== 'all' && item.projectId !== filterProjectId) return false;
      if (filterDiscipline !== 'all' && item.discipline !== filterDiscipline) return false;

      if (statusFilter === 'completed' && completionPercent < 100) return false;
      if (statusFilter === 'in_progress' && completionPercent >= 100) return false;
      if (statusFilter === 'with_obstacles' && !item.obstacles?.trim()) return false;
      if (statusFilter === 'overrun' && overrunQuantity <= 0) return false;

      if (isActivityFilterActive && onlyChangedInPeriod && periodChangesCount === 0) {
        return false;
      }

      if (pq.norm) {
        const matched = matchesSmartSearch(pq, [
          item.itemName,
          item.projectName,
          item.unit,
          item.obstacles,
          WORK_DISCIPLINE_CONFIG[item.discipline]?.labelAr,
          ...row.periodContributors
        ]);
        if (!matched) return false;
      }

      return true;
    });
  }, [
    computedRows,
    filterProjectId,
    filterDiscipline,
    statusFilter,
    isActivityFilterActive,
    onlyChangedInPeriod,
    searchQuery
  ]);

  // Summary metrics (including period progress rollup)
  const summary = useMemo(() => {
    const total = filteredRows.length;
    const completed = filteredRows.filter((r) => r.completionPercent >= 100).length;
    const withObstacles = filteredRows.filter((r) => Boolean(r.item.obstacles?.trim())).length;
    const withWeeklyTarget = filteredRows.filter(
      (r) => typeof r.item.weeklyTarget === 'number' && r.item.weeklyTarget > 0
    ).length;
    const avgPercent =
      total > 0
        ? Math.round(
            (filteredRows.reduce((acc, r) => acc + r.completionPercent, 0) / total) * 10
          ) / 10
        : 0;

    // Period activity rollup across filtered rows
    const changedRows = filteredRows.filter((r) => r.periodChangesCount > 0);
    const periodEventsAll = filteredRows.flatMap((r) => r.periodEvents);
    const periodDailyCount = periodEventsAll.filter((e) => e.source === 'daily').length;
    const periodEditCount = periodEventsAll.filter((e) => e.source === 'boq_edit').length;
    const periodContributorsSet = new Set<string>();
    periodEventsAll.forEach((e) => {
      if (e.actorName) periodContributorsSet.add(e.actorName);
    });
    const avgPeriodGainOnChanged =
      changedRows.length > 0
        ? Math.round(
            (changedRows.reduce((acc, r) => acc + r.periodProgressPercent, 0) /
              changedRows.length) *
              10
          ) / 10
        : 0;
    const avgPeriodGainOverall =
      total > 0
        ? Math.round(
            (filteredRows.reduce((acc, r) => acc + r.periodProgressPercent, 0) / total) * 10
          ) / 10
        : 0;

    return {
      total,
      completed,
      withObstacles,
      withWeeklyTarget,
      avgPercent,
      changedItemsCount: changedRows.length,
      periodTotalEvents: periodEventsAll.length,
      periodDailyCount,
      periodEditCount,
      periodContributors: Array.from(periodContributorsSet),
      avgPeriodGainOnChanged,
      avgPeriodGainOverall
    };
  }, [filteredRows]);

  // Events for the Period Change Log / Audit Trail Modal
  const modalHistoryData = useMemo(() => {
    if (!historyModalTargetId) return null;
    if (historyModalTargetId === 'all') {
      const events = filteredRows
        .flatMap((r) => (isActivityFilterActive ? r.periodEvents : r.allEvents))
        .sort((a, b) => {
          if (a.date !== b.date) return b.date.localeCompare(a.date);
          return b.timestamp.localeCompare(a.timestamp);
        });
      return {
        title: isActivityFilterActive
          ? `سجل التغييرات والتعديلات (${periodRangeLabel})`
          : 'سجل كافة التغييرات والتعديلات على البنود',
        subtitle:
          filterEngineerId !== 'all'
            ? `المهندس: ${engineerOptions.find((e) => e.id === filterEngineerId)?.name || ''}`
            : `${events.length} حركة وتعديل`,
        events,
        targetItem: null as BoqWorkItem | null
      };
    }
    const row = computedRows.find((r) => r.item.id === historyModalTargetId);
    if (!row) return null;
    const events = isActivityFilterActive ? row.periodEvents : row.allEvents;
    return {
      title: `سجل تقدم وتعديلات البند: ${row.item.itemName}`,
      subtitle: isActivityFilterActive
        ? `الفترة: ${periodRangeLabel} · ${events.length} حركة وتعديل`
        : `إجمالي السجل: ${events.length} حركة وتعديل`,
      events,
      targetItem: row.item
    };
  }, [
    historyModalTargetId,
    filteredRows,
    computedRows,
    isActivityFilterActive,
    periodRangeLabel,
    filterEngineerId,
    engineerOptions
  ]);

  const activeProject = useMemo(
    () => (filterProjectId !== 'all' ? projects.find((p) => p.id === filterProjectId) || null : null),
    [filterProjectId, projects]
  );

  // Open Create Modal
  const openCreateModal = () => {
    if (!canEdit) return;
    setEditingItem(null);
    setFormProjectId(filterProjectId !== 'all' ? filterProjectId : projects[0]?.id || '');
    setFormItemName('');
    setFormDiscipline('civil_structural');
    setFormUnit('م³');
    setFormTotalQty('');
    setFormOpeningQty('');
    setFormWeeklyTarget('');
    setFormObstacles('');
    setFormError(null);
    setIsItemModalOpen(true);
  };

  // Open Edit Modal
  const openEditModal = (item: BoqWorkItem) => {
    if (!canEdit) return;
    setEditingItem(item);
    setFormProjectId(item.projectId);
    setFormItemName(item.itemName);
    setFormDiscipline(item.discipline);
    setFormUnit(item.unit || 'م³');
    setFormTotalQty(String(item.totalQuantity));
    setFormOpeningQty(
      item.openingExecutedQuantity !== undefined && item.openingExecutedQuantity > 0
        ? String(item.openingExecutedQuantity)
        : ''
    );
    setFormWeeklyTarget(
      item.weeklyTarget !== undefined && item.weeklyTarget > 0 ? String(item.weeklyTarget) : ''
    );
    setFormObstacles(item.obstacles || '');
    setFormChangeDate(getTodayIsoDate());
    setFormError(null);
    setIsItemModalOpen(true);
  };

  const handleSaveBoqItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || isSavingItem) return;
    setFormError(null);

    const proj = projects.find((p) => p.id === formProjectId);
    if (!proj) {
      setFormError('يرجى اختيار المشروع.');
      return;
    }
    if (!formItemName.trim()) {
      setFormError('يرجى إدخال اسم البند.');
      return;
    }
    const parsedTotal = Number(formTotalQty);
    if (!Number.isFinite(parsedTotal) || parsedTotal <= 0) {
      setFormError('يرجى إدخال كمية الحصر الكلي للبند (رقم أكبر من صفر).');
      return;
    }
    const parsedOpening = formOpeningQty.trim() !== '' ? Number(formOpeningQty) : 0;
    if (!Number.isFinite(parsedOpening) || parsedOpening < 0) {
      setFormError('الكمية المنفذة السابقة يجب أن تكون صفراً أو رقماً موجباً.');
      return;
    }
    const parsedTarget = formWeeklyTarget.trim() !== '' ? Number(formWeeklyTarget) : 0;
    if (!Number.isFinite(parsedTarget) || parsedTarget < 0) {
      setFormError('المستهدف الأسبوعي يجب أن يكون صفراً أو رقماً موجباً.');
      return;
    }

    setIsSavingItem(true);
    try {
      if (editingItem) {
        await dataService.updateBoqItem(
          editingItem.id,
          {
            itemName: formItemName.trim(),
            discipline: formDiscipline,
            unit: formUnit.trim() || 'م³',
            totalQuantity: parsedTotal,
            openingExecutedQuantity: parsedOpening,
            weeklyTarget: parsedTarget,
            obstacles: formObstacles.trim()
          },
          {
            actorId: currentUser.id,
            actorName: currentUser.displayName,
            changeDate: formChangeDate || getTodayIsoDate()
          }
        );
        showToast(`تم تحديث البند «${formItemName.trim()}» وتسجيل التعديل في سجل التقدم بنجاح.`);
      } else {
        await dataService.addBoqItem({
          projectId: proj.id,
          projectName: proj.name,
          itemName: formItemName.trim(),
          discipline: formDiscipline,
          unit: formUnit.trim() || 'م³',
          totalQuantity: parsedTotal,
          openingExecutedQuantity: parsedOpening > 0 ? parsedOpening : undefined,
          weeklyTarget: parsedTarget > 0 ? parsedTarget : undefined,
          obstacles: formObstacles.trim() || undefined,
          createdBy: currentUser.id,
          createdByName: currentUser.displayName
        });
        showToast(`تمت إضافة البند «${formItemName.trim()}» إلى جدول الحصر.`);
      }
      setIsItemModalOpen(false);
    } catch (err) {
      setFormError(formatFirestoreError(err));
    } finally {
      setIsSavingItem(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem || !canEdit || isDeleting) return;
    setIsDeleting(true);
    try {
      await dataService.deleteBoqItem(deletingItem.id);
      showToast(`تم حذف البند «${deletingItem.itemName}».`);
      setDeletingItem(null);
    } catch (err) {
      setFormError(formatFirestoreError(err));
    } finally {
      setIsDeleting(false);
    }
  };

  // Excel Import Handlers
  const openImportModal = () => {
    if (!canEdit) return;
    setImportProjectId(filterProjectId !== 'all' ? filterProjectId : projects[0]?.id || '');
    setParsedImportRows([]);
    setImportFileName('');
    setImportError(null);
    setIsImportModalOpen(true);
  };

  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    setImportFileName(file.name);
    try {
      const parsed = await parseBoqItemsFromExcelFile(
        file,
        importDefaultDiscipline,
        importDefaultUnit
      );
      if (parsed.length === 0) {
        setImportError('لم يتم العثور على بنود صالحة تحتوي على كميات حصر في الملف.');
        setParsedImportRows([]);
        return;
      }
      setParsedImportRows(parsed);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'تعذر قراءة ملف الإكسل.');
      setParsedImportRows([]);
    }
  };

  const handleConfirmImport = async () => {
    if (!canEdit || isImporting || parsedImportRows.length === 0) return;
    const proj = projects.find((p) => p.id === importProjectId);
    if (!proj) {
      setImportError('يرجى اختيار المشروع المستهدف قبل الاستيراد.');
      return;
    }
    setIsImporting(true);
    setImportError(null);
    try {
      const saved = await dataService.addBoqItemsBatch(
        parsedImportRows.map((row) => ({
          projectId: proj.id,
          projectName: proj.name,
          itemName: row.itemName,
          discipline: row.discipline,
          unit: row.unit,
          totalQuantity: row.totalQuantity,
          openingExecutedQuantity:
            row.openingExecutedQuantity > 0 ? row.openingExecutedQuantity : undefined,
          weeklyTarget: row.weeklyTarget,
          obstacles: row.obstacles,
          createdBy: currentUser.id,
          createdByName: currentUser.displayName
        }))
      );
      setIsImportModalOpen(false);
      showToast(`تم استيراد ${saved.length} بند بنجاح لمشروع «${proj.name}».`);
    } catch (err) {
      setImportError(formatFirestoreError(err));
    } finally {
      setIsImporting(false);
    }
  };

  // Export Excel
  const handleExportExcel = async () => {
    if (filteredRows.length === 0 || isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const exportPayload: BoqProgressExportRow[] = filteredRows.map((r) => ({
        item: r.item,
        executedQuantity: r.executedQuantity,
        remainingQuantity: r.remainingQuantity,
        completionPercent: r.completionPercent,
        thisWeekExecuted: r.thisWeekExecuted,
        linkedEntriesCount: r.linkedEntriesCount,
        periodAddedQuantity: r.periodAddedQuantity,
        periodProgressPercent: r.periodProgressPercent,
        periodChangesCount: r.periodChangesCount,
        periodContributors: r.periodContributors
      }));
      await exportBoqProgressToExcel(
        exportPayload,
        activeProject?.name,
        isPeriodActive
          ? {
              from: normalizedRange.from || undefined,
              to: normalizedRange.to || undefined,
              label: periodRangeLabel
            }
          : null
      );
    } finally {
      setIsExportingExcel(false);
    }
  };

  // Export PDF
  const handleExportPdf = async () => {
    if (filteredRows.length === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const activeEngName =
        filterEngineerId !== 'all'
          ? engineerOptions.find((e) => e.id === filterEngineerId)?.name
          : undefined;

      const pdfMeta: { label: string; value: string }[] = [
        {
          label: 'المشروع',
          value: activeProject ? `${activeProject.name} (${activeProject.code})` : 'كافة المشاريع'
        },
        { label: 'تاريخ التقرير', value: todayStr },
        { label: 'عدد البنود', value: String(filteredRows.length) }
      ];
      if (isPeriodActive) {
        pdfMeta.push({ label: 'فترة التقدم', value: periodRangeLabel });
      }
      if (activeEngName) {
        pdfMeta.push({ label: 'المهندس', value: activeEngName });
      }

      const pdfColumns = isActivityFilterActive
        ? [
            { header: 'م', align: 'center' as const, width: '4%' },
            { header: 'البند', align: 'right' as const, width: '20%' },
            { header: 'الحصر الكلي', align: 'center' as const, width: '10%' },
            { header: 'كمية المنفذ', align: 'center' as const, width: '10%' },
            { header: 'المتبقي', align: 'center' as const, width: '9%' },
            { header: 'نسبة الإنجاز', align: 'center' as const, width: '9%' },
            { header: 'تقدم الفترة', align: 'center' as const, width: '12%' },
            { header: 'المستهدف الأسبوعي', align: 'center' as const, width: '11%' },
            { header: 'المعوقات', align: 'right' as const, width: '15%' }
          ]
        : [
            { header: 'م', align: 'center' as const, width: '4%' },
            { header: 'البند', align: 'right' as const, width: '22%' },
            { header: 'الحصر الكلي', align: 'center' as const, width: '11%' },
            { header: 'كمية المنفذ', align: 'center' as const, width: '11%' },
            { header: 'المتبقي', align: 'center' as const, width: '10%' },
            { header: 'نسبة الإنجاز', align: 'center' as const, width: '10%' },
            { header: 'المستهدف الأسبوعي', align: 'center' as const, width: '12%' },
            { header: 'المعوقات', align: 'right' as const, width: '20%' }
          ];

      const result = await generateTabularSectionPdfBlob({
        title: isPeriodActive
          ? `تقرير حصر وإنجاز الأعمال (${periodRangeLabel})`
          : 'جدول حصر وإنجاز الأعمال المنفذة (BOQ Progress Report)',
        subtitle: isPeriodActive
          ? `متابعة التقدم الفعلي والتعديلات المضافة خلال الفترة (${periodRangeLabel}) مع الحصر الكلي والمنفذ التراكمي`
          : 'متابعة الحصر الكلي، المنفذ التراكمي، المتبقي، نسبة الإنجاز، المستهدف الأسبوعي والمعوقات',
        meta: pdfMeta,
        kpis: isActivityFilterActive
          ? [
              { label: 'إجمالي البنود', value: summary.total, tone: 'blue' },
              { label: 'بنود شهدت تقدماً', value: summary.changedItemsCount, tone: 'emerald' },
              {
                label: 'متوسط التقدم بالفترة',
                value: `${summary.avgPeriodGainOnChanged >= 0 ? '+' : ''}${summary.avgPeriodGainOnChanged}%`,
                tone: 'teal'
              },
              { label: 'حركات وتعديلات الفترة', value: summary.periodTotalEvents, tone: 'amber' }
            ]
          : [
              { label: 'إجمالي البنود', value: summary.total, tone: 'blue' },
              { label: 'مكتمل 100%', value: summary.completed, tone: 'emerald' },
              { label: 'متوسط الإنجاز', value: `${summary.avgPercent}%`, tone: 'teal' },
              { label: 'بنود بها معوقات', value: summary.withObstacles, tone: 'amber' }
            ],
        sections: [
          {
            title: `بنود الحصر والإنجاز (${filteredRows.length} بند)`,
            columns: pdfColumns,
            rows: filteredRows.map((row, idx) => {
              const baseBefore = [
                { text: String(idx + 1), bold: true, tone: 'slate' as const },
                {
                  text: row.item.itemName,
                  bold: true,
                  subtext: `${!activeProject ? `${row.item.projectName} · ` : ''}${WORK_DISCIPLINE_CONFIG[row.item.discipline]?.labelAr || row.item.discipline} (${row.item.unit})`
                },
                { text: formatQty(row.item.totalQuantity), mono: true, bold: true },
                { text: formatQty(row.executedQuantity), mono: true, bold: true, tone: 'emerald' as const },
                {
                  text:
                    row.overrunQuantity > 0
                      ? `0 (+${formatQty(row.overrunQuantity)})`
                      : formatQty(row.remainingQuantity),
                  mono: true,
                  tone: (row.overrunQuantity > 0 ? 'rose' : 'slate') as 'rose' | 'slate'
                },
                {
                  text: `${row.actualPercent}%`,
                  mono: true,
                  bold: true,
                  tone: (row.overrunQuantity > 0
                    ? 'rose'
                    : row.completionPercent >= 100
                      ? 'emerald'
                      : row.completionPercent >= 50
                        ? 'blue'
                        : 'amber') as 'rose' | 'emerald' | 'blue' | 'amber'
                }
              ];

              const periodCell = isActivityFilterActive
                ? [
                    {
                      text:
                        row.periodAddedQuantity !== 0
                          ? `${row.periodAddedQuantity > 0 ? '+' : ''}${formatQty(row.periodAddedQuantity)} ${row.item.unit}`
                          : row.periodChangesCount > 0
                            ? `${row.periodChangesCount} تعديل`
                            : '—',
                      subtext:
                        row.periodAddedQuantity !== 0
                          ? `${row.periodProgressPercent > 0 ? '+' : ''}${row.periodProgressPercent}% · ${row.periodChangesCount} حركة`
                          : undefined,
                      mono: row.periodAddedQuantity !== 0,
                      bold: row.periodChangesCount > 0,
                      tone: (row.periodAddedQuantity > 0
                        ? 'emerald'
                        : row.periodAddedQuantity < 0
                          ? 'rose'
                          : 'slate') as 'emerald' | 'rose' | 'slate'
                    }
                  ]
                : [];

              const baseAfter = [
                {
                  text: row.item.weeklyTarget
                    ? `${formatQty(row.item.weeklyTarget)} ${row.item.unit}`
                    : '—',
                  subtext:
                    row.item.weeklyTarget && (isActivityFilterActive ? row.periodAddedQuantity : row.thisWeekExecuted) > 0
                      ? `${isActivityFilterActive ? 'فعلي الفترة' : 'فعلي 7 أيام'}: ${formatQty(isActivityFilterActive ? row.periodAddedQuantity : row.thisWeekExecuted)}`
                      : undefined
                },
                {
                  text: row.item.obstacles || '—',
                  tone: (row.item.obstacles ? 'amber' : 'slate') as 'amber' | 'slate'
                }
              ];

              return [...baseBefore, ...periodCell, ...baseAfter];
            })
          }
        ],
        fileName: `جدول_الحصر_والإنجاز_${activeProject ? activeProject.code : 'الكل'}${isPeriodActive && normalizedRange.from ? `_${normalizedRange.from}` : ''}_${todayStr}.pdf`
      });
      triggerPdfDownload(result.blob, result.fileName);
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      {feedbackBanner && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{feedbackBanner}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-emerald-600 hover:text-emerald-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Compact KPI Strip */}
      <GlassKpiStage columns={4} ariaLabel="ملخص بنود المقايسة">
        <GlassKpiCard
          title="إجمالي البنود"
          value={summary.total}
          unit="بند"
          note="بنود المقايسة المسجلة"
          icon={<ClipboardList className="w-[18px] h-[18px]" />}
          tint="blue"
          calmGrayNote
        />

        <GlassKpiCard
          title="متوسط نسبة الإنجاز"
          value={`${summary.avgPercent}%`}
          unit={`(${summary.completed} مكتمل)`}
          note="متوسط التقدم الكلي للبنود"
          icon={<TrendingUp className="w-[18px] h-[18px]" />}
          tint="emerald"
        />

        <GlassKpiCard
          title="بنود لها مستهدف أسبوعي"
          value={summary.withWeeklyTarget}
          unit="بند"
          note="بنود مخططة للأسبوع الحالي"
          icon={<Target className="w-[18px] h-[18px]" />}
          tint="indigo"
        />

        <GlassKpiCard
          title="بنود بها معوقات"
          value={summary.withObstacles}
          unit="بند"
          note={summary.withObstacles > 0 ? 'تحتاج متابعة وتذليل' : 'لا توجد معوقات حالياً'}
          icon={<AlertTriangle className="w-[18px] h-[18px]" />}
          tint="amber"
          tintedNumber={summary.withObstacles > 0}
        />
      </GlassKpiStage>

      {/* Filters + Actions Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={openCreateModal}
                  disabled={projects.length === 0}
                  className="min-h-[38px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة بند حصر</span>
                </button>
                <button
                  type="button"
                  onClick={openImportModal}
                  disabled={projects.length === 0}
                  className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Upload className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>استيراد من Excel</span>
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={filteredRows.length === 0 || isExportingExcel}
              className="min-h-[38px] px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 disabled:opacity-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {isExportingExcel ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              <span>تصدير Excel</span>
            </button>

            {allowPdfExport && (
              <button
                type="button"
                onClick={() => void handleExportPdf()}
                disabled={filteredRows.length === 0 || isExportingPdf}
                className="min-h-[38px] px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {isExportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                <span>تصدير PDF</span>
              </button>
            )}
          </div>
        </div>

        {/* Period Progress & Standard Filters */}
        <MobileFilterDrawer
          activeCount={
            (periodPreset !== 'all' ? 1 : 0) +
            (filterEngineerId !== 'all' ? 1 : 0) +
            (onlyChangedInPeriod ? 1 : 0) +
            (filterProjectId !== 'all' ? 1 : 0) +
            (filterDiscipline !== 'all' ? 1 : 0) +
            (statusFilter !== 'all' ? 1 : 0) +
            (searchQuery.trim() ? 1 : 0)
          }
          label="تصفية وبحث جدول الحصر"
          onReset={() => {
            applyPeriodPreset('all');
            setFilterEngineerId('all');
            setOnlyChangedInPeriod(false);
            onChangeFilterProjectId('all');
            setFilterDiscipline('all');
            setStatusFilter('all');
            setSearchQuery('');
          }}
        >
          <div className="space-y-3">
            {/* Period Progress Filter Bar (من تاريخ -> إلى تاريخ + المهندس + البنود المعدلة فقط) */}
            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 font-extrabold text-slate-700 dark:text-slate-200 ml-1">
                    <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>تقدم الفترة:</span>
                  </span>
                  {(
                    [
                      { id: 'all', label: 'الكل' },
                      { id: 'today', label: 'اليوم' },
                      { id: 'last7', label: 'آخر 7 أيام' },
                      { id: 'thisMonth', label: 'هذا الشهر' },
                      { id: 'last30', label: 'آخر 30 يوماً' }
                    ] as { id: PeriodPreset; label: string }[]
                  ).map((preset) => {
                    const active = periodPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPeriodPreset(preset.id)}
                        className={`px-2.5 py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${
                          active
                            ? 'bg-blue-600 text-white shadow-xs'
                            : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setHistoryModalTargetId('all')}
                    className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>
                      سجل التغييرات والتعديلات
                      {isActivityFilterActive ? ` (${summary.periodTotalEvents})` : ''}
                    </span>
                  </button>

                  {isActivityFilterActive && (
                    <button
                      type="button"
                      onClick={() => {
                        applyPeriodPreset('all');
                        setFilterEngineerId('all');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                      title="إعادة ضبط فلتر الفترة والمهندس"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>مسح الفترة</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
                <div>
                  <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                    من تاريخ
                  </label>
                  <input
                    type="date"
                    value={periodFrom}
                    onChange={(e) => {
                      setPeriodFrom(e.target.value);
                      setPeriodPreset(e.target.value || periodTo ? 'custom' : 'all');
                    }}
                    className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                    إلى تاريخ
                  </label>
                  <input
                    type="date"
                    value={periodTo}
                    onChange={(e) => {
                      setPeriodTo(e.target.value);
                      setPeriodPreset(periodFrom || e.target.value ? 'custom' : 'all');
                    }}
                    className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                    حسب تعديلات المهندس
                  </label>
                  <select
                    value={filterEngineerId}
                    onChange={(e) => setFilterEngineerId(e.target.value)}
                    className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-medium text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    <option value="all">كافة المهندسين ({engineerOptions.length})</option>
                    {engineerOptions.map((eng) => (
                      <option key={eng.id} value={eng.id}>
                        {eng.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <button
                    type="button"
                    disabled={!isActivityFilterActive}
                    onClick={() => setOnlyChangedInPeriod((prev) => !prev)}
                    className={`w-full h-9 px-3 rounded-xl border font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                      !isActivityFilterActive
                        ? 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
                        : onlyChangedInPeriod
                          ? 'bg-emerald-600 border-emerald-600 text-white cursor-pointer shadow-xs'
                          : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer'
                    }`}
                  >
                    <Filter className="w-3.5 h-3.5 shrink-0" />
                    <span>البنود التي شهدت تقدماً فقط</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Standard Filter Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs pt-2.5 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                  المشروع
                </label>
                <select
                  value={filterProjectId}
                  onChange={(e) => onChangeFilterProjectId(e.target.value)}
                  className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-medium text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                >
                  <option value="all">كافة المشاريع ({projects.length})</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                  التخصص
                </label>
                <select
                  value={filterDiscipline}
                  onChange={(e) => setFilterDiscipline(e.target.value)}
                  className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-medium text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                >
                  <option value="all">كافة التخصصات</option>
                  {(Object.keys(WORK_DISCIPLINE_CONFIG) as WorkDiscipline[]).map((key) => (
                    <option key={key} value={key}>
                      {WORK_DISCIPLINE_CONFIG[key].labelAr}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                  حالة البند
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-medium text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                >
                  <option value="all">الكل ({computedRows.length})</option>
                  <option value="in_progress">قيد التنفيذ (أقل من 100%)</option>
                  <option value="completed">مكتمل 100%</option>
                  <option value="with_obstacles">بنود بها معوقات فقط</option>
                  <option value="overrun">تجاوز الحصر الكلي</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                  بحث في البنود والمعوقات
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ابحث باسم البند، المعوق، أو المهندس..."
                    className="w-full h-9 pr-8 pl-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
                </div>
              </div>
            </div>
          </div>
        </MobileFilterDrawer>
      </div>

      {/* Period Progress Summary Banner (shown when date range or engineer filter is active) */}
      {isActivityFilterActive && (
        <div className="bg-gradient-to-l from-emerald-50/90 via-blue-50/70 to-indigo-50/80 dark:from-emerald-950/40 dark:via-slate-900 dark:to-indigo-950/40 rounded-2xl p-4 border border-emerald-200/90 dark:border-emerald-800/70 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-extrabold">
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>ملخص التقدم والتعديلات</span>
              </span>
              <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                {periodRangeLabel}
              </span>
              {filterEngineerId !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/80 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-blue-700 dark:text-blue-300">
                  <UserIcon className="w-3 h-3" />
                  <span>{engineerOptions.find((e) => e.id === filterEngineerId)?.name}</span>
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setHistoryModalTargetId('all')}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <History className="w-3.5 h-3.5" />
              <span>عرض سجل التعديلات بالتفصيل ({summary.periodTotalEvents})</span>
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="bg-white/85 dark:bg-slate-900/80 rounded-xl p-2.5 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                البنود التي شهدت تقدماً / تعديلات
              </div>
              <div className="text-base font-extrabold text-slate-900 dark:text-white font-mono tabular-nums mt-0.5">
                {summary.changedItemsCount}{' '}
                <span className="text-[11px] font-sans font-semibold text-slate-400">
                  من أصل {summary.total} بند
                </span>
              </div>
            </div>

            <div className="bg-white/85 dark:bg-slate-900/80 rounded-xl p-2.5 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                متوسط التقدم المضاف (للبنود المعدّلة)
              </div>
              <div
                className={`text-base font-extrabold font-mono tabular-nums mt-0.5 ${
                  summary.avgPeriodGainOnChanged >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {summary.avgPeriodGainOnChanged > 0 ? '+' : ''}
                {summary.avgPeriodGainOnChanged}%
              </div>
            </div>

            <div className="bg-white/85 dark:bg-slate-900/80 rounded-xl p-2.5 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                إجمالي الحركات والتعديلات
              </div>
              <div className="text-base font-extrabold text-indigo-700 dark:text-indigo-300 font-mono tabular-nums mt-0.5">
                {summary.periodTotalEvents}
                <span className="text-[10.5px] font-sans font-semibold text-slate-500 dark:text-slate-400 mr-1.5">
                  ({summary.periodDailyCount} يومي · {summary.periodEditCount} تعديل مباشر)
                </span>
              </div>
            </div>

            <div className="bg-white/85 dark:bg-slate-900/80 rounded-xl p-2.5 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                المهندسون المشاركون بالفترة
              </div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100 mt-1 truncate">
                {summary.periodContributors.length > 0
                  ? summary.periodContributors.join('، ')
                  : 'لا توجد تعديلات خلال هذه الفترة'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main BOQ Progress Table (Matching User's Reference Sheet Structure) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        {filteredRows.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
              <ClipboardList className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {boqItems.length === 0
                  ? 'لم يتم إضافة بنود حصر لهذا المشروع بعد'
                  : 'لا توجد بنود مطابقة للفلاتر الحالية'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                أضف بنود الحصر الكلي للمشروع (أو استوردها من ملف Excel) ليتم تجميع كميات السجل اليومي
                تلقائياً وحساب المتبقي ونسبة الإنجاز ومتابعة المستهدف الأسبوعي والمعوقات.
              </p>
            </div>
            {canEdit && boqItems.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة أول بند</span>
                </button>
                <button
                  type="button"
                  onClick={openImportModal}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>استيراد من Excel</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[920px]">
              <thead>
                <tr className="bg-blue-50/90 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100">
                  <th className="py-3 px-2.5 text-center font-extrabold w-10 border-l border-slate-200/80 dark:border-slate-700">
                    م
                  </th>
                  <th className="py-3 px-3 text-right font-extrabold min-w-[210px] border-l border-slate-200/80 dark:border-slate-700">
                    البند
                  </th>
                  <th className="py-3 px-3 text-center font-extrabold whitespace-nowrap border-l border-slate-200/80 dark:border-slate-700">
                    الحصر الكلي للبند
                  </th>
                  <th className="py-3 px-3 text-center font-extrabold whitespace-nowrap border-l border-slate-200/80 dark:border-slate-700">
                    كمية المنفذ
                  </th>
                  <th className="py-3 px-3 text-center font-extrabold whitespace-nowrap border-l border-slate-200/80 dark:border-slate-700">
                    المتبقي
                  </th>
                  <th className="py-3 px-3 text-center font-extrabold whitespace-nowrap min-w-[135px] border-l border-slate-200/80 dark:border-slate-700">
                    نسبة الإنجاز
                  </th>
                  {isActivityFilterActive && (
                    <th className="py-3 px-3 text-center font-extrabold whitespace-nowrap min-w-[145px] border-l border-emerald-200 dark:border-emerald-800 bg-emerald-50/90 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200">
                      <div>التقدم خلال الفترة</div>
                      <div className="text-[10px] font-semibold text-emerald-700/80 dark:text-emerald-300/80 mt-0.5">
                        {periodRangeLabel}
                      </div>
                    </th>
                  )}
                  <th className="py-3 px-3 text-center font-extrabold min-w-[140px] border-l border-slate-200/80 dark:border-slate-700">
                    المستهدف خلال أسبوع التقرير
                  </th>
                  <th className="py-3 px-3 text-right font-extrabold min-w-[190px] border-l border-slate-200/80 dark:border-slate-700">
                    المعوقات
                  </th>
                  <th className="py-3 px-2.5 text-center font-extrabold whitespace-nowrap">
                    إجراءات
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {filteredRows.map((row, idx) => {
                  const {
                    item,
                    executedQuantity,
                    remainingQuantity,
                    overrunQuantity,
                    completionPercent,
                    actualPercent,
                    thisWeekExecuted,
                    linkedEntriesCount,
                    openingQuantity,
                    dailyLoggedQuantity,
                    allEvents,
                    periodDailyQty,
                    periodManualDelta,
                    periodAddedQuantity,
                    periodProgressPercent,
                    periodChangesCount
                  } = row;
                  const canDeleteRow = canEdit && (isAdmin || item.createdBy === currentUser.id);
                  const isComplete = completionPercent >= 100;
                  const isOverrun = overrunQuantity > 0;
                  const hasPeriodChange = isActivityFilterActive && periodChangesCount > 0;
                  const barFillClass = isOverrun
                    ? 'from-rose-500/85 to-rose-300/30 dark:from-rose-500/60 dark:to-rose-500/15'
                    : isComplete
                      ? 'from-emerald-500/85 to-emerald-200/30 dark:from-emerald-500/60 dark:to-emerald-500/15'
                      : completionPercent >= 50
                        ? 'from-blue-500/80 to-blue-200/25 dark:from-blue-500/55 dark:to-blue-500/15'
                        : 'from-violet-400/80 to-violet-200/25 dark:from-violet-500/55 dark:to-violet-500/15';

                  return (
                    <tr
                      key={item.id}
                      className={`hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors align-middle ${
                        hasPeriodChange ? 'bg-emerald-50/35 dark:bg-emerald-950/15' : ''
                      }`}
                    >
                      <td className="py-3 px-2.5 text-center font-mono font-bold text-slate-500 dark:text-slate-400 border-l border-slate-100 dark:border-slate-800">
                        {idx + 1}
                      </td>

                      {/* البند */}
                      <td className="py-3 px-3 text-right border-l border-slate-100 dark:border-slate-800">
                        <div className="font-bold text-slate-900 dark:text-white leading-snug">
                          {item.itemName}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                          {filterProjectId === 'all' && (
                            <span className="font-semibold text-blue-700 dark:text-blue-400">
                              {item.projectName}
                            </span>
                          )}
                          <span>
                            {WORK_DISCIPLINE_CONFIG[item.discipline]?.labelAr || item.discipline}
                          </span>
                          <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-300">
                            {item.unit}
                          </span>
                          {linkedEntriesCount > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                onViewLinkedEntries(item, isPeriodActive ? normalizedRange : undefined)
                              }
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-bold cursor-pointer"
                              title="عرض حركات السجل اليومي المرتبطة بهذا البند"
                            >
                              <History className="w-3 h-3" />
                              <span>{linkedEntriesCount} حركة يومية</span>
                            </button>
                          )}
                        </div>
                      </td>

                      {/* الحصر الكلي للبند */}
                      <td className="py-3 px-3 text-center font-mono tabular-nums font-bold text-slate-900 dark:text-white border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">
                        {formatQty(item.totalQuantity)}
                        <span className="text-[10px] font-sans font-semibold text-slate-400 mr-1">
                          {item.unit}
                        </span>
                      </td>

                      {/* كمية المنفذ (تراكمي تلقائي) */}
                      <td className="py-3 px-3 text-center border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">
                        <div className="font-mono tabular-nums font-extrabold text-emerald-700 dark:text-emerald-400">
                          {formatQty(executedQuantity)}
                          <span className="text-[10px] font-sans font-semibold text-slate-400 mr-1">
                            {item.unit}
                          </span>
                        </div>
                        {(openingQuantity > 0 || dailyLoggedQuantity > 0) && (
                          <div
                            className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5"
                            title="تفاصيل التجميع التلقائي: رصيد سابق + مجموع السجل اليومي"
                          >
                            {openingQuantity > 0 ? `سابق ${formatQty(openingQuantity)}` : ''}
                            {openingQuantity > 0 && dailyLoggedQuantity > 0 ? ' + ' : ''}
                            {dailyLoggedQuantity > 0 ? `يومي ${formatQty(dailyLoggedQuantity)}` : ''}
                          </div>
                        )}
                      </td>

                      {/* المتبقي */}
                      <td className="py-3 px-3 text-center font-mono tabular-nums font-bold border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">
                        {isOverrun ? (
                          <div className="text-rose-600 dark:text-rose-400">
                            <div>0</div>
                            <div className="text-[10px] font-sans font-bold">
                              تجاوز +{formatQty(overrunQuantity)}
                            </div>
                          </div>
                        ) : (
                          <span
                            className={
                              remainingQuantity === 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-800 dark:text-slate-200'
                            }
                          >
                            {formatQty(remainingQuantity)}
                          </span>
                        )}
                      </td>

                      {/* نسبة الإنجاز (مع شريط تعبئة داخل الخلية مشابه للصورة) */}
                      <td className="py-2.5 px-3 border-l border-slate-100 dark:border-slate-800">
                        <div className="relative h-7 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 overflow-hidden flex items-center justify-center">
                          <div
                            className={`absolute inset-y-0 right-0 bg-gradient-to-l ${barFillClass} transition-all duration-300`}
                            style={{ width: `${Math.min(100, Math.max(0, completionPercent))}%` }}
                          />
                          <span className="relative z-10 font-mono tabular-nums font-extrabold text-xs text-slate-900 dark:text-white">
                            {actualPercent}%
                          </span>
                        </div>
                      </td>

                      {/* التقدم خلال الفترة (يظهر عند تفعيل فلتر الفترة أو المهندس) */}
                      {isActivityFilterActive && (
                        <td className="py-2.5 px-3 text-center border-l border-emerald-100 dark:border-emerald-900/50 bg-emerald-50/30 dark:bg-emerald-950/15 whitespace-nowrap">
                          {periodChangesCount > 0 ? (
                            <div className="space-y-0.5">
                              {periodAddedQuantity !== 0 ? (
                                <div className="inline-flex items-center justify-center gap-1.5">
                                  <span
                                    className={`font-mono tabular-nums font-extrabold ${
                                      periodAddedQuantity > 0
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-rose-600 dark:text-rose-400'
                                    }`}
                                  >
                                    {periodAddedQuantity > 0 ? '+' : ''}
                                    {formatQty(periodAddedQuantity)}{' '}
                                    <span className="text-[10px] font-sans font-semibold text-slate-500">
                                      {item.unit}
                                    </span>
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-extrabold ${
                                      periodProgressPercent >= 0
                                        ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                                        : 'bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200'
                                    }`}
                                  >
                                    {periodProgressPercent > 0 ? '+' : ''}
                                    {periodProgressPercent}%
                                  </span>
                                </div>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-bold">
                                  تعديل بيانات فقط
                                </span>
                              )}
                              {(periodDailyQty !== 0 || periodManualDelta !== 0) && (
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {periodDailyQty !== 0 ? `يومي +${formatQty(periodDailyQty)}` : ''}
                                  {periodDailyQty !== 0 && periodManualDelta !== 0 ? ' · ' : ''}
                                  {periodManualDelta !== 0
                                    ? `تعديل ${periodManualDelta > 0 ? '+' : ''}${formatQty(periodManualDelta)}`
                                    : ''}
                                </div>
                              )}
                              <div>
                                <button
                                  type="button"
                                  onClick={() => setHistoryModalTargetId(item.id)}
                                  className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                                >
                                  عرض {periodChangesCount}{' '}
                                  {periodChangesCount === 1 ? 'تعديل' : 'تعديلات'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      )}

                      {/* المستهدف خلال أسبوع التقرير */}
                      <td className="py-3 px-3 text-center border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">
                        {item.weeklyTarget && item.weeklyTarget > 0 ? (
                          <div>
                            <div className="font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                              {formatQty(item.weeklyTarget)}{' '}
                              <span className="text-[10px] font-sans font-semibold text-slate-400">
                                {item.unit}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {isActivityFilterActive ? 'فعلي الفترة:' : 'فعلي 7 أيام:'}{' '}
                              <span
                                className={`font-mono font-bold ${
                                  (isActivityFilterActive ? periodAddedQuantity : thisWeekExecuted) >=
                                  item.weeklyTarget
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-violet-600 dark:text-violet-400'
                                }`}
                              >
                                {formatQty(
                                  isActivityFilterActive ? periodAddedQuantity : thisWeekExecuted
                                )}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      {/* المعوقات */}
                      <td className="py-3 px-3 text-right border-l border-slate-100 dark:border-slate-800">
                        {item.obstacles?.trim() ? (
                          <div className="inline-flex items-start gap-1.5 px-2 py-1 rounded-lg bg-violet-50 dark:bg-violet-950/40 border border-violet-200/80 dark:border-violet-900 text-violet-900 dark:text-violet-200 text-[11px] leading-relaxed">
                            <AlertTriangle className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
                            <span>{item.obstacles}</span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      {/* إجراءات */}
                      <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onQuickLogWork(item)}
                              title="تسجيل كمية منفذة اليوم لهذا البند"
                              className="px-2 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Hammer className="w-3 h-3" />
                              <span>+ تنفيذ</span>
                            </button>
                          )}
                          {allEvents.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setHistoryModalTargetId(item.id)}
                              title="سجل التغييرات والتعديلات لهذا البند"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 dark:text-slate-400 dark:hover:text-indigo-300 dark:hover:bg-indigo-950/50 cursor-pointer transition-colors"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title="تعديل البند / المستهدف / المعوقات"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-violet-700 hover:bg-violet-50 dark:text-slate-400 dark:hover:text-violet-300 dark:hover:bg-violet-950/50 cursor-pointer transition-colors"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteRow && (
                            <button
                              type="button"
                              onClick={() => setDeletingItem(item)}
                              title="حذف البند"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-400 dark:hover:text-rose-400 dark:hover:bg-rose-950/50 cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!canEdit && linkedEntriesCount > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                onViewLinkedEntries(item, isPeriodActive ? normalizedRange : undefined)
                              }
                              className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold cursor-pointer"
                            >
                              السجل ({linkedEntriesCount})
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
      </div>

      {/* Add / Edit BOQ Item Modal */}
      {isItemModalOpen && canEdit && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 pb-safe sm:my-auto">
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <ClipboardList className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                    {editingItem ? 'تعديل بند الحصر والمتابعة' : 'إضافة بند جديد لجدول الحصر والإنجاز'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    يُحسب المنفذ التراكمي والمتبقي ونسبة الإنجاز تلقائياً من السجل اليومي
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsItemModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveBoqItem} className="p-4 sm:p-5 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 font-bold">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    المشروع <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={formProjectId}
                    onChange={(e) => setFormProjectId(e.target.value)}
                    disabled={Boolean(editingItem)}
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white disabled:opacity-60 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    التخصص <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={formDiscipline}
                    onChange={(e) => setFormDiscipline(e.target.value as WorkDiscipline)}
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    {(Object.keys(WORK_DISCIPLINE_CONFIG) as WorkDiscipline[]).map((key) => (
                      <option key={key} value={key}>
                        {WORK_DISCIPLINE_CONFIG[key].labelAr}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  اسم البند <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={300}
                  value={formItemName}
                  onChange={(e) => setFormItemName(e.target.value)}
                  placeholder="مثال: أعمال حفر، خرسانة عادية للأساسات، مباني طوب..."
                  className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الحصر الكلي للبند <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.001"
                    required
                    value={formTotalQty}
                    onChange={(e) => setFormTotalQty(e.target.value)}
                    placeholder="مثال: 6183"
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    وحدة القياس <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    list="boq-common-units"
                    value={formUnit}
                    onChange={(e) => setFormUnit(e.target.value)}
                    placeholder="م³"
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                  <datalist id="boq-common-units">
                    {COMMON_UNITS.map((u) => (
                      <option key={u} value={u} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    المستهدف الأسبوعي
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={formWeeklyTarget}
                    onChange={(e) => setFormWeeklyTarget(e.target.value)}
                    placeholder="اختياري"
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className={editingItem ? 'grid grid-cols-1 sm:grid-cols-3 gap-3 items-start' : ''}>
                <div className={editingItem ? 'sm:col-span-2' : ''}>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    كمية منفذة سابقة / تعديل مباشر (اختياري)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={formOpeningQty}
                    onChange={(e) => setFormOpeningQty(e.target.value)}
                    placeholder="0 — اتركه فارغاً إذا كان التنفيذ سيُحسب كلياً من السجل اليومي"
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
                    <Info className="w-3 h-3 shrink-0" />
                    <span>يُضاف هذا الرصيد تلقائياً إلى مجموع الكميات اليومية المسجلة لهذا البند.</span>
                  </p>
                </div>

                {editingItem && (
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      تاريخ التعديل
                    </label>
                    <input
                      type="date"
                      value={formChangeDate}
                      onChange={(e) => setFormChangeDate(e.target.value || getTodayIsoDate())}
                      className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                      يُستخدم لاحتساب التقدم ضمن فلتر الفترة
                    </p>
                  </div>
                )}
              </div>

              {editingItem &&
                (() => {
                  const prevVal = editingItem.openingExecutedQuantity || 0;
                  const nextVal =
                    formOpeningQty.trim() !== '' && Number.isFinite(Number(formOpeningQty))
                      ? Math.max(0, Number(formOpeningQty))
                      : 0;
                  const delta = Math.round((nextVal - prevVal) * 1000) / 1000;
                  if (delta === 0) return null;
                  return (
                    <div
                      className={`px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center gap-2 ${
                        delta > 0
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                          : 'bg-violet-50 dark:bg-violet-950/50 border-violet-200 dark:border-violet-800 text-violet-800 dark:text-violet-200'
                      }`}
                    >
                      <ArrowUpRight className="w-4 h-4 shrink-0" />
                      <span>
                        سيتم تسجيل {delta > 0 ? 'زيادة' : 'تخفيض'} بمقدار{' '}
                        <span className="font-mono">
                          ({delta > 0 ? '+' : ''}
                          {formatQty(delta)} {formUnit || editingItem.unit})
                        </span>{' '}
                        بتاريخ <span className="font-mono">{formChangeDate}</span> لتظهر تلقائياً في
                        تقدم الفترة.
                      </span>
                    </div>
                  );
                })()}

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  المعوقات (اختياري)
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={formObstacles}
                  onChange={(e) => setFormObstacles(e.target.value)}
                  placeholder="اكتب أي معوقات تؤثر على تنفيذ البند حالياً..."
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsItemModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSavingItem}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingItem && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingItem ? 'حفظ التعديلات' : 'إضافة البند'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import BOQ from Excel Modal */}
      {isImportModalOpen && canEdit && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 pb-safe sm:my-auto">
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                    استيراد بنود الحصر والإنجاز من Excel
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    يتعرف النظام تلقائياً على أعمدة: البند، الحصر الكلي، كمية المنفذ، المستهدف، المعوقات
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    المشروع المستهدف <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={importProjectId}
                    onChange={(e) => setImportProjectId(e.target.value)}
                    className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    التخصص الافتراضي
                  </label>
                  <select
                    value={importDefaultDiscipline}
                    onChange={(e) => setImportDefaultDiscipline(e.target.value as WorkDiscipline)}
                    className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  >
                    {(Object.keys(WORK_DISCIPLINE_CONFIG) as WorkDiscipline[]).map((key) => (
                      <option key={key} value={key}>
                        {WORK_DISCIPLINE_CONFIG[key].labelAr}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الوحدة الافتراضية
                  </label>
                  <input
                    type="text"
                    value={importDefaultUnit}
                    onChange={(e) => setImportDefaultUnit(e.target.value)}
                    className="w-full h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-300 dark:border-slate-700">
                <div className="flex items-center gap-2">
                  <input
                    ref={importFileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.xlsm,.csv"
                    onChange={handleSelectImportFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => importFileInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>اختيار ملف Excel</span>
                  </button>
                  {importFileName && (
                    <span className="font-bold text-slate-700 dark:text-slate-200 truncate max-w-[200px]">
                      {importFileName}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void downloadBoqTemplateExcel()}
                  className="px-3 py-1.5 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل نموذج جاهز</span>
                </button>
              </div>

              {importError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 font-bold">
                  {importError}
                </div>
              )}

              {parsedImportRows.length > 0 && (
                <div className="space-y-2">
                  <div className="font-bold text-emerald-700 dark:text-emerald-400">
                    تم التعرف على {parsedImportRows.length} بند جاهز للاستيراد (معاينة أول 10 بنود):
                  </div>
                  <div className="max-h-56 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                        <tr>
                          <th className="p-2 text-right font-bold">البند</th>
                          <th className="p-2 text-center font-bold">الحصر الكلي</th>
                          <th className="p-2 text-center font-bold">منفذ سابق</th>
                          <th className="p-2 text-center font-bold">الوحدة</th>
                          <th className="p-2 text-center font-bold">مستهدف أسبوعي</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {parsedImportRows.slice(0, 10).map((r, i) => (
                          <tr key={i}>
                            <td className="p-2 font-bold text-slate-800 dark:text-slate-100">
                              {r.itemName}
                            </td>
                            <td className="p-2 text-center font-mono">{formatQty(r.totalQuantity)}</td>
                            <td className="p-2 text-center font-mono">
                              {formatQty(r.openingExecutedQuantity)}
                            </td>
                            <td className="p-2 text-center">{r.unit}</td>
                            <td className="p-2 text-center font-mono">
                              {r.weeklyTarget ? formatQty(r.weeklyTarget) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsImportModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="button"
                  disabled={parsedImportRows.length === 0 || isImporting}
                  onClick={() => void handleConfirmImport()}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isImporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>استيراد ({parsedImportRows.length}) بند</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete BOQ Item Confirmation Modal */}
      {deletingItem && canEdit && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 p-5 pb-safe space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  تأكيد حذف البند من جدول الحصر
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  هل أنت متأكد من حذف البند «{deletingItem.itemName}»؟ لن يتم حذف سجلات التنفيذ
                  اليومية السابقة، لكنها لن تعود مرتبطة بهذا البند.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingItem(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>تأكيد الحذف</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Period Change Log & Engineer Additions Timeline Modal */}
      {modalHistoryData && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-2xl rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 overflow-hidden sm:my-auto flex flex-col max-h-[92dvh] sm:max-h-[85vh] pb-safe">
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <History className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
                    {modalHistoryData.title}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {modalHistoryData.subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalTargetId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-2.5 text-xs flex-1">
              {modalHistoryData.events.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <History className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
                  <p className="font-bold text-slate-700 dark:text-slate-300">
                    لا توجد إضافات أو تعديلات مسجلة خلال هذه الفترة
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    عند تسجيل تنفيذ يومي مرتبط ببند أو تعديل كميات أي بند، سيظهر هنا تلقائياً باسم
                    المهندس والتاريخ والكمية المضافة.
                  </p>
                </div>
              ) : (
                modalHistoryData.events.map((ev) => {
                  const sourceLabel =
                    ev.source === 'daily'
                      ? 'تسجيل تنفيذ يومي'
                      : ev.changeType === 'executed_adjusted'
                        ? 'تعديل كمية منفذة'
                        : ev.changeType === 'total_adjusted'
                          ? 'تعديل الحصر الكلي'
                          : ev.changeType === 'target_updated'
                            ? 'تحديث المستهدف'
                            : ev.changeType === 'obstacles_updated'
                              ? 'تحديث المعوقات'
                              : 'تعديل بيانات البند';

                  const sourceBadgeClass =
                    ev.source === 'daily'
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                      : ev.changeType === 'executed_adjusted'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : 'bg-violet-50 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 border-violet-200 dark:border-violet-800';

                  return (
                    <div
                      key={ev.id}
                      className="p-3 rounded-xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-extrabold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700">
                            {ev.date}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold ${sourceBadgeClass}`}
                          >
                            {sourceLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            <UserIcon className="w-3 h-3 text-slate-400" />
                            <span>{ev.actorName}</span>
                          </span>
                        </div>

                        {ev.quantityDelta !== 0 && (
                          <span
                            className={`px-2 py-0.5 rounded-lg font-mono font-extrabold text-xs ${
                              ev.quantityDelta > 0
                                ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                                : 'bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200'
                            }`}
                          >
                            {ev.quantityDelta > 0 ? '+' : ''}
                            {formatQty(ev.quantityDelta)} {ev.unit}
                          </span>
                        )}
                      </div>

                      {!modalHistoryData.targetItem && (
                        <div className="text-[11px] font-extrabold text-blue-700 dark:text-blue-400">
                          {ev.boqItemName}
                          {filterProjectId === 'all' && (
                            <span className="text-slate-500 dark:text-slate-400 font-semibold mr-1.5">
                              · {ev.projectName}
                            </span>
                          )}
                        </div>
                      )}

                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        {ev.summary}
                        {ev.locationArea ? ` — الموقع: ${ev.locationArea}` : ''}
                      </p>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-3.5 sm:p-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 bg-slate-50/60 dark:bg-slate-900">
              {modalHistoryData.targetItem ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = modalHistoryData.targetItem!;
                    setHistoryModalTargetId(null);
                    onViewLinkedEntries(target, isPeriodActive ? normalizedRange : undefined);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-bold cursor-pointer"
                >
                  فتح الحركات اليومية للبند
                </button>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  يشمل تسجيلات السجل اليومي والتعديلات المباشرة على بنود الحصر
                </span>
              )}
              <button
                type="button"
                onClick={() => setHistoryModalTargetId(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-bold cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
