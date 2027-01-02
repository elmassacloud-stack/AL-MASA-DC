import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
  PieChart,
  Pie
} from 'recharts';
import {
  BarChart3,
  FileCheck2,
  PieChart as PieChartIcon,
  ArrowUpLeft,
  Calendar,
  TrendingUp,
  TrendingDown,
  Minus
} from 'lucide-react';
import { DailyReport, Project, ProjectTask, SubmittalStatusCode } from '../../types';
import { getTodayDateStr } from '../../seedData';
import {
  normalizeSubmittalNumberKey,
  compareSubmittalCurrentStatus,
  SubmittalSourceType
} from '../../utils/submittalTracking';
import { ChartAxisTick, useIsCompactChart } from '../common/ChartAxisTick';

interface Props {
  projects: Project[];
  reports: DailyReport[];
  tasks: ProjectTask[];
  onNavigateTab: (tabId: string) => void;
}

interface ProjectSubmittalChartRow {
  projectId: string;
  projectName: string;
  shortName: string;
  code: string;
  approved: number; // A + B
  approvedA: number;
  approvedB: number;
  rejected: number; // C + D
  resubmitC: number;
  rejectedD: number;
  underReview: number; // W
  onHold: number; // H
  total: number;
  decidedTotal: number;
  acceptanceRate: number;
}

function shortenLabel(label: string, maxLen = 14): string {
  const clean = (label || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

interface CustomTooltipProps<T> {
  active?: boolean;
  payload?: Array<{ payload: T }>;
}

const SubmittalChartTooltip: React.FC<CustomTooltipProps<ProjectSubmittalChartRow>> = ({
  active,
  payload
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div
      dir="rtl"
      className="bg-white dark:bg-[#1A1B1F] border border-slate-200 dark:border-[#34353D] text-slate-900 dark:text-[#F4F4F6] rounded-xl p-3 shadow-xl dark:shadow-none text-xs space-y-1.5 min-w-[215px]"
    >
      <div className="font-bold text-slate-900 dark:text-[#F4F4F6] border-b border-slate-100 dark:border-[#2A2B30] pb-1.5">
        {row.projectName}
        {row.code ? (
          <span className="font-mono text-[10px] text-slate-500 dark:text-[#A3A6B0] mr-1.5">
            ({row.code})
          </span>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A3A6B0]">مقبولة (A / B):</span>
        <span className="font-mono tabular-nums font-extrabold text-[#10B981]">
          {row.approved}
          <span className="text-[10px] text-slate-400 dark:text-[#A3A6B0] font-normal mr-1">
            (A:{row.approvedA} · B:{row.approvedB})
          </span>
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A3A6B0]">مرفوضة / إعادة (C / D):</span>
        <span className="font-mono tabular-nums font-extrabold text-[#FF0000]">
          {row.rejected}
          <span className="text-[10px] text-slate-400 dark:text-[#A3A6B0] font-normal mr-1">
            (C:{row.resubmitC} · D:{row.rejectedD})
          </span>
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A3A6B0]">قيد المراجعة (W):</span>
        <span className="font-mono tabular-nums font-bold text-[#F59E0B]">
          {row.underReview}
        </span>
      </div>
      {row.onHold > 0 && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600 dark:text-[#A3A6B0]">معلق (H):</span>
          <span className="font-mono tabular-nums font-bold text-purple-600 dark:text-[#A855F7]">
            {row.onHold}
          </span>
        </div>
      )}
      <div className="pt-1 border-t border-slate-100 dark:border-[#2A2B30] flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A3A6B0] font-semibold">نسبة القبول:</span>
        <span className="font-mono tabular-nums font-extrabold text-blue-600 dark:text-[#38BDF8]">
          {row.decidedTotal > 0 ? `${row.acceptanceRate}%` : '—'}
        </span>
      </div>
    </div>
  );
};

interface DonutSlice {
  name: string;
  value: number;
  color: string;
  percent: number;
}

const DonutTooltip: React.FC<CustomTooltipProps<DonutSlice>> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  return (
    <div
      dir="rtl"
      className="bg-white dark:bg-[#1A1B1F] border border-slate-200 dark:border-[#34353D] text-slate-900 dark:text-[#F4F4F6] rounded-xl px-3 py-2 shadow-xl dark:shadow-none text-xs flex items-center gap-3"
    >
      <span className="font-bold text-slate-900 dark:text-[#F4F4F6]">{item.name}</span>
      <span className="font-mono tabular-nums font-extrabold text-blue-600 dark:text-[#38BDF8]">
        {item.value} ({item.percent}%)
      </span>
    </div>
  );
};

