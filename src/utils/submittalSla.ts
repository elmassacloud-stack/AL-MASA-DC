import { DailyReport, SubmittalStatusCode } from '../types';
import {
  compareSubmittalCurrentStatus,
  compareSubmittalTimeline,
  normalizeSubmittalNumberKey
} from './submittalTracking';

export type SlaSeverity = 'critical' | 'overdue' | 'approaching' | 'on_track' | 'closed';

export type SubmittalDocTypeCode =
  | 'IR'
  | 'SD'
  | 'MIR'
  | 'MOS'
  | 'RFI'
  | 'MAR'
  | 'QS'
  | 'NCR'
  | 'OTHER';

export interface SubmittalHistoryEntry {
  reportId: string;
  reportDate: string;
  timestamp: string;
  projectId: string;
  projectName: string;
  senderName: string;
  sourceType: 'submitted' | 'received';
  itemDescription: string;
  submittalNumber: string;
  rev: number;
  status: SubmittalStatusCode;
}

export interface AnalyzedSubmittal {
  key: string;
  submittalNumber: string;
  docType: SubmittalDocTypeCode;
  itemDescription: string;
  projectName: string;
  projectId: string;
  latestEntry: SubmittalHistoryEntry;
  history: SubmittalHistoryEntry[];
  isStalled: boolean;
  stalledDays: number;
  slaSeverity: SlaSeverity;
}

export interface SubmittalSlaSummary {
  totalOpenWaiting: number;
  criticalCount: number;
  overdueCount: number;
  approachingCount: number;
  onTrackCount: number;
  stalledTotal: number;
  avgWaitingDays: number;
  maxWaitingDays: number;
  byProject: Array<{
    projectId: string;
    projectName: string;
    openWaiting: number;
    stalledCount: number;
    criticalCount: number;
    approachingCount: number;
    maxDays: number;
  }>;
}

export const DOC_TYPE_LABELS: Record<SubmittalDocTypeCode, string> = {
  IR: 'فحص أعمال (IR)',
  SD: 'لوحات تنفيذية (SD)',
  MIR: 'فحص خامات (MIR)',
  MOS: 'طريقة تنفيذ (MOS)',
  RFI: 'استفسار فني (RFI)',
  MAR: 'اعتماد مواد (MAR)',
  QS: 'حصر كميات (QS)',
  NCR: 'عدم مطابقة (NCR)',
  OTHER: 'مستندات أخرى'
};

export function inferSubmittalDocType(submittalNumber: string): SubmittalDocTypeCode {
  const upper = (submittalNumber || '').toUpperCase();
  const tokens = upper.split(/[^A-Z0-9]+/).filter(Boolean);

  const checkToken = (aliases: string[]): boolean =>
    tokens.some((tok) => aliases.includes(tok));

  if (checkToken(['MIR', 'MATIR', 'MTIR'])) return 'MIR';
  if (checkToken(['MAR', 'MAT', 'MSUB', 'MS'])) return 'MAR';
  if (checkToken(['MOS', 'MNS', 'METH'])) return 'MOS';
  if (checkToken(['RFI', 'TQ'])) return 'RFI';
  if (checkToken(['NCR'])) return 'NCR';
  if (checkToken(['QS', 'BOQ', 'IPC'])) return 'QS';
  if (checkToken(['SD', 'SHD', 'SHOP', 'DWG', 'ASB', 'ABD'])) return 'SD';
  if (checkToken(['IR', 'WIR', 'RFIA', 'RFIR', 'INS'])) return 'IR';

  if (/(^|[^A-Z])MIR([^A-Z]|$)/.test(upper)) return 'MIR';
  if (/(^|[^A-Z])MOS([^A-Z]|$)/.test(upper)) return 'MOS';
  if (/(^|[^A-Z])RFI([^A-Z]|$)/.test(upper)) return 'RFI';
  if (/(^|[^A-Z])NCR([^A-Z]|$)/.test(upper)) return 'NCR';
  if (/(^|[^A-Z])SD([^A-Z]|$)/.test(upper)) return 'SD';
  if (/(^|[^A-Z])IR([^A-Z]|$)/.test(upper)) return 'IR';

  return 'OTHER';
}

export function computeSlaSeverity(
  status: SubmittalStatusCode,
  elapsedDays: number,
  thresholdDays: number
): SlaSeverity {
  if (status !== 'W') return 'closed';
  const safeThreshold = Math.max(1, thresholdDays);
  const criticalDays = safeThreshold * 2;
  const approachingWindow = safeThreshold >= 4 ? 2 : 1;
  const approachingMinDays = Math.max(1, safeThreshold - approachingWindow);

  if (elapsedDays >= criticalDays) return 'critical';
  if (elapsedDays >= safeThreshold) return 'overdue';
  if (elapsedDays >= approachingMinDays) return 'approaching';
  return 'on_track';
}

