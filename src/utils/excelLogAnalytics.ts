import {
  ExcelLogAnalysisSummary,
  ExcelLogSheetSummaryItem,
  Project,
  SharedExcelLogFile
} from '../types';

export interface LogStatusCounts {
  A: number;
  B: number;
  W: number;
  C: number;
  D: number;
  H: number;
  OTHER: number;
}

export interface LogCategoryMeta {
  code: string;
  labelAr: string;
  shortLabelAr: string;
}

export interface ProjectLogAnalyticsRow {
  project: Project;
  latestLog: SharedExcelLogFile | null;
  logsCount: number;
  summary: ExcelLogAnalysisSummary | null;
  hasLog: boolean;
  hasSummary: boolean;
  isExcluded: boolean;
  updatedAtIso: string | null;
  daysSinceUpdate: number | null;
  isStale: boolean;
  sheetsCount: number;
  totalRows: number;
  totalRawRows: number;
  supersededRevisions: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  holdCount: number;
  otherCount: number;
  approvalRate: number;
  statusCounts: LogStatusCounts;
}

export interface SheetCategoryProjectContribution {
  projectId: string;
  projectName: string;
  sheetNames: string[];
  totalRows: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  holdCount: number;
  approvalRate: number;
}

export interface LogCategoryAggregate {
  code: string;
  labelAr: string;
  shortLabelAr: string;
  projectsCount: number;
  sheetsCount: number;
  totalRows: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  holdCount: number;
  otherCount: number;
  approvalRate: number;
  statusCounts: LogStatusCounts;
  contributions: SheetCategoryProjectContribution[];
}

export interface LogSheetBottleneck {
  id: string;
  projectId: string;
  projectName: string;
  sheetIndex: number;
  sheetName: string;
  categoryCode: string;
  categoryLabelAr: string;
  totalRows: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  holdCount: number;
  approvalRate: number;
  lastCode: string;
}

export interface ExcelLogsDashboardKpis {
  totalProjects: number;
  excludedProjectsCount: number;
  projectsWithLog: number;
  projectsWithSummary: number;
  projectsMissingSummary: number;
  projectsWithoutLog: number;
  staleProjectsCount: number;
  coverageRate: number;
  totalSheets: number;
  totalRows: number;
  totalRawRows: number;
  totalSupersededRevisions: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  holdCount: number;
  otherCount: number;
  approvalRate: number;
  pendingRate: number;
  rejectedRate: number;
  statusCounts: LogStatusCounts;
  latestUpdateIso: string | null;
}

export interface ExcelLogsDashboardModel {
  allProjectRows: ProjectLogAnalyticsRow[];
  includedProjectRows: ProjectLogAnalyticsRow[];
  kpis: ExcelLogsDashboardKpis;
  categories: LogCategoryAggregate[];
  topRejectedSheets: LogSheetBottleneck[];
  topPendingSheets: LogSheetBottleneck[];
  staleOrMissingProjects: ProjectLogAnalyticsRow[];
}

export function createEmptyStatusCounts(): LogStatusCounts {
  return { A: 0, B: 0, W: 0, C: 0, D: 0, H: 0, OTHER: 0 };
}

