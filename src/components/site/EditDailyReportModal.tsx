import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Plus,
  Trash2,
  Save,
  Paperclip,
  AlertCircle,
  MessageSquare,
  Loader2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  ClipboardPaste,
  CheckCircle2
} from 'lucide-react';
import {
  DailyReport,
  Project,
  ReportAttachment,
  SubmittalItem,
  SubmittalStatusCode,
  UserProfile
} from '../../types';
import {
  SUBMITTAL_STATUS_CONFIG,
  MAX_REPORT_ATTACHMENTS,
  MAX_REPORT_ATTACHMENT_SIZE_BYTES
} from '../../config';
import { getAccessibleProjects } from '../../utils/accessControl';
import {
  dataService,
  formatFirestoreError,
  ReportUploadProgress
} from '../../services/dataService';
import { isR2UploadAbortedError } from '../../services/r2Storage';
import {
  prepareReportAttachmentFile,
  PreparedReportAttachment,
  formatFileSize,
  getReportAttachmentKind
} from '../../utils/pdfUtils';
import { UploadProgressCard } from '../common/UploadProgressCard';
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
  report: DailyReport;
  currentUser: UserProfile;
  projects: Project[];
  reports?: DailyReport[];
  onClose: () => void;
  onSaved: (updatedTitle: string) => void;
}

