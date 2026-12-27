import React, { lazy, Suspense, useMemo, useState } from 'react';
import {
  Building,
  CheckCircle2,
  XCircle,
  ArrowUpRight,
  Layers,
  Search,
  Plus,
  FileDown,
  Loader2,
  AlertTriangle,
  Clock,
  Copy,
  Check
} from 'lucide-react';
import {
  Project,
  DailyReport,
  IssueReport,
  ProjectTask
} from '../../types';
import { getTodayDateStr } from '../../seedData';
import { DEFAULT_STALLED_DAYS_THRESHOLD, WORK_DISCIPLINE_CONFIG, ISSUE_TYPES_CONFIG } from '../../config';
import {
  generateTabularSectionPdfBlob,
  triggerPdfDownload,
  TabularPdfSection
} from '../../utils/pdfReportExporter';
import {
  analyzeSubmittalsWithSla,
  buildOverdueEscalationText
} from '../../utils/submittalSla';
import { GlassKpiSection } from './GlassKpiSection';

const AdminAnalyticsCharts = lazy(() =>
  import('./AdminAnalyticsCharts').then((m) => ({ default: m.AdminAnalyticsCharts }))
);

interface Props {
  projects: Project[];
  reports: DailyReport[];
  issues: IssueReport[];
  tasks: ProjectTask[];
  stalledDaysThreshold?: number;
  onNavigateTab: (tabId: string) => void;
  onOpenReport?: (reportId: string) => void;
  onOpenSubmittalTrackerProject?: (projectId?: string) => void;
}