export function parseExcelLogAnalysisSummary(raw?: string): ExcelLogAnalysisSummary | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ExcelLogAnalysisSummary>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.totalRows !== 'number') {
      return null;
    }

    const sheets: ExcelLogSheetSummaryItem[] = Array.isArray(parsed.sheets)
      ? parsed.sheets
          .filter((s): s is ExcelLogSheetSummaryItem => Boolean(s && typeof s === 'object'))
          .map((s, idx) => ({
            sheetIndex: typeof s.sheetIndex === 'number' ? s.sheetIndex : idx,
            sheetName: typeof s.sheetName === 'string' ? s.sheetName : `Sheet ${idx + 1}`,
            totalRows: typeof s.totalRows === 'number' ? s.totalRows : 0,
            rawRows: typeof s.rawRows === 'number' ? s.rawRows : typeof s.totalRows === 'number' ? s.totalRows : 0,
            supersededRevisions: typeof s.supersededRevisions === 'number' ? s.supersededRevisions : 0,
            approvedCount: typeof s.approvedCount === 'number' ? s.approvedCount : 0,
            pendingCount: typeof s.pendingCount === 'number' ? s.pendingCount : 0,
            rejectedCount: typeof s.rejectedCount === 'number' ? s.rejectedCount : 0,
            otherCount: typeof s.otherCount === 'number' ? s.otherCount : 0,
            approvalRate: typeof s.approvalRate === 'number' ? s.approvalRate : 0,
            lastCode: typeof s.lastCode === 'string' ? s.lastCode : '',
            statusCounts: {
              A: s.statusCounts?.A ?? 0,
              B: s.statusCounts?.B ?? 0,
              W: s.statusCounts?.W ?? 0,
              C: s.statusCounts?.C ?? 0,
              D: s.statusCounts?.D ?? 0,
              H: s.statusCounts?.H ?? 0,
              OTHER: s.statusCounts?.OTHER ?? 0
            }
          }))
      : [];

    return {
      sheetsCount: typeof parsed.sheetsCount === 'number' ? parsed.sheetsCount : sheets.length,
      sheetNames: Array.isArray(parsed.sheetNames)
        ? parsed.sheetNames.filter((s): s is string => typeof s === 'string')
        : sheets.map((s) => s.sheetName),
      totalRows: parsed.totalRows,
      totalRawRows: typeof parsed.totalRawRows === 'number' ? parsed.totalRawRows : parsed.totalRows,
      totalSupersededRevisions:
        typeof parsed.totalSupersededRevisions === 'number' ? parsed.totalSupersededRevisions : 0,
      approvedCount: typeof parsed.approvedCount === 'number' ? parsed.approvedCount : 0,
      pendingCount: typeof parsed.pendingCount === 'number' ? parsed.pendingCount : 0,
      rejectedCount: typeof parsed.rejectedCount === 'number' ? parsed.rejectedCount : 0,
      otherCount: typeof parsed.otherCount === 'number' ? parsed.otherCount : 0,
      approvalRate: typeof parsed.approvalRate === 'number' ? parsed.approvalRate : 0,
      statusCounts: {
        A: parsed.statusCounts?.A ?? 0,
        B: parsed.statusCounts?.B ?? 0,
        W: parsed.statusCounts?.W ?? 0,
        C: parsed.statusCounts?.C ?? 0,
        D: parsed.statusCounts?.D ?? 0,
        H: parsed.statusCounts?.H ?? 0,
        OTHER: parsed.statusCounts?.OTHER ?? 0
      },
      sheets,
      analyzedAt: typeof parsed.analyzedAt === 'string' ? parsed.analyzedAt : ''
    };
  } catch {
    return null;
  }
}