type AnalyticsPeriod = 'all' | '7d' | '30d' | '90d';

export const AdminAnalyticsCharts: React.FC<Props> = ({
  projects,
  reports,
  onNavigateTab
}) => {
  const [submittalChartMode, setSubmittalChartMode] = useState<'byProject' | 'ratio'>('byProject');
  const [analyticsPeriod, setAnalyticsPeriod] = useState<AnalyticsPeriod>('all');
  const isCompactChart = useIsCompactChart(640);
  const todayStr = getTodayDateStr();

  const periodDays =
    analyticsPeriod === '7d'
      ? 7
      : analyticsPeriod === '30d'
        ? 30
        : analyticsPeriod === '90d'
          ? 90
          : null;

  const { currentPeriodReports, previousPeriodReports } = useMemo(() => {
    if (periodDays === null) {
      return { currentPeriodReports: reports, previousPeriodReports: [] as DailyReport[] };
    }
    const nowMs = new Date(`${todayStr}T23:59:59`).getTime();
    const dayMs = 1000 * 60 * 60 * 24;
    const currentStartMs = nowMs - periodDays * dayMs;
    const previousStartMs = nowMs - periodDays * 2 * dayMs;

    const current: DailyReport[] = [];
    const previous: DailyReport[] = [];

    reports.forEach((rep) => {
      const repMs = new Date(`${rep.reportDate}T12:00:00`).getTime();
      if (!Number.isFinite(repMs)) return;
      if (repMs >= currentStartMs && repMs <= nowMs) {
        current.push(rep);
      } else if (repMs >= previousStartMs && repMs < currentStartMs) {
        previous.push(rep);
      }
    });

    return { currentPeriodReports: current, previousPeriodReports: previous };
  }, [reports, periodDays, todayStr]);

  // Approved (A/B) vs Rejected/Resubmit (C/D) submittals across projects
  // Deduplicates by (projectId, submittalNumber) using the latest date & revision so acceptance ratios are accurate
  const {
    submittalChartData,
    totalApproved,
    totalRejected,
    totalUnderReview,
    overallAcceptanceRate,
    donutSlices
  } = useMemo(() => {
    const projectMap = new Map<string, { id: string; name: string; code: string }>();
    projects.forEach((p) => {
      projectMap.set(p.id, { id: p.id, name: p.name, code: p.code });
    });
    reports.forEach((r) => {
      if (!projectMap.has(r.projectId)) {
        projectMap.set(r.projectId, {
          id: r.projectId,
          name: r.projectName || r.projectId,
          code: ''
        });
      }
    });

    interface TrackedSubmittal {
      projectId: string;
      status: SubmittalStatusCode;
      reportDate: string;
      timestamp: string;
      rev: number;
      sourceType: SubmittalSourceType;
    }

    const latestByKey = new Map<string, TrackedSubmittal>();
    let anonymousCounter = 0;

    currentPeriodReports.forEach((report) => {
      const reportTs = report.updatedAt || report.createdAt || '';
      const registerEntry = (
        submittalNumber: string,
        rev: number,
        status: SubmittalStatusCode,
        sourceType: SubmittalSourceType
      ) => {
        const cleanKey = normalizeSubmittalNumberKey(submittalNumber);
        const key = cleanKey
          ? `${report.projectId}::${cleanKey}`
          : `${report.projectId}::anon-${++anonymousCounter}`;
        const candidate: TrackedSubmittal = {
          projectId: report.projectId,
          status,
          reportDate: report.reportDate || '',
          timestamp: reportTs,
          rev: Number.isFinite(Number(rev)) ? Number(rev) : 0,
          sourceType
        };

        const current = latestByKey.get(key);
        if (!current || compareSubmittalCurrentStatus(candidate, current) < 0) {
          latestByKey.set(key, candidate);
        }
      };

      (report.submittedWorks || []).forEach((item) => {
        registerEntry(item.submittalNumber, item.rev, item.status, 'submitted');
      });
      (report.receivedWorks || []).forEach((item) => {
        registerEntry(item.submittalNumber, item.rev, item.status, 'received');
      });
    });

    const grouped = new Map<string, TrackedSubmittal[]>();
    latestByKey.forEach((entry) => {
      const arr = grouped.get(entry.projectId) || [];
      arr.push(entry);
      grouped.set(entry.projectId, arr);
    });

    const rows: ProjectSubmittalChartRow[] = Array.from(projectMap.values()).map((proj) => {
      const entries = grouped.get(proj.id) || [];
      const approvedA = entries.filter((e) => e.status === 'A').length;
      const approvedB = entries.filter((e) => e.status === 'B').length;
      const resubmitC = entries.filter((e) => e.status === 'C').length;
      const rejectedD = entries.filter((e) => e.status === 'D').length;
      const underReview = entries.filter((e) => e.status === 'W').length;
      const onHold = entries.filter((e) => e.status === 'H').length;

      const approved = approvedA + approvedB;
      const rejected = resubmitC + rejectedD;
      const decidedTotal = approved + rejected;
      const total = entries.length;
      const acceptanceRate = decidedTotal > 0 ? Math.round((approved / decidedTotal) * 100) : 0;

      return {
        projectId: proj.id,
        projectName: proj.name,
        shortName: shortenLabel(proj.name),
        code: proj.code,
        approved,
        approvedA,
        approvedB,
        rejected,
        resubmitC,
        rejectedD,
        underReview,
        onHold,
        total,
        decidedTotal,
        acceptanceRate
      };
    });

    rows.sort((a, b) => b.total - a.total || b.approved - a.approved);

    const sumApproved = rows.reduce((acc, r) => acc + r.approved, 0);
    const sumRejected = rows.reduce((acc, r) => acc + r.rejected, 0);
    const sumUnderReview = rows.reduce((acc, r) => acc + r.underReview, 0);
    const sumOnHold = rows.reduce((acc, r) => acc + r.onHold, 0);
    const sumDecided = sumApproved + sumRejected;
    const sumAll = sumApproved + sumRejected + sumUnderReview + sumOnHold;
    const overallAcc = sumDecided > 0 ? Math.round((sumApproved / sumDecided) * 100) : 0;

    const slices: DonutSlice[] = [
      {
        name: 'مقبولة (A / B)',
        value: sumApproved,
        color: 'var(--chart-completed)',
        percent: sumAll > 0 ? Math.round((sumApproved / sumAll) * 100) : 0
      },
      {
        name: 'مرفوضة / إعادة تقديم (C / D)',
        value: sumRejected,
        color: 'var(--chart-overdue)',
        percent: sumAll > 0 ? Math.round((sumRejected / sumAll) * 100) : 0
      },
      {
        name: 'قيد المراجعة (W)',
        value: sumUnderReview,
        color: 'var(--chart-pending)',
        percent: sumAll > 0 ? Math.round((sumUnderReview / sumAll) * 100) : 0
      },
      {
        name: 'معلق (H)',
        value: sumOnHold,
        color: 'var(--chart-hold)',
        percent: sumAll > 0 ? Math.round((sumOnHold / sumAll) * 100) : 0
      }
    ].filter((s) => s.value > 0);

    return {
      submittalChartData: rows,
      totalApproved: sumApproved,
      totalRejected: sumRejected,
      totalUnderReview: sumUnderReview,
      overallAcceptanceRate: overallAcc,
      donutSlices: slices
    };
  }, [projects, currentPeriodReports]);

  // Previous period baseline for period-over-period comparison
  const previousPeriodComparison = useMemo(() => {
    if (periodDays === null) return null;

    const latestByKey = new Map<
      string,
      {
        status: SubmittalStatusCode;
        reportDate: string;
        timestamp: string;
        rev: number;
        sourceType: SubmittalSourceType;
      }
    >();
    let anon = 0;

    previousPeriodReports.forEach((report) => {
      const reportTs = report.updatedAt || report.createdAt || '';
      const register = (
        submittalNumber: string,
        rev: number,
        status: SubmittalStatusCode,
        sourceType: SubmittalSourceType
      ) => {
        const cleanKey = normalizeSubmittalNumberKey(submittalNumber);
        const key = cleanKey
          ? `${report.projectId}::${cleanKey}`
          : `${report.projectId}::anon-${++anon}`;
        const candidate = {
          status,
          reportDate: report.reportDate || '',
          timestamp: reportTs,
          rev: Number.isFinite(Number(rev)) ? Number(rev) : 0,
          sourceType
        };
        const current = latestByKey.get(key);
        if (!current || compareSubmittalCurrentStatus(candidate, current) < 0) {
          latestByKey.set(key, candidate);
        }
      };

      (report.submittedWorks || []).forEach((item) =>
        register(item.submittalNumber, item.rev, item.status, 'submitted')
      );
      (report.receivedWorks || []).forEach((item) =>
        register(item.submittalNumber, item.rev, item.status, 'received')
      );
    });

    let prevApproved = 0;
    let prevRejected = 0;
    let prevWaiting = 0;
    latestByKey.forEach((entry) => {
      if (entry.status === 'A' || entry.status === 'B') prevApproved += 1;
      else if (entry.status === 'C' || entry.status === 'D') prevRejected += 1;
      else if (entry.status === 'W') prevWaiting += 1;
    });

    const prevDecided = prevApproved + prevRejected;
    const prevRate = prevDecided > 0 ? Math.round((prevApproved / prevDecided) * 100) : 0;

    return {
      prevApproved,
      prevRejected,
      prevWaiting,
      prevRate,
      prevTotal: latestByKey.size,
      approvedDelta: totalApproved - prevApproved,
      rejectedDelta: totalRejected - prevRejected,
      rateDelta: totalApproved + totalRejected > 0 && prevDecided > 0 ? overallAcceptanceRate - prevRate : null
    };
  }, [periodDays, previousPeriodReports, totalApproved, totalRejected, overallAcceptanceRate]);

  const totalSubmittalsCount = totalApproved + totalRejected + totalUnderReview;

  return (
    <section aria-label="التحليلات والرسوم البيانية للأداء" className="space-y-2.5 sm:space-y-4">
      {/* Section Header + Rolling Time-Range Comparison Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2 sm:gap-2.5">
          <div className="w-6 h-6 sm:w-9 sm:h-9 rounded-md sm:rounded-xl bg-blue-50 dark:bg-[#24262D] text-blue-600 dark:text-[#D6D8DE] flex items-center justify-center border border-blue-200/70 dark:border-[#3F434F] shrink-0">
            <BarChart3 className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-lg font-bold text-slate-900 dark:text-[#F4F4F6] leading-tight">
              تحليلات الأداء والمؤشرات البيانية للمشاريع
            </h3>
            <p className="text-[10px] sm:text-xs text-slate-600 dark:text-[#A3A6B0] font-medium line-clamp-1 sm:line-clamp-none">
              مقارنة فورية لمعدلات إنجاز المهام ونسب قبول ورفض التقديمات الهندسية عبر جميع المواقع والفترات الزمنية
            </p>
          </div>
        </div>

        <div
          className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#131417] border border-slate-200 dark:border-[#2A2B30] self-start sm:self-auto shrink-0"
          role="group"
          aria-label="تصفية ومقارنة التقديمات حسب الفترة الزمنية"
        >
          <Calendar className="w-3.5 h-3.5 text-slate-400 mr-1.5 hidden sm:block shrink-0" />
          {(
            [
              { id: 'all', label: 'الكل', desktopLabel: 'كل الفترات' },
              { id: '7d', label: '7 أيام', desktopLabel: 'آخر 7 أيام' },
              { id: '30d', label: '30 يوم', desktopLabel: 'آخر 30 يوم' },
              { id: '90d', label: '90 يوم', desktopLabel: 'آخر 90 يوم' }
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setAnalyticsPeriod(opt.id)}
              className={`min-h-[32px] sm:min-h-0 px-1.5 sm:px-2.5 py-1 rounded-lg text-[10.5px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap text-center ${
                analyticsPeriod === opt.id
                  ? 'bg-blue-600 text-white dark:bg-[#24262D] dark:text-[#F8F9FA] dark:border dark:border-[#3F434F]'
                  : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-[#F4F4F6]'
              }`}
            >
              <span className="sm:hidden">{opt.label}</span>
              <span className="hidden sm:inline">{opt.desktopLabel}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Approved (A/B) vs Rejected (C/D) Submittals Across Projects */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 sm:gap-5">
        {/* =====================================================================
            CHART 2: Approved (A/B) vs Rejected (C/D) Submittals Across Projects
            ===================================================================== */}
        <div className="xl:col-span-12 bg-white dark:bg-[#131417] rounded-xl sm:rounded-2xl p-3 sm:p-5 border border-slate-200 dark:border-[#2A2B30] shadow-xs dark:shadow-none flex flex-col justify-between gap-2.5 sm:gap-4">
          <div className="space-y-2 sm:space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-3">
              <div>
                <h4 className="font-bold text-[13px] sm:text-base text-slate-900 dark:text-[#F4F4F6] flex items-center gap-1.5 sm:gap-2">
                  <FileCheck2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-600 dark:text-[#D6D8DE] shrink-0" />
                  <span>التقديمات المقبولة مقابل المرفوضة</span>
                </h4>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[10.5px] sm:text-xs text-slate-600 dark:text-[#A3A6B0] mt-0.5 sm:mt-1">
                  <span>
                    نسبة القبول:{' '}
                    <strong className="font-mono tabular-nums text-emerald-600 dark:text-[#F4F4F6]">
                      {totalApproved + totalRejected > 0 ? `${overallAcceptanceRate}%` : '—'}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-700 dark:text-[#D6D8DE] font-semibold">
                    <span className="font-mono tabular-nums dark:text-[#F4F4F6]">{totalApproved}</span> مقبولة
                  </span>
                  <span aria-hidden="true">/</span>
                  <span className="text-rose-600 dark:text-[#D6D8DE] font-semibold">
                    <span className="font-mono tabular-nums dark:text-[#F4F4F6]">{totalRejected}</span> مرفوضة
                  </span>
                </div>
              </div>

              {/* Mode Switcher */}
              <div className="inline-flex items-center gap-1 p-0.5 sm:p-1 rounded-lg sm:rounded-xl bg-slate-100 dark:bg-[#1A1B1F] text-[10.5px] sm:text-xs">
                <button
                  type="button"
                  onClick={() => setSubmittalChartMode('byProject')}
                  className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-md sm:rounded-lg font-bold transition-colors cursor-pointer ${
                    submittalChartMode === 'byProject'
                      ? 'bg-white dark:bg-[#24262D] text-slate-900 dark:text-[#F8F9FA] dark:border dark:border-[#3F434F] shadow-2xs dark:shadow-none'
                      : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-[#F4F4F6]'
                  }`}
                >
                  حسب المشروع
                </button>
                <button
                  type="button"
                  onClick={() => setSubmittalChartMode('ratio')}
                  className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-md sm:rounded-lg font-bold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                    submittalChartMode === 'ratio'
                      ? 'bg-white dark:bg-[#24262D] text-slate-900 dark:text-[#F8F9FA] dark:border dark:border-[#3F434F] shadow-2xs dark:shadow-none'
                      : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-[#F4F4F6]'
                  }`}
                >
                  <PieChartIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  <span>النسبة الإجمالية</span>
                </button>
              </div>
            </div>

            {/* Period-over-Period Comparison Banner (visible when 7d/30d/90d is active) */}
            {previousPeriodComparison && periodDays !== null && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#1A1B1F] border border-slate-200/80 dark:border-[#2A2B30] text-[11px] sm:text-xs">
                <span className="font-bold text-slate-700 dark:text-[#D6D8DE]">
                  مقارنة آخر {periodDays} يوم بالفترة السابقة المماثلة ({periodDays} يوم):
                </span>
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                  <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200">
                    <span>المقبول:</span>
                    <span
                      className={
                        previousPeriodComparison.approvedDelta > 0
                          ? 'text-emerald-600 dark:text-[#34D399]'
                          : previousPeriodComparison.approvedDelta < 0
                            ? 'text-rose-600 dark:text-[#FB7185]'
                            : 'text-slate-500'
                      }
                    >
                      {previousPeriodComparison.approvedDelta > 0
                        ? `+${previousPeriodComparison.approvedDelta}`
                        : previousPeriodComparison.approvedDelta}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      (السابق: {previousPeriodComparison.prevApproved})
                    </span>
                  </span>

                  <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200">
                    <span>المرفوض:</span>
                    <span
                      className={
                        previousPeriodComparison.rejectedDelta < 0
                          ? 'text-emerald-600 dark:text-[#34D399]'
                          : previousPeriodComparison.rejectedDelta > 0
                            ? 'text-rose-600 dark:text-[#FB7185]'
                            : 'text-slate-500'
                      }
                    >
                      {previousPeriodComparison.rejectedDelta > 0
                        ? `+${previousPeriodComparison.rejectedDelta}`
                        : previousPeriodComparison.rejectedDelta}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      (السابق: {previousPeriodComparison.prevRejected})
                    </span>
                  </span>

                  {previousPeriodComparison.rateDelta !== null && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-extrabold ${
                        previousPeriodComparison.rateDelta > 0
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-[#10B981]/15 dark:text-[#34D399]'
                          : previousPeriodComparison.rateDelta < 0
                            ? 'bg-rose-50 text-rose-700 dark:bg-[#F43F5E]/15 dark:text-[#FB7185]'
                            : 'bg-slate-100 text-slate-600 dark:bg-[#222329] dark:text-[#A3A6B0]'
                      }`}
                    >
                      {previousPeriodComparison.rateDelta > 0 ? (
                        <TrendingUp className="w-3 h-3" />
                      ) : previousPeriodComparison.rateDelta < 0 ? (
                        <TrendingDown className="w-3 h-3" />
                      ) : (
                        <Minus className="w-3 h-3" />
                      )}
                      <span>
                        القبول{' '}
                        {previousPeriodComparison.rateDelta > 0
                          ? `+${previousPeriodComparison.rateDelta}%`
                          : `${previousPeriodComparison.rateDelta}%`}
                      </span>
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Chart Area */}
            {totalSubmittalsCount === 0 ? (
              <div className="h-44 sm:h-72 flex flex-col items-center justify-center text-center bg-slate-50/70 dark:bg-[#0E0F12] rounded-xl border border-dashed border-slate-200 dark:border-[#2A2B30] p-4 sm:p-6">
                <FileCheck2 className="w-6 h-6 sm:w-8 sm:h-8 text-slate-300 dark:text-[#52545C] mb-1.5 sm:mb-2" />
                <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-[#F4F4F6]">
                  لا توجد تقديمات هندسية مسجلة بعد
                </p>
                <p className="text-[10.5px] sm:text-xs text-slate-500 dark:text-[#A3A6B0] mt-0.5 sm:mt-1">
                  سيتم احتساب نسب القبول (A/B) والرفض (C/D) تلقائياً من التقارير اليومية.
                </p>
              </div>
            ) : submittalChartMode === 'byProject' ? (
              <div dir="ltr" className="w-full h-56 sm:h-72 pt-1 sm:pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={submittalChartData}
                    margin={{
                      top: 10,
                      right: 12,
                      left: isCompactChart ? -4 : -8,
                      bottom: (isCompactChart ? submittalChartData.length >= 3 : submittalChartData.length >= 5) ? 4 : 8
                    }}
                    barGap={4}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="var(--chart-grid)"
                    />
                    <XAxis
                      dataKey="shortName"
                      tick={
                        <ChartAxisTick
                          angled={
                            isCompactChart
                              ? submittalChartData.length >= 3
                              : submittalChartData.length >= 5
                          }
                          isCompact={isCompactChart}
                        />
                      }
                      axisLine={false}
                      tickLine={false}
                      interval={0}
                      height={
                        (isCompactChart
                          ? submittalChartData.length >= 3
                          : submittalChartData.length >= 5)
                          ? isCompactChart
                            ? 64
                            : 68
                          : 30
                      }
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{
                        fontSize: isCompactChart ? 10 : 11,
                        fill: 'var(--chart-tick)',
                        fontFamily: "'Inter', sans-serif"
                      }}
                      axisLine={false}
                      tickLine={false}
                      width={isCompactChart ? 34 : 42}
                    />
                    <Tooltip
                      content={<SubmittalChartTooltip />}
                      cursor={{ fill: 'var(--chart-cursor)' }}
                    />
                    <Bar
                      dataKey="approved"
                      name="مقبولة (A/B)"
                      fill="var(--chart-completed)"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={26}
                    />
                    <Bar
                      dataKey="rejected"
                      name="مرفوضة / إعادة تقديم (C/D)"
                      fill="var(--chart-overdue)"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={26}
                    />
                    <Bar
                      dataKey="underReview"
                      name="قيد المراجعة (W)"
                      fill="var(--chart-pending)"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={26}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="sm:h-72 grid grid-cols-12 sm:grid-cols-2 items-center gap-2.5 sm:gap-4 pt-0.5 sm:pt-2">
                <div dir="ltr" className="col-span-5 sm:col-span-1 w-full h-28 sm:h-60 relative">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={[{ value: 1 }]}
                        dataKey="value"
                        cx="50%"
                        cy="50%"
                        innerRadius="62%"
                        outerRadius="88%"
                        fill="var(--chart-track)"
                        stroke="none"
                        isAnimationActive={false}
                      />
                      <Pie
                        data={donutSlices}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius="62%"
                        outerRadius="88%"
                        paddingAngle={donutSlices.length > 1 ? 3 : 0}
                        stroke="none"
                      >
                        {donutSlices.map((slice) => (
                          <Cell key={slice.name} fill={slice.color} />
                        ))}
                      </Pie>
                      <Tooltip content={<DonutTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-base sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-[#F4F4F6] leading-none">
                      {totalApproved + totalRejected > 0 ? `${overallAcceptanceRate}%` : '—'}
                    </span>
                    <span className="text-[9.5px] sm:text-[11px] font-semibold text-slate-500 dark:text-[#A3A6B0] mt-0.5">
                      معدل القبول
                    </span>
                  </div>
                </div>

                <div className="col-span-7 sm:col-span-1 space-y-1.5 sm:space-y-3 text-[11px] sm:text-xs">
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-emerald-50/70 dark:bg-[#15161A] border border-emerald-200/70 dark:border-[#2A2B30] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900 dark:text-[#F4F4F6] truncate">
                      <span className="w-2 h-2 rounded-xs bg-[#10B981] shrink-0" />
                      <span className="truncate">مقبولة (A / B)</span>
                    </span>
                    <span className="font-mono tabular-nums font-extrabold text-[#10B981] shrink-0">
                      {totalApproved}
                    </span>
                  </div>
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-rose-50/70 dark:bg-[#15161A] border border-rose-200/70 dark:border-[#2A2B30] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-rose-900 dark:text-[#F4F4F6] truncate">
                      <span className="w-2 h-2 rounded-xs bg-[#FF0000] shrink-0" />
                      <span className="truncate">مرفوضة (C / D)</span>
                    </span>
                    <span className="font-mono tabular-nums font-extrabold text-[#FF0000] shrink-0">
                      {totalRejected}
                    </span>
                  </div>
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-amber-50/70 dark:bg-[#15161A] border border-amber-200/70 dark:border-[#2A2B30] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-amber-900 dark:text-[#F4F4F6] truncate">
                      <span className="w-2 h-2 rounded-xs bg-[#F59E0B] shrink-0" />
                      <span className="truncate">مراجعة (W)</span>
                    </span>
                    <span className="font-mono tabular-nums font-extrabold text-[#F59E0B] shrink-0">
                      {totalUnderReview}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Legend & Footer Action */}
          <div className="pt-3 border-t border-slate-100 dark:border-[#2A2B30] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-600 dark:text-[#A3A6B0]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981]" />
                <span>مقبولة (A/B)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FF0000]" />
                <span>مرفوضة / إعادة (C/D)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#F59E0B]" />
                <span>قيد المراجعة (W)</span>
              </span>
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab('submittal-tracker')}
              className="text-xs font-bold text-blue-600 dark:text-[#E8E9ED] dark:hover:text-white hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>متتبع التقديمات</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
