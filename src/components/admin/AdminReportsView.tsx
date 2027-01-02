import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  FileText,
  Calendar,
  Building,
  User,
  Eye,
  FileSpreadsheet,
  FileDown,
  Share2,
  Printer,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Clock,
  X,
  MessageSquare,
  Search,
  Check,
  Copy,
  Paperclip,
  Pencil,
  History,
  Trash2,
  ChevronDown,
  RotateCcw,
  Layers,
  ListPlus
} from 'lucide-react';
import { DailyReport, Project, UserProfile, SubmittalItem } from '../../types';
import { StatusBadge } from '../common/StatusBadge';
import { ReportAttachmentList } from '../common/ReportAttachmentList';
import { exportDailyReportToExcel } from '../../utils/exportUtils';
import {
  generateReportsPdfBlob,
  triggerPdfDownload,
  shareOrDownloadPdf,
  printReportsViaHiddenIframe,
  formatArabicMonthLabel,
  PdfExportPeriodMode
} from '../../utils/pdfReportExporter';
import { getReportIdentityAudit } from '../../utils/identityAudit';
import { dataService, formatFirestoreError } from '../../services/dataService';
import { EditDailyReportModal } from '../site/EditDailyReportModal';
import { LoadOlderButton } from '../common/LoadOlderButton';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import { GlassKpiStage, GlassKpiCard } from '../common/GlassKpiCards';
import { canExportPdf, canUserEdit, canUserEditReport } from '../../utils/accessControl';
import { normalizeSubmittalNumberKey } from '../../utils/submittalTracking';
import { DEFAULT_STALLED_DAYS_THRESHOLD } from '../../config';
import {
  getFutureDateIso,
  getPendingSubmittalAgeInfo,
  loadProjectExcelLogIndex,
  matchSubmittalInExcelLogIndex,
  ProjectExcelLogIndex
} from '../../utils/reportIntegrity';
import { MobileFilterDrawer } from '../common/MobileFilterDrawer';
import { SeenStatusBadge, isAdminAuthoredReport } from '../common/SeenStatusBadge';

interface Props {
  reports: DailyReport[];
  projects: Project[];
  users: UserProfile[];
  currentUser: UserProfile;
  selectedProjectId?: string;
  projectSelectionTick?: number;
  initialOpenReportId?: string;
  initialHighlightSubmittal?: string;
  openReportTick?: number;
  onConsumeOpenReport?: () => void;
}

type DateRangePreset = 'all' | 'today' | 'last7' | 'thisMonth' | 'custom';
type ActivityScopeFilter = 'all' | 'submitted' | 'received' | 'with_notes' | 'with_attachments';
type ReportActivityCode =
  | 'IR'
  | 'MIR'
  | 'SD'
  | 'MOS'
  | 'RFI'
  | 'TS'
  | 'CPR'
  | 'DS'
  | 'NCR'
  | 'SUR'
  | 'OTHER';

interface ActivityTypeDefinition {
  code: ReportActivityCode;
  shortLabel: string;
  labelAr: string;
  patterns: RegExp[];
}

const ACTIVITY_TYPE_DEFINITIONS: ActivityTypeDefinition[] = [
  {
    code: 'IR',
    shortLabel: 'IR',
    labelAr: 'طلبات فحص (IR)',
    patterns: [
      /(?:^|[\s_\-/])(?:W?IR)(?:[\s_\-/\d]|$)/i,
      /inspection\s*request/i,
      /طلب\s*فحص|فحص\s*أعمال|استلام\s*أعمال/i
    ]
  },
  {
    code: 'MIR',
    shortLabel: 'MIR',
    labelAr: 'اعتماد مواد (MIR)',
    patterns: [
      /(?:^|[\s_\-/])(?:MIR|MAT|MAR)(?:[\s_\-/\d]|$)/i,
      /material\s*(?:inspection|submittal|approval)/i,
      /اعتماد\s*مواد|فحص\s*مواد|توريد\s*مواد/i
    ]
  },
  {
    code: 'SD',
    shortLabel: 'SD',
    labelAr: 'رسومات تنفيذية (SD)',
    patterns: [
      /(?:^|[\s_\-/])(?:SD|SHD|DWG)(?:[\s_\-/\d]|$)/i,
      /shop\s*drawing/i,
      /رسومات\s*تنفيذية|شوب\s*درونج|لوحات\s*تنفيذية/i
    ]
  },
  {
    code: 'MOS',
    shortLabel: 'MOS',
    labelAr: 'طريقة تنفيذ (MOS)',
    patterns: [
      /(?:^|[\s_\-/])(?:MOS|MS)(?:[\s_\-/\d]|$)/i,
      /method\s*statement/i,
      /طريقة\s*تنفيذ|منهجية\s*تنفيذ/i
    ]
  },
  {
    code: 'RFI',
    shortLabel: 'RFI',
    labelAr: 'استفسارات فنية (RFI)',
    patterns: [
      /(?:^|[\s_\-/])RFI(?:[\s_\-/\d]|$)/i,
      /request\s*for\s*information/i,
      /استفسار\s*فني/i
    ]
  },
  {
    code: 'TS',
    shortLabel: 'TS',
    labelAr: 'تقديمات فنية (TS)',
    patterns: [
      /(?:^|[\s_\-/])(?:TS|TR)(?:[\s_\-/\d]|$)/i,
      /technical\s*submittal/i,
      /تقديم\s*فني|تقديمات\s*فنية/i
    ]
  },
  {
    code: 'CPR',
    shortLabel: 'CPR',
    labelAr: 'صب واختبارات خرسانة (CPR)',
    patterns: [
      /(?:^|[\s_\-/])CPR(?:[\s_\-/\d]|$)/i,
      /concrete\s*(?:pour|test)|cube\s*test/i,
      /صب\s*خرسانة|اختبار\s*خرسانة|مكعبات\s*خرسانة|طلب\s*صب/i
    ]
  },
  {
    code: 'DS',
    shortLabel: 'DS',
    labelAr: 'رسومات تصميمية (DS)',
    patterns: [
      /(?:^|[\s_\-/])DS(?:[\s_\-/\d]|$)/i,
      /design\s*(?:submittal|drawing)/i,
      /رسومات\s*تصميمية|تصميم/i
    ]
  },
  {
    code: 'NCR',
    shortLabel: 'NCR',
    labelAr: 'عدم مطابقة (NCR)',
    patterns: [
      /(?:^|[\s_\-/])(?:NCR|SOR)(?:[\s_\-/\d]|$)/i,
      /non[\s-]*conformance/i,
      /عدم\s*مطابقة|ملاحظات\s*استشاري/i
    ]
  },
  {
    code: 'SUR',
    shortLabel: 'SUR',
    labelAr: 'أعمال مساحة (SUR)',
    patterns: [
      /(?:^|[\s_\-/])SUR(?:[\s_\-/\d]|$)/i,
      /survey/i,
      /مساحة|رفع\s*مساحي|توقيع\s*مساحي/i
    ]
  }
];

const QUICK_ACTIVITY_CODES: ReportActivityCode[] = ['IR', 'MIR', 'SD', 'MOS', 'RFI'];

const ACTIVITY_SCOPE_OPTIONS: { id: ActivityScopeFilter; label: string }[] = [
  { id: 'all', label: 'كل الأنشطة (مقدمة ومستلمة)' },
  { id: 'submitted', label: 'أعمال مقدمة فقط' },
  { id: 'received', label: 'أعمال مستلمة فقط' },
  { id: 'with_notes', label: 'تقارير بها ملاحظات ميدانية' },
  { id: 'with_attachments', label: 'تقارير بها مرفقات' }
];

const toLocalIsoDate = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const detectSubmittalItemActivities = (item: SubmittalItem): ReportActivityCode[] => {
  const combined = `${item.submittalNumber || ''} ${item.itemDescription || ''}`.trim();
  if (!combined) return [];
  const matched: ReportActivityCode[] = [];
  for (const def of ACTIVITY_TYPE_DEFINITIONS) {
    if (def.patterns.some((rx) => rx.test(combined))) {
      matched.push(def.code);
    }
  }
  return matched.length > 0 ? matched : ['OTHER'];
};

const extractReportActivities = (
  report: DailyReport
): {
  all: ReportActivityCode[];
  submitted: ReportActivityCode[];
  received: ReportActivityCode[];
} => {
  const submittedSet = new Set<ReportActivityCode>();
  const receivedSet = new Set<ReportActivityCode>();
  const allSet = new Set<ReportActivityCode>();

  for (const item of report.submittedWorks) {
    for (const code of detectSubmittalItemActivities(item)) {
      submittedSet.add(code);
      allSet.add(code);
    }
  }

  for (const item of report.receivedWorks) {
    for (const code of detectSubmittalItemActivities(item)) {
      receivedSet.add(code);
      allSet.add(code);
    }
  }

  if (report.notes && report.notes.trim()) {
    for (const def of ACTIVITY_TYPE_DEFINITIONS) {
      if (def.patterns.some((rx) => rx.test(report.notes!))) {
        allSet.add(def.code);
      }
    }
  }

  const orderIndex = (code: ReportActivityCode): number => {
    const idx = ACTIVITY_TYPE_DEFINITIONS.findIndex((d) => d.code === code);
    return idx === -1 ? 999 : idx;
  };

  const sortCodes = (s: Set<ReportActivityCode>) =>
    Array.from(s).sort((a, b) => orderIndex(a) - orderIndex(b));

  return {
    all: sortCodes(allSet),
    submitted: sortCodes(submittedSet),
    received: sortCodes(receivedSet)
  };
};

const getActivityLabel = (code: ReportActivityCode | 'all'): string => {
  if (code === 'all') return 'كافة أنواع الأنشطة';
  if (code === 'OTHER') return 'أنشطة أخرى';
  return ACTIVITY_TYPE_DEFINITIONS.find((d) => d.code === code)?.labelAr || code;
};