const CATEGORY_RULES: Array<{
  code: string;
  labelAr: string;
  shortLabelAr: string;
  patterns: RegExp[];
}> = [
  {
    code: 'MIR',
    labelAr: 'فحص المواد (MIR)',
    shortLabelAr: 'فحص المواد',
    patterns: [/\bmir\b/i, /\bmat(?:erial)?[\s_-]*insp/i, /فحص\s*المواد/]
  },
  {
    code: 'IR',
    labelAr: 'طلبات الفحص والاستلام (IR)',
    shortLabelAr: 'طلبات الفحص',
    patterns: [
      /\b(?:w)?ir\b/i,
      /(?:^|[\s_\-.0-9])ir(?:[\s_\-.0-9]|$)/i,
      /\binsp(?:ection)?\b/i,
      /طلب(?:ات)?\s*(?:فحص|استلام)/
    ]
  },
  {
    code: 'SD',
    labelAr: 'الرسومات التنفيذية (SD)',
    shortLabelAr: 'رسومات تنفيذية',
    patterns: [
      /\bsd\b/i,
      /(?:^|[\s_\-.0-9])sd(?:[\s_\-.0-9]|$)/i,
      /\bshop\s*draw/i,
      /\bdwg\b/i,
      /رسومات\s*تنفيذية|شوب\s*درونج/
    ]
  },
  {
    code: 'RFI',
    labelAr: 'طلبات الاستفسار الفني (RFI)',
    shortLabelAr: 'استفسارات فنية',
    patterns: [/\brfi\b/i, /(?:^|[\s_\-.0-9])rfi(?:[\s_\-.0-9]|$)/i, /استفسار/]
  },
  {
    code: 'MOS',
    labelAr: 'طريقة التنفيذ (MOS)',
    shortLabelAr: 'طريقة التنفيذ',
    patterns: [/\bmos\b/i, /\bmethod\s*of\s*statement\b/i, /طريقة\s*(?:التنفيذ|العمل)/]
  },
  {
    code: 'MS',
    labelAr: 'اعتماد المواد (MS)',
    shortLabelAr: 'اعتماد المواد',
    patterns: [
      /\bms\b/i,
      /\bmat(?:erial)?[\s_-]*sub/i,
      /(?:^|[\s_\-.0-9])ms(?:[\s_\-.0-9]|$)/i,
      /اعتماد\s*المواد|عينات/
    ]
  },
  {
    code: 'QS',
    labelAr: 'حصر الكميات والمستخلصات (QS)',
    shortLabelAr: 'حصر الكميات',
    patterns: [/\bqs\b/i, /(?:^|[\s_\-.0-9])qs(?:[\s_\-.0-9]|$)/i, /حصر|مستخلص/]
  },
  {
    code: 'CPR',
    labelAr: 'أذونات وتقارير الصب (CPR)',
    shortLabelAr: 'الصب والخرسانة',
    patterns: [/\bcpr\b/i, /\bpour(?:ing)?\b/i, /\bconcrete\b/i, /صب|خرسان/]
  },
  {
    code: 'DS',
    labelAr: 'المخططات والتصميم (DS)',
    shortLabelAr: 'مخططات التصميم',
    patterns: [/\bds\b/i, /(?:^|[\s_\-.0-9])ds(?:[\s_\-.0-9]|$)/i, /\bdesign\b/i, /تصميم/]
  },
  {
    code: 'TS',
    labelAr: 'الاختبارات والمعامل (TS)',
    shortLabelAr: 'الاختبارات',
    patterns: [/\bts\b/i, /\btest(?:ing)?\b/i, /اختبار/]
  },
  {
    code: 'SWI',
    labelAr: 'تعليمات الموقع (SWI)',
    shortLabelAr: 'تعليمات الموقع',
    patterns: [/\bswi\b/i, /\bsi\b/i, /تعليمات\s*الموقع/]
  },
  {
    code: 'RFP',
    labelAr: 'طلبات العروض والتوريد (RFP)',
    shortLabelAr: 'طلبات التوريد',
    patterns: [/\brfp\b/i, /\brfq\b/i, /توريد|عروض/]
  },
  {
    code: 'LETTER',
    labelAr: 'المراسلات والخطابات',
    shortLabelAr: 'الخطابات',
    patterns: [/\bletter/i, /\bcorr/i, /خطاب|مراسل/]
  },
  {
    code: 'MOM',
    labelAr: 'محاضر الاجتماعات (MOM)',
    shortLabelAr: 'محاضر الاجتماعات',
    patterns: [/\bmom\b/i, /اجتماع|محضر/]
  },
  {
    code: 'BOQ',
    labelAr: 'جداول الكميات والمقايسة (BOQ)',
    shortLabelAr: 'المقايسة',
    patterns: [/\bb\.?o\.?q\b/i, /مقايس/]
  }
];

export function classifyLogSheetCategory(sheetName: string): LogCategoryMeta {
  const cleaned = (sheetName || '').trim();
  if (!cleaned) {
    return { code: 'OTHER', labelAr: 'شيتات وتصنيفات أخرى', shortLabelAr: 'أخرى' };
  }
  for (const rule of CATEGORY_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(cleaned))) {
      return {
        code: rule.code,
        labelAr: rule.labelAr,
        shortLabelAr: rule.shortLabelAr
      };
    }
  }
  return { code: 'OTHER', labelAr: 'شيتات وتصنيفات أخرى', shortLabelAr: 'أخرى' };
}

export function computeDaysSinceIso(iso?: string | null, nowMs: number = Date.now()): number | null {
  if (!iso) return null;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return null;
  const diffDays = (nowMs - ts) / (1000 * 60 * 60 * 24);
  return Math.max(0, Math.floor(diffDays));
}

