import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Wallet,
  Plus,
  Paperclip,
  FileText,
  Image as ImageIcon,
  Eye,
  Download,
  Trash2,
  Edit2,
  CheckCircle2,
  XCircle,
  Check,
  RotateCcw,
  Clock,
  Search,
  Calendar,
  X,
  Loader2,
  AlertCircle,
  FileSpreadsheet,
  User as UserIcon,
  Receipt
} from 'lucide-react';
import {
  PersonalExpense,
  PersonalExpenseStatus,
  ReportAttachment,
  UserProfile
} from '../../types';
import { dataService } from '../../services/dataService';
import { isR2UploadAbortedError, R2UploadProgressMeta } from '../../services/r2Storage';
import { getTodayDateStr } from '../../seedData';
import { canUserEdit } from '../../utils/accessControl';
import {
  formatFileSize,
  getReportAttachmentKind,
  prepareReportAttachmentFile,
  PreparedReportAttachment
} from '../../utils/pdfUtils';
import { GlassKpiStage, GlassKpiCard } from './GlassKpiCards';
import { UploadProgressCard } from './UploadProgressCard';
import { MobileFilterDrawer } from './MobileFilterDrawer';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

interface MyExpensesViewProps {
  currentUser: UserProfile;
  expenses: PersonalExpense[];
  users: UserProfile[];
}

const QUICK_EXPENSE_PRESETS = [
  'مواصلات',
  'أوبر / كريم',
  'فاتورة نت',
  'شحن / رصيد',
  'طباعة وتصوير',
  'مستلزمات مكتب'
];

function getExpenseStatus(exp: PersonalExpense): PersonalExpenseStatus {
  if (exp.reviewStatus === 'approved' || exp.reviewStatus === 'rejected' || exp.reviewStatus === 'pending') {
    return exp.reviewStatus;
  }
  return exp.isSettled ? 'approved' : 'pending';
}

function getExpenseStatusLabel(status: PersonalExpenseStatus): string {
  if (status === 'approved') return 'موافق عليه';
  if (status === 'rejected') return 'مرفوض';
  return 'قيد المراجعة';
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(value);
}

