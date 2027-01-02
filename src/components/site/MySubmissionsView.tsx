import React, { useState, useEffect, useMemo } from 'react';
import {
  FileText,
  AlertTriangle,
  Calendar,
  Building,
  CheckCircle2,
  Clock,
  MessageSquare,
  Eye,
  FileSpreadsheet,
  FileDown,
  Loader2,
  X,
  Pencil,
  Paperclip
} from 'lucide-react';
import { UserProfile, DailyReport, IssueReport, Project } from '../../types';
import { StatusBadge } from '../common/StatusBadge';
import { ReportAttachmentList } from '../common/ReportAttachmentList';
import { ISSUE_TYPES_CONFIG, ISSUE_PRIORITY_CONFIG } from '../../config';
import { exportDailyReportToExcel } from '../../utils/exportUtils';
import {
  generateReportsPdfBlob,
  generateTabularSectionPdfBlob,
  triggerPdfDownload
} from '../../utils/pdfReportExporter';
import {
  canAccessProject,
  getAccessibleProjects,
  canUserEditReport,
  canExportPdf
} from '../../utils/accessControl';
import { EditDailyReportModal } from './EditDailyReportModal';
import { LoadOlderButton } from '../common/LoadOlderButton';
import { SeenStatusBadge } from '../common/SeenStatusBadge';
import { dataService } from '../../services/dataService';

interface Props {
  currentUser: UserProfile;
  projects: Project[];
  reports: DailyReport[];
  issues: IssueReport[];
  selectedProjectId?: string;
  projectSelectionTick?: number;
}

