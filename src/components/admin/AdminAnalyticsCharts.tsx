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
  CheckSquare,
  FileCheck2,
  PieChart as PieChartIcon,
  ArrowUpLeft,
  Clock,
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

interface ProjectTaskChartRow {
  projectId: string;
  projectName: string;
  shortName: string;
  code: string;
  total: number;
  done: number;
  inProgress: number;
  pending: number;
  completionRate: number;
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

function getCompletionBarColor(rate: number, total: number): string {
  if (total === 0) return 'var(--chart-track)';
  if (rate >= 75) return 'var(--chart-completed)';
  if (rate >= 40) return 'var(--chart-mid)';
  return 'var(--chart-pending)';
}

interface CustomTooltipProps<T> {
  active?: boolean;
  payload?: Array<{ payload: T }>;
}

const TaskChartTooltip: React.FC<CustomTooltipProps<ProjectTaskChartRow>> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div
      dir="rtl"
      className="bg-white dark:bg-[#1A1A1A] border border-slate-200 dark:border-[#333333] text-slate-900 dark:text-[#F4F4F5] rounded-xl p-3 shadow-xl dark:shadow-none text-xs space-y-1.5 min-w-[190px]"
    >
      <div className="font-bold text-slate-900 dark:text-[#F4F4F5] border-b border-slate-100 dark:border-[#262626] pb-1.5">
        {row.projectName}
        {row.code ? (
          <span className="font-mono text-[10px] text-slate-500 dark:text-[#A1A1AA] mr-1.5">
            ({row.code})
          </span>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A1A1AA]">نسبة الإنجاز:</span>
        <span className="font-mono tabular-nums font-extrabold text-emerald-600 dark:text-[#34D399]">
          {row.completionRate}%
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A1A1AA]">مهام منجزة:</span>
        <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-[#34D399]">
          {row.done} / {row.total}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A1A1AA]">قيد التنفيذ:</span>
        <span className="font-mono tabular-nums font-bold text-blue-600 dark:text-[#F59E0B]">
          {row.inProgress}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A1A1AA]">قيد الانتظار:</span>
        <span className="font-mono tabular-nums font-bold text-amber-600 dark:text-[#FBBF24]">
          {row.pending}
        </span>
      </div>
    </div>
  );
};

const SubmittalChartTooltip: React.FC<CustomTooltipProps<ProjectSubmittalChartRow>> = ({
  active,
  payload
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div
      dir="rtl"
      className="bg-white dark:bg-[#1A1A1A] border border-slate-200 dark:border-[#333333] text-slate-900 dark:text-[#F4F4F5] rounded-xl p-3 shadow-xl dark:shadow-none text-xs space-y-1.5 min-w-[215px]"
    >
      <div className="font-bold text-slate-900 dark:text-[#F4F4F5] border-b border-slate-100 dark:border-[#262626] pb-1.5">
        {row.projectName}
        {row.code ? (
          <span className="font-mono text-[10px] text-slate-500 dark:text-[#A1A1AA] mr-1.5">
            ({row.code})
          </span>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A1A1AA]">مقبولة (A / B):</span>
        <span className="font-mono tabular-nums font-extrabold text-emerald-600 dark:text-[#34D399]">
          {row.approved}
          <span className="text-[10px] text-slate-400 dark:text-[#A1A1AA] font-normal mr-1">
            (A:{row.approvedA} · B:{row.approvedB})
          </span>
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A1A1AA]">مرفوضة / إعادة (C / D):</span>
        <span className="font-mono tabular-nums font-extrabold text-rose-600 dark:text-[#F87171]">
          {row.rejected}
          <span className="text-[10px] text-slate-400 dark:text-[#A1A1AA] font-normal mr-1">
            (C:{row.resubmitC} · D:{row.rejectedD})
          </span>
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A1A1AA]">قيد المراجعة (W):</span>
        <span className="font-mono tabular-nums font-bold text-amber-600 dark:text-[#FBBF24]">
          {row.underReview}
        </span>
      </div>
      {row.onHold > 0 && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600 dark:text-[#A1A1AA]">معلق (H):</span>
          <span className="font-mono tabular-nums font-bold text-purple-600 dark:text-[#A1A1AA]">
            {row.onHold}
          </span>
        </div>
      )}
      <div className="pt-1 border-t border-slate-100 dark:border-[#262626] flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-[#A1A1AA] font-semibold">نسبة القبول:</span>
        <span className="font-mono tabular-nums font-extrabold text-blue-600 dark:text-[#F59E0B]">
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
      className="bg-white dark:bg-[#1A1A1A] border border-slate-200 dark:border-[#333333] text-slate-900 dark:text-[#F4F4F5] rounded-xl px-3 py-2 shadow-xl dark:shadow-none text-xs flex items-center gap-3"
    >
      <span className="font-bold text-slate-900 dark:text-[#F4F4F5]">{item.name}</span>
      <span className="font-mono tabular-nums font-extrabold text-blue-600 dark:text-[#F59E0B]">
        {item.value} ({item.percent}%)
      </span>
    </div>
  );
};