export const MyExpensesView: React.FC<MyExpensesViewProps> = ({
  currentUser,
  expenses,
  users
}) => {
  const isAdmin = currentUser.role === 'admin';
  const canEdit = canUserEdit(currentUser);

  // Quick-add form state
  const [expenseDate, setExpenseDate] = useState<string>(() => getTodayDateStr());
  const [description, setDescription] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [preparedReceipt, setPreparedReceipt] = useState<PreparedReportAttachment | null>(null);
  const [isPreparingFile, setIsPreparingFile] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [uploadPercent, setUploadPercent] = useState<number>(0);
  const [uploadMeta, setUploadMeta] = useState<R2UploadProgressMeta | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const createAbortRef = useRef<AbortController | null>(null);

  // Filters state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [selectedUserId, setSelectedUserId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | PersonalExpenseStatus>('all');

  // Row actions state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);

  // Reject reason modal state (Admin)
  const [rejectingExpense, setRejectingExpense] = useState<PersonalExpense | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [isSubmittingReject, setIsSubmittingReject] = useState<boolean>(false);

  // Edit modal state
  const [editingExpense, setEditingExpense] = useState<PersonalExpense | null>(null);
  const [editDate, setEditDate] = useState<string>('');
  const [editDescription, setEditDescription] = useState<string>('');
  const [editAmount, setEditAmount] = useState<string>('');
  const [editNewReceipt, setEditNewReceipt] = useState<PreparedReportAttachment | null>(null);
  const [editRemoveReceipt, setEditRemoveReceipt] = useState<boolean>(false);
  const [isPreparingEditFile, setIsPreparingEditFile] = useState<boolean>(false);
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const [editUploadPercent, setEditUploadPercent] = useState<number>(0);
  const [editUploadMeta, setEditUploadMeta] = useState<R2UploadProgressMeta | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);
  const editAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      createAbortRef.current?.abort();
      editAbortRef.current?.abort();
    };
  }, []);

  // Receipt preview modal state
  const [previewState, setPreviewState] = useState<{
    expense: PersonalExpense;
    url: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  // Visible expenses (owner sees own; admin sees all)
  const visibleBaseExpenses = useMemo(() => {
    if (isAdmin) return expenses;
    return expenses.filter((e) => e.userId === currentUser.id);
  }, [expenses, isAdmin, currentUser.id]);

  // Distinct spenders for Admin filter
  const spenderOptions = useMemo(() => {
    if (!isAdmin) return [];
    const map = new Map<string, string>();
    map.set(currentUser.id, currentUser.displayName || currentUser.email);
    visibleBaseExpenses.forEach((e) => {
      if (!map.has(e.userId)) {
        const u = users.find((usr) => usr.id === e.userId);
        map.set(e.userId, u?.displayName || e.userName || 'مستخدم');
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [isAdmin, visibleBaseExpenses, users, currentUser]);

  // Filtered expenses
  const filteredExpenses = useMemo(() => {
    const pq = prepareSmartSearchQuery(searchQuery);
    return visibleBaseExpenses.filter((exp) => {
      const status = getExpenseStatus(exp);
      if (isAdmin && selectedUserId === 'mine' && exp.userId !== currentUser.id) {
        return false;
      }
      if (isAdmin && selectedUserId !== 'all' && selectedUserId !== 'mine' && exp.userId !== selectedUserId) {
        return false;
      }
      if (dateFrom && exp.expenseDate < dateFrom) return false;
      if (dateTo && exp.expenseDate > dateTo) return false;
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (pq.norm) {
        const matched = matchesSmartSearch(pq, [
          exp.description,
          exp.userName,
          exp.expenseDate,
          exp.reviewNote
        ]);
        if (!matched) return false;
      }
      return true;
    });
  }, [
    visibleBaseExpenses,
    isAdmin,
    selectedUserId,
    currentUser.id,
    dateFrom,
    dateTo,
    statusFilter,
    searchQuery
  ]);

  // Summary metrics
  const summary = useMemo(() => {
    let totalAmount = 0;
    let approvedAmount = 0;
    let approvedCount = 0;
    let pendingAmount = 0;
    let pendingCount = 0;
    let rejectedAmount = 0;
    let rejectedCount = 0;
    let receiptsCount = 0;

    filteredExpenses.forEach((exp) => {
      const amt = Number(exp.amount) || 0;
      const status = getExpenseStatus(exp);
      totalAmount += amt;
      if (status === 'approved') {
        approvedAmount += amt;
        approvedCount += 1;
      } else if (status === 'rejected') {
        rejectedAmount += amt;
        rejectedCount += 1;
      } else {
        pendingAmount += amt;
        pendingCount += 1;
      }
      if (exp.receipt) {
        receiptsCount += 1;
      }
    });

    return {
      totalAmount,
      approvedAmount,
      approvedCount,
      pendingAmount,
      pendingCount,
      rejectedAmount,
      rejectedCount,
      receiptsCount,
      count: filteredExpenses.length
    };
  }, [filteredExpenses]);

  const handleSelectReceiptFile = async (
    file: File | undefined,
    target: 'create' | 'edit'
  ) => {
    if (!file) return;
    if (target === 'create') {
      setFormError(null);
      setIsPreparingFile(true);
    } else {
      setEditError(null);
      setIsPreparingEditFile(true);
    }

    try {
      const prepared = await prepareReportAttachmentFile(file);
      if (prepared.kind !== 'image' && prepared.kind !== 'pdf') {
        throw new Error('يُسمح فقط بإرفاق صور الفواتير (JPG / PNG / WebP) أو ملفات PDF.');
      }
      if (target === 'create') {
        setPreparedReceipt(prepared);
      } else {
        setEditNewReceipt(prepared);
        setEditRemoveReceipt(false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر قراءة ملف الفاتورة.';
      if (target === 'create') {
        setFormError(msg);
      } else {
        setEditError(msg);
      }
    } finally {
      if (target === 'create') {
        setIsPreparingFile(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      } else {
        setIsPreparingEditFile(false);
        if (editFileInputRef.current) editFileInputRef.current.value = '';
      }
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || isSubmitting) return;
    setFormError(null);
    setFormSuccess(null);

    const parsedAmount = parseFloat(amountInput);
    if (!description.trim()) {
      setFormError('يرجى كتابة بيان المصروف (مثال: مواصلات أو فاتورة نت).');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }

    const abortController = new AbortController();
    createAbortRef.current = abortController;

    setIsSubmitting(true);
    setUploadPercent(preparedReceipt ? 5 : 0);
    setUploadMeta(
      preparedReceipt
        ? { loadedBytes: 0, totalBytes: preparedReceipt.size, percent: 5 }
        : null
    );
    try {
      await dataService.addPersonalExpense(
        {
          expenseDate: expenseDate || getTodayDateStr(),
          description: description.trim(),
          amount: parsedAmount,
          receiptFile: preparedReceipt
        },
        (pct, meta) => {
          setUploadPercent(pct);
          if (meta) setUploadMeta(meta);
        },
        abortController.signal
      );
      setDescription('');
      setAmountInput('');
      setPreparedReceipt(null);
      setExpenseDate(getTodayDateStr());
      setFormSuccess('تم تسجيل المصروف بنجاح وإرساله للمراجعة.');
      window.setTimeout(() => setFormSuccess(null), 3500);
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        setFormError('تم إلغاء رفع الملف.');
      } else {
        setFormError(err instanceof Error ? err.message : 'تعذر حفظ المصروف.');
      }
    } finally {
      createAbortRef.current = null;
      setIsSubmitting(false);
      setUploadPercent(0);
      setUploadMeta(null);
    }
  };

  const openEditModal = (exp: PersonalExpense) => {
    setEditingExpense(exp);
    setEditDate(exp.expenseDate);
    setEditDescription(exp.description);
    setEditAmount(String(exp.amount));
    setEditNewReceipt(null);
    setEditRemoveReceipt(false);
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExpense || isSavingEdit) return;
    setEditError(null);

    const parsedAmount = parseFloat(editAmount);
    if (!editDescription.trim()) {
      setEditError('يرجى كتابة بيان المصروف.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setEditError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }

    const abortController = new AbortController();
    editAbortRef.current = abortController;

    setIsSavingEdit(true);
    setEditUploadPercent(editNewReceipt ? 5 : 0);
    setEditUploadMeta(
      editNewReceipt
        ? { loadedBytes: 0, totalBytes: editNewReceipt.size, percent: 5 }
        : null
    );
    try {
      await dataService.updatePersonalExpense(
        editingExpense.id,
        {
          expenseDate: editDate || editingExpense.expenseDate,
          description: editDescription.trim(),
          amount: parsedAmount,
          newReceiptFile: editNewReceipt,
          removeReceipt: editRemoveReceipt
        },
        (pct, meta) => {
          setEditUploadPercent(pct);
          if (meta) setEditUploadMeta(meta);
        },
        abortController.signal
      );
      setEditingExpense(null);
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        setEditError('تم إلغاء رفع الملف.');
      } else {
        setEditError(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
      }
    } finally {
      editAbortRef.current = null;
      setIsSavingEdit(false);
      setEditUploadPercent(0);
      setEditUploadMeta(null);
    }
  };

  const handleReviewStatus = async (
    exp: PersonalExpense,
    nextStatus: PersonalExpenseStatus,
    note?: string
  ) => {
    if (!isAdmin || !canEdit || busyRowId) return;
    setBusyRowId(exp.id);
    try {
      await dataService.reviewPersonalExpense(exp.id, nextStatus, note);
    } catch {
      // handled in dataService
    } finally {
      setBusyRowId(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingExpense || isSubmittingReject) return;
    setIsSubmittingReject(true);
    try {
      await dataService.reviewPersonalExpense(
        rejectingExpense.id,
        'rejected',
        rejectReason.trim() || undefined
      );
      setRejectingExpense(null);
      setRejectReason('');
    } catch {
      // handled in dataService
    } finally {
      setIsSubmittingReject(false);
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    if (!canEdit || busyRowId) return;
    setBusyRowId(expenseId);
    try {
      await dataService.deletePersonalExpense(expenseId);
      setConfirmDeleteId(null);
    } catch {
      // handled in dataService
    } finally {
      setBusyRowId(null);
    }
  };

  const handlePreviewReceipt = async (exp: PersonalExpense) => {
    if (!exp.receipt) return;
    setPreviewState({ expense: exp, url: null, loading: true, error: null });
    try {
      const url = await dataService.fetchExpenseReceiptUrl(exp.id, exp.receipt);
      setPreviewState({ expense: exp, url, loading: false, error: null });
    } catch (err) {
      setPreviewState({
        expense: exp,
        url: null,
        loading: false,
        error: err instanceof Error ? err.message : 'تعذر تحميل ملف الفاتورة.'
      });
    }
  };

  const handleDownloadReceipt = async (exp: PersonalExpense, existingUrl?: string | null) => {
    if (!exp.receipt) return;
    try {
      const url = existingUrl || (await dataService.fetchExpenseReceiptUrl(exp.id, exp.receipt));
      const link = document.createElement('a');
      link.href = url;
      link.download = exp.receipt.name || `receipt-${exp.expenseDate}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      // ignore download errors
    }
  };

  const handleExportExcel = async () => {
    if (filteredExpenses.length === 0) return;
    const XLSX = await import('xlsx');

    const rows = filteredExpenses.map((exp, idx) => {
      const status = getExpenseStatus(exp);
      return {
        'م': idx + 1,
        'التاريخ': exp.expenseDate,
        ...(isAdmin ? { 'المستخدم': exp.userName } : {}),
        'البيان': exp.description,
        'المبلغ (ج.م)': exp.amount,
        'الفاتورة': exp.receipt ? 'مرفقة' : 'بدون فاتورة',
        'الحالة': getExpenseStatusLabel(status),
        'ملاحظة الإدارة': exp.reviewNote || ''
      };
    });

    rows.push({
      'م': '' as unknown as number,
      'التاريخ': '',
      ...(isAdmin ? { 'المستخدم': '' } : {}),
      'البيان': `إجمالي المصاريف المعروضة (${summary.count} بند)`,
      'المبلغ (ج.م)': Math.round(summary.totalAmount * 100) / 100,
      'الفاتورة': `${summary.receiptsCount} فاتورة`,
      'الحالة': `موافق عليه: ${formatCurrency(summary.approvedAmount)} ج.م`,
      'ملاحظة الإدارة': `قيد المراجعة: ${formatCurrency(summary.pendingAmount)} ج.م | مرفوض: ${formatCurrency(summary.rejectedAmount)} ج.م`
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    workbook.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(workbook, worksheet, 'مصاريفي');
    const fileDate = getTodayDateStr();
    XLSX.writeFile(workbook, `expenses-${fileDate}.xlsx`);
  };

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      dateFrom ||
      dateTo ||
      (isAdmin && selectedUserId !== 'all') ||
      statusFilter !== 'all'
  );

  const renderReceiptTypeIcon = (receipt?: ReportAttachment) => {
    if (!receipt) return null;
    const kind = getReportAttachmentKind(receipt);
    if (kind === 'pdf') return <FileText className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
    return <ImageIcon className="w-3.5 h-3.5 text-blue-500 shrink-0" />;
  };

  const renderStatusBadge = (status: PersonalExpenseStatus) => {
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>موافق عليه</span>
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
          <XCircle className="w-3.5 h-3.5" />
          <span>مرفوض</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-violet-50 dark:bg-violet-950/50 text-violet-800 dark:text-violet-300 border border-violet-200 dark:border-violet-800">
        <Clock className="w-3.5 h-3.5" />
        <span>قيد المراجعة</span>
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Summary KPIs */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                مصاريفي
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAdmin
                  ? 'مراجعة والموافقة على مصاريف الموقع أو رفضها، وتسجيل مصاريفك اليومية'
                  : 'سجل مصاريفك اليومية البسيطة (مواصلات، أوبر، فاتورة نت...) مع إرفاق الفاتورة'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredExpenses.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>تصدير Excel</span>
          </button>
        </div>

        <GlassKpiStage columns={4} ariaLabel="ملخص المصاريف">
          <GlassKpiCard
            title="موافق عليه (معتمد)"
            value={formatCurrency(summary.approvedAmount)}
            unit="ج.م"
            note={`${summary.approvedCount} بند معتمد`}
            icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
            tint="emerald"
            tintedNumber
            isSelected={statusFilter === 'approved'}
            onClick={() =>
              setStatusFilter((prev) => (prev === 'approved' ? 'all' : 'approved'))
            }
          />

          <GlassKpiCard
            title="قيد المراجعة"
            value={formatCurrency(summary.pendingAmount)}
            unit="ج.م"
            note={`${summary.pendingCount} بند بانتظار القرار`}
            icon={<Clock className="w-[18px] h-[18px]" />}
            tint="amber"
            isSelected={statusFilter === 'pending'}
            onClick={() =>
              setStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'))
            }
          />

          <GlassKpiCard
            title="مرفوض"
            value={formatCurrency(summary.rejectedAmount)}
            unit="ج.م"
            note={`${summary.rejectedCount} بند مرفوض`}
            icon={<XCircle className="w-[18px] h-[18px]" />}
            tint="red"
            tintedNumber={summary.rejectedAmount > 0}
            isSelected={statusFilter === 'rejected'}
            onClick={() =>
              setStatusFilter((prev) => (prev === 'rejected' ? 'all' : 'rejected'))
            }
          />

          <GlassKpiCard
            title={`إجمالي الكل${hasActiveFilters ? ' (حسب الفلتر)' : ''}`}
            value={formatCurrency(summary.totalAmount)}
            unit="ج.م"
            note={`${summary.count} بند • ${summary.receiptsCount} فاتورة مرفقة`}
            icon={<Wallet className="w-[18px] h-[18px]" />}
            tint="blue"
            calmGrayNote
            isSelected={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
          />
        </GlassKpiStage>
      </div>

      {/* Fast Add Expense Card */}
      {canEdit && (
        <form
          onSubmit={handleCreateExpense}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-600" />
              <span>تسجيل مصروف جديد</span>
            </h3>

            {/* Quick-fill shortcuts */}
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_EXPENSE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDescription(preset)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                    description === preset
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {formError && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {formSuccess && (
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{formSuccess}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
            {/* Date */}
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                التاريخ
              </label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Description */}
            <div className="lg:col-span-4">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                البيان / سبب الصرف <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={300}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="مثال: مواصلات للموقع، رحلة أوبر، فاتورة نت..."
                className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Amount */}
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                المبلغ (ج.م) <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                required
                step="0.01"
                min="0.01"
                max="10000000"
                dir="ltr"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="0.00"
                className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-left text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Receipt Attachment */}
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                الفاتورة (اختياري · الحد الأقصى: 50.00 MB)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
                onChange={(e) => handleSelectReceiptFile(e.target.files?.[0], 'create')}
                className="hidden"
              />
              {preparedReceipt ? (
                <div className="h-10 px-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-300 dark:border-blue-800 flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {preparedReceipt.kind === 'pdf' ? (
                      <FileText className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    ) : (
                      <ImageIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    )}
                    <span
                      className="text-[11px] font-bold text-blue-800 dark:text-blue-200 truncate"
                      title={`${preparedReceipt.name} (${formatFileSize(preparedReceipt.size)})`}
                    >
                      {preparedReceipt.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreparedReceipt(null)}
                    className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                    title="إزالة المرفق"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={isPreparingFile || isSubmitting}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-dashed border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isPreparingFile ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      <span>جاري التجهيز...</span>
                    </>
                  ) : (
                    <>
                      <Paperclip className="w-3.5 h-3.5 text-blue-600" />
                      <span>إرفاق صورة / PDF</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Submit button */}
            <div className="lg:col-span-2">
              <button
                type="submit"
                disabled={isSubmitting || isPreparingFile}
                className="w-full h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold shadow-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{uploadPercent > 0 ? `${uploadPercent}%` : 'جاري الحفظ...'}</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>إضافة</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {isSubmitting && preparedReceipt && (uploadPercent > 0 || uploadMeta) && (
            <UploadProgressCard
              compact
              label={
                uploadPercent >= 95
                  ? 'جاري حفظ المصروف...'
                  : `جاري رفع الفاتورة: ${preparedReceipt.name}`
              }
              percent={uploadPercent}
              uploadedBytes={uploadMeta?.loadedBytes}
              totalBytes={uploadMeta?.totalBytes ?? preparedReceipt.size}
              bytesPerSecond={uploadMeta?.bytesPerSecond}
              etaSeconds={uploadMeta?.etaSeconds}
              canCancel={uploadPercent < 95}
              onCancel={() => createAbortRef.current?.abort()}
            />
          )}
        </form>
      )}

      {/* Filters & Expenses List */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {/* Filter bar */}
        <div className="p-3 sm:p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
          <MobileFilterDrawer
            activeCount={
              (searchQuery.trim() ? 1 : 0) +
              (dateFrom ? 1 : 0) +
              (dateTo ? 1 : 0) +
              (isAdmin && selectedUserId !== 'all' ? 1 : 0) +
              (statusFilter !== 'all' ? 1 : 0)
            }
            label="تصفية وبحث المصاريف"
            onReset={() => {
              setSearchQuery('');
              setDateFrom('');
              setDateTo('');
              setSelectedUserId('all');
              setStatusFilter('all');
            }}
          >
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5">
              <div className="relative flex-1 min-w-0 sm:min-w-[180px]">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث في البيان..."
                  className="w-full h-9 pr-8 pl-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
              </div>

              {isAdmin && (
                <div className="flex items-center gap-1.5">
                  <UserIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    className="w-full sm:w-auto h-9 px-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="all">جميع المستخدمين</option>
                    <option value="mine">مصاريفي فقط</option>
                    {spenderOptions.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 sm:flex sm:items-center gap-1.5">
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    title="من تاريخ"
                    className="w-full sm:w-auto h-9 px-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <span className="text-[11px] text-slate-400 hidden sm:inline">إلى</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  title="إلى تاريخ"
                  className="w-full sm:w-auto h-9 px-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | PersonalExpenseStatus)}
                className="w-full sm:w-auto h-9 px-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">كل الحالات</option>
                <option value="pending">قيد المراجعة</option>
                <option value="approved">موافق عليه</option>
                <option value="rejected">مرفوض</option>
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setDateFrom('');
                    setDateTo('');
                    setSelectedUserId('all');
                    setStatusFilter('all');
                  }}
                  className="h-9 px-2.5 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                >
                  مسح الفلاتر
                </button>
              )}
            </div>
          </MobileFilterDrawer>
        </div>

        {/* Live Filtered Total Strip */}
        <div className="px-4 py-3 bg-blue-50/80 dark:bg-blue-950/30 border-b border-blue-200/70 dark:border-blue-900/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-8 h-8 rounded-lg bg-blue-600/15 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                {hasActiveFilters ? 'إجمالي المصاريف حسب الفلتر:' : 'إجمالي المصاريف المعروضة:'}
              </span>
              <span className="text-lg sm:text-xl font-black font-mono text-blue-700 dark:text-blue-300">
                {formatCurrency(summary.totalAmount)}
              </span>
              <span className="text-xs font-extrabold text-blue-600/80 dark:text-blue-400">ج.م</span>
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                ({summary.count} {summary.count === 1 ? 'بند' : 'بنود'})
              </span>
            </div>
          </div>

          {summary.count > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/80">
                <span>موافق عليه:</span>
                <span className="font-mono font-extrabold">{formatCurrency(summary.approvedAmount)}</span>
                <span>ج.م</span>
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-50 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 border border-violet-200/80 dark:border-violet-800/80">
                <span>قيد المراجعة:</span>
                <span className="font-mono font-extrabold">{formatCurrency(summary.pendingAmount)}</span>
                <span>ج.م</span>
              </span>
              {summary.rejectedCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/80">
                  <span>مرفوض:</span>
                  <span className="font-mono font-extrabold">{formatCurrency(summary.rejectedAmount)}</span>
                  <span>ج.م</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Empty State */}
        {filteredExpenses.length === 0 ? (
          <div className="py-14 px-4 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto mb-3">
              <Receipt className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
              {hasActiveFilters ? 'لا توجد مصاريف مطابقة للبحث' : 'لا توجد مصاريف مسجلة بعد'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {hasActiveFilters
                ? 'جرّب تغيير التاريخ أو مسح الفلاتر'
                : 'ابدأ بإضافة أول مصروف من النموذج أعلاه مع إرفاق صورة الفاتورة إن وجدت'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-right text-xs sm:text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] font-extrabold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap">التاريخ</th>
                    {isAdmin && <th className="py-3 px-4 whitespace-nowrap">المستخدم</th>}
                    <th className="py-3 px-4">البيان</th>
                    <th className="py-3 px-4 whitespace-nowrap">المبلغ</th>
                    <th className="py-3 px-4 whitespace-nowrap">الفاتورة</th>
                    <th className="py-3 px-4 whitespace-nowrap">الحالة / القرار</th>
                    <th className="py-3 px-4 whitespace-nowrap text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredExpenses.map((exp) => {
                    const status = getExpenseStatus(exp);
                    const isOwner = exp.userId === currentUser.id;
                    const canModifyRow = canEdit && (isAdmin || (isOwner && status !== 'approved'));
                    const isBusy = busyRowId === exp.id;

                    return (
                      <tr
                        key={exp.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {exp.expenseDate}
                        </td>
                        {isAdmin && (
                          <td className="py-3 px-4 text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {exp.userName}
                          </td>
                        )}
                        <td className="py-3 px-4 max-w-md">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {exp.description}
                          </div>
                          {exp.reviewNote && (
                            <div
                              className={`mt-1 text-[11px] font-semibold ${
                                status === 'rejected'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {status === 'rejected' ? 'سبب الرفض: ' : 'ملاحظة الإدارة: '}
                              {exp.reviewNote}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-mono font-extrabold text-slate-900 dark:text-white">
                            {formatCurrency(exp.amount)}
                          </span>{' '}
                          <span className="text-[11px] font-bold text-slate-500">ج.م</span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {exp.receipt ? (
                            <button
                              type="button"
                              onClick={() => handlePreviewReceipt(exp)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800 text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              {renderReceiptTypeIcon(exp.receipt)}
                              <span>عرض الفاتورة</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">بدون فاتورة</span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {renderStatusBadge(status)}

                            {isAdmin && canEdit && (
                              <div className="flex items-center gap-1">
                                {status !== 'approved' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleReviewStatus(exp, 'approved')}
                                    title="الموافقة على المصروف"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>موافقة</span>
                                  </button>
                                )}
                                {status !== 'rejected' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setRejectingExpense(exp);
                                      setRejectReason(exp.reviewNote || '');
                                    }}
                                    title="رفض المصروف"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                    <span>رفض</span>
                                  </button>
                                )}
                                {status !== 'pending' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleReviewStatus(exp, 'pending')}
                                    title="إعادة إلى قيد المراجعة"
                                    className="p-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-950/40 transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {canModifyRow ? (
                            confirmDeleteId === exp.id ? (
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleDeleteExpense(exp.id)}
                                  className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  تأكيد الحذف
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(exp)}
                                  title="تعديل"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/60 transition-colors cursor-pointer"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(exp.id)}
                                  title="حذف"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )
                          ) : (
                            <span className="block text-center text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-100/90 dark:bg-slate-800/90 border-t-2 border-slate-200 dark:border-slate-700">
                  <tr>
                    <td
                      colSpan={isAdmin ? 3 : 2}
                      className="py-3.5 px-4 text-xs sm:text-sm font-extrabold text-slate-800 dark:text-slate-100 whitespace-nowrap"
                    >
                      {hasActiveFilters ? 'الإجمالي حسب الفلتر' : 'إجمالي المصاريف المعروضة'}{' '}
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                        ({summary.count} {summary.count === 1 ? 'بند' : 'بنود'})
                      </span>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="font-mono text-base font-black text-blue-700 dark:text-blue-300">
                        {formatCurrency(summary.totalAmount)}
                      </span>{' '}
                      <span className="text-xs font-extrabold text-blue-600/80 dark:text-blue-400">
                        ج.م
                      </span>
                    </td>
                    <td colSpan={3} className="py-3.5 px-4 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-emerald-700 dark:text-emerald-400">
                          موافق عليه: <span className="font-mono">{formatCurrency(summary.approvedAmount)}</span> ج.م
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">|</span>
                        <span className="text-violet-700 dark:text-violet-400">
                          قيد المراجعة: <span className="font-mono">{formatCurrency(summary.pendingAmount)}</span> ج.م
                        </span>
                        {summary.rejectedCount > 0 && (
                          <>
                            <span className="text-slate-300 dark:text-slate-700">|</span>
                            <span className="text-rose-700 dark:text-rose-400">
                              مرفوض: <span className="font-mono">{formatCurrency(summary.rejectedAmount)}</span> ج.م
                            </span>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filteredExpenses.map((exp) => {
                const status = getExpenseStatus(exp);
                const isOwner = exp.userId === currentUser.id;
                const canModifyRow = canEdit && (isAdmin || (isOwner && status !== 'approved'));
                const isBusy = busyRowId === exp.id;

                return (
                  <div key={exp.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 dark:text-white">
                          {exp.description}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-mono">{exp.expenseDate}</span>
                          {isAdmin && (
                            <>
                              <span>•</span>
                              <span className="font-bold">{exp.userName}</span>
                            </>
                          )}
                        </div>
                        {exp.reviewNote && (
                          <div
                            className={`mt-1 text-[11px] font-semibold ${
                              status === 'rejected'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {status === 'rejected' ? 'سبب الرفض: ' : 'ملاحظة الإدارة: '}
                            {exp.reviewNote}
                          </div>
                        )}
                      </div>
                      <div className="text-left shrink-0">
                        <div className="font-mono font-extrabold text-sm text-slate-900 dark:text-white">
                          {formatCurrency(exp.amount)}{' '}
                          <span className="text-[11px] font-bold text-slate-500">ج.م</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {renderStatusBadge(status)}

                        {exp.receipt && (
                          <button
                            type="button"
                            onClick={() => handlePreviewReceipt(exp)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-bold cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>الفاتورة</span>
                          </button>
                        )}
                      </div>

                      {canModifyRow && (
                        confirmDeleteId === exp.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteExpense(exp.id)}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(exp)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 cursor-pointer"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(exp.id)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )
                      )}
                    </div>

                    {/* Admin Approve / Reject Bar on Mobile */}
                    {isAdmin && canEdit && (
                      <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                        {status !== 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReviewStatus(exp, 'approved')}
                            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>موافقة</span>
                          </button>
                        )}
                        {status !== 'rejected' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingExpense(exp);
                              setRejectReason(exp.reviewNote || '');
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>رفض</span>
                          </button>
                        )}
                        {status !== 'pending' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReviewStatus(exp, 'pending')}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            إعادة للمراجعة
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Mobile Total Summary Row */}
              <div className="p-3.5 bg-slate-100/90 dark:bg-slate-800/90 border-t-2 border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                  {hasActiveFilters ? 'الإجمالي حسب الفلتر' : 'إجمالي المصاريف'}{' '}
                  <span className="font-bold text-slate-500 dark:text-slate-400">
                    ({summary.count})
                  </span>
                </div>
                <div className="font-mono text-base font-black text-blue-700 dark:text-blue-300">
                  {formatCurrency(summary.totalAmount)}{' '}
                  <span className="text-xs font-extrabold">ج.م</span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Admin Reject Expense Modal */}
      {rejectingExpense && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !isSubmittingReject && setRejectingExpense(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl p-5 pb-safe shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900 dark:text-white text-base flex items-center gap-2">
                  <XCircle className="w-5 h-5 text-rose-600" />
                  <span>رفض المصروف</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {rejectingExpense.userName} • {rejectingExpense.description} ({formatCurrency(rejectingExpense.amount)} ج.م)
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmittingReject}
                onClick={() => setRejectingExpense(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmReject} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  سبب الرفض (اختياري)
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="مثال: الفاتورة غير واضحة / يرجى إرفاق الإيصال..."
                  className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500 resize-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={isSubmittingReject}
                  onClick={() => setRejectingExpense(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReject}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingReject && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>تأكيد الرفض</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Expense Modal */}
      {editingExpense && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl p-5 pb-safe shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 space-y-4 sm:my-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-extrabold text-slate-900 dark:text-white text-base">
                تعديل المصروف
              </h3>
              <button
                type="button"
                onClick={() => setEditingExpense(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-3.5 text-xs sm:text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    التاريخ
                  </label>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-mono text-xs dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    المبلغ (ج.م)
                  </label>
                  <input
                    type="number"
                    required
                    step="0.01"
                    min="0.01"
                    max="10000000"
                    dir="ltr"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-mono font-bold text-left dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  البيان
                </label>
                <input
                  type="text"
                  required
                  maxLength={300}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  مرفق الفاتورة (الحد الأقصى: 50.00 MB)
                </label>
                <input
                  ref={editFileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
                  onChange={(e) => handleSelectReceiptFile(e.target.files?.[0], 'edit')}
                  className="hidden"
                />
                {editNewReceipt ? (
                  <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-blue-800 dark:text-blue-200 truncate">
                      {editNewReceipt.name} ({formatFileSize(editNewReceipt.size)})
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditNewReceipt(null)}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : editingExpense.receipt && !editRemoveReceipt ? (
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {renderReceiptTypeIcon(editingExpense.receipt)}
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">
                        {editingExpense.receipt.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => editFileInputRef.current?.click()}
                        className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        تغيير
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditRemoveReceipt(true)}
                        className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        حذف
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isPreparingEditFile}
                    onClick={() => editFileInputRef.current?.click()}
                    className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isPreparingEditFile ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                        <span>جاري التجهيز...</span>
                      </>
                    ) : (
                      <>
                        <Paperclip className="w-3.5 h-3.5 text-blue-600" />
                        <span>إرفاق فاتورة (صورة أو PDF)</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {isSavingEdit && editNewReceipt && (editUploadPercent > 0 || editUploadMeta) && (
                <UploadProgressCard
                  compact
                  label={
                    editUploadPercent >= 95
                      ? 'جاري حفظ التعديلات...'
                      : `جاري رفع الفاتورة: ${editNewReceipt.name}`
                  }
                  percent={editUploadPercent}
                  uploadedBytes={editUploadMeta?.loadedBytes}
                  totalBytes={editUploadMeta?.totalBytes ?? editNewReceipt.size}
                  bytesPerSecond={editUploadMeta?.bytesPerSecond}
                  etaSeconds={editUploadMeta?.etaSeconds}
                  canCancel={editUploadPercent < 95}
                  onCancel={() => editAbortRef.current?.abort()}
                />
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={() => setEditingExpense(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit || isPreparingEditFile}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {isSavingEdit && editUploadPercent > 0
                      ? `جاري الرفع (${editUploadPercent}%)`
                      : 'حفظ التعديلات'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receipt Preview Modal */}
      {previewState && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPreviewState(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 w-full max-w-3xl max-h-[92dvh] sm:max-h-[90vh] rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                  {previewState.expense.description} — {formatCurrency(previewState.expense.amount)} ج.م
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {previewState.expense.expenseDate}
                  {previewState.expense.receipt?.name ? ` • ${previewState.expense.receipt.name}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {previewState.url && (
                  <button
                    type="button"
                    onClick={() => handleDownloadReceipt(previewState.expense, previewState.url)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تحميل</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewState(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 dark:bg-slate-950 p-4 flex items-center justify-center min-h-[300px]">
              {previewState.loading ? (
                <div className="flex flex-col items-center gap-2 text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                  <span className="text-xs font-bold">جاري تحميل الفاتورة...</span>
                </div>
              ) : previewState.error ? (
                <div className="text-center text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4" />
                  <span>{previewState.error}</span>
                </div>
              ) : previewState.url &&
                previewState.expense.receipt &&
                getReportAttachmentKind(previewState.expense.receipt) === 'pdf' ? (
                <iframe
                  src={previewState.url}
                  title={previewState.expense.receipt.name}
                  className="w-full h-[70vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                />
              ) : previewState.url ? (
                <img
                  src={previewState.url}
                  alt={previewState.expense.description}
                  className="max-w-full max-h-[75vh] object-contain rounded-xl shadow-md"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