export function extractSubmittalHistoryEntries(reports: DailyReport[]): SubmittalHistoryEntry[] {
  const list: SubmittalHistoryEntry[] = [];

  reports.forEach((report) => {
    const reportTs = report.updatedAt || report.createdAt || '';

    (report.submittedWorks || []).forEach((item) => {
      const cleanedNo = (item.submittalNumber || '')
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
        .trim();
      if (!cleanedNo) return;
      const normalizedStatus = (
        String(item.status || 'W')
          .trim()
          .toUpperCase() || 'W'
      ) as SubmittalStatusCode;

      list.push({
        reportId: report.id,
        reportDate: report.reportDate,
        timestamp: reportTs,
        projectId: report.projectId,
        projectName: report.projectName,
        senderName: report.senderName,
        sourceType: 'submitted',
        itemDescription: item.itemDescription,
        submittalNumber: cleanedNo,
        rev: Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0,
        status: normalizedStatus
      });
    });

    (report.receivedWorks || []).forEach((item) => {
      const cleanedNo = (item.submittalNumber || '')
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
        .trim();
      if (!cleanedNo) return;
      const normalizedStatus = (
        String(item.status || 'W')
          .trim()
          .toUpperCase() || 'W'
      ) as SubmittalStatusCode;

      list.push({
        reportId: report.id,
        reportDate: report.reportDate,
        timestamp: reportTs,
        projectId: report.projectId,
        projectName: report.projectName,
        senderName: report.senderName,
        sourceType: 'received',
        itemDescription: item.itemDescription,
        submittalNumber: cleanedNo,
        rev: Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0,
        status: normalizedStatus
      });
    });
  });

  return list;
}

export function analyzeSubmittalsWithSla(
  reports: DailyReport[],
  thresholdDays: number,
  referenceNowMs: number = Date.now()
): { entriesCount: number; submittals: AnalyzedSubmittal[]; summary: SubmittalSlaSummary } {
  const allEntries = extractSubmittalHistoryEntries(reports);
  const map = new Map<string, SubmittalHistoryEntry[]>();

  allEntries.forEach((entry) => {
    const normalizedKey = normalizeSubmittalNumberKey(entry.submittalNumber);
    const key = `${entry.projectId}::${normalizedKey}`;
    const existing = map.get(key);
    if (existing) {
      existing.push(entry);
    } else {
      map.set(key, [entry]);
    }
  });

  const submittals: AnalyzedSubmittal[] = [];
  const projectAgg = new Map<
    string,
    {
      projectId: string;
      projectName: string;
      openWaiting: number;
      stalledCount: number;
      criticalCount: number;
      approachingCount: number;
      maxDays: number;
    }
  >();

  let totalOpenWaiting = 0;
  let criticalCount = 0;
  let overdueCount = 0;
  let approachingCount = 0;
  let onTrackCount = 0;
  let waitingDaysSum = 0;
  let maxWaitingDays = 0;

  map.forEach((entries, groupKey) => {
    const statusSorted = [...entries].sort(compareSubmittalCurrentStatus);
    const latest = statusSorted[0];
    const timelineSorted = [...entries].sort(compareSubmittalTimeline);

    const latestDateMs = new Date(latest.reportDate).getTime();
    const elapsedDays = Number.isFinite(latestDateMs)
      ? Math.max(0, Math.floor((referenceNowMs - latestDateMs) / (1000 * 60 * 60 * 24)))
      : 0;

    const slaSeverity = computeSlaSeverity(latest.status, elapsedDays, thresholdDays);
    const isStalled = slaSeverity === 'critical' || slaSeverity === 'overdue';

    if (latest.status === 'W') {
      totalOpenWaiting += 1;
      waitingDaysSum += elapsedDays;
      if (elapsedDays > maxWaitingDays) maxWaitingDays = elapsedDays;

      if (slaSeverity === 'critical') criticalCount += 1;
      else if (slaSeverity === 'overdue') overdueCount += 1;
      else if (slaSeverity === 'approaching') approachingCount += 1;
      else onTrackCount += 1;

      const proj = projectAgg.get(latest.projectId) || {
        projectId: latest.projectId,
        projectName: latest.projectName,
        openWaiting: 0,
        stalledCount: 0,
        criticalCount: 0,
        approachingCount: 0,
        maxDays: 0
      };
      proj.openWaiting += 1;
      if (isStalled) proj.stalledCount += 1;
      if (slaSeverity === 'critical') proj.criticalCount += 1;
      if (slaSeverity === 'approaching') proj.approachingCount += 1;
      if (elapsedDays > proj.maxDays) proj.maxDays = elapsedDays;
      projectAgg.set(latest.projectId, proj);
    }

    submittals.push({
      key: groupKey,
      submittalNumber: latest.submittalNumber.toUpperCase(),
      docType: inferSubmittalDocType(latest.submittalNumber),
      itemDescription: latest.itemDescription,
      projectName: latest.projectName,
      projectId: latest.projectId,
      latestEntry: latest,
      history: timelineSorted,
      isStalled,
      stalledDays: elapsedDays,
      slaSeverity
    });
  });

  const severityRank: Record<SlaSeverity, number> = {
    critical: 0,
    overdue: 1,
    approaching: 2,
    on_track: 3,
    closed: 4
  };

  submittals.sort((a, b) => {
    const rankDiff = severityRank[a.slaSeverity] - severityRank[b.slaSeverity];
    if (rankDiff !== 0) return rankDiff;
    if (a.latestEntry.status === 'W' && b.latestEntry.status === 'W') {
      if (b.stalledDays !== a.stalledDays) return b.stalledDays - a.stalledDays;
    }
    return (b.latestEntry.reportDate || '').localeCompare(a.latestEntry.reportDate || '');
  });

  const byProject = Array.from(projectAgg.values()).sort(
    (a, b) =>
      b.criticalCount - a.criticalCount ||
      b.stalledCount - a.stalledCount ||
      b.maxDays - a.maxDays ||
      b.openWaiting - a.openWaiting
  );

  return {
    entriesCount: allEntries.length,
    submittals,
    summary: {
      totalOpenWaiting,
      criticalCount,
      overdueCount,
      approachingCount,
      onTrackCount,
      stalledTotal: criticalCount + overdueCount,
      avgWaitingDays:
        totalOpenWaiting > 0 ? Number((waitingDaysSum / totalOpenWaiting).toFixed(1)) : 0,
      maxWaitingDays,
      byProject
    }
  };
}

