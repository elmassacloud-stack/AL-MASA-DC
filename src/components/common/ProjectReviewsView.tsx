import React, { useMemo, useState, useRef, useEffect } from 'react';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileText,
  FileSpreadsheet,
  Calendar,
  Plus,
  Search,
  Download,
  Printer,
  Edit3,
  Trash2,
  Upload,
  Eye,
  X,
  Loader2,
  AlertCircle,
  RotateCcw,
  Building2,
  Check,
  LayoutList,
  Table2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Paperclip,
  ArrowLeft,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Lock,
  ShieldCheck,
  FolderPlus,
  ClipboardCheck,
  Users
} from 'lucide-react';
import {
  Project,
  ProjectReviewExecutionStatus,
  ProjectReviewItem,
  ReportAttachment,
  ReviewOnlyProject,
  UserProfile
} from '../../types';
import { dataService } from '../../services/dataService';
import { isR2UploadAbortedError, R2UploadProgressMeta } from '../../services/r2Storage';
import { UploadProgressCard } from './UploadProgressCard';
import { MobileFilterDrawer } from './MobileFilterDrawer';
import {
  DORRAT_DEFAULT_REVIEW_TEMPLATE,
  buildDefaultReviewDocId
} from '../../services/data/projectReviews';
import {
  canAccessTab,
  canUserEdit,
  getAccessibleReviewProjects,
  isDorratAlKarazProject
} from '../../utils/accessControl';
import {
  prepareReportAttachmentFile,
  getReportAttachmentKind,
  formatFileSize,
  parseExcelPreviewFromBlobUrl,
  PreparedReportAttachment,
  ExcelPreviewSheet
} from '../../utils/pdfUtils';
import {
  EXECUTION_STATUS_LABELS,
  exportProjectReviewsToExcel,
  printExecutiveProjectReviewsReport
} from '../../utils/projectReviewsExport';
import { GlassKpiStage, GlassKpiCard } from './GlassKpiCards';
import { ReviewUsersAccessModal } from './ReviewUsersAccessModal';

interface ProjectReviewsViewProps {
  currentUser: UserProfile;
  projects: Project[];
  reviewProjects: ReviewOnlyProject[];
  reviewItems: ProjectReviewItem[];
  users?: UserProfile[];
  selectedProjectId?: string;
}

interface UnifiedReviewProject {
  id: string;
  name: string;
  code: string;
  description?: string;
  location?: string;
  clientName?: string;
  status: 'active' | 'completed';
  isReviewOnly: boolean;
  createdAt: string;
  updatedAt: string;
}

interface DisplayReviewRow {
  id: string;
  projectId: string;
  projectName: string;
  category: string;
  itemName: string;
  defaultKey?: string;
  isCustom: boolean;
  isSavedInDb: boolean;
  sortOrder: number;
  executionStatus: ProjectReviewExecutionStatus;
  autoExecutionStatus: ProjectReviewExecutionStatus;
  manualExecutionStatus?: ProjectReviewExecutionStatus;
  currentStatus: string;
  actionRequired: string;
  startDate: string;
  endDate: string;
  reportAttachment?: ReportAttachment;
  updatedByName?: string;
  updatedAt?: string;
}

const DEFAULT_CATEGORIES = [
  'اللوج',
  'الصبات',
  'حصر كميات المخزن',
  'موقف الحصر والكميات'
] as const;

const NEW_CATEGORY_SENTINEL = '__NEW_CATEGORY__';

const STATUS_OPTIONS: Array<{
  value: ProjectReviewExecutionStatus;
  label: string;
  dotClass: string;
  textClass: string;
  activeSurface: string;
}> = [
  {
    value: 'not_started',
    label: 'لم يبدأ',
    dotClass: 'bg-slate-400',
    textClass: 'text-slate-600 dark:text-slate-300',
    activeSurface: 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white'
  },
  {
    value: 'in_progress',
    label: 'جاري',
    dotClass: 'bg-blue-500',
    textClass: 'text-blue-700 dark:text-blue-300',
    activeSurface: 'bg-blue-50 dark:bg-blue-950/70 border-blue-400 dark:border-blue-600 text-blue-800 dark:text-blue-200'
  },
  {
    value: 'under_review',
    label: 'انتظار المراجعة',
    dotClass: 'bg-amber-500',
    textClass: 'text-amber-700 dark:text-amber-300',
    activeSurface: 'bg-amber-50 dark:bg-amber-950/70 border-amber-400 dark:border-amber-600 text-amber-800 dark:text-amber-200'
  },
  {
    value: 'completed',
    label: 'مكتمل',
    dotClass: 'bg-emerald-500',
    textClass: 'text-emerald-700 dark:text-emerald-300',
    activeSurface: 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-400 dark:border-emerald-600 text-emerald-800 dark:text-emerald-200'
  }
];

function getStatusMeta(status: ProjectReviewExecutionStatus) {
  return STATUS_OPTIONS.find((s) => s.value === status) || STATUS_OPTIONS[0];
}

function getTodayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysBetween(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00`).getTime();
  const b = new Date(`${toIso}T00:00:00`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

/**
 * Automatic date-driven status calculation:
 * - No dates, or today < startDate            => 'not_started' (لم يبدأ)
 * - startDate <= today <= endDate (inclusive)  => 'in_progress' (جاري)
 * - today > endDate (next day after endDate+)  => 'under_review' (انتظار المراجعة)
 */
function computeAutoStatusFromDates(
  startDate: string,
  endDate: string,
  todayIso: string
): ProjectReviewExecutionStatus {
  const start = startDate.trim();
  const end = endDate.trim();
  if (!start && !end) return 'not_started';
  if (start && todayIso < start) return 'not_started';
  if (end && todayIso > end) return 'under_review';
  return 'in_progress';
}

interface ScheduleHealth {
  isOverdue: boolean;
  isDueSoon: boolean;
  label: string;
  tone: 'rose' | 'amber' | 'emerald' | 'slate';
}

function computeScheduleHealth(
  row: Pick<DisplayReviewRow, 'startDate' | 'endDate' | 'executionStatus'> & {
    hasAttachment?: boolean;
  },
  todayIso: string
): ScheduleHealth {
  if (row.executionStatus === 'completed') {
    if (row.startDate && row.endDate) {
      const days = Math.max(1, diffDaysBetween(row.startDate, row.endDate) + 1);
      return { isOverdue: false, isDueSoon: false, label: `معتمد ومكتمل (${days} يوم)`, tone: 'emerald' };
    }
    return { isOverdue: false, isDueSoon: false, label: 'معتمد ومكتمل', tone: 'emerald' };
  }
  if (!row.startDate && !row.endDate) {
    return { isOverdue: false, isDueSoon: false, label: 'بدون جدول زمني', tone: 'slate' };
  }
  if (row.startDate && todayIso < row.startDate) {
    const untilStart = diffDaysBetween(todayIso, row.startDate);
    return {
      isOverdue: false,
      isDueSoon: false,
      label: untilStart === 1 ? 'يبدأ غداً' : `يبدأ خلال ${untilStart} أيام`,
      tone: 'slate'
    };
  }
  if (row.endDate) {
    const remaining = diffDaysBetween(todayIso, row.endDate);
    if (remaining < 0) {
      const passed = Math.abs(remaining);
      return {
        isOverdue: true,
        isDueSoon: false,
        label: row.hasAttachment
          ? `انتهت المدة (${passed === 1 ? 'منذ يوم' : `منذ ${passed} أيام`}) · بانتظار المراجعة`
          : `انتهت المدة (${passed === 1 ? 'منذ يوم' : `منذ ${passed} أيام`}) · بدون تقرير`,
        tone: row.hasAttachment ? 'amber' : 'rose'
      };
    }
    if (remaining === 0) {
      return { isOverdue: false, isDueSoon: true, label: 'آخر يوم للتنفيذ اليوم', tone: 'amber' };
    }
    if (remaining <= 3) {
      return {
        isOverdue: false,
        isDueSoon: true,
        label: remaining === 1 ? 'متبقي يوم واحد' : `متبقي ${remaining} أيام`,
        tone: 'amber'
      };
    }
    return {
      isOverdue: false,
      isDueSoon: false,
      label: `متبقي ${remaining} يوم`,
      tone: 'slate'
    };
  }
  return { isOverdue: false, isDueSoon: false, label: 'جاري التنفيذ', tone: 'slate' };
}

export const ProjectReviewsView: React.FC<ProjectReviewsViewProps> = ({
  currentUser,
  projects,
  reviewProjects,
  reviewItems,
  users = [],
  selectedProjectId
}) => {
  const canEdit = canUserEdit(currentUser);
  const isAdminEditor = currentUser.role === 'admin' && canEdit;
  const todayIso = useMemo(() => getTodayIsoLocal(), []);

  // Unified list of all registered app projects + Admin review-only projects,
  // filtered strictly through the user's independent review-project permissions.
  const accessibleProjects: UnifiedReviewProject[] = useMemo(() => {
    const combined: UnifiedReviewProject[] = [
      ...projects.map((p) => ({
        id: p.id,
        name: p.name,
        code: p.code,
        description: p.description,
        location: p.location,
        clientName: p.clientName,
        status: p.status,
        isReviewOnly: false,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt
      })),
      ...reviewProjects.map((p) => ({
        id: p.id,
        name: p.name,
        code: p.code,
        description: p.description,
        location: p.location,
        clientName: p.clientName,
        status: p.status,
        isReviewOnly: true,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt
      }))
    ];

    const permitted = getAccessibleReviewProjects(currentUser, combined);
    return permitted.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [projects, reviewProjects, currentUser]);

  // Selected project state (persisted per session, defaulting to Dorrat if available or first permitted project)
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    if (selectedProjectId && accessibleProjects.some((p) => p.id === selectedProjectId)) {
      return selectedProjectId;
    }
    const dorrat = accessibleProjects.find((p) => isDorratAlKarazProject(p));
    return dorrat?.id || accessibleProjects[0]?.id || null;
  });

  useEffect(() => {
    if (accessibleProjects.length === 0) {
      if (activeProjectId !== null) setActiveProjectId(null);
      return;
    }
    if (!activeProjectId || !accessibleProjects.some((p) => p.id === activeProjectId)) {
      const dorrat = accessibleProjects.find((p) => isDorratAlKarazProject(p));
      setActiveProjectId(dorrat?.id || accessibleProjects[0].id);
    }
  }, [accessibleProjects, activeProjectId]);

  const activeProject = useMemo(
    () => accessibleProjects.find((p) => p.id === activeProjectId) || null,
    [accessibleProjects, activeProjectId]
  );

  // Project Switcher filters & Admin review-only project modal state
  const [projectSearch, setProjectSearch] = useState('');
  const [projectTypeFilter, setProjectTypeFilter] = useState<'all' | 'app' | 'review_only'>('all');
  const [reviewProjModalMode, setReviewProjModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingReviewProj, setEditingReviewProj] = useState<UnifiedReviewProject | null>(null);
  const [rpName, setRpName] = useState('');
  const [rpCode, setRpCode] = useState('');
  const [rpClient, setRpClient] = useState('');
  const [rpLocation, setRpLocation] = useState('');
  const [rpDescription, setRpDescription] = useState('');
  const [rpStatus, setRpStatus] = useState<'active' | 'completed'>('active');
  const [rpSaving, setRpSaving] = useState(false);
  const [rpError, setRpError] = useState<string | null>(null);
  const [confirmDeleteReviewProj, setConfirmDeleteReviewProj] = useState<UnifiedReviewProject | null>(null);
  const [deletingReviewProj, setDeletingReviewProj] = useState(false);

  // In-tab site engineer permissions modal state (Admin only)
  const [usersModalOpen, setUsersModalOpen] = useState(false);
  const [usersModalMode, setUsersModalMode] = useState<'by_user' | 'by_project'>('by_user');
  const [usersModalProjectId, setUsersModalProjectId] = useState<string | null>(null);

  const openUsersAccessModal = (
    mode: 'by_user' | 'by_project',
    projectId?: string | null
  ) => {
    if (!isAdminEditor) return;
    setUsersModalMode(mode);
    setUsersModalProjectId(projectId ?? activeProject?.id ?? accessibleProjects[0]?.id ?? null);
    setUsersModalOpen(true);
  };

  // Site engineer (role === 'site') project access counters for Admin badges
  const siteUsersAccessStats = useMemo(() => {
    const byProject = new Map<string, number>();
    if (!isAdminEditor) {
      return { byProject, totalAuthorizedSiteUsers: 0, totalSiteUsers: 0 };
    }
    const activeSiteUsers = users.filter((u) => u.role === 'site' && u.status !== 'disabled');
    let totalAuthorizedSiteUsers = 0;

    for (const proj of accessibleProjects) {
      byProject.set(proj.id, 0);
    }

    for (const u of activeSiteUsers) {
      if (!canAccessTab(u, 'project-reviews')) continue;
      if (u.reviewAllProjects === true) {
        if (accessibleProjects.length > 0) totalAuthorizedSiteUsers += 1;
        for (const proj of accessibleProjects) {
          byProject.set(proj.id, (byProject.get(proj.id) || 0) + 1);
        }
      } else {
        const assignedSet = new Set(u.reviewAssignedProjects || []);
        let hasAny = false;
        for (const proj of accessibleProjects) {
          if (assignedSet.has(proj.id)) {
            hasAny = true;
            byProject.set(proj.id, (byProject.get(proj.id) || 0) + 1);
          }
        }
        if (hasAny) totalAuthorizedSiteUsers += 1;
      }
    }

    return {
      byProject,
      totalAuthorizedSiteUsers,
      totalSiteUsers: activeSiteUsers.length
    };
  }, [isAdminEditor, users, accessibleProjects]);

  // Live lightweight summary per accessible project (based on the 13 built-in rows + custom items)
  const projectSummaryMap = useMemo(() => {
    const byProject = new Map<string, ProjectReviewItem[]>();
    for (const item of reviewItems) {
      const list = byProject.get(item.projectId);
      if (list) list.push(item);
      else byProject.set(item.projectId, [item]);
    }

    const summary = new Map<
      string,
      { total: number; completed: number; underReview: number; attached: number; percent: number }
    >();

    for (const proj of accessibleProjects) {
      const savedList = byProject.get(proj.id) || [];
      const savedByDefaultKey = new Map<string, ProjectReviewItem>();
      const savedById = new Map<string, ProjectReviewItem>();
      const customItems: ProjectReviewItem[] = [];

      for (const item of savedList) {
        savedById.set(item.id, item);
        if (item.defaultKey) savedByDefaultKey.set(item.defaultKey, item);
        else customItems.push(item);
      }

      let completed = 0;
      let underReview = 0;
      let attached = 0;
      const total = DORRAT_DEFAULT_REVIEW_TEMPLATE.length + customItems.length;

      const tallyItem = (saved?: ProjectReviewItem) => {
        if (!saved) return;
        const autoStatus = computeAutoStatusFromDates(saved.startDate || '', saved.endDate || '', todayIso);
        const effStatus: ProjectReviewExecutionStatus =
          saved.executionStatus === 'not_started' ||
          saved.executionStatus === 'in_progress' ||
          saved.executionStatus === 'under_review' ||
          saved.executionStatus === 'completed'
            ? saved.executionStatus
            : autoStatus;
        if (effStatus === 'completed') completed += 1;
        else if (effStatus === 'under_review') underReview += 1;
        if (saved.reportAttachment) attached += 1;
      };

      for (const tpl of DORRAT_DEFAULT_REVIEW_TEMPLATE) {
        const deterministicId = buildDefaultReviewDocId(proj.id, tpl.defaultKey);
        const saved = savedByDefaultKey.get(tpl.defaultKey) || savedById.get(deterministicId);
        tallyItem(saved);
      }
      for (const custom of customItems) {
        tallyItem(custom);
      }

      const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
      summary.set(proj.id, { total, completed, underReview, attached, percent });
    }

    return summary;
  }, [accessibleProjects, reviewItems, todayIso]);

  const filteredSwitchProjects = useMemo(() => {
    const pq = prepareSmartSearchQuery(projectSearch);
    return accessibleProjects.filter((p) => {
      if (projectTypeFilter === 'app' && p.isReviewOnly) return false;
      if (projectTypeFilter === 'review_only' && !p.isReviewOnly) return false;
      if (!pq.norm) return true;
      return matchesSmartSearch(pq, [p.name, p.code, p.clientName]);
    });
  }, [accessibleProjects, projectSearch, projectTypeFilter]);

  const hasAnyReviewOnlyProjects = useMemo(
    () => accessibleProjects.some((p) => p.isReviewOnly),
    [accessibleProjects]
  );

  const openCreateReviewProjectModal = () => {
    if (!isAdminEditor) return;
    setEditingReviewProj(null);
    setRpName('');
    setRpCode('');
    setRpClient('');
    setRpLocation('');
    setRpDescription('');
    setRpStatus('active');
    setRpError(null);
    setReviewProjModalMode('create');
  };

  const openEditReviewProjectModal = (proj: UnifiedReviewProject) => {
    if (!isAdminEditor || !proj.isReviewOnly) return;
    setEditingReviewProj(proj);
    setRpName(proj.name);
    setRpCode(proj.code);
    setRpClient(proj.clientName || '');
    setRpLocation(proj.location || '');
    setRpDescription(proj.description || '');
    setRpStatus(proj.status);
    setRpError(null);
    setReviewProjModalMode('edit');
  };

  const handleSaveReviewProjectModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdminEditor) return;
    if (!rpName.trim()) {
      setRpError('يرجى إدخال اسم المشروع.');
      return;
    }
    setRpError(null);
    setRpSaving(true);
    try {
      if (reviewProjModalMode === 'create') {
        const created = await dataService.createReviewProject({
          name: rpName.trim(),
          code: rpCode.trim() || undefined,
          clientName: rpClient.trim() || undefined,
          location: rpLocation.trim() || undefined,
          description: rpDescription.trim() || undefined
        });
        setReviewProjModalMode(null);
        setActiveProjectId(created.id);
        setProjectTypeFilter('all');
        setProjectSearch('');
        showFeedback('success', `تمت إضافة مشروع المراجعة «${created.name}» بنجاح مع البنود الـ 13 الأساسية.`);
      } else if (reviewProjModalMode === 'edit' && editingReviewProj) {
        const updated = await dataService.updateReviewProject(editingReviewProj.id, {
          name: rpName.trim(),
          code: rpCode.trim() || editingReviewProj.code,
          clientName: rpClient.trim(),
          location: rpLocation.trim(),
          description: rpDescription.trim(),
          status: rpStatus
        });
        setReviewProjModalMode(null);
        setEditingReviewProj(null);
        showFeedback('success', `تم تحديث بيانات مشروع المراجعة «${updated.name}» بنجاح.`);
      }
    } catch (err) {
      setRpError(err instanceof Error ? err.message : 'تعذر حفظ بيانات المشروع.');
    } finally {
      setRpSaving(false);
    }
  };

  const handleConfirmDeleteReviewProject = async () => {
    if (!isAdminEditor || !confirmDeleteReviewProj) return;
    setDeletingReviewProj(true);
    try {
      const deletedName = confirmDeleteReviewProj.name;
      const deletedId = confirmDeleteReviewProj.id;
      await dataService.deleteReviewProject(deletedId);
      setConfirmDeleteReviewProj(null);
      if (activeProjectId === deletedId) {
        const next = accessibleProjects.find((p) => p.id !== deletedId);
        setActiveProjectId(next?.id || null);
      }
      showFeedback('success', `تم حذف مشروع المراجعة «${deletedName}» وكافة بنوده بنجاح.`);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'تعذر حذف مشروع المراجعة.');
    } finally {
      setDeletingReviewProj(false);
    }
  };

  // Workspace view mode & filters
  const [viewMode, setViewMode] = useState<'executive' | 'sheet'>('executive');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectReviewExecutionStatus | 'overdue'>('all');
  const [attachmentFilter, setAttachmentFilter] = useState<'all' | 'with' | 'without'>('all');
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(() => new Set());
  const [sortConfig, setSortConfig] = useState<{
    key: 'itemName' | 'status' | 'schedule' | 'attachment';
    dir: 'asc' | 'desc';
  } | null>(null);

  const toggleSort = (key: 'itemName' | 'status' | 'schedule' | 'attachment') => {
    setSortConfig((prev) => {
      if (!prev || prev.key !== key) return { key, dir: 'asc' };
      if (prev.dir === 'asc') return { key, dir: 'desc' };
      return null;
    });
  };

  // Inline quick actions state (status update & row drag-and-drop upload)
  const [quickUpdatingId, setQuickUpdatingId] = useState<string | null>(null);
  const [dragOverRowId, setDragOverRowId] = useState<string | null>(null);
  const [rowUploadingMap, setRowUploadingMap] = useState<Record<string, number>>({});

  // Status banner feedback
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Slide-over Inspector / Add Drawer state
  const [drawerMode, setDrawerMode] = useState<'edit' | 'add' | null>(null);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [formCategoryChoice, setFormCategoryChoice] = useState<string>(DEFAULT_CATEGORIES[0]);
  const [formCustomCategory, setFormCustomCategory] = useState<string>('');
  const [formItemName, setFormItemName] = useState<string>('');
  const [formExecStatusMode, setFormExecStatusMode] = useState<
    'auto' | ProjectReviewExecutionStatus
  >('auto');
  const [formCurrentStatus, setFormCurrentStatus] = useState<string>('');
  const [formActionRequired, setFormActionRequired] = useState<string>('');
  const [formStartDate, setFormStartDate] = useState<string>('');
  const [formEndDate, setFormEndDate] = useState<string>('');
  const [pendingFile, setPendingFile] = useState<PreparedReportAttachment | null>(null);
  const [removeExistingAttachment, setRemoveExistingAttachment] = useState<boolean>(false);
  const [drawerDragOver, setDrawerDragOver] = useState<boolean>(false);
  const [preparingFile, setPreparingFile] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadMeta, setUploadMeta] = useState<R2UploadProgressMeta | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  // Delete / Clear confirmation modal
  const [confirmDeleteRow, setConfirmDeleteRow] = useState<DisplayReviewRow | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  // Full Preview Modal (PDF & Excel)
  const [previewTarget, setPreviewTarget] = useState<{
    row: DisplayReviewRow;
    attachment: ReportAttachment;
    kind: 'pdf' | 'excel' | 'other';
  } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [excelSheets, setExcelSheets] = useState<ExcelPreviewSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState<number>(0);

  // Export state
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);

  const showFeedback = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  // Merge 13 default template rows with saved Firestore rows (zero writes on mount)
  const mergedRows: DisplayReviewRow[] = useMemo(() => {
    if (!activeProject) return [];
    const savedForProject = reviewItems.filter((item) => item.projectId === activeProject.id);
    const savedByDefaultKey = new Map<string, ProjectReviewItem>();
    const savedById = new Map<string, ProjectReviewItem>();
    const customItems: ProjectReviewItem[] = [];

    for (const item of savedForProject) {
      savedById.set(item.id, item);
      if (item.defaultKey) {
        savedByDefaultKey.set(item.defaultKey, item);
      } else {
        customItems.push(item);
      }
    }

    const extractManualStatus = (
      saved?: ProjectReviewItem
    ): ProjectReviewExecutionStatus | undefined => {
      if (!saved) return undefined;
      if (
        saved.executionStatus === 'not_started' ||
        saved.executionStatus === 'in_progress' ||
        saved.executionStatus === 'under_review' ||
        saved.executionStatus === 'completed'
      ) {
        return saved.executionStatus;
      }
      return undefined;
    };

    const builtInRows: DisplayReviewRow[] = DORRAT_DEFAULT_REVIEW_TEMPLATE.map((tpl) => {
      const deterministicId = buildDefaultReviewDocId(activeProject.id, tpl.defaultKey);
      const saved = savedByDefaultKey.get(tpl.defaultKey) || savedById.get(deterministicId);
      if (saved) {
        const startDate = saved.startDate || '';
        const endDate = saved.endDate || '';
        const autoStatus = computeAutoStatusFromDates(startDate, endDate, todayIso);
        const manualStatus = extractManualStatus(saved);
        return {
          id: saved.id,
          projectId: saved.projectId,
          projectName: activeProject.name,
          category: saved.category || tpl.category,
          itemName: saved.itemName || tpl.itemName,
          defaultKey: tpl.defaultKey,
          isCustom: false,
          isSavedInDb: true,
          sortOrder: typeof saved.sortOrder === 'number' ? saved.sortOrder : tpl.sortOrder,
          executionStatus: manualStatus ?? autoStatus,
          autoExecutionStatus: autoStatus,
          manualExecutionStatus: manualStatus,
          currentStatus: saved.currentStatus || '',
          actionRequired: saved.actionRequired || '',
          startDate,
          endDate,
          reportAttachment: saved.reportAttachment,
          updatedByName: saved.updatedByName,
          updatedAt: saved.updatedAt
        };
      }
      return {
        id: deterministicId,
        projectId: activeProject.id,
        projectName: activeProject.name,
        category: tpl.category,
        itemName: tpl.itemName,
        defaultKey: tpl.defaultKey,
        isCustom: false,
        isSavedInDb: false,
        sortOrder: tpl.sortOrder,
        executionStatus: 'not_started',
        autoExecutionStatus: 'not_started',
        manualExecutionStatus: undefined,
        currentStatus: '',
        actionRequired: '',
        startDate: '',
        endDate: ''
      };
    });

    const customRows: DisplayReviewRow[] = customItems
      .sort((a, b) => (a.sortOrder - b.sortOrder) || (a.createdAt || '').localeCompare(b.createdAt || ''))
      .map((saved) => {
        const startDate = saved.startDate || '';
        const endDate = saved.endDate || '';
        const autoStatus = computeAutoStatusFromDates(startDate, endDate, todayIso);
        const manualStatus = extractManualStatus(saved);
        return {
          id: saved.id,
          projectId: saved.projectId,
          projectName: activeProject.name,
          category: saved.category,
          itemName: saved.itemName,
          defaultKey: saved.defaultKey,
          isCustom: true,
          isSavedInDb: true,
          sortOrder: saved.sortOrder,
          executionStatus: manualStatus ?? autoStatus,
          autoExecutionStatus: autoStatus,
          manualExecutionStatus: manualStatus,
          currentStatus: saved.currentStatus || '',
          actionRequired: saved.actionRequired || '',
          startDate,
          endDate,
          reportAttachment: saved.reportAttachment,
          updatedByName: saved.updatedByName,
          updatedAt: saved.updatedAt
        };
      });

    return [...builtInRows, ...customRows];
  }, [activeProject, reviewItems, todayIso]);

  // All categories in stable order
  const allCategories = useMemo(() => {
    const ordered: string[] = [...DEFAULT_CATEGORIES];
    const seen = new Set<string>(ordered);
    for (const row of mergedRows) {
      if (row.category && !seen.has(row.category)) {
        seen.add(row.category);
        ordered.push(row.category);
      }
    }
    return ordered;
  }, [mergedRows]);

  // Per-category stats for the segmented category bar
  const categoryStatsMap = useMemo(() => {
    const map = new Map<
      string,
      { total: number; completed: number; active: number; attached: number; percent: number }
    >();
    for (const cat of allCategories) {
      const items = mergedRows.filter((r) => r.category === cat);
      const total = items.length;
      const completed = items.filter((r) => r.executionStatus === 'completed').length;
      const active = items.filter(
        (r) => r.executionStatus === 'in_progress' || r.executionStatus === 'under_review'
      ).length;
      const attached = items.filter((r) => Boolean(r.reportAttachment)).length;
      map.set(cat, {
        total,
        completed,
        active,
        attached,
        percent: total > 0 ? Math.round((completed / total) * 100) : 0
      });
    }
    return map;
  }, [allCategories, mergedRows]);

  // Global KPI stats
  const stats = useMemo(() => {
    const total = mergedRows.length;
    const completedCount = mergedRows.filter((r) => r.executionStatus === 'completed').length;
    const inProgressCount = mergedRows.filter((r) => r.executionStatus === 'in_progress').length;
    const underReviewRows = mergedRows.filter((r) => r.executionStatus === 'under_review');
    const underReviewCount = underReviewRows.length;
    const underReviewWithReport = underReviewRows.filter((r) => Boolean(r.reportAttachment)).length;
    const underReviewWithoutReport = underReviewCount - underReviewWithReport;
    const notStartedCount = mergedRows.filter((r) => r.executionStatus === 'not_started').length;
    const activeCount = inProgressCount + underReviewCount;
    const overdueCount = mergedRows.filter(
      (r) =>
        computeScheduleHealth(
          { ...r, hasAttachment: Boolean(r.reportAttachment) },
          todayIso
        ).isOverdue
    ).length;

    let pdfCount = 0;
    let excelCount = 0;
    mergedRows.forEach((r) => {
      if (!r.reportAttachment) return;
      const kind = getReportAttachmentKind(r.reportAttachment);
      if (kind === 'pdf') pdfCount += 1;
      else if (kind === 'excel') excelCount += 1;
    });
    const attachedTotal = pdfCount + excelCount;
    const completionPercent = total > 0 ? Math.round((completedCount / total) * 100) : 0;
    const underReviewPercent = total > 0 ? Math.round((underReviewCount / total) * 100) : 0;
    const inProgressPercent = total > 0 ? Math.round((inProgressCount / total) * 100) : 0;

    return {
      total,
      completedCount,
      inProgressCount,
      underReviewCount,
      underReviewWithReport,
      underReviewWithoutReport,
      notStartedCount,
      activeCount,
      overdueCount,
      attachedTotal,
      pdfCount,
      excelCount,
      completionPercent,
      underReviewPercent,
      inProgressPercent,
      categoriesCount: allCategories.length
    };
  }, [mergedRows, todayIso, allCategories.length]);

  // Filtered rows
  const filteredRows = useMemo(() => {
    const pq = prepareSmartSearchQuery(searchQuery);
    return mergedRows.filter((row) => {
      if (categoryFilter !== 'all' && row.category !== categoryFilter) return false;
      if (statusFilter === 'overdue') {
        if (!computeScheduleHealth(row, todayIso).isOverdue) return false;
      } else if (statusFilter !== 'all' && row.executionStatus !== statusFilter) {
        return false;
      }
      if (attachmentFilter === 'with' && !row.reportAttachment) return false;
      if (attachmentFilter === 'without' && row.reportAttachment) return false;
      if (pq.norm) {
        const matched = matchesSmartSearch(pq, [
          row.category,
          row.itemName,
          row.currentStatus,
          row.actionRequired,
          row.startDate,
          row.endDate,
          EXECUTION_STATUS_LABELS[row.executionStatus],
          row.reportAttachment?.name
        ]);
        if (!matched) return false;
      }
      return true;
    });
  }, [mergedRows, searchQuery, categoryFilter, statusFilter, attachmentFilter, todayIso]);

  // Group filtered rows by category (applying optional column sort within each category)
  const groupedSections = useMemo(() => {
    const map = new Map<string, DisplayReviewRow[]>();
    for (const cat of allCategories) map.set(cat, []);
    for (const row of filteredRows) {
      if (!map.has(row.category)) map.set(row.category, []);
      map.get(row.category)!.push(row);
    }

    const statusRank: Record<ProjectReviewExecutionStatus, number> = {
      under_review: 0,
      in_progress: 1,
      not_started: 2,
      completed: 3
    };

    const groups: Array<{ category: string; rows: DisplayReviewRow[] }> = [];
    map.forEach((rows, category) => {
      if (rows.length > 0) {
        const sortedRows = sortConfig
          ? [...rows].sort((a, b) => {
              let cmp = 0;
              if (sortConfig.key === 'itemName') {
                cmp = a.itemName.localeCompare(b.itemName, 'ar');
              } else if (sortConfig.key === 'status') {
                cmp = statusRank[a.executionStatus] - statusRank[b.executionStatus];
              } else if (sortConfig.key === 'schedule') {
                const aKey = a.endDate || a.startDate || '9999-99-99';
                const bKey = b.endDate || b.startDate || '9999-99-99';
                cmp = aKey.localeCompare(bKey);
              } else if (sortConfig.key === 'attachment') {
                const aHas = a.reportAttachment ? 1 : 0;
                const bHas = b.reportAttachment ? 1 : 0;
                cmp = bHas - aHas;
              }
              return sortConfig.dir === 'asc' ? cmp : -cmp;
            })
          : rows;
        groups.push({ category, rows: sortedRows });
      }
    });
    return groups;
  }, [filteredRows, allCategories, sortConfig]);

  // Ordered flat list of visible rows for Inspector Prev/Next navigation
  const orderedVisibleRows = useMemo(
    () => groupedSections.flatMap((g) => g.rows),
    [groupedSections]
  );

  const editingRow = useMemo(
    () => (editingRowId ? mergedRows.find((r) => r.id === editingRowId) || null : null),
    [editingRowId, mergedRows]
  );

  const editingVisibleIndex = useMemo(
    () => (editingRowId ? orderedVisibleRows.findIndex((r) => r.id === editingRowId) : -1),
    [editingRowId, orderedVisibleRows]
  );

  // Close drawer on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewTarget) setPreviewTarget(null);
        else if (confirmDeleteRow && !deleting) setConfirmDeleteRow(null);
        else if (drawerMode && !saving && !preparingFile) {
          setDrawerMode(null);
          setEditingRowId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewTarget, confirmDeleteRow, deleting, drawerMode, saving, preparingFile]);

  const populateFormFromRow = (row: DisplayReviewRow) => {
    setEditingRowId(row.id);
    if (allCategories.includes(row.category)) {
      setFormCategoryChoice(row.category);
      setFormCustomCategory('');
    } else {
      setFormCategoryChoice(NEW_CATEGORY_SENTINEL);
      setFormCustomCategory(row.category);
    }
    setFormItemName(row.itemName);
    setFormExecStatusMode(row.manualExecutionStatus ?? 'auto');
    setFormCurrentStatus(row.currentStatus);
    setFormActionRequired(row.actionRequired);
    setFormStartDate(row.startDate);
    setFormEndDate(row.endDate);
    setPendingFile(null);
    setRemoveExistingAttachment(false);
    setFormError(null);
    setUploadProgress(0);
  };

  const openEditDrawer = (row: DisplayReviewRow, focusUpload = false) => {
    setDrawerMode('edit');
    populateFormFromRow(row);
    if (focusUpload) {
      window.setTimeout(() => fileInputRef.current?.click(), 140);
    }
  };

  const openAddDrawer = (presetCategory?: string) => {
    setDrawerMode('add');
    setEditingRowId(null);
    setFormCategoryChoice(
      presetCategory || (categoryFilter !== 'all' ? categoryFilter : DEFAULT_CATEGORIES[0])
    );
    setFormCustomCategory('');
    setFormItemName('');
    setFormExecStatusMode('auto');
    setFormCurrentStatus('');
    setFormActionRequired('');
    setFormStartDate('');
    setFormEndDate('');
    setPendingFile(null);
    setRemoveExistingAttachment(false);
    setFormError(null);
    setUploadProgress(0);
  };

  const closeDrawer = () => {
    if (saving || preparingFile) return;
    setDrawerMode(null);
    setEditingRowId(null);
    setPendingFile(null);
    setRemoveExistingAttachment(false);
    setFormError(null);
    setUploadProgress(0);
  };

  const navigateInspector = (delta: -1 | 1) => {
    if (saving || preparingFile || editingVisibleIndex < 0) return;
    const target = orderedVisibleRows[editingVisibleIndex + delta];
    if (target) {
      populateFormFromRow(target);
    }
  };

  // Admin-only inline status change / report approval without opening drawer
  const handleQuickStatusChange = async (
    row: DisplayReviewRow,
    nextMode: ProjectReviewExecutionStatus | 'auto'
  ) => {
    if (!activeProject || !isAdminEditor) return;
    const currentMode = row.manualExecutionStatus ?? 'auto';
    if (currentMode === nextMode) return;
    setQuickUpdatingId(row.id);
    try {
      await dataService.upsertProjectReviewItem({
        id: row.id,
        defaultKey: row.defaultKey,
        isCustom: row.isCustom,
        projectId: activeProject.id,
        projectName: activeProject.name,
        category: row.category,
        itemName: row.itemName,
        sortOrder: row.sortOrder,
        executionStatus: nextMode,
        currentStatus: row.currentStatus,
        actionRequired: row.actionRequired,
        startDate: row.startDate,
        endDate: row.endDate
      });

      const resolvedAfter =
        nextMode === 'auto' ? row.autoExecutionStatus : nextMode;
      if (previewTarget && previewTarget.row.id === row.id) {
        setPreviewTarget((prev) =>
          prev
            ? {
                ...prev,
                row: {
                  ...prev.row,
                  executionStatus: resolvedAfter,
                  manualExecutionStatus: nextMode === 'auto' ? undefined : nextMode
                }
              }
            : null
        );
      }

      const msg =
        nextMode === 'auto'
          ? `تمت إعادة حالة «${row.itemName}» للحساب التلقائي حسب التواريخ (${EXECUTION_STATUS_LABELS[row.autoExecutionStatus]}).`
          : nextMode === 'completed'
            ? `تم اعتماد بند «${row.itemName}» كمكتمل بعد المراجعة بنجاح.`
            : `تم تحديث حالة «${row.itemName}» إلى «${EXECUTION_STATUS_LABELS[nextMode]}».`;
      showFeedback('success', msg);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'تعذر تحديث الحالة.');
    } finally {
      setQuickUpdatingId(null);
    }
  };

  // Direct Drag & Drop report upload straight onto a row (never modifies executionStatus)
  const handleRowFileDrop = async (row: DisplayReviewRow, file: File) => {
    if (!activeProject || !canEdit) return;
    setRowUploadingMap((prev) => ({ ...prev, [row.id]: 12 }));
    try {
      const prepared = await prepareReportAttachmentFile(file);
      if (prepared.kind !== 'pdf' && prepared.kind !== 'excel') {
        showFeedback('error', 'يُسمح بإسقاط ملف PDF أو Excel (.xlsx / .xls) فقط.');
        return;
      }
      await dataService.upsertProjectReviewItem(
        {
          id: row.id,
          defaultKey: row.defaultKey,
          isCustom: row.isCustom,
          projectId: activeProject.id,
          projectName: activeProject.name,
          category: row.category,
          itemName: row.itemName,
          sortOrder: row.sortOrder,
          currentStatus: row.currentStatus,
          actionRequired: row.actionRequired,
          startDate: row.startDate,
          endDate: row.endDate,
          newReportFile: prepared
        },
        (pct) => setRowUploadingMap((prev) => ({ ...prev, [row.id]: pct }))
      );
      showFeedback('success', `تم إرفاق «${prepared.name}» ببند «${row.itemName}» بنجاح.`);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'تعذر رفع ملف التقرير.');
    } finally {
      setRowUploadingMap((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  };

  const prepareFileForDrawer = async (file: File) => {
    setFormError(null);
    setPreparingFile(true);
    try {
      const prepared = await prepareReportAttachmentFile(file);
      if (prepared.kind !== 'pdf' && prepared.kind !== 'excel') {
        setFormError('يُسمح بإرفاق ملف PDF أو Excel (.xlsx / .xls) فقط في عمود التقرير.');
        return;
      }
      setPendingFile(prepared);
      setRemoveExistingAttachment(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر قراءة الملف المحدد.');
    } finally {
      setPreparingFile(false);
    }
  };

  const handleSelectReportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await prepareFileForDrawer(file);
  };

  const handleSaveDrawer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !canEdit) return;

    const resolvedCategory =
      formCategoryChoice === NEW_CATEGORY_SENTINEL
        ? formCustomCategory.trim()
        : formCategoryChoice.trim();
    const resolvedItemName = formItemName.trim();

    if (!resolvedCategory) {
      setFormError('يرجى تحديد النوع أو كتابة اسم نوع جديد.');
      return;
    }
    if (!resolvedItemName) {
      setFormError('يرجى كتابة اسم البند.');
      return;
    }
    if (formStartDate && formEndDate && formEndDate < formStartDate) {
      setFormError('تاريخ الانتهاء لا يمكن أن يسبق تاريخ البداية.');
      return;
    }

    const abortController = new AbortController();
    uploadAbortRef.current = abortController;

    setFormError(null);
    setSaving(true);
    setUploadProgress(0);
    setUploadMeta(
      pendingFile
        ? { loadedBytes: 0, totalBytes: pendingFile.size, percent: 5 }
        : null
    );

    try {
      const isAdding = drawerMode === 'add';
      let computedSortOrder: number | undefined = editingRow?.sortOrder;
      if (isAdding) {
        const sameCategoryRows = mergedRows.filter((r) => r.category === resolvedCategory);
        if (sameCategoryRows.length > 0) {
          computedSortOrder = Math.max(...sameCategoryRows.map((r) => r.sortOrder)) + 1;
        } else {
          computedSortOrder = mergedRows.reduce((m, r) => Math.max(m, r.sortOrder), 400) + 100;
        }
      }

      const saved = await dataService.upsertProjectReviewItem(
        {
          id: isAdding ? undefined : editingRow?.id,
          defaultKey: isAdding ? undefined : editingRow?.defaultKey,
          isCustom: isAdding ? true : Boolean(editingRow?.isCustom),
          projectId: activeProject.id,
          projectName: activeProject.name,
          category: resolvedCategory,
          itemName: resolvedItemName,
          sortOrder: computedSortOrder,
          ...(isAdminEditor ? { executionStatus: formExecStatusMode } : {}),
          currentStatus: formCurrentStatus,
          actionRequired: formActionRequired,
          startDate: formStartDate,
          endDate: formEndDate,
          newReportFile: pendingFile || undefined,
          removeReportAttachment: removeExistingAttachment
        },
        (pct, meta) => {
          setUploadProgress(pct);
          if (meta) setUploadMeta(meta);
        },
        abortController.signal
      );

      setPendingFile(null);
      setRemoveExistingAttachment(false);
      if (isAdding) {
        setDrawerMode(null);
        setEditingRowId(null);
        showFeedback('success', `تمت إضافة البند «${resolvedItemName}» بنجاح.`);
      } else {
        setEditingRowId(saved.id);
        showFeedback('success', `تم حفظ تحديثات «${resolvedItemName}» بنجاح.`);
      }
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        setFormError('تم إلغاء رفع الملف.');
      } else {
        setFormError(err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ البيانات.');
      }
    } finally {
      uploadAbortRef.current = null;
      setSaving(false);
      setUploadProgress(0);
      setUploadMeta(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteRow || !canEdit) return;
    setDeleting(true);
    try {
      await dataService.deleteProjectReviewItem(confirmDeleteRow.id);
      const label = confirmDeleteRow.isCustom
        ? `تم حذف البند «${confirmDeleteRow.itemName}» بنجاح.`
        : `تم مسح بيانات ومرفق البند «${confirmDeleteRow.itemName}» وإعادته للحالة الفارغة.`;
      if (editingRowId === confirmDeleteRow.id) {
        setDrawerMode(null);
        setEditingRowId(null);
      }
      setConfirmDeleteRow(null);
      showFeedback('success', label);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'تعذر تنفيذ عملية الحذف.');
    } finally {
      setDeleting(false);
    }
  };

  const openReportPreview = async (row: DisplayReviewRow, attachment: ReportAttachment) => {
    const kind = getReportAttachmentKind(attachment);
    const normalizedKind: 'pdf' | 'excel' | 'other' =
      kind === 'pdf' ? 'pdf' : kind === 'excel' ? 'excel' : 'other';

    setPreviewTarget({ row, attachment, kind: normalizedKind });
    setPreviewUrl(null);
    setPreviewError(null);
    setExcelSheets([]);
    setActiveSheetIdx(0);
    setPreviewLoading(true);

    try {
      const blobUrl = await dataService.fetchProjectReviewReportUrl(row.id, attachment);
      setPreviewUrl(blobUrl);
      if (normalizedKind === 'excel') {
        const sheets = await parseExcelPreviewFromBlobUrl(blobUrl);
        setExcelSheets(sheets);
      }
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'تعذر تحميل ملف التقرير المرفق.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDirectDownload = async (row: DisplayReviewRow, attachment: ReportAttachment) => {
    try {
      const blobUrl = await dataService.fetchProjectReviewReportUrl(row.id, attachment);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = attachment.name || 'report';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'تعذر تحميل التقرير المرفق.');
    }
  };

  const handleExportExcel = async () => {
    if (!activeProject || groupedSections.length === 0) return;
    setExportingExcel(true);
    try {
      await exportProjectReviewsToExcel(activeProject, groupedSections);
      showFeedback('success', 'تم تصدير سجل المراجعة والتقارير إلى Excel بنجاح.');
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handlePrintPdf = () => {
    if (!activeProject || groupedSections.length === 0) return;
    printExecutiveProjectReviewsReport(activeProject, groupedSections, {
      total: stats.total,
      completed: stats.completedCount,
      completionPercent: stats.completionPercent,
      underReview: stats.underReviewCount,
      attached: stats.attachedTotal
    });
  };

  const toggleCategoryCollapse = (cat: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const totalVisibleRows = orderedVisibleRows.length;
  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    categoryFilter !== 'all' ||
    statusFilter !== 'all' ||
    attachmentFilter !== 'all';

  return (
    <div className="space-y-5" dir="rtl">
      {/* Status Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs sm:text-sm font-bold shadow-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            aria-label="إغلاق الرسالة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 0. Multi-Project Switcher Bar (App Projects + Admin Review-Only Projects) */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>المراجعة والتقارير — المشاريع المتاحة</span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-xs font-extrabold tabular-nums">
                {accessibleProjects.length}
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
              اختر المشروع لاستعراض ومتابعة البنود الـ 13 الأساسية والبنود المخصصة والتقارير المرفقة
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {accessibleProjects.length > 5 && (
              <div className="relative">
                <input
                  type="text"
                  value={projectSearch}
                  onChange={(e) => setProjectSearch(e.target.value)}
                  placeholder="بحث في المشاريع..."
                  className="h-9 w-44 sm:w-52 pr-8 pl-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
              </div>
            )}

            {hasAnyReviewOnlyProjects && (
              <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[11px] font-bold">
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'app', label: 'بالتطبيق' },
                    { id: 'review_only', label: 'خاصة بالمراجعة' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setProjectTypeFilter(opt.id)}
                    className={`px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                      projectTypeFilter === opt.id
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {isAdminEditor && (
              <>
                <button
                  type="button"
                  onClick={() => openUsersAccessModal('by_user', activeProject?.id)}
                  title="إدارة صلاحيات مهندسي الموقع داخل تبويب المراجعة والتقارير"
                  className="h-9 px-3.5 rounded-xl bg-teal-50 hover:bg-teal-100 dark:bg-teal-950/60 dark:hover:bg-teal-900/70 text-teal-800 dark:text-teal-200 border border-teal-200/90 dark:border-teal-800 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Users className="w-4 h-4 shrink-0 text-teal-700 dark:text-teal-300" />
                  <span>صلاحيات المستخدمين</span>
                  <span className="px-1.5 py-0.5 rounded-md bg-teal-600/15 dark:bg-teal-400/15 text-teal-900 dark:text-teal-200 font-mono text-[10.5px] font-extrabold tabular-nums">
                    {siteUsersAccessStats.totalAuthorizedSiteUsers}/{siteUsersAccessStats.totalSiteUsers}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={openCreateReviewProjectModal}
                  className="h-9 px-3.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FolderPlus className="w-4 h-4 shrink-0" />
                  <span>إضافة مشروع للمراجعة</span>
                </button>
              </>
            )}
          </div>
        </div>

        {accessibleProjects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-8 text-center space-y-2.5">
            <Building2 className="w-9 h-9 text-slate-400 mx-auto" />
            <h3 className="text-sm sm:text-base font-extrabold text-slate-800 dark:text-slate-100">
              {isAdminEditor
                ? 'لا توجد مشاريع مضافة حالياً'
                : 'لم يتم تخصيص مشاريع مراجعة لحسابك بعد'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {isAdminEditor
                ? 'يمكنك إضافة مشروع خاص بتبويب «المراجعة والتقارير» مباشرة دون أن يظهر في التبويبات الأخرى.'
                : 'يرجى التواصل مع مدير النظام لتخصيص المشاريع المصرح لك بمتابعتها داخل تبويب المراجعة والتقارير.'}
            </p>
            {isAdminEditor && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={openCreateReviewProjectModal}
                  className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>إضافة أول مشروع للمراجعة</span>
                </button>
              </div>
            )}
          </div>
        ) : filteredSwitchProjects.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 py-5 text-center text-xs font-bold text-slate-500 dark:text-slate-400">
            لا توجد مشاريع مطابقة للبحث الحالي.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-64 overflow-y-auto pl-0.5">
            {filteredSwitchProjects.map((proj) => {
              const isSelected = activeProject?.id === proj.id;
              const sum = projectSummaryMap.get(proj.id) || {
                total: DORRAT_DEFAULT_REVIEW_TEMPLATE.length,
                completed: 0,
                underReview: 0,
                attached: 0,
                percent: 0
              };

              return (
                <div
                  key={proj.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActiveProjectId(proj.id);
                    setSearchQuery('');
                    setCategoryFilter('all');
                    setStatusFilter('all');
                    setAttachmentFilter('all');
                    setDrawerMode(null);
                    setEditingRowId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveProjectId(proj.id);
                    }
                  }}
                  className={`group relative rounded-xl border px-3.5 py-2.5 text-right transition-all cursor-pointer select-none ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/80 dark:bg-blue-950/50 ring-2 ring-blue-600/20 shadow-xs'
                      : 'border-slate-200 dark:border-slate-700/90 bg-slate-50/50 dark:bg-slate-800/40 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-white dark:hover:bg-slate-800/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isSelected
                              ? 'bg-blue-600'
                              : proj.status === 'active'
                                ? 'bg-emerald-500'
                                : 'bg-slate-400'
                          }`}
                        />
                        <span
                          className={`text-xs font-extrabold truncate ${
                            isSelected
                              ? 'text-blue-900 dark:text-blue-100'
                              : 'text-slate-800 dark:text-slate-100'
                          }`}
                        >
                          {proj.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                        <span dir="ltr" className="font-mono truncate">
                          {proj.code}
                        </span>
                        {proj.isReviewOnly && (
                          <span className="px-1.5 py-0.2 rounded bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300 font-bold text-[9.5px] shrink-0">
                            مراجعة فقط
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {isAdminEditor && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openUsersAccessModal('by_project', proj.id);
                          }}
                          title="تخصيص مهندسي الموقع المصرح لهم بهذا المشروع"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-bold transition-colors cursor-pointer ${
                            (siteUsersAccessStats.byProject.get(proj.id) || 0) > 0
                              ? 'bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-200/80 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/70'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200/80 dark:border-slate-700 hover:text-teal-700 hover:border-teal-300 dark:hover:text-teal-300'
                          }`}
                        >
                          <Users className="w-3 h-3 shrink-0" />
                          <span className="font-mono tabular-nums">
                            {siteUsersAccessStats.byProject.get(proj.id) || 0}
                          </span>
                        </button>
                      )}
                      {isAdminEditor && proj.isReviewOnly && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditReviewProjectModal(proj);
                            }}
                            title="تعديل مشروع المراجعة"
                            className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-100/70 dark:hover:bg-blue-900/50 transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteReviewProj(proj);
                            }}
                            title="حذف مشروع المراجعة"
                            className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-100/70 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <span
                        className={`text-xs font-mono font-extrabold tabular-nums ${
                          sum.percent === 100
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isSelected
                              ? 'text-blue-700 dark:text-blue-300'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {sum.percent}%
                      </span>
                    </div>
                  </div>

                  {/* Mini Progress Bar + Status Counters */}
                  <div className="mt-2 space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-700/80 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          sum.percent === 100 ? 'bg-emerald-500' : 'bg-blue-600'
                        }`}
                        style={{ width: `${sum.percent}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        {sum.completed} / {sum.total} مكتمل
                      </span>
                      {sum.underReview > 0 ? (
                        <span className="text-amber-700 dark:text-amber-400 font-bold">
                          {sum.underReview} انتظار مراجعة
                        </span>
                      ) : (
                        <span>{sum.attached} تقرير مرفق</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {activeProject && (
        <>
          {/* 1. Interactive Crystal Glass KPI Stage */}
          <GlassKpiStage columns={4} ariaLabel="مؤشرات المراجعة والتقارير">
            <GlassKpiCard
              title="نسبة الإنجاز العام"
              value={stats.completionPercent}
              unit="%"
              note={`${stats.completedCount} مكتمل ومعتمد من ${stats.total} بند`}
              icon={<CheckCircle2 className="w-4 h-4" />}
              tint="emerald"
              isSelected={statusFilter === 'completed'}
              onClick={() =>
                setStatusFilter((prev) => (prev === 'completed' ? 'all' : 'completed'))
              }
            />
            <GlassKpiCard
              title="جاري التنفيذ"
              value={stats.inProgressCount}
              unit="بند"
              note={`${stats.notStartedCount} لم يبدأ بعد`}
              icon={<Clock className="w-4 h-4" />}
              tint="blue"
              isSelected={statusFilter === 'in_progress'}
              onClick={() =>
                setStatusFilter((prev) => (prev === 'in_progress' ? 'all' : 'in_progress'))
              }
            />
            <GlassKpiCard
              title="انتظار المراجعة"
              value={stats.underReviewCount}
              unit="بند"
              tintedNumber={stats.underReviewCount > 0}
              note={
                stats.underReviewCount > 0
                  ? `${stats.underReviewWithReport} بتقرير جاهز · ${stats.underReviewWithoutReport} بدون تقرير`
                  : 'لا توجد بنود بانتظار المراجعة'
              }
              icon={<AlertTriangle className="w-4 h-4" />}
              tint={stats.underReviewCount > 0 ? 'amber' : 'teal'}
              isSelected={statusFilter === 'under_review'}
              onClick={() =>
                setStatusFilter((prev) => (prev === 'under_review' ? 'all' : 'under_review'))
              }
            />
            <GlassKpiCard
              title="التقارير المرفقة"
              value={stats.attachedTotal}
              unit={`/ ${stats.total}`}
              isFraction
              note={`${stats.pdfCount} PDF · ${stats.excelCount} Excel`}
              icon={<FileSpreadsheet className="w-4 h-4" />}
              tint="teal"
              isSelected={attachmentFilter === 'with'}
              onClick={() =>
                setAttachmentFilter((prev) => (prev === 'with' ? 'all' : 'with'))
              }
            />
          </GlassKpiStage>

          {/* 2. Executive Audit Workspace Container */}
          <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
            {/* Top Executive Header */}
            <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-slate-200/80 dark:border-slate-800">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                      سجل متابعة البنود والموقف التنفيذي
                    </h2>
                    {activeProject.isReviewOnly && (
                      <span className="px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-[11px] font-bold">
                        مشروع خاص بالمراجعة والتقارير
                      </span>
                    )}
                  </div>
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-medium">
                    <span className="font-bold text-slate-700 dark:text-slate-200">
                      {activeProject.name}
                    </span>
                    {activeProject.code && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span dir="ltr" className="font-mono text-[11px]">
                          {activeProject.code}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{stats.total} بند في {stats.categoriesCount} أقسام</span>
                    {canEdit && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-blue-600 dark:text-blue-400">
                          يمكنك سحب ملف PDF أو Excel وإفلاته مباشرة على أي بند
                        </span>
                      </>
                    )}
                  </div>
                </div>

            {/* Action Cluster */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* View Mode Switcher */}
              <div
                role="tablist"
                aria-label="طريقة العرض"
                className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'executive'}
                  onClick={() => setViewMode('executive')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    viewMode === 'executive'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <LayoutList className="w-3.5 h-3.5" />
                  <span>العرض التنفيذي</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'sheet'}
                  onClick={() => setViewMode('sheet')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    viewMode === 'sheet'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  <span>الشيت الكلاسيكي</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handlePrintPdf}
                disabled={totalVisibleRows === 0}
                title="طباعة أو حفظ ملخص PDF تنفيذي"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">تقرير PDF</span>
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                disabled={exportingExcel || totalVisibleRows === 0}
                title="تصدير الجدول كاملاً إلى Excel بنفس التنسيق الرسمي"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors cursor-pointer"
              >
                {exportingExcel ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Excel</span>
              </button>

              {canEdit && (
                <button
                  type="button"
                  onClick={() => openAddDrawer()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs shadow-blue-600/20 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة بند</span>
                </button>
              )}
            </div>
          </div>

          {/* Slim Tri-Tone Overall Progress Bar */}
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
              <span>تقدّم المراجعة التنفيذية للمشروع</span>
              <span className="tabular-nums text-slate-700 dark:text-slate-200">
                {stats.completedCount} مكتمل · {stats.underReviewCount} انتظار المراجعة · {stats.inProgressCount} جاري · {stats.notStartedCount} لم يبدأ
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div
                className="h-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${stats.completionPercent}%` }}
                title={`مكتمل: ${stats.completionPercent}%`}
              />
              <div
                className="h-full bg-amber-500/90 transition-all duration-500"
                style={{ width: `${stats.underReviewPercent}%` }}
                title={`انتظار المراجعة: ${stats.underReviewPercent}%`}
              />
              <div
                className="h-full bg-blue-500/80 transition-all duration-500"
                style={{ width: `${stats.inProgressPercent}%` }}
                title={`جاري: ${stats.inProgressPercent}%`}
              />
            </div>
          </div>
        </div>

        {/* 3. Segmented Category Tabs Bar with Per-Category Completion */}
        <div className="px-4 sm:px-6 pt-3 pb-0 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
          <div className="flex items-stretch gap-1 overflow-x-auto no-scrollbar pb-0">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`relative px-3.5 py-2.5 text-xs font-extrabold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                categoryFilter === 'all'
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-2">
                <span>كل الأقسام</span>
                <span className="font-mono text-[11px] opacity-75">
                  {stats.completedCount}/{stats.total}
                </span>
              </div>
              <span
                className={`absolute bottom-0 right-0 left-0 h-0.5 rounded-full transition-opacity ${
                  categoryFilter === 'all' ? 'bg-blue-600 dark:bg-blue-400 opacity-100' : 'opacity-0'
                }`}
              />
            </button>

            {allCategories.map((cat) => {
              const cStat = categoryStatsMap.get(cat);
              const isSelected = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`relative px-3.5 py-2.5 text-xs font-extrabold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                    isSelected
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span>{cat}</span>
                    <span className="font-mono text-[11px] opacity-75">
                      {cStat?.completed ?? 0}/{cStat?.total ?? 0}
                    </span>
                  </div>
                  {/* Track + live mini progress indicator */}
                  <span
                    className={`absolute bottom-0 right-2 left-2 h-0.5 rounded-full overflow-hidden ${
                      isSelected ? 'bg-blue-600 dark:bg-blue-400' : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  >
                    {!isSelected && (cStat?.percent ?? 0) > 0 && (
                      <span
                        className="block h-full bg-emerald-500"
                        style={{ width: `${cStat?.percent ?? 0}%` }}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 4. Compact Search & Filter Bar */}
        <div className="px-3 sm:px-6 py-2.5 sm:py-3 border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
          <MobileFilterDrawer
            activeCount={
              (searchQuery.trim() ? 1 : 0) +
              (statusFilter !== 'all' ? 1 : 0) +
              (attachmentFilter !== 'all' ? 1 : 0)
            }
            label="تصفية وبحث بنود المراجعة"
            onReset={() => {
              setSearchQuery('');
              setCategoryFilter('all');
              setStatusFilter('all');
              setAttachmentFilter('all');
            }}
          >
            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث في البند، الموقف الحالي، الإجراء، أو اسم التقرير..."
                  className="w-full h-9 pr-9 pl-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:bg-white dark:focus:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(
                      e.target.value as 'all' | ProjectReviewExecutionStatus | 'overdue'
                    )
                  }
                  aria-label="تصفية حسب الحالة"
                  className="w-full sm:w-auto h-9 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                >
                  <option value="all">كل الحالات</option>
                  <option value="not_started">لم يبدأ</option>
                  <option value="in_progress">جاري</option>
                  <option value="under_review">انتظار المراجعة</option>
                  <option value="completed">مكتمل (معتمد)</option>
                  <option value="overdue">انتهت مدتها ({stats.overdueCount})</option>
                </select>

                <select
                  value={attachmentFilter}
                  onChange={(e) =>
                    setAttachmentFilter(e.target.value as 'all' | 'with' | 'without')
                  }
                  aria-label="تصفية حسب التقرير"
                  className="w-full sm:w-auto h-9 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                >
                  <option value="all">كل التقارير</option>
                  <option value="with">به تقرير مرفق</option>
                  <option value="without">بدون تقرير</option>
                </select>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setCategoryFilter('all');
                      setStatusFilter('all');
                      setAttachmentFilter('all');
                    }}
                    className="col-span-2 sm:col-span-1 h-9 px-3 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                  >
                    مسح الفلاتر
                  </button>
                )}
              </div>
            </div>
          </MobileFilterDrawer>
        </div>

        {/* 5. Empty Filter State */}
        {totalVisibleRows === 0 ? (
          <div className="p-12 text-center">
            <Search className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto mb-2.5" />
            <p className="text-sm font-extrabold text-slate-700 dark:text-slate-200">
              لا توجد بنود مطابقة للفلاتر الحالية
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              جرّب تغيير البحث أو إزالة الفلاتر لعرض جميع بنود سجل المراجعة.
            </p>
          </div>
        ) : viewMode === 'executive' ? (
          /* =================================================================
             EXECUTIVE WORKSPACE VIEW (Unified Column Header + Category Groups)
             ================================================================= */
          <div>
            {/* Unified High-Contrast Executive Royal-Blue Column Header Bar */}
            <div className="hidden lg:grid lg:grid-cols-12 gap-4 px-6 py-3.5 items-center bg-gradient-to-l from-[#1e3a8a] via-[#1d4ed8] to-[#1e40af] dark:from-[#1d4ed8] dark:via-[#1e40af] dark:to-[#1e3a8a] border-b border-blue-950/30 dark:border-blue-400/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
              {/* Col 1: البند */}
              <div className="col-span-2 flex items-center">
                <button
                  type="button"
                  onClick={() => toggleSort('itemName')}
                  className={`group inline-flex items-center gap-1.5 text-xs font-extrabold tracking-tight whitespace-nowrap transition-colors cursor-pointer ${
                    sortConfig?.key === 'itemName'
                      ? 'text-amber-300'
                      : 'text-white/95 hover:text-sky-200'
                  }`}
                >
                  <span>البند</span>
                  {sortConfig?.key === 'itemName' ? (
                    sortConfig.dir === 'asc' ? (
                      <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                    )
                  ) : (
                    <ArrowUpDown className="w-3 h-3 opacity-55 group-hover:opacity-100 transition-opacity shrink-0" />
                  )}
                </button>
              </div>

              {/* Col 2: الحالة التنفيذية */}
              <div className="col-span-2 relative flex items-center before:content-[''] before:absolute before:-right-2 before:top-1/2 before:-translate-y-1/2 before:h-3.5 before:w-px before:bg-white/25">
                <button
                  type="button"
                  onClick={() => toggleSort('status')}
                  className={`group inline-flex items-center gap-1.5 text-xs font-extrabold tracking-tight whitespace-nowrap transition-colors cursor-pointer ${
                    sortConfig?.key === 'status'
                      ? 'text-amber-300'
                      : 'text-white/95 hover:text-sky-200'
                  }`}
                >
                  <span>الحالة التنفيذية</span>
                  {sortConfig?.key === 'status' ? (
                    sortConfig.dir === 'asc' ? (
                      <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                    )
                  ) : (
                    <ArrowUpDown className="w-3 h-3 opacity-55 group-hover:opacity-100 transition-opacity shrink-0" />
                  )}
                </button>
              </div>

              {/* Col 3: الموقف الحالي والإجراء */}
              <div className="col-span-4 relative flex items-center before:content-[''] before:absolute before:-right-2 before:top-1/2 before:-translate-y-1/2 before:h-3.5 before:w-px before:bg-white/25">
                <span className="text-xs font-extrabold tracking-tight text-white/95 whitespace-nowrap">
                  الموقف الحالي والإجراء
                </span>
              </div>

              {/* Col 4: الجدول الزمني */}
              <div className="col-span-2 relative flex items-center before:content-[''] before:absolute before:-right-2 before:top-1/2 before:-translate-y-1/2 before:h-3.5 before:w-px before:bg-white/25">
                <button
                  type="button"
                  onClick={() => toggleSort('schedule')}
                  className={`group inline-flex items-center gap-1.5 text-xs font-extrabold tracking-tight whitespace-nowrap transition-colors cursor-pointer ${
                    sortConfig?.key === 'schedule'
                      ? 'text-amber-300'
                      : 'text-white/95 hover:text-sky-200'
                  }`}
                >
                  <span>الجدول الزمني</span>
                  {sortConfig?.key === 'schedule' ? (
                    sortConfig.dir === 'asc' ? (
                      <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                    )
                  ) : (
                    <ArrowUpDown className="w-3 h-3 opacity-55 group-hover:opacity-100 transition-opacity shrink-0" />
                  )}
                </button>
              </div>

              {/* Col 5: التقرير والإجراءات */}
              <div className="col-span-2 relative flex items-center justify-end before:content-[''] before:absolute before:-right-2 before:top-1/2 before:-translate-y-1/2 before:h-3.5 before:w-px before:bg-white/25">
                <button
                  type="button"
                  onClick={() => toggleSort('attachment')}
                  className={`group inline-flex items-center gap-1.5 text-xs font-extrabold tracking-tight whitespace-nowrap transition-colors cursor-pointer ${
                    sortConfig?.key === 'attachment'
                      ? 'text-amber-300'
                      : 'text-white/95 hover:text-sky-200'
                  }`}
                >
                  <span>التقرير والإجراءات</span>
                  {sortConfig?.key === 'attachment' ? (
                    sortConfig.dir === 'asc' ? (
                      <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                    )
                  ) : (
                    <ArrowUpDown className="w-3 h-3 opacity-55 group-hover:opacity-100 transition-opacity shrink-0" />
                  )}
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {groupedSections.map((group) => {
                const isCollapsed = collapsedCategories.has(group.category);
                const cStat = categoryStatsMap.get(group.category);
                const catCompleted = group.rows.filter(
                  (r) => r.executionStatus === 'completed'
                ).length;
                const catPercent =
                  group.rows.length > 0
                    ? Math.round((catCompleted / group.rows.length) * 100)
                    : 0;

                return (
                  <div key={group.category}>
                    {/* Category Section Header */}
                    <div className="px-4 sm:px-6 py-2.5 bg-gradient-to-l from-[#b2f5ea] via-[#ccf2f4] to-[#d9effc] dark:from-[#0f3d47] dark:via-[#113742] dark:to-[#0f2f3b] border-b border-teal-300 dark:border-teal-500/35 flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => toggleCategoryCollapse(group.category)}
                        aria-expanded={!isCollapsed}
                        className="flex items-center gap-2.5 text-right cursor-pointer group min-w-0"
                      >
                        <ChevronDown
                          className={`w-4 h-4 text-teal-800 dark:text-teal-300 transition-transform duration-200 shrink-0 ${
                            isCollapsed ? 'rotate-90' : 'rotate-0'
                          }`}
                        />
                        <h3 className="text-sm font-extrabold text-teal-950 dark:text-teal-50 group-hover:text-teal-700 dark:group-hover:text-teal-200 transition-colors">
                          {group.category}
                        </h3>
                        <span className="text-xs text-teal-900/85 dark:text-teal-200/85 font-semibold tabular-nums">
                          · {catCompleted} من {group.rows.length} مكتمل
                          {cStat && cStat.attached > 0 ? ` · ${cStat.attached} تقرير` : ''}
                        </span>
                      </button>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="hidden sm:flex items-center gap-2">
                          <div className="w-24 h-1.5 rounded-full bg-teal-900/15 dark:bg-teal-950/90 overflow-hidden">
                            <div
                              className="h-full bg-teal-700 dark:bg-emerald-400 transition-all duration-300"
                              style={{ width: `${catPercent}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono tabular-nums font-bold text-teal-900 dark:text-teal-200 w-8 text-left">
                            {catPercent}%
                          </span>
                        </div>

                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openAddDrawer(group.category)}
                            className="inline-flex items-center gap-1 text-[11px] font-extrabold text-teal-900 dark:text-teal-300 hover:text-blue-800 dark:hover:text-teal-100 hover:underline cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>إضافة بند</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Section Rows */}
                    {!isCollapsed && (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">

                      {group.rows.map((row, rowIdx) => {
                        const statusMeta = getStatusMeta(row.executionStatus);
                        const att = row.reportAttachment;
                        const attKind = att ? getReportAttachmentKind(att) : null;
                        const schedule = computeScheduleHealth(
                          { ...row, hasAttachment: Boolean(att) },
                          todayIso
                        );
                        const isBeingEdited = editingRowId === row.id && drawerMode === 'edit';
                        const isDraggingOver = dragOverRowId === row.id;
                        const rowUploadPct = rowUploadingMap[row.id];

                        return (
                          <div
                            key={row.id}
                            onDragOver={(e) => {
                              if (!canEdit) return;
                              e.preventDefault();
                              if (dragOverRowId !== row.id) setDragOverRowId(row.id);
                            }}
                            onDragLeave={(e) => {
                              if (
                                dragOverRowId === row.id &&
                                !e.currentTarget.contains(e.relatedTarget as Node | null)
                              ) {
                                setDragOverRowId(null);
                              }
                            }}
                            onDrop={(e) => {
                              if (!canEdit) return;
                              e.preventDefault();
                              setDragOverRowId(null);
                              const dropped = e.dataTransfer.files?.[0];
                              if (dropped) {
                                void handleRowFileDrop(row, dropped);
                              }
                            }}
                            className={`relative px-4 sm:px-6 py-3.5 transition-colors ${
                              isDraggingOver
                                ? 'bg-blue-50/90 dark:bg-blue-950/40 ring-2 ring-inset ring-blue-500'
                                : isBeingEdited
                                  ? 'bg-blue-50/50 dark:bg-blue-950/25'
                                  : 'bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/35'
                            }`}
                          >
                            {/* Drag-and-drop overlay indicator */}
                            {isDraggingOver && (
                              <div className="absolute inset-0 z-10 flex items-center justify-center bg-blue-600/10 dark:bg-blue-500/15 pointer-events-none">
                                <span className="px-4 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-extrabold shadow-md">
                                  أفلت ملف PDF أو Excel هنا لإرفاقه ببند «{row.itemName}»
                                </span>
                              </div>
                            )}

                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:gap-4 items-start lg:items-center">
                              {/* Col 1: Item Name & quiet metadata */}
                              <div className="lg:col-span-2 min-w-0">
                                <div className="flex items-start gap-2">
                                  <span className="font-mono text-[11px] font-bold text-slate-400 dark:text-slate-500 mt-0.5 shrink-0">
                                    {String(rowIdx + 1).padStart(2, '0')}
                                  </span>
                                  <div className="min-w-0">
                                    <button
                                      type="button"
                                      onClick={() => openEditDrawer(row)}
                                      className="text-right text-sm font-extrabold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer leading-snug"
                                    >
                                      {row.itemName}
                                    </button>
                                    {(row.isCustom || row.updatedByName) && (
                                      <div className="text-[10.5px] text-slate-400 dark:text-slate-500 mt-0.5 truncate">
                                        {row.isCustom ? 'بند مضاف' : ''}
                                        {row.isCustom && row.updatedByName ? ' · ' : ''}
                                        {row.updatedByName ? `تحديث: ${row.updatedByName}` : ''}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Col 2: Execution Status (Auto by dates · Editable ONLY by Admin) */}
                              <div className="lg:col-span-2 flex flex-col items-start gap-1.5">
                                {isAdminEditor ? (
                                  <>
                                    <div className="relative inline-flex items-center">
                                      <span
                                        className={`w-2 h-2 rounded-full absolute right-2.5 pointer-events-none ${statusMeta.dotClass}`}
                                      />
                                      <select
                                        value={row.manualExecutionStatus ?? 'auto'}
                                        disabled={quickUpdatingId === row.id}
                                        onChange={(e) =>
                                          void handleQuickStatusChange(
                                            row,
                                            e.target.value as ProjectReviewExecutionStatus | 'auto'
                                          )
                                        }
                                        aria-label={`حالة البند ${row.itemName}`}
                                        className={`h-8 pr-6 pl-2 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/70 text-[11.5px] font-bold cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${statusMeta.textClass}`}
                                      >
                                        <option value="auto">
                                          تلقائي ({EXECUTION_STATUS_LABELS[row.autoExecutionStatus]})
                                        </option>
                                        <option value="completed">مكتمل (معتمد)</option>
                                        <option value="under_review">انتظار المراجعة (يدوي)</option>
                                        <option value="in_progress">جاري (يدوي)</option>
                                        <option value="not_started">لم يبدأ (يدوي)</option>
                                      </select>
                                      {quickUpdatingId === row.id && (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 mr-1.5" />
                                      )}
                                    </div>
                                    {row.executionStatus !== 'completed' &&
                                      (row.executionStatus === 'under_review' || Boolean(att)) && (
                                        <button
                                          type="button"
                                          disabled={quickUpdatingId === row.id}
                                          onClick={() =>
                                            void handleQuickStatusChange(row, 'completed')
                                          }
                                          title={
                                            att
                                              ? 'اعتماد البند كمكتمل بعد التحقق من التقرير'
                                              : 'اعتماد البند كمكتمل (تنبيه: لا يوجد تقرير مرفق)'
                                          }
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-extrabold transition-colors cursor-pointer ${
                                            att
                                              ? 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                              : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                          }`}
                                        >
                                          <ShieldCheck className="w-3 h-3 shrink-0" />
                                          <span>اعتماد مكتمل</span>
                                        </button>
                                      )}
                                  </>
                                ) : (
                                  <div
                                    title="الحالة التنفيذية تُحسب تلقائياً من تاريخ البداية والنهاية، ويعتمدها مدير النظام كمكتمل فقط"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-xs font-bold select-none"
                                  >
                                    {row.executionStatus === 'completed' ? (
                                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                    ) : (
                                      <span className={`w-2 h-2 rounded-full shrink-0 ${statusMeta.dotClass}`} />
                                    )}
                                    <span className={statusMeta.textClass}>{statusMeta.label}</span>
                                    <Lock className="w-3 h-3 text-slate-400 dark:text-slate-500 mr-0.5 shrink-0" />
                                  </div>
                                )}
                              </div>

                              {/* Col 3: Current Status & Action Required (Spacious, Click-to-Inspect) */}
                              <div
                                onClick={() => openEditDrawer(row)}
                                className="lg:col-span-4 min-w-0 space-y-1 cursor-pointer group"
                                title="اضغط لفتح لوحة التفاصيل والتعديل"
                              >
                                {row.currentStatus || row.actionRequired ? (
                                  <>
                                    {row.currentStatus && (
                                      <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed line-clamp-2 group-hover:text-slate-950 dark:group-hover:text-white">
                                        <span className="text-slate-400 dark:text-slate-500 font-bold ml-1">
                                          الموقف:
                                        </span>
                                        {row.currentStatus}
                                      </p>
                                    )}
                                    {row.actionRequired && (
                                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                                        <span className="text-slate-400 dark:text-slate-500 font-bold ml-1">
                                          الإجراء:
                                        </span>
                                        {row.actionRequired}
                                      </p>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                                    {canEdit
                                      ? 'لم يُسجّل موقف أو إجراء بعد — اضغط للإضافة'
                                      : 'لا يوجد موقف مسجّل'}
                                  </span>
                                )}
                              </div>

                              {/* Col 4: Visual Schedule Timeline Range + Delay Alert */}
                              <div className="lg:col-span-2 min-w-0 space-y-1">
                                {row.startDate || row.endDate ? (
                                  <>
                                    <div
                                      dir="ltr"
                                      className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200"
                                    >
                                      <span>{row.startDate || '—'}</span>
                                      <ArrowLeft className="w-3 h-3 text-slate-400 rotate-180 shrink-0" />
                                      <span
                                        className={
                                          schedule.isOverdue
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : ''
                                        }
                                      >
                                        {row.endDate || '—'}
                                      </span>
                                    </div>
                                    <div
                                      className={`text-[11px] font-bold flex items-center gap-1 ${
                                        schedule.tone === 'rose'
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : schedule.tone === 'amber'
                                            ? 'text-amber-600 dark:text-amber-400'
                                            : schedule.tone === 'emerald'
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : 'text-slate-400 dark:text-slate-500'
                                      }`}
                                    >
                                      {schedule.isOverdue && (
                                        <AlertTriangle className="w-3 h-3 shrink-0" />
                                      )}
                                      <span>{schedule.label}</span>
                                    </div>
                                  </>
                                ) : (
                                  <span className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1">
                                    <Calendar className="w-3.5 h-3.5 opacity-60" />
                                    <span>غير محدد</span>
                                  </span>
                                )}
                              </div>

                              {/* Col 5: Report Attachment + Inspector Trigger */}
                              <div className="lg:col-span-2 flex items-center justify-between lg:justify-end gap-1.5 flex-wrap">
                                {typeof rowUploadPct === 'number' ? (
                                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span dir="ltr">{rowUploadPct}%</span>
                                  </div>
                                ) : att ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => openReportPreview(row, att)}
                                      title={`معاينة: ${att.name}`}
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                                        attKind === 'excel'
                                          ? 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                                          : 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/80'
                                      }`}
                                    >
                                      {attKind === 'excel' ? (
                                        <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                                      ) : (
                                        <FileText className="w-3.5 h-3.5 shrink-0" />
                                      )}
                                      <span>{attKind === 'excel' ? 'Excel' : 'PDF'}</span>
                                      <Eye className="w-3 h-3 opacity-75" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDirectDownload(row, att)}
                                      title="تحميل الملف"
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors cursor-pointer"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : canEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => openEditDrawer(row, true)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 text-slate-500 dark:text-slate-400 text-[11px] font-bold transition-colors cursor-pointer"
                                  >
                                    <Paperclip className="w-3 h-3" />
                                    <span>إرفاق</span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-slate-400">—</span>
                                )}

                                <button
                                  type="button"
                                  onClick={() => openEditDrawer(row)}
                                  title={canEdit ? 'فتح لوحة التعديل والتفاصيل' : 'عرض التفاصيل'}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                >
                                  {canEdit ? (
                                    <Edit3 className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronLeft className="w-4 h-4" />
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            </div>
          </div>
        ) : (
          /* =================================================================
             CLASSIC MERGED SHEET VIEW (Exact Excel Table Structure)
             ================================================================= */
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#1f3b6e] dark:bg-slate-800 text-white">
                  <th className="border border-slate-300/30 dark:border-slate-700 px-3 py-3 font-extrabold text-center w-[11%]">
                    المشروع
                  </th>
                  <th className="border border-slate-300/30 dark:border-slate-700 px-3 py-3 font-extrabold text-center w-[11%]">
                    النوع
                  </th>
                  <th className="border border-slate-300/30 dark:border-slate-700 px-3 py-3 font-extrabold text-center w-[12%]">
                    البند
                  </th>
                  <th className="border border-slate-300/30 dark:border-slate-700 px-2.5 py-3 font-extrabold text-center w-[9%]">
                    الحالة
                  </th>
                  <th className="border border-slate-300/30 dark:border-slate-700 px-3 py-3 font-extrabold text-center w-[18%]">
                    الموقف الحالي
                  </th>
                  <th className="border border-slate-300/30 dark:border-slate-700 px-3 py-3 font-extrabold text-center w-[16%]">
                    الإجراء
                  </th>
                  <th className="border border-slate-300/30 dark:border-slate-700 px-2 py-3 font-extrabold text-center w-[7%]">
                    تاريخ البداية
                  </th>
                  <th className="border border-slate-300/30 dark:border-slate-700 px-2 py-3 font-extrabold text-center w-[7%]">
                    تاريخ الانتهاء
                  </th>
                  <th className="border border-slate-300/30 dark:border-slate-700 px-2.5 py-3 font-extrabold text-center w-[9%]">
                    التقرير
                  </th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  let renderedProjectCell = false;
                  return groupedSections.flatMap((group) =>
                    group.rows.map((row, idxInGroup) => {
                      const showProj = !renderedProjectCell;
                      if (showProj) renderedProjectCell = true;
                      const showCat = idxInGroup === 0;
                      const att = row.reportAttachment;
                      const attKind = att ? getReportAttachmentKind(att) : null;
                      const stMeta = getStatusMeta(row.executionStatus);
                      const schedule = computeScheduleHealth(
                        { ...row, hasAttachment: Boolean(att) },
                        todayIso
                      );

                      return (
                        <tr
                          key={row.id}
                          onClick={() => openEditDrawer(row)}
                          className="bg-white dark:bg-slate-900 hover:bg-blue-50/40 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                        >
                          {showProj && (
                            <td
                              rowSpan={totalVisibleRows}
                              onClick={(e) => e.stopPropagation()}
                              className="border border-slate-200 dark:border-slate-700/80 px-3 py-4 text-center align-middle bg-slate-50/80 dark:bg-slate-900/90 font-extrabold text-slate-800 dark:text-slate-100 text-sm cursor-default"
                            >
                              {activeProject.name}
                            </td>
                          )}
                          {showCat && (
                            <td
                              rowSpan={group.rows.length}
                              onClick={(e) => e.stopPropagation()}
                              className="border border-slate-200 dark:border-slate-700/80 px-3 py-3 text-center align-middle bg-slate-50/60 dark:bg-slate-800/40 font-extrabold text-slate-800 dark:text-slate-100 cursor-default"
                            >
                              {group.category}
                            </td>
                          )}
                          <td className="border border-slate-200 dark:border-slate-700/80 px-3 py-2.5 text-center align-middle font-bold text-slate-900 dark:text-white">
                            {row.itemName}
                          </td>
                          <td className="border border-slate-200 dark:border-slate-700/80 px-2 py-2.5 text-center align-middle">
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${stMeta.textClass}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${stMeta.dotClass}`} />
                              <span>{stMeta.label}</span>
                            </span>
                          </td>
                          <td className="border border-slate-200 dark:border-slate-700/80 px-3 py-2.5 align-middle text-right whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                            {row.currentStatus || <span className="text-slate-300 dark:text-slate-600">—</span>}
                          </td>
                          <td className="border border-slate-200 dark:border-slate-700/80 px-3 py-2.5 align-middle text-right whitespace-pre-wrap text-slate-700 dark:text-slate-300">
                            {row.actionRequired || <span className="text-slate-300 dark:text-slate-600">—</span>}
                          </td>
                          <td className="border border-slate-200 dark:border-slate-700/80 px-2 py-2.5 text-center align-middle font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            <span dir="ltr">{row.startDate || '—'}</span>
                          </td>
                          <td
                            className={`border border-slate-200 dark:border-slate-700/80 px-2 py-2.5 text-center align-middle font-mono text-[11px] ${
                              schedule.isOverdue
                                ? 'text-rose-600 dark:text-rose-400 font-bold'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <span dir="ltr">{row.endDate || '—'}</span>
                          </td>
                          <td
                            className="border border-slate-200 dark:border-slate-700/80 px-2 py-2.5 text-center align-middle"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {att ? (
                              <button
                                type="button"
                                onClick={() => openReportPreview(row, att)}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                  attKind === 'excel'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                    : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                }`}
                              >
                                {attKind === 'excel' ? (
                                  <FileSpreadsheet className="w-3.5 h-3.5" />
                                ) : (
                                  <FileText className="w-3.5 h-3.5" />
                                )}
                                <span>{attKind === 'excel' ? 'Excel' : 'PDF'}</span>
                              </button>
                            ) : (
                              <span className="text-slate-300 dark:text-slate-600">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  );
                })()}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* =================================================================
          SLIDE-OVER INSPECTOR DRAWER (Edit Item / Add Custom Item)
          ================================================================= */}
      {drawerMode && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[1px]"
          onClick={closeDrawer}
        >
          <aside
            className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col animate-in slide-in-from-left duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header with Prev/Next Navigation */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-slate-400 dark:text-slate-500">
                  {drawerMode === 'add'
                    ? `${activeProject.name} · إضافة بند جديد`
                    : `${editingRow?.category || ''} · ${activeProject.name}`}
                </div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate mt-0.5">
                  {drawerMode === 'add' ? 'بند جديد في سجل المراجعة' : editingRow?.itemName || ''}
                </h3>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {drawerMode === 'edit' && editingVisibleIndex >= 0 && orderedVisibleRows.length > 1 && (
                  <div className="inline-flex items-center gap-0.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-0.5 ml-1">
                    <button
                      type="button"
                      disabled={editingVisibleIndex <= 0 || saving}
                      onClick={() => navigateInspector(-1)}
                      title="البند السابق"
                      aria-label="البند السابق"
                      className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <span className="px-1.5 font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {editingVisibleIndex + 1}/{orderedVisibleRows.length}
                    </span>
                    <button
                      type="button"
                      disabled={editingVisibleIndex >= orderedVisibleRows.length - 1 || saving}
                      onClick={() => navigateInspector(1)}
                      title="البند التالي"
                      aria-label="البند التالي"
                      className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={closeDrawer}
                  disabled={saving}
                  aria-label="إغلاق اللوحة"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Drawer Scrollable Form Body */}
            <form
              id="project-review-inspector-form"
              onSubmit={handleSaveDrawer}
              className="flex-1 overflow-y-auto p-5 space-y-5"
            >
              {formError && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Category & Item Name (for Add or Custom Item) */}
              {(drawerMode === 'add' || editingRow?.isCustom) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 mb-1.5">
                      النوع / القسم *
                    </label>
                    <select
                      value={formCategoryChoice}
                      disabled={!canEdit}
                      onChange={(e) => setFormCategoryChoice(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    >
                      {allCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                      <option value={NEW_CATEGORY_SENTINEL}>+ إضافة قسم جديد...</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 mb-1.5">
                      اسم البند *
                    </label>
                    <input
                      type="text"
                      value={formItemName}
                      disabled={!canEdit}
                      onChange={(e) => setFormItemName(e.target.value)}
                      maxLength={200}
                      placeholder="مثال: تقرير اختبارات التربة"
                      required
                      className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>

                  {formCategoryChoice === NEW_CATEGORY_SENTINEL && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 mb-1.5">
                        اسم القسم الجديد *
                      </label>
                      <input
                        type="text"
                        value={formCustomCategory}
                        disabled={!canEdit}
                        onChange={(e) => setFormCustomCategory(e.target.value)}
                        maxLength={120}
                        placeholder="مثال: الاختبارات المعملية"
                        required
                        className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Execution Status: Automatic from Dates & Admin-Only Approval */}
              {(() => {
                const liveAutoStatus = computeAutoStatusFromDates(
                  formStartDate,
                  formEndDate,
                  todayIso
                );
                const liveAutoMeta = getStatusMeta(liveAutoStatus);
                const hasAnyReport =
                  Boolean(pendingFile) ||
                  (Boolean(editingRow?.reportAttachment) && !removeExistingAttachment);
                const effectiveDisplayStatus: ProjectReviewExecutionStatus = isAdminEditor
                  ? formExecStatusMode === 'auto'
                    ? liveAutoStatus
                    : formExecStatusMode
                  : drawerMode === 'edit' && editingRow?.manualExecutionStatus
                    ? editingRow.manualExecutionStatus
                    : liveAutoStatus;
                const effectiveMeta = getStatusMeta(effectiveDisplayStatus);

                return (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <span>الحالة التنفيذية</span>
                        {!isAdminEditor && (
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-slate-400 dark:text-slate-500">
                            <Lock className="w-3 h-3" />
                            <span>لمدير النظام فقط</span>
                          </span>
                        )}
                      </label>
                      <span className={`inline-flex items-center gap-1.5 text-[11px] font-extrabold ${effectiveMeta.textClass}`}>
                        <span className={`w-2 h-2 rounded-full ${effectiveMeta.dotClass}`} />
                        <span>الحالة الحالية: {effectiveMeta.label}</span>
                      </span>
                    </div>

                    {isAdminEditor ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setFormExecStatusMode('auto')}
                            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                              formExecStatusMode === 'auto'
                                ? 'bg-blue-50 dark:bg-blue-950/70 border-blue-400 dark:border-blue-600 text-blue-800 dark:text-blue-200'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span className={`w-2 h-2 rounded-full ${liveAutoMeta.dotClass}`} />
                            <span>تلقائي حسب التواريخ ({liveAutoMeta.label})</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setFormExecStatusMode('completed')}
                            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                              formExecStatusMode === 'completed'
                                ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-500 dark:border-emerald-600 text-emerald-800 dark:text-emerald-200'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30'
                            }`}
                          >
                            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span>اعتماد مكتمل (مراجعة المدير)</span>
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10.5px] font-bold text-slate-400 dark:text-slate-500 ml-1">
                            تحديد يدوي:
                          </span>
                          {STATUS_OPTIONS.filter((o) => o.value !== 'completed').map((opt) => {
                            const active = formExecStatusMode === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setFormExecStatusMode(opt.value)}
                                className={`inline-flex items-center gap-1.5 py-1 px-2.5 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                                  active
                                    ? opt.activeSurface
                                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${opt.dotClass}`} />
                                <span>{opt.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        {formExecStatusMode === 'completed' && !hasAnyReport && (
                          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-[11px] font-bold text-amber-800 dark:text-amber-200">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>تنبيه: لا يوجد تقرير PDF أو Excel مرفق لهذا البند حالياً.</span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className={`inline-flex items-center gap-2 text-xs font-extrabold ${effectiveMeta.textClass}`}>
                            {effectiveDisplayStatus === 'completed' ? (
                              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <span className={`w-2.5 h-2.5 rounded-full ${effectiveMeta.dotClass}`} />
                            )}
                            <span>{effectiveMeta.label}</span>
                          </div>
                          <span className="text-[10.5px] font-bold text-slate-400 dark:text-slate-500">
                            {effectiveDisplayStatus === 'completed'
                              ? 'معتمد من مدير النظام'
                              : 'محسوب تلقائياً من التواريخ'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          قبل البداية: <strong>لم يبدأ</strong> · بين البداية والنهاية: <strong>جاري</strong> · بعد النهاية: <strong>انتظار المراجعة</strong> · ويعتمدها مدير النظام <strong>مكتمل</strong> بعد مراجعة التقرير.
                        </p>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Current Status */}
              <div>
                <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 mb-1.5">
                  الموقف الحالي
                </label>
                <textarea
                  rows={3}
                  value={formCurrentStatus}
                  disabled={!canEdit}
                  onChange={(e) => setFormCurrentStatus(e.target.value)}
                  maxLength={2000}
                  placeholder="وصف واضح للموقف التنفيذي الحالي للبند..."
                  className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y disabled:opacity-75"
                />
              </div>

              {/* Action Required */}
              <div>
                <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 mb-1.5">
                  الإجراء المطلوب / المتخذ
                </label>
                <textarea
                  rows={3}
                  value={formActionRequired}
                  disabled={!canEdit}
                  onChange={(e) => setFormActionRequired(e.target.value)}
                  maxLength={2000}
                  placeholder="ما هي الخطوة التالية أو الإجراء المطلوب لإنهاء البند؟"
                  className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y disabled:opacity-75"
                />
              </div>

              {/* Timeline Dates */}
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 mb-1.5">
                      تاريخ البداية
                    </label>
                    <input
                      type="date"
                      value={formStartDate}
                      disabled={!canEdit}
                      onChange={(e) => setFormStartDate(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 mb-1.5">
                      تاريخ الانتهاء
                    </label>
                    <input
                      type="date"
                      value={formEndDate}
                      disabled={!canEdit}
                      onChange={(e) => setFormEndDate(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                </div>
                {(formStartDate || formEndDate) && (
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    {(() => {
                      const autoFromForm = computeAutoStatusFromDates(
                        formStartDate,
                        formEndDate,
                        todayIso
                      );
                      const effStatus: ProjectReviewExecutionStatus = isAdminEditor
                        ? formExecStatusMode === 'auto'
                          ? autoFromForm
                          : formExecStatusMode
                        : drawerMode === 'edit' && editingRow?.manualExecutionStatus
                          ? editingRow.manualExecutionStatus
                          : autoFromForm;
                      const hasRep =
                        Boolean(pendingFile) ||
                        (Boolean(editingRow?.reportAttachment) && !removeExistingAttachment);
                      const h = computeScheduleHealth(
                        {
                          startDate: formStartDate,
                          endDate: formEndDate,
                          executionStatus: effStatus,
                          hasAttachment: hasRep
                        },
                        todayIso
                      );
                      const dur =
                        formStartDate && formEndDate && formEndDate >= formStartDate
                          ? `المدة: ${diffDaysBetween(formStartDate, formEndDate) + 1} يوم · `
                          : '';
                      return `${dur}${h.label}`;
                    })()}
                  </div>
                )}
              </div>

              {/* Single PDF / Excel Report Attachment Zone */}
              <div className="space-y-2">
                <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200">
                  التقرير المرفق (ملف واحد PDF أو Excel · الحد الأقصى: 50.00 MB)
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.xlsx,.xls,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                  onChange={handleSelectReportFile}
                  className="hidden"
                />

                {pendingFile ? (
                  <div className="flex items-center justify-between gap-2 p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {pendingFile.kind === 'excel' ? (
                        <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <FileText className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                          {pendingFile.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatFileSize(pendingFile.size)} · جاهز للحفظ
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        تغيير
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingFile(null)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950 cursor-pointer"
                        aria-label="إلغاء الملف المحدد"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ) : editingRow?.reportAttachment && !removeExistingAttachment ? (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {getReportAttachmentKind(editingRow.reportAttachment) === 'excel' ? (
                        <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <FileText className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                          {editingRow.reportAttachment.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {editingRow.reportAttachment.size
                            ? formatFileSize(editingRow.reportAttachment.size)
                            : 'تقرير مرفق'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          editingRow.reportAttachment &&
                          openReportPreview(editingRow, editingRow.reportAttachment)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>معاينة التقرير</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          editingRow.reportAttachment &&
                          handleDirectDownload(editingRow, editingRow.reportAttachment)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>تحميل</span>
                      </button>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                          >
                            استبدال
                          </button>
                          <button
                            type="button"
                            onClick={() => setRemoveExistingAttachment(true)}
                            className="px-3 py-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-[11px] font-bold cursor-pointer"
                          >
                            حذف المرفق
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : canEdit ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDrawerDragOver(true);
                    }}
                    onDragLeave={() => setDrawerDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDrawerDragOver(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) void prepareFileForDrawer(f);
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={preparingFile || saving}
                      className={`w-full flex flex-col items-center justify-center gap-1.5 p-5 rounded-xl border-2 border-dashed transition-colors cursor-pointer ${
                        drawerDragOver
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40'
                          : 'border-slate-300 dark:border-slate-700 hover:border-blue-500 bg-slate-50/60 dark:bg-slate-800/40'
                      }`}
                    >
                      {preparingFile ? (
                        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                      ) : (
                        <Upload className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                      )}
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        {preparingFile
                          ? 'جاري تجهيز الملف...'
                          : 'اسحب وأفلت ملف التقرير هنا أو اضغط للاختيار'}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        PDF · XLSX · XLS — الحد الأقصى: 50.00 MB
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">لا يوجد تقرير مرفق لهذا البند.</p>
                )}

                {removeExistingAttachment && editingRow?.reportAttachment && !pendingFile && (
                  <div className="flex items-center justify-between text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                    <span>سيتم حذف التقرير المرفق الحالي عند الحفظ.</span>
                    <button
                      type="button"
                      onClick={() => setRemoveExistingAttachment(false)}
                      className="underline cursor-pointer"
                    >
                      تراجع
                    </button>
                  </div>
                )}
              </div>

              {/* Upload Progress */}
              {saving && (uploadProgress > 0 || uploadMeta) && (
                <UploadProgressCard
                  compact
                  label={
                    uploadProgress >= 95
                      ? 'جاري حفظ التحديثات...'
                      : pendingFile
                        ? `جاري رفع: ${pendingFile.name}`
                        : 'جاري حفظ التحديثات ورفع الملف...'
                  }
                  percent={uploadProgress}
                  uploadedBytes={uploadMeta?.loadedBytes}
                  totalBytes={uploadMeta?.totalBytes ?? pendingFile?.size}
                  bytesPerSecond={uploadMeta?.bytesPerSecond}
                  etaSeconds={uploadMeta?.etaSeconds}
                  canCancel={uploadProgress < 95}
                  onCancel={() => uploadAbortRef.current?.abort()}
                />
              )}

              {/* Audit Metadata */}
              {drawerMode === 'edit' && editingRow?.updatedByName && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 dark:text-slate-500">
                  آخر تحديث بواسطة <strong className="text-slate-600 dark:text-slate-300">{editingRow.updatedByName}</strong>
                  {editingRow.updatedAt
                    ? ` · ${new Date(editingRow.updatedAt).toLocaleString('ar-EG', {
                        dateStyle: 'medium',
                        timeStyle: 'short'
                      })}`
                    : ''}
                </div>
              )}
            </form>

            {/* Drawer Sticky Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
              <div>
                {canEdit && drawerMode === 'edit' && editingRow && (editingRow.isCustom || editingRow.isSavedInDb) && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setConfirmDeleteRow(editingRow)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-bold cursor-pointer"
                  >
                    {editingRow.isCustom ? (
                      <>
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف البند</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>تفريغ البيانات</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeDrawer}
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-slate-200/70 hover:bg-slate-300/70 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
                >
                  {canEdit ? 'إغلاق' : 'رجوع'}
                </button>
                {canEdit && (
                  <button
                    type="submit"
                    form="project-review-inspector-form"
                    disabled={saving || preparingFile}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-extrabold shadow-xs cursor-pointer"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>{drawerMode === 'add' ? 'إضافة البند' : 'حفظ التغييرات'}</span>
                  </button>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* DELETE / CLEAR CONFIRMATION MODAL */}
      {confirmDeleteRow && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => !deleting && setConfirmDeleteRow(null)}
        >
          <div
            className="w-full max-w-md max-h-[92dvh] overflow-y-auto bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl p-5 pb-safe space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                {confirmDeleteRow.isCustom ? (
                  <Trash2 className="w-5 h-5" />
                ) : (
                  <RotateCcw className="w-5 h-5" />
                )}
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {confirmDeleteRow.isCustom
                    ? `حذف البند «${confirmDeleteRow.itemName}»؟`
                    : `تفريغ بيانات البند «${confirmDeleteRow.itemName}»؟`}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {confirmDeleteRow.isCustom
                    ? 'سيتم حذف هذا البند المضاف نهائياً مع أي تقرير مرفق به.'
                    : 'سيتم تفريغ الحالة والموقف والإجراء والتواريخ وحذف التقرير المرفق، مع الإبقاء على البند ضمن الجدول الأساسي.'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteRow(null)}
                disabled={deleting}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{confirmDeleteRow.isCustom ? 'تأكيد الحذف' : 'تأكيد التفريغ'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP REPORT PREVIEW MODAL (PDF & EXCEL) */}
      {previewTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => setPreviewTarget(null)}
        >
          <div
            className="w-full max-w-5xl h-[92dvh] sm:h-[88vh] bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900">
              <div className="flex items-center gap-2.5 min-w-0">
                {previewTarget.kind === 'excel' ? (
                  <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <FileText className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    {previewTarget.attachment.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {previewTarget.row.category} · {previewTarget.row.itemName}
                    {previewTarget.attachment.size
                      ? ` · ${formatFileSize(previewTarget.attachment.size)}`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isAdminEditor &&
                  (previewTarget.row.executionStatus === 'completed' ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-extrabold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>معتمد ومكتمل</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={quickUpdatingId === previewTarget.row.id}
                      onClick={() =>
                        void handleQuickStatusChange(previewTarget.row, 'completed')
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-extrabold shadow-xs cursor-pointer"
                    >
                      {quickUpdatingId === previewTarget.row.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5" />
                      )}
                      <span>اعتماد البند مكتمل</span>
                    </button>
                  ))}
                {previewUrl && (
                  <a
                    href={previewUrl}
                    download={previewTarget.attachment.name || 'report'}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تحميل</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewTarget(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="إغلاق المعاينة"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 bg-slate-100 dark:bg-slate-950 flex flex-col">
              {previewLoading ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-2.5 text-slate-600 dark:text-slate-300">
                  <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                  <span className="text-xs font-bold">جاري تحميل التقرير للمعاينة...</span>
                </div>
              ) : previewError ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-2 p-6 text-center text-rose-600 dark:text-rose-400">
                  <AlertCircle className="w-8 h-8" />
                  <p className="text-sm font-bold">{previewError}</p>
                </div>
              ) : previewTarget.kind === 'pdf' && previewUrl ? (
                <iframe
                  src={previewUrl}
                  title={previewTarget.attachment.name}
                  className="w-full h-full border-0 bg-white"
                />
              ) : previewTarget.kind === 'excel' ? (
                <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900">
                  {excelSheets.length > 1 && (
                    <div className="flex items-center gap-1.5 px-4 py-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto bg-slate-50 dark:bg-slate-900/80">
                      {excelSheets.map((sh, idx) => (
                        <button
                          key={sh.name + idx}
                          type="button"
                          onClick={() => setActiveSheetIdx(idx)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                            activeSheetIdx === idx
                              ? 'bg-emerald-600 text-white'
                              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                          }`}
                        >
                          {sh.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {excelSheets[activeSheetIdx] && excelSheets[activeSheetIdx].rows.length > 0 ? (
                    <div className="flex-1 overflow-auto p-3">
                      <table className="w-full border-collapse text-xs">
                        <tbody>
                          {excelSheets[activeSheetIdx].rows.map((cells, rIdx) => (
                            <tr
                              key={rIdx}
                              className={
                                rIdx === 0
                                  ? 'bg-slate-100 dark:bg-slate-800 font-extrabold text-slate-900 dark:text-white'
                                  : 'even:bg-slate-50/70 dark:even:bg-slate-800/30 text-slate-700 dark:text-slate-200'
                              }
                            >
                              {cells.map((val, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 whitespace-nowrap"
                                >
                                  {val}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {excelSheets[activeSheetIdx].truncated && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 font-bold text-center py-2">
                          تم عرض أول 250 صفاً للمعاينة السريعة. قم بتحميل الملف لعرض كافة الصفوف.
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-500 text-xs font-bold">
                      لا توجد بيانات قابلة للعرض في هذه الورقة. يمكنك تحميل الملف مباشرة.
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-500 text-xs font-bold">
                  استخدم زر التحميل أعلى النافذة لفتح الملف.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
        </>
      )}

      {/* Admin Create / Edit Review-Only Project Modal */}
      {isAdminEditor && reviewProjModalMode && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl pb-safe sm:my-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <FolderPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>
                    {reviewProjModalMode === 'create'
                      ? 'إضافة مشروع خاص بالمراجعة والتقارير'
                      : 'تعديل مشروع المراجعة'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  يظهر داخل تبويب «المراجعة والتقارير» فقط ولا يؤثر على بقية تبويبات التطبيق
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewProjModalMode(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveReviewProjectModal} className="p-5 space-y-3.5 text-xs">
              {rpError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{rpError}</span>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  اسم المشروع <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={rpName}
                  onChange={(e) => setRpName(e.target.value)}
                  placeholder="مثال: مشروع المراجعة الخارجية — المرحلة الثالثة"
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    كود المشروع (اختياري)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={rpCode}
                    onChange={(e) => setRpCode(e.target.value)}
                    placeholder="REV-001"
                    className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono text-left focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الجهة / العميل (اختياري)
                  </label>
                  <input
                    type="text"
                    value={rpClient}
                    onChange={(e) => setRpClient(e.target.value)}
                    placeholder="اسم الجهة المالكة"
                    className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الموقع (اختياري)
                </label>
                <input
                  type="text"
                  value={rpLocation}
                  onChange={(e) => setRpLocation(e.target.value)}
                  placeholder="المدينة أو المنطقة"
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {reviewProjModalMode === 'edit' && (
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    حالة المشروع
                  </label>
                  <select
                    value={rpStatus}
                    onChange={(e) => setRpStatus(e.target.value as 'active' | 'completed')}
                    className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-bold focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="active">نشط (جاري المتابعة)</option>
                    <option value="completed">مكتمل / مؤرشف</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ملاحظات / وصف (اختياري)
                </label>
                <textarea
                  rows={2}
                  value={rpDescription}
                  onChange={(e) => setRpDescription(e.target.value)}
                  placeholder="وصف مختصر للمشروع..."
                  className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>

              <div className="p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-800/80 text-[11px] text-teal-800 dark:text-teal-300 font-semibold leading-relaxed">
                سيتم تفعيل نفس الـ 13 بنداً أساسياً تلقائياً لهذا المشروع، ويمكنك منح أي مهندس موقع صلاحية الوصول إليه مباشرة من زر «صلاحيات المستخدمين» داخل هذا التبويب.
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setReviewProjModalMode(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={rpSaving}
                  className="px-5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-bold inline-flex items-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {rpSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{reviewProjModalMode === 'create' ? 'إضافة المشروع' : 'حفظ التعديلات'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Confirm Delete Review-Only Project Modal */}
      {isAdminEditor && confirmDeleteReviewProj && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white dark:bg-slate-900 w-full max-w-sm max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl p-5 pb-safe space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  حذف مشروع المراجعة
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  هل أنت متأكد من حذف «<strong className="text-slate-900 dark:text-white">{confirmDeleteReviewProj.name}</strong>»؟ سيتم حذف جميع بنود المراجعة والتقارير المرفقة به نهائياً.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <button
                type="button"
                disabled={deletingReviewProj}
                onClick={() => setConfirmDeleteReviewProj(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={deletingReviewProj}
                onClick={handleConfirmDeleteReviewProject}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {deletingReviewProj && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>تأكيد الحذف</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Admin In-Tab Site Engineer Access Management Modal */}
      {isAdminEditor && (
        <ReviewUsersAccessModal
          isOpen={usersModalOpen}
          onClose={() => setUsersModalOpen(false)}
          users={users}
          projects={accessibleProjects}
          initialMode={usersModalMode}
          initialProjectId={usersModalProjectId}
          onSaved={(msg) => showFeedback('success', msg)}
        />
      )}
    </div>
  );
};
