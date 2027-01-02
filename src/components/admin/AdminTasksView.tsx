import React, { useState, useEffect, useRef } from 'react';
import {
  CheckSquare,
  Plus,
  Clock,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Trash2,
  Pencil,
  Loader2,
  X,
  Upload,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Paperclip,
  Eye,
  Download,
  FileDown,
  User,
  Users
} from 'lucide-react';
import { ProjectTask, Project, TaskStatus, UserProfile, TaskAttachment } from '../../types';
import {
  MAX_TASK_ATTACHMENTS,
  MAX_TASK_ATTACHMENT_SIZE_BYTES
} from '../../config';
import {
  dataService,
  formatFirestoreError,
  TaskUploadProgress
} from '../../services/dataService';
import { isR2UploadAbortedError } from '../../services/r2Storage';
import {
  prepareTaskAttachmentFile,
  PreparedTaskAttachment,
  formatFileSize,
  parseExcelPreviewFromBlobUrl,
  ExcelPreviewSheet
} from '../../utils/pdfUtils';
import { LoadOlderButton } from '../common/LoadOlderButton';
import { UploadProgressCard } from '../common/UploadProgressCard';
import { MobileFilterDrawer } from '../common/MobileFilterDrawer';
import { SeenStatusBadge } from '../common/SeenStatusBadge';
import {
  generateTabularSectionPdfBlob,
  triggerPdfDownload
} from '../../utils/pdfReportExporter';
import { canAccessProject, canUserEdit } from '../../utils/accessControl';

interface Props {
  tasks: ProjectTask[];
  projects: Project[];
  users: UserProfile[];
  currentUser: UserProfile;
  initialProjectFilter?: string;
  initialHighlightTaskId?: string;
  highlightTick?: number;
}

