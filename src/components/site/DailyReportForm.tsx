import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Plus,
  Trash2,
  Save,
  CheckCircle2,
  Paperclip,
  Clock,
  Sparkles,
  FileSpreadsheet,
  AlertCircle,
  Loader2,
  FileText,
  Image as ImageIcon,
  Pencil,
  ClipboardPaste,
  X,
  History,
  Search,
  ChevronDown,
  Calendar
} from 'lucide-react';
import {
  UserProfile,
  Project,
  DailyReport,
  SubmittalItem,
  SubmittalStatusCode
} from '../../types';
import {
  SUBMITTAL_STATUS_CONFIG,
  MAX_REPORT_ATTACHMENTS,
  MAX_REPORT_ATTACHMENT_SIZE_BYTES
} from '../../config';
import {
  dataService,
  formatFirestoreError,
  ReportUploadProgress
} from '../../services/dataService';
import { isR2UploadAbortedError } from '../../services/r2Storage';
import { getTodayDateStr } from '../../seedData';
import {
  getAccessibleProjects,
  canUserEdit,
  canUserEditDailyReports,
  canUserEditReport
} from '../../utils/accessControl';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import {
  prepareReportAttachmentFile,
  PreparedReportAttachment,
  formatFileSize
} from '../../utils/pdfUtils';
import { EditDailyReportModal } from './EditDailyReportModal';
import { UploadProgressCard } from '../common/UploadProgressCard';
import { LoadOlderButton } from '../common/LoadOlderButton';
import {
  parseExcelSubmittalRows,
  parseTsvMatrix,
  isSubmittalRowEmpty
} from '../../utils/excelPasteUtils';
import {
  findDuplicateSubmittalConflicts,
  loadProjectExcelLogIndex,
  matchSubmittalInExcelLogIndex,
  ProjectExcelLogIndex
} from '../../utils/reportIntegrity';

interface Props {
  currentUser: UserProfile;
  projects: Project[];
  reports?: DailyReport[];
  onReportSubmitted?: () => void;
  initialProjectId?: string;
  projectSelectionTick?: number;
}

