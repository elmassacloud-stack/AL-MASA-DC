import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ClipboardCheck,
  Clock,
  Edit3,
  FileDown,
  FileSpreadsheet,
  Filter,
  FolderKanban,
  Layers,
  Link2,
  Loader2,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
  XCircle
} from 'lucide-react';
import {
  BoqApprovalMode,
  BoqWorkItem,
  DailyReport,
  ExecutedWork,
  ExecutionIrRecord,
  Project,
  SharedExcelLogFile,
  SubmittalStatusCode,
  UserProfile,
  WorkDiscipline
} from '../../types';
import { dataService } from '../../services/dataService';
import { canExportPdf, canUserEdit } from '../../utils/accessControl';
import {
  buildExecutionAnalytics,
  buildExecutionDemoDataset,
  ComputedExecutionBoqItem,
  EXECUTION_DISCIPLINE_LABELS,
  ExecutionQuickFilter,
  ProjectExecutionSummary,
  UnifiedExecutionIr
} from '../../utils/executionAnalytics';
import {
  generateTabularSectionPdfBlob,
  TabularPdfCell,
  TabularPdfSection,
  TabularPdfTone,
  triggerPdfDownload
} from '../../utils/pdfReportExporter';

interface ExecutionViewProps {
  currentUser: UserProfile;
  projects: Project[];
  boqItems: BoqWorkItem[];
  executedWorks: ExecutedWork[];
  reports: DailyReport[];
  executionIrRecords: ExecutionIrRecord[];
  sharedExcelLogs: SharedExcelLogFile[];
  stalledDaysLimit?: number;
}

const DISCIPLINE_OPTIONS: WorkDiscipline[] = [
  'architectural',
  'civil_structural',
  'electrical',
  'mechanical',
  'finishing',
  'infrastructure',
  'other'
];

const STATUS_CODE_OPTIONS: Array<{
  code: SubmittalStatusCode;
  label: string;
  short: string;
}> = [
  { code: 'A', label: 'A — معتمد بالكامل', short: 'A معتمد' },
  { code: 'B', label: 'B — معتمد مع ملاحظات', short: 'B معتمد بملاحظات' },
  { code: 'W', label: 'W — قيد المراجعة / انتظار', short: 'W قيد المراجعة' },
  { code: 'C', label: 'C — إعادة تقديم', short: 'C إعادة تقديم' },
  { code: 'D', label: 'D — مرفوض', short: 'D مرفوض' },
  { code: 'H', label: 'H — معلق', short: 'H معلق' }
];

const UNIT_SUGGESTIONS = ['م²', 'م³', 'م.ط', 'طن', 'عدد', 'مقطوعية', 'كجم', 'نقطة'];

function formatNum(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '0';
  const rounded =
    decimals === 0 ? Math.round(value) : Math.round(value * Math.pow(10, decimals)) / Math.pow(10, decimals);
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals
  });
}

function getStatusBadgeClasses(code: SubmittalStatusCode | null): string {
  if (code === 'A' || code === 'B') {
    return 'bg-[#10B981]/15 text-[#059669] dark:text-[#10B981] border border-[#10B981]/35';
  }
  if (code === 'W') {
    return 'bg-[#F59E0B]/15 text-[#B45309] dark:text-[#F59E0B] border border-[#F59E0B]/35';
  }
  if (code === 'C' || code === 'D') {
    return 'bg-[#EF4444]/15 text-[#DC2626] dark:text-[#EF4444] border border-[#EF4444]/35';
  }
  if (code === 'H') {
    return 'bg-purple-500/15 text-purple-700 dark:text-purple-400 border border-purple-500/35';
  }
  return 'bg-[#EF4444]/15 text-[#DC2626] dark:text-[#EF4444] border border-[#EF4444]/35';
}

function getStatusToneForPdf(code: SubmittalStatusCode | null): TabularPdfTone {
  if (code === 'A' || code === 'B') return 'emerald';
  if (code === 'W') return 'amber';
  if (code === 'C' || code === 'D' || code === null) return 'rose';
  return 'slate';
}

function getExecutionStateLabel(state: ComputedExecutionBoqItem['executionStatus']): {
  label: string;
  classes: string;
} {
  if (state === 'completed') {
    return {
      label: 'مكتمل',
      classes: 'bg-[#10B981]/15 text-[#059669] dark:text-[#10B981] border border-[#10B981]/30'
    };
  }
  if (state === 'in_progress') {
    return {
      label: 'جاري',
      classes: 'bg-[#F5B301]/15 text-[#A16207] dark:text-[#F5B301] border border-[#F5B301]/35'
    };
  }
  return {
    label: 'لم يبدأ',
    classes: 'bg-slate-100 text-slate-600 dark:bg-[#1E1E1E] dark:text-slate-400 border border-slate-200 dark:border-[#2E2E2E]'
  };
}