export const MySubmissionsView: React.FC<Props> = ({
  currentUser,
  projects,
  reports,
  issues,
  selectedProjectId,
  projectSelectionTick
}) => {
  const allowPdfExport = canExportPdf(currentUser);
  const [activeTab, setActiveTab] = useState<'reports' | 'issues'>('reports');
  const [filterProjectId, setFilterProjectId] = useState<string>(selectedProjectId || 'all');
  const [selectedReport, setSelectedReport] = useState<DailyReport | null>(null);
  const [editingReport, setEditingReport] = useState<DailyReport | null>(null);
  const [editSuccessMsg, setEditSuccessMsg] = useState<string | null>(null);
  const [pdfErrorMsg, setPdfErrorMsg] = useState<string | null>(null);
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

  const accessibleProjects = useMemo(
    () => getAccessibleProjects(currentUser, projects),
    [currentUser, projects]
  );

  useEffect(() => {
    setFilterProjectId(selectedProjectId || 'all');
  }, [selectedProjectId, projectSelectionTick]);

  const isOwnReport = (report: DailyReport) =>
    report.senderId === currentUser.id ||
    report.senderEmail.toLowerCase() === currentUser.email.toLowerCase() ||
    (report.originalSenderEmail || '').toLowerCase() === currentUser.email.toLowerCase();

  const getDisplaySenderName = (report: DailyReport) =>
    isOwnReport(report) ? currentUser.displayName : report.senderName;

  const canEditReport = (report: DailyReport) => canUserEditReport(currentUser, report);

  // Filter strictly to user's assigned projects (or all if admin) and active project filter
  const allMyReports =
    currentUser.role === 'admin'
      ? reports
      : reports.filter(
          (r) => canAccessProject(currentUser, r.projectId) && isOwnReport(r)
        );

  const allMyIssues =
    currentUser.role === 'admin'
      ? issues
      : issues.filter(
          (i) =>
            canAccessProject(currentUser, i.projectId) &&
            i.authorId === currentUser.id
        );

  const myReports =
    filterProjectId === 'all'
      ? allMyReports
      : allMyReports.filter((r) => r.projectId === filterProjectId);

  const myIssues =
    filterProjectId === 'all'
      ? allMyIssues
      : allMyIssues.filter((i) => i.projectId === filterProjectId);

  const handleExportSinglePdf = async (report: DailyReport) => {
    if (exportingPdfId) return;
    setExportingPdfId(report.id);
    setPdfErrorMsg(null);
    try {
      const proj = projects.find((p) => p.id === report.projectId);
      const result = await generateReportsPdfBlob({
        mode: 'single',
        title: `تقرير الأعمال اليومي — ${report.projectName}`,
        periodLabel: report.reportDate,
        projectLabel: proj ? `${report.projectName} (${proj.code})` : report.projectName,
        reports: [report],
        projects,
        fileName: `تقرير_أعمال_${report.projectName}_${report.reportDate}.pdf`
      });
      triggerPdfDownload(result.blob, result.fileName);
      setEditSuccessMsg(`تم تصدير تقرير «${report.projectName}» (${report.reportDate}) إلى PDF بنجاح.`);
      window.setTimeout(() => setEditSuccessMsg(null), 4000);
    } catch (err) {
      setPdfErrorMsg(err instanceof Error ? err.message : 'تعذر تصدير التقرير إلى PDF.');
    } finally {
      setExportingPdfId(null);
    }
  };

  const handleExportAllMyReportsPdf = async () => {
    if (exportingPdfId || myReports.length === 0) return;
    setExportingPdfId('__all__');
    setPdfErrorMsg(null);
    try {
      const dates = myReports.map((r) => r.reportDate).sort();
      const periodLabel =
        dates.length > 1 ? `من ${dates[0]} إلى ${dates[dates.length - 1]}` : dates[0] || 'كافة التقارير';
      const result = await generateReportsPdfBlob({
        mode: 'range',
        title: 'ملخص التقارير اليومية المرسلة',
        periodLabel,
        projectLabel: `تقارير ${currentUser.displayName}`,
        reports: myReports,
        projects,
        fileName: `تقارير_أعمال_${currentUser.displayName}_${new Date().toISOString().slice(0, 10)}.pdf`
      });
      triggerPdfDownload(result.blob, result.fileName);
      setEditSuccessMsg(
        `تم تصدير ${myReports.length} تقرير إلى ملف PDF واحد (${result.pageCount} صفحة) بنجاح.`
      );
      window.setTimeout(() => setEditSuccessMsg(null), 4500);
    } catch (err) {
      setPdfErrorMsg(err instanceof Error ? err.message : 'تعذر تصدير التقارير إلى PDF.');
    } finally {
      setExportingPdfId(null);
    }
  };

  const handleExportAllMyIssuesPdf = async () => {
    if (exportingPdfId || myIssues.length === 0) return;
    setExportingPdfId('__all_issues__');
    setPdfErrorMsg(null);
    try {
      const urgentOpen = myIssues.filter(
        (i) => i.priority === 'urgent' && i.status !== 'resolved'
      ).length;
      const inProgressCount = myIssues.filter((i) => i.status === 'in_progress').length;
      const resolvedCount = myIssues.filter((i) => i.status === 'resolved').length;

      const result = await generateTabularSectionPdfBlob({
        title: `سجل البلاغات والعوائق المرسلة — ${currentUser.displayName}`,
        subtitle: 'بيان البلاغات والعوائق المرفوعة من الموقع وحالة المعالجة وتوجيهات إدارة DC',
        meta: [
          { label: 'المهندس', value: currentUser.displayName },
          { label: 'عدد البلاغات', value: String(myIssues.length) }
        ],
        kpis: [
          { label: 'إجمالي البلاغات', value: myIssues.length, tone: 'blue' },
          { label: 'عاجلة مفتوحة', value: urgentOpen, tone: urgentOpen > 0 ? 'rose' : 'emerald' },
          { label: 'جاري المعالجة', value: inProgressCount, tone: 'amber' },
          { label: 'تم الحل', value: resolvedCount, tone: 'emerald' }
        ],
        sections: [
          {
            title: `قائمة البلاغات والعوائق (${myIssues.length} بلاغ)`,
            columns: [
              { header: 'م', width: '5%', align: 'center' },
              { header: 'رقم البلاغ', width: '11%', align: 'center' },
              { header: 'المشروع', width: '17%' },
              { header: 'التصنيف', width: '12%', align: 'center' },
              { header: 'الأهمية', width: '9%', align: 'center' },
              { header: 'الوصف', width: '25%' },
              { header: 'توجيه الإدارة', width: '12%' },
              { header: 'الحالة', width: '9%', align: 'center' }
            ],
            rows: myIssues.map((iss, idx) => {
              const statusBadge =
                iss.status === 'resolved'
                  ? { label: 'تم الحل', tone: 'emerald' as const }
                  : iss.status === 'in_progress'
                    ? { label: 'جاري المعالجة', tone: 'amber' as const }
                    : { label: 'جديد', tone: 'blue' as const };
              return [
                { text: String(idx + 1), bold: true, tone: 'slate' },
                { text: iss.issueNumber, ltr: true, mono: true, bold: true },
                {
                  text: iss.projectName,
                  subtext: iss.createdAt ? iss.createdAt.slice(0, 10) : undefined,
                  bold: true
                },
                { text: ISSUE_TYPES_CONFIG[iss.type]?.labelAr || iss.type },
                {
                  text: '',
                  badge:
                    iss.priority === 'urgent'
                      ? { label: 'عاجل', tone: 'rose' }
                      : { label: 'عادي', tone: 'slate' }
                },
                { text: iss.description },
                { text: iss.adminComment || '—' },
                { text: '', badge: statusBadge }
              ];
            })
          }
        ],
        fileName: `بلاغاتي_${currentUser.displayName}_${new Date().toISOString().slice(0, 10)}.pdf`
      });

      triggerPdfDownload(result.blob, result.fileName);
      setEditSuccessMsg(
        `تم تصدير ${myIssues.length} بلاغ إلى ملف PDF بنجاح (${result.pageCount} صفحة).`
      );
      window.setTimeout(() => setEditSuccessMsg(null), 4000);
    } catch (err) {
      setPdfErrorMsg(err instanceof Error ? err.message : 'تعذر تصدير البلاغات إلى PDF.');
    } finally {
      setExportingPdfId(null);
    }
  };

  const getStatusBadge = (status: DailyReport['status']) => {
    switch (status) {
      case 'reviewed':
        return (
          <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>تمت المراجعة والاعتماد</span>
          </span>
        );
      case 'needs_revision':
        return (
          <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-bold bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300 border border-violet-300 dark:border-violet-800">
            <Clock className="w-3.5 h-3.5 text-violet-600" />
            <span>يتطلب تعديلات</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full font-bold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-300 dark:border-blue-800">
            <Clock className="w-3.5 h-3.5 text-blue-600" />
            <span>قيد المراجعة لدى DC</span>
          </span>
        );
    }
  };

  const getIssueStatusBadge = (status: IssueReport['status']) => {
    switch (status) {
      case 'resolved':
        return (
          <span className="text-xs px-2.5 py-1 rounded-full font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
            تم الحل
          </span>
        );
      case 'in_progress':
        return (
          <span className="text-xs px-2.5 py-1 rounded-full font-bold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-300 dark:border-blue-800">
            جاري المعالجة
          </span>
        );
      default:
        return (
          <span className="text-xs px-2.5 py-1 rounded-full font-bold bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700">
            جديد
          </span>
        );
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-16">
      {/* Header & Tabs */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
            تقديماتي وسجل المتابعة
          </h2>
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 font-medium">
            متابعة حالة التقارير اليومية والبلاغات المرسلة وملاحظات إدارة DC
          </p>
        </div>

        {/* Project Filter & Toggle Pills */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full sm:w-auto">
          {accessibleProjects.length > 0 && (
            <select
              value={filterProjectId}
              onChange={(e) => setFilterProjectId(e.target.value)}
              aria-label="فلترة حسب المشروع"
              className="w-full sm:w-auto h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              <option value="all">كافة المشاريع ({accessibleProjects.length})</option>
              {accessibleProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
          )}
          <div className="grid grid-cols-2 sm:flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-full sm:w-auto">
            <button
              onClick={() => setActiveTab('reports')}
              className={`flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'reports'
                  ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>التقارير ({myReports.length})</span>
            </button>
            <button
              onClick={() => setActiveTab('issues')}
              className={`flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'issues'
                  ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>البلاغات ({myIssues.length})</span>
            </button>
          </div>
        </div>
      </div>

      {/* Edit Success Banner */}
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

      {pdfErrorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-bold flex items-center justify-between gap-2">
          <span>{pdfErrorMsg}</span>
          <button
            type="button"
            onClick={() => setPdfErrorMsg(null)}
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="إغلاق الرسالة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =========================================================================
          REPORTS TAB
          ========================================================================= */}
      {activeTab === 'reports' && (
        <div className="space-y-3">
          {allowPdfExport && myReports.length > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={exportingPdfId !== null}
                onClick={() => void handleExportAllMyReportsPdf()}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
              >
                {exportingPdfId === '__all__' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileDown className="w-4 h-4" />
                )}
                <span>
                  {exportingPdfId === '__all__'
                    ? 'جاري تجهيز ملف PDF...'
                    : `تصدير جميع التقارير PDF (${myReports.length})`}
                </span>
              </button>
            </div>
          )}
          {myReports.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-10 text-center border border-slate-200 dark:border-slate-800">
              <FileText className="w-12 h-12 text-slate-400 mx-auto mb-3" />
              <p className="text-base font-bold text-slate-700 dark:text-slate-300">
                لا توجد تقارير يومية مسجلة بعد
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                يمكنك إنشاء تقريرك اليومي الأول من تبويب "تقرير اليوم".
              </p>
            </div>
          ) : (
            myReports.map((report) => {
              const displaySenderName = getDisplaySenderName(report);

              return (
              <div
                key={report.id}
                className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-xs hover:border-blue-300 dark:hover:border-blue-700 transition-all space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
                      <Building className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                        {report.projectName}
                      </h3>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          <span>{report.reportDate}</span>
                        </span>
                        <span>•</span>
                        <span>المرسل: <strong>{displaySenderName}</strong></span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    {getStatusBadge(report.status)}
                  </div>
                </div>

                {/* Submittal stats summary */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                    <span className="text-slate-700 dark:text-slate-300 block font-medium">الأعمال المقدمة</span>
                    <span className="text-sm font-bold text-blue-600 dark:text-blue-400">
                      {report.submittedWorks.length} بند
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                    <span className="text-slate-700 dark:text-slate-300 block font-medium">الأعمال المستلمة</span>
                    <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                      {report.receivedWorks.length} بند
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 col-span-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-300 font-medium">الملاحظات</span>
                      {(report.attachments?.length || 0) > 0 && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/70 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800">
                          <Paperclip className="w-3 h-3" />
                          <span>{report.attachments!.length} مرفق</span>
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-slate-700 dark:text-slate-300 truncate block mt-0.5">
                      {report.notes || 'لا توجد ملاحظات عامة'}
                    </span>
                  </div>
                </div>

                {/* Admin Feedback Section if present */}
                {report.adminFeedback && (
                  <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-900 dark:text-blue-200 flex items-start gap-2">
                    <MessageSquare className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold block">ملاحظات إدارة مراقبة الوثائق (DC):</span>
                      <p className="mt-0.5">{report.adminFeedback}</p>
                    </div>
                  </div>
                )}

                {/* Card Actions & Admin Seen Status */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <SeenStatusBadge
                    seenBy={report.seenBy}
                    filterRole="admin"
                    forceSingleCheck={true}
                    entityTitle={`${report.projectName} — ${report.reportDate}`}
                  />

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {canEditReport(report) && (
                      <button
                        type="button"
                        onClick={() => setEditingReport(report)}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold bg-violet-50 hover:bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:hover:bg-violet-900/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800 transition-colors flex items-center gap-1.5 cursor-pointer"
                        title="تعديل بيانات التقرير اليومي"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>تعديل التقرير</span>
                      </button>
                    )}
                    {allowPdfExport && (
                      <button
                        type="button"
                        disabled={exportingPdfId !== null}
                        onClick={() => void handleExportSinglePdf(report)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 disabled:opacity-50 transition-colors flex items-center gap-1.5 cursor-pointer"
                        title="تصدير التقرير بصيغة PDF"
                      >
                        {exportingPdfId === report.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <FileDown className="w-4 h-4" />
                        )}
                        <span>تصدير PDF</span>
                      </button>
                    )}
                    <button
                      onClick={() => exportDailyReportToExcel(report)}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                      title="تصدير نموذج إكسل مطابق"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>تصدير Excel</span>
                    </button>
                    <button
                      onClick={() => {
                        setSelectedReport(report);
                        if (currentUser.role === 'admin' && !report.seenBy?.[currentUser.id]) {
                          void dataService.markReportAsSeen(report.id, currentUser);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Eye className="w-4 h-4" />
                      <span>عرض التفاصيل الكاملة</span>
                    </button>
                  </div>
                </div>
              </div>
              );
            })
          )}
          <LoadOlderButton collectionName="reports" label="تحميل تقارير أقدم" />
        </div>
      )}

      {/* =========================================================================
          ISSUES TAB
          ========================================================================= */}
      {activeTab === 'issues' && (
        <div className="space-y-3">
          {myIssues.length > 0 && (
            <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 rounded-xl px-4 py-2.5 border border-slate-200 dark:border-slate-800">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                إجمالي البلاغات المسجلة: {myIssues.length}
              </span>
              {allowPdfExport && (
                <button
                  type="button"
                  disabled={exportingPdfId !== null}
                  onClick={() => void handleExportAllMyIssuesPdf()}
                  className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
                >
                  {exportingPdfId === '__all_issues__' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileDown className="w-4 h-4" />
                  )}
                  <span>
                    {exportingPdfId === '__all_issues__'
                      ? 'جاري التصدير...'
                      : `تصدير جميع البلاغات PDF (${myIssues.length})`}
                  </span>
                </button>
              )}
            </div>
          )}

          {myIssues.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-10 text-center border border-slate-200 dark:border-slate-800">
              <AlertTriangle className="w-12 h-12 text-slate-400 mx-auto mb-3" />
              <p className="text-base font-bold text-slate-700 dark:text-slate-300">
                لا توجد بلاغات مسجلة
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                يمكنك الإبلاغ عن أي مشكلة أو عائق من تبويب "إبلاغ عن عائق".
              </p>
            </div>
          ) : (
            myIssues.map((issue) => (
              <div
                key={issue.id}
                className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-xs sm:text-sm text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800">
                        {issue.issueNumber}
                      </span>
                      <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                        {issue.projectName}
                      </h3>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 mt-1">
                      <span>التصنيف: {ISSUE_TYPES_CONFIG[issue.type]?.labelAr}</span>
                      <span>•</span>
                      <span>التاريخ: {new Date(issue.createdAt).toLocaleDateString('ar-EG')}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <span className={`text-xs px-2.5 py-1 rounded-full border ${ISSUE_PRIORITY_CONFIG[issue.priority]?.badgeClass}`}>
                      {ISSUE_PRIORITY_CONFIG[issue.priority]?.labelAr}
                    </span>
                    {getIssueStatusBadge(issue.status)}
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {issue.description}
                </p>

                {/* Photo thumbnail */}
                {issue.photoUrl && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setPreviewPhoto(issue.photoUrl!)}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                    >
                      <img
                        src={issue.photoUrl}
                        alt="Proof"
                        className="w-6 h-6 object-cover rounded-md"
                      />
                      <span>عرض الصورة المرفقة</span>
                    </button>
                  </div>
                )}

                {/* Admin Comment */}
                {issue.adminComment && (
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
                    <MessageSquare className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold block">إجراء وتعليق إدارة مراقبة الوثائق (DC):</span>
                      <p className="mt-0.5">{issue.adminComment}</p>
                    </div>
                  </div>
                )}

                {/* Admin Seen Status Footer */}
                <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <SeenStatusBadge
                    seenBy={issue.seenBy}
                    filterRole="admin"
                    forceSingleCheck={true}
                    entityTitle={`${issue.issueNumber} — ${issue.projectName}`}
                  />
                </div>
              </div>
            ))
          )}
          <LoadOlderButton collectionName="issues" label="تحميل بلاغات أقدم" />
        </div>
      )}

      {/* =========================================================================
          DETAILED REPORT MODAL
          ========================================================================= */}
      {selectedReport && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-6 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-4xl rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 max-h-[92dvh] sm:max-h-[90vh] flex flex-col sm:my-auto pb-safe">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base sm:text-lg text-slate-900 dark:text-white">
                  تفاصيل تقرير الأعمال اليومي
                </h3>
                <p className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                  {selectedReport.projectName} — {selectedReport.reportDate} (المرسل: {getDisplaySenderName(selectedReport)})
                </p>
                <div className="mt-1">
                  <SeenStatusBadge
                    seenBy={(reports.find((r) => r.id === selectedReport.id) || selectedReport).seenBy}
                    filterRole="admin"
                    forceSingleCheck={true}
                    entityTitle={`${selectedReport.projectName} — ${selectedReport.reportDate}`}
                  />
                </div>
              </div>
              <button
                onClick={() => setSelectedReport(null)}
                className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-6 text-sm">
              {/* Submitted Works Table */}
              <div>
                <h4 className="font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
                  <span>الأعمال المقدمة (Submitted Works)</span>
                </h4>
                {/* Mobile Cards: Submitted Works */}
                <div className="sm:hidden space-y-2">
                  {selectedReport.submittedWorks.length === 0 ? (
                    <div className="py-3 text-center text-xs text-slate-400 rounded-xl border border-slate-200 dark:border-slate-800">
                      لا توجد تقديمات مسجلة
                    </div>
                  ) : (
                    selectedReport.submittedWorks.map((item, idx) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-blue-600 dark:text-blue-400 truncate" dir="ltr">
                            #{idx + 1} · {item.submittalNumber}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 font-mono text-[10px] font-bold">
                              R{item.rev}
                            </span>
                            <StatusBadge status={item.status} size="sm" codeOnly />
                          </div>
                        </div>
                        <p className="font-medium text-slate-800 dark:text-slate-200 leading-relaxed">
                          {item.itemDescription}
                        </p>
                      </div>
                    ))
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
                      {selectedReport.submittedWorks.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-3 text-center text-slate-400">
                            لا توجد تقديمات مسجلة
                          </td>
                        </tr>
                      ) : (
                        selectedReport.submittedWorks.map((item, idx) => (
                          <tr key={item.id}>
                            <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-3 font-medium">{item.itemDescription}</td>
                            <td className="py-2 px-3 font-submittal font-mono text-left text-blue-600 dark:text-blue-400">
                              {item.submittalNumber}
                            </td>
                            <td className="py-2 px-3 text-center font-mono">{item.rev}</td>
                            <td className="py-2 px-3 text-center">
                              <StatusBadge status={item.status} size="sm" codeOnly />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Received Works Table */}
              <div>
                <h4 className="font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                  <span>الأعمال المستلمة (Received Works)</span>
                </h4>
                {/* Mobile Cards: Received Works */}
                <div className="sm:hidden space-y-2">
                  {selectedReport.receivedWorks.length === 0 ? (
                    <div className="py-3 text-center text-xs text-slate-400 rounded-xl border border-slate-200 dark:border-slate-800">
                      لا توجد أعمال مستلمة مسجلة
                    </div>
                  ) : (
                    selectedReport.receivedWorks.map((item, idx) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 truncate" dir="ltr">
                            #{idx + 1} · {item.submittalNumber}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 font-mono text-[10px] font-bold">
                              R{item.rev}
                            </span>
                            <StatusBadge status={item.status} size="sm" codeOnly />
                          </div>
                        </div>
                        <p className="font-medium text-slate-800 dark:text-slate-200 leading-relaxed">
                          {item.itemDescription}
                        </p>
                      </div>
                    ))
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
                            لا توجد أعمال مستلمة مسجلة
                          </td>
                        </tr>
                      ) : (
                        selectedReport.receivedWorks.map((item, idx) => (
                          <tr key={item.id}>
                            <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-3 font-medium">{item.itemDescription}</td>
                            <td className="py-2 px-3 font-submittal font-mono text-left text-emerald-600 dark:text-emerald-400">
                              {item.submittalNumber}
                            </td>
                            <td className="py-2 px-3 text-center font-mono">{item.rev}</td>
                            <td className="py-2 px-3 text-center">
                              <StatusBadge status={item.status} size="sm" codeOnly />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Notes */}
              {selectedReport.notes && (
                <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                  <span className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    ملاحظات الموقع:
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
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {allowPdfExport && (
                  <button
                    type="button"
                    disabled={exportingPdfId !== null}
                    onClick={() => void handleExportSinglePdf(selectedReport)}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    {exportingPdfId === selectedReport.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileDown className="w-4 h-4" />
                    )}
                    <span>تصدير PDF</span>
                  </button>
                )}
                <button
                  onClick={() => exportDailyReportToExcel(selectedReport)}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير نموذج إكسل (.xlsx)</span>
                </button>
                {canEditReport(selectedReport) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedReport;
                      setSelectedReport(null);
                      setEditingReport(target);
                    }}
                    className="px-4 py-2 bg-violet-50 hover:bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:hover:bg-violet-900/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>تعديل التقرير</span>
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

      {/* Edit Daily Report Modal */}
      {editingReport && canEditReport(editingReport) && (
        <EditDailyReportModal
          report={editingReport}
          currentUser={currentUser}
          projects={projects}
          reports={reports}
          onClose={() => setEditingReport(null)}
          onSaved={(updatedTitle) => {
            setEditingReport(null);
            setEditSuccessMsg(`تم تعديل وحفظ التقرير اليومي (${updatedTitle}) وإرساله للمراجعة بنجاح.`);
            setTimeout(() => setEditSuccessMsg(null), 4000);
          }}
        />
      )}

      {/* Photo Preview Modal */}
      {previewPhoto && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="relative max-w-2xl w-full">
            <button
              onClick={() => setPreviewPhoto(null)}
              className="absolute top-3 left-3 p-2 bg-black/70 text-white rounded-full hover:bg-black cursor-pointer"
            >
              <X className="w-6 h-6" />
            </button>
            <img
              src={previewPhoto}
              alt="Proof full"
              className="w-full max-h-[85vh] object-contain rounded-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
};