export const DailyReportForm: React.FC<Props> = ({
  currentUser,
  projects,
  reports,
  onReportSubmitted,
  initialProjectId,
  projectSelectionTick
}) => {
  // Strictly filter projects assigned to this user (or all if admin / allProjects)
  const accessibleProjects = getAccessibleProjects(currentUser, projects);
  const canEdit = canUserEdit(currentUser);

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    (initialProjectId && accessibleProjects.some((p) => p.id === initialProjectId)
      ? initialProjectId
      : accessibleProjects[0]?.id) || ''
  );

  // Sync selectedProjectId whenever user clicks a project in the sidebar
  useEffect(() => {
    if (initialProjectId && accessibleProjects.some((p) => p.id === initialProjectId)) {
      setSelectedProjectId(initialProjectId);
    }
  }, [initialProjectId, projectSelectionTick]);

  // Keep selectedProjectId strictly aligned with accessibleProjects
  useEffect(() => {
    if (accessibleProjects.length === 0) {
      if (selectedProjectId !== '') setSelectedProjectId('');
      return;
    }
    const stillValid = accessibleProjects.some((p) => p.id === selectedProjectId);
    if (!stillValid) {
      setSelectedProjectId(accessibleProjects[0].id);
    }
  }, [accessibleProjects, selectedProjectId]);
  const [reportDate, setReportDate] = useState<string>(getTodayDateStr());
  const [notes, setNotes] = useState<string>('');
  const [pendingAttachments, setPendingAttachments] = useState<PreparedReportAttachment[]>([]);
  const [isPreparingAttachments, setIsPreparingAttachments] = useState<boolean>(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // Tables state
  const [submittedWorks, setSubmittedWorks] = useState<SubmittalItem[]>([
    {
      id: 'sub-new-1',
      rowNumber: 1,
      itemDescription: '',
      submittalNumber: '',
      rev: 0,
      status: 'W'
    }
  ]);

  const [receivedWorks, setReceivedWorks] = useState<SubmittalItem[]>([
    {
      id: 'rec-new-1',
      rowNumber: 1,
      itemDescription: '',
      submittalNumber: '',
      rev: 0,
      status: 'A'
    }
  ]);

  const [lastAutosave, setLastAutosave] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<ReportUploadProgress | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [editingTargetReport, setEditingTargetReport] = useState<DailyReport | null>(null);
  const [isPreviousReportsOpen, setIsPreviousReportsOpen] = useState<boolean>(false);
  const [previousReportsSearch, setPreviousReportsSearch] = useState<string>('');
  const [editSuccessMsg, setEditSuccessMsg] = useState<string | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  // Excel paste modal & feedback state
  const [pasteModalTarget, setPasteModalTarget] = useState<'submitted' | 'received' | null>(null);
  const [pasteRawText, setPasteRawText] = useState<string>('');
  const [pasteMode, setPasteMode] = useState<'append' | 'replace'>('append');
  const [pasteClipboardError, setPasteClipboardError] = useState<string | null>(null);
  const [pasteFeedback, setPasteFeedback] = useState<{
    target: 'submitted' | 'received';
    count: number;
  } | null>(null);
  const pasteFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (pasteFeedbackTimerRef.current) {
        clearTimeout(pasteFeedbackTimerRef.current);
      }
    };
  }, []);

  const parsedModalPreview = useMemo(() => {
    if (!pasteModalTarget || !pasteRawText.trim()) return [];
    const defaultStatus: SubmittalStatusCode = pasteModalTarget === 'submitted' ? 'W' : 'A';
    const prefix: 'sub' | 'rec' = pasteModalTarget === 'submitted' ? 'sub' : 'rec';
    return parseExcelSubmittalRows(pasteRawText, defaultStatus, prefix);
  }, [pasteModalTarget, pasteRawText]);

  const targetHasExistingRows = useMemo(() => {
    if (!pasteModalTarget) return false;
    const rows = pasteModalTarget === 'submitted' ? submittedWorks : receivedWorks;
    return rows.some((r) => !isSubmittalRowEmpty(r));
  }, [pasteModalTarget, submittedWorks, receivedWorks]);

  const allReports = reports ?? dataService.getReports();
  const canEditDailyReports = canUserEditDailyReports(currentUser);
  const canEditReportItem = (rep: DailyReport): boolean => canUserEditReport(currentUser, rep);

  const existingReportForDate = allReports.find(
    (r) => r.projectId === selectedProjectId && r.reportDate === reportDate
  );

  const editableProjectReports = useMemo(() => {
    return allReports
      .filter((r) => {
        if (selectedProjectId && r.projectId !== selectedProjectId) return false;
        return canEditReportItem(r);
      })
      .sort((a, b) => {
        const byDate = (b.reportDate || '').localeCompare(a.reportDate || '');
        if (byDate !== 0) return byDate;
        return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
      });
  }, [allReports, selectedProjectId, canEdit, currentUser]);

  const filteredEditableReports = useMemo(() => {
    const pq = prepareSmartSearchQuery(previousReportsSearch);
    if (!pq.norm) return editableProjectReports;
    return editableProjectReports.filter((r) =>
      matchesSmartSearch(pq, [
        r.reportDate,
        r.projectName,
        r.senderName,
        r.notes || '',
        ...r.submittedWorks.flatMap((s) => [s.submittalNumber, s.itemDescription]),
        ...r.receivedWorks.flatMap((s) => [s.submittalNumber, s.itemDescription])
      ])
    );
  }, [editableProjectReports, previousReportsSearch]);

  const todayDateStr = getTodayDateStr();

  // Live Excel Log index for the selected project
  const [excelLogIndex, setExcelLogIndex] = useState<ProjectExcelLogIndex | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!selectedProjectId) {
      setExcelLogIndex(null);
      return;
    }
    void loadProjectExcelLogIndex(selectedProjectId).then((idx) => {
      if (!cancelled) setExcelLogIndex(idx);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId]);

  // Strict duplicate detection: blocks same (Submittal No + REV) within same section or prior reports
  const duplicateConflicts = useMemo(
    () =>
      findDuplicateSubmittalConflicts({
        projectId: selectedProjectId,
        submittedWorks,
        receivedWorks,
        existingReports: allReports
      }),
    [selectedProjectId, submittedWorks, receivedWorks, allReports]
  );

  const submittedConflictByRow = useMemo(() => {
    const map = new Map<number, (typeof duplicateConflicts)[number]>();
    duplicateConflicts
      .filter((c) => c.section === 'submitted')
      .forEach((c) => map.set(c.rowIndex, c));
    return map;
  }, [duplicateConflicts]);

  const receivedConflictByRow = useMemo(() => {
    const map = new Map<number, (typeof duplicateConflicts)[number]>();
    duplicateConflicts
      .filter((c) => c.section === 'received')
      .forEach((c) => map.set(c.rowIndex, c));
    return map;
  }, [duplicateConflicts]);

  // Load existing draft if present for this project
  useEffect(() => {
    if (!selectedProjectId) return;
    const draft = dataService.getReportDraft(selectedProjectId);
    if (draft && draft.data) {
      if (draft.data.submittedWorks && draft.data.submittedWorks.length > 0) {
        setSubmittedWorks(draft.data.submittedWorks);
      }
      if (draft.data.receivedWorks && draft.data.receivedWorks.length > 0) {
        setReceivedWorks(draft.data.receivedWorks);
      }
      if (draft.data.notes) {
        setNotes(draft.data.notes);
      }
      if (draft.data.reportDate) {
        setReportDate(draft.data.reportDate);
      }
      setLastAutosave(new Date(draft.savedAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }));
    }
  }, [selectedProjectId]);

  // Periodic Local Autosave (every 5 seconds on change)
  useEffect(() => {
    if (!selectedProjectId) return;

    const timer = setTimeout(() => {
      // Only autosave if there is some typed input
      const hasContent =
        notes.trim() ||
        submittedWorks.some((s) => s.itemDescription.trim() || s.submittalNumber.trim()) ||
        receivedWorks.some((r) => r.itemDescription.trim() || r.submittalNumber.trim());

      if (hasContent) {
        dataService.saveReportDraft(selectedProjectId, {
          projectId: selectedProjectId,
          reportDate,
          submittedWorks,
          receivedWorks,
          notes
        });
        const now = new Date();
        setLastAutosave(
          now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        );
      }
    }, 1500);

    return () => clearTimeout(timer);
  }, [selectedProjectId, reportDate, submittedWorks, receivedWorks, notes]);

  // Handle row mutations for Submitted Works
  const addSubmittedRow = () => {
    setSubmittedWorks((prev) => [
      ...prev,
      {
        id: 'sub-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 5),
        rowNumber: prev.length + 1,
        itemDescription: '',
        submittalNumber: '',
        rev: 0,
        status: 'W'
      }
    ]);
  };

  const updateSubmittedRow = (index: number, field: keyof SubmittalItem, value: any) => {
    setSubmittedWorks((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: value };
      return copy;
    });
  };

  const removeSubmittedRow = (index: number) => {
    setSubmittedWorks((prev) => {
      const filtered = prev.filter((_, i) => i !== index);
      return filtered.map((item, idx) => ({ ...item, rowNumber: idx + 1 }));
    });
  };

  // Handle row mutations for Received Works
  const addReceivedRow = () => {
    setReceivedWorks((prev) => [
      ...prev,
      {
        id: 'rec-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 5),
        rowNumber: prev.length + 1,
        itemDescription: '',
        submittalNumber: '',
        rev: 0,
        status: 'A'
      }
    ]);
  };

  const updateReceivedRow = (index: number, field: keyof SubmittalItem, value: any) => {
    setReceivedWorks((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: value };
      return copy;
    });
  };

  const removeReceivedRow = (index: number) => {
    setReceivedWorks((prev) => {
      const filtered = prev.filter((_, i) => i !== index);
      return filtered.map((item, idx) => ({ ...item, rowNumber: idx + 1 }));
    });
  };

  // Excel paste helpers (Submitted Works & Received Works)
  const triggerPasteFeedback = (target: 'submitted' | 'received', count: number) => {
    if (pasteFeedbackTimerRef.current) {
      clearTimeout(pasteFeedbackTimerRef.current);
    }
    setPasteFeedback({ target, count });
    pasteFeedbackTimerRef.current = setTimeout(() => {
      setPasteFeedback(null);
    }, 4500);
  };

  const applyPastedRows = (
    target: 'submitted' | 'received',
    incomingRows: SubmittalItem[],
    mode: 'append' | 'replace'
  ) => {
    if (incomingRows.length === 0) return;
    const setter = target === 'submitted' ? setSubmittedWorks : setReceivedWorks;

    setter((prev) => {
      const baseRows =
        mode === 'replace' ? [] : prev.filter((item) => !isSubmittalRowEmpty(item));
      return [...baseRows, ...incomingRows].map((item, idx) => ({
        ...item,
        rowNumber: idx + 1
      }));
    });

    triggerPasteFeedback(target, incomingRows.length);
  };

  const handleOpenPasteModal = (target: 'submitted' | 'received') => {
    setPasteModalTarget(target);
    setPasteRawText('');
    setPasteMode('append');
    setPasteClipboardError(null);
  };

  const handleReadClipboardIntoModal = async () => {
    setPasteClipboardError(null);
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        setPasteClipboardError('المتصفح لا يدعم القراءة المباشرة من الحافظة. اضغط Ctrl + V داخل المربع أدناه.');
        return;
      }
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setPasteClipboardError('الحافظة فارغة حالياً. انسخ الصفوف من شيت الإكسيل أولاً.');
        return;
      }
      setPasteRawText(text);
    } catch {
      setPasteClipboardError('تعذّر قراءة الحافظة تلقائياً. اضغط داخل المربع أدناه ثم اضغط Ctrl + V.');
    }
  };

  const handleConfirmPasteModal = () => {
    if (!pasteModalTarget || parsedModalPreview.length === 0) return;
    applyPastedRows(pasteModalTarget, parsedModalPreview, pasteMode);
    setPasteModalTarget(null);
    setPasteRawText('');
    setPasteClipboardError(null);
  };

  const handleDirectTablePaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    target: 'submitted' | 'received',
    rowIndex: number,
    column: 'itemDescription' | 'submittalNumber'
  ) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;

    const hasTabs = text.includes('\t');
    const hasNewlines = /[\r\n]/.test(text.trim());

    // Normal single-cell paste: let browser handle it untouched
    if (!hasTabs && !hasNewlines) return;

    const defaultStatus: SubmittalStatusCode = target === 'submitted' ? 'W' : 'A';
    const prefix: 'sub' | 'rec' = target === 'submitted' ? 'sub' : 'rec';
    const setter = target === 'submitted' ? setSubmittedWorks : setReceivedWorks;

    if (hasTabs) {
      const parsed = parseExcelSubmittalRows(text, defaultStatus, prefix);
      if (parsed.length === 0) return;

      e.preventDefault();
      setter((prev) => {
        const currentIsEmpty = prev[rowIndex] ? isSubmittalRowEmpty(prev[rowIndex]) : false;
        const nextRows = currentIsEmpty
          ? [...prev.slice(0, rowIndex), ...parsed, ...prev.slice(rowIndex + 1)]
          : [...prev.slice(0, rowIndex + 1), ...parsed, ...prev.slice(rowIndex + 1)];
        return nextRows.map((item, idx) => ({ ...item, rowNumber: idx + 1 }));
      });
      triggerPasteFeedback(target, parsed.length);
      return;
    }

    // Multi-line single-column paste: fill down the active column
    const matrix = parseTsvMatrix(text);
    const values = matrix.map((r) => (r[0] || '').trim()).filter(Boolean);
    if (values.length <= 1) return;

    e.preventDefault();
    const stamp = Date.now().toString(36);
    setter((prev) => {
      const next = [...prev];
      values.forEach((val, offset) => {
        const targetIdx = rowIndex + offset;
        if (targetIdx < next.length) {
          next[targetIdx] = { ...next[targetIdx], [column]: val };
        } else {
          next.push({
            id: `${prefix}-col-${stamp}-${offset}-${Math.random().toString(36).substring(2, 5)}`,
            rowNumber: next.length + 1,
            itemDescription: column === 'itemDescription' ? val : '',
            submittalNumber: column === 'submittalNumber' ? val : '',
            rev: 0,
            status: defaultStatus
          });
        }
      });
      return next.map((item, idx) => ({ ...item, rowNumber: idx + 1 }));
    });
    triggerPasteFeedback(target, values.length);
  };

  // Real attachment handler (validates <= 5 files & <= 5MB each, compresses images)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setAttachmentError(null);
    const files = Array.from(fileList);
    const remainingSlots = MAX_REPORT_ATTACHMENTS - pendingAttachments.length;

    if (remainingSlots <= 0) {
      setAttachmentError(`الحد الأقصى للمرفقات هو ${MAX_REPORT_ATTACHMENTS} ملفات في التقرير الواحد.`);
      e.target.value = '';
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    const skippedCount = files.length - toProcess.length;

    setIsPreparingAttachments(true);
    try {
      const preparedItems: PreparedReportAttachment[] = [];
      const errors: string[] = [];

      for (const file of toProcess) {
        try {
          const prepared = await prepareReportAttachmentFile(file);
          preparedItems.push(prepared);
        } catch (err) {
          errors.push(formatFirestoreError(err, `تعذر تجهيز الملف «${file.name}».`));
        }
      }

      if (preparedItems.length > 0) {
        setPendingAttachments((prev) =>
          [...prev, ...preparedItems].slice(0, MAX_REPORT_ATTACHMENTS)
        );
      }

      if (skippedCount > 0) {
        errors.push(
          `تم تجاهل ${skippedCount} ملف إضافي لأن الحد الأقصى هو ${MAX_REPORT_ATTACHMENTS} مرفقات للتقرير الواحد.`
        );
      }
      if (errors.length > 0) {
        setAttachmentError(errors.join(' '));
      }
    } finally {
      setIsPreparingAttachments(false);
      e.target.value = '';
    }
  };

  // Quick fill sample data button for demonstration testing
  const loadQuickSample = () => {
    if (!selectedProjectId && accessibleProjects[0]?.id) {
      setSelectedProjectId(accessibleProjects[0].id);
    }
    setSubmittedWorks([
      {
        id: 'sub-sample-1',
        rowNumber: 1,
        itemDescription: 'Columns for hydrotherapy (أعمدة مبنى العلاج المائي)',
        submittalNumber: 'MAS_RAV_IR_STR_0055',
        rev: 1,
        status: 'W'
      }
    ]);
    setReceivedWorks([
      {
        id: 'rec-sample-1',
        rowNumber: 1,
        itemDescription: 'Columns for hydrotherapy (أعمدة مبنى العلاج المائي)',
        submittalNumber: 'MAS_RAV_SD_STR_0055',
        rev: 5,
        status: 'B'
      }
    ]);
    setNotes('تم تقديم استلام أعمال حدادة أعمدة العلاج المائي واستلام مخططات الشوب دروينج معتمدة بملاحظات.');
  };

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    const project = projects.find((p) => p.id === selectedProjectId);
    if (!project) {
      setValidationError('يرجى اختيار المشروع أولاً.');
      return;
    }

    // Filter valid rows (having at least description or submittal number)
    const validSubmitted = submittedWorks.filter(
      (s) => s.itemDescription.trim() || s.submittalNumber.trim()
    );
    const validReceived = receivedWorks.filter(
      (r) => r.itemDescription.trim() || r.submittalNumber.trim()
    );

    const trimmedNotes = notes.trim();
    if (validSubmitted.length === 0 && validReceived.length === 0 && !trimmedNotes) {
      setValidationError(
        'يرجى إضافة بند واحد على الأقل في الأعمال المقدمة أو المستلمة، أو كتابة ملاحظات التقرير.'
      );
      return;
    }

    // Check that submittal numbers are provided for entered rows
    const missingSubmittalNo = [...validSubmitted, ...validReceived].some(
      (item) => !item.submittalNumber.trim()
    );
    if (missingSubmittalNo) {
      setValidationError('يرجى إدخال رقم التقديم (Submittal Number) لجميع البنود المسجلة.');
      return;
    }

    if (existingReportForDate) {
      setValidationError(
        'تم إرسال التقرير اليومي لهذا المشروع في هذا التاريخ بالفعل. يُسمح بتقرير واحد يومياً فقط، ويمكنك تعديل التقرير الحالي بدلاً من إرسال تقرير جديد.'
      );
      return;
    }

    if (duplicateConflicts.length > 0) {
      const first = duplicateConflicts[0];
      const sectionLabel = first.section === 'submitted' ? 'الأعمال المقدمة' : 'الأعمال المستلمة';
      setValidationError(
        first.source === 'same_report'
          ? `لا يمكن إرسال التقرير: رقم التقديم ${first.submittalNumber} (REV ${first.rev}) مكرر داخل قسم ${sectionLabel}.`
          : `لا يمكن إرسال التقرير: رقم التقديم ${first.submittalNumber} (REV ${first.rev}) مسجل مسبقاً في ${sectionLabel} بتاريخ ${first.existingReportDate}. يرجى زيادة رقم المراجعة (REV) أو حذف البند المكرر.`
      );
      return;
    }

    const abortController = new AbortController();
    uploadAbortRef.current = abortController;

    setIsSubmitting(true);
    setUploadProgress(
      pendingAttachments.length > 0
        ? {
            percent: 5,
            currentFileIndex: 1,
            totalFiles: pendingAttachments.length,
            currentFileName: pendingAttachments[0].name,
            uploadedChunks: 0,
            totalChunks: pendingAttachments.length,
            uploadedBytes: 0,
            totalBytes: pendingAttachments.reduce((sum, a) => sum + a.size, 0),
            stage: 'metadata'
          }
        : null
    );

    try {
      await dataService.saveReport(
        {
          projectId: project.id,
          projectName: project.name,
          reportDate,
          senderId: currentUser.id,
          senderName: currentUser.displayName,
          senderEmail: currentUser.email,
          submittedWorks: validSubmitted,
          receivedWorks: validReceived,
          notes: notes.trim(),
          attachments: [],
          status: 'submitted'
        },
        pendingAttachments,
        (progress) => setUploadProgress(progress),
        abortController.signal
      );
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        setValidationError('تم إلغاء رفع الملف.');
      } else if (err instanceof Error && err.message === 'DAILY_REPORT_ALREADY_EXISTS') {
        setValidationError(
          'تم إرسال التقرير اليومي لهذا المشروع في هذا التاريخ بالفعل. يمكنك تعديله وحفظه مباشرة عبر زر «تعديل التقرير المرسل» أدناه أو من تبويب «تقديماتي».'
        );
      } else {
        setValidationError(formatFirestoreError(err));
      }
      uploadAbortRef.current = null;
      setIsSubmitting(false);
      setUploadProgress(null);
      return;
    }

    uploadAbortRef.current = null;
    setIsSubmitting(false);
    setUploadProgress(null);
    setPendingAttachments([]);
    setSubmitSuccess(true);
    setTimeout(() => {
      setSubmitSuccess(false);
      if (onReportSubmitted) {
        onReportSubmitted();
      }
    }, 1800);
  };

  const statusOptions: SubmittalStatusCode[] = ['W', 'A', 'B', 'C', 'D', 'H'];

  if (!canEdit) {
    return (
      <div className="max-w-3xl mx-auto py-10">
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 sm:p-8 border border-violet-200 dark:border-violet-800/80 shadow-xs text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            حسابك في وضع القراءة فقط (VIEW)
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            لا يملك هذا الحساب صلاحية إنشاء أو إرسال التقارير اليومية. يمكنك استعراض وتصدير البيانات والتقارير من التبويبات الأخرى المصرح لك بها.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-16">
      {/* Form Header Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs transition-colors">
        <div className="hidden md:flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                تقرير الأعمال اليومي (Daily Work Report)
              </h2>
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 font-medium">
                نموذج إدارة مراقبة الوثائق (DC) لمطابقة وتقديم الأعمال المستلمة والمقدمة
              </p>
            </div>
          </div>

          {/* Quick Demo Fill & Autosave status */}
          <div className="flex items-center gap-2 self-end sm:self-auto">
            {lastAutosave && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-800">
                <Clock className="w-3.5 h-3.5" />
                <span>حفظ تلقائي {lastAutosave}</span>
              </span>
            )}
            <button
              type="button"
              onClick={loadQuickSample}
              className="text-xs px-2.5 py-1 rounded-md font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/80 dark:text-blue-300 dark:hover:bg-blue-900 transition-colors flex items-center gap-1 border border-blue-200 dark:border-blue-800 cursor-pointer"
              title="تعبئة بيانات تجريبية (مستشفى رافيل 3)"
            >
              <Sparkles className="w-3.5 h-3.5 text-blue-600" />
              <span>تعبئة نموذج تجريبي</span>
            </button>
          </div>
        </div>

        {/* Header Metadata Fields (Project, Date, Sender) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {/* Project Dropdown */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              المشروع / الموقع <span className="text-red-500">*</span>
            </label>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              disabled={accessibleProjects.length === 0}
              className="w-full h-11 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white disabled:opacity-60"
            >
              {accessibleProjects.length === 0 ? (
                <option value="">لا توجد مشاريع مسندة لحسابك</option>
              ) : (
                accessibleProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Date Picker */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              تاريخ التقرير <span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              value={reportDate}
              onChange={(e) => setReportDate(e.target.value)}
              className="w-full h-11 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
            />
          </div>

          {/* Sender Name (Auto from login) */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              مهندس الموقع / مرسل التقرير
            </label>
            <input
              type="text"
              readOnly
              value={currentUser.displayName}
              className="w-full h-11 px-3 text-sm bg-slate-100 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-600 dark:text-slate-400 cursor-not-allowed"
            />
          </div>
        </div>

        {/* Direct Edit Existing / Previous Daily Reports Bar (Visible on Desktop & Mobile) */}
        {canEditDailyReports && selectedProjectId && (
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300">
                <History className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                <span>تعديل التقارير اليومية المرسلة لهذا المشروع</span>
                <span className="px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-950/80 text-violet-800 dark:text-violet-300 font-mono text-[11px]">
                  {editableProjectReports.length}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {existingReportForDate && canEditReportItem(existingReportForDate) && (
                  <button
                    type="button"
                    onClick={() => setEditingTargetReport(existingReportForDate)}
                    className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>تعديل تقرير {reportDate}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsPreviousReportsOpen((prev) => !prev)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    isPreviousReportsOpen
                      ? 'bg-violet-50 dark:bg-violet-950/60 text-violet-800 dark:text-violet-200 border-violet-300 dark:border-violet-700'
                      : 'bg-slate-50 hover:bg-violet-50/80 dark:bg-slate-800/80 dark:hover:bg-violet-950/40 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  <span>{isPreviousReportsOpen ? 'إخفاء قائمة التقارير' : 'تعديل تقرير سابق'}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      isPreviousReportsOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>
            </div>

            {isPreviousReportsOpen && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5">
                {editableProjectReports.length > 4 && (
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={previousReportsSearch}
                      onChange={(e) => setPreviousReportsSearch(e.target.value)}
                      placeholder="ابحث بالتاريخ أو رقم التقديم أو وصف البند أو المرسل..."
                      className="w-full h-9 pr-9 pl-3 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-violet-500 focus:outline-none dark:text-white"
                    />
                  </div>
                )}

                {filteredEditableReports.length === 0 ? (
                  <p className="text-xs text-center text-slate-500 dark:text-slate-400 py-3">
                    {editableProjectReports.length === 0
                      ? 'لا توجد تقارير مرسلة خلال آخر 30 يوماً لهذا المشروع. يمكنك تحميل التقارير الأقدم بالأسفل.'
                      : 'لا توجد تقارير مطابقة للبحث.'}
                  </p>
                ) : (
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-700/70 rounded-lg border border-slate-200/80 dark:border-slate-700/70 bg-white dark:bg-slate-900">
                    {filteredEditableReports.map((rep) => {
                      const isTodayRep = rep.reportDate === todayDateStr;
                      const isCurrentSelectedDate = rep.reportDate === reportDate;
                      return (
                        <div
                          key={rep.id}
                          className={`p-2.5 sm:px-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
                            isCurrentSelectedDate
                              ? 'bg-violet-50/60 dark:bg-violet-950/20'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 font-mono font-bold text-xs text-slate-900 dark:text-white">
                                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>{rep.reportDate}</span>
                              </span>
                              {isTodayRep && (
                                <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
                                  تقرير اليوم
                                </span>
                              )}
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  rep.status === 'reviewed'
                                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300'
                                }`}
                              >
                                {rep.status === 'reviewed' ? 'تمت المراجعة' : 'قيد المراجعة'}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                              <span>
                                مقدم:{' '}
                                <strong className="text-blue-600 dark:text-blue-400 font-mono">
                                  {rep.submittedWorks.length}
                                </strong>
                              </span>
                              <span>•</span>
                              <span>
                                مستلم:{' '}
                                <strong className="text-emerald-600 dark:text-emerald-400 font-mono">
                                  {rep.receivedWorks.length}
                                </strong>
                              </span>
                              {rep.attachments && rep.attachments.length > 0 && (
                                <>
                                  <span>•</span>
                                  <span>{rep.attachments.length} مرفق</span>
                                </>
                              )}
                              <span>•</span>
                              <span className="truncate max-w-[160px]">{rep.senderName}</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setEditingTargetReport(rep)}
                            className="px-3 py-1.5 rounded-lg bg-violet-50 hover:bg-violet-100 dark:bg-violet-950/70 dark:hover:bg-violet-900/70 text-violet-800 dark:text-violet-200 border border-violet-200 dark:border-violet-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>تعديل التقرير</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <LoadOlderButton collectionName="reports" label="تحميل تقارير أقدم للتعديل" />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Empty Assigned Projects Warning */}
      {accessibleProjects.length === 0 && (
        <div className="p-4 bg-violet-50 dark:bg-violet-950/70 border border-violet-300 dark:border-violet-800 rounded-xl text-violet-800 dark:text-violet-300 text-sm flex items-center gap-2.5">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>لم يتم تعيين أي مشاريع أو مواقع لحسابك حتى الآن. يرجى التواصل مع مسؤول النظام لإسناد المشاريع المصرح بها.</span>
        </div>
      )}


      {existingReportForDate && (
        <div className="p-4 bg-violet-50 dark:bg-violet-950/60 border border-violet-300 dark:border-violet-800 rounded-2xl text-violet-900 dark:text-violet-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm">
            <AlertCircle className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">تم إرسال التقرير اليومي لهذا المشروع في هذا التاريخ بالفعل.</p>
              <p className="text-xs opacity-90 mt-0.5">
                يمكنك تعديل بيانات التقرير والمرفقات وحفظ التعديلات لإعادة إرسالها لإدارة مراقبة الوثائق.
              </p>
            </div>
          </div>
          {canEditReportItem(existingReportForDate) && (
            <button
              type="button"
              onClick={() => setEditingTargetReport(existingReportForDate)}
              className="px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs sm:text-sm rounded-xl shadow-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <Pencil className="w-4 h-4" />
              <span>تعديل وحفظ التقرير المرسل</span>
            </button>
          )}
        </div>
      )}

      {editSuccessMsg && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-800 rounded-xl text-emerald-800 dark:text-emerald-300 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
          <span className="font-bold">{editSuccessMsg}</span>
        </div>
      )}

      {/* Validation or Success Banner */}
      {validationError && (
        <div className="p-3.5 bg-red-50 dark:bg-red-950/70 border border-red-300 dark:border-red-800 rounded-xl text-red-700 dark:text-red-300 text-sm flex items-center gap-2">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {submitSuccess && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-800 rounded-xl text-emerald-800 dark:text-emerald-300 text-sm flex items-center gap-2 animate-bounce">
          <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
          <span className="font-bold">
            تم إرسال تقرير الأعمال اليومي بنجاح إلى إدارة مراقبة الوثائق!
          </span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* =========================================================================
            TABLE 1: الأعمال المقدمة (Submitted Works)
            ========================================================================= */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-blue-600" />
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                الأعمال المقدمة (Submitted Works)
              </h3>
              <span className="text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-2 py-0.5 rounded-full font-mono">
                {submittedWorks.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleOpenPasteModal('submitted')}
                className="text-xs sm:text-sm px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/70 dark:hover:bg-blue-900/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                title="نسخ ولصق عدة صفوف مرة واحدة من شيت إكسيل"
              >
                <ClipboardPaste className="w-4 h-4" />
                <span>لصق من إكسيل</span>
              </button>
              <button
                type="button"
                onClick={addSubmittedRow}
                className="text-xs sm:text-sm px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة سطر</span>
              </button>
            </div>
          </div>

          {excelLogIndex && (
            <div className="hidden md:flex px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex-wrap items-center justify-between gap-2">
              <span>مرتبط بشيت اللوج للمشروع: <span className="font-mono text-slate-900 dark:text-white" dir="ltr">{excelLogIndex.fileName}</span></span>
              <span className="text-slate-500 dark:text-slate-400">
                {excelLogIndex.sheetsCount} ورقة • {excelLogIndex.source === 'workbook' ? 'مطابقة كاملة للأكواد' : 'مطابقة مع آخر أكواد الأوراق'}
              </span>
            </div>
          )}

          {submittedConflictByRow.size > 0 && (
            <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>
                تم رصد {submittedConflictByRow.size} رقم تقديم مكرر بنفس المراجعة (REV) في الأعمال المقدمة — يجب معالجتها قبل الإرسال.
              </span>
            </div>
          )}

          {pasteFeedback?.target === 'submitted' && (
            <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>تم لصق {pasteFeedback.count} بند في الأعمال المقدمة بنجاح.</span>
            </div>
          )}

          {/* Mobile Stacked Editable Cards (Zero Horizontal Scroll on Phones) */}
          <div className="md:hidden space-y-2.5">
            {submittedWorks.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500 rounded-xl border border-slate-200 dark:border-slate-800">
                لا توجد بنود في الأعمال المقدمة — يمكنك إضافة سطر أو اللصق من إكسيل أو الاكتفاء بالملاحظات.
              </div>
            ) : (
              submittedWorks.map((row, index) => {
                const conflict = submittedConflictByRow.get(index);
                const logMatch = row.submittalNumber.trim()
                  ? matchSubmittalInExcelLogIndex(excelLogIndex, row.submittalNumber)
                  : null;
                return (
                  <div
                    key={`mob-sub-${row.id}`}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-blue-700 dark:text-blue-400 font-mono">
                        <span>بند #{row.rowNumber}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => removeSubmittedRow(index)}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                        title="حذف هذا السطر"
                        aria-label="حذف هذا السطر"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        البند (Item Description)
                      </label>
                      <input
                        type="text"
                        placeholder="وصف البند..."
                        value={row.itemDescription}
                        onChange={(e) => updateSubmittedRow(index, 'itemDescription', e.target.value)}
                        onPaste={(e) => handleDirectTablePaste(e, 'submitted', index, 'itemDescription')}
                        className="w-full h-10 px-3 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        رقم التقديم (Submittal No.)
                      </label>
                      <input
                        type="text"
                        placeholder="MAS_RAV_IR_STR_0055"
                        value={row.submittalNumber}
                        onChange={(e) => updateSubmittedRow(index, 'submittalNumber', e.target.value)}
                        onPaste={(e) => handleDirectTablePaste(e, 'submitted', index, 'submittalNumber')}
                        className={`w-full h-10 px-3 text-xs bg-white dark:bg-slate-900 border rounded-lg focus:ring-2 focus:outline-none dark:text-white font-submittal font-mono text-left tracking-wide ${
                          conflict
                            ? 'border-rose-500 ring-1 ring-rose-400/60 focus:ring-rose-500'
                            : 'border-slate-200 dark:border-slate-700 focus:ring-blue-500'
                        }`}
                      />
                      {conflict && (
                        <div className="mt-1 text-[10.5px] font-bold text-rose-600 dark:text-rose-400 leading-tight">
                          {conflict.source === 'same_report'
                            ? `مكرر داخل التقرير (REV ${conflict.rev})`
                            : `موجود بتاريخ ${conflict.existingReportDate} (REV ${conflict.rev})`}
                        </div>
                      )}
                      {!conflict && excelLogIndex && row.submittalNumber.trim() && (
                        <div
                          className={`mt-1 text-[10.5px] font-semibold leading-tight ${
                            logMatch
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {logMatch
                            ? `باللوج: ${logMatch.sheetName}${logMatch.statusCode ? ` (${logMatch.statusCode})` : ''}`
                            : 'كود جديد (غير ظاهر باللوج)'}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-12 gap-2">
                      <div className="col-span-4">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                          REV
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="99"
                          value={row.rev}
                          onChange={(e) => updateSubmittedRow(index, 'rev', parseInt(e.target.value) || 0)}
                          className="w-full h-10 px-2 text-xs text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white font-mono"
                        />
                      </div>
                      <div className="col-span-8">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                          الموقف (Status)
                        </label>
                        <select
                          dir="ltr"
                          value={row.status}
                          onChange={(e) => updateSubmittedRow(index, 'status', e.target.value as SubmittalStatusCode)}
                          className={`w-full h-10 px-2 text-xs font-mono font-bold text-center rounded-lg border focus:ring-2 focus:ring-blue-500 focus:outline-none ${
                            SUBMITTAL_STATUS_CONFIG[row.status]?.badgeClass || ''
                          }`}
                        >
                          {statusOptions.map((code) => (
                            <option key={code} value={code} className="bg-white dark:bg-slate-900 text-slate-800 dark:text-white font-mono font-bold">
                              {code}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table Container */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-right border-collapse min-w-[700px]">
              <thead>
                <tr className="bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 text-xs font-bold border-b border-slate-200 dark:border-slate-700">
                  <th className="py-2.5 px-3 w-12 text-center">م</th>
                  <th className="py-2.5 px-3 min-w-[200px]">البند (Item Description)</th>
                  <th className="py-2.5 px-3 w-56 text-left">
                    رقم التقديم (Submittal No. - LTR)
                  </th>
                  <th className="py-2.5 px-3 w-20 text-center">REV</th>
                  <th className="py-2.5 px-3 w-40 text-center">الموقف (Status)</th>
                  <th className="py-2.5 px-2 w-12 text-center">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {submittedWorks.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-5 px-3 text-center text-xs text-slate-400 dark:text-slate-500"
                    >
                      لا توجد بنود في الأعمال المقدمة — يمكنك إضافة سطر أو اللصق من إكسيل أو الاكتفاء بالملاحظات.
                    </td>
                  </tr>
                ) : (
                  submittedWorks.map((row, index) => (
                  <tr
                    key={row.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    {/* م (Auto Number) */}
                    <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                      {row.rowNumber}
                    </td>

                    {/* البند (Description) */}
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        placeholder="مثال: Columns for hydrotherapy (أعمدة مبنى العلاج المائي)"
                        value={row.itemDescription}
                        onChange={(e) => updateSubmittedRow(index, 'itemDescription', e.target.value)}
                        onPaste={(e) => handleDirectTablePaste(e, 'submitted', index, 'itemDescription')}
                        className="w-full px-2.5 py-1.5 text-xs sm:text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
                      />
                    </td>

                    {/* رقم التقديم (LTR font-mono) */}
                    <td className="py-2 px-3">
                      {(() => {
                        const conflict = submittedConflictByRow.get(index);
                        const logMatch = row.submittalNumber.trim()
                          ? matchSubmittalInExcelLogIndex(excelLogIndex, row.submittalNumber)
                          : null;
                        return (
                          <div className="space-y-1">
                            <input
                              type="text"
                              placeholder="MAS_RAV_IR_STR_0055"
                              value={row.submittalNumber}
                              onChange={(e) => updateSubmittedRow(index, 'submittalNumber', e.target.value)}
                              onPaste={(e) => handleDirectTablePaste(e, 'submitted', index, 'submittalNumber')}
                              className={`w-full px-2.5 py-1.5 text-xs sm:text-sm bg-white dark:bg-slate-800 border rounded-lg focus:ring-2 focus:outline-none dark:text-white font-submittal font-mono text-left tracking-wide ${
                                conflict
                                  ? 'border-rose-500 dark:border-rose-500 ring-1 ring-rose-400/60 focus:ring-rose-500'
                                  : 'border-slate-200 dark:border-slate-700 focus:ring-blue-500'
                              }`}
                            />
                            {conflict && (
                              <div className="text-[10px] font-bold text-rose-600 dark:text-rose-400 leading-tight">
                                {conflict.source === 'same_report'
                                  ? `مكرر داخل التقرير (REV ${conflict.rev})`
                                  : `موجود بتاريخ ${conflict.existingReportDate} (REV ${conflict.rev})`}
                              </div>
                            )}
                            {!conflict && excelLogIndex && row.submittalNumber.trim() && (
                              <div
                                className={`text-[10px] font-semibold leading-tight ${
                                  logMatch
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {logMatch
                                  ? `باللوج: ${logMatch.sheetName}${logMatch.statusCode ? ` (${logMatch.statusCode})` : ''}`
                                  : 'كود جديد (غير ظاهر باللوج)'}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>

                    {/* REV (Number) */}
                    <td className="py-2 px-3 text-center">
                      <input
                        type="number"
                        min="0"
                        max="99"
                        value={row.rev}
                        onChange={(e) => updateSubmittedRow(index, 'rev', parseInt(e.target.value) || 0)}
                        className="w-16 px-2 py-1.5 text-xs sm:text-sm text-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white font-mono"
                      />
                    </td>

                    {/* الموقف (Status dropdown with color badge) */}
                    <td className="py-2 px-3 text-center">
                      <select
                        dir="ltr"
                        value={row.status}
                        onChange={(e) => updateSubmittedRow(index, 'status', e.target.value as SubmittalStatusCode)}
                        className={`w-full py-1.5 px-2 text-xs font-mono font-bold text-center rounded-lg border focus:ring-2 focus:ring-blue-500 focus:outline-none transition-colors ${
                          SUBMITTAL_STATUS_CONFIG[row.status]?.badgeClass || ''
                        }`}
                      >
                        {statusOptions.map((code) => (
                          <option key={code} value={code} className="bg-white dark:bg-slate-900 text-slate-800 dark:text-white font-mono font-bold">
                            {code}
                          </option>
                        ))}
                      </select>
                    </td>

                    {/* Delete action */}
                    <td className="py-2 px-2 text-center">
                      <button
                        type="button"
                        onClick={() => removeSubmittedRow(index)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                        title="حذف هذا السطر"
                        aria-label="حذف هذا السطر"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <button
            type="button"
            onClick={addSubmittedRow}
            className="w-full py-2.5 border-2 border-dashed border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 rounded-xl text-xs sm:text-sm font-semibold text-blue-600 dark:text-blue-400 flex items-center justify-center gap-2 hover:bg-blue-50/50 dark:hover:bg-blue-950/20 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ إضافة سطر في الأعمال المقدمة</span>
          </button>
        </div>

        {/* =========================================================================
            TABLE 2: الأعمال المستلمة (Received Works)
            ========================================================================= */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-emerald-600" />
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                الأعمال المستلمة (Received Works)
              </h3>
              <span className="text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-2 py-0.5 rounded-full font-mono">
                {receivedWorks.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleOpenPasteModal('received')}
                className="text-xs sm:text-sm px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                title="نسخ ولصق عدة صفوف مرة واحدة من شيت إكسيل"
              >
                <ClipboardPaste className="w-4 h-4" />
                <span>لصق من إكسيل</span>
              </button>
              <button
                type="button"
                onClick={addReceivedRow}
                className="text-xs sm:text-sm px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة سطر</span>
              </button>
            </div>
          </div>

          {receivedConflictByRow.size > 0 && (
            <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>
                تم رصد {receivedConflictByRow.size} رقم تقديم مكرر بنفس المراجعة (REV) في الأعمال المستلمة — يجب معالجتها قبل الإرسال.
              </span>
            </div>
          )}

          {pasteFeedback?.target === 'received' && (
            <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>تم لصق {pasteFeedback.count} بند في الأعمال المستلمة بنجاح.</span>
            </div>
          )}

          {/* Mobile Stacked Editable Cards for Received Works */}
          <div className="md:hidden space-y-2.5">
            {receivedWorks.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500 rounded-xl border border-slate-200 dark:border-slate-800">
                لا توجد بنود في الأعمال المستلمة — يمكنك إضافة سطر أو اللصق من إكسيل أو الاكتفاء بالملاحظات.
              </div>
            ) : (
              receivedWorks.map((row, index) => {
                const conflict = receivedConflictByRow.get(index);
                const logMatch = row.submittalNumber.trim()
                  ? matchSubmittalInExcelLogIndex(excelLogIndex, row.submittalNumber)
                  : null;
                return (
                  <div
                    key={`mob-rec-${row.id}`}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-700 dark:text-emerald-400 font-mono">
                        <span>بند #{row.rowNumber}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => removeReceivedRow(index)}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                        title="حذف هذا السطر"
                        aria-label="حذف هذا السطر"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        البند (Item Description)
                      </label>
                      <input
                        type="text"
                        placeholder="وصف البند..."
                        value={row.itemDescription}
                        onChange={(e) => updateReceivedRow(index, 'itemDescription', e.target.value)}
                        onPaste={(e) => handleDirectTablePaste(e, 'received', index, 'itemDescription')}
                        className="w-full h-10 px-3 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        رقم التقديم (Submittal No.)
                      </label>
                      <input
                        type="text"
                        placeholder="MAS_RAV_SD_STR_0055"
                        value={row.submittalNumber}
                        onChange={(e) => updateReceivedRow(index, 'submittalNumber', e.target.value)}
                        onPaste={(e) => handleDirectTablePaste(e, 'received', index, 'submittalNumber')}
                        className={`w-full h-10 px-3 text-xs bg-white dark:bg-slate-900 border rounded-lg focus:ring-2 focus:outline-none dark:text-white font-submittal font-mono text-left tracking-wide ${
                          conflict
                            ? 'border-rose-500 ring-1 ring-rose-400/60 focus:ring-rose-500'
                            : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-500'
                        }`}
                      />
                      {conflict && (
                        <div className="mt-1 text-[10.5px] font-bold text-rose-600 dark:text-rose-400 leading-tight">
                          {conflict.source === 'same_report'
                            ? `مكرر داخل التقرير (REV ${conflict.rev})`
                            : `موجود بتاريخ ${conflict.existingReportDate} (REV ${conflict.rev})`}
                        </div>
                      )}
                      {!conflict && excelLogIndex && row.submittalNumber.trim() && (
                        <div
                          className={`mt-1 text-[10.5px] font-semibold leading-tight ${
                            logMatch
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {logMatch
                            ? `باللوج: ${logMatch.sheetName}${logMatch.statusCode ? ` (${logMatch.statusCode})` : ''}`
                            : 'كود جديد (غير ظاهر باللوج)'}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-12 gap-2">
                      <div className="col-span-4">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                          REV
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="99"
                          value={row.rev}
                          onChange={(e) => updateReceivedRow(index, 'rev', parseInt(e.target.value) || 0)}
                          className="w-full h-10 px-2 text-xs text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none dark:text-white font-mono"
                        />
                      </div>
                      <div className="col-span-8">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                          الموقف (Status)
                        </label>
                        <select
                          dir="ltr"
                          value={row.status}
                          onChange={(e) => updateReceivedRow(index, 'status', e.target.value as SubmittalStatusCode)}
                          className={`w-full h-10 px-2 text-xs font-mono font-bold text-center rounded-lg border focus:ring-2 focus:ring-emerald-500 focus:outline-none ${
                            SUBMITTAL_STATUS_CONFIG[row.status]?.badgeClass || ''
                          }`}
                        >
                          {statusOptions.map((code) => (
                            <option key={code} value={code} className="bg-white dark:bg-slate-900 text-slate-800 dark:text-white font-mono font-bold">
                              {code}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table Container */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-right border-collapse min-w-[700px]">
              <thead>
                <tr className="bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 text-xs font-bold border-b border-slate-200 dark:border-slate-700">
                  <th className="py-2.5 px-3 w-12 text-center">م</th>
                  <th className="py-2.5 px-3 min-w-[200px]">البند (Item Description)</th>
                  <th className="py-2.5 px-3 w-56 text-left">
                    رقم التقديم (Submittal No. - LTR)
                  </th>
                  <th className="py-2.5 px-3 w-20 text-center">REV</th>
                  <th className="py-2.5 px-3 w-40 text-center">الموقف (Status)</th>
                  <th className="py-2.5 px-2 w-12 text-center">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {receivedWorks.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-5 px-3 text-center text-xs text-slate-400 dark:text-slate-500"
                    >
                      لا توجد بنود في الأعمال المستلمة — يمكنك إضافة سطر أو اللصق من إكسيل أو الاكتفاء بالملاحظات.
                    </td>
                  </tr>
                ) : (
                  receivedWorks.map((row, index) => (
                  <tr
                    key={row.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    {/* م (Auto Number) */}
                    <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                      {row.rowNumber}
                    </td>

                    {/* البند (Description) */}
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        placeholder="مثال: Columns for hydrotherapy (أعمدة مبنى العلاج المائي)"
                        value={row.itemDescription}
                        onChange={(e) => updateReceivedRow(index, 'itemDescription', e.target.value)}
                        onPaste={(e) => handleDirectTablePaste(e, 'received', index, 'itemDescription')}
                        className="w-full px-2.5 py-1.5 text-xs sm:text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none dark:text-white"
                      />
                    </td>

                    {/* رقم التقديم (LTR font-mono) */}
                    <td className="py-2 px-3">
                      {(() => {
                        const conflict = receivedConflictByRow.get(index);
                        const logMatch = row.submittalNumber.trim()
                          ? matchSubmittalInExcelLogIndex(excelLogIndex, row.submittalNumber)
                          : null;
                        return (
                          <div className="space-y-1">
                            <input
                              type="text"
                              placeholder="MAS_RAV_SD_STR_0055"
                              value={row.submittalNumber}
                              onChange={(e) => updateReceivedRow(index, 'submittalNumber', e.target.value)}
                              onPaste={(e) => handleDirectTablePaste(e, 'received', index, 'submittalNumber')}
                              className={`w-full px-2.5 py-1.5 text-xs sm:text-sm bg-white dark:bg-slate-800 border rounded-lg focus:ring-2 focus:outline-none dark:text-white font-submittal font-mono text-left tracking-wide ${
                                conflict
                                  ? 'border-rose-500 dark:border-rose-500 ring-1 ring-rose-400/60 focus:ring-rose-500'
                                  : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-500'
                              }`}
                            />
                            {conflict && (
                              <div className="text-[10px] font-bold text-rose-600 dark:text-rose-400 leading-tight">
                                {conflict.source === 'same_report'
                                  ? `مكرر داخل التقرير (REV ${conflict.rev})`
                                  : `موجود بتاريخ ${conflict.existingReportDate} (REV ${conflict.rev})`}
                              </div>
                            )}
                            {!conflict && excelLogIndex && row.submittalNumber.trim() && (
                              <div
                                className={`text-[10px] font-semibold leading-tight ${
                                  logMatch
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {logMatch
                                  ? `باللوج: ${logMatch.sheetName}${logMatch.statusCode ? ` (${logMatch.statusCode})` : ''}`
                                  : 'كود جديد (غير ظاهر باللوج)'}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>

                    {/* REV (Number) */}
                    <td className="py-2 px-3 text-center">
                      <input
                        type="number"
                        min="0"
                        max="99"
                        value={row.rev}
                        onChange={(e) => updateReceivedRow(index, 'rev', parseInt(e.target.value) || 0)}
                        className="w-16 px-2 py-1.5 text-xs sm:text-sm text-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none dark:text-white font-mono"
                      />
                    </td>

                    {/* الموقف (Status dropdown with color badge) */}
                    <td className="py-2 px-3 text-center">
                      <select
                        dir="ltr"
                        value={row.status}
                        onChange={(e) => updateReceivedRow(index, 'status', e.target.value as SubmittalStatusCode)}
                        className={`w-full py-1.5 px-2 text-xs font-mono font-bold text-center rounded-lg border focus:ring-2 focus:ring-emerald-500 focus:outline-none transition-colors ${
                          SUBMITTAL_STATUS_CONFIG[row.status]?.badgeClass || ''
                        }`}
                      >
                        {statusOptions.map((code) => (
                          <option key={code} value={code} className="bg-white dark:bg-slate-900 text-slate-800 dark:text-white font-mono font-bold">
                            {code}
                          </option>
                        ))}
                      </select>
                    </td>

                    {/* Delete action */}
                    <td className="py-2 px-2 text-center">
                      <button
                        type="button"
                        onClick={() => removeReceivedRow(index)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                        title="حذف هذا السطر"
                        aria-label="حذف هذا السطر"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <button
            type="button"
            onClick={addReceivedRow}
            className="w-full py-2.5 border-2 border-dashed border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-600 rounded-xl text-xs sm:text-sm font-semibold text-emerald-600 dark:text-emerald-400 flex items-center justify-center gap-2 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ إضافة سطر في الأعمال المستلمة</span>
          </button>
        </div>

        {/* Notes and Attachments Card */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
          <div>
            <label className="hidden md:block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              ملاحظات عامة وتوضيحات الموقع (يمكن الاكتفاء بها في حال عدم وجود تقديمات أو استلامات)
            </label>
            <textarea
              rows={3}
              maxLength={4000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="اكتب أي ملاحظات تتعلق بظروف العمل، تأخير الاستشاري، أو تفاصيل خاصة ببنود اليوم..."
              className="w-full p-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
            />
          </div>

          {/* File Attachments */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                مرفقات التقرير (PDF أو صور الموقع أو Excel)
              </label>
              <span className="hidden md:inline text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                الحد الأقصى: {formatFileSize(MAX_REPORT_ATTACHMENT_SIZE_BYTES)} للملف • حتى {MAX_REPORT_ATTACHMENTS} مرفقات ({pendingAttachments.length}/{MAX_REPORT_ATTACHMENTS})
              </span>
            </div>

            {attachmentError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{attachmentError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <label
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-xl border transition-colors ${
                  isPreparingAttachments || isSubmitting || pendingAttachments.length >= MAX_REPORT_ATTACHMENTS
                    ? 'bg-slate-100 dark:bg-slate-800/50 text-slate-400 border-slate-200 dark:border-slate-800 cursor-not-allowed'
                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 cursor-pointer'
                }`}
              >
                {isPreparingAttachments ? (
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                ) : (
                  <Paperclip className="w-4 h-4" />
                )}
                <span>
                  {isPreparingAttachments ? 'جاري تجهيز الملف...' : 'إرفاق PDF / صورة / Excel / CAD / Word'}
                </span>
                <input
                  type="file"
                  accept="application/pdf,.pdf,image/jpeg,image/png,image/webp,.xlsx,.xls,.xlsm,.xlsb,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,.doc,.docx,.dwg,.dxf,.zip,.rar"
                  multiple
                  disabled={
                    isPreparingAttachments ||
                    isSubmitting ||
                    pendingAttachments.length >= MAX_REPORT_ATTACHMENTS
                  }
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              {pendingAttachments.map((att, idx) => (
                <div
                  key={att.attachmentId}
                  className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-xl text-xs text-blue-900 dark:text-blue-200"
                >
                  {att.kind === 'pdf' ? (
                    <FileText className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  ) : att.kind === 'excel' ? (
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <ImageIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  )}
                  <span className="max-w-[150px] truncate font-semibold" dir="ltr">
                    {att.name}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    ({formatFileSize(att.size)})
                  </span>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() =>
                      setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="text-slate-400 hover:text-red-500 cursor-pointer mr-1 disabled:opacity-40"
                    title="إزالة المرفق"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Upload Progress Bar */}
        {isSubmitting && uploadProgress && (
          <UploadProgressCard
            label={
              uploadProgress.stage === 'metadata'
                ? 'جاري تسجيل بيانات التقرير اليومي...'
                : uploadProgress.stage === 'finalizing'
                  ? 'جاري تأكيد الحفظ وإشعار الإدارة...'
                  : `جاري رفع المرفق ${uploadProgress.currentFileIndex} من ${uploadProgress.totalFiles}: ${uploadProgress.currentFileName}`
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

        {/* Submit Actions Button Bar */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          {existingReportForDate && canEditReportItem(existingReportForDate) ? (
            <button
              type="button"
              onClick={() => setEditingTargetReport(existingReportForDate)}
              className="w-full sm:w-auto px-8 py-3.5 bg-violet-600 hover:bg-violet-700 active:bg-violet-800 text-white font-bold text-sm sm:text-base rounded-xl shadow-md shadow-violet-500/25 flex items-center justify-center gap-2 cursor-pointer transition-all touch-manipulation"
            >
              <Pencil className="w-5 h-5" />
              <span>تعديل التقرير المرسل وحفظ التغييرات</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={
                accessibleProjects.length === 0 ||
                isSubmitting ||
                isPreparingAttachments ||
                duplicateConflicts.length > 0
              }
              className="w-full sm:w-auto px-8 py-3.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-sm sm:text-base rounded-xl shadow-md shadow-blue-500/25 flex items-center justify-center gap-2 cursor-pointer transition-all touch-manipulation disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Save className="w-5 h-5" />
              )}
              <span>
                {isSubmitting
                  ? uploadProgress
                    ? `جاري رفع المرفقات (${uploadProgress.percent}%)...`
                    : 'جاري إرسال التقرير...'
                  : 'إرسال التقرير اليومي للإدارة'}
              </span>
            </button>
          )}
        </div>
      </form>

      {pasteModalTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPasteModalTarget(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-3xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    pasteModalTarget === 'submitted'
                      ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  }`}
                >
                  <ClipboardPaste className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    لصق بنود من إكسيل —{' '}
                    {pasteModalTarget === 'submitted' ? 'الأعمال المقدمة' : 'الأعمال المستلمة'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    انسخ الصفوف من Excel ثم اضغط Ctrl + V في المربع أدناه
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPasteModalTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto">
              {/* Expected Order Hint */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-slate-700 dark:text-slate-300">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold">ترتيب الأعمدة:</span>
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold">
                    1. البند
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold">
                    2. رقم التقديم
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold">
                    3. REV
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold">
                    4. الموقف (W / A / B / C / D)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleReadClipboardIntoModal}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-semibold transition-colors cursor-pointer flex items-center gap-1"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>لصق من الحافظة</span>
                  </button>
                  {pasteRawText && (
                    <button
                      type="button"
                      onClick={() => {
                        setPasteRawText('');
                        setPasteClipboardError(null);
                      }}
                      className="px-2 py-1 rounded-lg text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 font-semibold cursor-pointer"
                    >
                      مسح
                    </button>
                  )}
                </div>
              </div>

              {pasteClipboardError && (
                <div className="px-3 py-2 rounded-xl bg-violet-50 dark:bg-violet-950/60 border border-violet-200 dark:border-violet-800 text-violet-800 dark:text-violet-300 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{pasteClipboardError}</span>
                </div>
              )}

              {/* Paste Textarea */}
              <div>
                <textarea
                  autoFocus
                  rows={5}
                  value={pasteRawText}
                  onChange={(e) => {
                    setPasteRawText(e.target.value);
                    if (pasteClipboardError) setPasteClipboardError(null);
                  }}
                  placeholder={
                    'اضغط Ctrl + V هنا للصق الصفوف المنسوخة من شيت الإكسيل...\nمثال:\nColumns for hydrotherapy\tMAS_RAV_IR_STR_0055\t0\tW'
                  }
                  className="w-full p-3 text-xs sm:text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
                />
              </div>

              {/* Insertion Mode Toggle (only if table already has non-empty items) */}
              {targetHasExistingRows && (
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-bold text-slate-700 dark:text-slate-300">طريقة الإدراج:</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="radio"
                      name="excel-paste-mode"
                      checked={pasteMode === 'append'}
                      onChange={() => setPasteMode('append')}
                      className="accent-blue-600"
                    />
                    <span>إضافة أسفل البنود الحالية</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="radio"
                      name="excel-paste-mode"
                      checked={pasteMode === 'replace'}
                      onChange={() => setPasteMode('replace')}
                      className="accent-blue-600"
                    />
                    <span>استبدال البنود الحالية بالكامل</span>
                  </label>
                </div>
              )}

              {/* Live Preview Table */}
              {parsedModalPreview.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      معاينة البنود المستخرجة
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold">
                      {parsedModalPreview.length} بند جاهز للإدراج
                    </span>
                  </div>
                  <div className="max-h-52 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-right border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                        <tr>
                          <th className="py-2 px-2.5 w-10 text-center">م</th>
                          <th className="py-2 px-2.5">البند</th>
                          <th className="py-2 px-2.5 text-left">رقم التقديم</th>
                          <th className="py-2 px-2.5 w-14 text-center">REV</th>
                          <th className="py-2 px-2.5 w-24 text-center">الموقف</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {parsedModalPreview.map((item) => (
                          <tr
                            key={item.id}
                            className="bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                          >
                            <td className="py-1.5 px-2.5 text-center font-mono text-slate-500">
                              {item.rowNumber}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-800 dark:text-slate-200 max-w-[240px] truncate">
                              {item.itemDescription || (
                                <span className="text-slate-400 italic">بدون وصف</span>
                              )}
                            </td>
                            <td className="py-1.5 px-2.5 text-left font-mono text-slate-800 dark:text-slate-200" dir="ltr">
                              {item.submittalNumber || (
                                <span className="text-violet-600 dark:text-violet-400">—</span>
                              )}
                            </td>
                            <td className="py-1.5 px-2.5 text-center font-mono text-slate-700 dark:text-slate-300">
                              {item.rev}
                            </td>
                            <td className="py-1.5 px-2.5 text-center">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-md border font-bold ${
                                  SUBMITTAL_STATUS_CONFIG[item.status]?.badgeClass || ''
                                }`}
                              >
                                {item.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2 px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80">
              <button
                type="button"
                onClick={() => setPasteModalTarget(null)}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={parsedModalPreview.length === 0}
                onClick={handleConfirmPasteModal}
                className={`px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  pasteModalTarget === 'submitted'
                    ? 'bg-blue-600 hover:bg-blue-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <ClipboardPaste className="w-4 h-4" />
                <span>
                  إدراج {parsedModalPreview.length > 0 ? `(${parsedModalPreview.length} بند)` : 'البنود'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {editingTargetReport && (
        <EditDailyReportModal
          report={editingTargetReport}
          currentUser={currentUser}
          projects={projects}
          reports={allReports}
          onClose={() => setEditingTargetReport(null)}
          onSaved={(updatedTitle) => {
            setEditingTargetReport(null);
            setValidationError(null);
            setEditSuccessMsg(`تم تعديل وحفظ التقرير اليومي (${updatedTitle}) وإرساله للإدارة بنجاح.`);
            setTimeout(() => setEditSuccessMsg(null), 5000);
          }}
        />
      )}
    </div>
  );
};
