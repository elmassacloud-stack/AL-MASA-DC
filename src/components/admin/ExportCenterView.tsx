import React, { useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileDown,
  Printer,
  Loader2,
  Layers,
  AlertTriangle,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import { DailyReport, IssueReport, Project, SubmittalStatusCode } from '../../types';
import { ISSUE_TYPES_CONFIG, SUBMITTAL_STATUS_CONFIG } from '../../config';
import {
  exportDailyReportToExcel,
  exportSubmittalsLogToCSV,
  exportIssuesLogToCSV
} from '../../utils/exportUtils';
import {
  generateReportsPdfBlob,
  generateTabularSectionPdfBlob,
  triggerPdfDownload,
  printReportsViaHiddenIframe,
  TabularPdfTone
} from '../../utils/pdfReportExporter';

interface Props {
  reports: DailyReport[];
  issues: IssueReport[];
  projects: Project[];
}

export const ExportCenterView: React.FC<Props> = ({
  reports,
  issues,
  projects
}) => {
  const [selectedReportId, setSelectedReportId] = useState<string>(reports[0]?.id || '');
  const [downloadSuccess, setDownloadSuccess] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);

  const selectedReport = reports.find((r) => r.id === selectedReportId) || reports[0];

  const handleExportExcel = () => {
    if (!selectedReport) return;
    exportDailyReportToExcel(selectedReport);
    setDownloadSuccess(`تم تصدير ملف إكسل لتقرير: ${selectedReport.projectName} (${selectedReport.reportDate})`);
    setTimeout(() => setDownloadSuccess(null), 3000);
  };

  const handleExportSelectedPdf = async (mode: 'download' | 'print') => {
    if (!selectedReport || isGeneratingPdf) return;
    setExportError(null);
    const proj = projects.find((p) => p.id === selectedReport.projectId);
    const payload = {
      mode: 'single' as const,
      title: `تقرير الأعمال اليومي — ${selectedReport.projectName}`,
      periodLabel: selectedReport.reportDate,
      projectLabel: proj ? `${selectedReport.projectName} (${proj.code})` : selectedReport.projectName,
      reports: [selectedReport],
      projects,
      fileName: `تقرير_أعمال_${selectedReport.projectName}_${selectedReport.reportDate}.pdf`
    };
    if (mode === 'print') {
      printReportsViaHiddenIframe(payload);
      return;
    }
    setIsGeneratingPdf(true);
    try {
      const result = await generateReportsPdfBlob(payload);
      triggerPdfDownload(result.blob, result.fileName);
      setDownloadSuccess(
        `تم تصدير ملف PDF لتقرير: ${selectedReport.projectName} (${selectedReport.reportDate}) — ${result.pageCount} صفحة`
      );
      setTimeout(() => setDownloadSuccess(null), 4000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleExportAllReportsPdf = async () => {
    if (reports.length === 0 || isGeneratingPdf) return;
    setExportError(null);
    setIsGeneratingPdf(true);
    try {
      const dates = reports.map((r) => r.reportDate).sort();
      const periodLabel =
        dates.length > 1 ? `من ${dates[0]} إلى ${dates[dates.length - 1]}` : dates[0] || 'كافة التواريخ';
      const result = await generateReportsPdfBlob({
        mode: 'range',
        title: 'ملخص تقارير الأعمال اليومية للمشاريع',
        periodLabel,
        projectLabel: 'كافة المشاريع',
        reports,
        projects,
        fileName: `جميع_تقارير_الأعمال_${new Date().toISOString().slice(0, 10)}.pdf`
      });
      triggerPdfDownload(result.blob, result.fileName);
      setDownloadSuccess(
        `تم تصدير ${reports.length} تقرير إلى PDF بنجاح (${result.pageCount} صفحة)`
      );
      setTimeout(() => setDownloadSuccess(null), 4000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleExportSubmittalsCSV = () => {
    exportSubmittalsLogToCSV(reports);
    setDownloadSuccess('تم تصدير سجل التقديمات الهندسية الشامل (CSV) بنجاح');
    setTimeout(() => setDownloadSuccess(null), 3000);
  };

  const handleExportSubmittalsPdf = async () => {
    if (isGeneratingPdf) return;
    setExportError(null);
    const flatRows: Array<{
      date: string;
      project: string;
      typeLabel: string;
      submittalNumber: string;
      description: string;
      rev: number;
      status: SubmittalStatusCode;
      sender: string;
    }> = [];

    reports.forEach((rep) => {
      rep.submittedWorks.forEach((item) => {
        flatRows.push({
          date: rep.reportDate,
          project: rep.projectName,
          typeLabel: 'مقدم (Submitted)',
          submittalNumber: item.submittalNumber,
          description: item.itemDescription,
          rev: item.rev,
          status: item.status,
          sender: rep.senderName
        });
      });
      rep.receivedWorks.forEach((item) => {
        flatRows.push({
          date: rep.reportDate,
          project: rep.projectName,
          typeLabel: 'مستلم (Received)',
          submittalNumber: item.submittalNumber,
          description: item.itemDescription,
          rev: item.rev,
          status: item.status,
          sender: rep.senderName
        });
      });
    });

    if (flatRows.length === 0) {
      setExportError('لا توجد بنود تقديمات مسجلة في التقارير لتصديرها.');
      return;
    }

    setIsGeneratingPdf(true);
    try {
      const getTone = (code: SubmittalStatusCode): TabularPdfTone => {
        if (code === 'A') return 'emerald';
        if (code === 'B') return 'teal';
        if (code === 'W') return 'amber';
        if (code === 'H') return 'indigo';
        if (code === 'C' || code === 'D') return 'rose';
        return 'slate';
      };

      const approved = flatRows.filter((r) => r.status === 'A' || r.status === 'B').length;
      const waiting = flatRows.filter((r) => r.status === 'W').length;
      const rejected = flatRows.filter((r) => r.status === 'C' || r.status === 'D').length;

      const result = await generateTabularSectionPdfBlob({
        title: 'سجل التقديمات الهندسية الشامل (All Submittals)',
        subtitle: 'بيان مجمع لكافة بنود التقديمات المقدمة والمستلمة عبر كافة التقارير والمشاريع',
        meta: [
          { label: 'عدد التقارير', value: String(reports.length) },
          { label: 'إجمالي البنود', value: String(flatRows.length) }
        ],
        kpis: [
          { label: 'إجمالي البنود', value: flatRows.length, tone: 'blue' },
          { label: 'معتمد (A / B)', value: approved, tone: 'emerald' },
          { label: 'قيد المراجعة (W)', value: waiting, tone: 'amber' },
          { label: 'إعادة تقديم / مرفوض (C / D)', value: rejected, tone: 'rose' }
        ],
        sections: [
          {
            title: `بنود التقديمات الشاملة (${flatRows.length} بند)`,
            columns: [
              { header: 'م', width: '4%', align: 'center' },
              { header: 'التاريخ', width: '9%', align: 'center' },
              { header: 'المشروع', width: '16%' },
              { header: 'النوع', width: '10%', align: 'center' },
              { header: 'رقم التقديم', width: '18%', align: 'center' },
              { header: 'وصف البند', width: '25%' },
              { header: 'REV', width: '6%', align: 'center' },
              { header: 'الموقف', width: '12%', align: 'center' }
            ],
            rows: flatRows.map((row, idx) => {
              const cfg = SUBMITTAL_STATUS_CONFIG[row.status];
              const shortAr = cfg?.labelAr?.split('(')[0]?.trim() || row.status;
              return [
                { text: String(idx + 1), bold: true, tone: 'slate' },
                { text: row.date, ltr: true, mono: true },
                { text: row.project, subtext: row.sender, bold: true },
                {
                  text: '',
                  badge: {
                    label: row.typeLabel.startsWith('مقدم') ? 'مقدم' : 'مستلم',
                    tone: row.typeLabel.startsWith('مقدم') ? 'blue' : 'emerald'
                  }
                },
                { text: row.submittalNumber || '—', ltr: true, mono: true, bold: true },
                { text: row.description },
                { text: `R${row.rev}`, ltr: true, mono: true, bold: true },
                {
                  text: '',
                  badge: { label: `${shortAr} (${row.status})`, tone: getTone(row.status) }
                }
              ];
            })
          }
        ],
        fileName: `سجل_التقديمات_الشامل_${new Date().toISOString().slice(0, 10)}.pdf`
      });

      triggerPdfDownload(result.blob, result.fileName);
      setDownloadSuccess(
        `تم تصدير سجل التقديمات الشامل إلى PDF (${flatRows.length} بند — ${result.pageCount} صفحة)`
      );
      setTimeout(() => setDownloadSuccess(null), 4000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleExportIssuesCSV = () => {
    exportIssuesLogToCSV(issues);
    setDownloadSuccess('تم تصدير سجل بلاغات المواقع (CSV) بنجاح');
    setTimeout(() => setDownloadSuccess(null), 3000);
  };

  const handleExportIssuesPdf = async () => {
    if (isGeneratingPdf) return;
    if (issues.length === 0) {
      setExportError('لا توجد بلاغات مسجلة لتصديرها.');
      return;
    }
    setExportError(null);
    setIsGeneratingPdf(true);
    try {
      const urgentOpen = issues.filter(
        (i) => i.priority === 'urgent' && i.status !== 'resolved'
      ).length;
      const inProgress = issues.filter((i) => i.status === 'in_progress').length;
      const resolved = issues.filter((i) => i.status === 'resolved').length;

      const result = await generateTabularSectionPdfBlob({
        title: 'سجل بلاغات وعوائق المواقع الشامل (Issues Log)',
        subtitle: 'بيان كامل بكافة البلاغات المسجلة من المواقع وحالات المعالجة وتوجيهات إدارة DC',
        meta: [{ label: 'إجمالي البلاغات', value: String(issues.length) }],
        kpis: [
          { label: 'إجمالي البلاغات', value: issues.length, tone: 'blue' },
          { label: 'عاجلة مفتوحة', value: urgentOpen, tone: urgentOpen > 0 ? 'rose' : 'emerald' },
          { label: 'جاري المعالجة', value: inProgress, tone: 'amber' },
          { label: 'تم الحل', value: resolved, tone: 'emerald' }
        ],
        sections: [
          {
            title: `قائمة البلاغات والعوائق (${issues.length} بلاغ)`,
            columns: [
              { header: 'م', width: '4%', align: 'center' },
              { header: 'رقم البلاغ', width: '10%', align: 'center' },
              { header: 'المشروع', width: '16%' },
              { header: 'التصنيف', width: '11%', align: 'center' },
              { header: 'الأهمية', width: '8%', align: 'center' },
              { header: 'الوصف', width: '24%' },
              { header: 'المرسل', width: '10%' },
              { header: 'التوجيه الإداري', width: '10%' },
              { header: 'الحالة', width: '7%', align: 'center' }
            ],
            rows: issues.map((iss, idx) => ({
              statusBadge:
                iss.status === 'resolved'
                  ? { label: 'تم الحل', tone: 'emerald' as const }
                  : iss.status === 'in_progress'
                    ? { label: 'جاري المعالجة', tone: 'amber' as const }
                    : { label: 'جديد', tone: 'blue' as const },
              iss,
              idx
            })).map(({ statusBadge, iss, idx }) => [
              { text: String(idx + 1), bold: true, tone: 'slate' },
              { text: iss.issueNumber, ltr: true, mono: true, bold: true },
              { text: iss.projectName, bold: true },
              { text: ISSUE_TYPES_CONFIG[iss.type]?.labelAr || iss.type },
              {
                text: '',
                badge:
                  iss.priority === 'urgent'
                    ? { label: 'عاجل', tone: 'rose' }
                    : { label: 'عادي', tone: 'slate' }
              },
              { text: iss.description },
              { text: iss.authorName, subtext: iss.createdAt ? iss.createdAt.slice(0, 10) : undefined },
              { text: iss.adminComment || '—' },
              { text: '', badge: statusBadge }
            ])
          }
        ],
        fileName: `سجل_بلاغات_المواقع_الشامل_${new Date().toISOString().slice(0, 10)}.pdf`
      });

      triggerPdfDownload(result.blob, result.fileName);
      setDownloadSuccess(
        `تم تصدير سجل البلاغات إلى PDF (${issues.length} بلاغ — ${result.pageCount} صفحة)`
      );
      setTimeout(() => setDownloadSuccess(null), 4000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-16">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Download className="w-5 h-5 text-blue-600" />
            <span>مركز التصدير واستخراج التقارير (Export Center)</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 font-medium">
            تصدير التقارير الرسمية بصيغتي PDF و Excel (.xlsx) المعتمدة لإدارة DC وسجلات البيانات بصيغة CSV
          </p>
        </div>
      </div>

      {downloadSuccess && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-800 rounded-2xl text-emerald-900 dark:text-emerald-200 text-xs sm:text-sm flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span className="font-bold">{downloadSuccess}</span>
        </div>
      )}

      {exportError && (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-800 rounded-2xl text-rose-900 dark:text-rose-200 text-xs sm:text-sm flex items-center gap-2 shadow-xs">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          <span className="font-bold">{exportError}</span>
        </div>
      )}

      {/* =========================================================================
          SECTION 1: DAILY REPORT TO EXCEL (.XLSX)
          ========================================================================= */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <FileSpreadsheet className="w-6 h-6 text-emerald-600" />
          <div>
            <h3 className="font-bold text-base text-slate-900 dark:text-white">
              تصدير تقرير أعمال يومي إلى Excel (.xlsx) بالنموذج الأصلي
            </h3>
            <p className="text-xs text-slate-700 dark:text-slate-300 font-medium">
              يحتوي الملف المصدر على ترويسة إدارة مراقبة الوثائق وجدولي الأعمال المقدمة والمستلمة والملاحظات
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              اختر التقرير المراد تصديره:
            </label>
            <select
              value={selectedReportId}
              onChange={(e) => setSelectedReportId(e.target.value)}
              className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none dark:text-white text-xs sm:text-sm"
            >
              {reports.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.projectName} — {r.reportDate} (المرسل: {r.senderName})
                </option>
              ))}
            </select>
          </div>

          {selectedReport && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs flex flex-col justify-between">
              <div>
                <span className="font-bold text-slate-900 dark:text-white block">
                  {selectedReport.projectName}
                </span>
                <span className="text-slate-700 dark:text-slate-300 block mt-0.5 font-medium">
                  التاريخ: {selectedReport.reportDate} • {selectedReport.submittedWorks.length} تقديمات • {selectedReport.receivedWorks.length} مستلمات
                </span>
              </div>
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold mt-1">
                صيغة الملف: تقرير_أعمال_{selectedReport.projectName}_{selectedReport.reportDate}.xlsx
              </span>
            </div>
          )}
        </div>

        <div className="pt-2 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!selectedReport || isGeneratingPdf}
            onClick={() => void handleExportSelectedPdf('download')}
            className="w-full sm:w-auto px-6 py-3 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-rose-600/20 transition-all"
          >
            {isGeneratingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4" />
            )}
            <span>{isGeneratingPdf ? 'جاري إنشاء ملف PDF...' : 'تصدير هذا التقرير إلى PDF الآن'}</span>
          </button>

          <button
            type="button"
            disabled={!selectedReport || isGeneratingPdf}
            onClick={() => void handleExportSelectedPdf('print')}
            className="w-full sm:w-auto px-4 py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-all"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة</span>
          </button>

          <button
            type="button"
            disabled={!selectedReport}
            onClick={handleExportExcel}
            className="w-full sm:w-auto px-6 py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-emerald-600/20 transition-all"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>تصدير إلى Excel (.xlsx)</span>
          </button>

          {reports.length > 1 && (
            <button
              type="button"
              disabled={isGeneratingPdf}
              onClick={() => void handleExportAllReportsPdf()}
              className="w-full sm:w-auto px-5 py-3 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 disabled:opacity-50 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-all"
            >
              <FileDown className="w-4 h-4" />
              <span>تصدير جميع التقارير PDF ({reports.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* =========================================================================
          SECTION 2: PDF & CSV BULK EXPORTS
          ========================================================================= */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Export All Submittals PDF & CSV */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-blue-600">
              <Layers className="w-5 h-5" />
              <h4 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base">
                سجل التقديمات الهندسية الشامل (PDF / CSV)
              </h4>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              تصدير جدول بيانات مجمع لكافة بنود التقديمات المقدمة والمستلمة عبر كافة التقارير والمشاريع مع تفاصيل أرقام المراجعات (REV) والمواقف (Status).
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isGeneratingPdf || reports.length === 0}
              onClick={() => void handleExportSubmittalsPdf()}
              className="w-full py-2.5 px-4 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>تصدير PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportSubmittalsCSV}
              className="w-full py-2.5 px-4 bg-slate-900 text-white border border-[#F5B301]/70 hover:bg-[#F5B301] hover:text-[#0B0D11] dark:bg-[#1A1E26] dark:text-[#F1F5F9] dark:border-[#F5B301]/55 dark:hover:bg-[#F5B301] dark:hover:text-[#0B0D11] rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>تصدير CSV</span>
            </button>
          </div>
        </div>

        {/* Export All Issues PDF & CSV */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-violet-600">
              <AlertTriangle className="w-5 h-5" />
              <h4 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base">
                سجل بلاغات وعوائق المواقع (PDF / CSV)
              </h4>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              تصدير قائمة كاملة بكافة البلاغات المسجلة من مهندسي المواقع مع الأولوية (عاجل/عادي)، حالة المعالجة، والتعليق الإداري لفرق DC.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isGeneratingPdf || issues.length === 0}
              onClick={() => void handleExportIssuesPdf()}
              className="w-full py-2.5 px-4 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>تصدير PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportIssuesCSV}
              className="w-full py-2.5 px-4 bg-violet-600 hover:bg-violet-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>تصدير CSV</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