export function buildOverdueEscalationText(
  submittals: AnalyzedSubmittal[],
  thresholdDays: number,
  scopeLabel?: string
): string {
  const today = new Date().toISOString().slice(0, 10);
  const urgent = submittals.filter(
    (s) => s.slaSeverity === 'critical' || s.slaSeverity === 'overdue'
  );
  const approaching = submittals.filter((s) => s.slaSeverity === 'approaching');

  const lines: string[] = [
    `متابعة التقديمات المتأخرة قيد المراجعة (W) — ${today}`,
    scopeLabel ? `النطاق: ${scopeLabel} | حد مدة الرد: ${thresholdDays} أيام` : `حد مدة الرد المعتمد: ${thresholdDays} أيام`,
    `الإجمالي المتجاوز للمدة: ${urgent.length} تقديم${approaching.length > 0 ? ` | يقترب من التأخير: ${approaching.length}` : ''}`,
    '────────────────────────'
  ];

  const groupedByProject = new Map<string, AnalyzedSubmittal[]>();
  urgent.forEach((item) => {
    const arr = groupedByProject.get(item.projectName) || [];
    arr.push(item);
    groupedByProject.set(item.projectName, arr);
  });

  groupedByProject.forEach((items, projectName) => {
    lines.push(`• المشروع: ${projectName} (${items.length})`);
    items.slice(0, 15).forEach((sub, idx) => {
      const tag = sub.slaSeverity === 'critical' ? '[حرج]' : '[متأخر]';
      lines.push(
        `  ${idx + 1}. ${tag} ${sub.submittalNumber} (REV ${sub.latestEntry.rev}) — منذ ${sub.stalledDays} يوم (${sub.latestEntry.reportDate}) — ${sub.itemDescription}`
      );
    });
    if (items.length > 15) {
      lines.push(`  ... وعدد ${items.length - 15} تقديمات أخرى متأخرة في هذا المشروع.`);
    }
  });

  if (approaching.length > 0) {
    lines.push('────────────────────────');
    lines.push(`تنبيه مبكر — يقترب من تجاوز المدة (${approaching.length}):`);
    approaching.slice(0, 8).forEach((sub, idx) => {
      lines.push(
        `  ${idx + 1}. ${sub.submittalNumber} (${sub.projectName}) — منذ ${sub.stalledDays} يوم`
      );
    });
  }

  return lines.join('\n');
}