export const AdminTasksView: React.FC<Props> = ({
  tasks,
  projects,
  users,
  currentUser,
  initialProjectFilter,
  initialHighlightTaskId,
  highlightTick
}) => {
  const isAdmin = currentUser.role === 'admin' && canUserEdit(currentUser);
  const [filterProject, setFilterProject] = useState<string>(initialProjectFilter || 'all');
  const [filterAssignee, setFilterAssignee] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);

  useEffect(() => {
    if (!highlightTick) return;
    if (initialProjectFilter) setFilterProject(initialProjectFilter);
    setFilterAssignee('all');
    setFilterStatus('all');
    if (initialHighlightTaskId) {
      setHighlightedTaskId(initialHighlightTaskId);
      const scrollTimer = setTimeout(() => {
        document
          .getElementById(`admin-task-${initialHighlightTaskId}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
      const clearTimer = setTimeout(() => {
        setHighlightedTaskId((prev) => (prev === initialHighlightTaskId ? null : prev));
      }, 3200);
      return () => {
        clearTimeout(scrollTimer);
        clearTimeout(clearTimer);
      };
    }
  }, [initialProjectFilter, initialHighlightTaskId, highlightTick]);

  // Create / Edit modal state
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingTask, setEditingTask] = useState<ProjectTask | null>(null);
  const [projectId, setProjectId] = useState<string>(projects[0]?.id || '');
  const [assignedToUserId, setAssignedToUserId] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [deadline, setDeadline] = useState<string>(
    new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
  );
  const [priority, setPriority] = useState<'normal' | 'urgent'>('normal');
  const [status, setStatus] = useState<TaskStatus>('pending');

  // Admin-only attachments state (up to 25MB per file, max 5 files, 48h auto-delete)
  const [existingAttachments, setExistingAttachments] = useState<TaskAttachment[]>([]);
  const [pendingAttachments, setPendingAttachments] = useState<PreparedTaskAttachment[]>([]);
  const [isPreparingFiles, setIsPreparingFiles] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<TaskUploadProgress | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const uploadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  // Delete confirmation & feedback state
  const [deletingTask, setDeletingTask] = useState<ProjectTask | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Preview / Download state
  const [previewTarget, setPreviewTarget] = useState<{
    taskId: string;
    attachment: TaskAttachment;
  } | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [excelSheets, setExcelSheets] = useState<ExcelPreviewSheet[] | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState<number>(0);
  const [previewLoadingKey, setPreviewLoadingKey] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  useEffect(() => {
    if (!projectId && projects.length > 0) {
      setProjectId(projects[0].id);
    }
  }, [projects, projectId]);

  // All active site users selectable first in the modal
  const assignableSiteUsers = React.useMemo(() => {
    return users
      .filter((u) => u.status !== 'disabled' && u.role === 'site')
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'ar'));
  }, [users]);

  // Projects eligible for the currently selected user (all projects if general task)
  const eligibleProjectsForAssignee = React.useMemo(() => {
    if (!assignedToUserId) return projects;
    const targetUser = users.find((u) => u.id === assignedToUserId);
    if (!targetUser) return projects;
    return projects.filter((p) => canAccessProject(targetUser, p.id));
  }, [projects, users, assignedToUserId]);

  // All assignable/assigned users for the top filter dropdown
  const filterAssigneeOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    users
      .filter((u) => u.status !== 'disabled' && u.role === 'site')
      .forEach((u) => map.set(u.id, u.displayName));
    tasks.forEach((t) => {
      if (t.assignedToUserId && !map.has(t.assignedToUserId)) {
        map.set(t.assignedToUserId, t.assignedToUserName || 'مستخدم');
      }
    });
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [users, tasks]);

  const todayStr = new Date().toISOString().split('T')[0];

  const filteredTasks = tasks.filter((t) => {
    if (filterProject !== 'all' && t.projectId !== filterProject) return false;
    if (filterAssignee === '__general__' && t.assignedToUserId) return false;
    if (
      filterAssignee !== 'all' &&
      filterAssignee !== '__general__' &&
      t.assignedToUserId !== filterAssignee
    ) {
      return false;
    }
    if (filterStatus === 'done' && t.status !== 'done') return false;
    if (filterStatus === 'open' && t.status === 'done') return false;
    if (filterStatus === 'overdue' && !(t.status !== 'done' && t.deadline < todayStr)) return false;
    return true;
  });

  const showFeedback = (type: 'success' | 'error', text: string) => {
    setFeedbackMsg({ type, text });
    setTimeout(() => {
      setFeedbackMsg((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const handleModalAssigneeChange = (nextUserId: string) => {
    setAssignedToUserId(nextUserId);
    if (nextUserId) {
      const targetUser = users.find((u) => u.id === nextUserId);
      if (targetUser) {
        const userProjects = projects.filter((p) => canAccessProject(targetUser, p.id));
        const currentStillValid = userProjects.some((p) => p.id === projectId);
        if (!currentStillValid) {
          setProjectId(userProjects[0]?.id || '');
        }
      }
    } else if (!projectId && projects.length > 0) {
      setProjectId(projects[0].id);
    }
  };

  const openCreateModal = () => {
    setEditingTask(null);
    const defaultProjId = filterProject !== 'all' ? filterProject : projects[0]?.id || '';
    setProjectId(defaultProjId);
    setAssignedToUserId('');
    setTitle('');
    setDescription('');
    setDeadline(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
    setPriority('normal');
    setStatus('pending');
    setExistingAttachments([]);
    setPendingAttachments([]);
    setUploadProgress(null);
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (task: ProjectTask) => {
    setEditingTask(task);
    setProjectId(task.projectId);
    setAssignedToUserId(task.assignedToUserId || '');
    setTitle(task.title);
    setDescription(task.description);
    setDeadline(task.deadline);
    setPriority(task.priority);
    setStatus(task.status);
    setExistingAttachments(task.attachments || []);
    setPendingAttachments([]);
    setUploadProgress(null);
    setModalError(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    if (isSaving || isPreparingFiles) return;
    setIsModalOpen(false);
    setEditingTask(null);
    setExistingAttachments([]);
    setPendingAttachments([]);
    setUploadProgress(null);
    setModalError(null);
  };

  const handleFileSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isAdmin) return;
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;

    setModalError(null);
    const totalCurrent = existingAttachments.length + pendingAttachments.length;
    if (totalCurrent + files.length > MAX_TASK_ATTACHMENTS) {
      setModalError(
        `الحد الأقصى للمرفقات في المهمة الواحدة هو ${MAX_TASK_ATTACHMENTS} ملفات (المتبقي المتاح: ${Math.max(0, MAX_TASK_ATTACHMENTS - totalCurrent)}).`
      );
      return;
    }

    setIsPreparingFiles(true);
    try {
      const preparedList: PreparedTaskAttachment[] = [];
      for (const file of files) {
        const prepared = await prepareTaskAttachmentFile(file);
        preparedList.push(prepared);
      }
      setPendingAttachments((prev) => [...prev, ...preparedList]);
    } catch (err) {
      setModalError(formatFirestoreError(err, 'تعذر تجهيز أحد الملفات المحددة.'));
    } finally {
      setIsPreparingFiles(false);
    }
  };

  const handleSubmitTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;

    const proj = projects.find((p) => p.id === projectId);
    if (!proj || !title.trim()) return;

    const abortController = new AbortController();
    uploadAbortRef.current = abortController;

    setModalError(null);
    setIsSaving(true);
    setUploadProgress(null);

    const selectedAssignee = assignedToUserId
      ? users.find((u) => u.id === assignedToUserId)
      : null;
    const resolvedAssigneeId = assignedToUserId || '';
    const resolvedAssigneeName = selectedAssignee
      ? selectedAssignee.displayName
      : editingTask && editingTask.assignedToUserId === assignedToUserId
        ? editingTask.assignedToUserName || ''
        : '';

    try {
      if (editingTask) {
        const ok = await dataService.updateTask(
          editingTask.id,
          {
            projectId: proj.id,
            projectName: proj.name,
            assignedToUserId: resolvedAssigneeId,
            assignedToUserName: resolvedAssigneeName,
            title: title.trim(),
            description: description.trim(),
            deadline,
            priority,
            status,
            attachments: existingAttachments
          },
          pendingAttachments,
          (prog) => setUploadProgress(prog),
          abortController.signal
        );
        if (ok) {
          setIsModalOpen(false);
          setEditingTask(null);
          setExistingAttachments([]);
          setPendingAttachments([]);
          setUploadProgress(null);
          showFeedback('success', 'تم تعديل المهمة وحفظ المرفقات بنجاح.');
        } else {
          setModalError('تعذر تحديث المهمة. تأكد من صحة البيانات.');
        }
        return;
      }

      await dataService.addTask(
        {
          projectId: proj.id,
          projectName: proj.name,
          assignedToUserId: resolvedAssigneeId || undefined,
          assignedToUserName: resolvedAssigneeName || undefined,
          title: title.trim(),
          description: description.trim(),
          deadline,
          priority,
          createdBy: currentUser.id
        },
        pendingAttachments,
        (prog) => setUploadProgress(prog),
        abortController.signal
      );

      setIsModalOpen(false);
      setTitle('');
      setDescription('');
      setAssignedToUserId('');
      setExistingAttachments([]);
      setPendingAttachments([]);
      setUploadProgress(null);
      const assigneeSuffix = resolvedAssigneeName ? ` للمستخدم «${resolvedAssigneeName}»` : ' للمشروع';
      showFeedback(
        'success',
        pendingAttachments.length > 0
          ? `تم إسناد المهمة الجديدة${assigneeSuffix} مع ${pendingAttachments.length} مرفق${pendingAttachments.length > 1 ? 'ات' : ''} بنجاح.`
          : `تم إسناد المهمة الجديدة${assigneeSuffix} بنجاح.`
      );
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        setModalError('تم إلغاء رفع الملف.');
      } else {
        setModalError(formatFirestoreError(err));
      }
    } finally {
      uploadAbortRef.current = null;
      setIsSaving(false);
      setUploadProgress(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingTask) return;
    setIsDeleting(true);
    try {
      const ok = await dataService.deleteTask(deletingTask.id);
      if (ok) {
        showFeedback('success', `تم حذف المهمة "${deletingTask.title}" ومرفقاتها بنجاح.`);
        setDeletingTask(null);
      } else {
        showFeedback('error', 'تعذر العثور على المهمة لحذفها.');
      }
    } catch (err) {
      showFeedback('error', formatFirestoreError(err));
    } finally {
      setIsDeleting(false);
    }
  };

  const handlePreviewAttachment = async (taskId: string, attachment: TaskAttachment) => {
    const key = `${taskId}:${attachment.id}`;
    setPreviewLoadingKey(key);
    try {
      const blobUrl = await dataService.fetchTaskAttachmentUrl(taskId, attachment);
      setExcelSheets(null);
      setActiveSheetIdx(0);
      if (attachment.fileFormat === 'excel') {
        const sheets = await parseExcelPreviewFromBlobUrl(blobUrl);
        setExcelSheets(sheets);
      }
      setPreviewBlobUrl(blobUrl);
      setPreviewTarget({ taskId, attachment });
    } catch (err) {
      showFeedback('error', formatFirestoreError(err, 'تعذر فتح معاينة المرفق من التخزين السحابي.'));
    } finally {
      setPreviewLoadingKey(null);
    }
  };

  const handleDownloadAttachment = async (taskId: string, attachment: TaskAttachment) => {
    const key = `${taskId}:${attachment.id}`;
    setDownloadingKey(key);
    try {
      const blobUrl = await dataService.fetchTaskAttachmentUrl(taskId, attachment);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = attachment.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      showFeedback('error', formatFirestoreError(err, 'تعذر تحميل المرفق من التخزين السحابي.'));
    } finally {
      setDownloadingKey(null);
    }
  };

  const renderFormatIcon = (format: TaskAttachment['fileFormat']) => {
    if (format === 'pdf') return <FileText className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />;
    if (format === 'excel') return <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    if (format === 'image') return <ImageIcon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
    return <Paperclip className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
  };

  const handleExportPdf = async () => {
    if (filteredTasks.length === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const selectedProj = projects.find((p) => p.id === filterProject);
      const doneCount = filteredTasks.filter((t) => t.status === 'done').length;
      const openCount = filteredTasks.filter((t) => t.status !== 'done').length;
      const overdueCount = filteredTasks.filter(
        (t) => t.status !== 'done' && t.deadline < todayStr
      ).length;

      const result = await generateTabularSectionPdfBlob({
        title: 'تقرير مهام المشاريع والمواقع (Project Tasks)',
        subtitle: 'متابعة المهام المسندة من إدارة مراقبة الوثائق (DC) ومواعيد التنفيذ وحالة الإنجاز',
        meta: [
          { label: 'المشروع', value: selectedProj ? selectedProj.name : 'كافة المشاريع' },
          {
            label: 'تصفية الحالة',
            value:
              filterStatus === 'done'
                ? 'المكتملة فقط'
                : filterStatus === 'open'
                  ? 'المفتوحة فقط'
                  : filterStatus === 'overdue'
                    ? 'المتأخرة فقط'
                    : 'كافة الحالات'
          },
          { label: 'عدد المهام', value: String(filteredTasks.length) }
        ],
        kpis: [
          { label: 'إجمالي المهام', value: filteredTasks.length, tone: 'blue' },
          { label: 'قيد التنفيذ / مفتوحة', value: openCount, tone: 'amber' },
          {
            label: 'متأخرة عن الموعد',
            value: overdueCount,
            subtext: overdueCount > 0 ? 'تجاوزت التاريخ المحدد' : 'لا توجد مهام متأخرة',
            tone: overdueCount > 0 ? 'rose' : 'emerald'
          },
          { label: 'مهام مكتملة', value: doneCount, tone: 'emerald' }
        ],
        sections: [
          {
            title: `قائمة المهام (${filteredTasks.length} مهمة)`,
            columns: [
              { header: 'م', width: '4%', align: 'center' },
              { header: 'المشروع', width: '16%' },
              { header: 'عنوان وتفاصيل المهمة', width: '31%' },
              { header: 'الأولوية', width: '9%', align: 'center' },
              { header: 'الموعد المحدد', width: '11%', align: 'center' },
              { header: 'الحالة', width: '11%', align: 'center' },
              { header: 'تحديث الإنجاز', width: '18%' }
            ],
            rows: filteredTasks.map((t, idx) => {
              const isOverdue = t.status !== 'done' && t.deadline < todayStr;
              const statusBadge =
                t.status === 'done'
                  ? { label: 'مكتملة', tone: 'emerald' as const }
                  : isOverdue
                    ? { label: 'متأخرة', tone: 'rose' as const }
                    : t.status === 'in_progress'
                      ? { label: 'جاري التنفيذ', tone: 'amber' as const }
                      : { label: 'معلقة', tone: 'blue' as const };
              return [
                { text: String(idx + 1), bold: true, tone: 'slate' },
                { text: t.projectName, bold: true },
                {
                  text: t.title,
                  subtext: [
                    t.assignedToUserName ? `المكلف: ${t.assignedToUserName}` : 'المكلف: كافة مهندسي المشروع',
                    t.description,
                    t.attachments && t.attachments.length > 0
                      ? `مرفقات: ${t.attachments.length}`
                      : ''
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  bold: true
                },
                {
                  text: '',
                  badge:
                    t.priority === 'urgent'
                      ? { label: 'عاجل', tone: 'rose' }
                      : { label: 'عادي', tone: 'slate' }
                },
                {
                  text: t.deadline,
                  ltr: true,
                  mono: true,
                  bold: isOverdue,
                  tone: isOverdue ? 'rose' : undefined
                },
                { text: '', badge: statusBadge },
                {
                  text: t.proofNote || (t.completedBy ? `أُنجزت بواسطة ${t.completedBy}` : '—'),
                  subtext:
                    t.proofNote && t.completedBy ? `المنفذ: ${t.completedBy}` : undefined
                }
              ];
            })
          }
        ],
        fileName: `مهام_المشاريع_${selectedProj ? selectedProj.code : 'الكل'}_${todayStr}.pdf`
      });

      triggerPdfDownload(result.blob, result.fileName);
      showFeedback('success', `تم تصدير ${filteredTasks.length} مهمة إلى ملف PDF بنجاح.`);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'تعذر تصدير ملف PDF.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <CheckSquare className="w-5 h-5 text-blue-600" />
            <span>إسناد ومتابعة مهام المواقع (Project Tasks)</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 font-medium">
            توزيع المهام وإرفاق الملفات حتى 50 ميجابايت من مدير النظام (محفوظة سحابياً على Cloudflare R2)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            disabled={filteredTasks.length === 0 || isExportingPdf}
            onClick={() => void handleExportPdf()}
            className="flex-1 sm:flex-none min-h-[40px] px-3.5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
          >
            {isExportingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4" />
            )}
            <span>{isExportingPdf ? 'جاري التصدير...' : `تصدير PDF (${filteredTasks.length})`}</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={openCreateModal}
              className="flex-1 sm:flex-none min-h-[40px] px-4 py-2 bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>إسناد مهمة لمشروع</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedbackMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${
            feedbackMsg.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedbackMsg.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="إغلاق الرسالة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <MobileFilterDrawer
        activeCount={
          (filterProject !== 'all' ? 1 : 0) +
          (filterAssignee !== 'all' ? 1 : 0) +
          (filterStatus !== 'all' ? 1 : 0)
        }
        label="تصفية المهام"
        onReset={
          filterProject !== 'all' || filterAssignee !== 'all' || filterStatus !== 'all'
            ? () => {
                setFilterProject('all');
                setFilterAssignee('all');
                setFilterStatus('all');
              }
            : undefined
        }
      >
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-4 border border-slate-200 dark:border-slate-800 shadow-xs grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div>
          <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
            تصفية حسب المشروع
          </label>
          <select
            value={filterProject}
            onChange={(e) => setFilterProject(e.target.value)}
            className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
          >
            <option value="all">كافة المشاريع</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
            تصفية حسب المستخدم المكلف
          </label>
          <select
            value={filterAssignee}
            onChange={(e) => setFilterAssignee(e.target.value)}
            className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
          >
            <option value="all">كافة المستخدمين</option>
            <option value="__general__">مهام عامة للمشروع (غير مخصصة لشخص)</option>
            {filterAssigneeOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
            حالة المهمة
          </label>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
          >
            <option value="all">كافة المهام</option>
            <option value="open">قيد التنفيذ</option>
            <option value="overdue">متأخرة</option>
            <option value="done">منجزة</option>
          </select>
        </div>
      </div>
      </MobileFilterDrawer>

      {/* Tasks Grid */}
      {filteredTasks.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-10 border border-slate-200 dark:border-slate-800 text-center text-slate-500 dark:text-slate-400">
          <CheckSquare className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p className="text-sm font-bold">لا توجد مهام مطابقة للتصفية الحالية</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredTasks.map((task) => {
            const isOverdue = task.status !== 'done' && task.deadline < todayStr;
            const activeAttachments = task.attachments || [];
            return (
              <div
                key={task.id}
                id={`admin-task-${task.id}`}
                className={`bg-white dark:bg-slate-900 rounded-2xl p-5 border transition-all shadow-xs flex flex-col justify-between gap-4 ${
                  highlightedTaskId === task.id
                    ? 'border-blue-500 ring-2 ring-blue-500/35 bg-blue-50/30 dark:bg-blue-950/25'
                    : isOverdue
                      ? 'border-rose-300 dark:border-rose-900/80 bg-rose-50/15 dark:bg-rose-950/10'
                      : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div className="min-w-0">
                      <div className="flex items-center flex-wrap gap-2">
                        <span className="text-xs px-2.5 py-0.5 rounded-md font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {task.projectName}
                        </span>
                        {task.assignedToUserId ? (
                          <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-md font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800">
                            <User className="w-3 h-3 shrink-0" />
                            <span>{task.assignedToUserName || 'مستخدم محدد'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md font-semibold bg-slate-50 text-slate-500 dark:bg-slate-800/70 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700">
                            <Users className="w-3 h-3 shrink-0" />
                            <span>كافة مهندسي المشروع</span>
                          </span>
                        )}
                        {task.priority === 'urgent' && (
                          <span className="text-xs px-2 py-0.5 rounded-md font-bold bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300">
                            عاجل
                          </span>
                        )}
                      </div>
                      <h3 className="font-bold text-slate-900 dark:text-white text-base mt-1.5 break-words">
                        {task.title}
                      </h3>
                    </div>

                    {/* Overdue / Status badge */}
                    <div className="shrink-0">
                      {task.status === 'done' ? (
                        <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>منجزة</span>
                        </span>
                      ) : isOverdue ? (
                        <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-bold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 dark:border-rose-800 animate-pulse">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>متأخرة!</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                          <Clock className="w-3.5 h-3.5" />
                          <span>قيد التنفيذ</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed whitespace-pre-line">
                    {task.description}
                  </p>

                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>
                      تاريخ الاستحقاق: <strong className="font-mono">{task.deadline}</strong>
                    </span>
                  </div>

                  {/* Admin Task Attachments */}
                  {activeAttachments.length > 0 && (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
                        <span className="flex items-center gap-1.5">
                          <Paperclip className="w-3.5 h-3.5 text-blue-600" />
                          <span>مرفقات الإدارة ({activeAttachments.length})</span>
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        {activeAttachments.map((att) => {
                          const itemKey = `${task.id}:${att.id}`;
                          const canPreview =
                            att.fileFormat === 'pdf' ||
                            att.fileFormat === 'excel' ||
                            att.fileFormat === 'image';
                          return (
                            <div
                              key={att.id}
                              className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                {renderFormatIcon(att.fileFormat)}
                                <div className="min-w-0 flex-1">
                                  <p
                                    className="font-bold text-slate-800 dark:text-slate-100 truncate"
                                    title={att.name}
                                  >
                                    {att.name}
                                  </p>
                                  <div className="flex items-center flex-wrap gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>{formatFileSize(att.fileSizeBytes)}</span>
                                    {att.pageCount && (
                                      <span>
                                        • {att.pageCount}{' '}
                                        {att.fileFormat === 'excel' ? 'ورقة عمل' : 'صفحة'}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {canPreview && (
                                  <button
                                    type="button"
                                    disabled={previewLoadingKey === itemKey}
                                    onClick={() => handlePreviewAttachment(task.id, att)}
                                    className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:hover:bg-blue-900/70 dark:text-blue-300 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    title="معاينة الملف"
                                  >
                                    {previewLoadingKey === itemKey ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Eye className="w-3.5 h-3.5" />
                                    )}
                                    <span>معاينة</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={downloadingKey === itemKey}
                                  onClick={() => handleDownloadAttachment(task.id, att)}
                                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="تحميل الملف"
                                >
                                  {downloadingKey === itemKey ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                  <span>تحميل</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Proof Submitted by Site user */}
                  {task.status === 'done' && task.proofNote && (
                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
                      <span className="font-bold block">إثبات الإنجاز من الموقع:</span>
                      <p className="mt-0.5">{task.proofNote}</p>
                      {task.completedBy && (
                        <span className="text-[11px] opacity-75 block mt-1">
                          المنفذ: {task.completedBy} (
                          {task.completedAt
                            ? new Date(task.completedAt).toLocaleDateString('ar-EG')
                            : ''}
                          )
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Seen Status & Admin Actions Footer */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <SeenStatusBadge
                    seenBy={task.seenBy}
                    deliveredBy={task.deliveredBy}
                    filterRole="site"
                    expectedUserId={task.assignedToUserId}
                    expectedUserName={task.assignedToUserName}
                    threeStageDelivery={true}
                    entityTitle={`${task.title} — ${task.projectName}`}
                  />

                  {isAdmin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(task)}
                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 dark:bg-slate-800 dark:hover:bg-blue-950/60 dark:text-slate-200 dark:hover:text-blue-300 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingTask(task)}
                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 dark:text-rose-300 border border-rose-200 dark:border-rose-900 flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <LoadOlderButton collectionName="tasks" label="تحميل مهام أقدم" />

      {/* Create / Edit Task Modal */}
      {isModalOpen && isAdmin && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white dark:bg-slate-900 w-full max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl p-4 sm:p-5 pb-safe shadow-xl border-t sm:border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-bold text-slate-900 dark:text-white">
                {editingTask ? 'تعديل بيانات المهمة والمرفقات' : 'إسناد مهمة جديدة لأحد المشاريع'}
              </h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={closeModal}
                className="text-slate-400 hover:text-slate-600 cursor-pointer disabled:opacity-40"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs font-bold text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitTask} className="space-y-4 text-xs sm:text-sm">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>المستخدم المكلف بالمهمة</span>
                  </span>
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {assignableSiteUsers.length > 0
                      ? `${assignableSiteUsers.length} مهندس متاح`
                      : 'لا يوجد مهندسو موقع متاحون'}
                  </span>
                </label>
                <select
                  value={assignedToUserId}
                  onChange={(e) => handleModalAssigneeChange(e.target.value)}
                  disabled={isSaving}
                  className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                >
                  <option value="">كافة مهندسي المشروع (عام للجميع)</option>
                  {assignableSiteUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName}
                      {u.jobTitle ? ` — ${u.jobTitle}` : ''}
                    </option>
                  ))}
                  {assignedToUserId &&
                    !assignableSiteUsers.some((u) => u.id === assignedToUserId) && (
                      <option value={assignedToUserId}>
                        {editingTask?.assignedToUserName || 'مستخدم سابق'} (غير نشط حالياً)
                      </option>
                    )}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  عند اختيار مستخدم محدد، تظهر المهمة ويصل الإشعار له فقط وتُعرض المشاريع المصرح له بها.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-2">
                  <span>المشروع المكلف بالمهمة</span>
                  {assignedToUserId && (
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      {eligibleProjectsForAssignee.length > 0
                        ? `${eligibleProjectsForAssignee.length} مشروع مصرح له`
                        : 'لا توجد مشاريع مخصصة لهذا المستخدم'}
                    </span>
                  )}
                </label>
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  disabled={isSaving}
                  className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                >
                  {eligibleProjectsForAssignee.length === 0 && !projectId && (
                    <option value="">لا توجد مشاريع متاحة لهذا المستخدم</option>
                  )}
                  {eligibleProjectsForAssignee.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  {projectId &&
                    !eligibleProjectsForAssignee.some((p) => p.id === projectId) && (
                      <option value={projectId}>
                        {projects.find((p) => p.id === projectId)?.name ||
                          editingTask?.projectName ||
                          'مشروع سابق'}
                      </option>
                    )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  عنوان المهمة
                </label>
                <input
                  type="text"
                  required
                  disabled={isSaving}
                  maxLength={300}
                  placeholder="مثال: تسليم سجل التقديمات لشهر فبراير..."
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  تفاصيل المهمة والمخرجات المطلوبة
                </label>
                <textarea
                  rows={3}
                  required
                  disabled={isSaving}
                  maxLength={4000}
                  placeholder="حدد بدقة المطلوب من مهندس الموقع ومستند الإثبات..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full p-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                />
              </div>

              <div className={`grid gap-3 ${editingTask ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2'}`}>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الموعد النهائي للتسليم
                  </label>
                  <input
                    type="date"
                    required
                    disabled={isSaving}
                    value={deadline}
                    onChange={(e) => setDeadline(e.target.value)}
                    className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    درجة الأولوية
                  </label>
                  <select
                    value={priority}
                    disabled={isSaving}
                    onChange={(e) => setPriority(e.target.value as 'normal' | 'urgent')}
                    className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white font-bold"
                  >
                    <option value="normal">عادي (Normal)</option>
                    <option value="urgent">عاجل (Urgent)</option>
                  </select>
                </div>

                {editingTask && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      حالة المهمة
                    </label>
                    <select
                      value={status}
                      disabled={isSaving}
                      onChange={(e) => setStatus(e.target.value as TaskStatus)}
                      className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white font-bold"
                    >
                      <option value="pending">قيد الانتظار</option>
                      <option value="in_progress">قيد التنفيذ</option>
                      <option value="done">منجزة</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Admin-Only Task File Attachments */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Paperclip className="w-4 h-4 text-blue-600" />
                    <span>إرفاق ملفات مع المهمة (خاص بمدير النظام فقط)</span>
                  </span>
                  <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    حتى {formatFileSize(MAX_TASK_ATTACHMENT_SIZE_BYTES)} للملف
                  </span>
                </div>

                {existingAttachments.length + pendingAttachments.length < MAX_TASK_ATTACHMENTS && (
                  <label
                    className={`flex flex-col items-center justify-center gap-1.5 p-4 border-2 border-dashed rounded-xl cursor-pointer transition-colors ${
                      isPreparingFiles || isSaving
                        ? 'border-slate-300 dark:border-slate-700 opacity-60 pointer-events-none'
                        : 'border-blue-300 dark:border-blue-800 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <input
                      type="file"
                      multiple
                      disabled={isPreparingFiles || isSaving}
                      onChange={handleFileSelection}
                      className="hidden"
                    />
                    {isPreparingFiles ? (
                      <>
                        <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
                        <span className="text-xs font-bold text-blue-700 dark:text-blue-300">
                          جاري قراءة وتجهيز الملفات للرفع...
                        </span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-5 h-5 text-blue-600" />
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200 text-center">
                          اضغط لاختيار ملفات (PDF / Excel / صور / Word / CAD / ZIP) — حتى 50 ميجابايت للملف
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          المرفقات الحالية: {existingAttachments.length + pendingAttachments.length} من {MAX_TASK_ATTACHMENTS} (تُحفظ سحابياً على Cloudflare R2)
                        </span>
                      </>
                    )}
                  </label>
                )}

                {/* Existing attachments (in Edit mode) */}
                {existingAttachments.length > 0 && (
                  <div className="space-y-1.5">
                    {existingAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          {renderFormatIcon(att.fileFormat)}
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-slate-800 dark:text-slate-100 truncate">
                              {att.name}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {formatFileSize(att.fileSizeBytes)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            setExistingAttachments((prev) => prev.filter((x) => x.id !== att.id))
                          }
                          className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 rounded-lg cursor-pointer disabled:opacity-40"
                          title="إزالة المرفق"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Pending newly added files */}
                {pendingAttachments.length > 0 && (
                  <div className="space-y-1.5">
                    {pendingAttachments.map((att) => (
                      <div
                        key={att.attachmentId}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          {renderFormatIcon(att.fileFormat)}
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-slate-800 dark:text-slate-100 truncate">
                              {att.name}
                            </p>
                            <p className="text-[11px] text-blue-700 dark:text-blue-300">
                              {formatFileSize(att.fileSizeBytes)}
                              {att.pageCount
                                ? ` • ${att.pageCount} ${att.fileFormat === 'excel' ? 'ورقة' : 'صفحة'}`
                                : ''}
                              {' • جاهز للرفع'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            setPendingAttachments((prev) =>
                              prev.filter((x) => x.attachmentId !== att.attachmentId)
                            )
                          }
                          className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 rounded-lg cursor-pointer disabled:opacity-40"
                          title="إلغاء الملف"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Upload progress indicator */}
                {isSaving && uploadProgress && (
                  <UploadProgressCard
                    compact
                    label={
                      uploadProgress.stage === 'finalizing'
                        ? 'جاري تأكيد حفظ المهمة والمرفقات...'
                        : `جاري رفع (${uploadProgress.currentFileIndex} / ${uploadProgress.totalFiles}): ${uploadProgress.currentFileName}`
                    }
                    percent={uploadProgress.percent}
                    uploadedBytes={uploadProgress.uploadedBytes}
                    totalBytes={uploadProgress.totalBytes}
                    bytesPerSecond={uploadProgress.bytesPerSecond}
                    etaSeconds={uploadProgress.etaSeconds}
                    canCancel={uploadProgress.stage !== 'finalizing'}
                    onCancel={() => uploadAbortRef.current?.abort()}
                  />
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSaving || isPreparingFiles}
                  onClick={closeModal}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSaving || isPreparingFiles}
                  className="px-5 py-2 bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] font-bold rounded-xl cursor-pointer shadow-xs flex items-center gap-2 disabled:opacity-60"
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {isSaving
                      ? uploadProgress
                        ? `جاري الرفع (${uploadProgress.percent}%)`
                        : 'جاري الحفظ...'
                      : editingTask
                        ? 'حفظ التعديلات'
                        : 'إسناد المهمة'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Task Confirmation Modal */}
      {deletingTask && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-t-3xl sm:rounded-2xl p-5 pb-safe shadow-xl border-t sm:border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-bold text-slate-900 dark:text-white text-base">
                  تأكيد حذف المهمة
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  هل أنت متأكد من حذف المهمة <strong className="text-slate-900 dark:text-white">«{deletingTask.title}»</strong> الخاصة بمشروع <strong>{deletingTask.projectName}</strong>؟ سيتم حذف كافة المرفقات المرتبطة بها من Cloudflare R2 ولا يمكن التراجع عن هذا الإجراء.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingTask(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري الحذف...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>تأكيد الحذف</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Preview Attachment Modal */}
      {previewTarget && previewBlobUrl && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-6">
          <div className="bg-white dark:bg-slate-900 w-full max-w-5xl max-h-[92dvh] rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden pb-safe">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                {renderFormatIcon(previewTarget.attachment.fileFormat)}
                <div className="min-w-0">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                    {previewTarget.attachment.name}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {formatFileSize(previewTarget.attachment.fileSizeBytes)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewBlobUrl}
                  download={previewTarget.attachment.name}
                  className="px-3 py-1.5 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewTarget(null);
                    setPreviewBlobUrl(null);
                    setExcelSheets(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="إغلاق المعاينة"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 dark:bg-slate-950 p-3">
              {previewTarget.attachment.fileFormat === 'pdf' && (
                <iframe
                  src={previewBlobUrl}
                  title={previewTarget.attachment.name}
                  className="w-full h-[75vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                />
              )}

              {previewTarget.attachment.fileFormat === 'image' && (
                <div className="flex items-center justify-center min-h-[50vh]">
                  <img
                    src={previewBlobUrl}
                    alt={previewTarget.attachment.name}
                    className="max-w-full max-h-[75vh] rounded-xl object-contain shadow-md"
                  />
                </div>
              )}

              {previewTarget.attachment.fileFormat === 'excel' && excelSheets && (
                <div className="space-y-3 bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800">
                  {excelSheets.length > 1 && (
                    <div className="flex items-center gap-1.5 flex-wrap border-b border-slate-200 dark:border-slate-800 pb-2">
                      {excelSheets.map((sheet, sIdx) => (
                        <button
                          key={sheet.name}
                          type="button"
                          onClick={() => setActiveSheetIdx(sIdx)}
                          className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                            activeSheetIdx === sIdx
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {sheet.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {excelSheets[activeSheetIdx] && (
                    <div className="overflow-auto max-h-[65vh]">
                      <table className="w-full text-xs border-collapse">
                        <tbody>
                          {excelSheets[activeSheetIdx].rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className={
                                rIdx === 0
                                  ? 'bg-slate-100 dark:bg-slate-800 font-bold'
                                  : 'border-t border-slate-100 dark:border-slate-800'
                              }
                            >
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-800 whitespace-nowrap text-slate-800 dark:text-slate-200"
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {excelSheets[activeSheetIdx].truncated && (
                        <p className="text-[11px] text-violet-700 dark:text-violet-300 font-bold mt-2">
                          يتم عرض أول 250 صفاً فقط في المعاينة؛ قم بتحميل الملف لعرض كامل البيانات ({excelSheets[activeSheetIdx].totalRows} صف).
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