interface TaskStatusSlice {
  key: 'done' | 'in_progress' | 'overdue';
  name: string;
  value: number;
  color: string;
  percent: number;
  detail?: string;
}

const TaskStatusPieTooltip: React.FC<CustomTooltipProps<TaskStatusSlice>> = ({
  active,
  payload
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  return (
    <div
      dir="rtl"
      className="bg-white dark:bg-[#1A1A1A] border border-slate-200 dark:border-[#333333] text-slate-900 dark:text-[#F4F4F5] rounded-xl px-3 py-2.5 shadow-xl dark:shadow-none text-xs space-y-1 min-w-[165px]"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-[#F4F4F5]">
          <span
            className="w-2.5 h-2.5 rounded-xs shrink-0"
            style={{ backgroundColor: item.color }}
          />
          <span>{item.name}</span>
        </span>
        <span className="font-mono tabular-nums font-extrabold text-slate-900 dark:text-[#F4F4F5]">
          {item.value} ({item.percent}%)
        </span>
      </div>
      {item.detail && (
        <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] tabular-nums">{item.detail}</p>
      )}
    </div>
  );
};

type AnalyticsPeriod = 'all' | '7d' | '30d' | '90d';

export const AdminAnalyticsCharts: React.FC<Props> = ({
  projects,
  reports,
  tasks,
  onNavigateTab
}) => {
  const [taskChartMode, setTaskChartMode] = useState<'rate' | 'breakdown'>('rate');
  const [submittalChartMode, setSubmittalChartMode] = useState<'byProject' | 'ratio'>('byProject');
  const [statusPieProjectFilter, setStatusPieProjectFilter] = useState<string>('all');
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

  // 0. Daily Task Status Distribution Pie Chart (Completed, In Progress, Overdue)
  const {
    taskStatusSlices,
    filteredPieTotal,
    pieCompletedCount,
    pieInProgressCount,
    pieInProgressActiveOnly,
    piePendingOnTrackOnly,
    pieOverdueCount,
    pieCompletionRate
  } = useMemo(() => {
    const scoped =
      statusPieProjectFilter === 'all'
        ? tasks
        : tasks.filter((t) => t.projectId === statusPieProjectFilter);

    const completed = scoped.filter((t) => t.status === 'done').length;
    const overdue = scoped.filter(
      (t) => t.status !== 'done' && Boolean(t.deadline) && t.deadline < todayStr
    ).length;
    const onTrackOpen = scoped.filter(
      (t) => t.status !== 'done' && (!t.deadline || t.deadline >= todayStr)
    );
    const inProgressTotal = onTrackOpen.length;
    const activeInProgressOnly = onTrackOpen.filter((t) => t.status === 'in_progress').length;
    const pendingOnTrackOnly = onTrackOpen.filter((t) => t.status === 'pending').length;

    const total = scoped.length;
    const pct = (count: number) => (total > 0 ? Math.round((count / total) * 100) : 0);

    const slices: TaskStatusSlice[] = [
      {
        key: 'done',
        name: 'مكتملة',
        value: completed,
        color: 'var(--chart-completed)',
        percent: pct(completed)
      },
      {
        key: 'in_progress',
        name: 'قيد التنفيذ',
        value: inProgressTotal,
        color: 'var(--chart-in-progress)',
        percent: pct(inProgressTotal),
        detail:
          pendingOnTrackOnly > 0
            ? `جارية: ${activeInProgressOnly} · قيد الانتظار: ${pendingOnTrackOnly}`
            : undefined
      },
      {
        key: 'overdue',
        name: 'متأخرة',
        value: overdue,
        color: 'var(--chart-overdue)',
        percent: pct(overdue),
        detail: overdue > 0 ? 'تجاوزت الموعد النهائي المحدد' : undefined
      }
    ];

    return {
      taskStatusSlices: slices.filter((s) => s.value > 0),
      filteredPieTotal: total,
      pieCompletedCount: completed,
      pieInProgressCount: inProgressTotal,
      pieInProgressActiveOnly: activeInProgressOnly,
      piePendingOnTrackOnly: pendingOnTrackOnly,
      pieOverdueCount: overdue,
      pieCompletionRate: pct(completed)
    };
  }, [tasks, statusPieProjectFilter, todayStr]);

  // 1. Task completion metrics per project
  const { taskChartData, totalTasksCount, totalDoneTasksCount, overallTaskCompletionRate } =
    useMemo(() => {
      const projectMap = new Map<string, { id: string; name: string; code: string }>();
      projects.forEach((p) => {
        projectMap.set(p.id, { id: p.id, name: p.name, code: p.code });
      });
      tasks.forEach((t) => {
        if (!projectMap.has(t.projectId)) {
          projectMap.set(t.projectId, {
            id: t.projectId,
            name: t.projectName || t.projectId,
            code: ''
          });
        }
      });

      const rows: ProjectTaskChartRow[] = Array.from(projectMap.values()).map((proj) => {
        const projTasks = tasks.filter((t) => t.projectId === proj.id);
        const done = projTasks.filter((t) => t.status === 'done').length;
        const inProgress = projTasks.filter((t) => t.status === 'in_progress').length;
        const pending = projTasks.filter((t) => t.status === 'pending').length;
        const total = projTasks.length;
        const completionRate = total > 0 ? Math.round((done / total) * 100) : 0;

        return {
          projectId: proj.id,
          projectName: proj.name,
          shortName: shortenLabel(proj.name),
          code: proj.code,
          total,
          done,
          inProgress,
          pending,
          completionRate
        };
      });

      // Keep projects with tasks first, then active projects
      rows.sort((a, b) => b.total - a.total || b.completionRate - a.completionRate);

      const totalCount = tasks.length;
      const doneCount = tasks.filter((t) => t.status === 'done').length;
      const overallRate = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

      return {
        taskChartData: rows,
        totalTasksCount: totalCount,
        totalDoneTasksCount: doneCount,
        overallTaskCompletionRate: overallRate
      };
    }, [projects, tasks]);

  // 2. Approved (A/B) vs Rejected/Resubmit (C/D) submittals across projects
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
          <div className="w-6 h-6 sm:w-9 sm:h-9 rounded-md sm:rounded-xl bg-blue-50 dark:bg-[#F59E0B]/10 text-blue-600 dark:text-[#F59E0B] flex items-center justify-center border border-blue-200/70 dark:border-[#F59E0B]/30 shrink-0">
            <BarChart3 className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-lg font-bold text-slate-900 dark:text-[#F4F4F5] leading-tight">
              تحليلات الأداء والمؤشرات البيانية للمشاريع
            </h3>
            <p className="text-[10px] sm:text-xs text-slate-600 dark:text-[#A1A1AA] font-medium line-clamp-1 sm:line-clamp-none">
              مقارنة فورية لمعدلات إنجاز المهام ونسب قبول ورفض التقديمات الهندسية عبر جميع المواقع والفترات الزمنية
            </p>
          </div>
        </div>

        <div
          className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#141414] border border-slate-200 dark:border-[#262626] self-start sm:self-auto shrink-0"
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
                  ? 'bg-blue-600 text-white dark:bg-[#F59E0B] dark:text-[#0A0A0A]'
                  : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
              }`}
            >
              <span className="sm:hidden">{opt.label}</span>
              <span className="hidden sm:inline">{opt.desktopLabel}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Row 1: Task Status Pie Chart (5 cols) + Task Completion Per Project (7 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 sm:gap-5">
        {/* =====================================================================
            CHART 0 (NEW): Task Status Distribution Pie Chart (Completed / In Progress / Overdue)
            ===================================================================== */}
        <div className="xl:col-span-5 bg-white dark:bg-[#121212] rounded-xl sm:rounded-2xl p-3 sm:p-5 border border-slate-200 dark:border-[#262626] shadow-xs dark:shadow-none flex flex-col justify-between gap-2.5 sm:gap-4">
          <div className="space-y-2 sm:space-y-3">
            <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="font-bold text-[13px] sm:text-base text-slate-900 dark:text-[#F4F4F5] flex items-center gap-1.5 sm:gap-2">
                  <PieChartIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-600 dark:text-[#F59E0B] shrink-0" />
                  <span className="truncate">توزيع المهام حسب الحالة</span>
                </h4>
                <div className="flex items-center gap-1.5 sm:gap-2 text-[10.5px] sm:text-xs text-slate-600 dark:text-[#A1A1AA] mt-0.5 sm:mt-1">
                  <span>
                    إجمالي المهام:{' '}
                    <span className="font-mono tabular-nums text-slate-900 dark:text-[#F4F4F5] font-semibold">
                      {filteredPieTotal}
                    </span>
                  </span>
                  {pieOverdueCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-rose-600 dark:text-[#D4D4D8] font-semibold">
                        <span className="font-mono tabular-nums dark:text-[#F4F4F5]">{pieOverdueCount}</span> متأخرة
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Project Scope Selector */}
              <select
                value={statusPieProjectFilter}
                onChange={(e) => setStatusPieProjectFilter(e.target.value)}
                aria-label="تصفية المهام حسب المشروع"
                className="h-8 px-2.5 rounded-lg sm:rounded-xl bg-slate-100 dark:bg-[#1A1A1A] border border-slate-200/80 dark:border-[#262626] text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:focus:ring-[#F59E0B]/30 cursor-pointer max-w-[140px] sm:max-w-[165px] shrink-0"
              >
                <option value="all">جميع المشاريع</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            {filteredPieTotal === 0 ? (
              <div className="h-36 sm:h-72 flex flex-col items-center justify-center text-center bg-slate-50/70 dark:bg-[#0F0F0F] rounded-xl border border-dashed border-slate-200 dark:border-[#262626] p-4 sm:p-6">
                <PieChartIcon className="w-6 h-6 sm:w-8 sm:h-8 text-slate-300 dark:text-[#52525B] mb-1.5 sm:mb-2" />
                <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-[#F4F4F5]">
                  لا توجد مهام في النطاق المحدد
                </p>
                <p className="text-[10.5px] sm:text-xs text-slate-500 dark:text-[#A1A1AA] mt-0.5 sm:mt-1">
                  سيظهر توزيع الحالات (مكتملة، قيد التنفيذ، متأخرة) تلقائياً عند إضافة مهام.
                </p>
              </div>
            ) : (
              <div className="sm:min-h-72 grid grid-cols-12 items-center gap-2.5 sm:gap-4 pt-0.5 sm:pt-1">
                {/* Donut Pie Chart (Compact side-by-side on mobile, full on sm+) */}
                <div dir="ltr" className="col-span-5 sm:col-span-6 w-full h-28 sm:h-56 relative">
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
                        data={taskStatusSlices}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius="62%"
                        outerRadius="88%"
                        paddingAngle={taskStatusSlices.length > 1 ? 3 : 0}
                        stroke="none"
                      >
                        {taskStatusSlices.map((slice) => (
                          <Cell key={slice.key} fill={slice.color} />
                        ))}
                      </Pie>
                      <Tooltip content={<TaskStatusPieTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-base sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-[#F4F4F5] leading-none">
                      {pieCompletionRate}%
                    </span>
                    <span className="text-[9.5px] sm:text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA] mt-0.5">
                      مكتملة
                    </span>
                  </div>
                </div>

                {/* Status Breakdown Rows (Sleek compact rows on mobile, boxed cards on sm+) */}
                <div className="col-span-7 sm:col-span-6 space-y-1.5 sm:space-y-2.5 text-[11px] sm:text-xs">
                  {/* Completed */}
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-emerald-50/70 dark:bg-[#161616] border border-emerald-200/70 dark:border-[#262626]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 sm:gap-2 font-bold text-emerald-900 dark:text-[#F4F4F5]">
                        <span className="w-1.5 h-1.5 sm:w-2.5 sm:h-2.5 rounded-full sm:rounded-xs bg-emerald-500 dark:bg-[#34D399] shrink-0" />
                        <span>مكتملة</span>
                      </span>
                      <span className="font-mono tabular-nums font-extrabold text-emerald-700 dark:text-[#F4F4F5]">
                        {pieCompletedCount}
                        <span className="hidden sm:inline text-[11px] font-semibold text-emerald-600/80 dark:text-[#A1A1AA] mr-1">
                          ({filteredPieTotal > 0 ? Math.round((pieCompletedCount / filteredPieTotal) * 100) : 0}%)
                        </span>
                      </span>
                    </div>
                  </div>

                  {/* In Progress */}
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-blue-50/70 dark:bg-[#161616] border border-blue-200/70 dark:border-[#262626]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 sm:gap-2 font-bold text-blue-900 dark:text-[#F4F4F5]">
                        <span className="w-1.5 h-1.5 sm:w-2.5 sm:h-2.5 rounded-full sm:rounded-xs bg-blue-500 dark:bg-[#F59E0B] shrink-0" />
                        <span>قيد التنفيذ</span>
                      </span>
                      <span className="font-mono tabular-nums font-extrabold text-blue-700 dark:text-[#F4F4F5]">
                        {pieInProgressCount}
                        <span className="hidden sm:inline text-[11px] font-semibold text-blue-600/80 dark:text-[#A1A1AA] mr-1">
                          ({filteredPieTotal > 0 ? Math.round((pieInProgressCount / filteredPieTotal) * 100) : 0}%)
                        </span>
                      </span>
                    </div>
                    {piePendingOnTrackOnly > 0 && (
                      <p className="hidden sm:block text-[11px] text-blue-800/75 dark:text-[#A1A1AA] mt-1">
                        جارية: <span className="font-mono tabular-nums">{pieInProgressActiveOnly}</span> · بانتظار البدء:{' '}
                        <span className="font-mono tabular-nums">{piePendingOnTrackOnly}</span>
                      </p>
                    )}
                  </div>

                  {/* Overdue */}
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-rose-50/70 dark:bg-[#161616] border border-rose-200/70 dark:border-[#262626]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 sm:gap-2 font-bold text-rose-900 dark:text-[#F4F4F5]">
                        <span className="w-1.5 h-1.5 sm:w-2.5 sm:h-2.5 rounded-full sm:rounded-xs bg-rose-500 dark:bg-[#F87171] shrink-0" />
                        <span>متأخرة</span>
                      </span>
                      <span className="font-mono tabular-nums font-extrabold text-rose-700 dark:text-[#F4F4F5]">
                        {pieOverdueCount}
                        <span className="hidden sm:inline text-[11px] font-semibold text-rose-600/80 dark:text-[#A1A1AA] mr-1">
                          ({filteredPieTotal > 0 ? Math.round((pieOverdueCount / filteredPieTotal) * 100) : 0}%)
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer Action */}
          <div className="pt-2 sm:pt-3 border-t border-slate-100 dark:border-[#262626] flex items-center justify-between gap-2 text-[11px] sm:text-xs">
            <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] truncate">
              <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 dark:text-[#71717A] shrink-0" />
              <span className="truncate">
                تحديث <span className="hidden sm:inline">لحظي حسب موعد اليوم </span>(
                <span className="font-mono tabular-nums">{todayStr}</span>)
              </span>
            </span>

            <button
              type="button"
              onClick={() => onNavigateTab('tasks')}
              className="text-[11px] sm:text-xs font-bold text-blue-600 dark:text-[#E4E4E7] dark:hover:text-white hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <span>متابعة المهام</span>
              <ArrowUpLeft className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            </button>
          </div>
        </div>

        {/* =====================================================================
            CHART 1: Task Completion Rates Across Projects
            ===================================================================== */}
        <div className="xl:col-span-7 bg-white dark:bg-[#121212] rounded-xl sm:rounded-2xl p-3 sm:p-5 border border-slate-200 dark:border-[#262626] shadow-xs dark:shadow-none flex flex-col justify-between gap-2.5 sm:gap-4">
          <div className="space-y-2 sm:space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-3">
              <div>
                <h4 className="font-bold text-[13px] sm:text-base text-slate-900 dark:text-[#F4F4F5] flex items-center gap-1.5 sm:gap-2">
                  <CheckSquare className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-600 dark:text-[#34D399] shrink-0" />
                  <span>معدلات إنجاز المهام عبر المشاريع</span>
                </h4>
                <div className="flex items-center gap-1.5 sm:gap-2 text-[10.5px] sm:text-xs text-slate-600 dark:text-[#A1A1AA] mt-0.5 sm:mt-1">
                  <span>
                    الإنجاز العام:{' '}
                    <strong className="font-mono tabular-nums text-emerald-600 dark:text-[#F4F4F5]">
                      {overallTaskCompletionRate}%
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    <span className="font-mono tabular-nums">{totalDoneTasksCount}</span> منجزة من أصل{' '}
                    <span className="font-mono tabular-nums">{totalTasksCount}</span>
                  </span>
                </div>
              </div>

              {/* Mode Switcher */}
              <div className="inline-flex items-center gap-1 p-0.5 sm:p-1 rounded-lg sm:rounded-xl bg-slate-100 dark:bg-[#1A1A1A] text-[10.5px] sm:text-xs">
                <button
                  type="button"
                  onClick={() => setTaskChartMode('rate')}
                  className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-md sm:rounded-lg font-bold transition-colors cursor-pointer ${
                    taskChartMode === 'rate'
                      ? 'bg-white dark:bg-[#F59E0B] text-slate-900 dark:text-[#0A0A0A] shadow-2xs dark:shadow-none'
                      : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  نسبة الإنجاز %
                </button>
                <button
                  type="button"
                  onClick={() => setTaskChartMode('breakdown')}
                  className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-md sm:rounded-lg font-bold transition-colors cursor-pointer ${
                    taskChartMode === 'breakdown'
                      ? 'bg-white dark:bg-[#F59E0B] text-slate-900 dark:text-[#0A0A0A] shadow-2xs dark:shadow-none'
                      : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  توزيع الحالات
                </button>
              </div>
            </div>

            {/* Chart Area */}
            {taskChartData.length === 0 || totalTasksCount === 0 ? (
              <div className="h-44 sm:h-72 flex flex-col items-center justify-center text-center bg-slate-50/70 dark:bg-[#0F0F0F] rounded-xl border border-dashed border-slate-200 dark:border-[#262626] p-4 sm:p-6">
                <CheckSquare className="w-6 h-6 sm:w-8 sm:h-8 text-slate-300 dark:text-[#52525B] mb-1.5 sm:mb-2" />
                <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-[#F4F4F5]">
                  لا توجد مهام مسجلة لعرض الرسم البياني بعد
                </p>
                <p className="text-[10.5px] sm:text-xs text-slate-500 dark:text-[#A1A1AA] mt-0.5 sm:mt-1">
                  سيظهر معدل الإنجاز تلقائياً بمجرد إسناد مهام للمشاريع.
                </p>
              </div>
            ) : (
              <div dir="ltr" className="w-full h-56 sm:h-72 pt-1 sm:pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  {taskChartMode === 'rate' ? (
                    <BarChart
                      data={taskChartData}
                      margin={{
                        top: 10,
                        right: 12,
                        left: isCompactChart ? -4 : -8,
                        bottom: (isCompactChart ? taskChartData.length >= 3 : taskChartData.length >= 5) ? 4 : 8
                      }}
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
                                ? taskChartData.length >= 3
                                : taskChartData.length >= 5
                            }
                            isCompact={isCompactChart}
                          />
                        }
                        axisLine={false}
                        tickLine={false}
                        interval={0}
                        height={
                          (isCompactChart
                            ? taskChartData.length >= 3
                            : taskChartData.length >= 5)
                            ? isCompactChart
                              ? 64
                              : 68
                            : 30
                        }
                      />
                      <YAxis
                        domain={[0, 100]}
                        tickFormatter={(v) => `${v}%`}
                        tick={{
                          fontSize: isCompactChart ? 10 : 11,
                          fill: 'var(--chart-tick)',
                          fontFamily: "'Inter', sans-serif"
                        }}
                        axisLine={false}
                        tickLine={false}
                        width={isCompactChart ? 40 : 46}
                      />
                      <Tooltip
                        content={<TaskChartTooltip />}
                        cursor={{ fill: 'var(--chart-cursor)' }}
                      />
                      <Bar
                        dataKey="completionRate"
                        name="نسبة الإنجاز"
                        radius={[8, 8, 0, 0]}
                        maxBarSize={42}
                      >
                        {taskChartData.map((entry) => (
                          <Cell
                            key={entry.projectId}
                            fill={getCompletionBarColor(entry.completionRate, entry.total)}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  ) : (
                    <BarChart
                      data={taskChartData}
                      margin={{
                        top: 10,
                        right: 12,
                        left: isCompactChart ? -4 : -8,
                        bottom: (isCompactChart ? taskChartData.length >= 3 : taskChartData.length >= 5) ? 4 : 8
                      }}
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
                                ? taskChartData.length >= 3
                                : taskChartData.length >= 5
                            }
                            isCompact={isCompactChart}
                          />
                        }
                        axisLine={false}
                        tickLine={false}
                        interval={0}
                        height={
                          (isCompactChart
                            ? taskChartData.length >= 3
                            : taskChartData.length >= 5)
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
                        content={<TaskChartTooltip />}
                        cursor={{ fill: 'var(--chart-cursor)' }}
                      />
                      <Bar
                        dataKey="done"
                        stackId="tasks"
                        name="منجزة"
                        fill="var(--chart-completed)"
                        maxBarSize={42}
                      />
                      <Bar
                        dataKey="inProgress"
                        stackId="tasks"
                        name="قيد التنفيذ"
                        fill="var(--chart-in-progress)"
                        maxBarSize={42}
                      />
                      <Bar
                        dataKey="pending"
                        stackId="tasks"
                        name="قيد الانتظار"
                        fill="var(--chart-pending)"
                        radius={[8, 8, 0, 0]}
                        maxBarSize={42}
                      />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Legend & Footer Action */}
          <div className="pt-3 border-t border-slate-100 dark:border-[#262626] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-600 dark:text-[#A1A1AA]">
              {taskChartMode === 'rate' ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 dark:bg-[#34D399]" />
                    <span>
                      ممتاز (<span className="font-mono tabular-nums">≥75%</span>)
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 dark:bg-[#F59E0B]" />
                    <span>
                      متوسط (<span className="font-mono tabular-nums">40–74%</span>)
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 dark:bg-[#FBBF24]" />
                    <span>
                      يحتاج متابعة (<span className="font-mono tabular-nums">&lt;40%</span>)
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 dark:bg-[#34D399]" />
                    <span>منجزة</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-blue-500 dark:bg-[#F59E0B]" />
                    <span>قيد التنفيذ</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 dark:bg-[#FBBF24]" />
                    <span>معلقة</span>
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab('tasks')}
              className="text-xs font-bold text-blue-600 dark:text-[#E4E4E7] dark:hover:text-white hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>إدارة المهام</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* =====================================================================
            CHART 2: Approved (A/B) vs Rejected (C/D) Submittals Across Projects
            ===================================================================== */}
        <div className="xl:col-span-12 bg-white dark:bg-[#121212] rounded-xl sm:rounded-2xl p-3 sm:p-5 border border-slate-200 dark:border-[#262626] shadow-xs dark:shadow-none flex flex-col justify-between gap-2.5 sm:gap-4">
          <div className="space-y-2 sm:space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-3">
              <div>
                <h4 className="font-bold text-[13px] sm:text-base text-slate-900 dark:text-[#F4F4F5] flex items-center gap-1.5 sm:gap-2">
                  <FileCheck2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-600 dark:text-[#F59E0B] shrink-0" />
                  <span>التقديمات المقبولة مقابل المرفوضة</span>
                </h4>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[10.5px] sm:text-xs text-slate-600 dark:text-[#A1A1AA] mt-0.5 sm:mt-1">
                  <span>
                    نسبة القبول:{' '}
                    <strong className="font-mono tabular-nums text-emerald-600 dark:text-[#F4F4F5]">
                      {totalApproved + totalRejected > 0 ? `${overallAcceptanceRate}%` : '—'}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-700 dark:text-[#D4D4D8] font-semibold">
                    <span className="font-mono tabular-nums dark:text-[#F4F4F5]">{totalApproved}</span> مقبولة
                  </span>
                  <span aria-hidden="true">/</span>
                  <span className="text-rose-600 dark:text-[#D4D4D8] font-semibold">
                    <span className="font-mono tabular-nums dark:text-[#F4F4F5]">{totalRejected}</span> مرفوضة
                  </span>
                </div>
              </div>

              {/* Mode Switcher */}
              <div className="inline-flex items-center gap-1 p-0.5 sm:p-1 rounded-lg sm:rounded-xl bg-slate-100 dark:bg-[#1A1A1A] text-[10.5px] sm:text-xs">
                <button
                  type="button"
                  onClick={() => setSubmittalChartMode('byProject')}
                  className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-md sm:rounded-lg font-bold transition-colors cursor-pointer ${
                    submittalChartMode === 'byProject'
                      ? 'bg-white dark:bg-[#F59E0B] text-slate-900 dark:text-[#0A0A0A] shadow-2xs dark:shadow-none'
                      : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  حسب المشروع
                </button>
                <button
                  type="button"
                  onClick={() => setSubmittalChartMode('ratio')}
                  className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-md sm:rounded-lg font-bold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                    submittalChartMode === 'ratio'
                      ? 'bg-white dark:bg-[#F59E0B] text-slate-900 dark:text-[#0A0A0A] shadow-2xs dark:shadow-none'
                      : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  <PieChartIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  <span>النسبة الإجمالية</span>
                </button>
              </div>
            </div>

            {/* Period-over-Period Comparison Banner (visible when 7d/30d/90d is active) */}
            {previousPeriodComparison && periodDays !== null && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#171717] border border-slate-200/80 dark:border-[#262626] text-[11px] sm:text-xs">
                <span className="font-bold text-slate-700 dark:text-[#D4D4D8]">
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
                            ? 'text-rose-600 dark:text-[#F87171]'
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
                            ? 'text-rose-600 dark:text-[#F87171]'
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
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-[#34D399]'
                          : previousPeriodComparison.rateDelta < 0
                            ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-[#F87171]'
                            : 'bg-slate-100 text-slate-600 dark:bg-[#222222] dark:text-[#A1A1AA]'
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
              <div className="h-44 sm:h-72 flex flex-col items-center justify-center text-center bg-slate-50/70 dark:bg-[#0F0F0F] rounded-xl border border-dashed border-slate-200 dark:border-[#262626] p-4 sm:p-6">
                <FileCheck2 className="w-6 h-6 sm:w-8 sm:h-8 text-slate-300 dark:text-[#52525B] mb-1.5 sm:mb-2" />
                <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-[#F4F4F5]">
                  لا توجد تقديمات هندسية مسجلة بعد
                </p>
                <p className="text-[10.5px] sm:text-xs text-slate-500 dark:text-[#A1A1AA] mt-0.5 sm:mt-1">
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
                    <span className="text-base sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-[#F4F4F5] leading-none">
                      {totalApproved + totalRejected > 0 ? `${overallAcceptanceRate}%` : '—'}
                    </span>
                    <span className="text-[9.5px] sm:text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA] mt-0.5">
                      معدل القبول
                    </span>
                  </div>
                </div>

                <div className="col-span-7 sm:col-span-1 space-y-1.5 sm:space-y-3 text-[11px] sm:text-xs">
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-emerald-50/70 dark:bg-[#161616] border border-emerald-200/70 dark:border-[#262626] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900 dark:text-[#F4F4F5] truncate">
                      <span className="w-2 h-2 rounded-xs bg-emerald-500 dark:bg-[#34D399] shrink-0" />
                      <span className="truncate">مقبولة (A / B)</span>
                    </span>
                    <span className="font-mono tabular-nums font-extrabold text-emerald-700 dark:text-[#F4F4F5] shrink-0">
                      {totalApproved}
                    </span>
                  </div>
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-rose-50/70 dark:bg-[#161616] border border-rose-200/70 dark:border-[#262626] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-rose-900 dark:text-[#F4F4F5] truncate">
                      <span className="w-2 h-2 rounded-xs bg-rose-500 dark:bg-[#F87171] shrink-0" />
                      <span className="truncate">مرفوضة (C / D)</span>
                    </span>
                    <span className="font-mono tabular-nums font-extrabold text-rose-700 dark:text-[#F4F4F5] shrink-0">
                      {totalRejected}
                    </span>
                  </div>
                  <div className="py-1 px-2 sm:p-3 rounded-lg sm:rounded-xl bg-amber-50/70 dark:bg-[#161616] border border-amber-200/70 dark:border-[#262626] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-amber-900 dark:text-[#F4F4F5] truncate">
                      <span className="w-2 h-2 rounded-xs bg-amber-500 dark:bg-[#FBBF24] shrink-0" />
                      <span className="truncate">مراجعة (W)</span>
                    </span>
                    <span className="font-mono tabular-nums font-extrabold text-amber-700 dark:text-[#F4F4F5] shrink-0">
                      {totalUnderReview}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Legend & Footer Action */}
          <div className="pt-3 border-t border-slate-100 dark:border-[#262626] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-600 dark:text-[#A1A1AA]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 dark:bg-[#34D399]" />
                <span>مقبولة (A/B)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-500 dark:bg-[#F87171]" />
                <span>مرفوضة / إعادة (C/D)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 dark:bg-[#FBBF24]" />
                <span>قيد المراجعة (W)</span>
              </span>
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab('submittal-tracker')}
              className="text-xs font-bold text-blue-600 dark:text-[#E4E4E7] dark:hover:text-white hover:underline inline-flex items-center gap-1 cursor-pointer"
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