export const ExecutionView: React.FC<ExecutionViewProps> = ({
  currentUser,
  projects,
  boqItems,
  executedWorks,
  reports,
  executionIrRecords,
  sharedExcelLogs,
  stalledDaysLimit = 7
}) => {
  const canEdit = canUserEdit(currentUser);
  const canExport = canExportPdf(currentUser);

  // Determine whether real execution data exists; if empty, offer clean preview mode
  const hasRealData = useMemo(() => {
    const accessibleIds = new Set(projects.map((p) => p.id));
    const hasBoq = boqItems.some((b) => accessibleIds.has(b.projectId));
    const hasIr = executionIrRecords.some((r) => accessibleIds.has(r.projectId));
    const hasRepIr = reports.some(
      (rep) =>
        accessibleIds.has(rep.projectId) &&
        ((rep.submittedWorks?.length || 0) > 0 || (rep.receivedWorks?.length || 0) > 0)
    );
    return hasBoq || hasIr || hasRepIr;
  }, [projects, boqItems, executionIrRecords, reports]);

  const [demoDismissed, setDemoDismissed] = useState(false);
  const isDemoMode = !hasRealData && !demoDismissed;

  const demoBundle = useMemo(
    () => (isDemoMode ? buildExecutionDemoDataset(projects) : null),
    [isDemoMode, projects]
  );

  const effectiveProjects = demoBundle ? demoBundle.projects : projects;
  const effectiveBoqItems = demoBundle ? demoBundle.boqItems : boqItems;
  const effectiveIrRecords = demoBundle ? demoBundle.irRecords : executionIrRecords;
  const effectiveExecutedWorks = isDemoMode ? [] : executedWorks;
  const effectiveReports = isDemoMode ? [] : reports;
  const effectiveExcelLogs = isDemoMode ? [] : sharedExcelLogs;

  // Filter states
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[] | null>(null); // null => all projects
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectMenuSearch, setProjectMenuSearch] = useState('');
  const projectMenuRef = useRef<HTMLDivElement>(null);

  const [disciplineFilter, setDisciplineFilter] = useState<WorkDiscipline | 'all'>('all');
  const [quickFilter, setQuickFilter] = useState<ExecutionQuickFilter>('all');

  // Drill-down navigation state
  const [focusedProjectId, setFocusedProjectId] = useState<string | null>(null);
  const [detailSubTab, setDetailSubTab] = useState<'boq' | 'irs'>('boq');
  const [boqSearch, setBoqSearch] = useState('');
  const [irSearch, setIrSearch] = useState('');
  const [irStatusFilter, setIrStatusFilter] = useState<'all' | 'approved' | 'W' | 'rejected' | 'H'>('all');
  const [irLinkedBoqFilterId, setIrLinkedBoqFilterId] = useState<string | null>(null);

  // Modal states
  const [boqModalOpen, setBoqModalOpen] = useState(false);
  const [editingBoq, setEditingBoq] = useState<BoqWorkItem | null>(null);
  const [boqFormProjectId, setBoqFormProjectId] = useState('');
  const [boqFormName, setBoqFormName] = useState('');
  const [boqFormDiscipline, setBoqFormDiscipline] = useState<WorkDiscipline>('architectural');
  const [boqFormUnit, setBoqFormUnit] = useState('م²');
  const [boqFormTotal, setBoqFormTotal] = useState('');
  const [boqFormExecuted, setBoqFormExecuted] = useState('');
  const [boqFormWeeklyTarget, setBoqFormWeeklyTarget] = useState('');
  const [boqFormObstacles, setBoqFormObstacles] = useState('');
  const [boqFormApprovalMode, setBoqFormApprovalMode] = useState<BoqApprovalMode>('auto');
  const [boqFormLinkedIrCodes, setBoqFormLinkedIrCodes] = useState('');
  const [boqFormCategoryTag, setBoqFormCategoryTag] = useState('');
  const [boqFormManualQty, setBoqFormManualQty] = useState('');
  const [boqFormManualStatus, setBoqFormManualStatus] = useState<SubmittalStatusCode>('A');
  const [boqFormApprovalNotes, setBoqFormApprovalNotes] = useState('');

  const [irModalOpen, setIrModalOpen] = useState(false);
  const [editingIr, setEditingIr] = useState<ExecutionIrRecord | null>(null);
  const [irFormProjectId, setIrFormProjectId] = useState('');
  const [irFormBoqId, setIrFormBoqId] = useState('');
  const [irFormNumber, setIrFormNumber] = useState('');
  const [irFormRev, setIrFormRev] = useState('0');
  const [irFormFloor, setIrFormFloor] = useState('');
  const [irFormDiscipline, setIrFormDiscipline] = useState<WorkDiscipline>('architectural');
  const [irFormCompletion, setIrFormCompletion] = useState('100');
  const [irFormApprovedQty, setIrFormApprovedQty] = useState('');
  const [irFormStatus, setIrFormStatus] = useState<SubmittalStatusCode>('W');
  const [irFormDate, setIrFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [irFormDescription, setIrFormDescription] = useState('');
  const [irFormNotes, setIrFormNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = (type: 'success' | 'error', text: string) => {
    setFeedbackToast({ type, text });
    setTimeout(() => {
      setFeedbackToast((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  };

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target as Node)) {
        setProjectMenuOpen(false);
      }
    };
    if (projectMenuOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [projectMenuOpen]);

  // Reset focused project if it no longer exists in effectiveProjects
  useEffect(() => {
    if (focusedProjectId && !effectiveProjects.some((p) => p.id === focusedProjectId)) {
      setFocusedProjectId(null);
      setIrLinkedBoqFilterId(null);
    }
  }, [focusedProjectId, effectiveProjects]);

  // Active project filter set
  const allProjectIds = useMemo(() => effectiveProjects.map((p) => p.id), [effectiveProjects]);
  const activeProjectIdSet = useMemo(() => {
    if (selectedProjectIds === null) return new Set(allProjectIds);
    return new Set(selectedProjectIds.filter((id) => allProjectIds.includes(id)));
  }, [selectedProjectIds, allProjectIds]);

  const isAllProjectsSelected =
    allProjectIds.length > 0 && activeProjectIdSet.size === allProjectIds.length;

  const handleToggleAllProjects = () => {
    if (isAllProjectsSelected) {
      setSelectedProjectIds([]);
    } else {
      setSelectedProjectIds(null);
    }
  };

  const handleToggleSingleProject = (projectId: string) => {
    const current =
      selectedProjectIds === null ? [...allProjectIds] : [...selectedProjectIds];
    const exists = current.includes(projectId);
    const next = exists ? current.filter((id) => id !== projectId) : [...current, projectId];
    setSelectedProjectIds(next.length === allProjectIds.length ? null : next);
  };

  const filteredProjectsList = useMemo(
    () => effectiveProjects.filter((p) => activeProjectIdSet.has(p.id)),
    [effectiveProjects, activeProjectIdSet]
  );

  // Full analytics across selected projects
  const baseAnalytics = useMemo(() => {
    return buildExecutionAnalytics({
      projects: filteredProjectsList,
      boqItems: effectiveBoqItems,
      executedWorks: effectiveExecutedWorks,
      reports: effectiveReports,
      executionIrRecords: effectiveIrRecords,
      sharedExcelLogs: effectiveExcelLogs,
      stalledDaysLimit
    });
  }, [
    filteredProjectsList,
    effectiveBoqItems,
    effectiveExecutedWorks,
    effectiveReports,
    effectiveIrRecords,
    effectiveExcelLogs,
    stalledDaysLimit
  ]);

  // Apply Discipline + Quick Filters to BOQ & IR views
  const matchesDiscipline = (disc: WorkDiscipline) =>
    disciplineFilter === 'all' || disc === disciplineFilter;

  const matchesQuickFilterBoq = (row: ComputedExecutionBoqItem) => {
    if (quickFilter === 'all') return true;
    if (quickFilter === 'executed_no_ir') return row.isExecutedNoIr;
    if (quickFilter === 'executed_delayed_w') return row.isExecutedDelayedW;
    if (quickFilter === 'approved_ready') return row.isApprovedReady;
    return true;
  };

  const matchesQuickFilterIr = (ir: UnifiedExecutionIr) => {
    if (quickFilter === 'all') return true;
    if (quickFilter === 'executed_no_ir') return false;
    if (quickFilter === 'executed_delayed_w') return ir.isDelayedW;
    if (quickFilter === 'approved_ready') return ir.statusCode === 'A' || ir.statusCode === 'B';
    return true;
  };

  // Filtered KPIs (respects project & discipline filters; focused project if drilled in)
  const scopedProjectSummaries = useMemo(() => {
    return baseAnalytics.projectSummaries.map((summary) => {
      const boqs = summary.boqItems.filter((b) => matchesDiscipline(b.item.discipline));
      const irs = summary.irRecords.filter((i) => matchesDiscipline(i.discipline));
      const totalBoqCount = boqs.length;
      const completedBoqCount = boqs.filter((b) => b.executionStatus === 'completed').length;
      const inProgressBoqCount = boqs.filter((b) => b.executionStatus === 'in_progress').length;
      const notStartedBoqCount = boqs.filter((b) => b.executionStatus === 'not_started').length;
      const execSum = boqs.reduce((s, b) => s + b.executionPercent, 0);
      const appSum = boqs.reduce((s, b) => s + b.approvalOfTotalPercent, 0);
      const weightedExecutionPercent =
        totalBoqCount > 0 ? Math.round((execSum / totalBoqCount) * 10) / 10 : 0;
      const weightedApprovalOfTotalPercent =
        totalBoqCount > 0 ? Math.round((appSum / totalBoqCount) * 10) / 10 : 0;
      const weightedApprovalOfExecutedPercent =
        execSum > 0 ? Math.min(100, Math.round((appSum / execSum) * 1000) / 10) : 0;
      const approvalGapPercent = Math.max(
        0,
        Math.round((weightedExecutionPercent - weightedApprovalOfTotalPercent) * 10) / 10
      );

      const approvedIrsCount = irs.filter((i) => i.statusCode === 'A' || i.statusCode === 'B').length;
      const pendingIrsCount = irs.filter((i) => i.statusCode === 'W').length;
      const rejectedIrsCount = irs.filter((i) => i.statusCode === 'C' || i.statusCode === 'D').length;
      const holdIrsCount = irs.filter((i) => i.statusCode === 'H').length;
      const delayedWIrsCount = irs.filter((i) => i.isDelayedW).length;
      const totalIrsCount = irs.length;
      const approvedToSubmittedPercent =
        totalIrsCount > 0 ? Math.round((approvedIrsCount / totalIrsCount) * 1000) / 10 : 0;

      return {
        ...summary,
        boqItems: boqs,
        irRecords: irs,
        totalBoqCount,
        completedBoqCount,
        inProgressBoqCount,
        notStartedBoqCount,
        weightedExecutionPercent,
        weightedApprovalOfTotalPercent,
        weightedApprovalOfExecutedPercent,
        approvalGapPercent,
        gapBoqItemsCount: boqs.filter((b) => b.hasApprovalGap).length,
        executedNoIrCount: boqs.filter((b) => b.isExecutedNoIr).length,
        executedDelayedWCount: boqs.filter((b) => b.isExecutedDelayedW).length,
        approvedReadyCount: boqs.filter((b) => b.isApprovedReady).length,
        totalIrsCount,
        approvedIrsCount,
        pendingIrsCount,
        rejectedIrsCount,
        holdIrsCount,
        delayedWIrsCount,
        approvedToSubmittedPercent
      } as ProjectExecutionSummary;
    });
  }, [baseAnalytics.projectSummaries, disciplineFilter]);

  const focusedProjectSummary = useMemo(
    () =>
      focusedProjectId
        ? scopedProjectSummaries.find((s) => s.project.id === focusedProjectId) || null
        : null,
    [focusedProjectId, scopedProjectSummaries]
  );

  // KPI metrics reflect either the drilled-in project or the filtered portfolio
  const activeKpiScope = useMemo(() => {
    const summaries = focusedProjectSummary ? [focusedProjectSummary] : scopedProjectSummaries;
    const allBoqs = summaries.flatMap((s) => s.boqItems);
    const allIrs = summaries.flatMap((s) => s.irRecords);
    const totalBoqCount = allBoqs.length;
    const completedBoqCount = allBoqs.filter((b) => b.executionStatus === 'completed').length;
    const inProgressBoqCount = allBoqs.filter((b) => b.executionStatus === 'in_progress').length;
    const notStartedBoqCount = allBoqs.filter((b) => b.executionStatus === 'not_started').length;
    const execSum = allBoqs.reduce((s, b) => s + b.executionPercent, 0);
    const appSum = allBoqs.reduce((s, b) => s + b.approvalOfTotalPercent, 0);
    const weightedExecutionPercent =
      totalBoqCount > 0 ? Math.round((execSum / totalBoqCount) * 10) / 10 : 0;
    const weightedApprovalOfTotalPercent =
      totalBoqCount > 0 ? Math.round((appSum / totalBoqCount) * 10) / 10 : 0;
    const weightedApprovalOfExecutedPercent =
      execSum > 0 ? Math.min(100, Math.round((appSum / execSum) * 1000) / 10) : 0;
    const approvalGapPercent = Math.max(
      0,
      Math.round((weightedExecutionPercent - weightedApprovalOfTotalPercent) * 10) / 10
    );

    const totalIrsCount = allIrs.length;
    const approvedIrsCount = allIrs.filter((i) => i.statusCode === 'A' || i.statusCode === 'B').length;
    const pendingIrsCount = allIrs.filter((i) => i.statusCode === 'W').length;
    const rejectedIrsCount = allIrs.filter((i) => i.statusCode === 'C' || i.statusCode === 'D').length;
    const delayedWIrsCount = allIrs.filter((i) => i.isDelayedW).length;
    const approvedToSubmittedPercent =
      totalIrsCount > 0 ? Math.round((approvedIrsCount / totalIrsCount) * 1000) / 10 : 0;

    return {
      totalBoqCount,
      completedBoqCount,
      inProgressBoqCount,
      notStartedBoqCount,
      weightedExecutionPercent,
      weightedApprovalOfTotalPercent,
      weightedApprovalOfExecutedPercent,
      approvalGapPercent,
      totalIrsCount,
      approvedIrsCount,
      pendingIrsCount,
      rejectedIrsCount,
      delayedWIrsCount,
      approvedToSubmittedPercent,
      gapBoqItemsCount: allBoqs.filter((b) => b.hasApprovalGap).length,
      executedNoIrCount: allBoqs.filter((b) => b.isExecutedNoIr).length,
      executedDelayedWCount: allBoqs.filter((b) => b.isExecutedDelayedW).length,
      approvedReadyCount: allBoqs.filter((b) => b.isApprovedReady).length
    };
  }, [focusedProjectSummary, scopedProjectSummaries]);

  // Visible projects in Level 1 (filtered by quickFilter)
  const visibleProjectSummaries = useMemo(() => {
    if (quickFilter === 'all') return scopedProjectSummaries;
    return scopedProjectSummaries.filter((s) => s.boqItems.some(matchesQuickFilterBoq));
  }, [scopedProjectSummaries, quickFilter]);

  // Visible BOQ rows in Level 2
  const visibleBoqRows = useMemo(() => {
    if (!focusedProjectSummary) return [];
    const q = boqSearch.trim().toLowerCase();
    return focusedProjectSummary.boqItems.filter((row) => {
      if (!matchesQuickFilterBoq(row)) return false;
      if (!q) return true;
      const hay = `${row.item.itemName} ${row.item.obstacles || ''} ${row.item.approvalCategoryTag || ''} ${(row.item.linkedIrCodes || []).join(' ')} ${EXECUTION_DISCIPLINE_LABELS[row.item.discipline]}`.toLowerCase();
      return hay.includes(q);
    });
  }, [focusedProjectSummary, quickFilter, boqSearch]);

  // Visible IR rows in Level 2
  const visibleIrRows = useMemo(() => {
    if (!focusedProjectSummary) return [];
    const q = irSearch.trim().toLowerCase();
    return focusedProjectSummary.irRecords.filter((ir) => {
      if (irLinkedBoqFilterId) {
        const boqRow = focusedProjectSummary.boqItems.find(
          (b) => b.item.id === irLinkedBoqFilterId
        );
        if (!boqRow || !boqRow.linkedIrs.some((linked) => linked.id === ir.id)) {
          return false;
        }
      }
      if (irStatusFilter === 'approved' && ir.statusCode !== 'A' && ir.statusCode !== 'B') {
        return false;
      }
      if (irStatusFilter === 'W' && ir.statusCode !== 'W') return false;
      if (irStatusFilter === 'rejected' && ir.statusCode !== 'C' && ir.statusCode !== 'D') {
        return false;
      }
      if (irStatusFilter === 'H' && ir.statusCode !== 'H') return false;
      if (!irLinkedBoqFilterId && !matchesQuickFilterIr(ir)) return false;
      if (!q) return true;
      const hay = `${ir.irNumber} ${ir.description} ${ir.floorZone || ''} ${ir.boqItemName || ''} ${ir.notes || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [focusedProjectSummary, irLinkedBoqFilterId, irStatusFilter, quickFilter, irSearch]);

  const linkedBoqFilterRow = useMemo(() => {
    if (!focusedProjectSummary || !irLinkedBoqFilterId) return null;
    return focusedProjectSummary.boqItems.find((b) => b.item.id === irLinkedBoqFilterId) || null;
  }, [focusedProjectSummary, irLinkedBoqFilterId]);

  // Open BOQ modal helpers
  const openAddBoqModal = (defaultProjectId?: string) => {
    if (!canEdit) return;
    if (isDemoMode) setDemoDismissed(true);
    const targetProjId = defaultProjectId || focusedProjectId || projects[0]?.id || '';
    setEditingBoq(null);
    setBoqFormProjectId(targetProjId);
    setBoqFormName('');
    setBoqFormDiscipline('architectural');
    setBoqFormUnit('م²');
    setBoqFormTotal('');
    setBoqFormExecuted('');
    setBoqFormWeeklyTarget('');
    setBoqFormObstacles('');
    setBoqFormApprovalMode('auto');
    setBoqFormLinkedIrCodes('');
    setBoqFormCategoryTag('');
    setBoqFormManualQty('');
    setBoqFormManualStatus('A');
    setBoqFormApprovalNotes('');
    setBoqModalOpen(true);
  };

  const openEditBoqModal = (boq: BoqWorkItem) => {
    if (!canEdit || isDemoMode) return;
    setEditingBoq(boq);
    setBoqFormProjectId(boq.projectId);
    setBoqFormName(boq.itemName);
    setBoqFormDiscipline(boq.discipline);
    setBoqFormUnit(boq.unit);
    setBoqFormTotal(String(boq.totalQuantity));
    setBoqFormExecuted(
      typeof boq.openingExecutedQuantity === 'number' ? String(boq.openingExecutedQuantity) : ''
    );
    setBoqFormWeeklyTarget(typeof boq.weeklyTarget === 'number' ? String(boq.weeklyTarget) : '');
    setBoqFormObstacles(boq.obstacles || '');
    setBoqFormApprovalMode(boq.approvalMode === 'manual' ? 'manual' : 'auto');
    setBoqFormLinkedIrCodes((boq.linkedIrCodes || []).join(', '));
    setBoqFormCategoryTag(boq.approvalCategoryTag || '');
    setBoqFormManualQty(
      typeof boq.manualApprovedQuantity === 'number' ? String(boq.manualApprovedQuantity) : ''
    );
    setBoqFormManualStatus(boq.manualApprovalStatus || 'A');
    setBoqFormApprovalNotes(boq.approvalNotes || '');
    setBoqModalOpen(true);
  };

  const handleSaveBoq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const project = projects.find((p) => p.id === boqFormProjectId);
    if (!project) {
      showToast('error', 'يرجى اختيار مشروع صالح أولاً.');
      return;
    }
    const totalQty = parseFloat(boqFormTotal);
    if (!boqFormName.trim() || !Number.isFinite(totalQty) || totalQty <= 0) {
      showToast('error', 'يرجى إدخال اسم البند وكمية حصر كلي أكبر من صفر.');
      return;
    }

    const openingQty = boqFormExecuted.trim() !== '' ? Math.max(0, parseFloat(boqFormExecuted) || 0) : 0;
    const weeklyTarget =
      boqFormWeeklyTarget.trim() !== '' ? Math.max(0, parseFloat(boqFormWeeklyTarget) || 0) : 0;
    const linkedCodes = boqFormLinkedIrCodes
      .split(/[,،\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const manualApprovedQty =
      boqFormApprovalMode === 'manual' && boqFormManualQty.trim() !== ''
        ? Math.max(0, parseFloat(boqFormManualQty) || 0)
        : undefined;

    setSaving(true);
    try {
      if (editingBoq) {
        await dataService.updateBoqItem(
          editingBoq.id,
          {
            itemName: boqFormName.trim(),
            discipline: boqFormDiscipline,
            unit: boqFormUnit.trim() || 'م²',
            totalQuantity: totalQty,
            openingExecutedQuantity: openingQty > 0 ? openingQty : 0,
            weeklyTarget: weeklyTarget > 0 ? weeklyTarget : 0,
            obstacles: boqFormObstacles.trim(),
            approvalMode: boqFormApprovalMode,
            linkedIrCodes: linkedCodes,
            approvalCategoryTag: boqFormCategoryTag.trim(),
            manualApprovedQuantity: manualApprovedQty,
            manualApprovalStatus: boqFormApprovalMode === 'manual' ? boqFormManualStatus : undefined,
            approvalNotes: boqFormApprovalNotes.trim()
          },
          {
            actorId: currentUser.id,
            actorName: currentUser.displayName
          }
        );
        showToast('success', 'تم تحديث بند الموقف التنفيذي والاعتماد بنجاح.');
      } else {
        await dataService.addBoqItem({
          projectId: project.id,
          projectName: project.name,
          itemName: boqFormName.trim(),
          discipline: boqFormDiscipline,
          unit: boqFormUnit.trim() || 'م²',
          totalQuantity: totalQty,
          openingExecutedQuantity: openingQty > 0 ? openingQty : undefined,
          weeklyTarget: weeklyTarget > 0 ? weeklyTarget : undefined,
          obstacles: boqFormObstacles.trim() || undefined,
          approvalMode: boqFormApprovalMode,
          linkedIrCodes: linkedCodes.length > 0 ? linkedCodes : undefined,
          approvalCategoryTag: boqFormCategoryTag.trim() || undefined,
          manualApprovedQuantity: manualApprovedQty,
          manualApprovalStatus: boqFormApprovalMode === 'manual' ? boqFormManualStatus : undefined,
          approvalNotes: boqFormApprovalNotes.trim() || undefined,
          createdBy: currentUser.id,
          createdByName: currentUser.displayName
        });
        setFocusedProjectId(project.id);
        showToast('success', 'تم إضافة بند جديد لجدول الموقف التنفيذي.');
      }
      setBoqModalOpen(false);
    } catch (err) {
      console.error(err);
      showToast('error', err instanceof Error ? err.message : 'تعذر حفظ البند، يرجى المحاولة مرة أخرى.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBoq = async (boq: BoqWorkItem) => {
    if (!canEdit || isDemoMode) return;
    setSaving(true);
    try {
      await dataService.deleteBoqItem(boq.id);
      if (irLinkedBoqFilterId === boq.id) setIrLinkedBoqFilterId(null);
      showToast('success', 'تم حذف البند من جدول الـ BOQ.');
    } catch (err) {
      console.error(err);
      showToast('error', 'لا تملك صلاحية حذف هذا البند أو تعذر الحذف.');
    } finally {
      setSaving(false);
    }
  };

  // Open IR modal helpers
  const openAddIrModal = (defaultProjectId?: string, prefillFromAutoIr?: UnifiedExecutionIr) => {
    if (!canEdit) return;
    if (isDemoMode) setDemoDismissed(true);
    const targetProjId =
      prefillFromAutoIr?.projectId || defaultProjectId || focusedProjectId || projects[0]?.id || '';
    setEditingIr(null);
    setIrFormProjectId(targetProjId);
    setIrFormBoqId(prefillFromAutoIr?.boqItemId || irLinkedBoqFilterId || '');
    setIrFormNumber(prefillFromAutoIr?.irNumber || '');
    setIrFormRev(String(prefillFromAutoIr?.rev ?? 0));
    setIrFormFloor(prefillFromAutoIr?.floorZone || '');
    setIrFormDiscipline(prefillFromAutoIr?.discipline || 'architectural');
    setIrFormCompletion(String(prefillFromAutoIr?.completionPercent ?? 100));
    setIrFormApprovedQty(
      typeof prefillFromAutoIr?.approvedQuantity === 'number'
        ? String(prefillFromAutoIr.approvedQuantity)
        : ''
    );
    setIrFormStatus(prefillFromAutoIr?.statusCode || 'W');
    setIrFormDate(prefillFromAutoIr?.submittedDate || new Date().toISOString().slice(0, 10));
    setIrFormDescription(prefillFromAutoIr?.description || '');
    setIrFormNotes(prefillFromAutoIr?.notes || '');
    setIrModalOpen(true);
  };

  const openEditIrModal = (rec: ExecutionIrRecord) => {
    if (!canEdit || isDemoMode) return;
    setEditingIr(rec);
    setIrFormProjectId(rec.projectId);
    setIrFormBoqId(rec.boqItemId || '');
    setIrFormNumber(rec.irNumber);
    setIrFormRev(String(rec.rev ?? 0));
    setIrFormFloor(rec.floorZone || '');
    setIrFormDiscipline(rec.discipline);
    setIrFormCompletion(String(rec.completionPercent));
    setIrFormApprovedQty(
      typeof rec.approvedQuantity === 'number' ? String(rec.approvedQuantity) : ''
    );
    setIrFormStatus(rec.statusCode);
    setIrFormDate(rec.submittedDate || rec.createdAt.slice(0, 10));
    setIrFormDescription(rec.description);
    setIrFormNotes(rec.notes || '');
    setIrModalOpen(true);
  };

  const handleSaveIr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const project = projects.find((p) => p.id === irFormProjectId);
    if (!project) {
      showToast('error', 'يرجى اختيار مشروع صالح.');
      return;
    }
    if (!irFormNumber.trim() || !irFormDescription.trim()) {
      showToast('error', 'يرجى إدخال رقم طلب الاعتماد والتوصيف.');
      return;
    }
    const linkedBoq = boqItems.find((b) => b.id === irFormBoqId);
    const completion = Math.max(0, Math.min(100, parseFloat(irFormCompletion) || 0));
    const approvedQty =
      irFormApprovedQty.trim() !== '' ? Math.max(0, parseFloat(irFormApprovedQty) || 0) : undefined;
    const revNum = irFormRev.trim() !== '' ? Math.max(0, Math.round(Number(irFormRev) || 0)) : 0;

    setSaving(true);
    try {
      if (editingIr) {
        await dataService.updateExecutionIrRecord(editingIr.id, {
          boqItemId: linkedBoq?.id,
          boqItemName: linkedBoq?.itemName,
          irNumber: irFormNumber.trim(),
          rev: revNum,
          floorZone: irFormFloor.trim(),
          discipline: irFormDiscipline,
          completionPercent: completion,
          approvedQuantity: approvedQty,
          statusCode: irFormStatus,
          submittedDate: irFormDate.trim() || undefined,
          description: irFormDescription.trim(),
          notes: irFormNotes.trim()
        });
        showToast('success', 'تم تحديث طلب الاعتماد بنجاح.');
      } else {
        await dataService.addExecutionIrRecord({
          projectId: project.id,
          projectName: project.name,
          boqItemId: linkedBoq?.id,
          boqItemName: linkedBoq?.itemName,
          irNumber: irFormNumber.trim(),
          rev: revNum,
          floorZone: irFormFloor.trim() || undefined,
          discipline: irFormDiscipline,
          completionPercent: completion,
          approvedQuantity: approvedQty,
          statusCode: irFormStatus,
          submittedDate: irFormDate.trim() || new Date().toISOString().slice(0, 10),
          description: irFormDescription.trim(),
          notes: irFormNotes.trim() || undefined,
          sourceType: 'manual',
          createdBy: currentUser.id,
          createdByName: currentUser.displayName
        });
        setFocusedProjectId(project.id);
        setDetailSubTab('irs');
        showToast('success', 'تم تسجيل طلب الاعتماد وربطه بالموقف التنفيذي.');
      }
      setIrModalOpen(false);
    } catch (err) {
      console.error(err);
      showToast('error', err instanceof Error ? err.message : 'تعذر حفظ طلب الاعتماد.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteIr = async (rec: ExecutionIrRecord) => {
    if (!canEdit || isDemoMode) return;
    setSaving(true);
    try {
      await dataService.deleteExecutionIrRecord(rec.id);
      showToast('success', 'تم حذف سجل طلب الاعتماد.');
    } catch (err) {
      console.error(err);
      showToast('error', 'لا تملك صلاحية حذف هذا الطلب أو تعذر الحذف.');
    } finally {
      setSaving(false);
    }
  };

  // PDF Export (Admin only, includes official company logo via generateTabularSectionPdfBlob)
  const handleExportPdf = async () => {
    if (!canExport || exportingPdf) return;
    setExportingPdf(true);
    try {
      const scopeTitle = focusedProjectSummary
        ? `تقرير الموقف التنفيذي وموقف الاعتماد — ${focusedProjectSummary.project.name}`
        : 'تقرير الموقف التنفيذي وموقف الاعتماد (شامل المشاريع)';
      const projectMetaLabel = focusedProjectSummary
        ? `${focusedProjectSummary.project.name} (${focusedProjectSummary.project.code})`
        : isAllProjectsSelected
          ? `كل المشاريع (${filteredProjectsList.length})`
          : filteredProjectsList.map((p) => p.name).join('، ');
      const disciplineLabel =
        disciplineFilter === 'all'
          ? 'كل التخصصات'
          : EXECUTION_DISCIPLINE_LABELS[disciplineFilter];

      const sections: TabularPdfSection[] = [];

      // Section 1: Projects comparison summary (always included in portfolio mode)
      if (!focusedProjectSummary) {
        const projRows: TabularPdfCell[][] = visibleProjectSummaries.map((s) => [
          { text: s.project.name, subtext: s.project.code, bold: true },
          { text: `${s.totalBoqCount}`, subtext: `${s.completedBoqCount} مكتمل / ${s.inProgressBoqCount} جاري`, mono: true },
          { text: `${formatNum(s.weightedExecutionPercent)}%`, mono: true, bold: true, tone: 'blue' },
          { text: `${formatNum(s.weightedApprovalOfExecutedPercent)}%`, mono: true, bold: true, tone: 'emerald' },
          {
            text: `${formatNum(s.approvalGapPercent)}%`,
            subtext: `${s.gapBoqItemsCount} بند بفجوة • ${s.executedNoIrCount} بدون IR`,
            mono: true,
            bold: true,
            tone: s.gapBoqItemsCount > 0 ? 'rose' : 'emerald'
          },
          {
            text: `${s.totalIrsCount}`,
            subtext: `A/B: ${s.approvedIrsCount} • W: ${s.pendingIrsCount} • C/D: ${s.rejectedIrsCount}`,
            mono: true
          },
          { text: `${formatNum(s.approvedToSubmittedPercent)}%`, mono: true, tone: 'teal' }
        ]);

        sections.push({
          title: 'ملخص مقارنة المشاريع (التنفيذ مقابل الاعتماد وفجوة الاعتماد)',
          columns: [
            { header: 'المشروع', width: '24%' },
            { header: 'بنود BOQ', width: '12%', align: 'center' as const },
            { header: 'متوسط التنفيذ %', width: '11%', align: 'center' as const },
            { header: 'الاعتماد من المنفذ %', width: '13%', align: 'center' as const },
            { header: 'فجوة الاعتماد', width: '15%', align: 'center' as const },
            { header: 'طلبات IR', width: '14%', align: 'center' as const },
            { header: 'المعتمد للمُقدّم %', width: '11%', align: 'center' as const }
          ],
          rows: projRows,
          emptyMessage: 'لا توجد مشاريع مطابقة للفلاتر الحالية.'
        });
      }

      // Section 2: BOQ Execution Status table
      const boqExportRows = focusedProjectSummary
        ? visibleBoqRows
        : visibleProjectSummaries.flatMap((s) => s.boqItems.filter(matchesQuickFilterBoq));

      sections.push({
        title: focusedProjectSummary
          ? `الموقف التنفيذي للبنود (BOQ) — ${focusedProjectSummary.project.name}`
          : 'الموقف التنفيذي للبنود (BOQ) وموقف الاعتماد المرتبط',
        columns: [
          { header: '#', width: '4%', align: 'center' as const },
          { header: 'البند / التخصص', width: '24%' },
          { header: 'الحصر الكلي', width: '9%', align: 'center' as const },
          { header: 'المنفذ', width: '9%', align: 'center' as const },
          { header: 'المتبقي', width: '9%', align: 'center' as const },
          { header: 'الإنجاز %', width: '8%', align: 'center' as const },
          { header: 'الاعتماد المرتبط', width: '15%', align: 'center' as const },
          { header: 'فجوة الاعتماد', width: '10%', align: 'center' as const },
          { header: 'المعوقات', width: '12%' }
        ],
        rows: boqExportRows.map((row, i) => [
          { text: String(i + 1), mono: true },
          {
            text: row.item.itemName,
            subtext: `${focusedProjectSummary ? '' : `${row.item.projectName} • `}${EXECUTION_DISCIPLINE_LABELS[row.item.discipline]}`,
            bold: true
          },
          { text: `${formatNum(row.totalQuantity)} ${row.item.unit}`, mono: true },
          { text: `${formatNum(row.executedQuantity)} ${row.item.unit}`, mono: true, bold: true },
          { text: `${formatNum(row.remainingQuantity)} ${row.item.unit}`, mono: true },
          { text: `${formatNum(row.executionPercent)}%`, mono: true, bold: true },
          {
            text: `${formatNum(row.approvalOfExecutedPercent)}%`,
            subtext: `${row.approvalSource === 'manual' ? 'يدوي' : row.approvalSource === 'auto' ? 'تلقائي' : 'بدون ربط'} • IRs: ${row.totalLinkedIrsCount}`,
            badge: {
              label: row.effectiveApprovalStatus ? `كود ${row.effectiveApprovalStatus}` : 'بدون IR',
              tone: getStatusToneForPdf(row.effectiveApprovalStatus)
            }
          },
          {
            text: row.gapQuantity > 0 ? `${formatNum(row.gapQuantity)} ${row.item.unit}` : '0',
            mono: true,
            bold: row.gapQuantity > 0,
            tone: row.gapQuantity > 0 ? 'rose' : 'emerald'
          },
          { text: row.item.obstacles || '—' }
        ]),
        emptyMessage: 'لا توجد بنود BOQ مطابقة للفلاتر الحالية.'
      });

      // Section 3: IR Approval Status table
      const irExportRows = focusedProjectSummary
        ? visibleIrRows
        : visibleProjectSummaries.flatMap((s) => s.irRecords.filter(matchesQuickFilterIr));

      sections.push({
        title: focusedProjectSummary
          ? `موقف طلبات الاعتماد (IRs) — ${focusedProjectSummary.project.name}`
          : 'موقف طلبات الاعتماد (IRs)',
        columns: [
          { header: '#', width: '4%', align: 'center' as const },
          { header: 'رقم الطلب (IR)', width: '17%' },
          { header: 'الدور / المنطقة', width: '12%' },
          { header: 'البند المرتبط', width: '18%' },
          { header: 'الإنجاز %', width: '8%', align: 'center' as const },
          { header: 'الكود', width: '9%', align: 'center' as const },
          { header: 'التوصيف', width: '20%' },
          { header: 'ملاحظات / معوقات', width: '12%' }
        ],
        rows: irExportRows.map((ir, i) => [
          { text: String(i + 1), mono: true },
          {
            text: ir.irNumber,
            subtext: `${typeof ir.rev === 'number' ? `Rev ${ir.rev}` : ''}${ir.submittedDate ? ` • ${ir.submittedDate}` : ''}`,
            ltr: true,
            mono: true,
            bold: true
          },
          { text: ir.floorZone || '—' },
          { text: ir.boqItemName || (focusedProjectSummary ? 'غير مرتبط ببند' : ir.projectName) },
          { text: `${formatNum(ir.completionPercent)}%`, mono: true },
          {
            text: '',
            badge: {
              label: ir.isDelayedW ? `W (${ir.daysOpen} يوم)` : ir.statusCode,
              tone: getStatusToneForPdf(ir.statusCode)
            }
          },
          { text: ir.description },
          { text: ir.notes || '—' }
        ]),
        emptyMessage: 'لا توجد طلبات اعتماد مطابقة للفلاتر الحالية.'
      });

      const result = await generateTabularSectionPdfBlob({
        title: scopeTitle,
        subtitle:
          'الربط الهجين بين الموقف التنفيذي للأعمال (BOQ) وموقف الاعتماد الاستشاري (IRs) وكشف فجوة الاعتماد للمستخلصات',
        brandTag: 'تقرير التنفيذ وموقف الاعتماد',
        landscape: true,
        fileName: `Execution_Approval_Report_${new Date().toISOString().slice(0, 10)}.pdf`,
        meta: [
          { label: 'المشروع', value: projectMetaLabel },
          { label: 'التخصص', value: disciplineLabel },
          { label: 'مصدر التقرير', value: isDemoMode ? 'بيانات معاينة' : 'بيانات حية (Hybrid Sync)' },
          { label: 'المُصدِر', value: currentUser.displayName }
        ],
        kpis: [
          {
            label: 'متوسط التنفيذ الفعلي (موزون)',
            value: `${formatNum(activeKpiScope.weightedExecutionPercent)}%`,
            subtext: `${activeKpiScope.totalBoqCount} بند (${activeKpiScope.completedBoqCount} مكتمل)`,
            tone: 'blue'
          },
          {
            label: 'طلبات الاعتماد المقدمة',
            value: activeKpiScope.totalIrsCount,
            subtext: `A/B: ${activeKpiScope.approvedIrsCount} • W: ${activeKpiScope.pendingIrsCount} • C/D: ${activeKpiScope.rejectedIrsCount}`,
            tone: 'indigo'
          },
          {
            label: 'نسبة الاعتماد من المنفذ %',
            value: `${formatNum(activeKpiScope.weightedApprovalOfExecutedPercent)}%`,
            subtext: `المعتمد إلى المقدَّم: ${formatNum(activeKpiScope.approvedToSubmittedPercent)}%`,
            tone: 'emerald'
          },
          {
            label: 'فجوة الاعتماد',
            value: `${activeKpiScope.gapBoqItemsCount} بند`,
            subtext: `فجوة موزونة ${formatNum(activeKpiScope.approvalGapPercent)}% • بدون IR: ${activeKpiScope.executedNoIrCount}`,
            tone: activeKpiScope.gapBoqItemsCount > 0 ? 'rose' : 'emerald'
          }
        ],
        sections
      });

      triggerPdfDownload(result.blob, result.fileName);
      showToast('success', 'تم تصدير تقرير التنفيذ والاعتماد بصيغة PDF بنجاح.');
    } catch (err) {
      console.error('Execution PDF export error:', err);
      showToast('error', 'حدث خطأ أثناء إنشاء ملف PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  // BOQ options for IR modal scoped to selected project
  const irModalProjectBoqs = useMemo(
    () => boqItems.filter((b) => b.projectId === irFormProjectId),
    [boqItems, irFormProjectId]
  );

  // Project dropdown filtered search list
  const menuSearchFilteredProjects = useMemo(() => {
    const q = projectMenuSearch.trim().toLowerCase();
    if (!q) return effectiveProjects;
    return effectiveProjects.filter(
      (p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)
    );
  }, [effectiveProjects, projectMenuSearch]);

  return (
    <div
      dir="rtl"
      className="min-h-[calc(100vh-5rem)] rounded-2xl bg-slate-50 dark:bg-[#0A0A0A] text-slate-900 dark:text-slate-100 p-3 sm:p-5 lg:p-6 space-y-5 border border-slate-200/80 dark:border-[#262626]"
    >
      {/* Toast Feedback */}
      {feedbackToast && (
        <div
          className={`fixed bottom-5 left-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-2xl border text-sm font-semibold transition-all ${
            feedbackToast.type === 'success'
              ? 'bg-white dark:bg-[#121212] border-[#10B981]/50 text-[#059669] dark:text-[#10B981]'
              : 'bg-white dark:bg-[#121212] border-[#EF4444]/50 text-[#DC2626] dark:text-[#EF4444]'
          }`}
        >
          {feedbackToast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedbackToast.text}</span>
        </div>
      )}

      {/* Header + Demo Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-9 h-9 rounded-xl bg-[#F5B301]/15 border border-[#CA8A04]/40 flex items-center justify-center text-[#CA8A04] dark:text-[#F5B301] shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              التنفيذ وموقف الاعتماد
            </h1>
            {focusedProjectSummary && (
              <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold px-2.5 py-1 rounded-lg bg-[#F5B301]/15 text-[#A16207] dark:text-[#F5B301] border border-[#CA8A04]/35">
                {focusedProjectSummary.project.code}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            ربط الموقف التنفيذي للبنود (BOQ) بطلبات الاعتماد الاستشاري (IRs) لكشف فجوة الاعتماد وحماية المستخلصات.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => openAddBoqModal()}
                disabled={projects.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-[#F5B301] hover:bg-[#FACC15] text-[#0A0A0A] border border-[#CA8A04] shadow-sm transition-colors disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة بند BOQ</span>
              </button>
              <button
                type="button"
                onClick={() => openAddIrModal()}
                disabled={projects.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-white dark:bg-[#121212] hover:bg-slate-100 dark:hover:bg-[#1B1B1B] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#262626] transition-colors disabled:opacity-50"
              >
                <Link2 className="w-4 h-4 text-[#F5B301]" />
                <span>إضافة طلب IR</span>
              </button>
            </>
          )}
          {canExport && (
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={exportingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-white dark:bg-[#121212] hover:bg-slate-100 dark:hover:bg-[#1B1B1B] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#262626] transition-colors disabled:opacity-60"
            >
              {exportingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#F5B301]" />
              ) : (
                <FileDown className="w-4 h-4 text-[#F5B301]" />
              )}
              <span>تصدير PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* Preview Mode Banner (only when no real BOQ or IR records exist yet) */}
      {isDemoMode && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#F5B301]/10 border border-[#CA8A04]/40 text-xs sm:text-sm">
          <div className="flex items-start sm:items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-[#CA8A04] dark:text-[#F5B301] shrink-0 mt-0.5 sm:mt-0" />
            <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
              <span className="font-bold text-[#A16207] dark:text-[#F5B301]">وضع المعاينة التجريبية:</span>{' '}
              لا توجد بنود BOQ أو طلبات IR مسجلة بعد في مشاريعك، لذا نعرض بيانات هندسية توضيحية لاستعراض فجوة الاعتماد. أضف أول بند أو طلب للانتقال للبيانات الحية فوراً.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDemoDismissed(true)}
            className="shrink-0 self-end sm:self-center px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] text-slate-700 dark:text-slate-300 hover:border-[#F5B301]/60 transition-colors"
          >
            إخفاء المعاينة
          </button>
        </div>
      )}

      {/* Top Filter Bar */}
      <div className="bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-xl p-3 sm:p-4 space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
          {/* Project Multi-Select Filter (Excel-style Select All / Deselect All) */}
          <div ref={projectMenuRef} className="relative min-w-[230px]">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs sm:text-sm font-medium bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] hover:border-[#F5B301]/60 text-slate-800 dark:text-slate-100 transition-colors"
            >
              <span className="flex items-center gap-2 truncate">
                <Building2 className="w-4 h-4 text-[#F5B301] shrink-0" />
                <span className="truncate">
                  {isAllProjectsSelected
                    ? `كل المشاريع (${allProjectIds.length})`
                    : activeProjectIdSet.size === 0
                      ? 'لم يتم تحديد مشاريع'
                      : activeProjectIdSet.size === 1
                        ? effectiveProjects.find((p) => activeProjectIdSet.has(p.id))?.name || 'مشروع واحد'
                        : `${activeProjectIdSet.size} مشاريع محددة`}
                </span>
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform ${projectMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {projectMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-72 sm:w-80 z-40 rounded-xl bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] shadow-2xl overflow-hidden">
                <div className="p-2.5 border-b border-slate-200 dark:border-[#262626] space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={projectMenuSearch}
                      onChange={(e) => setProjectMenuSearch(e.target.value)}
                      placeholder="بحث عن مشروع..."
                      className="w-full pr-8 pl-2.5 py-1.5 rounded-lg text-xs bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#F5B301]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleAllProjects}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-[#1A1A1A] hover:bg-[#F5B301]/15 text-slate-800 dark:text-slate-100 transition-colors"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border ${
                          isAllProjectsSelected
                            ? 'bg-[#F5B301] border-[#CA8A04] text-[#0A0A0A]'
                            : 'border-slate-400 dark:border-slate-600'
                        }`}
                      >
                        {isAllProjectsSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <span>{isAllProjectsSelected ? 'إلغاء تحديد الكل' : 'تحديد الكل'}</span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {activeProjectIdSet.size}/{allProjectIds.length}
                    </span>
                  </button>
                </div>
                <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                  {menuSearchFilteredProjects.map((proj) => {
                    const checked = activeProjectIdSet.has(proj.id);
                    return (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => handleToggleSingleProject(proj.id)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-right text-xs hover:bg-slate-100 dark:hover:bg-[#1B1B1B] transition-colors"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-4 h-4 rounded shrink-0 flex items-center justify-center border ${
                              checked
                                ? 'bg-[#F5B301] border-[#CA8A04] text-[#0A0A0A]'
                                : 'border-slate-300 dark:border-[#3A3A3A]'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                            {proj.name}
                          </span>
                        </span>
                        <span className="font-mono text-[10px] text-slate-400 shrink-0">
                          {proj.code}
                        </span>
                      </button>
                    );
                  })}
                  {menuSearchFilteredProjects.length === 0 && (
                    <p className="text-center text-xs text-slate-400 py-4">لا توجد نتائج</p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Discipline Filter */}
          <div className="flex items-center gap-2 bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] rounded-lg px-3 py-2 min-w-[180px]">
            <Filter className="w-4 h-4 text-[#F5B301] shrink-0" />
            <select
              value={disciplineFilter}
              onChange={(e) => setDisciplineFilter(e.target.value as WorkDiscipline | 'all')}
              className="w-full bg-transparent text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
            >
              <option value="all" className="dark:bg-[#121212]">
                كل التخصصات
              </option>
              {DISCIPLINE_OPTIONS.map((d) => (
                <option key={d} value={d} className="dark:bg-[#121212]">
                  {EXECUTION_DISCIPLINE_LABELS[d]}
                </option>
              ))}
            </select>
          </div>

          {/* Quick Filters */}
          <div className="flex-1 flex items-center gap-1.5 flex-wrap">
            {(
              [
                {
                  id: 'all' as ExecutionQuickFilter,
                  label: 'الكل',
                  count: activeKpiScope.totalBoqCount,
                  activeClass: 'bg-[#F5B301] text-[#0A0A0A] border-[#CA8A04]',
                  dotColor: ''
                },
                {
                  id: 'executed_no_ir' as ExecutionQuickFilter,
                  label: 'منفذ بدون IR',
                  count: activeKpiScope.executedNoIrCount,
                  activeClass: 'bg-[#EF4444] text-white border-[#EF4444]',
                  dotColor: 'text-[#EF4444]'
                },
                {
                  id: 'executed_delayed_w' as ExecutionQuickFilter,
                  label: 'منفذ و W متأخر',
                  count: activeKpiScope.executedDelayedWCount,
                  activeClass: 'bg-[#F59E0B] text-[#0A0A0A] border-[#D97706]',
                  dotColor: 'text-[#F59E0B]'
                },
                {
                  id: 'approved_ready' as ExecutionQuickFilter,
                  label: 'معتمد وجاهز للصرف (A/B)',
                  count: activeKpiScope.approvedReadyCount,
                  activeClass: 'bg-[#10B981] text-[#0A0A0A] border-[#059669]',
                  dotColor: 'text-[#10B981]'
                }
              ] as const
            ).map((qf) => {
              const isActive = quickFilter === qf.id;
              return (
                <button
                  key={qf.id}
                  type="button"
                  onClick={() => setQuickFilter(qf.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                    isActive
                      ? qf.activeClass
                      : 'bg-slate-50 dark:bg-[#0A0A0A] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#262626] hover:border-[#F5B301]/50'
                  }`}
                >
                  <span>{qf.label}</span>
                  <span
                    className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded ${
                      isActive
                        ? 'bg-black/15'
                        : `bg-slate-200/70 dark:bg-[#1C1C1C] ${qf.dotColor || 'text-slate-600 dark:text-slate-300'}`
                    }`}
                  >
                    {qf.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4 Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* KPI 1: Total BOQ & Weighted Execution % */}
        <div className="bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              متوسط التنفيذ الفعلي (BOQ)
            </span>
            <Layers className="w-4 h-4 text-[#F5B301]" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              {formatNum(activeKpiScope.weightedExecutionPercent)}%
            </span>
            <span className="font-mono tabular-nums text-xs font-semibold text-slate-500 dark:text-slate-400">
              {activeKpiScope.totalBoqCount} بند
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-[#222222] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#F5B301] transition-all duration-500"
              style={{ width: `${Math.min(100, activeKpiScope.weightedExecutionPercent)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 pt-0.5">
            <span className="text-[#059669] dark:text-[#10B981]">
              مكتمل: <b className="font-mono">{activeKpiScope.completedBoqCount}</b>
            </span>
            <span className="text-[#A16207] dark:text-[#F5B301]">
              جاري: <b className="font-mono">{activeKpiScope.inProgressBoqCount}</b>
            </span>
            <span>
              لم يبدأ: <b className="font-mono">{activeKpiScope.notStartedBoqCount}</b>
            </span>
          </div>
        </div>

        {/* KPI 2: Submitted IRs Breakdown */}
        <div className="bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              طلبات الاعتماد المقدمة (IRs)
            </span>
            <ClipboardCheck className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              {activeKpiScope.totalIrsCount}
            </span>
            <span className="text-[11px] font-semibold text-[#059669] dark:text-[#10B981] font-mono tabular-nums">
              المعتمد للمُقدّم {formatNum(activeKpiScope.approvedToSubmittedPercent)}%
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-center">
            <div className="rounded-lg bg-[#10B981]/10 border border-[#10B981]/25 py-1 px-1.5">
              <div className="font-mono text-xs font-bold text-[#059669] dark:text-[#10B981]">
                {activeKpiScope.approvedIrsCount}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">معتمد A/B</div>
            </div>
            <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/25 py-1 px-1.5">
              <div className="font-mono text-xs font-bold text-[#B45309] dark:text-[#F59E0B]">
                {activeKpiScope.pendingIrsCount}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">مراجعة W</div>
            </div>
            <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/25 py-1 px-1.5">
              <div className="font-mono text-xs font-bold text-[#DC2626] dark:text-[#EF4444]">
                {activeKpiScope.rejectedIrsCount}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">مرفوض C/D</div>
            </div>
          </div>
        </div>

        {/* KPI 3: Weighted Approval-of-Executed % */}
        <div className="bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              نسبة الاعتماد من المنفذ (موزونة)
            </span>
            <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-[#059669] dark:text-[#10B981]">
              {formatNum(activeKpiScope.weightedApprovalOfExecutedPercent)}%
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              من الكلي: {formatNum(activeKpiScope.weightedApprovalOfTotalPercent)}%
            </span>
          </div>
          {/* Dual Visual Comparison Bar */}
          <div className="space-y-1">
            <div className="relative w-full h-2.5 rounded-full bg-slate-100 dark:bg-[#222222] overflow-hidden">
              <div
                className="absolute inset-y-0 right-0 bg-[#F5B301]/55 rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, activeKpiScope.weightedExecutionPercent)}%` }}
                title="نسبة التنفيذ الفعلي"
              />
              <div
                className="absolute inset-y-0 right-0 bg-[#10B981] rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, activeKpiScope.weightedApprovalOfTotalPercent)}%` }}
                title="نسبة المعتمد من إجمالي المشروع"
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
              <span>أخضر: المعتمد من الكلي</span>
              <span>ذهبي: المنفذ الفعلي</span>
            </div>
          </div>
        </div>

        {/* KPI 4: Approval Gap Alert */}
        <div
          className={`bg-white dark:bg-[#121212] rounded-xl p-4 flex flex-col justify-between gap-3 border ${
            activeKpiScope.executedNoIrCount > 0 || activeKpiScope.approvalGapPercent >= 15
              ? 'border-[#EF4444]/45'
              : activeKpiScope.gapBoqItemsCount > 0
                ? 'border-[#F59E0B]/45'
                : 'border-slate-200 dark:border-[#262626]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              فجوة الاعتماد (خطر المستخلص)
            </span>
            <ShieldAlert
              className={`w-4 h-4 ${
                activeKpiScope.gapBoqItemsCount > 0 ? 'text-[#EF4444]' : 'text-[#10B981]'
              }`}
            />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className={`font-mono tabular-nums text-2xl sm:text-3xl font-bold ${
                activeKpiScope.gapBoqItemsCount > 0
                  ? 'text-[#DC2626] dark:text-[#EF4444]'
                  : 'text-[#059669] dark:text-[#10B981]'
              }`}
            >
              {activeKpiScope.gapBoqItemsCount} <span className="text-sm font-sans font-semibold">بند</span>
            </span>
            <span className="font-mono tabular-nums text-xs font-bold text-[#DC2626] dark:text-[#EF4444]">
              فجوة {formatNum(activeKpiScope.approvalGapPercent)}%
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] font-medium pt-0.5">
            <span className="text-[#DC2626] dark:text-[#EF4444]">
              بدون IR: <b className="font-mono">{activeKpiScope.executedNoIrCount}</b>
            </span>
            <span className="text-[#B45309] dark:text-[#F59E0B]">
              W متأخر: <b className="font-mono">{activeKpiScope.executedDelayedWCount}</b>
            </span>
            <span className="text-[#059669] dark:text-[#10B981]">
              جاهز: <b className="font-mono">{activeKpiScope.approvedReadyCount}</b>
            </span>
          </div>
        </div>
      </div>

      {/* HYBRID DRILL-DOWN VIEW */}
      {!focusedProjectSummary ? (
        /* LEVEL 1: PROJECTS SUMMARY COMPARISON */
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FolderKanban className="w-4 h-4 text-[#F5B301]" />
              <span>ملخص المشاريع ومقارنة التنفيذ مقابل الاعتماد ({visibleProjectSummaries.length})</span>
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              اضغط على أي مشروع لفتح جدول الـ BOQ وموقف الـ IRs التفصيلي
            </span>
          </div>

          {visibleProjectSummaries.length === 0 ? (
            <div className="bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-xl p-10 text-center space-y-3">
              <ClipboardCheck className="w-10 h-10 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                لا توجد مشاريع أو بنود مطابقة للفلاتر الحالية
              </p>
              <div className="flex items-center justify-center gap-2 flex-wrap">
                {quickFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setQuickFilter('all')}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-[#1E1E1E] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#2E2E2E]"
                  >
                    عرض كل الحالات
                  </button>
                )}
                {canEdit && projects.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openAddBoqModal()}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-[#F5B301] hover:bg-[#FACC15] text-[#0A0A0A]"
                  >
                    + إضافة أول بند BOQ
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {visibleProjectSummaries.map((summary) => {
                const hasCriticalGap =
                  summary.executedNoIrCount > 0 || summary.approvalGapPercent >= 15;
                return (
                  <div
                    key={summary.project.id}
                    onClick={() => {
                      setFocusedProjectId(summary.project.id);
                      setDetailSubTab('boq');
                      setIrLinkedBoqFilterId(null);
                    }}
                    className="group cursor-pointer bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] hover:border-[#F5B301] rounded-xl p-4 sm:p-5 transition-all space-y-4"
                  >
                    {/* Card Header */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white group-hover:text-[#CA8A04] dark:group-hover:text-[#F5B301] transition-colors truncate">
                            {summary.project.name}
                          </h3>
                          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1B1B1B] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#2A2A2A]">
                            {summary.project.code}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
                          <span>
                            بنود BOQ: <b className="font-mono text-slate-700 dark:text-slate-200">{summary.totalBoqCount}</b>
                          </span>
                          <span>
                            طلبات IR: <b className="font-mono text-slate-700 dark:text-slate-200">{summary.totalIrsCount}</b>
                          </span>
                          {summary.excelLogSnapshot && (
                            <span className="inline-flex items-center gap-1 text-[#059669] dark:text-[#10B981]">
                              <FileSpreadsheet className="w-3 h-3" />
                              لوج متصل ({summary.excelLogSnapshot.totalItems})
                            </span>
                          )}
                        </div>
                      </div>

                      <span
                        className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold font-mono ${
                          hasCriticalGap
                            ? 'bg-[#EF4444]/15 text-[#DC2626] dark:text-[#EF4444] border border-[#EF4444]/35'
                            : summary.gapBoqItemsCount > 0
                              ? 'bg-[#F59E0B]/15 text-[#B45309] dark:text-[#F59E0B] border border-[#F59E0B]/35'
                              : 'bg-[#10B981]/15 text-[#059669] dark:text-[#10B981] border border-[#10B981]/35'
                        }`}
                      >
                        {summary.gapBoqItemsCount > 0
                          ? `فجوة ${formatNum(summary.approvalGapPercent)}%`
                          : 'متطابق'}
                      </span>
                    </div>

                    {/* Dual Progress Bars: Execution % vs Approval % */}
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-300 font-medium">
                            نسبة التنفيذ الفعلي (موزونة)
                          </span>
                          <span className="font-mono tabular-nums font-bold text-[#A16207] dark:text-[#F5B301]">
                            {formatNum(summary.weightedExecutionPercent)}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#1F1F1F] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#F5B301] transition-all duration-500"
                            style={{ width: `${Math.min(100, summary.weightedExecutionPercent)}%` }}
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-300 font-medium">
                            المعتمد من إجمالي المشروع{' '}
                            <span className="text-[11px] text-slate-400">
                              (الاعتماد من المنفذ:{' '}
                              <b className="font-mono text-[#059669] dark:text-[#10B981]">
                                {formatNum(summary.weightedApprovalOfExecutedPercent)}%
                              </b>
                              )
                            </span>
                          </span>
                          <span className="font-mono tabular-nums font-bold text-[#059669] dark:text-[#10B981]">
                            {formatNum(summary.weightedApprovalOfTotalPercent)}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#1F1F1F] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#10B981] transition-all duration-500"
                            style={{ width: `${Math.min(100, summary.weightedApprovalOfTotalPercent)}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Footer Stats Row */}
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-[#222222] text-xs flex-wrap">
                      <div className="flex items-center gap-3 font-mono text-[11px] flex-wrap">
                        <span className="text-[#059669] dark:text-[#10B981] font-semibold">
                          A/B: {summary.approvedIrsCount}
                        </span>
                        <span className="text-[#B45309] dark:text-[#F59E0B] font-semibold">
                          W: {summary.pendingIrsCount}
                        </span>
                        <span className="text-[#DC2626] dark:text-[#EF4444] font-semibold">
                          C/D: {summary.rejectedIrsCount}
                        </span>
                        {summary.executedNoIrCount > 0 && (
                          <span className="font-sans px-1.5 py-0.5 rounded bg-[#EF4444]/15 text-[#DC2626] dark:text-[#EF4444] font-bold">
                            {summary.executedNoIrCount} بند بدون IR
                          </span>
                        )}
                      </div>

                      <span className="inline-flex items-center gap-1 text-xs font-bold text-[#A16207] dark:text-[#F5B301] group-hover:-translate-x-0.5 transition-transform">
                        <span>فتح التفاصيل</span>
                        <ChevronLeft className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* LEVEL 2: PROJECT DETAILS WITH 2 SUB-TABS (BOQ + IRs) */
        <div className="space-y-4">
          {/* Drill-Down Breadcrumb + Sub-tab Switcher */}
          <div className="bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-xl p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setFocusedProjectId(null);
                  setIrLinkedBoqFilterId(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-[#1B1B1B] hover:bg-[#F5B301]/15 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#2A2A2A] transition-colors"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>كل المشاريع</span>
              </button>

              <select
                value={focusedProjectSummary.project.id}
                onChange={(e) => {
                  setFocusedProjectId(e.target.value);
                  setIrLinkedBoqFilterId(null);
                }}
                className="px-3 py-1.5 rounded-lg text-xs sm:text-sm font-bold bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
              >
                {scopedProjectSummaries.map((s) => (
                  <option key={s.project.id} value={s.project.id} className="dark:bg-[#121212]">
                    {s.project.name} ({s.project.code})
                  </option>
                ))}
              </select>
            </div>

            {/* Two Sub-Tabs */}
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-[#0A0A0A] p-1 rounded-xl border border-slate-200 dark:border-[#262626]">
              <button
                type="button"
                onClick={() => setDetailSubTab('boq')}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-colors ${
                  detailSubTab === 'boq'
                    ? 'bg-[#F5B301] text-[#0A0A0A] shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Layers className="w-4 h-4" />
                <span>الموقف التنفيذي (BOQ)</span>
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                    detailSubTab === 'boq'
                      ? 'bg-black/15'
                      : 'bg-slate-200 dark:bg-[#1D1D1D]'
                  }`}
                >
                  {visibleBoqRows.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDetailSubTab('irs')}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-colors ${
                  detailSubTab === 'irs'
                    ? 'bg-[#F5B301] text-[#0A0A0A] shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ClipboardCheck className="w-4 h-4" />
                <span>موقف الاعتماد (IRs)</span>
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                    detailSubTab === 'irs'
                      ? 'bg-black/15'
                      : 'bg-slate-200 dark:bg-[#1D1D1D]'
                  }`}
                >
                  {visibleIrRows.length}
                </span>
              </button>
            </div>
          </div>

          {/* SUB-TAB 1: BOQ EXECUTION PROGRESS TABLE */}
          {detailSubTab === 'boq' ? (
            <div className="bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-xl overflow-hidden">
              <div className="p-3 sm:p-4 border-b border-slate-200 dark:border-[#262626] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={boqSearch}
                    onChange={(e) => setBoqSearch(e.target.value)}
                    placeholder="ابحث باسم البند، المعوقات، كود IR، أو التخصص..."
                    className="w-full pr-9 pl-3 py-2 rounded-lg text-xs sm:text-sm bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>اضغط على أي بند أو عدد الـ IRs لعرض طلبات الاعتماد المرتبطة به</span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse min-w-[1120px]">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#0D0D0D] border-b border-slate-200 dark:border-[#262626] text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-3 text-center w-12"># م</th>
                      <th className="py-3 px-3 min-w-[230px]">البند</th>
                      <th className="py-3 px-2.5 text-center">الحصر الكلي</th>
                      <th className="py-3 px-2.5 text-center">كمية المنفذ</th>
                      <th className="py-3 px-2.5 text-center">المتبقي</th>
                      <th className="py-3 px-3 min-w-[130px]">نسبة الإنجاز %</th>
                      <th className="py-3 px-2.5 text-center">الحالة</th>
                      <th className="py-3 px-2.5 text-center">المستهدف الأسبوعي</th>
                      <th className="py-3 px-3 min-w-[150px]">المعوقات</th>
                      <th className="py-3 px-3 min-w-[165px]">حالة الاعتماد المرتبطة</th>
                      <th className="py-3 px-2.5 text-center">طلبات IR</th>
                      {canEdit && !isDemoMode && (
                        <th className="py-3 px-2.5 text-center w-20">إجراء</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1F1F1F] text-xs">
                    {visibleBoqRows.map((row) => {
                      const execBadge = getExecutionStateLabel(row.executionStatus);
                      return (
                        <tr
                          key={row.item.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-[#171717] transition-colors align-top"
                        >
                          <td className="py-3.5 px-3 text-center font-mono font-bold text-slate-500 dark:text-slate-400">
                            {row.indexInProject}
                          </td>
                          <td className="py-3.5 px-3">
                            <button
                              type="button"
                              onClick={() => {
                                setIrLinkedBoqFilterId(row.item.id);
                                setDetailSubTab('irs');
                              }}
                              className="text-right group space-y-1"
                            >
                              <div className="font-bold text-slate-900 dark:text-white group-hover:text-[#CA8A04] dark:group-hover:text-[#F5B301] transition-colors leading-snug">
                                {row.item.itemName}
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1E1E1E] text-slate-600 dark:text-slate-400">
                                  {EXECUTION_DISCIPLINE_LABELS[row.item.discipline]}
                                </span>
                                {row.item.approvalCategoryTag && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F5B301]/10 text-[#A16207] dark:text-[#F5B301] font-mono">
                                    #{row.item.approvalCategoryTag}
                                  </span>
                                )}
                              </div>
                            </button>
                          </td>
                          <td className="py-3.5 px-2.5 text-center font-mono tabular-nums whitespace-nowrap">
                            <span className="font-bold text-slate-800 dark:text-slate-200">
                              {formatNum(row.totalQuantity)}
                            </span>{' '}
                            <span className="text-[10px] font-sans text-slate-400">{row.item.unit}</span>
                          </td>
                          <td className="py-3.5 px-2.5 text-center font-mono tabular-nums whitespace-nowrap">
                            <span className="font-bold text-[#A16207] dark:text-[#F5B301]">
                              {formatNum(row.executedQuantity)}
                            </span>{' '}
                            <span className="text-[10px] font-sans text-slate-400">{row.item.unit}</span>
                          </td>
                          <td className="py-3.5 px-2.5 text-center font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {formatNum(row.remainingQuantity)}{' '}
                            <span className="text-[10px] font-sans text-slate-400">{row.item.unit}</span>
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between font-mono tabular-nums text-[11px] font-bold">
                                <span
                                  className={
                                    row.executionPercent >= 100
                                      ? 'text-[#059669] dark:text-[#10B981]'
                                      : 'text-slate-800 dark:text-slate-100'
                                  }
                                >
                                  {formatNum(row.executionPercent)}%
                                </span>
                                {row.gapQuantity > 0 && (
                                  <span className="text-[10px] text-[#DC2626] dark:text-[#EF4444]">
                                    فجوة {formatNum(row.gapQuantity)}
                                  </span>
                                )}
                              </div>
                              <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#222222] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    row.executionPercent >= 100 ? 'bg-[#10B981]' : 'bg-[#F5B301]'
                                  }`}
                                  style={{ width: `${Math.min(100, row.executionPercent)}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-2.5 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-bold ${execBadge.classes}`}
                            >
                              {execBadge.label}
                            </span>
                          </td>
                          <td className="py-3.5 px-2.5 text-center font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {typeof row.item.weeklyTarget === 'number' && row.item.weeklyTarget > 0
                              ? `${formatNum(row.item.weeklyTarget)} ${row.item.unit}`
                              : '—'}
                          </td>
                          <td className="py-3.5 px-3 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                            {row.item.obstacles ? (
                              <span className="text-[#DC2626] dark:text-[#FCA5A5]">
                                {row.item.obstacles}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          {/* Smart Column 1: Linked Approval Status + Hybrid Badge */}
                          <td className="py-3.5 px-3">
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold font-mono ${getStatusBadgeClasses(
                                    row.effectiveApprovalStatus
                                  )}`}
                                >
                                  {row.effectiveApprovalStatus
                                    ? `كود ${row.effectiveApprovalStatus}`
                                    : row.executedQuantity > 0
                                      ? 'منفذ بدون IR'
                                      : 'بلا طلب'}
                                </span>
                                {row.approvalSource === 'manual' ? (
                                  <span
                                    title="قيمة اعتماد معدّلة يدوياً"
                                    className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#F5B301]/20 text-[#A16207] dark:text-[#F5B301] border border-[#CA8A04]/40"
                                  >
                                    يدوي
                                  </span>
                                ) : row.approvalSource === 'auto' ? (
                                  <span
                                    title={
                                      row.matchedExcelSheetName
                                        ? `مسحوب تلقائياً من شيت اللوج: ${row.matchedExcelSheetName}`
                                        : 'مسحوب تلقائياً من اللوج والتقارير'
                                    }
                                    className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 dark:bg-[#1E1E1E] text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-[#2C2C2C]"
                                  >
                                    تلقائي
                                  </span>
                                ) : null}
                              </div>
                              {row.executedQuantity > 0 && (
                                <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                  معتمد:{' '}
                                  <b className="text-[#059669] dark:text-[#10B981]">
                                    {formatNum(row.approvedQuantity)}
                                  </b>{' '}
                                  ({formatNum(row.approvalOfExecutedPercent)}%)
                                </div>
                              )}
                            </div>
                          </td>
                          {/* Smart Column 2: Linked / Open IRs Count */}
                          <td className="py-3.5 px-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                setIrLinkedBoqFilterId(row.item.id);
                                setDetailSubTab('irs');
                              }}
                              className="inline-flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1A1A1A] hover:bg-[#F5B301]/15 border border-slate-200 dark:border-[#2B2B2B] transition-colors"
                              title="عرض طلبات الاعتماد المرتبطة بهذا البند"
                            >
                              <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                                {row.totalLinkedIrsCount} IR
                              </span>
                              {row.openIrCount > 0 ? (
                                <span className="text-[10px] font-bold text-[#B45309] dark:text-[#F59E0B]">
                                  {row.openIrCount} مفتوح
                                </span>
                              ) : row.totalLinkedIrsCount > 0 ? (
                                <span className="text-[10px] font-semibold text-[#059669] dark:text-[#10B981]">
                                  مغلق
                                </span>
                              ) : (
                                <span className="text-[10px] text-slate-400">—</span>
                              )}
                            </button>
                          </td>
                          {canEdit && !isDemoMode && (
                            <td className="py-3.5 px-2.5 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditBoqModal(row.item)}
                                  title="تعديل البند وموقف الاعتماد"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#F5B301] hover:bg-[#F5B301]/10 transition-colors"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                {(currentUser.role === 'admin' || row.item.createdBy === currentUser.id) && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteBoq(row.item)}
                                    title="حذف البند"
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    {visibleBoqRows.length === 0 && (
                      <tr>
                        <td
                          colSpan={canEdit && !isDemoMode ? 12 : 11}
                          className="py-12 text-center text-slate-500 dark:text-slate-400 text-sm"
                        >
                          لا توجد بنود BOQ مطابقة للبحث أو الفلتر المحدد في هذا المشروع.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* SUB-TAB 2: IR APPROVAL STATUS TABLE */
            <div className="bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-xl overflow-hidden">
              <div className="p-3 sm:p-4 border-b border-slate-200 dark:border-[#262626] space-y-2.5">
                {linkedBoqFilterRow && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F5B301]/12 border border-[#CA8A04]/40 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Link2 className="w-4 h-4 text-[#CA8A04] dark:text-[#F5B301] shrink-0" />
                      <span className="truncate">
                        عرض طلبات الاعتماد المرتبطة بالبند:{' '}
                        <b className="text-slate-900 dark:text-white">
                          {linkedBoqFilterRow.item.itemName}
                        </b>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIrLinkedBoqFilterId(null)}
                      className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] font-bold hover:border-[#F5B301]"
                    >
                      <X className="w-3 h-3" />
                      <span>عرض الكل</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="relative flex-1 max-w-md">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={irSearch}
                      onChange={(e) => setIrSearch(e.target.value)}
                      placeholder="ابحث برقم الطلب (مثل ALFY_IR_ARCH_0735)، الدور، أو التوصيف..."
                      className="w-full pr-9 pl-3 py-2 rounded-lg text-xs sm:text-sm bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(
                      [
                        { id: 'all', label: 'الكل' },
                        { id: 'approved', label: 'معتمد A/B' },
                        { id: 'W', label: 'مراجعة W' },
                        { id: 'rejected', label: 'مرفوض C/D' },
                        { id: 'H', label: 'معلق H' }
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setIrStatusFilter(st.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          irStatusFilter === st.id
                            ? 'bg-[#F5B301] text-[#0A0A0A] border-[#CA8A04]'
                            : 'bg-slate-50 dark:bg-[#0A0A0A] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#262626] hover:border-[#F5B301]/50'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse min-w-[1050px]">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#0D0D0D] border-b border-slate-200 dark:border-[#262626] text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-3 text-center w-12">م</th>
                      <th className="py-3 px-3 min-w-[190px]">رقم الطلب (IR)</th>
                      <th className="py-3 px-3 min-w-[120px]">الدور / المنطقة</th>
                      <th className="py-3 px-3 min-w-[180px]">البند المرتبط</th>
                      <th className="py-3 px-2.5 text-center">نسبة الإنجاز %</th>
                      <th className="py-3 px-2.5 text-center">الكود</th>
                      <th className="py-3 px-3 min-w-[210px]">التوصيف</th>
                      <th className="py-3 px-3 min-w-[150px]">ملاحظات / معوقات</th>
                      <th className="py-3 px-2.5 text-center">المصدر</th>
                      {canEdit && !isDemoMode && (
                        <th className="py-3 px-2.5 text-center w-20">إجراء</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1F1F1F] text-xs">
                    {visibleIrRows.map((ir, idx) => (
                      <tr
                        key={ir.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-[#171717] transition-colors align-top"
                      >
                        <td className="py-3.5 px-3 text-center font-mono font-bold text-slate-500 dark:text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-3.5 px-3">
                          <div dir="ltr" className="text-right font-mono font-bold text-slate-900 dark:text-white">
                            {ir.irNumber}
                          </div>
                          <div className="flex items-center gap-2 mt-1 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            {typeof ir.rev === 'number' && <span>Rev {ir.rev}</span>}
                            {ir.submittedDate && <span>{ir.submittedDate}</span>}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-slate-700 dark:text-slate-300">
                          {ir.floorZone || '—'}
                        </td>
                        <td className="py-3.5 px-3">
                          {ir.boqItemName ? (
                            <span className="font-semibold text-slate-800 dark:text-slate-200 leading-snug block">
                              {ir.boqItemName}
                            </span>
                          ) : (
                            <span className="text-slate-400">غير مرتبط ببند</span>
                          )}
                          <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1E1E1E] text-slate-500 dark:text-slate-400">
                            {EXECUTION_DISCIPLINE_LABELS[ir.discipline]}
                          </span>
                        </td>
                        <td className="py-3.5 px-2.5 text-center font-mono tabular-nums">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {formatNum(ir.completionPercent)}%
                          </div>
                          {typeof ir.approvedQuantity === 'number' && ir.approvedQuantity > 0 && (
                            <div className="text-[10px] text-[#059669] dark:text-[#10B981]">
                              كمية: {formatNum(ir.approvedQuantity)}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-2.5 text-center whitespace-nowrap">
                          <div className="flex flex-col items-center gap-1">
                            <span
                              className={`inline-flex items-center justify-center min-w-[34px] px-2 py-0.5 rounded-md font-mono text-xs font-bold ${getStatusBadgeClasses(
                                ir.statusCode
                              )}`}
                            >
                              {ir.statusCode}
                            </span>
                            {ir.isDelayedW && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-bold text-[#DC2626] dark:text-[#EF4444]">
                                <Clock className="w-3 h-3" />
                                {ir.daysOpen} يوم
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-slate-700 dark:text-slate-200 leading-relaxed">
                          {ir.description}
                        </td>
                        <td className="py-3.5 px-3 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          {ir.notes || '—'}
                        </td>
                        <td className="py-3.5 px-2.5 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              ir.sourceType === 'manual'
                                ? 'bg-[#F5B301]/15 text-[#A16207] dark:text-[#F5B301] border-[#CA8A04]/35'
                                : 'bg-slate-100 dark:bg-[#1C1C1C] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#2C2C2C]'
                            }`}
                          >
                            {ir.sourceType === 'manual'
                              ? 'يدوي'
                              : ir.sourceType === 'excel_log'
                                ? 'لوج إكسيل'
                                : 'تقرير يومي'}
                          </span>
                        </td>
                        {canEdit && !isDemoMode && (
                          <td className="py-3.5 px-2.5 text-center">
                            {ir.editable && ir.recordRef ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditIrModal(ir.recordRef!)}
                                  title="تعديل طلب الاعتماد"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#F5B301] hover:bg-[#F5B301]/10 transition-colors"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                {(currentUser.role === 'admin' ||
                                  ir.recordRef.createdBy === currentUser.id) && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteIr(ir.recordRef!)}
                                    title="حذف الطلب"
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openAddIrModal(ir.projectId, ir)}
                                title="ربط هذا الطلب ببند BOQ وتخصيص كميته"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-[#F5B301]/15 text-[#A16207] dark:text-[#F5B301] hover:bg-[#F5B301]/25 transition-colors"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>ربط</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                    {visibleIrRows.length === 0 && (
                      <tr>
                        <td
                          colSpan={canEdit && !isDemoMode ? 10 : 9}
                          className="py-12 text-center text-slate-500 dark:text-slate-400 text-sm"
                        >
                          لا توجد طلبات اعتماد (IRs) مطابقة للفلتر المحدد.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: ADD / EDIT BOQ ITEM & HYBRID APPROVAL OVERRIDE */}
      {boqModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 bg-white dark:bg-[#121212] border-b border-slate-200 dark:border-[#262626]">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#F5B301]" />
                <span>
                  {editingBoq ? 'تعديل بند BOQ وموقف الاعتماد' : 'إضافة بند جديد للموقف التنفيذي (BOQ)'}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setBoqModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBoq} className="p-5 space-y-4 text-xs sm:text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    المشروع *
                  </label>
                  <select
                    value={boqFormProjectId}
                    onChange={(e) => setBoqFormProjectId(e.target.value)}
                    disabled={Boolean(editingBoq)}
                    required
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301] disabled:opacity-60"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id} className="dark:bg-[#121212]">
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    التخصص *
                  </label>
                  <select
                    value={boqFormDiscipline}
                    onChange={(e) => setBoqFormDiscipline(e.target.value as WorkDiscipline)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  >
                    {DISCIPLINE_OPTIONS.map((d) => (
                      <option key={d} value={d} className="dark:bg-[#121212]">
                        {EXECUTION_DISCIPLINE_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                  وصف البند *
                </label>
                <input
                  type="text"
                  value={boqFormName}
                  onChange={(e) => setBoqFormName(e.target.value)}
                  required
                  placeholder="مثال: أعمال البياض الأسمنتي الداخلي للدور الثاني"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    الوحدة *
                  </label>
                  <input
                    type="text"
                    list="boq-unit-suggestions"
                    value={boqFormUnit}
                    onChange={(e) => setBoqFormUnit(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                  <datalist id="boq-unit-suggestions">
                    {UNIT_SUGGESTIONS.map((u) => (
                      <option key={u} value={u} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    الحصر الكلي *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.001"
                    value={boqFormTotal}
                    onChange={(e) => setBoqFormTotal(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    كمية المنفذ
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={boqFormExecuted}
                    onChange={(e) => setBoqFormExecuted(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    المستهدف الأسبوعي
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={boqFormWeeklyTarget}
                    onChange={(e) => setBoqFormWeeklyTarget(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                  المعوقات
                </label>
                <input
                  type="text"
                  value={boqFormObstacles}
                  onChange={(e) => setBoqFormObstacles(e.target.value)}
                  placeholder="أي معوقات تنفيذية أو استشارية تؤثر على البند..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                />
              </div>

              {/* Hybrid Approval Control Section */}
              <div className="rounded-xl p-4 bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                      آلية ربط وحساب موقف الاعتماد (النظام الهجين)
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      اختر السحب التلقائي من طلبات الـ IR ولوج الإكسيل أو الإدخال اليدوي المباشر.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 bg-white dark:bg-[#121212] p-1 rounded-lg border border-slate-200 dark:border-[#262626]">
                    <button
                      type="button"
                      onClick={() => setBoqFormApprovalMode('auto')}
                      className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                        boqFormApprovalMode === 'auto'
                          ? 'bg-[#F5B301] text-[#0A0A0A]'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      تلقائي (Auto)
                    </button>
                    <button
                      type="button"
                      onClick={() => setBoqFormApprovalMode('manual')}
                      className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                        boqFormApprovalMode === 'manual'
                          ? 'bg-[#F5B301] text-[#0A0A0A]'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      يدوي (Manual)
                    </button>
                  </div>
                </div>

                {boqFormApprovalMode === 'auto' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                        أكواد طلبات الـ IR المرتبطة (مفصولة بفاصلة)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={boqFormLinkedIrCodes}
                        onChange={(e) => setBoqFormLinkedIrCodes(e.target.value)}
                        placeholder="ALFY_IR_ARCH_0735, ALFY_IR_ARCH_0742"
                        className="w-full px-3 py-2 rounded-lg font-mono text-xs bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                        وسم/تصنيف موحّد للربط التلقائي (Tag)
                      </label>
                      <input
                        type="text"
                        value={boqFormCategoryTag}
                        onChange={(e) => setBoqFormCategoryTag(e.target.value)}
                        placeholder="مثال: مباني، بياض، أعمدة الدور الثالث..."
                        className="w-full px-3 py-2 rounded-lg text-xs bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                        الكمية المعتمدة يدوياً ({boqFormUnit || 'وحدة'})
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={boqFormManualQty}
                        onChange={(e) => setBoqFormManualQty(e.target.value)}
                        placeholder="أدخل الكمية المعتمدة للمستخلص"
                        className="w-full px-3 py-2 rounded-lg font-mono text-xs bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                        كود موقف الاعتماد اليدوي
                      </label>
                      <select
                        value={boqFormManualStatus}
                        onChange={(e) =>
                          setBoqFormManualStatus(e.target.value as SubmittalStatusCode)
                        }
                        className="w-full px-3 py-2 rounded-lg text-xs bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                      >
                        {STATUS_CODE_OPTIONS.map((opt) => (
                          <option key={opt.code} value={opt.code} className="dark:bg-[#121212]">
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                        ملاحظات الاعتماد اليدوي
                      </label>
                      <input
                        type="text"
                        value={boqFormApprovalNotes}
                        onChange={(e) => setBoqFormApprovalNotes(e.target.value)}
                        placeholder="مرجع المحضر أو سبب التعديل اليدوي..."
                        className="w-full px-3 py-2 rounded-lg text-xs bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#262626]">
                <button
                  type="button"
                  onClick={() => setBoqModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#1A1A1A] text-slate-700 dark:text-slate-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-[#F5B301] hover:bg-[#FACC15] text-[#0A0A0A] border border-[#CA8A04] disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingBoq ? 'حفظ التعديلات' : 'إضافة البند'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: ADD / EDIT EXECUTION IR RECORD */}
      {irModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#121212] border border-slate-200 dark:border-[#262626] shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 bg-white dark:bg-[#121212] border-b border-slate-200 dark:border-[#262626]">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-[#F5B301]" />
                <span>{editingIr ? 'تعديل طلب اعتماد (IR)' : 'تسجيل وربط طلب اعتماد (IR)'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIrModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveIr} className="p-5 space-y-4 text-xs sm:text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    المشروع *
                  </label>
                  <select
                    value={irFormProjectId}
                    onChange={(e) => {
                      setIrFormProjectId(e.target.value);
                      setIrFormBoqId('');
                    }}
                    disabled={Boolean(editingIr)}
                    required
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301] disabled:opacity-60"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id} className="dark:bg-[#121212]">
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    البند المرتبط (BOQ)
                  </label>
                  <select
                    value={irFormBoqId}
                    onChange={(e) => setIrFormBoqId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  >
                    <option value="" className="dark:bg-[#121212]">
                      — بدون ربط مباشر ببند —
                    </option>
                    {irModalProjectBoqs.map((b) => (
                      <option key={b.id} value={b.id} className="dark:bg-[#121212]">
                        {b.itemName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    رقم طلب الاعتماد (IR Number) *
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={irFormNumber}
                    onChange={(e) => setIrFormNumber(e.target.value)}
                    required
                    placeholder="ALFY_IR_ARCH_0735"
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    المراجعة (Rev)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="99"
                    value={irFormRev}
                    onChange={(e) => setIrFormRev(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    الدور / المنطقة
                  </label>
                  <input
                    type="text"
                    value={irFormFloor}
                    onChange={(e) => setIrFormFloor(e.target.value)}
                    placeholder="الدور الثاني - قطاع A"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    التخصص *
                  </label>
                  <select
                    value={irFormDiscipline}
                    onChange={(e) => setIrFormDiscipline(e.target.value as WorkDiscipline)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  >
                    {DISCIPLINE_OPTIONS.map((d) => (
                      <option key={d} value={d} className="dark:bg-[#121212]">
                        {EXECUTION_DISCIPLINE_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    تاريخ التقديم
                  </label>
                  <input
                    type="date"
                    value={irFormDate}
                    onChange={(e) => setIrFormDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    كود الاعتماد *
                  </label>
                  <select
                    value={irFormStatus}
                    onChange={(e) => setIrFormStatus(e.target.value as SubmittalStatusCode)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  >
                    {STATUS_CODE_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code} className="dark:bg-[#121212]">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    نسبة الإنجاز %
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={irFormCompletion}
                    onChange={(e) => setIrFormCompletion(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    الكمية المغطاة (للوزن الدقيق)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={irFormApprovedQty}
                    onChange={(e) => setIrFormApprovedQty(e.target.value)}
                    placeholder="اختياري"
                    className="w-full px-3 py-2 rounded-lg font-mono bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                  التوصيف *
                </label>
                <textarea
                  rows={2}
                  value={irFormDescription}
                  onChange={(e) => setIrFormDescription(e.target.value)}
                  required
                  placeholder="وصف الأعمال المطلوب فحصها واستلامها..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                  ملاحظات / معوقات
                </label>
                <input
                  type="text"
                  value={irFormNotes}
                  onChange={(e) => setIrFormNotes(e.target.value)}
                  placeholder="ملاحظات الاستشاري أو أسباب التأخير..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#262626] text-slate-900 dark:text-white focus:outline-none focus:border-[#F5B301]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#262626]">
                <button
                  type="button"
                  onClick={() => setIrModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#1A1A1A] text-slate-700 dark:text-slate-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-[#F5B301] hover:bg-[#FACC15] text-[#0A0A0A] border border-[#CA8A04] disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingIr ? 'حفظ التعديلات' : 'تسجيل الطلب'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
