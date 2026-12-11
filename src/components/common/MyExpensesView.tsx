import React, { useMemo, useRef, useState } from 'react';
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
import * as XLSX from 'xlsx';
import { PersonalExpense, ReportAttachment, UserProfile } from '../../types';
import { dataService } from '../../services/dataService';
import { getTodayDateStr } from '../../seedData';
import { canUserEdit } from '../../utils/accessControl';
import {
  formatFileSize,
  getReportAttachmentKind,
  prepareReportAttachmentFile,
  PreparedReportAttachment
} from '../../utils/pdfUtils';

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
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Filters state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [selectedUserId, setSelectedUserId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'settled'>('all');

  // Row actions state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);

  // Edit modal state
  const [editingExpense, setEditingExpense] = useState<PersonalExpense | null>(null);
  const [editDate, setEditDate] = useState<string>('');
  const [editDescription, setEditDescription] = useState<string>('');
  const [editAmount, setEditAmount] = useState<string>('');
  const [editNewReceipt, setEditNewReceipt] = useState<PreparedReportAttachment | null>(null);
  const [editRemoveReceipt, setEditRemoveReceipt] = useState<boolean>(false);
  const [isPreparingEditFile, setIsPreparingEditFile] = useState<boolean>(false);
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);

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
    const q = searchQuery.trim().toLowerCase();
    return visibleBaseExpenses.filter((exp) => {
      if (isAdmin && selectedUserId === 'mine' && exp.userId !== currentUser.id) {
        return false;
      }
      if (isAdmin && selectedUserId !== 'all' && selectedUserId !== 'mine' && exp.userId !== selectedUserId) {
        return false;
      }
      if (dateFrom && exp.expenseDate < dateFrom) return false;
      if (dateTo && exp.expenseDate > dateTo) return false;
      if (statusFilter === 'pending' && exp.isSettled) return false;
      if (statusFilter === 'settled' && !exp.isSettled) return false;
      if (q) {
        const haystack = `${exp.description} ${exp.userName} ${exp.expenseDate}`.toLowerCase();
        if (!haystack.includes(q)) return false;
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
    let pendingAmount = 0;
    let pendingCount = 0;
    let settledAmount = 0;
    let receiptsCount = 0;

    filteredExpenses.forEach((exp) => {
      const amt = Number(exp.amount) || 0;
      totalAmount += amt;
      if (exp.isSettled) {
        settledAmount += amt;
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
      pendingAmount,
      pendingCount,
      settledAmount,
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

    setIsSubmitting(true);
    setUploadPercent(0);
    try {
      await dataService.addPersonalExpense(
        {
          expenseDate: expenseDate || getTodayDateStr(),
          description: description.trim(),
          amount: parsedAmount,
          receiptFile: preparedReceipt
        },
        (pct) => setUploadPercent(pct)
      );
      setDescription('');
      setAmountInput('');
      setPreparedReceipt(null);
      setExpenseDate(getTodayDateStr());
      setFormSuccess('تم تسجيل المصروف بنجاح.');
      window.setTimeout(() => setFormSuccess(null), 3500);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ المصروف.');
    } finally {
      setIsSubmitting(false);
      setUploadPercent(0);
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

    setIsSavingEdit(true);
    try {
      await dataService.updatePersonalExpense(editingExpense.id, {
        expenseDate: editDate || editingExpense.expenseDate,
        description: editDescription.trim(),
        amount: parsedAmount,
        newReceiptFile: editNewReceipt,
        removeReceipt: editRemoveReceipt
      });
      setEditingExpense(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleToggleSettled = async (exp: PersonalExpense) => {
    if (!isAdmin || !canEdit || busyRowId) return;
    setBusyRowId(exp.id);
    try {
      await dataService.togglePersonalExpenseSettled(exp.id);
    } catch {
      // handled in dataService
    } finally {
      setBusyRowId(null);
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

  const handleExportExcel = () => {
    if (filteredExpenses.length === 0) return;

    const rows = filteredExpenses.map((exp, idx) => ({
      'م': idx + 1,
      'التاريخ': exp.expenseDate,
      ...(isAdmin ? { 'المستخدم': exp.userName } : {}),
      'البيان': exp.description,
      'المبلغ (ج.م)': exp.amount,
      'الفاتورة': exp.receipt ? 'مرفقة' : 'بدون فاتورة',
      'الحالة': exp.isSettled ? 'تمت التسوية' : 'معلّق'
    }));

    rows.push({
      'م': '' as unknown as number,
      'التاريخ': '',
      ...(isAdmin ? { 'المستخدم': '' } : {}),
      'البيان': 'الإجمالي',
      'المبلغ (ج.م)': Math.round(summary.totalAmount * 100) / 100,
      'الفاتورة': `${summary.receiptsCount} فاتورة`,
      'الحالة': ''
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
                  ? 'تسجيل مصاريفك اليومية ومتابعة مصاريف وفواتير الفريق'
                  : 'سجل مصاريفك البسيطة اليومية (مواصلات، أوبر، فاتورة نت...) مع إرفاق الفاتورة'}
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

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              إجمالي المصاريف {hasActiveFilters ? '(حسب الفلتر)' : ''}
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl sm:text-2xl font-extrabold font-mono text-slate-900 dark:text-white">
                {formatCurrency(summary.totalAmount)}
              </span>
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">ج.م</span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {summary.count} بند مسجل
            </div>
          </div>

          <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 p-3.5">
            <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
              معلّق (بانتظار التسوية)
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl sm:text-2xl font-extrabold font-mono text-amber-700 dark:text-amber-300">
                {formatCurrency(summary.pendingAmount)}
              </span>
              <span className="text-xs font-bold text-amber-700/80 dark:text-amber-400">ج.م</span>
            </div>
            <div className="mt-0.5 text-[11px] text-amber-700/80 dark:text-amber-400">
              {summary.pendingCount} بند غير مسوّى
            </div>
          </div>

          <div className="rounded-xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/25 p-3.5">
            <div className="text-[11px] font-bold text-blue-800 dark:text-blue-300">
              الفواتير والإيصالات المرفقة
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-xl sm:text-2xl font-extrabold font-mono text-blue-700 dark:text-blue-300">
                {summary.receiptsCount}
              </span>
              <span className="text-xs font-bold text-blue-700/80 dark:text-blue-400">
                من {summary.count}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-blue-700/80 dark:text-blue-400">
              تمت تسوية: {formatCurrency(summary.settledAmount)} ج.م
            </div>
          </div>
        </div>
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
                الفاتورة (اختياري)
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
        </form>
      )}

      {/* Filters & Expenses List */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {/* Filter bar */}
        <div className="p-3.5 sm:p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[180px]">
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
                className="h-9 px-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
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

          <div className="flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="من تاريخ"
              className="h-9 px-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <span className="text-[11px] text-slate-400">إلى</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="إلى تاريخ"
              className="h-9 px-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'pending' | 'settled')}
            className="h-9 px-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="all">كل الحالات</option>
            <option value="pending">معلّق</option>
            <option value="settled">تمت التسوية</option>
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
                    <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                    <th className="py-3 px-4 whitespace-nowrap text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredExpenses.map((exp) => {
                    const isOwner = exp.userId === currentUser.id;
                    const canModifyRow = canEdit && (isAdmin || (isOwner && !exp.isSettled));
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
                        <td className="py-3 px-4 font-bold text-slate-900 dark:text-white max-w-md">
                          {exp.description}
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
                          {isAdmin && canEdit ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleSettled(exp)}
                              title="اضغط لتغيير حالة التسوية"
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                                exp.isSettled
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                              }`}
                            >
                              {exp.isSettled ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>تمت التسوية</span>
                                </>
                              ) : (
                                <>
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>معلّق</span>
                                </>
                              )}
                            </button>
                          ) : exp.isSettled ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>تمت التسوية</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                              <Clock className="w-3.5 h-3.5" />
                              <span>معلّق</span>
                            </span>
                          )}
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
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filteredExpenses.map((exp) => {
                const isOwner = exp.userId === currentUser.id;
                const canModifyRow = canEdit && (isAdmin || (isOwner && !exp.isSettled));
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

                        {isAdmin && canEdit ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleSettled(exp)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                              exp.isSettled
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {exp.isSettled ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>تمت التسوية</span>
                              </>
                            ) : (
                              <>
                                <Clock className="w-3.5 h-3.5" />
                                <span>معلّق</span>
                              </>
                            )}
                          </button>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold border ${
                              exp.isSettled
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {exp.isSettled ? 'تمت التسوية' : 'معلّق'}
                          </span>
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
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Edit Expense Modal */}
      {editingExpense && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl p-5 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4">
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
                  مرفق الفاتورة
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

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingExpense(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit || isPreparingEditFile}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>حفظ التعديلات</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receipt Preview Modal */}
      {previewState && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewState(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 w-full max-w-3xl max-h-[90vh] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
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