const createEmptyRow = (prefix: string, rowNumber: number, status: SubmittalStatusCode): SubmittalItem => ({
  id: `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
  rowNumber,
  itemDescription: '',
  submittalNumber: '',
  rev: 0,
  status
});

export const EditDailyReportModal: React.FC<Props> = ({
  report,
  currentUser,
  projects,
  reports,
  onClose,
  onSaved
}) => {
  const accessibleProjects = getAccessibleProjects(currentUser, projects);
  const projectOptions =
    accessibleProjects.length > 0
      ? accessibleProjects.some((p) => p.id === report.projectId)
        ? accessibleProjects
        : [
            {
              id: report.projectId,
              name: report.projectName,
              code: '',
              status: 'active' as const,
              createdAt: report.createdAt,
              updatedAt: report.updatedAt
            },
            ...accessibleProjects
          ]
      : [
          {
            id: report.projectId,
            name: report.projectName,
            code: '',
            status: 'active' as const,
            createdAt: report.createdAt,
            updatedAt: report.updatedAt
          }
        ];

  const [selectedProjectId, setSelectedProjectId] = useState<string>(report.projectId);
  const [reportDate, setReportDate] = useState<string>(report.reportDate);
  const [submittedWorks, setSubmittedWorks] = useState<SubmittalItem[]>(() =>
    report.submittedWorks.map((item, idx) => ({ ...item, rowNumber: idx + 1 }))
  );
  const [receivedWorks, setReceivedWorks] = useState<SubmittalItem[]>(() =>
    report.receivedWorks.map((item, idx) => ({ ...item, rowNumber: idx + 1 }))
  );
  const [notes, setNotes] = useState<string>(report.notes || '');
  const [attachments, setAttachments] = useState<ReportAttachment[]>(report.attachments || []);
  const [pendingNewAttachments, setPendingNewAttachments] = useState<PreparedReportAttachment[]>([]);
  const [isPreparingAttachments, setIsPreparingAttachments] = useState<boolean>(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<ReportUploadProgress | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const uploadAbortRef = useRef<AbortController | null>(null);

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
      uploadAbortRef.current?.abort();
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

  const allReports = useMemo(
    () => reports ?? dataService.getReports(),
    [reports, selectedProjectId, report.id]
  );

  // Strict duplicate detection excluding the current report being edited
  const duplicateConflicts = useMemo(
    () =>
      findDuplicateSubmittalConflicts({
        projectId: selectedProjectId,
        submittedWorks,
        receivedWorks,
        existingReports: allReports,
        excludeReportId: report.id
      }),
    [selectedProjectId, submittedWorks, receivedWorks, allReports, report.id]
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

  const statusOptions: SubmittalStatusCode[] = ['W', 'A', 'B', 'C', 'D', 'H'];

  const addSubmittedRow = () => {
    setSubmittedWorks((prev) => [...prev, createEmptyRow('sub', prev.length + 1, 'W')]);
  };

  const updateSubmittedRow = <K extends keyof SubmittalItem>(
    index: number,
    field: K,
    value: SubmittalItem[K]
  ) => {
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

  const addReceivedRow = () => {
    setReceivedWorks((prev) => [...prev, createEmptyRow('rec', prev.length + 1, 'A')]);
  };

  const updateReceivedRow = <K extends keyof SubmittalItem>(
    index: number,
    field: K,
    value: SubmittalItem[K]
  ) => {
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

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setAttachmentError(null);
    const files = Array.from(fileList);
    const currentTotal = attachments.length + pendingNewAttachments.length;
    const remainingSlots = MAX_REPORT_ATTACHMENTS - currentTotal;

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
        setPendingNewAttachments((prev) => [...prev, ...preparedItems].slice(0, MAX_REPORT_ATTACHMENTS));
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    const project = projectOptions.find((p) => p.id === selectedProjectId);
    if (!project) {
      setValidationError('يرجى اختيار المشروع أولاً.');
      return;
    }

    const validSubmitted = submittedWorks
      .filter((s) => s.itemDescription.trim() || s.submittalNumber.trim())
      .map((s, idx) => ({ ...s, rowNumber: idx + 1 }));
    const validReceived = receivedWorks
      .filter((r) => r.itemDescription.trim() || r.submittalNumber.trim())
      .map((r, idx) => ({ ...r, rowNumber: idx + 1 }));

    const trimmedNotes = notes.trim();
    if (validSubmitted.length === 0 && validReceived.length === 0 && !trimmedNotes) {
      setValidationError(
        'يرجى إضافة بند واحد على الأقل في الأعمال المقدمة أو المستلمة، أو كتابة ملاحظات التقرير.'
      );
      return;
    }

    const missingSubmittalNo = [...validSubmitted, ...validReceived].some(
      (item) => !item.submittalNumber.trim()
    );
    if (missingSubmittalNo) {
      setValidationError('يرجى إدخال رقم التقديم (Submittal Number) لجميع البنود المسجلة.');
      return;
    }

    if (duplicateConflicts.length > 0) {
      const first = duplicateConflicts[0];
      const sectionLabel = first.section === 'submitted' ? 'الأعمال المقدمة' : 'الأعمال المستلمة';
      setValidationError(
        first.source === 'same_report'
          ? `لا يمكن حفظ التعديلات: رقم التقديم ${first.submittalNumber} (REV ${first.rev}) مكرر داخل قسم ${sectionLabel}.`
          : `لا يمكن حفظ التعديلات: رقم التقديم ${first.submittalNumber} (REV ${first.rev}) مسجل مسبقاً في ${sectionLabel} بتاريخ ${first.existingReportDate}. يرجى زيادة رقم المراجعة (REV) أو حذف البند المكرر.`
      );
      return;
    }

    const abortController = new AbortController();
    uploadAbortRef.current = abortController;

    setIsSaving(true);
    setUploadProgress(
      pendingNewAttachments.length > 0
        ? {
            percent: 5,
            currentFileIndex: 1,
            totalFiles: pendingNewAttachments.length,
            currentFileName: pendingNewAttachments[0].name,
            uploadedChunks: 0,
            totalChunks: pendingNewAttachments.length,
            uploadedBytes: 0,
            totalBytes: pendingNewAttachments.reduce((sum, a) => sum + a.size, 0),
            stage: 'uploading'
          }
        : null
    );
    try {
      const ok = await dataService.updateDailyReport(
        report.id,
        {
          projectId: project.id,
          projectName: project.name,
          reportDate,
          submittedWorks: validSubmitted,
          receivedWorks: validReceived,
          notes: notes.trim(),
          attachments: attachments.slice(0, MAX_REPORT_ATTACHMENTS)
        },
        pendingNewAttachments,
        (progress) => setUploadProgress(progress),
        abortController.signal
      );

      if (ok) {
        onSaved(`${project.name} (${reportDate})`);
      } else {
        setValidationError('تعذر العثور على التقرير لتحديثه.');
      }
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        setValidationError('تم إلغاء رفع الملف.');
      } else if (err instanceof Error && err.message === 'DAILY_REPORT_ALREADY_EXISTS') {
        setValidationError(
          'يوجد بالفعل تقرير يومي آخر لهذا المشروع في نفس التاريخ المحدد. يُسمح بتقرير واحد يومياً فقط لكل مشروع.'
        );
      } else {
        setValidationError(formatFirestoreError(err));
      }
    } finally {
      uploadAbortRef.current = null;
      setIsSaving(false);
      setUploadProgress(null);
    }
  };

  return (
    <>
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-5 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 w-full max-w-5xl rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[94dvh] sm:max-h-[92vh] flex flex-col sm:my-auto overflow-hidden pb-safe">
        {/* Modal Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base sm:text-lg text-slate-900 dark:text-white">
                تعديل تقرير الأعمال اليومي
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                {report.projectName} — {report.reportDate}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-white rounded-lg cursor-pointer disabled:opacity-50"
            aria-label="إغلاق نافذة التعديل"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {report.adminFeedback && (
            <div className="p-3.5 rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-xs text-violet-900 dark:text-violet-200 flex items-start gap-2.5">
              <MessageSquare className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold block">ملاحظات الإدارة السابقة على هذا التقرير:</span>
                <p className="mt-0.5 leading-relaxed">{report.adminFeedback}</p>
              </div>
            </div>
          )}

          {report.status === 'reviewed' && (
            <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-blue-600 shrink-0" />
              <span>
                ملاحظة: بعد حفظ التعديلات ستعود حالة التقرير إلى «قيد المراجعة لدى DC» ليتم اعتماد النسخة المحدثة.
              </span>
            </div>
          )}

          {validationError && (
            <div className="p-3.5 bg-red-50 dark:bg-red-950/70 border border-red-300 dark:border-red-800 rounded-xl text-red-700 dark:text-red-300 text-xs sm:text-sm flex items-center gap-2">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Project & Date Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                المشروع / الموقع <span className="text-red-500">*</span>
              </label>
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="w-full h-11 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
              >
                {projectOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.code ? ` (${p.code})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                تاريخ التقرير <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                required
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="w-full h-11 px-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
              />
            </div>
          </div>

          {/* Submitted Works Editable Table */}
          <div className="rounded-2xl p-4 border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
                <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  الأعمال المقدمة (Submitted Works)
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenPasteModal('submitted')}
                  className="text-xs px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/70 dark:hover:bg-blue-900/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="نسخ ولصق عدة صفوف مرة واحدة من شيت إكسيل"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>لصق من إكسيل</span>
                </button>
                <button
                  type="button"
                  onClick={addSubmittedRow}
                  className="text-xs px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة سطر</span>
                </button>
              </div>
            </div>

            {excelLogIndex && (
              <div className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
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
                  تم رصد {submittedConflictByRow.size} رقم تقديم مكرر بنفس المراجعة (REV) في الأعمال المقدمة — يجب معالجتها قبل الحفظ.
                </span>
              </div>
            )}

            {pasteFeedback?.target === 'submitted' && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>تم لصق {pasteFeedback.count} بند في الأعمال المقدمة بنجاح.</span>
              </div>
            )}

            {/* Mobile Editable Cards for Submitted Works */}
            <div className="md:hidden space-y-2.5">
              {submittedWorks.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  لا توجد بنود في الأعمال المقدمة — يمكنك إضافة سطر أو اللصق من إكسيل.
                </div>
              ) : (
                submittedWorks.map((row, index) => {
                  const conflict = submittedConflictByRow.get(index);
                  return (
                    <div
                      key={`mob-edit-sub-${row.id}`}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold font-mono text-blue-700 dark:text-blue-400">
                          بند #{index + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeSubmittedRow(index)}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 cursor-pointer"
                          aria-label="حذف السطر"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={row.itemDescription}
                        onChange={(e) => updateSubmittedRow(index, 'itemDescription', e.target.value)}
                        placeholder="وصف البند..."
                        className="w-full h-9 px-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
                      />
                      <input
                        type="text"
                        value={row.submittalNumber}
                        onChange={(e) => updateSubmittedRow(index, 'submittalNumber', e.target.value)}
                        placeholder="MAS_RAV_IR_STR_0055"
                        className={`w-full h-9 px-2.5 text-xs bg-slate-50 dark:bg-slate-800 border rounded-lg focus:ring-2 focus:outline-none dark:text-white font-submittal font-mono text-left ${
                          conflict ? 'border-rose-500' : 'border-slate-200 dark:border-slate-700 focus:ring-blue-500'
                        }`}
                      />
                      {conflict && (
                        <div className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                          {conflict.source === 'same_report'
                            ? `مكرر داخل التقرير (REV ${conflict.rev})`
                            : `موجود بتاريخ ${conflict.existingReportDate} (REV ${conflict.rev})`}
                        </div>
                      )}
                      <div className="grid grid-cols-12 gap-2">
                        <input
                          type="number"
                          min="0"
                          max="99"
                          value={row.rev}
                          onChange={(e) => updateSubmittedRow(index, 'rev', parseInt(e.target.value) || 0)}
                          aria-label="REV"
                          className="col-span-4 h-9 px-2 text-xs text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg font-mono dark:text-white"
                        />
                        <select
                          dir="ltr"
                          value={row.status}
                          onChange={(e) => updateSubmittedRow(index, 'status', e.target.value as SubmittalStatusCode)}
                          className={`col-span-8 h-9 px-2 text-xs font-mono font-bold text-center rounded-lg border ${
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
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <table className="w-full text-right border-collapse min-w-[680px]">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 text-xs font-bold border-b border-slate-200 dark:border-slate-700">
                    <th className="py-2 px-3 w-10 text-center">م</th>
                    <th className="py-2 px-3 min-w-[200px]">البند (Item Description)</th>
                    <th className="py-2 px-3 w-52 text-left">رقم التقديم (Submittal No.)</th>
                    <th className="py-2 px-3 w-20 text-center">REV</th>
                    <th className="py-2 px-3 w-36 text-center">الموقف</th>
                    <th className="py-2 px-2 w-12 text-center">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs sm:text-sm">
                  {submittedWorks.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-4 px-3 text-center text-xs text-slate-400 dark:text-slate-500"
                      >
                        لا توجد بنود في الأعمال المقدمة — يمكنك إضافة سطر أو اللصق من إكسيل.
                      </td>
                    </tr>
                  ) : (
                    submittedWorks.map((row, index) => (
                    <tr key={row.id}>
                      <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                        {index + 1}
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          value={row.itemDescription}
                          onChange={(e) =>
                            updateSubmittedRow(index, 'itemDescription', e.target.value)
                          }
                          onPaste={(e) => handleDirectTablePaste(e, 'submitted', index, 'itemDescription')}
                          placeholder="وصف البند..."
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
                        />
                      </td>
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
                                value={row.submittalNumber}
                                onChange={(e) =>
                                  updateSubmittedRow(index, 'submittalNumber', e.target.value)
                                }
                                onPaste={(e) => handleDirectTablePaste(e, 'submitted', index, 'submittalNumber')}
                                placeholder="MAS_RAV_IR_STR_0055"
                                className={`w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border rounded-lg focus:ring-2 focus:outline-none dark:text-white font-submittal font-mono text-left ${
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
                      <td className="py-2 px-3 text-center">
                        <input
                          type="number"
                          min="0"
                          max="99"
                          value={row.rev}
                          onChange={(e) =>
                            updateSubmittedRow(index, 'rev', parseInt(e.target.value) || 0)
                          }
                          className="w-16 px-2 py-1.5 text-xs text-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white font-mono"
                        />
                      </td>
                      <td className="py-2 px-3 text-center">
                        <select
                          dir="ltr"
                          value={row.status}
                          onChange={(e) =>
                            updateSubmittedRow(
                              index,
                              'status',
                              e.target.value as SubmittalStatusCode
                            )
                          }
                          className={`w-full py-1.5 px-2 text-xs font-mono font-bold text-center rounded-lg border focus:ring-2 focus:ring-blue-500 focus:outline-none ${
                            SUBMITTAL_STATUS_CONFIG[row.status]?.badgeClass || ''
                          }`}
                        >
                          {statusOptions.map((code) => (
                            <option
                              key={code}
                              value={code}
                              className="bg-white dark:bg-slate-900 text-slate-800 dark:text-white font-mono font-bold"
                            >
                              {code}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeSubmittedRow(index)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                          title="حذف السطر"
                          aria-label="حذف السطر"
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
          </div>

          {/* Received Works Editable Table */}
          <div className="rounded-2xl p-4 border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  الأعمال المستلمة (Received Works)
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenPasteModal('received')}
                  className="text-xs px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="نسخ ولصق عدة صفوف مرة واحدة من شيت إكسيل"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>لصق من إكسيل</span>
                </button>
                <button
                  type="button"
                  onClick={addReceivedRow}
                  className="text-xs px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة سطر</span>
                </button>
              </div>
            </div>

            {receivedConflictByRow.size > 0 && (
              <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                <span>
                  تم رصد {receivedConflictByRow.size} رقم تقديم مكرر بنفس المراجعة (REV) في الأعمال المستلمة — يجب معالجتها قبل الحفظ.
                </span>
              </div>
            )}

            {pasteFeedback?.target === 'received' && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>تم لصق {pasteFeedback.count} بند في الأعمال المستلمة بنجاح.</span>
              </div>
            )}

            {/* Mobile Editable Cards for Received Works */}
            <div className="md:hidden space-y-2.5">
              {receivedWorks.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  لا توجد بنود في الأعمال المستلمة — يمكنك إضافة سطر أو اللصق من إكسيل.
                </div>
              ) : (
                receivedWorks.map((row, index) => {
                  const conflict = receivedConflictByRow.get(index);
                  return (
                    <div
                      key={`mob-edit-rec-${row.id}`}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold font-mono text-emerald-700 dark:text-emerald-400">
                          بند #{index + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeReceivedRow(index)}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 cursor-pointer"
                          aria-label="حذف السطر"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={row.itemDescription}
                        onChange={(e) => updateReceivedRow(index, 'itemDescription', e.target.value)}
                        placeholder="وصف البند..."
                        className="w-full h-9 px-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none dark:text-white"
                      />
                      <input
                        type="text"
                        value={row.submittalNumber}
                        onChange={(e) => updateReceivedRow(index, 'submittalNumber', e.target.value)}
                        placeholder="MAS_RAV_SD_STR_0055"
                        className={`w-full h-9 px-2.5 text-xs bg-slate-50 dark:bg-slate-800 border rounded-lg focus:ring-2 focus:outline-none dark:text-white font-submittal font-mono text-left ${
                          conflict ? 'border-rose-500' : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-500'
                        }`}
                      />
                      {conflict && (
                        <div className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                          {conflict.source === 'same_report'
                            ? `مكرر داخل التقرير (REV ${conflict.rev})`
                            : `موجود بتاريخ ${conflict.existingReportDate} (REV ${conflict.rev})`}
                        </div>
                      )}
                      <div className="grid grid-cols-12 gap-2">
                        <input
                          type="number"
                          min="0"
                          max="99"
                          value={row.rev}
                          onChange={(e) => updateReceivedRow(index, 'rev', parseInt(e.target.value) || 0)}
                          aria-label="REV"
                          className="col-span-4 h-9 px-2 text-xs text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg font-mono dark:text-white"
                        />
                        <select
                          dir="ltr"
                          value={row.status}
                          onChange={(e) => updateReceivedRow(index, 'status', e.target.value as SubmittalStatusCode)}
                          className={`col-span-8 h-9 px-2 text-xs font-mono font-bold text-center rounded-lg border ${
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
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <table className="w-full text-right border-collapse min-w-[680px]">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 text-xs font-bold border-b border-slate-200 dark:border-slate-700">
                    <th className="py-2 px-3 w-10 text-center">م</th>
                    <th className="py-2 px-3 min-w-[200px]">البند (Item Description)</th>
                    <th className="py-2 px-3 w-52 text-left">رقم التقديم (Submittal No.)</th>
                    <th className="py-2 px-3 w-20 text-center">REV</th>
                    <th className="py-2 px-3 w-36 text-center">الموقف</th>
                    <th className="py-2 px-2 w-12 text-center">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs sm:text-sm">
                  {receivedWorks.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-4 px-3 text-center text-xs text-slate-400 dark:text-slate-500"
                      >
                        لا توجد بنود في الأعمال المستلمة — يمكنك إضافة سطر أو اللصق من إكسيل.
                      </td>
                    </tr>
                  ) : (
                    receivedWorks.map((row, index) => (
                    <tr key={row.id}>
                      <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                        {index + 1}
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          value={row.itemDescription}
                          onChange={(e) =>
                            updateReceivedRow(index, 'itemDescription', e.target.value)
                          }
                          onPaste={(e) => handleDirectTablePaste(e, 'received', index, 'itemDescription')}
                          placeholder="وصف البند..."
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none dark:text-white"
                        />
                      </td>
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
                                value={row.submittalNumber}
                                onChange={(e) =>
                                  updateReceivedRow(index, 'submittalNumber', e.target.value)
                                }
                                onPaste={(e) => handleDirectTablePaste(e, 'received', index, 'submittalNumber')}
                                placeholder="MAS_RAV_SD_STR_0055"
                                className={`w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border rounded-lg focus:ring-2 focus:outline-none dark:text-white font-submittal font-mono text-left ${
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
                      <td className="py-2 px-3 text-center">
                        <input
                          type="number"
                          min="0"
                          max="99"
                          value={row.rev}
                          onChange={(e) =>
                            updateReceivedRow(index, 'rev', parseInt(e.target.value) || 0)
                          }
                          className="w-16 px-2 py-1.5 text-xs text-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none dark:text-white font-mono"
                        />
                      </td>
                      <td className="py-2 px-3 text-center">
                        <select
                          dir="ltr"
                          value={row.status}
                          onChange={(e) =>
                            updateReceivedRow(
                              index,
                              'status',
                              e.target.value as SubmittalStatusCode
                            )
                          }
                          className={`w-full py-1.5 px-2 text-xs font-mono font-bold text-center rounded-lg border focus:ring-2 focus:ring-emerald-500 focus:outline-none ${
                            SUBMITTAL_STATUS_CONFIG[row.status]?.badgeClass || ''
                          }`}
                        >
                          {statusOptions.map((code) => (
                            <option
                              key={code}
                              value={code}
                              className="bg-white dark:bg-slate-900 text-slate-800 dark:text-white font-mono font-bold"
                            >
                              {code}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeReceivedRow(index)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                          title="حذف السطر"
                          aria-label="حذف السطر"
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
          </div>

          {/* Notes & Attachments */}
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                ملاحظات عامة وتوضيحات الموقع (يمكن الاكتفاء بها في حال عدم وجود تقديمات أو استلامات)
              </label>
              <textarea
                rows={3}
                maxLength={4000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="اكتب أي ملاحظات تتعلق بالتقرير..."
                className="w-full p-3 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white"
              />
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  المرفقات (PDF أو صور أو Excel)
                </label>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  الحد الأقصى: {formatFileSize(MAX_REPORT_ATTACHMENT_SIZE_BYTES)} للملف • حتى {MAX_REPORT_ATTACHMENTS} مرفقات ({attachments.length + pendingNewAttachments.length}/{MAX_REPORT_ATTACHMENTS})
                </span>
              </div>

              {attachmentError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{attachmentError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <label
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors ${
                    isPreparingAttachments ||
                    isSaving ||
                    attachments.length + pendingNewAttachments.length >= MAX_REPORT_ATTACHMENTS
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
                      isSaving ||
                      attachments.length + pendingNewAttachments.length >= MAX_REPORT_ATTACHMENTS
                    }
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>

                {attachments.map((att, idx) => {
                  const kind = getReportAttachmentKind(att);
                  return (
                    <div
                      key={att.id || `${att.name}-${idx}`}
                      className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-xl text-xs text-blue-900 dark:text-blue-200"
                    >
                      {kind === 'pdf' ? (
                        <FileText className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      ) : kind === 'excel' ? (
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      )}
                      <span className="max-w-[150px] truncate font-semibold" dir="ltr">
                        {att.name}
                      </span>
                      {att.size && (
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          ({formatFileSize(att.size)})
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() =>
                          setAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-slate-400 hover:text-red-500 cursor-pointer disabled:opacity-40"
                        title="إزالة المرفق"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}

                {pendingNewAttachments.map((att, idx) => (
                  <div
                    key={att.attachmentId}
                    className="flex items-center gap-2 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-900 dark:text-emerald-200"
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
                    <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                      ({formatFileSize(att.size)} • جديد)
                    </span>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() =>
                        setPendingNewAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-slate-400 hover:text-red-500 cursor-pointer disabled:opacity-40"
                      title="إزالة المرفق"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {isSaving && uploadProgress && (
            <UploadProgressCard
              compact
              label={
                uploadProgress.stage === 'finalizing'
                  ? 'جاري حفظ تعديلات التقرير...'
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

          {/* Modal Footer */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isSaving || isPreparingAttachments || duplicateConflicts.length > 0}
              className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs sm:text-sm rounded-xl shadow-xs flex items-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {uploadProgress
                      ? `جاري الرفع (${uploadProgress.percent}%)...`
                      : 'جاري حفظ التعديلات...'}
                  </span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>حفظ تعديلات التقرير</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>

    {/* Excel Bulk Paste Modal */}
    {pasteModalTarget && (
      <div
        className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
        onClick={() => setPasteModalTarget(null)}
      >
        <div
          className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden pb-safe"
          onClick={(e) => e.stopPropagation()}
          dir="rtl"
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

            {/* Insertion Mode Toggle */}
            {targetHasExistingRows && (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-bold text-slate-700 dark:text-slate-300">طريقة الإدراج:</span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="radio"
                    name="edit-excel-paste-mode"
                    checked={pasteMode === 'append'}
                    onChange={() => setPasteMode('append')}
                    className="accent-blue-600"
                  />
                  <span>إضافة أسفل البنود الحالية</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="radio"
                    name="edit-excel-paste-mode"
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
                          <td
                            className="py-1.5 px-2.5 text-left font-mono text-slate-800 dark:text-slate-200"
                            dir="ltr"
                          >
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
    </>
  );
};