export const AdminReportsView: React.FC<Props> = ({
  reports,
  projects,
  users,
  currentUser,
  selectedProjectId,
  projectSelectionTick,
  initialOpenReportId,
  initialHighlightSubmittal,
  openReportTick,
  onConsumeOpenReport
}) => {
  const [filterProjectId, setFilterProjectId] = useState<string>(selectedProjectId || 'all');

  useEffect(() => {
    setFilterProjectId(selectedProjectId || 'all');
  }, [selectedProjectId, projectSelectionTick]);
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [filterFromDate, setFilterFromDate] = useState<string>('');
  const [filterToDate, setFilterToDate] = useState<string>('');
  const [filterSender, setFilterSender] = useState<string>('all');
  const [engineerSearch, setEngineerSearch] = useState<string>('');
  const [isEngineerMenuOpen, setIsEngineerMenuOpen] = useState<boolean>(false);
  const [filterActivityType, setFilterActivityType] = useState<ReportActivityCode | 'all'>('all');
  const [filterActivityScope, setFilterActivityScope] = useState<ActivityScopeFilter>('all');
  const [isActivityMenuOpen, setIsActivityMenuOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const engineerDropdownRef = useRef<HTMLDivElement | null>(null);
  const activityDropdownRef = useRef<HTMLDivElement | null>(null);

  const [selectedReport, setSelectedReport] = useState<DailyReport | null>(null);
  const [highlightedSubmittalKey, setHighlightedSubmittalKey] = useState<string | null>(null);
  const [editingReport, setEditingReport] = useState<DailyReport | null>(null);
  const [deletingReport, setDeletingReport] = useState<DailyReport | null>(null);
  const [isDeletingReport, setIsDeletingReport] = useState<boolean>(false);
  const [deleteErrorMsg, setDeleteErrorMsg] = useState<string | null>(null);
  const [editSuccessMsg, setEditSuccessMsg] = useState<string | null>(null);
  const [adminFeedbackInput, setAdminFeedbackInput] = useState<string>('');
  const [savedFeedbackMsg, setSavedFeedbackMsg] = useState<boolean>(false);
  const [feedbackErrorMsg, setFeedbackErrorMsg] = useState<string | null>(null);
  const [isSavingFeedback, setIsSavingFeedback] = useState<boolean>(false);
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);

  // Selected report Excel Log index & quick C/D -> Task state
  const [selectedReportLogIndex, setSelectedReportLogIndex] = useState<ProjectExcelLogIndex | null>(null);
  const [taskModalDraft, setTaskModalDraft] = useState<{
    itemId: string;
    submittalNumber: string;
    rev: number;
    status: SubmittalItem['status'];
    title: string;
    description: string;
    deadline: string;
    priority: 'normal' | 'urgent';
    assignedToUserId: string;
  } | null>(null);
  const [isCreatingQuickTask, setIsCreatingQuickTask] = useState<boolean>(false);
  const [quickTaskError, setQuickTaskError] = useState<string | null>(null);
  const [convertedTaskItemIds, setConvertedTaskItemIds] = useState<Set<string>>(() => new Set());
  const [quickTaskSuccessMsg, setQuickTaskSuccessMsg] = useState<string | null>(null);

  const isAdmin = currentUser.role === 'admin';
  const canEdit = canUserEdit(currentUser);
  const allowPdfExport = canExportPdf(currentUser);
  const canAdminManage = isAdmin && canEdit;
  const canEditReport = (report: DailyReport): boolean => canUserEditReport(currentUser, report);

  useEffect(() => {
    let cancelled = false;
    if (!selectedReport?.projectId) {
      setSelectedReportLogIndex(null);
      return;
    }
    void loadProjectExcelLogIndex(selectedReport.projectId).then((idx) => {
      if (!cancelled) setSelectedReportLogIndex(idx);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedReport?.projectId]);

  const handleOpenQuickTaskModal = (report: DailyReport, item: SubmittalItem) => {
    const statusLabel = item.status === 'D' ? 'مرفوض (D)' : 'إعادة تقديم (C)';
    const senderMatch = users.find((u) => u.id === report.senderId && u.status !== 'disabled');
    setQuickTaskError(null);
    setTaskModalDraft({
      itemId: item.id,
      submittalNumber: item.submittalNumber,
      rev: item.rev,
      status: item.status,
      title: `معالجة وإعادة تقديم ${item.submittalNumber} (REV ${item.rev})`,
      description: [
        `البند: ${item.itemDescription || 'بدون وصف'}`,
        `رقم التقديم: ${item.submittalNumber} (REV ${item.rev})`,
        `الموقف: ${statusLabel}`,
        `تاريخ التقرير: ${report.reportDate}`
      ].join('\n'),
      deadline: getFutureDateIso(3),
      priority: 'urgent',
      assignedToUserId: senderMatch?.id || ''
    });
  };

  const handleConfirmQuickTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReport || !taskModalDraft) return;
    if (!taskModalDraft.title.trim()) {
      setQuickTaskError('يرجى إدخال عنوان المهمة.');
      return;
    }
    setIsCreatingQuickTask(true);
    setQuickTaskError(null);
    try {
      const assignee = users.find((u) => u.id === taskModalDraft.assignedToUserId);
      await dataService.addTask({
        projectId: selectedReport.projectId,
        projectName: selectedReport.projectName,
        assignedToUserId: assignee?.id,
        assignedToUserName: assignee?.displayName,
        title: taskModalDraft.title.trim(),
        description: taskModalDraft.description.trim(),
        deadline: taskModalDraft.deadline || getFutureDateIso(3),
        priority: taskModalDraft.priority,
        createdBy: currentUser.displayName
      });
      setConvertedTaskItemIds((prev) => {
        const next = new Set(prev);
        next.add(taskModalDraft.itemId);
        return next;
      });
      setQuickTaskSuccessMsg(`تم إنشاء مهمة متابعة للبند ${taskModalDraft.submittalNumber} بنجاح.`);
      setTimeout(() => setQuickTaskSuccessMsg(null), 4000);
      setTaskModalDraft(null);
    } catch (err) {
      setQuickTaskError(formatFirestoreError(err, 'تعذر إنشاء مهمة المتابعة.'));
    } finally {
      setIsCreatingQuickTask(false);
    }
  };

  // Close custom dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (engineerDropdownRef.current && !engineerDropdownRef.current.contains(target)) {
        setIsEngineerMenuOpen(false);
      }
      if (activityDropdownRef.current && !activityDropdownRef.current.contains(target)) {
        setIsActivityMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Precompute detected activity types per report
  const reportActivitiesMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof extractReportActivities>>();
    for (const rep of reports) {
      map.set(rep.id, extractReportActivities(rep));
    }
    return map;
  }, [reports]);

  // Activity counts across all loaded reports
  const activityCounts = useMemo(() => {
    const counts = new Map<ReportActivityCode, number>();
    for (const rep of reports) {
      const info = reportActivitiesMap.get(rep.id);
      if (!info) continue;
      for (const code of info.all) {
        counts.set(code, (counts.get(code) || 0) + 1);
      }
    }
    return counts;
  }, [reports, reportActivitiesMap]);

  // Deduplicated engineers list with report counts (scoped to authorized reports for non-admin users)
  const engineerOptions = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; email: string; reportCount: number }
    >();

    if (isAdmin) {
      for (const u of users) {
        map.set(u.id, {
          id: u.id,
          name: u.displayName,
          email: u.email,
          reportCount: 0
        });
      }
    }

    for (const rep of reports) {
      const audit = getReportIdentityAudit(rep, users);
      const existing = map.get(rep.senderId);
      if (existing) {
        existing.reportCount += 1;
      } else {
        map.set(rep.senderId, {
          id: rep.senderId,
          name: audit.currentName,
          email: audit.currentEmail,
          reportCount: 1
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.reportCount !== a.reportCount) return b.reportCount - a.reportCount;
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [isAdmin, users, reports]);

  const filteredEngineerOptions = useMemo(() => {
    const pq = prepareSmartSearchQuery(engineerSearch);
    if (!pq.norm) return engineerOptions;
    return engineerOptions.filter((eng) =>
      matchesSmartSearch(pq, [eng.name, eng.email])
    );
  }, [engineerOptions, engineerSearch]);

  const selectedEngineerOption = useMemo(
    () => engineerOptions.find((e) => e.id === filterSender) || null,
    [engineerOptions, filterSender]
  );

  const handleApplyDatePreset = (preset: DateRangePreset) => {
    setDatePreset(preset);
    const now = new Date();
    const todayStr = toLocalIsoDate(now);

    if (preset === 'all') {
      setFilterFromDate('');
      setFilterToDate('');
      return;
    }

    if (preset === 'today') {
      setFilterFromDate(todayStr);
      setFilterToDate(todayStr);
      return;
    }

    if (preset === 'last7') {
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      setFilterFromDate(toLocalIsoDate(start));
      setFilterToDate(todayStr);
      return;
    }

    if (preset === 'thisMonth') {
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      setFilterFromDate(toLocalIsoDate(monthStart));
      setFilterToDate(todayStr);
      return;
    }

    // custom: if empty, initialize sensible range from start of latest report's month to latest report date
    if (!filterFromDate && !filterToDate) {
      const refDate = latestReportDate || todayStr;
      setFilterFromDate(`${refDate.slice(0, 7)}-01`);
      setFilterToDate(refDate);
    }
  };

  const handleFromDateChange = (val: string) => {
    setFilterFromDate(val);
    if (!val && !filterToDate) {
      setDatePreset('all');
    } else {
      setDatePreset('custom');
    }
  };

  const handleToDateChange = (val: string) => {
    setFilterToDate(val);
    if (!filterFromDate && !val) {
      setDatePreset('all');
    } else {
      setDatePreset('custom');
    }
  };

  const hasActiveFilters = Boolean(
    filterProjectId !== (selectedProjectId || 'all') ||
      filterFromDate ||
      filterToDate ||
      datePreset !== 'all' ||
      filterSender !== 'all' ||
      filterActivityType !== 'all' ||
      filterActivityScope !== 'all' ||
      searchQuery.trim()
  );

  const handleResetAllFilters = () => {
    setFilterProjectId(selectedProjectId || 'all');
    setDatePreset('all');
    setFilterFromDate('');
    setFilterToDate('');
    setFilterSender('all');
    setEngineerSearch('');
    setFilterActivityType('all');
    setFilterActivityScope('all');
    setSearchQuery('');
    setIsEngineerMenuOpen(false);
    setIsActivityMenuOpen(false);
  };

  const handleConfirmDeleteReport = async () => {
    if (!deletingReport || !canAdminManage || isDeletingReport) return;
    setIsDeletingReport(true);
    setDeleteErrorMsg(null);
    try {
      const target = deletingReport;
      const deleted = await dataService.deleteDailyReport(target.id);
      if (!deleted) {
        setDeleteErrorMsg('تعذر العثور على التقرير المطلوب حذفه.');
        return;
      }
      if (selectedReport?.id === target.id) {
        setSelectedReport(null);
      }
      setDeletingReport(null);
      setEditSuccessMsg(
        `تم حذف التقرير اليومي لمشروع «${target.projectName}» بتاريخ ${target.reportDate} نهائياً.`
      );
      window.setTimeout(() => setEditSuccessMsg(null), 4500);
    } catch (err) {
      setDeleteErrorMsg(formatFirestoreError(err));
    } finally {
      setIsDeletingReport(false);
    }
  };

  // PDF Export Modal & single-report export state
  const latestReportDate = useMemo(() => {
    if (reports.length === 0) return toLocalIsoDate(new Date());
    return [...reports]
      .map((r) => r.reportDate)
      .sort()
      .reverse()[0];
  }, [reports]);

  const [isPdfModalOpen, setIsPdfModalOpen] = useState<boolean>(false);
  const [pdfMode, setPdfMode] = useState<'daily' | 'monthly' | 'range'>('daily');
  const [pdfDate, setPdfDate] = useState<string>(() => latestReportDate);
  const [pdfMonth, setPdfMonth] = useState<string>(() => latestReportDate.slice(0, 7));
  const [pdfFromDate, setPdfFromDate] = useState<string>(() => `${latestReportDate.slice(0, 7)}-01`);
  const [pdfToDate, setPdfToDate] = useState<string>(() => latestReportDate);
  const [pdfProjectId, setPdfProjectId] = useState<string>('all');
  const [pdfWorkDirection, setPdfWorkDirection] = useState<'both' | 'submitted' | 'received'>('both');
  const [pdfActivityTypes, setPdfActivityTypes] = useState<ReportActivityCode[]>([]);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [exportingSinglePdfId, setExportingSinglePdfId] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfSuccessMsg, setPdfSuccessMsg] = useState<string | null>(null);

  const openPdfExportModal = () => {
    setPdfError(null);
    setPdfProjectId(filterProjectId);
    if (filterActivityScope === 'submitted') {
      setPdfWorkDirection('submitted');
    } else if (filterActivityScope === 'received') {
      setPdfWorkDirection('received');
    } else {
      setPdfWorkDirection('both');
    }
    setPdfActivityTypes(filterActivityType !== 'all' ? [filterActivityType] : []);

    if (filterFromDate && filterToDate && filterFromDate === filterToDate) {
      setPdfMode('daily');
      setPdfDate(filterFromDate);
      setPdfMonth(filterFromDate.slice(0, 7));
    } else if (filterFromDate || filterToDate) {
      setPdfMode('range');
      setPdfFromDate(filterFromDate || `${latestReportDate.slice(0, 7)}-01`);
      setPdfToDate(filterToDate || latestReportDate);
    } else {
      setPdfMode('daily');
      setPdfDate(latestReportDate);
      setPdfMonth(latestReportDate.slice(0, 7));
      setPdfFromDate(`${latestReportDate.slice(0, 7)}-01`);
      setPdfToDate(latestReportDate);
    }
    setIsPdfModalOpen(true);
  };

  const togglePdfActivityType = (code: ReportActivityCode) => {
    setPdfError(null);
    setPdfActivityTypes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const pdfPeriodReports = useMemo(() => {
    const [normFrom, normTo] =
      pdfFromDate && pdfToDate && pdfFromDate > pdfToDate
        ? [pdfToDate, pdfFromDate]
        : [pdfFromDate, pdfToDate];

    return reports.filter((r) => {
      if (pdfProjectId !== 'all' && r.projectId !== pdfProjectId) return false;
      if (pdfMode === 'daily') {
        return !pdfDate || r.reportDate === pdfDate;
      }
      if (pdfMode === 'monthly') {
        return !pdfMonth || r.reportDate.startsWith(pdfMonth);
      }
      if (normFrom && r.reportDate < normFrom) return false;
      if (normTo && r.reportDate > normTo) return false;
      return true;
    });
  }, [reports, pdfProjectId, pdfMode, pdfDate, pdfMonth, pdfFromDate, pdfToDate]);

  // Live item counts per activity code within the selected period, project & work direction
  const pdfActivityTypeItemCounts = useMemo(() => {
    const counts = new Map<ReportActivityCode, number>();
    for (const rep of pdfPeriodReports) {
      const items = [
        ...(pdfWorkDirection !== 'received' ? rep.submittedWorks : []),
        ...(pdfWorkDirection !== 'submitted' ? rep.receivedWorks : [])
      ];
      for (const item of items) {
        for (const code of detectSubmittalItemActivities(item)) {
          counts.set(code, (counts.get(code) || 0) + 1);
        }
      }
    }
    return counts;
  }, [pdfPeriodReports, pdfWorkDirection]);

  const pdfMatchingReports = useMemo(() => {
    const hasActivityFilter = pdfActivityTypes.length > 0;
    const itemMatchesActivities = (item: SubmittalItem): boolean => {
      if (!hasActivityFilter) return true;
      const itemCodes = detectSubmittalItemActivities(item);
      return itemCodes.some((c) => pdfActivityTypes.includes(c));
    };

    const result: DailyReport[] = [];
    for (const rep of pdfPeriodReports) {
      const nextSubmitted =
        pdfWorkDirection === 'received'
          ? []
          : rep.submittedWorks.filter(itemMatchesActivities);
      const nextReceived =
        pdfWorkDirection === 'submitted'
          ? []
          : rep.receivedWorks.filter(itemMatchesActivities);

      // When filtering by direction or specific activity types, skip reports with zero matching items
      if (
        (pdfWorkDirection !== 'both' || hasActivityFilter) &&
        nextSubmitted.length === 0 &&
        nextReceived.length === 0
      ) {
        continue;
      }

      result.push({
        ...rep,
        submittedWorks: nextSubmitted,
        receivedWorks: nextReceived
      });
    }
    return result;
  }, [pdfPeriodReports, pdfWorkDirection, pdfActivityTypes]);

  const pdfStatsPreview = useMemo(() => {
    const projectIds = new Set<string>();
    let submitted = 0;
    let received = 0;
    for (const rep of pdfMatchingReports) {
      projectIds.add(rep.projectId);
      submitted += rep.submittedWorks.length;
      received += rep.receivedWorks.length;
    }
    return {
      reportsCount: pdfMatchingReports.length,
      projectsCount: projectIds.size,
      submitted,
      received
    };
  }, [pdfMatchingReports]);

  const buildPdfExportPayload = () => {
    const projectObj =
      pdfProjectId !== 'all' ? projects.find((p) => p.id === pdfProjectId) : null;
    const projectLabel = projectObj ? `${projectObj.name} (${projectObj.code})` : 'كافة المشاريع';

    let title = 'تقرير الأعمال اليومي';
    let periodLabel = pdfDate || 'كافة التواريخ';
    const mode: PdfExportPeriodMode = pdfMode;

    if (pdfMode === 'monthly') {
      title = 'التقرير الشهري لأعمال المواقع';
      periodLabel = pdfMonth ? formatArabicMonthLabel(pdfMonth) : 'كافة الشهور';
    } else if (pdfMode === 'range') {
      title = 'تقرير أعمال المواقع خلال فترة محددة';
      periodLabel = `من ${pdfFromDate || 'البداية'} إلى ${pdfToDate || 'النهاية'}`;
    } else {
      title = 'تقرير الأعمال اليومي للمواقع';
      periodLabel = pdfDate || latestReportDate;
    }

    const filterParts: string[] = [];
    if (pdfWorkDirection === 'submitted') {
      filterParts.push('الأعمال المقدمة فقط');
    } else if (pdfWorkDirection === 'received') {
      filterParts.push('الأعمال المستلمة فقط');
    }
    if (pdfActivityTypes.length > 0) {
      filterParts.push(
        `أنواع الأعمال: ${pdfActivityTypes.map((c) => (c === 'OTHER' ? 'أخرى' : c)).join(' ، ')}`
      );
    }

    return {
      mode,
      title,
      periodLabel,
      projectLabel,
      workDirection: pdfWorkDirection,
      filterSummaryLabel: filterParts.length > 0 ? filterParts.join(' · ') : undefined,
      reports: pdfMatchingReports,
      projects,
      users
    };
  };

  const handleRunBatchPdfExport = async (action: 'download' | 'share' | 'print') => {
    setPdfError(null);
    if (pdfMatchingReports.length === 0) {
      setPdfError('لا توجد تقارير مطابقة للفترة أو المشروع المحدد.');
      return;
    }

    const payload = buildPdfExportPayload();

    if (action === 'print') {
      printReportsViaHiddenIframe(payload);
      return;
    }

    setIsGeneratingPdf(true);
    try {
      const result = await generateReportsPdfBlob(payload);
      if (action === 'share') {
        const outcome = await shareOrDownloadPdf(result.blob, result.fileName, payload.title);
        setPdfSuccessMsg(
          outcome === 'shared'
            ? `تم تجهيز ومشاركة ملف PDF (${result.pageCount} صفحة).`
            : `تم تحميل ملف PDF بنجاح (${result.pageCount} صفحة) ويمكنك مشاركته مباشرة.`
        );
      } else {
        triggerPdfDownload(result.blob, result.fileName);
        setPdfSuccessMsg(
          `تم استخراج وتحميل ملف PDF بنجاح (${pdfMatchingReports.length} تقرير · ${result.pageCount} صفحة).`
        );
      }
      setIsPdfModalOpen(false);
      window.setTimeout(() => setPdfSuccessMsg(null), 4500);
    } catch (err) {
      setPdfError(formatFirestoreError(err, 'تعذر إنشاء ملف PDF. يرجى المحاولة مرة أخرى.'));
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleExportSingleReportPdf = async (
    report: DailyReport,
    action: 'download' | 'share' = 'download'
  ) => {
    if (exportingSinglePdfId) return;
    setExportingSinglePdfId(report.id);
    setPdfError(null);
    try {
      const proj = projects.find((p) => p.id === report.projectId);
      const result = await generateReportsPdfBlob({
        mode: 'single',
        title: `تقرير الأعمال اليومي — ${report.projectName}`,
        periodLabel: report.reportDate,
        projectLabel: proj ? `${report.projectName} (${proj.code})` : report.projectName,
        reports: [report],
        projects,
        users,
        fileName: `تقرير_أعمال_${report.projectName}_${report.reportDate}.pdf`
      });
      if (action === 'share') {
        await shareOrDownloadPdf(
          result.blob,
          result.fileName,
          `تقرير أعمال ${report.projectName} (${report.reportDate})`
        );
      } else {
        triggerPdfDownload(result.blob, result.fileName);
      }
      setPdfSuccessMsg(`تم تصدير تقرير «${report.projectName}» (${report.reportDate}) إلى PDF بنجاح.`);
      window.setTimeout(() => setPdfSuccessMsg(null), 4000);
    } catch (err) {
      setEditSuccessMsg(null);
      setPdfError(formatFirestoreError(err, 'تعذر تصدير التقرير إلى PDF.'));
    } finally {
      setExportingSinglePdfId(null);
    }
  };

  const handleCopyReportSummary = (report: DailyReport) => {
    const audit = getReportIdentityAudit(report, users);
    const lines = [
      `تقرير الأعمال اليومي - إدارة مراقبة الوثائق (DC)`,
      `المشروع: ${report.projectName}`,
      `التاريخ: ${report.reportDate}`,
      `المرسل: ${audit.currentName}`,
      `حالة التقرير: ${report.status}`,
      `الأعمال المقدمة (${report.submittedWorks.length}):`,
      ...report.submittedWorks.map(
        (s, i) => `  ${i + 1}. [${s.submittalNumber} REV ${s.rev}] ${s.itemDescription} (${s.status})`
      ),
      `الأعمال المستلمة (${report.receivedWorks.length}):`,
      ...report.receivedWorks.map(
        (r, i) => `  ${i + 1}. [${r.submittalNumber} REV ${r.rev}] ${r.itemDescription} (${r.status})`
      ),
      report.notes ? `ملاحظات: ${report.notes}` : '',
      report.adminFeedback ? `ملاحظات المراجعة: ${report.adminFeedback}` : ''
    ].filter(Boolean);

    const text = lines.join('\n');
    navigator.clipboard?.writeText(text);
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 2500);
  };

  // Apply advanced multi-criteria filters
  const filteredReports = useMemo(() => {
    const [normalizedStart, normalizedEnd] =
      filterFromDate && filterToDate && filterFromDate > filterToDate
        ? [filterToDate, filterFromDate]
        : [filterFromDate, filterToDate];

    const pq = prepareSmartSearchQuery(searchQuery);

    return reports.filter((report) => {
      if (filterProjectId !== 'all' && report.projectId !== filterProjectId) return false;
      if (normalizedStart && report.reportDate < normalizedStart) return false;
      if (normalizedEnd && report.reportDate > normalizedEnd) return false;
      if (filterSender !== 'all' && report.senderId !== filterSender) return false;

      // Activity scope & activity type filtering
      const acts = reportActivitiesMap.get(report.id);
      if (filterActivityScope === 'submitted' && report.submittedWorks.length === 0) return false;
      if (filterActivityScope === 'received' && report.receivedWorks.length === 0) return false;
      if (filterActivityScope === 'with_notes' && !report.notes?.trim()) return false;
      if (filterActivityScope === 'with_attachments' && (report.attachments?.length || 0) === 0) {
        return false;
      }

      if (filterActivityType !== 'all') {
        if (!acts) return false;
        if (filterActivityScope === 'submitted') {
          if (!acts.submitted.includes(filterActivityType)) return false;
        } else if (filterActivityScope === 'received') {
          if (!acts.received.includes(filterActivityType)) return false;
        } else {
          if (!acts.all.includes(filterActivityType)) return false;
        }
      }

      if (pq.norm) {
        const audit = getReportIdentityAudit(report, users);
        const fields: Array<string | null | undefined> = [
          report.projectName,
          report.reportDate,
          audit.currentName,
          audit.currentEmail,
          report.senderName,
          report.senderEmail,
          report.originalSenderName,
          report.originalSenderEmail,
          report.notes,
          report.adminFeedback
        ];
        for (const s of report.submittedWorks) {
          fields.push(s.submittalNumber, s.itemDescription, s.status);
        }
        for (const r of report.receivedWorks) {
          fields.push(r.submittalNumber, r.itemDescription, r.status);
        }
        if (report.attachments) {
          for (const att of report.attachments) {
            fields.push(att.name);
          }
        }
        if (!matchesSmartSearch(pq, fields)) return false;
      }

      return true;
    });
  }, [
    reports,
    users,
    reportActivitiesMap,
    filterProjectId,
    filterFromDate,
    filterToDate,
    filterSender,
    filterActivityScope,
    filterActivityType,
    searchQuery
  ]);

  // Live summary metrics matching active filters
  const filteredMetrics = useMemo(() => {
    let submittedTotal = 0;
    let receivedTotal = 0;
    const uniqueEngineers = new Set<string>();

    for (const rep of filteredReports) {
      submittedTotal += rep.submittedWorks.length;
      receivedTotal += rep.receivedWorks.length;
      uniqueEngineers.add(rep.senderId);
    }

    return {
      reportsCount: filteredReports.length,
      submittedTotal,
      receivedTotal,
      engineersCount: uniqueEngineers.size
    };
  }, [filteredReports]);

  const activeActivitySummaryLabel = useMemo(() => {
    const scopeShort =
      filterActivityScope === 'submitted'
        ? 'أعمال مقدمة'
        : filterActivityScope === 'received'
          ? 'أعمال مستلمة'
          : filterActivityScope === 'with_notes'
            ? 'بها ملاحظات'
            : filterActivityScope === 'with_attachments'
              ? 'بها مرفقات'
              : '';

    if (filterActivityType === 'all' && !scopeShort) {
      return 'كافة الأنشطة (مقدمة ومستلمة)';
    }
    if (filterActivityType !== 'all' && scopeShort) {
      return `${getActivityLabel(filterActivityType)} · ${scopeShort}`;
    }
    if (filterActivityType !== 'all') {
      return getActivityLabel(filterActivityType);
    }
    return scopeShort;
  }, [filterActivityType, filterActivityScope]);

  const unseenReportIdsKey = useMemo(() => {
    if (currentUser.role !== 'admin') return '';
    return filteredReports
      .filter((r) => !isAdminAuthoredReport(r, users) && !r.seenBy?.[currentUser.id])
      .map((r) => r.id)
      .join(',');
  }, [filteredReports, users, currentUser.id, currentUser.role]);

  useEffect(() => {
    if (currentUser.role !== 'admin' || !unseenReportIdsKey) return;
    const ids = unseenReportIdsKey.split(',').filter(Boolean);
    if (ids.length === 0) return;
    void dataService.markReportsAsSeen(ids, currentUser);
  }, [unseenReportIdsKey, currentUser]);

  const unseenAdminReportsForSiteKey = useMemo(() => {
    if (currentUser.role !== 'site') return '';
    return filteredReports
      .filter((r) => isAdminAuthoredReport(r, users) && !r.seenBy?.[currentUser.id])
      .map((r) => r.id)
      .join(',');
  }, [filteredReports, users, currentUser.id, currentUser.role]);

  useEffect(() => {
    if (currentUser.role !== 'site' || !unseenAdminReportsForSiteKey) return;
    const ids = unseenAdminReportsForSiteKey.split(',').filter(Boolean);
    if (ids.length === 0) return;
    void dataService.markAdminReportsAsSeenBySite(ids, currentUser);
  }, [unseenAdminReportsForSiteKey, currentUser]);

  const handleOpenReport = (report: DailyReport, highlightSubmittal?: string) => {
    setSelectedReport(report);
    setHighlightedSubmittalKey(
      highlightSubmittal ? normalizeSubmittalNumberKey(highlightSubmittal) : null
    );
    setAdminFeedbackInput(report.adminFeedback || '');
    setSavedFeedbackMsg(false);
    setFeedbackErrorMsg(null);
    if (
      currentUser.role === 'admin' &&
      !isAdminAuthoredReport(report, users) &&
      !report.seenBy?.[currentUser.id]
    ) {
      void dataService.markReportAsSeen(report.id, currentUser);
    } else if (
      currentUser.role === 'site' &&
      isAdminAuthoredReport(report, users) &&
      !report.seenBy?.[currentUser.id]
    ) {
      void dataService.markAdminReportsAsSeenBySite([report.id], currentUser);
    }
  };

  useEffect(() => {
    if (!initialOpenReportId) return;
    const target = reports.find((r) => r.id === initialOpenReportId);
    if (!target) return;
    setFilterProjectId(target.projectId);
    handleOpenReport(target, initialHighlightSubmittal);
    onConsumeOpenReport?.();
  }, [initialOpenReportId, initialHighlightSubmittal, openReportTick, reports, onConsumeOpenReport]);

  const handleSaveFeedback = async (status: DailyReport['status']) => {
    if (!selectedReport || isSavingFeedback || !canAdminManage) return;
    setIsSavingFeedback(true);
    setSavedFeedbackMsg(false);
    setFeedbackErrorMsg(null);
    const trimmedFeedback = adminFeedbackInput.trim().slice(0, 2000);
    try {
      await dataService.updateReportStatus(selectedReport.id, status, trimmedFeedback);
      setSelectedReport((prev: DailyReport | null) =>
        prev ? { ...prev, status, adminFeedback: trimmedFeedback } : null
      );
      setSavedFeedbackMsg(true);
      setTimeout(() => setSavedFeedbackMsg(false), 2000);
    } catch (err) {
      setFeedbackErrorMsg(formatFirestoreError(err));
    } finally {
      setIsSavingFeedback(false);
    }
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto pb-16">
      {/* Header Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-3 md:p-6 border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3 md:gap-4">
        <div className="hidden md:block min-w-0">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#D99E00] dark:text-[#F5B301] shrink-0" />
            <span className="truncate">
              {filterProjectId !== 'all'
                ? `سجل التقارير اليومية — ${projects.find((p) => p.id === filterProjectId)?.name || 'المشروع المحدد'}`
                : isAdmin
                  ? 'سجل تقارير الأعمال اليومية لجميع المواقع'
                  : 'سجل تقارير الأعمال اليومية لجميع المشاريع المصرح بها'}
            </span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {canAdminManage
              ? 'تدقيق ومراجعة تقارير المشاريع والبحث المتقدم حسب النطاق الزمني، اسم المهندس، ونوع النشاط'
              : allowPdfExport
                ? 'استعراض وتصدير تقارير الأعمال اليومية (PDF / Excel) والبحث المتقدم حسب المشروع والنطاق الزمني ونوع النشاط'
                : 'استعراض وتصدير تقارير الأعمال اليومية للمشاريع المصرح بها (Excel) والبحث المتقدم حسب المشروع والنطاق الزمني ونوع النشاط'}
          </p>
        </div>

        <div className="w-full md:w-auto flex flex-wrap items-center justify-between md:justify-end gap-3 md:gap-4 shrink-0">
          <span className="text-sm font-bold text-slate-900 dark:text-white font-mono tabular-nums whitespace-nowrap">
            {filteredReports.length}{' '}
            <span className="font-sans font-semibold text-slate-500 dark:text-slate-400">
              تقرير مطابق
            </span>
          </span>
          {allowPdfExport && (
            <button
              type="button"
              onClick={openPdfExportModal}
              disabled={reports.length === 0}
              className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
            >
              <FileDown className="w-4 h-4 shrink-0" />
              <span>تصدير إلى PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* Advanced Search & Filters Panel (Collapsible on Mobile) */}
      <MobileFilterDrawer
        label="تصفية وبحث التقارير"
        activeCount={
          (filterProjectId !== 'all' ? 1 : 0) +
          (filterSender !== 'all' ? 1 : 0) +
          (filterActivityType !== 'all' ? 1 : 0) +
          (filterActivityScope !== 'all' ? 1 : 0) +
          (datePreset !== 'all' || filterFromDate || filterToDate ? 1 : 0) +
          (searchQuery.trim() ? 1 : 0)
        }
        onReset={handleResetAllFilters}
      >
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
        {/* Row 1: Date Range Presets + Custom (From/To) Inline Bar + Reset */}
        <div className="p-2.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full xl:w-auto min-w-0">
            {/* Segmented Quick Date Presets */}
            <div
              className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 gap-0.5"
              role="group"
              aria-label="اختيار سريع للفترة الزمنية"
            >
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'today', label: 'اليوم' },
                  { id: 'last7', label: 'آخر 7 أيام' },
                  { id: 'thisMonth', label: 'هذا الشهر' }
                ] as const
              ).map((preset) => {
                const isActive = datePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyDatePreset(preset.id)}
                    className={`min-h-[32px] sm:min-h-[34px] px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5B301]/60 ${
                      isActive
                        ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Custom Button + From & To Date Pickers Inline Together (Zero Clipping on Mobile) */}
            <div className="w-full sm:w-auto flex items-center gap-1 sm:gap-2 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 min-w-0">
              <button
                type="button"
                onClick={() => handleApplyDatePreset('custom')}
                className={`min-h-[32px] sm:min-h-[34px] px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[10.5px] sm:text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5B301]/60 ${
                  datePreset === 'custom'
                    ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70'
                }`}
              >
                مخصص
              </button>

              <label className="flex-1 sm:flex-initial min-w-0 inline-flex items-center gap-1 sm:gap-1.5 h-[32px] sm:h-[34px] px-1.5 sm:px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus-within:ring-2 focus-within:ring-blue-500">
                <span className="text-[10px] sm:text-xs font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                  <span className="sm:hidden">من</span>
                  <span className="hidden sm:inline">من تاريخ:</span>
                </span>
                <input
                  type="date"
                  value={filterFromDate}
                  onChange={(e) => handleFromDateChange(e.target.value)}
                  className="w-full sm:w-auto min-w-0 bg-transparent font-mono tabular-nums font-semibold text-slate-900 dark:text-white focus:outline-none text-[10px] sm:text-xs [&::-webkit-calendar-picker-indicator]:w-3 [&::-webkit-calendar-picker-indicator]:h-3 [&::-webkit-calendar-picker-indicator]:p-0 [&::-webkit-calendar-picker-indicator]:m-0 sm:[&::-webkit-calendar-picker-indicator]:w-3.5 sm:[&::-webkit-calendar-picker-indicator]:h-3.5"
                  aria-label="من تاريخ"
                />
              </label>

              <label className="flex-1 sm:flex-initial min-w-0 inline-flex items-center gap-1 sm:gap-1.5 h-[32px] sm:h-[34px] px-1.5 sm:px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus-within:ring-2 focus-within:ring-blue-500">
                <span className="text-[10px] sm:text-xs font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                  <span className="sm:hidden">إلى</span>
                  <span className="hidden sm:inline">إلى تاريخ:</span>
                </span>
                <input
                  type="date"
                  value={filterToDate}
                  onChange={(e) => handleToDateChange(e.target.value)}
                  className="w-full sm:w-auto min-w-0 bg-transparent font-mono tabular-nums font-semibold text-slate-900 dark:text-white focus:outline-none text-[10px] sm:text-xs [&::-webkit-calendar-picker-indicator]:w-3 [&::-webkit-calendar-picker-indicator]:h-3 [&::-webkit-calendar-picker-indicator]:p-0 [&::-webkit-calendar-picker-indicator]:m-0 sm:[&::-webkit-calendar-picker-indicator]:w-3.5 sm:[&::-webkit-calendar-picker-indicator]:h-3.5"
                  aria-label="إلى تاريخ"
                />
              </label>
            </div>
          </div>

          <button
            type="button"
            onClick={handleResetAllFilters}
            disabled={!hasActiveFilters}
            className="hidden md:inline-flex min-h-[38px] sm:min-h-[42px] px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 self-start xl:self-auto"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span>إعادة ضبط الفلاتر</span>
          </button>
        </div>

        {/* Row 2: 4-Column Structured Filter Grid */}
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {/* 1. Project Filter */}
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              المشروع
            </label>
            <select
              value={filterProjectId}
              onChange={(e) => setFilterProjectId(e.target.value)}
              className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-medium text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              <option value="all">كافة المشاريع ({projects.length})</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
          </div>

          {/* 2. Searchable Engineer Name Combobox */}
          <div ref={engineerDropdownRef} className="relative">
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              اسم المهندس
            </label>
            <button
              type="button"
              onClick={() => {
                setIsEngineerMenuOpen((prev) => !prev);
                setIsActivityMenuOpen(false);
              }}
              aria-expanded={isEngineerMenuOpen}
              className={`w-full h-10 px-3 rounded-xl border text-right flex items-center justify-between gap-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5B301]/60 ${
                filterSender !== 'all'
                  ? 'bg-[#F5B301]/12 dark:bg-[#F5B301]/14 border-[#F5B301]/60 dark:border-[#F5B301]/50 text-slate-900 dark:text-white'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0 truncate font-medium">
                <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">
                  {selectedEngineerOption ? selectedEngineerOption.name : 'كافة المهندسين'}
                </span>
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                  isEngineerMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isEngineerMenuOpen && (
              <div className="absolute right-0 left-0 top-full mt-1.5 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden">
                <div className="p-2 border-b border-slate-200 dark:border-slate-800">
                  <div className="relative">
                    <input
                      type="text"
                      value={engineerSearch}
                      onChange={(e) => setEngineerSearch(e.target.value)}
                      placeholder="ابحث باسم المهندس أو البريد..."
                      autoFocus
                      className="w-full h-9 pr-8 pl-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                  <button
                    type="button"
                    onClick={() => {
                      setFilterSender('all');
                      setEngineerSearch('');
                      setIsEngineerMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2.5 text-right flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      filterSender === 'all'
                        ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 text-slate-900 dark:text-[#F1F5F9] font-bold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>كافة المهندسين</span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      {reports.length}
                    </span>
                  </button>
                  {filteredEngineerOptions.length === 0 ? (
                    <div className="px-3 py-4 text-center text-slate-500 dark:text-slate-400">
                      لا يوجد مهندس مطابق لـ «{engineerSearch}»
                    </div>
                  ) : (
                    filteredEngineerOptions.map((eng) => {
                      const isSelected = filterSender === eng.id;
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => {
                            setFilterSender(eng.id);
                            setIsEngineerMenuOpen(false);
                          }}
                          className={`w-full px-3 py-2 text-right flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 text-slate-900 dark:text-[#F1F5F9] font-bold'
                              : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold">{eng.name}</div>
                            {eng.email && (
                              <div
                                dir="ltr"
                                className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400 text-right"
                              >
                                {eng.email}
                              </div>
                            )}
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                            {eng.reportCount}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 3. Activity Type & Scope Filter */}
          <div ref={activityDropdownRef} className="relative">
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              نوع النشاط المذكور في التقرير
            </label>
            <button
              type="button"
              onClick={() => {
                setIsActivityMenuOpen((prev) => !prev);
                setIsEngineerMenuOpen(false);
              }}
              aria-expanded={isActivityMenuOpen}
              className={`w-full h-10 px-3 rounded-xl border text-right flex items-center justify-between gap-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5B301]/60 ${
                filterActivityType !== 'all' || filterActivityScope !== 'all'
                  ? 'bg-[#F5B301]/12 dark:bg-[#F5B301]/14 border-[#F5B301]/60 dark:border-[#F5B301]/50 text-slate-900 dark:text-white'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0 truncate font-medium">
                <Layers className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{activeActivitySummaryLabel}</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                  isActivityMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Quick Submittal Activity Buttons directly below selector */}
            <div className="flex flex-wrap items-center gap-1 mt-1.5">
              {QUICK_ACTIVITY_CODES.map((code) => {
                const isSelected = filterActivityType === code;
                const count = activityCounts.get(code) || 0;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() =>
                      setFilterActivityType((prev) => (prev === code ? 'all' : code))
                    }
                    className={`px-2 py-1 rounded-md text-[11px] font-mono font-bold tabular-nums cursor-pointer transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-[#F5B301] text-[#0B0D11] shadow-2xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                    title={`${getActivityLabel(code)} (${count} تقرير)`}
                  >
                    {code}
                  </button>
                );
              })}
            </div>

            {isActivityMenuOpen && (
              <div className="absolute right-0 left-0 top-16 mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
                {/* Activity Scope Section */}
                <div className="p-2.5 space-y-1">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 px-1.5 pb-1">
                    نطاق النشاط داخل التقرير
                  </div>
                  {ACTIVITY_SCOPE_OPTIONS.map((scope) => {
                    const isSelected = filterActivityScope === scope.id;
                    return (
                      <button
                        key={scope.id}
                        type="button"
                        onClick={() => setFilterActivityScope(scope.id)}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-right flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 text-slate-900 dark:text-[#F1F5F9] font-bold'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span>{scope.label}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {/* Activity Type Section */}
                <div className="p-2.5 space-y-1 max-h-56 overflow-y-auto">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 px-1.5 pb-1">
                    تصنيف النشاط الهندسي
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFilterActivityType('all');
                      setIsActivityMenuOpen(false);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-right flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      filterActivityType === 'all'
                        ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 text-slate-900 dark:text-[#F1F5F9] font-bold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>كافة أنواع الأنشطة</span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      {reports.length}
                    </span>
                  </button>
                  {ACTIVITY_TYPE_DEFINITIONS.map((def) => {
                    const isSelected = filterActivityType === def.code;
                    const count = activityCounts.get(def.code) || 0;
                    return (
                      <button
                        key={def.code}
                        type="button"
                        onClick={() => {
                          setFilterActivityType(def.code);
                          setIsActivityMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-right flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 text-slate-900 dark:text-[#F1F5F9] font-bold'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="truncate">{def.labelAr}</span>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      setFilterActivityType('OTHER');
                      setIsActivityMenuOpen(false);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-right flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      filterActivityType === 'OTHER'
                        ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 text-slate-900 dark:text-[#F1F5F9] font-bold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>أنشطة أخرى</span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {activityCounts.get('OTHER') || 0}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 4. Text Search Input */}
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              بحث نصي في البنود والأكواد
            </label>
            <div className="relative">
              <input
                type="text"
                placeholder="مثال: MAS_RAV أو Columns..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-10 pr-9 pl-8 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-3 pointer-events-none" />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 absolute left-2 top-2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      </MobileFilterDrawer>

      {/* Live Filtered Summary KPI Strip */}
      <GlassKpiStage columns={4} ariaLabel="ملخص التقارير اليومية">
        <GlassKpiCard
          title="التقارير المطابقة"
          value={filteredMetrics.reportsCount}
          unit="تقرير"
          note="حسب الفلاتر النشطة"
          icon={<FileText className="w-[18px] h-[18px]" />}
          tint="blue"
          calmGrayNote
        />
        <GlassKpiCard
          title="إجمالي الأعمال المقدمة"
          value={filteredMetrics.submittedTotal}
          unit="بند"
          note="تقديمات الأعمال المسجلة"
          icon={<Layers className="w-[18px] h-[18px]" />}
          tint="indigo"
        />
        <GlassKpiCard
          title="إجمالي الأعمال المستلمة"
          value={filteredMetrics.receivedTotal}
          unit="بند"
          note="الردود والاعتمادات الواردة"
          icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
          tint="emerald"
        />
        <GlassKpiCard
          title="المهندسون المشاركون"
          value={filteredMetrics.engineersCount}
          unit="مهندس"
          note="مقدمو التقارير في النطاق"
          icon={<User className="w-[18px] h-[18px]" />}
          tint="teal"
        />
      </GlassKpiStage>

      {editSuccessMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{editSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setEditSuccessMsg(null)}
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="إغلاق الرسالة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {pdfSuccessMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{pdfSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setPdfSuccessMsg(null)}
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {pdfError && !isPdfModalOpen && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{pdfError}</span>
          </div>
          <button
            type="button"
            onClick={() => setPdfError(null)}
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Reports Grid */}
      {filteredReports.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-10 text-center border border-slate-200 dark:border-slate-800 space-y-3">
          <FileText className="w-11 h-11 text-slate-400 mx-auto" />
          <p className="font-bold text-slate-800 dark:text-slate-200">
            لا توجد تقارير مطابقة لمعايير البحث والتصفية الحالية
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            جرّب توسيع النطاق الزمني أو تغيير نوع النشاط أو إعادة ضبط الفلاتر لعرض جميع التقارير.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetAllFilters}
              className="mt-1 px-4 py-2 rounded-xl text-xs font-extrabold bg-[#F5B301] hover:bg-[#E0A300] dark:bg-[#F5B301] dark:hover:bg-[#FFBF1A] text-[#0B0D11] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة ضبط جميع الفلاتر</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredReports.map((report) => {
            const audit = getReportIdentityAudit(report, users);
            const activities = reportActivitiesMap.get(report.id)?.all || [];
            const displayActivities = activities.filter((c) => c !== 'OTHER');
            return (
              <div
                key={report.id}
                className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 hover:border-[#F5B301]/60 dark:hover:border-[#F5B301]/45 transition-colors flex flex-col justify-between gap-3.5"
              >
                <div className="space-y-3">
                  {/* Card Top: Project Title + Report Date */}
                  <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#1A1E26] border border-slate-200 dark:border-[#F5B301]/30 text-slate-800 dark:text-[#F5B301] flex items-center justify-center shrink-0">
                        <Building className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white truncate">
                          {report.projectName}
                        </h3>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {audit.currentName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            dir="ltr"
                            className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]"
                          >
                            {audit.currentEmail}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      <div
                        dir="ltr"
                        className="font-mono tabular-nums text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200"
                      >
                        {report.reportDate}
                      </div>
                      <div
                        className={`text-[11px] font-bold mt-0.5 whitespace-nowrap ${
                          report.status === 'reviewed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : report.status === 'needs_revision'
                              ? 'text-violet-700 dark:text-violet-400'
                              : 'text-sky-700 dark:text-[#38BDF8]'
                        }`}
                      >
                        {report.status === 'reviewed'
                          ? 'معتمد ومراجع من DC'
                          : report.status === 'needs_revision'
                            ? 'يتطلب تعديل من الموقع'
                            : 'جديد بانتظار مراجعة DC'}
                      </div>
                    </div>
                  </div>

                  {/* Clean Unboxed Inline Metadata Row */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-700 dark:text-slate-300">
                    <span>
                      الأعمال المقدمة:{' '}
                      <strong className="font-mono tabular-nums text-sky-700 dark:text-[#38BDF8]">
                        {report.submittedWorks.length}
                      </strong>
                    </span>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                      ·
                    </span>
                    <span>
                      الأعمال المستلمة:{' '}
                      <strong className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {report.receivedWorks.length}
                      </strong>
                    </span>
                    {displayActivities.length > 0 && (
                      <>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span>
                          الأنشطة:{' '}
                          <strong
                            dir="ltr"
                            className="font-mono text-slate-900 dark:text-white"
                          >
                            {displayActivities.join(', ')}
                          </strong>
                        </span>
                      </>
                    )}
                    {(report.attachments?.length || 0) > 0 && (
                      <>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                          <Paperclip className="w-3 h-3 shrink-0" />
                          <span>
                            المرفقات:{' '}
                            <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                              {report.attachments!.length}
                            </strong>
                          </span>
                        </span>
                      </>
                    )}
                  </div>

                  {report.notes && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        ملاحظات:{' '}
                      </span>
                      {report.notes}
                    </p>
                  )}

                  {report.adminFeedback && (
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1A1E26] border border-slate-200 dark:border-[#F5B301]/30 text-xs text-slate-800 dark:text-[#E2E8F0] flex items-start gap-2">
                      <MessageSquare className="w-3.5 h-3.5 text-slate-700 dark:text-[#F5B301] shrink-0 mt-0.5" />
                      <span className="line-clamp-2">
                        <strong>تعليق الإدارة:</strong> {report.adminFeedback}
                      </span>
                    </div>
                  )}
                  <div className="pt-1">
                    {(() => {
                      const adminSent = isAdminAuthoredReport(report, users);
                      if (currentUser.role !== 'admin') {
                        return adminSent ? null : (
                          <SeenStatusBadge
                            seenBy={report.seenBy}
                            filterRole="admin"
                            forceSingleCheck={true}
                            entityTitle={`${report.projectName} — ${report.reportDate}`}
                          />
                        );
                      }
                      return adminSent ? (
                        <SeenStatusBadge
                          seenBy={report.seenBy}
                          deliveredBy={report.deliveredBy}
                          filterRole="site"
                          threeStageDelivery={true}
                          entityTitle={`${report.projectName} — ${report.reportDate}`}
                        />
                      ) : (
                        <SeenStatusBadge
                          seenBy={report.seenBy}
                          filterRole="admin"
                          entityTitle={`${report.projectName} — ${report.reportDate}`}
                        />
                      );
                    })()}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenReport(report);
                      }}
                      className="min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-extrabold bg-slate-900 text-white border border-[#F5B301]/70 hover:bg-[#F5B301] hover:text-[#0B0D11] hover:border-[#F5B301] dark:bg-[#1A1E26] dark:text-[#F1F5F9] dark:border-[#F5B301]/55 dark:hover:bg-[#F5B301] dark:hover:text-[#0B0D11] dark:hover:border-[#FFD04D] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{canAdminManage ? 'فتح وتدقيق التقرير' : 'عرض وتصدير التقرير'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => exportDailyReportToExcel(report)}
                      className="min-h-[34px] px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-transparent border border-transparent text-slate-600 dark:text-[#A3A6B0] hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-[#1E232E] dark:hover:text-[#F1F5F9] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      title="تصدير نموذج إكسل مطابق"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>Excel</span>
                    </button>
                    {allowPdfExport && (
                      <button
                        type="button"
                        disabled={exportingSinglePdfId === report.id}
                        onClick={() => handleExportSingleReportPdf(report, 'download')}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-transparent border border-transparent text-slate-600 dark:text-[#A3A6B0] hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-[#1E232E] dark:hover:text-[#F1F5F9] disabled:opacity-60 transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        title="تصدير التقرير بصيغة PDF جاهز للمشاركة"
                      >
                        {exportingSinglePdfId === report.id ? (
                          <Loader2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 animate-spin shrink-0" />
                        ) : (
                          <FileDown className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                        )}
                        <span>PDF</span>
                      </button>
                    )}
                    {canEditReport(report) && (
                      <button
                        type="button"
                        onClick={() => setEditingReport(report)}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-transparent border border-transparent text-slate-600 dark:text-[#A3A6B0] hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-[#1E232E] dark:hover:text-[#F1F5F9] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        title="تعديل التقرير"
                        aria-label="تعديل التقرير"
                      >
                        <Pencil className="w-3.5 h-3.5 text-slate-500 dark:text-[#9AA6B8] shrink-0" />
                        <span>تعديل</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleCopyReportSummary(report)}
                      className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-[#F5B301]/15 dark:text-slate-400 dark:hover:text-[#F1F5F9] dark:hover:bg-[#F5B301]/15 transition-colors cursor-pointer"
                      title="نسخ ملخص التقرير"
                      aria-label="نسخ ملخص التقرير"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    {canAdminManage && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteErrorMsg(null);
                          setDeletingReport(report);
                        }}
                        className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/60 transition-colors cursor-pointer"
                        title="حذف التقرير نهائياً"
                        aria-label="حذف التقرير نهائياً"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <LoadOlderButton collectionName="reports" label="تحميل تقارير أقدم" />

      {/* =========================================================================
          REPORT INSPECTION & AUDIT MODAL
          ========================================================================= */}
      {selectedReport && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-6 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-5xl rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[93dvh] sm:max-h-[92vh] flex flex-col sm:my-auto pb-safe">
            {/* Modal Header */}
            <div className="p-3.5 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-start sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-bold text-sm sm:text-lg text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="truncate">تدقيق التقرير: {selectedReport.projectName}</span>
                  <span className="text-[11px] sm:text-xs px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono shrink-0">
                    {selectedReport.reportDate}
                  </span>
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-700 dark:text-slate-300 font-medium mt-0.5 truncate">
                  المرسل: {getReportIdentityAudit(selectedReport, users).currentName} ({getReportIdentityAudit(selectedReport, users).currentEmail})
                </p>
                <div className="mt-1">
                  {(() => {
                    const liveReport = reports.find((r) => r.id === selectedReport.id) || selectedReport;
                    const adminSent = isAdminAuthoredReport(liveReport, users);
                    if (currentUser.role !== 'admin') {
                      return adminSent ? null : (
                        <SeenStatusBadge
                          seenBy={liveReport.seenBy}
                          filterRole="admin"
                          forceSingleCheck={true}
                          entityTitle={`${liveReport.projectName} — ${liveReport.reportDate}`}
                        />
                      );
                    }
                    return adminSent ? (
                      <SeenStatusBadge
                        seenBy={liveReport.seenBy}
                        deliveredBy={liveReport.deliveredBy}
                        filterRole="site"
                        threeStageDelivery={true}
                        entityTitle={`${liveReport.projectName} — ${liveReport.reportDate}`}
                      />
                    ) : (
                      <SeenStatusBadge
                        seenBy={liveReport.seenBy}
                        filterRole="admin"
                        entityTitle={`${liveReport.projectName} — ${liveReport.reportDate}`}
                      />
                    );
                  })()}
                </div>
              </div>
              <button
                onClick={() => setSelectedReport(null)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-6 text-sm">
              {/* Quiet Read-Only Administrative Sender Audit (shown only when author metadata changed since submission) */}
              {(() => {
                const modalAudit = getReportIdentityAudit(selectedReport, users);
                if (!modalAudit.hasAuditDifference) return null;
                return (
                  <div className="p-3.5 rounded-xl border bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-xs space-y-2.5">
                    <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                      <History className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span>سجل هوية المرسل (التدقيق الإداري)</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/70">
                        <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-0.5">
                          البيانات الأصلية وقت إرسال التقرير
                        </span>
                        <div className="font-bold text-slate-900 dark:text-white">
                          {modalAudit.originalName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400" dir="ltr">
                          {modalAudit.originalEmail}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/70">
                        <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-0.5">
                          البيانات الحالية في الملف الشخصي
                        </span>
                        <div className="font-bold text-slate-900 dark:text-white">
                          {modalAudit.currentName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400" dir="ltr">
                          {modalAudit.currentEmail}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {quickTaskSuccessMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{quickTaskSuccessMsg}</span>
                </div>
              )}

              {/* TABLE 1: Submitted Works */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#F5B301]" />
                    <span>الأعمال المقدمة (Submitted Works)</span>
                    <span className="text-xs font-mono bg-slate-100 dark:bg-[#1A1E26] text-slate-900 dark:text-[#38BDF8] border border-slate-200 dark:border-[#2C3342] px-2 py-0.5 rounded-md">
                      {selectedReport.submittedWorks.length}
                    </span>
                  </h4>
                  {selectedReportLogIndex && (
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      مرتبط بشيت اللوج: <span className="font-mono" dir="ltr">{selectedReportLogIndex.fileName}</span>
                    </span>
                  )}
                </div>

                {/* Mobile Cards for Submitted Works */}
                <div className="sm:hidden space-y-2">
                  {selectedReport.submittedWorks.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400 rounded-xl border border-slate-200 dark:border-slate-800">
                      لا توجد تقديمات مسجلة لهذا اليوم
                    </div>
                  ) : (
                    selectedReport.submittedWorks.map((item: SubmittalItem, idx: number) => {
                      const isHighlighted =
                        Boolean(highlightedSubmittalKey) &&
                        normalizeSubmittalNumberKey(item.submittalNumber) === highlightedSubmittalKey;
                      const pendingAge = getPendingSubmittalAgeInfo(
                        selectedReport.reportDate,
                        item.status,
                        DEFAULT_STALLED_DAYS_THRESHOLD
                      );
                      const isRejected = item.status === 'C' || item.status === 'D';
                      const isConverted = convertedTaskItemIds.has(item.id);
                      return (
                        <div
                          key={`mob-sub-${item.id}`}
                          className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                            isHighlighted
                              ? 'bg-violet-50/90 dark:bg-violet-950/50 border-violet-400 dark:border-violet-600'
                              : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span dir="ltr" className="font-mono font-bold text-[11px] text-blue-600 dark:text-blue-400 truncate">
                              #{idx + 1} · {item.submittalNumber}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span dir="ltr" className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                                R{item.rev}
                              </span>
                              <StatusBadge status={item.status} size="sm" codeOnly />
                            </div>
                          </div>
                          <p className="font-semibold text-slate-900 dark:text-white leading-snug">
                            {item.itemDescription}
                          </p>
                          {(pendingAge.isOverdue || (canAdminManage && isRejected)) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              {pendingAge.isOverdue && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                                  <Clock className="w-3 h-3" />
                                  معلق منذ {pendingAge.daysElapsed} يوم
                                </span>
                              )}
                              {canAdminManage && isRejected && (
                                isConverted ? (
                                  <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                    ✓ تم إنشاء مهمة
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenQuickTaskModal(selectedReport, item)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10.5px] font-bold cursor-pointer"
                                  >
                                    <ListPlus className="w-3 h-3" />
                                    <span>تحويل لمهمة</span>
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      <tr>
                        <th className="py-2 px-3 w-10 text-center">م</th>
                        <th className="py-2 px-3">البند (Item Description)</th>
                        <th className="py-2 px-3 w-48 text-left">رقم التقديم (Submittal No.)</th>
                        <th className="py-2 px-3 w-16 text-center">REV</th>
                        <th className="py-2 px-3 w-40 text-center">الموقف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {selectedReport.submittedWorks.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-3 text-center text-slate-400">
                            لا توجد تقديمات مسجلة لهذا اليوم
                          </td>
                        </tr>
                      ) : (
                        selectedReport.submittedWorks.map((item: SubmittalItem, idx: number) => {
                          const isHighlighted =
                            Boolean(highlightedSubmittalKey) &&
                            normalizeSubmittalNumberKey(item.submittalNumber) === highlightedSubmittalKey;
                          const pendingAge = getPendingSubmittalAgeInfo(
                            selectedReport.reportDate,
                            item.status,
                            DEFAULT_STALLED_DAYS_THRESHOLD
                          );
                          const logMatch = matchSubmittalInExcelLogIndex(
                            selectedReportLogIndex,
                            item.submittalNumber
                          );
                          const isRejected = item.status === 'C' || item.status === 'D';
                          const isConverted = convertedTaskItemIds.has(item.id);
                          return (
                            <tr
                              key={item.id}
                              className={
                                isHighlighted
                                  ? 'bg-violet-50/90 dark:bg-violet-950/50 ring-1 ring-inset ring-violet-400 dark:ring-violet-600'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              }
                            >
                              <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-3 font-medium">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{item.itemDescription}</span>
                                  {isHighlighted && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-200 text-violet-950 dark:bg-violet-800 dark:text-violet-100">
                                      البند المحدد
                                    </span>
                                  )}
                                  {logMatch && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70">
                                      باللوج: {logMatch.sheetName}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-3 font-submittal font-mono text-left text-blue-600 dark:text-blue-400">
                                {item.submittalNumber}
                              </td>
                              <td className="py-2 px-3 text-center font-mono">{item.rev}</td>
                              <td className="py-2 px-3 text-center">
                                <div className="inline-flex flex-col items-center gap-1">
                                  <StatusBadge status={item.status} size="sm" codeOnly />
                                  {pendingAge.isOverdue && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                                      <Clock className="w-3 h-3" />
                                      معلق منذ {pendingAge.daysElapsed} يوم
                                    </span>
                                  )}
                                  {canAdminManage && isRejected && (
                                    isConverted ? (
                                      <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                        ✓ تم إنشاء مهمة
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenQuickTaskModal(selectedReport, item)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10px] font-bold cursor-pointer transition-colors"
                                      >
                                        <ListPlus className="w-3 h-3" />
                                        <span>تحويل لمهمة</span>
                                      </button>
                                    )
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* TABLE 2: Received Works */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                    <span>الأعمال المستلمة (Received Works)</span>
                    <span className="text-xs font-mono bg-emerald-50 dark:bg-emerald-950 text-emerald-600 px-2 py-0.5 rounded-md">
                      {selectedReport.receivedWorks.length}
                    </span>
                  </h4>
                </div>

                {/* Mobile Cards for Received Works */}
                <div className="sm:hidden space-y-2">
                  {selectedReport.receivedWorks.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400 rounded-xl border border-slate-200 dark:border-slate-800">
                      لا توجد أعمال مستلمة مسجلة لهذا اليوم
                    </div>
                  ) : (
                    selectedReport.receivedWorks.map((item: SubmittalItem, idx: number) => {
                      const isHighlighted =
                        Boolean(highlightedSubmittalKey) &&
                        normalizeSubmittalNumberKey(item.submittalNumber) === highlightedSubmittalKey;
                      const pendingAge = getPendingSubmittalAgeInfo(
                        selectedReport.reportDate,
                        item.status,
                        DEFAULT_STALLED_DAYS_THRESHOLD
                      );
                      const isRejected = item.status === 'C' || item.status === 'D';
                      const isConverted = convertedTaskItemIds.has(item.id);
                      return (
                        <div
                          key={`mob-rec-${item.id}`}
                          className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                            isHighlighted
                              ? 'bg-emerald-50/90 dark:bg-emerald-950/50 border-emerald-400 dark:border-emerald-600'
                              : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span dir="ltr" className="font-mono font-bold text-[11px] text-emerald-600 dark:text-emerald-400 truncate">
                              #{idx + 1} · {item.submittalNumber}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span dir="ltr" className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                                R{item.rev}
                              </span>
                              <StatusBadge status={item.status} size="sm" codeOnly />
                            </div>
                          </div>
                          <p className="font-semibold text-slate-900 dark:text-white leading-snug">
                            {item.itemDescription}
                          </p>
                          {(pendingAge.isOverdue || (canAdminManage && isRejected)) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              {pendingAge.isOverdue && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                                  <Clock className="w-3 h-3" />
                                  معلق منذ {pendingAge.daysElapsed} يوم
                                </span>
                              )}
                              {canAdminManage && isRejected && (
                                isConverted ? (
                                  <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                    ✓ تم إنشاء مهمة
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenQuickTaskModal(selectedReport, item)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10.5px] font-bold cursor-pointer"
                                  >
                                    <ListPlus className="w-3 h-3" />
                                    <span>تحويل لمهمة</span>
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      <tr>
                        <th className="py-2 px-3 w-10 text-center">م</th>
                        <th className="py-2 px-3">البند (Item Description)</th>
                        <th className="py-2 px-3 w-48 text-left">رقم التقديم (Submittal No.)</th>
                        <th className="py-2 px-3 w-16 text-center">REV</th>
                        <th className="py-2 px-3 w-36 text-center">الموقف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {selectedReport.receivedWorks.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-3 text-center text-slate-400">
                            لا توجد أعمال مستلمة مسجلة لهذا اليوم
                          </td>
                        </tr>
                      ) : (
                        selectedReport.receivedWorks.map((item: SubmittalItem, idx: number) => {
                          const isHighlighted =
                            Boolean(highlightedSubmittalKey) &&
                            normalizeSubmittalNumberKey(item.submittalNumber) === highlightedSubmittalKey;
                          const pendingAge = getPendingSubmittalAgeInfo(
                            selectedReport.reportDate,
                            item.status,
                            DEFAULT_STALLED_DAYS_THRESHOLD
                          );
                          const logMatch = matchSubmittalInExcelLogIndex(
                            selectedReportLogIndex,
                            item.submittalNumber
                          );
                          const isRejected = item.status === 'C' || item.status === 'D';
                          const isConverted = convertedTaskItemIds.has(item.id);
                          return (
                            <tr
                              key={item.id}
                              className={
                                isHighlighted
                                  ? 'bg-emerald-50/90 dark:bg-emerald-950/50 ring-1 ring-inset ring-emerald-400 dark:ring-emerald-600'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              }
                            >
                              <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-3 font-medium">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{item.itemDescription}</span>
                                  {isHighlighted && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-200 text-emerald-950 dark:bg-emerald-800 dark:text-emerald-100">
                                      البند المحدد
                                    </span>
                                  )}
                                  {logMatch && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70">
                                      باللوج: {logMatch.sheetName}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-3 font-submittal font-mono text-left text-emerald-600 dark:text-emerald-400">
                                {item.submittalNumber}
                              </td>
                              <td className="py-2 px-3 text-center font-mono">{item.rev}</td>
                              <td className="py-2 px-3 text-center">
                                <div className="inline-flex flex-col items-center gap-1">
                                  <StatusBadge status={item.status} size="sm" codeOnly />
                                  {pendingAge.isOverdue && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                                      <Clock className="w-3 h-3" />
                                      معلق منذ {pendingAge.daysElapsed} يوم
                                    </span>
                                  )}
                                  {canAdminManage && isRejected && (
                                    isConverted ? (
                                      <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                        ✓ تم إنشاء مهمة
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenQuickTaskModal(selectedReport, item)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10px] font-bold cursor-pointer transition-colors"
                                      >
                                        <ListPlus className="w-3 h-3" />
                                        <span>تحويل لمهمة</span>
                                      </button>
                                    )
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Notes & Attachments */}
              {selectedReport.notes && (
                <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                  <span className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    ملاحظات مهندس الموقع:
                  </span>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {selectedReport.notes}
                  </p>
                </div>
              )}

              <ReportAttachmentList
                reportId={selectedReport.id}
                attachments={selectedReport.attachments}
              />

              {/* Admin Feedback Box */}
              {canAdminManage ? (
                <div className="p-4 bg-slate-50 dark:bg-[#1A1E26] border border-slate-200 dark:border-[#F5B301]/30 rounded-2xl space-y-3">
                  <label className="block text-xs font-bold text-slate-900 dark:text-[#F1F5F9]">
                    إضافة ملاحظات وتوجيهات إدارة مراقبة الوثائق (DC Feedback)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={adminFeedbackInput}
                    onChange={(e) => setAdminFeedbackInput(e.target.value)}
                    placeholder="اكتب التوجيهات أو الملاحظات التي ستظهر لمهندس الموقع..."
                    className="w-full p-2.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                  />

                  {feedbackErrorMsg && (
                    <div className="text-xs text-red-600 dark:text-red-400 font-bold">
                      {feedbackErrorMsg}
                    </div>
                  )}

                  {savedFeedbackMsg && (
                    <div className="text-xs text-emerald-600 font-bold flex items-center gap-1">
                      <Check className="w-4 h-4" />
                      <span>تم حفظ الملاحظات وتحديث حالة التقرير بنجاح</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      disabled={isSavingFeedback}
                      onClick={() => handleSaveFeedback('reviewed')}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>اعتماد التقرير (Reviewed)</span>
                    </button>
                    <button
                      disabled={isSavingFeedback}
                      onClick={() => handleSaveFeedback('needs_revision')}
                      className="px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-60"
                    >
                      <Clock className="w-4 h-4" />
                      <span>طلب تعديل من الموقع</span>
                    </button>
                  </div>
                </div>
              ) : (
                selectedReport.adminFeedback && (
                  <div className="p-4 bg-slate-50 dark:bg-[#1A1E26] border border-slate-200 dark:border-[#F5B301]/30 rounded-2xl space-y-1.5">
                    <span className="block text-xs font-bold text-slate-900 dark:text-[#F1F5F9]">
                      ملاحظات وتوجيهات إدارة مراقبة الوثائق (DC Feedback)
                    </span>
                    <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">
                      {selectedReport.adminFeedback}
                    </p>
                  </div>
                )
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {allowPdfExport && (
                  <button
                    type="button"
                    disabled={exportingSinglePdfId === selectedReport.id}
                    onClick={() => handleExportSingleReportPdf(selectedReport, 'download')}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    {exportingSinglePdfId === selectedReport.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileDown className="w-4 h-4" />
                    )}
                    <span>تصدير إلى PDF</span>
                  </button>
                )}
                {canEditReport(selectedReport) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedReport;
                      setSelectedReport(null);
                      setEditingReport(target);
                    }}
                    className="px-3.5 py-2 bg-transparent hover:bg-slate-100 text-slate-700 hover:text-slate-900 dark:text-[#A3A6B0] dark:hover:bg-[#1E232E] dark:hover:text-[#F1F5F9] border border-transparent rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Pencil className="w-4 h-4 text-slate-500 dark:text-[#9AA6B8]" />
                    <span>تعديل التقرير</span>
                  </button>
                )}
                {canAdminManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteErrorMsg(null);
                      setDeletingReport(selectedReport);
                    }}
                    className="px-3.5 py-2 bg-transparent hover:bg-rose-500/10 text-slate-700 hover:text-rose-700 dark:text-[#A3A6B0] dark:hover:bg-rose-500/15 dark:hover:text-rose-300 border border-transparent rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                    <span>حذف التقرير</span>
                  </button>
                )}
              </div>
              <button
                onClick={() => setSelectedReport(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer transition-colors"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          PDF EXPORT MODAL (DAILY / MONTHLY / CUSTOM RANGE)
          ========================================================================= */}
      {isPdfModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-xl rounded-t-3xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[92dvh] overflow-y-auto sm:my-auto space-y-4 pb-safe">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900 flex items-center justify-center">
                  <FileDown className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 dark:text-white text-base">
                    تصدير تقارير الأعمال إلى PDF
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    استخراج تقارير يومية أو شهرية منسقة وجاهزة للطباعة والمشاركة
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPdfModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {pdfError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-xl text-rose-700 dark:text-rose-300 text-xs font-bold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{pdfError}</span>
              </div>
            )}

            {/* Period Mode Selector */}
            <div className="space-y-1.5 text-xs">
              <label className="block font-bold text-slate-700 dark:text-slate-200">
                نوع التقرير المطلوب
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'daily', label: 'تقرير يومي', sub: 'يوم محدد' },
                    { id: 'monthly', label: 'تقرير شهري', sub: 'ملخص شهر كامل' },
                    { id: 'range', label: 'فترة مخصصة', sub: 'من تاريخ إلى تاريخ' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setPdfMode(opt.id);
                      setPdfError(null);
                    }}
                    className={`p-2.5 rounded-xl border text-right cursor-pointer transition-colors ${
                      pdfMode === opt.id
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-rose-400'
                    }`}
                  >
                    <div className="font-bold text-xs">{opt.label}</div>
                    <div
                      className={`text-[10px] mt-0.5 ${
                        pdfMode === opt.id ? 'text-rose-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {opt.sub}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Period Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {pdfMode === 'daily' && (
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                    تاريخ التقرير اليومي
                  </label>
                  <input
                    type="date"
                    value={pdfDate}
                    onChange={(e) => setPdfDate(e.target.value)}
                    className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono font-bold dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              )}

              {pdfMode === 'monthly' && (
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                    الشهر والسنة
                  </label>
                  <input
                    type="month"
                    value={pdfMonth}
                    onChange={(e) => setPdfMonth(e.target.value)}
                    className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono font-bold dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>
              )}

              {pdfMode === 'range' && (
                <>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                      من تاريخ
                    </label>
                    <input
                      type="date"
                      value={pdfFromDate}
                      onChange={(e) => setPdfFromDate(e.target.value)}
                      className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono font-bold dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                      إلى تاريخ
                    </label>
                    <input
                      type="date"
                      value={pdfToDate}
                      onChange={(e) => setPdfToDate(e.target.value)}
                      className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-mono font-bold dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
                    />
                  </div>
                </>
              )}

              <div className={pdfMode === 'range' ? 'sm:col-span-2' : ''}>
                <label className="block font-bold text-slate-700 dark:text-slate-200 mb-1">
                  نطاق المشروع
                </label>
                <select
                  value={pdfProjectId}
                  onChange={(e) => setPdfProjectId(e.target.value)}
                  className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl font-bold dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
                >
                  <option value="all">كافة المشاريع ({projects.length})</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Work Direction Selector: Both / Submitted Only / Received Only */}
            <div className="space-y-1.5 text-xs">
              <label className="block font-bold text-slate-700 dark:text-slate-200">
                نطاق الأعمال بالتقرير
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'both', label: 'الكل', sub: 'مقدمة ومستلمة' },
                    { id: 'submitted', label: 'الأعمال المقدمة', sub: 'Submitted فقط' },
                    { id: 'received', label: 'الأعمال المستلمة', sub: 'Received فقط' }
                  ] as const
                ).map((opt) => {
                  const isActive = pdfWorkDirection === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setPdfWorkDirection(opt.id);
                        setPdfError(null);
                      }}
                      className={`p-2 rounded-xl border text-right cursor-pointer transition-colors ${
                        isActive
                          ? opt.id === 'submitted'
                            ? 'bg-[#F5B301] text-[#0B0D11] border-[#F5B301]'
                            : opt.id === 'received'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                          : 'bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                      }`}
                    >
                      <div className="font-bold text-xs">{opt.label}</div>
                      <div
                        className={`text-[10px] mt-0.5 ${
                          isActive
                            ? opt.id === 'both'
                              ? 'text-slate-300 dark:text-slate-600'
                              : 'text-white/85'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {opt.sub}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Activity Type Filter: IR / SD / MIR / MOS / RFI / TS / CPR ... */}
            {(() => {
              const allPdfCodes = [
                ...ACTIVITY_TYPE_DEFINITIONS.map((d) => d.code),
                ...((pdfActivityTypeItemCounts.get('OTHER') || 0) > 0 ? ['OTHER' as const] : [])
              ];
              const allPdfSelected =
                allPdfCodes.length > 0 && allPdfCodes.every((c) => pdfActivityTypes.includes(c));
              const handleToggleAllPdfTypes = () => {
                setPdfActivityTypes(allPdfSelected ? [] : allPdfCodes);
                setPdfError(null);
              };
              return (
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-slate-700 dark:text-slate-200">
                      فلتر نوع الأعمال (IR / SD / MIR ...)
                    </label>
                    <button
                      type="button"
                      onClick={handleToggleAllPdfTypes}
                      className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      {allPdfSelected ? 'إلغاء الكل' : 'تحديد الكل'}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleToggleAllPdfTypes}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors whitespace-nowrap ${
                        pdfActivityTypes.length === 0 || allPdfSelected
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-rose-400'
                      }`}
                    >
                      {allPdfSelected ? 'إلغاء الكل' : 'تحديد الكل'}
                    </button>
                {ACTIVITY_TYPE_DEFINITIONS.map((def) => {
                  const isSelected = pdfActivityTypes.includes(def.code);
                  const count = pdfActivityTypeItemCounts.get(def.code) || 0;
                  return (
                    <button
                      key={def.code}
                      type="button"
                      onClick={() => togglePdfActivityType(def.code)}
                      title={def.labelAr}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                        isSelected
                          ? 'bg-rose-600 text-white border-rose-600'
                          : count > 0
                            ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-rose-400'
                            : 'bg-slate-50/70 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <span className="font-mono">{def.shortLabel}</span>
                      <span
                        className={`font-mono tabular-nums text-[10px] ${
                          isSelected
                            ? 'text-rose-100'
                            : count > 0
                              ? 'text-slate-500 dark:text-slate-400'
                              : 'text-slate-400 dark:text-slate-600'
                        }`}
                      >
                        ({count})
                      </span>
                    </button>
                  );
                })}
                {(pdfActivityTypeItemCounts.get('OTHER') || 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => togglePdfActivityType('OTHER')}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                      pdfActivityTypes.includes('OTHER')
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-rose-400'
                    }`}
                  >
                    <span>أخرى</span>
                    <span
                      className={`font-mono tabular-nums text-[10px] ${
                        pdfActivityTypes.includes('OTHER')
                          ? 'text-rose-100'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      ({pdfActivityTypeItemCounts.get('OTHER') || 0})
                    </span>
                  </button>
                )}
                </div>
              </div>
              );
            })()}

            {/* Live Match Summary Box */}
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  ملخص المحتوى الذي سيتم استخراجه:
                </span>
                <span
                  className={`font-mono font-extrabold tabular-nums ${
                    pdfStatsPreview.reportsCount > 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {pdfStatsPreview.reportsCount} تقرير مطابق
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-[11px] font-mono tabular-nums">
                <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-slate-500 dark:text-slate-400 font-sans">المشاريع</div>
                  <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                    {pdfStatsPreview.projectsCount}
                  </div>
                </div>
                <div
                  className={`p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 ${
                    pdfWorkDirection === 'received' ? 'opacity-45' : ''
                  }`}
                >
                  <div className="text-slate-500 dark:text-slate-400 font-sans">الأعمال المقدمة</div>
                  <div className="text-sm font-extrabold text-blue-600 dark:text-blue-400 mt-0.5">
                    {pdfWorkDirection === 'received' ? '—' : pdfStatsPreview.submitted}
                  </div>
                </div>
                <div
                  className={`p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 ${
                    pdfWorkDirection === 'submitted' ? 'opacity-45' : ''
                  }`}
                >
                  <div className="text-slate-500 dark:text-slate-400 font-sans">الأعمال المستلمة</div>
                  <div className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {pdfWorkDirection === 'submitted' ? '—' : pdfStatsPreview.received}
                  </div>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={isGeneratingPdf || pdfStatsPreview.reportsCount === 0}
                onClick={() => handleRunBatchPdfExport('download')}
                className="flex-1 min-h-[44px] px-4 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {isGeneratingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileDown className="w-4 h-4" />
                )}
                <span>{isGeneratingPdf ? 'جاري إنشاء ملف PDF...' : 'تحميل ملف PDF'}</span>
              </button>

              <button
                type="button"
                disabled={isGeneratingPdf || pdfStatsPreview.reportsCount === 0}
                onClick={() => handleRunBatchPdfExport('share')}
                className="min-h-[44px] px-3.5 py-2.5 bg-slate-900 text-white border border-[#F5B301]/70 hover:bg-[#F5B301] hover:text-[#0B0D11] dark:bg-[#1A1E26] dark:text-[#F1F5F9] dark:border-[#F5B301]/55 dark:hover:bg-[#F5B301] dark:hover:text-[#0B0D11] disabled:opacity-50 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Share2 className="w-4 h-4" />
                <span>مشاركة</span>
              </button>

              <button
                type="button"
                disabled={isGeneratingPdf || pdfStatsPreview.reportsCount === 0}
                onClick={() => handleRunBatchPdfExport('print')}
                className="min-h-[44px] px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {editingReport && canEditReport(editingReport) && (
        <EditDailyReportModal
          report={editingReport}
          currentUser={currentUser}
          projects={projects}
          reports={reports}
          onClose={() => setEditingReport(null)}
          onSaved={(updatedTitle) => {
            setEditingReport(null);
            setEditSuccessMsg(`تم تعديل وحفظ التقرير اليومي (${updatedTitle}) بنجاح.`);
            setTimeout(() => setEditSuccessMsg(null), 4000);
          }}
        />
      )}

      {/* Quick C/D Rejected Item -> Follow-up Task Modal */}
      {canAdminManage && selectedReport && taskModalDraft && (
        <div
          className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
          onClick={() => !isCreatingQuickTask && setTaskModalDraft(null)}
        >
          <form
            onSubmit={handleConfirmQuickTask}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 w-full max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[92dvh] overflow-y-auto p-4 sm:p-5 space-y-4 sm:my-auto pb-safe"
            dir="rtl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 flex items-center justify-center">
                  <ListPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    تحويل بند مرفوض إلى مهمة متابعة
                  </h3>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400" dir="ltr">
                    {taskModalDraft.submittalNumber} • REV {taskModalDraft.rev} • {taskModalDraft.status}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isCreatingQuickTask}
                onClick={() => setTaskModalDraft(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {quickTaskError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold">
                {quickTaskError}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  عنوان المهمة
                </label>
                <input
                  type="text"
                  required
                  value={taskModalDraft.title}
                  onChange={(e) =>
                    setTaskModalDraft((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                  }
                  className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white font-semibold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    تعيين إلى
                  </label>
                  <select
                    value={taskModalDraft.assignedToUserId}
                    onChange={(e) =>
                      setTaskModalDraft((prev) =>
                        prev ? { ...prev, assignedToUserId: e.target.value } : prev
                      )
                    }
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
                  >
                    <option value="">غير محدد (عام للمشروع)</option>
                    {users
                      .filter((u) => u.status !== 'disabled')
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الموعد النهائي
                  </label>
                  <input
                    type="date"
                    required
                    value={taskModalDraft.deadline}
                    onChange={(e) =>
                      setTaskModalDraft((prev) =>
                        prev ? { ...prev, deadline: e.target.value } : prev
                      )
                    }
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  تفاصيل المهمة
                </label>
                <textarea
                  rows={3}
                  value={taskModalDraft.description}
                  onChange={(e) =>
                    setTaskModalDraft((prev) =>
                      prev ? { ...prev, description: e.target.value } : prev
                    )
                  }
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={isCreatingQuickTask}
                onClick={() => setTaskModalDraft(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isCreatingQuickTask}
                className="px-4 py-2 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:bg-[#F5B301] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
              >
                {isCreatingQuickTask ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ListPlus className="w-3.5 h-3.5" />
                )}
                <span>إنشاء مهمة المتابعة</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =========================================================================
          ADMIN-ONLY DELETE REPORT CONFIRMATION MODAL
          ========================================================================= */}
      {canAdminManage && deletingReport && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 sm:my-auto pb-safe">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-red-50 dark:bg-red-950/70 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  تأكيد حذف التقرير اليومي
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  هل أنت متأكد من حذف هذا التقرير نهائياً؟ سيتم حذف التقرير وكافة مرفقاته من قاعدة
                  البيانات ولا يمكن التراجع عن هذه العملية.
                </p>
              </div>
              <button
                type="button"
                disabled={isDeletingReport}
                onClick={() => {
                  setDeletingReport(null);
                  setDeleteErrorMsg(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">المشروع:</span>
                <strong className="text-slate-900 dark:text-white truncate">
                  {deletingReport.projectName}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">تاريخ التقرير:</span>
                <strong className="font-mono text-slate-900 dark:text-white">
                  {deletingReport.reportDate}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">المرسل:</span>
                <strong className="text-slate-900 dark:text-white">
                  {getReportIdentityAudit(deletingReport, users).currentName}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">البنود المسجلة:</span>
                <strong className="font-mono text-slate-900 dark:text-white">
                  {deletingReport.submittedWorks.length} تقديمات ·{' '}
                  {deletingReport.receivedWorks.length} استلامات
                </strong>
              </div>
            </div>

            {deleteErrorMsg && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs font-bold text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deleteErrorMsg}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isDeletingReport}
                onClick={() => {
                  setDeletingReport(null);
                  setDeleteErrorMsg(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer transition-colors disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isDeletingReport}
                onClick={handleConfirmDeleteReport}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
              >
                {isDeletingReport ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>{isDeletingReport ? 'جاري الحذف...' : 'تأكيد الحذف النهائي'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