export function formatRelativeDaysAr(days: number | null): string {
  if (days === null) return '—';
  if (days === 0) return 'اليوم';
  if (days === 1) return 'منذ يوم';
  if (days === 2) return 'منذ يومين';
  if (days <= 10) return `منذ ${days} أيام`;
  return `منذ ${days} يوماً`;
}

export function formatShortArabicDate(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  try {
    return dt.toLocaleDateString('ar-EG', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function buildExcelLogsDashboardModel(
  accessibleProjects: Project[],
  sharedLogs: SharedExcelLogFile[],
  excludedProjectIds: Set<string>,
  staleDaysThreshold = 7
): ExcelLogsDashboardModel {
  const nowMs = Date.now();
  const logsByProject = new Map<string, SharedExcelLogFile[]>();

  for (const log of sharedLogs) {
    if (!log.projectId) continue;
    const list = logsByProject.get(log.projectId) || [];
    list.push(log);
    logsByProject.set(log.projectId, list);
  }

  for (const list of logsByProject.values()) {
    list.sort((a, b) =>
      (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
    );
  }

  const allProjectRows: ProjectLogAnalyticsRow[] = accessibleProjects.map((project) => {
    const projectLogs = logsByProject.get(project.id) || [];
    const latestLog = projectLogs[0] || null;
    const summary = latestLog ? parseExcelLogAnalysisSummary(latestLog.analysisSummaryJson) : null;
    const updatedAtIso = latestLog ? latestLog.updatedAt || latestLog.createdAt || null : null;
    const daysSinceUpdate = computeDaysSinceIso(updatedAtIso, nowMs);
    const isStale = Boolean(latestLog && daysSinceUpdate !== null && daysSinceUpdate >= staleDaysThreshold);

    const statusCounts: LogStatusCounts = summary
      ? { ...summary.statusCounts }
      : createEmptyStatusCounts();
    const totalRows = summary?.totalRows ?? 0;
    const approvedCount = summary ? summary.approvedCount : 0;
    const pendingCount = summary ? summary.pendingCount : 0;
    const rejectedCount = summary ? summary.rejectedCount : 0;
    const holdCount = statusCounts.H;
    const otherCount = statusCounts.OTHER;
    const approvalRate =
      summary && totalRows > 0
        ? Math.round((approvedCount / totalRows) * 100)
        : summary?.approvalRate ?? 0;

    return {
      project,
      latestLog,
      logsCount: projectLogs.length,
      summary,
      hasLog: Boolean(latestLog),
      hasSummary: Boolean(summary),
      isExcluded: excludedProjectIds.has(project.id),
      updatedAtIso,
      daysSinceUpdate,
      isStale,
      sheetsCount: summary?.sheetsCount ?? 0,
      totalRows,
      totalRawRows: summary?.totalRawRows ?? 0,
      supersededRevisions: summary?.totalSupersededRevisions ?? 0,
      approvedCount,
      pendingCount,
      rejectedCount,
      holdCount,
      otherCount,
      approvalRate,
      statusCounts
    };
  });

  // Default order: projects with summary & highest total rows first, then projects with log, then missing
  allProjectRows.sort((a, b) => {
    if (a.hasSummary !== b.hasSummary) return a.hasSummary ? -1 : 1;
    if (a.hasLog !== b.hasLog) return a.hasLog ? -1 : 1;
    if (a.totalRows !== b.totalRows) return b.totalRows - a.totalRows;
    return a.project.name.localeCompare(b.project.name, 'ar');
  });

  const includedProjectRows = allProjectRows.filter((row) => !row.isExcluded);

  // Aggregate KPIs across included projects
  const statusCounts = createEmptyStatusCounts();
  let projectsWithLog = 0;
  let projectsWithSummary = 0;
  let projectsMissingSummary = 0;
  let staleProjectsCount = 0;
  let totalSheets = 0;
  let totalRows = 0;
  let totalRawRows = 0;
  let totalSupersededRevisions = 0;
  let approvedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  let holdCount = 0;
  let otherCount = 0;
  let latestUpdateIso: string | null = null;

  const categoryMap = new Map<
    string,
    {
      meta: LogCategoryMeta;
      projectContributions: Map<string, SheetCategoryProjectContribution>;
      sheetsCount: number;
      totalRows: number;
      approvedCount: number;
      pendingCount: number;
      rejectedCount: number;
      holdCount: number;
      otherCount: number;
      statusCounts: LogStatusCounts;
    }
  >();

  const allBottlenecks: LogSheetBottleneck[] = [];

  for (const row of includedProjectRows) {
    if (row.hasLog) {
      projectsWithLog += 1;
      if (row.isStale) staleProjectsCount += 1;
      if (row.updatedAtIso && (!latestUpdateIso || row.updatedAtIso > latestUpdateIso)) {
        latestUpdateIso = row.updatedAtIso;
      }
      if (!row.hasSummary) {
        projectsMissingSummary += 1;
      }
    }

    if (row.hasSummary && row.summary) {
      projectsWithSummary += 1;
      totalSheets += row.sheetsCount;
      totalRows += row.totalRows;
      totalRawRows += row.totalRawRows;
      totalSupersededRevisions += row.supersededRevisions;
      approvedCount += row.approvedCount;
      pendingCount += row.pendingCount;
      rejectedCount += row.rejectedCount;
      holdCount += row.holdCount;
      otherCount += row.otherCount;

      statusCounts.A += row.statusCounts.A;
      statusCounts.B += row.statusCounts.B;
      statusCounts.W += row.statusCounts.W;
      statusCounts.C += row.statusCounts.C;
      statusCounts.D += row.statusCounts.D;
      statusCounts.H += row.statusCounts.H;
      statusCounts.OTHER += row.statusCounts.OTHER;

      for (const sheet of row.summary.sheets) {
        if (sheet.totalRows <= 0) continue;
        const catMeta = classifyLogSheetCategory(sheet.sheetName);
        let bucket = categoryMap.get(catMeta.code);
        if (!bucket) {
          bucket = {
            meta: catMeta,
            projectContributions: new Map(),
            sheetsCount: 0,
            totalRows: 0,
            approvedCount: 0,
            pendingCount: 0,
            rejectedCount: 0,
            holdCount: 0,
            otherCount: 0,
            statusCounts: createEmptyStatusCounts()
          };
          categoryMap.set(catMeta.code, bucket);
        }

        const sheetHold = sheet.statusCounts?.H ?? 0;
        const sheetOther = sheet.statusCounts?.OTHER ?? sheet.otherCount ?? 0;

        bucket.sheetsCount += 1;
        bucket.totalRows += sheet.totalRows;
        bucket.approvedCount += sheet.approvedCount;
        bucket.pendingCount += sheet.pendingCount;
        bucket.rejectedCount += sheet.rejectedCount;
        bucket.holdCount += sheetHold;
        bucket.otherCount += sheetOther;
        bucket.statusCounts.A += sheet.statusCounts?.A ?? 0;
        bucket.statusCounts.B += sheet.statusCounts?.B ?? 0;
        bucket.statusCounts.W += sheet.statusCounts?.W ?? 0;
        bucket.statusCounts.C += sheet.statusCounts?.C ?? 0;
        bucket.statusCounts.D += sheet.statusCounts?.D ?? 0;
        bucket.statusCounts.H += sheetHold;
        bucket.statusCounts.OTHER += sheetOther;

        const existingContrib = bucket.projectContributions.get(row.project.id) || {
          projectId: row.project.id,
          projectName: row.project.name,
          sheetNames: [],
          totalRows: 0,
          approvedCount: 0,
          pendingCount: 0,
          rejectedCount: 0,
          holdCount: 0,
          approvalRate: 0
        };
        existingContrib.sheetNames.push(sheet.sheetName);
        existingContrib.totalRows += sheet.totalRows;
        existingContrib.approvedCount += sheet.approvedCount;
        existingContrib.pendingCount += sheet.pendingCount;
        existingContrib.rejectedCount += sheet.rejectedCount;
        existingContrib.holdCount += sheetHold;
        existingContrib.approvalRate =
          existingContrib.totalRows > 0
            ? Math.round((existingContrib.approvedCount / existingContrib.totalRows) * 100)
            : 0;
        bucket.projectContributions.set(row.project.id, existingContrib);

        allBottlenecks.push({
          id: `${row.project.id}__${sheet.sheetIndex}__${sheet.sheetName}`,
          projectId: row.project.id,
          projectName: row.project.name,
          sheetIndex: sheet.sheetIndex,
          sheetName: sheet.sheetName,
          categoryCode: catMeta.code,
          categoryLabelAr: catMeta.shortLabelAr,
          totalRows: sheet.totalRows,
          approvedCount: sheet.approvedCount,
          pendingCount: sheet.pendingCount,
          rejectedCount: sheet.rejectedCount,
          holdCount: sheetHold,
          approvalRate:
            sheet.totalRows > 0 ? Math.round((sheet.approvedCount / sheet.totalRows) * 100) : 0,
          lastCode: sheet.lastCode || ''
        });
      }
    }
  }

  const totalProjects = includedProjectRows.length;
  const projectsWithoutLog = totalProjects - projectsWithLog;
  const coverageRate = totalProjects > 0 ? Math.round((projectsWithLog / totalProjects) * 100) : 0;
  const approvalRate = totalRows > 0 ? Math.round((approvedCount / totalRows) * 100) : 0;
  const pendingRate = totalRows > 0 ? Math.round((pendingCount / totalRows) * 100) : 0;
  const rejectedRate = totalRows > 0 ? Math.round((rejectedCount / totalRows) * 100) : 0;

  const categories: LogCategoryAggregate[] = Array.from(categoryMap.values())
    .map((bucket) => ({
      code: bucket.meta.code,
      labelAr: bucket.meta.labelAr,
      shortLabelAr: bucket.meta.shortLabelAr,
      projectsCount: bucket.projectContributions.size,
      sheetsCount: bucket.sheetsCount,
      totalRows: bucket.totalRows,
      approvedCount: bucket.approvedCount,
      pendingCount: bucket.pendingCount,
      rejectedCount: bucket.rejectedCount,
      holdCount: bucket.holdCount,
      otherCount: bucket.otherCount,
      approvalRate:
        bucket.totalRows > 0 ? Math.round((bucket.approvedCount / bucket.totalRows) * 100) : 0,
      statusCounts: bucket.statusCounts,
      contributions: Array.from(bucket.projectContributions.values()).sort(
        (a, b) => b.totalRows - a.totalRows
      )
    }))
    .sort((a, b) => b.totalRows - a.totalRows);

  const topRejectedSheets = allBottlenecks
    .filter((item) => item.rejectedCount > 0)
    .sort((a, b) => {
      if (b.rejectedCount !== a.rejectedCount) return b.rejectedCount - a.rejectedCount;
      return b.totalRows - a.totalRows;
    })
    .slice(0, 6);

  const topPendingSheets = allBottlenecks
    .filter((item) => item.pendingCount > 0)
    .sort((a, b) => {
      if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount;
      return b.totalRows - a.totalRows;
    })
    .slice(0, 6);

  const staleOrMissingProjects = includedProjectRows
    .filter((row) => !row.hasLog || row.isStale || !row.hasSummary)
    .sort((a, b) => {
      if (a.hasLog !== b.hasLog) return a.hasLog ? 1 : -1;
      if (a.hasSummary !== b.hasSummary) return a.hasSummary ? 1 : -1;
      return (b.daysSinceUpdate ?? 9999) - (a.daysSinceUpdate ?? 9999);
    });

  return {
    allProjectRows,
    includedProjectRows,
    kpis: {
      totalProjects,
      excludedProjectsCount: allProjectRows.length - includedProjectRows.length,
      projectsWithLog,
      projectsWithSummary,
      projectsMissingSummary,
      projectsWithoutLog,
      staleProjectsCount,
      coverageRate,
      totalSheets,
      totalRows,
      totalRawRows,
      totalSupersededRevisions,
      approvedCount,
      pendingCount,
      rejectedCount,
      holdCount,
      otherCount,
      approvalRate,
      pendingRate,
      rejectedRate,
      statusCounts,
      latestUpdateIso
    },
    categories,
    topRejectedSheets,
    topPendingSheets,
    staleOrMissingProjects
  };
}