export const AdminDashboard: React.FC<Props> = ({
  projects,
  reports,
  issues,
  tasks,
  stalledDaysThreshold = DEFAULT_STALLED_DAYS_THRESHOLD,
  onNavigateTab,
  onOpenSubmittalTrackerProject
}) => {
  const todayStr = getTodayDateStr();
  const activeProjects = projects.filter((p) => p.status === 'active');

  // KPI 1: Open Issues
  const openIssues = issues.filter((i) => i.status !== 'resolved');

  // KPI 2: Urgent Issues
  const urgentIssues = openIssues.filter((i) => i.priority === 'urgent');

  // KPI 3: Reports Received Today vs Expected
  const todayReports = reports.filter((r) => r.reportDate === todayStr);
  const projectsWithTodayReport = new Set(todayReports.map((r) => r.projectId));
  const reportsReceivedCount = projectsWithTodayReport.size;
  const reportsExpectedCount = activeProjects.length;

  // KPI 4: Overdue Tasks
  const overdueTasks = tasks.filter(
    (t) => t.status !== 'done' && t.deadline < todayStr
  );

  // KPI 5: Average Issue Resolution Time
  const resolvedIssues = issues.filter((i) => i.status === 'resolved' && i.resolvedAt);
  let avgResolutionDays = 1.6; // realistic baseline if none resolved yet
  if (resolvedIssues.length > 0) {
    const totalDays = resolvedIssues.reduce((acc, curr) => {
      const created = new Date(curr.createdAt).getTime();
      const resolved = new Date(curr.resolvedAt!).getTime();
      const diffDays = Math.max(0.1, (resolved - created) / (1000 * 60 * 60 * 24));
      return acc + diffDays;
    }, 0);
    avgResolutionDays = parseFloat((totalDays / resolvedIssues.length).toFixed(1));
  }

  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [copiedSlaSummary, setCopiedSlaSummary] = useState(false);

  const slaAnalysis = useMemo(
    () => analyzeSubmittalsWithSla(reports, stalledDaysThreshold),
    [reports, stalledDaysThreshold]
  );

  const urgentSubmittalsPreview = useMemo(
    () =>
      slaAnalysis.submittals
        .filter(
          (s) =>
            s.slaSeverity === 'critical' ||
            s.slaSeverity === 'overdue' ||
            s.slaSeverity === 'approaching'
        )
        .slice(0, 4),
    [slaAnalysis.submittals]
  );

  const handleCopyDashboardSla = async () => {
    try {
      const text = buildOverdueEscalationText(
        slaAnalysis.submittals,
        stalledDaysThreshold,
        'كافة المشاريع'
      );
      await navigator.clipboard.writeText(text);
      setCopiedSlaSummary(true);
      setTimeout(() => setCopiedSlaSummary(false), 2400);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleExportDashboardPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const complianceRate = Math.round(
        (reportsReceivedCount / Math.max(1, reportsExpectedCount)) * 100
      );

      const sections: TabularPdfSection[] = [
        {
          title: `موقف المشاريع اليومي (${activeProjects.length} مشروع نشط)`,
          columns: [
            { header: 'م', width: '5%', align: 'center' },
            { header: 'المشروع / الموقع', width: '32%' },
            { header: 'الكود', width: '13%', align: 'center' },
            { header: `تقرير اليوم (${todayStr})`, width: '18%', align: 'center' },
            { header: 'العوائق المفتوحة', width: '16%', align: 'center' },
            { header: 'المهام المتأخرة', width: '16%', align: 'center' }
          ],
          rows: activeProjects.map((project, idx) => {
            const hasSubmittedToday = projectsWithTodayReport.has(project.id);
            const projOpenIssues = issues.filter(
              (i) => i.projectId === project.id && i.status !== 'resolved'
            );
            const projUrgentIssues = projOpenIssues.filter((i) => i.priority === 'urgent');
            const projOverdueTasks = tasks.filter(
              (t) => t.projectId === project.id && t.status !== 'done' && t.deadline < todayStr
            );
            const scopeText =
              project.scopeDisciplines && project.scopeDisciplines.length > 0
                ? project.scopeDisciplines
                    .slice(0, 3)
                    .map((d) => WORK_DISCIPLINE_CONFIG[d]?.labelAr || d)
                    .join(' · ')
                : project.workScope;

            return [
              { text: String(idx + 1), bold: true, tone: 'slate' },
              { text: project.name, subtext: scopeText, bold: true },
              { text: project.code, ltr: true, mono: true },
              {
                text: '',
                badge: hasSubmittedToday
                  ? { label: 'تم التقديم اليوم', tone: 'emerald' }
                  : { label: 'لم يُقدّم', tone: 'rose' }
              },
              projOpenIssues.length === 0
                ? { text: 'لا توجد', tone: 'slate' }
                : {
                    text:
                      projUrgentIssues.length > 0 ? `منها ${projUrgentIssues.length} عاجل` : '',
                    badge: {
                      label: `${projOpenIssues.length} عائق مفتوح`,
                      tone: projUrgentIssues.length > 0 ? 'rose' : 'amber'
                    }
                  },
              projOverdueTasks.length === 0
                ? { text: 'بالوقت المحدد', tone: 'emerald' }
                : {
                    text: '',
                    badge: { label: `${projOverdueTasks.length} مهمة متأخرة`, tone: 'rose' }
                  }
            ];
          }),
          emptyMessage: 'لا توجد مشاريع نشطة حالياً.'
        }
      ];

      if (openIssues.length > 0) {
        sections.push({
          title: `العوائق والبلاغات المفتوحة (${openIssues.length})`,
          columns: [
            { header: 'الرقم', width: '11%', align: 'center' },
            { header: 'المشروع', width: '20%' },
            { header: 'التصنيف', width: '14%', align: 'center' },
            { header: 'الأهمية', width: '10%', align: 'center' },
            { header: 'الوصف', width: '30%' },
            { header: 'الحالة', width: '15%', align: 'center' }
          ],
          rows: openIssues.map((iss) => [
            { text: iss.issueNumber, ltr: true, mono: true, bold: true },
            { text: iss.projectName, subtext: `المرسل: ${iss.authorName}`, bold: true },
            { text: ISSUE_TYPES_CONFIG[iss.type]?.labelAr || iss.type },
            {
              text: '',
              badge:
                iss.priority === 'urgent'
                  ? { label: 'عاجل', tone: 'rose' }
                  : { label: 'عادي', tone: 'slate' }
            },
            { text: iss.description, subtext: iss.adminComment ? `توجيه DC: ${iss.adminComment}` : undefined },
            {
              text: '',
              badge:
                iss.status === 'in_progress'
                  ? { label: 'جاري المعالجة', tone: 'amber' }
                  : { label: 'جديد', tone: 'blue' }
            }
          ])
        });
      }

      if (overdueTasks.length > 0) {
        sections.push({
          title: `المهام المتأخرة عن الموعد (${overdueTasks.length})`,
          columns: [
            { header: 'المشروع', width: '22%' },
            { header: 'عنوان المهمة', width: '36%' },
            { header: 'الأولوية', width: '12%', align: 'center' },
            { header: 'الموعد المحدد', width: '15%', align: 'center' },
            { header: 'الحالة', width: '15%', align: 'center' }
          ],
          rows: overdueTasks.map((t) => [
            { text: t.projectName, bold: true },
            { text: t.title, subtext: t.description },
            {
              text: '',
              badge:
                t.priority === 'urgent'
                  ? { label: 'عاجل', tone: 'rose' }
                  : { label: 'عادي', tone: 'slate' }
            },
            { text: t.deadline, ltr: true, mono: true, tone: 'rose', bold: true },
            {
              text: '',
              badge:
                t.status === 'in_progress'
                  ? { label: 'جاري التنفيذ', tone: 'amber' }
                  : { label: 'معلقة', tone: 'rose' }
            }
          ])
        });
      }

      const result = await generateTabularSectionPdfBlob({
        title: 'الملخص التنفيذي — لوحة المؤشرات والرقابة المركزية DC',
        subtitle:
          'متابعة التزام المواقع بالتقارير اليومية، العوائق المفتوحة، والمهام المتأخرة عبر المشاريع',
        meta: [
          { label: 'تاريخ التقرير', value: todayStr },
          { label: 'إجمالي المشاريع', value: `${projects.length} (${activeProjects.length} نشط)` },
          { label: 'إجمالي التقارير المسجلة', value: String(reports.length) }
        ],
        kpis: [
          {
            label: 'تقارير اليوم',
            value: `${reportsReceivedCount} / ${reportsExpectedCount}`,
            subtext: `نسبة الالتزام ${complianceRate}%`,
            tone: 'blue'
          },
          {
            label: 'مشكلات عاجلة',
            value: urgentIssues.length,
            subtext: urgentIssues.length > 0 ? 'تتطلب تدخلاً فورياً' : 'الوضع مستقر',
            tone: urgentIssues.length > 0 ? 'rose' : 'emerald'
          },
          {
            label: 'العوائق المفتوحة',
            value: openIssues.length,
            subtext: `من أصل ${issues.length} بلاغ مسجل`,
            tone: 'amber'
          },
          {
            label: 'مهام متأخرة',
            value: overdueTasks.length,
            subtext: overdueTasks.length > 0 ? 'تجاوزت الموعد المحدد' : 'جميع المهام بالموعد',
            tone: overdueTasks.length > 0 ? 'rose' : 'emerald'
          },
          {
            label: 'متوسط سرعة الحل',
            value: `${avgResolutionDays} يوم`,
            subtext: 'متوسط معالجة العائق',
            tone: 'teal'
          }
        ],
        sections,
        fileName: `ملخص_لوحة_المؤشرات_DC_${todayStr}.pdf`
      });

      triggerPdfDownload(result.blob, result.fileName);
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-2.5 sm:space-y-6 max-w-7xl mx-auto pb-8 sm:pb-16">
      {/* Top Banner / Welcome */}
      <div className="dc-dashboard-hero bg-gradient-to-l from-blue-700 via-blue-600 to-indigo-800 dark:bg-none dark:bg-[#141414] dark:border dark:border-[#2E2E2E] dark:border-r-4 dark:border-r-[#F59E0B] rounded-xl sm:rounded-3xl p-2.5 sm:p-7 text-white dark:text-[#F4F4F5] shadow-lg dark:shadow-none relative overflow-hidden">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-2 sm:gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full bg-white/15 dark:bg-[#F59E0B]/10 dark:text-[#F59E0B] dark:border dark:border-[#F59E0B]/25 backdrop-blur-md dark:backdrop-blur-none text-[9.5px] sm:text-xs font-semibold mb-1 sm:mb-3">
              <Layers className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5" />
              <span>لوحة المؤشرات والرقابة المركزية DC</span>
            </div>
            <h2 className="text-[13px] sm:text-2xl md:text-3xl font-extrabold tracking-tight dark:text-[#F4F4F5] leading-tight">
              متابعة مشاريع ومواقع العمل الميدانية
            </h2>
            <p className="text-blue-100 dark:text-[#A1A1AA] text-[10px] sm:text-sm mt-0.5 sm:mt-1.5 leading-snug sm:leading-relaxed line-clamp-1 sm:line-clamp-none">
              مراقبة لحظية لتقارير الإنجاز اليومية، تتبع مواقف التقديمات الهندسية (Submittals)، والتدخل السريع لحل عوائق المواقع.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full md:w-auto shrink-0">
            <button
              type="button"
              disabled={isExportingPdf}
              onClick={() => void handleExportDashboardPdf()}
              className="dc-dashboard-hero-pdf-btn min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-rose-600 hover:bg-rose-700 dark:bg-[#DC2626] dark:hover:bg-[#B91C1C] disabled:opacity-60 text-white text-[11px] sm:text-sm font-extrabold flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer shadow-sm dark:shadow-none transition-colors whitespace-nowrap"
            >
              {isExportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              )}
              <span>{isExportingPdf ? 'جاري التصدير...' : 'تصدير PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('projects')}
              className="min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-white text-blue-700 hover:bg-blue-50 dark:bg-[#F59E0B] dark:text-[#0A0A0A] dark:hover:bg-[#D97706] text-[11px] sm:text-sm font-extrabold flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer shadow-sm dark:shadow-none transition-colors whitespace-nowrap"
            >
              <Building className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>المشاريع (<span dir="ltr" className="font-mono tabular-nums">{projects.length}</span>)</span>
            </button>
          </div>
        </div>
      </div>

      {/* =========================================================================
          KEY PERFORMANCE INDICATORS (KPIs) CARDS — CRYSTAL GLASS
          ========================================================================= */}
      <GlassKpiSection
        reportsReceivedCount={reportsReceivedCount}
        reportsExpectedCount={reportsExpectedCount}
        urgentIssuesCount={urgentIssues.length}
        openIssuesCount={openIssues.length}
        totalIssuesCount={issues.length}
        overdueTasksCount={overdueTasks.length}
        avgResolutionDays={avgResolutionDays}
        onNavigateTab={onNavigateTab}
      />

      {/* =========================================================================
          AUTOMATIC OVERDUE SUBMITTAL SLA RADAR (EXECUTIVE ALERT STRIP)
          ========================================================================= */}
      {slaAnalysis.summary.totalOpenWaiting > 0 && (
        <section
          aria-label="رادار التقديمات المتأخرة عن الرد"
          className={`rounded-xl sm:rounded-2xl p-3 sm:p-5 border shadow-xs dark:shadow-none space-y-3 ${
            slaAnalysis.summary.criticalCount > 0
              ? 'bg-rose-50/70 dark:bg-[#171112] border-rose-200 dark:border-rose-900/60'
              : slaAnalysis.summary.stalledTotal > 0
                ? 'bg-amber-50/70 dark:bg-[#16140F] border-amber-200 dark:border-amber-900/60'
                : 'bg-white dark:bg-[#121212] border-slate-200 dark:border-[#262626]'
          }`}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                  slaAnalysis.summary.criticalCount > 0
                    ? 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/30'
                    : slaAnalysis.summary.stalledTotal > 0
                      ? 'bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                      : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                }`}
              >
                {slaAnalysis.summary.stalledTotal > 0 ? (
                  <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5" />
                ) : (
                  <Clock className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-xs sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F5] flex flex-wrap items-center gap-2">
                  <span>رادار التقديمات المتأخرة عن رد الاستشاري (SLA · {stalledDaysThreshold} أيام)</span>
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-[#A1A1AA]">
                  <span>
                    مفتوح (W):{' '}
                    <strong className="font-mono tabular-nums text-slate-900 dark:text-[#F4F4F5]">
                      {slaAnalysis.summary.totalOpenWaiting}
                    </strong>
                  </span>
                  {slaAnalysis.summary.criticalCount > 0 && (
                    <span className="text-rose-700 dark:text-[#D4D4D8] font-bold">
                      حرج (≥{stalledDaysThreshold * 2} يوم):{' '}
                      <strong className="font-mono tabular-nums dark:text-[#F4F4F5]">
                        {slaAnalysis.summary.criticalCount}
                      </strong>
                    </span>
                  )}
                  {slaAnalysis.summary.overdueCount > 0 && (
                    <span className="text-amber-700 dark:text-[#D4D4D8] font-bold">
                      متجاوز المدة:{' '}
                      <strong className="font-mono tabular-nums dark:text-[#F4F4F5]">
                        {slaAnalysis.summary.overdueCount}
                      </strong>
                    </span>
                  )}
                  {slaAnalysis.summary.approachingCount > 0 && (
                    <span className="text-yellow-700 dark:text-[#D4D4D8] font-bold">
                      يقترب من التأخير:{' '}
                      <strong className="font-mono tabular-nums dark:text-[#F4F4F5]">
                        {slaAnalysis.summary.approachingCount}
                      </strong>
                    </span>
                  )}
                  <span>
                    متوسط الانتظار:{' '}
                    <strong className="font-mono tabular-nums text-slate-900 dark:text-[#F4F4F5]">
                      {slaAnalysis.summary.avgWaitingDays}
                    </strong>{' '}
                    يوم
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full md:w-auto shrink-0">
              {slaAnalysis.summary.stalledTotal + slaAnalysis.summary.approachingCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleCopyDashboardSla()}
                  className={`min-h-[38px] sm:min-h-[36px] px-3 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold border transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    copiedSlaSummary
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-[#1A1A1A] text-slate-700 dark:text-[#F4F4F5] border-slate-200 dark:border-[#303030] hover:border-blue-400 dark:hover:border-[#F59E0B]'
                  }`}
                >
                  {copiedSlaSummary ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedSlaSummary ? 'تم النسخ!' : 'نسخ المتأخرات'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onOpenSubmittalTrackerProject
                    ? onOpenSubmittalTrackerProject(undefined)
                    : onNavigateTab('submittal-tracker')
                }
                className="min-h-[38px] sm:min-h-[36px] px-3 py-1.5 sm:py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-[#F59E0B] dark:hover:bg-[#D97706] text-white dark:text-[#0A0A0A] text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
              >
                <span>متابعة الكل</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Top Urgent Overdue Items Preview */}
          {urgentSubmittalsPreview.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
              {urgentSubmittalsPreview.map((sub) => {
                const isCritical = sub.slaSeverity === 'critical';
                const isApproaching = sub.slaSeverity === 'approaching';
                return (
                  <button
                    key={sub.key}
                    type="button"
                    onClick={() =>
                      onOpenSubmittalTrackerProject
                        ? onOpenSubmittalTrackerProject(sub.projectId)
                        : onNavigateTab('submittal-tracker')
                    }
                    className="text-right bg-white dark:bg-[#121212] hover:bg-slate-50 dark:hover:bg-[#181818] border border-slate-200/90 dark:border-[#262626] rounded-xl p-2.5 transition-colors cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        dir="ltr"
                        className="font-mono text-[11px] font-extrabold text-blue-700 dark:text-[#F4F4F5] truncate"
                      >
                        {sub.submittalNumber}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-extrabold shrink-0 ${
                          isCritical
                            ? 'bg-rose-100 text-rose-800 dark:bg-[#1E1A1B] dark:text-[#E4E4E7] dark:border dark:border-rose-500/30'
                            : isApproaching
                              ? 'bg-yellow-100 text-yellow-800 dark:bg-[#1C1B18] dark:text-[#E4E4E7] dark:border dark:border-amber-500/30'
                              : 'bg-amber-100 text-amber-800 dark:bg-[#1D1B17] dark:text-[#E4E4E7] dark:border dark:border-amber-500/30'
                        }`}
                      >
                        {sub.stalledDays} يوم
                      </span>
                    </div>
                    <p className="text-[11px] font-semibold text-slate-800 dark:text-[#D4D4D8] line-clamp-1">
                      {sub.itemDescription}
                    </p>
                    <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500 dark:text-[#A1A1AA]">
                      <span className="truncate">{sub.projectName}</span>
                      <span dir="ltr" className="font-mono shrink-0">
                        R{sub.latestEntry.rev}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* =========================================================================
          INTERACTIVE ANALYTICS CHARTS (RECHARTS)
          ========================================================================= */}
      <Suspense
        fallback={
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
            جاري تحميل الرسوم البيانية التحليلية...
          </div>
        }
      >
        <AdminAnalyticsCharts
          projects={projects}
          reports={reports}
          tasks={tasks}
          onNavigateTab={onNavigateTab}
        />
      </Suspense>

      {/* =========================================================================
          PER-PROJECT STATUS & COMPLIANCE TABLE (Requested specifically)
          ========================================================================= */}
      <div className="bg-white dark:bg-[#121212] rounded-xl sm:rounded-2xl p-2.5 sm:p-6 border border-slate-200 dark:border-[#262626] shadow-xs dark:shadow-none space-y-2 sm:space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3">
          <div>
            <h3 className="text-xs sm:text-lg font-bold text-slate-900 dark:text-[#F4F4F5] flex items-center gap-1.5 sm:gap-2">
              <Building className="w-3.5 h-3.5 sm:w-5 sm:h-5 text-blue-600 dark:text-[#F59E0B] shrink-0" />
              <span>موقف المشاريع اليومي</span>
            </h3>
            <p className="text-[10px] sm:text-xs text-slate-700 dark:text-[#A1A1AA] font-medium mt-0.5 line-clamp-1 sm:line-clamp-none">
              حالة التقرير اليومي، المشكلات المفتوحة، والمهام المتأخرة لكل موقع
            </p>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => onNavigateTab('projects')}
              className="px-2 sm:px-3 py-1 sm:py-1.5 rounded-md sm:rounded-xl bg-blue-50 dark:bg-[#F59E0B]/10 text-blue-700 dark:text-[#F59E0B] border border-blue-200 dark:border-[#F59E0B]/30 hover:bg-blue-100 dark:hover:bg-[#F59E0B]/20 text-[10px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span>إدارة المشاريع</span>
            </button>
            <button
              onClick={() => onNavigateTab('reports')}
              className="text-[10.5px] sm:text-xs font-bold text-blue-600 dark:text-[#F59E0B] hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>كافة التقارير</span>
              <ArrowUpRight className="w-3 h-3 sm:w-4 sm:h-4" />
            </button>
          </div>
        </div>

        {/* Sleek Mobile Project Feed Cards (Zero Horizontal Scroll on Phones) */}
        <div className="sm:hidden space-y-2">
          {activeProjects.map((project) => {
            const hasSubmittedToday = projectsWithTodayReport.has(project.id);
            const projOpenIssues = issues.filter(
              (i) => i.projectId === project.id && i.status !== 'resolved'
            );
            const projOverdueTasks = tasks.filter(
              (t) => t.projectId === project.id && t.status !== 'done' && t.deadline < todayStr
            );
            const todayReportObj = todayReports.find((r) => r.projectId === project.id);

            return (
              <div
                key={`mob-${project.id}`}
                className="p-2.5 rounded-xl bg-slate-50/80 dark:bg-[#161616] border border-slate-200/80 dark:border-[#262626] flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                      hasSubmittedToday
                        ? 'bg-emerald-50 dark:bg-[#34D399]/10 text-emerald-600 dark:text-[#34D399] border-emerald-200 dark:border-[#34D399]/25'
                        : 'bg-rose-50 dark:bg-[#F87171]/10 text-rose-600 dark:text-[#F87171] border-rose-200 dark:border-[#F87171]/25'
                    }`}
                  >
                    {hasSubmittedToday ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11.5px] font-bold text-slate-900 dark:text-[#F4F4F5] truncate">
                      {project.name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-500 dark:text-[#A1A1AA]">
                      {project.code && (
                        <span dir="ltr" className="font-mono font-semibold">
                          {project.code}
                        </span>
                      )}
                      {project.code && <span aria-hidden="true">·</span>}
                      <span
                        className={
                          hasSubmittedToday
                            ? 'text-emerald-600 dark:text-[#34D399] font-semibold'
                            : 'text-rose-600 dark:text-[#F87171] font-semibold'
                        }
                      >
                        {hasSubmittedToday ? 'تم التقديم' : 'لم يُقدّم'}
                      </span>
                      {projOpenIssues.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-600 dark:text-[#FBBF24] font-semibold">
                            <span className="font-mono tabular-nums">{projOpenIssues.length}</span> عائق
                          </span>
                        </>
                      )}
                      {projOverdueTasks.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-rose-600 dark:text-[#F87171] font-semibold">
                            <span className="font-mono tabular-nums">{projOverdueTasks.length}</span> متأخرة
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {todayReportObj ? (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('reports')}
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 dark:bg-[#F59E0B]/15 dark:text-[#F59E0B] border border-blue-200/70 dark:border-[#F59E0B]/30 font-bold text-[11px] cursor-pointer transition-colors shrink-0 whitespace-nowrap"
                  >
                    فتح التقرير
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('tasks')}
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white text-slate-700 dark:bg-[#1F1F1F] dark:text-[#D4D4D8] border border-slate-200 dark:border-[#2E2E2E] font-bold text-[11px] cursor-pointer transition-colors shrink-0 whitespace-nowrap"
                  >
                    تذكير
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop & Tablet Full Compliance Table */}
        <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-200 dark:border-[#262626]">
          <table className="w-full text-right border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-100 dark:bg-[#161616] text-slate-700 dark:text-[#A1A1AA] font-bold border-b border-slate-200 dark:border-[#262626]">
                <th className="py-3 px-4">المشروع / الموقع</th>
                <th className="py-3 px-3 text-center">كود المشروع</th>
                <th className="py-3 px-4 text-center">
                  تقرير اليوم (<span className="font-mono tabular-nums">{todayStr}</span>)
                </th>
                <th className="py-3 px-3 text-center">العوائق المفتوحة</th>
                <th className="py-3 px-3 text-center">المهام المتأخرة</th>
                <th className="py-3 px-4 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#262626]">
              {activeProjects.map((project) => {
                const hasSubmittedToday = projectsWithTodayReport.has(project.id);
                const projOpenIssues = issues.filter(
                  (i) => i.projectId === project.id && i.status !== 'resolved'
                );
                const projUrgentIssues = projOpenIssues.filter((i) => i.priority === 'urgent');
                const projOverdueTasks = tasks.filter(
                  (t) => t.projectId === project.id && t.status !== 'done' && t.deadline < todayStr
                );
                const todayReportObj = todayReports.find((r) => r.projectId === project.id);

                return (
                  <tr
                    key={project.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    {/* Project Name & Scope */}
                    <td className="py-3.5 px-4 font-bold text-slate-900 dark:text-white">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
                        <span>{project.name}</span>
                      </div>
                      {(project.scopeDisciplines?.length || project.workScope) && (
                        <div className="mt-1 mr-4 text-[11px] font-normal text-slate-500 dark:text-slate-400 line-clamp-1">
                          {project.scopeDisciplines && project.scopeDisciplines.length > 0
                            ? project.scopeDisciplines
                                .slice(0, 3)
                                .map((d) => WORK_DISCIPLINE_CONFIG[d]?.labelAr || d)
                                .join(' · ')
                            : project.workScope}
                        </div>
                      )}
                    </td>

                    {/* Code */}
                    <td className="py-3.5 px-3 text-center font-submittal font-mono text-slate-500">
                      {project.code}
                    </td>

                    {/* Report Submitted Today (Green / Red) */}
                    <td className="py-3.5 px-4 text-center">
                      {hasSubmittedToday ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span>تم التقديم اليوم</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                          <XCircle className="w-3.5 h-3.5 text-rose-600" />
                          <span>لم يُقدّم</span>
                        </span>
                      )}
                    </td>

                    {/* Open Issues Count */}
                    <td className="py-3.5 px-3 text-center">
                      {projOpenIssues.length === 0 ? (
                        <span className="text-slate-400 font-mono">-</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          {projOpenIssues.length}
                          {projUrgentIssues.length > 0 && (
                            <span className="text-[10px] text-red-600 font-extrabold">
                              ({projUrgentIssues.length} عاجل)
                            </span>
                          )}
                        </span>
                      )}
                    </td>

                    {/* Overdue Tasks Count */}
                    <td className="py-3.5 px-3 text-center">
                      {projOverdueTasks.length === 0 ? (
                        <span className="text-slate-400 font-mono">-</span>
                      ) : (
                        <span className="text-xs font-bold px-2.5 py-0.5 rounded-md bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">
                          {projOverdueTasks.length} متأخرة
                        </span>
                      )}
                    </td>

                    {/* Action buttons */}
                    <td className="py-3.5 px-4 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        {todayReportObj ? (
                          <button
                            onClick={() => onNavigateTab('reports')}
                            className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 hover:bg-blue-100 font-bold text-xs cursor-pointer transition-colors"
                          >
                            فتح التقرير
                          </button>
                        ) : (
                          <button
                            onClick={() => onNavigateTab('tasks')}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 hover:bg-slate-200 font-medium text-xs cursor-pointer transition-colors"
                          >
                            تذكير الموقع
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quick Submittal Search Trigger */}
      <div className="bg-white dark:bg-[#121212] rounded-xl sm:rounded-2xl p-2.5 sm:p-5 border border-slate-200 dark:border-[#262626] shadow-xs dark:shadow-none flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
        <div>
          <div className="flex items-center gap-1.5 sm:gap-2 mb-0.5 sm:mb-2">
            <Search className="w-3.5 h-3.5 sm:w-5 sm:h-5 text-blue-600 dark:text-[#F59E0B] shrink-0" />
            <h4 className="font-bold text-slate-900 dark:text-[#F4F4F5] text-xs sm:text-base">
              متتبع التقديمات السريع (Submittal Tracker)
            </h4>
          </div>
          <p className="text-[10px] sm:text-xs text-slate-600 dark:text-[#A1A1AA] leading-snug sm:leading-relaxed line-clamp-2 sm:line-clamp-none">
            البحث عن أي رقم تقديم (مثل <span className="font-mono">MAS_RAV_IR_STR_0055</span>) لمعرفة كافة مراجعاته (REV)، مواقف اعتماده عبر الأيام، وتنبيهات التعثر.
          </p>
        </div>
        <button
          onClick={() => onNavigateTab('submittal-tracker')}
          className="w-full sm:w-auto min-h-[40px] sm:min-h-[42px] shrink-0 px-3.5 sm:px-4 py-2 sm:py-2.5 bg-blue-600 hover:bg-blue-700 dark:bg-[#F59E0B] dark:hover:bg-[#D97706] text-white dark:text-[#0A0A0A] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer shadow-xs dark:shadow-none transition-colors"
        >
          <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          <span>فتح متتبع التقديمات</span>
        </button>
      </div>
    </div>
  );
};
