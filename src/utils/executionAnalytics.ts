import {
  BoqWorkItem,
  DailyReport,
  ExecutedWork,
  ExecutionIrRecord,
  ExecutionIrSourceType,
  Project,
  SharedExcelLogFile,
  SubmittalStatusCode,
  WorkDiscipline
} from '../types';

export type ExecutionQuickFilter =
  | 'all'
  | 'executed_no_ir'
  | 'executed_delayed_w'
  | 'approved_ready';

export type BoqExecutionState = 'completed' | 'in_progress' | 'not_started';

export interface UnifiedExecutionIr {
  id: string;
  projectId: string;
  projectName: string;
  boqItemId?: string;
  boqItemName?: string;
  irNumber: string;
  normalizedCode: string;
  rev?: number;
  floorZone?: string;
  discipline: WorkDiscipline;
  completionPercent: number;
  approvedQuantity?: number;
  statusCode: SubmittalStatusCode;
  description: string;
  notes?: string;
  submittedDate: string;
  daysOpen: number;
  isDelayedW: boolean;
  sourceType: ExecutionIrSourceType;
  editable: boolean;
  recordRef?: ExecutionIrRecord;
}

export interface ComputedExecutionBoqItem {
  item: BoqWorkItem;
  indexInProject: number;
  totalQuantity: number;
  executedQuantity: number;
  remainingQuantity: number;
  executionPercent: number; // 0..100
  executionStatus: BoqExecutionState;
  approvedQuantity: number;
  approvalOfExecutedPercent: number; // 0..100
  approvalOfTotalPercent: number; // 0..100
  gapQuantity: number; // executed - approved (>= 0)
  gapPercentOfExecuted: number; // 0..100
  effectiveApprovalStatus: SubmittalStatusCode | null;
  approvalSource: 'auto' | 'manual' | 'none';
  matchedExcelSheetName?: string;
  linkedIrs: UnifiedExecutionIr[];
  totalLinkedIrsCount: number;
  approvedIrsCount: number;
  openIrCount: number; // W + C + D + H
  pendingWCount: number;
  delayedWCount: number;
  rejectedCount: number;
  isExecutedNoIr: boolean;
  isExecutedDelayedW: boolean;
  isApprovedReady: boolean;
  hasApprovalGap: boolean;
}

export interface ProjectExcelLogSnapshot {
  fileName: string;
  totalItems: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  sheets: Array<{
    name: string;
    total: number;
    approved: number;
    pending: number;
    rejected: number;
  }>;
}

export interface ProjectExecutionSummary {
  project: Project;
  boqItems: ComputedExecutionBoqItem[];
  irRecords: UnifiedExecutionIr[];
  totalBoqCount: number;
  completedBoqCount: number;
  inProgressBoqCount: number;
  notStartedBoqCount: number;
  weightedExecutionPercent: number; // 0..100
  weightedApprovalOfTotalPercent: number; // 0..100
  weightedApprovalOfExecutedPercent: number; // 0..100
  approvalGapPercent: number; // max(0, weightedExecutionPercent - weightedApprovalOfTotalPercent)
  gapBoqItemsCount: number;
  executedNoIrCount: number;
  executedDelayedWCount: number;
  approvedReadyCount: number;
  totalIrsCount: number;
  approvedIrsCount: number; // A + B
  pendingIrsCount: number; // W
  rejectedIrsCount: number; // C + D
  holdIrsCount: number; // H
  delayedWIrsCount: number;
  approvedToSubmittedPercent: number; // (A+B) / totalIrs
  excelLogSnapshot?: ProjectExcelLogSnapshot;
}

export interface ExecutionPortfolioAnalytics {
  projectSummaries: ProjectExecutionSummary[];
  allBoqRows: ComputedExecutionBoqItem[];
  allIrRecords: UnifiedExecutionIr[];
  kpis: {
    totalBoqCount: number;
    completedBoqCount: number;
    inProgressBoqCount: number;
    notStartedBoqCount: number;
    weightedExecutionPercent: number;
    weightedApprovalOfTotalPercent: number;
    weightedApprovalOfExecutedPercent: number;
    totalIrsCount: number;
    approvedIrsCount: number;
    pendingIrsCount: number;
    rejectedIrsCount: number;
    holdIrsCount: number;
    delayedWIrsCount: number;
    approvedToSubmittedPercent: number;
    gapBoqItemsCount: number;
    executedNoIrCount: number;
    executedDelayedWCount: number;
    approvedReadyCount: number;
    approvalGapPercent: number;
  };
}

export const EXECUTION_DISCIPLINE_LABELS: Record<WorkDiscipline, string> = {
  civil_structural: 'إنشائي / خرسانة',
  architectural: 'معماري',
  electrical: 'كهرباء',
  mechanical: 'ميكانيكا',
  finishing: 'تشطيبات',
  infrastructure: 'بنية تحتية',
  other: 'أخرى'
};

export function normalizeCodeToken(value?: string | null): string {
  return (value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s\-_/\\]+/g, '');
}

export function normalizeArabicText(value?: string | null): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

export function inferDisciplineFromCodeOrText(code: string, text = ''): WorkDiscipline {
  const haystack = `${code} ${text}`.toUpperCase();
  if (/ARCH|ARC|معمار|مباني|بياض|محارة|دهان/.test(haystack)) return 'architectural';
  if (/STR|CIV|CONC|REBAR|إنشائ|انشائ|خرسان|حديد|نجار|أعمدة|سقف|لبشة/.test(haystack))
    return 'civil_structural';
  if (/ELEC|ELC|ELV|MEP_E|كهرب|كابل|إنارة|لوحات/.test(haystack)) return 'electrical';
  if (/MECH|HVAC|PLUMB|FIRE|FF|ميكانيك|تكييف|صرف|حريق|تغذية/.test(haystack)) return 'mechanical';
  if (/FIN|TILE|MARBLE|GYP|تشطيب|سيراميك|رخام|جبس|ألوميتال/.test(haystack)) return 'finishing';
  if (/INFRA|ROAD|LAND|بنية|طرق|لاندسكيب|شبكات/.test(haystack)) return 'infrastructure';
  return 'other';
}

export function computeDaysSinceIsoDate(dateStr?: string | null): number {
  if (!dateStr) return 0;
  const clean = dateStr.trim().slice(0, 10);
  const parsed = Date.parse(`${clean}T00:00:00Z`);
  if (Number.isNaN(parsed)) return 0;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.floor((todayUtc - parsed) / 86400000));
}

function parseExcelLogSummary(file?: SharedExcelLogFile): ProjectExcelLogSnapshot | undefined {
  if (!file?.analysisSummaryJson) return undefined;
  try {
    const parsed = JSON.parse(file.analysisSummaryJson) as {
      totalItems?: number;
      approvedCount?: number;
      pendingCount?: number;
      rejectedCount?: number;
      sheets?: Array<{
        name?: string;
        total?: number;
        approved?: number;
        pending?: number;
        rejected?: number;
      }>;
    };
    const sheets = Array.isArray(parsed.sheets)
      ? parsed.sheets
          .filter((s) => s && typeof s.name === 'string')
          .map((s) => ({
            name: String(s.name),
            total: Number(s.total) || 0,
            approved: Number(s.approved) || 0,
            pending: Number(s.pending) || 0,
            rejected: Number(s.rejected) || 0
          }))
      : [];
    return {
      fileName: file.fileName,
      totalItems: Number(parsed.totalItems) || sheets.reduce((sum, s) => sum + s.total, 0),
      approvedCount: Number(parsed.approvedCount) || sheets.reduce((sum, s) => sum + s.approved, 0),
      pendingCount: Number(parsed.pendingCount) || sheets.reduce((sum, s) => sum + s.pending, 0),
      rejectedCount: Number(parsed.rejectedCount) || sheets.reduce((sum, s) => sum + s.rejected, 0),
      sheets
    };
  } catch {
    return undefined;
  }
}

function extractFloorZoneFromText(text?: string): string | undefined {
  if (!text) return undefined;
  const match = text.match(
    /(الدور\s+[^\s،,\-()]+(?:\s+[^\s،,\-()]+)?|البدروم|الأرضي|السطح|GF|FF|SF|RF|B1|B2|Level\s*\d+|Floor\s*\d+)/i
  );
  return match ? match[0].trim() : undefined;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function buildExecutionAnalytics(params: {
  projects: Project[];
  boqItems: BoqWorkItem[];
  executedWorks: ExecutedWork[];
  reports: DailyReport[];
  executionIrRecords: ExecutionIrRecord[];
  sharedExcelLogs: SharedExcelLogFile[];
  stalledDaysLimit?: number;
}): ExecutionPortfolioAnalytics {
  const {
    projects,
    boqItems,
    executedWorks,
    reports,
    executionIrRecords,
    sharedExcelLogs,
    stalledDaysLimit = 7
  } = params;

  const projectMap = new Map<string, Project>();
  projects.forEach((p) => projectMap.set(p.id, p));

  // 1. Parse latest Excel log summary per project
  const excelSnapshotByProject = new Map<string, ProjectExcelLogSnapshot>();
  const sortedExcelLogs = [...sharedExcelLogs].sort((a, b) =>
    (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
  );
  sortedExcelLogs.forEach((logFile) => {
    if (!excelSnapshotByProject.has(logFile.projectId)) {
      const snap = parseExcelLogSummary(logFile);
      if (snap) excelSnapshotByProject.set(logFile.projectId, snap);
    }
  });

  // 2. Aggregate executed work quantities & related submittals per BOQ item
  const executedQtyByBoqId = new Map<string, number>();
  const workSubmittalsByBoqId = new Map<string, Set<string>>();
  executedWorks.forEach((w) => {
    if (!w.boqItemId) return;
    if (typeof w.quantity === 'number' && Number.isFinite(w.quantity) && w.quantity > 0) {
      executedQtyByBoqId.set(
        w.boqItemId,
        (executedQtyByBoqId.get(w.boqItemId) || 0) + w.quantity
      );
    }
    if (w.relatedSubmittalNumber?.trim()) {
      const norm = normalizeCodeToken(w.relatedSubmittalNumber);
      if (norm) {
        const set = workSubmittalsByBoqId.get(w.boqItemId) || new Set<string>();
        set.add(norm);
        workSubmittalsByBoqId.set(w.boqItemId, set);
      }
    }
  });

  // 3. Extract latest-rev IR / submittal statuses from Daily Reports (auto sync)
  const reportIrLatestMap = new Map<
    string,
    {
      projectId: string;
      projectName: string;
      irNumber: string;
      normalizedCode: string;
      rev: number;
      statusCode: SubmittalStatusCode;
      description: string;
      notes?: string;
      reportDate: string;
      isReceived: boolean;
    }
  >();

  reports.forEach((rep) => {
    if (!projectMap.has(rep.projectId)) return;
    const processEntries = (entries: DailyReport['submittedWorks'], isReceived: boolean) => {
      if (!Array.isArray(entries)) return;
      entries.forEach((entry) => {
        const rawCode = (entry?.submittalNumber || '').trim();
        const norm = normalizeCodeToken(rawCode);
        if (!norm) return;
        const key = `${rep.projectId}::${norm}`;
        const rev = typeof entry.rev === 'number' && Number.isFinite(entry.rev) ? entry.rev : 0;
        const statusCode: SubmittalStatusCode =
          entry.status && ['A', 'B', 'W', 'C', 'D', 'H'].includes(entry.status)
            ? entry.status
            : 'W';
        const existing = reportIrLatestMap.get(key);
        const shouldReplace =
          !existing ||
          rev > existing.rev ||
          (rev === existing.rev &&
            ((isReceived && !existing.isReceived) ||
              (isReceived === existing.isReceived &&
                (rep.reportDate || '') >= (existing.reportDate || ''))));
        if (shouldReplace) {
          reportIrLatestMap.set(key, {
            projectId: rep.projectId,
            projectName: rep.projectName || projectMap.get(rep.projectId)?.name || '',
            irNumber: rawCode,
            normalizedCode: norm,
            rev,
            statusCode,
            description: (entry.itemDescription || '').trim() || rawCode,
            notes: rep.notes?.trim() || undefined,
            reportDate: rep.reportDate || rep.createdAt.slice(0, 10),
            isReceived
          });
        }
      });
    };
    processEntries(rep.submittedWorks, false);
    processEntries(rep.receivedWorks, true);
  });

  // 4. Merge explicit Firestore ExecutionIrRecords with auto-extracted Daily Report IRs
  const unifiedIrsByProject = new Map<string, UnifiedExecutionIr[]>();
  const explicitKeySet = new Set<string>();

  executionIrRecords.forEach((rec) => {
    if (!projectMap.has(rec.projectId)) return;
    const norm = normalizeCodeToken(rec.irNumber);
    const key = `${rec.projectId}::${norm}`;
    explicitKeySet.add(key);

    // If Daily Report has a newer response (e.g., manual IR was W, report received A/B/C/D at >= rev), reflect it only when sourceType !== 'manual'
    const reportMatch = reportIrLatestMap.get(key);
    const effectiveStatus: SubmittalStatusCode =
      rec.sourceType !== 'manual' &&
      reportMatch &&
      reportMatch.isReceived &&
      (reportMatch.rev >= (rec.rev ?? 0))
        ? reportMatch.statusCode
        : rec.statusCode;

    const submittedDate = rec.submittedDate || rec.createdAt.slice(0, 10);
    const daysOpen = effectiveStatus === 'W' ? computeDaysSinceIsoDate(submittedDate) : 0;

    const unified: UnifiedExecutionIr = {
      id: rec.id,
      projectId: rec.projectId,
      projectName: rec.projectName || projectMap.get(rec.projectId)?.name || '',
      boqItemId: rec.boqItemId,
      boqItemName: rec.boqItemName,
      irNumber: rec.irNumber,
      normalizedCode: norm,
      rev: rec.rev,
      floorZone: rec.floorZone || extractFloorZoneFromText(rec.description),
      discipline: rec.discipline,
      completionPercent: rec.completionPercent,
      approvedQuantity: rec.approvedQuantity,
      statusCode: effectiveStatus,
      description: rec.description,
      notes: rec.notes,
      submittedDate,
      daysOpen,
      isDelayedW: effectiveStatus === 'W' && daysOpen >= stalledDaysLimit,
      sourceType: rec.sourceType || 'manual',
      editable: true,
      recordRef: rec
    };

    const arr = unifiedIrsByProject.get(rec.projectId) || [];
    arr.push(unified);
    unifiedIrsByProject.set(rec.projectId, arr);
  });

  // Add Daily Report IRs that aren't already in executionIrRecords
  reportIrLatestMap.forEach((repIr, key) => {
    if (explicitKeySet.has(key)) return;
    const daysOpen = repIr.statusCode === 'W' ? computeDaysSinceIsoDate(repIr.reportDate) : 0;
    const unified: UnifiedExecutionIr = {
      id: `rep-ir-${repIr.projectId}-${repIr.normalizedCode}`,
      projectId: repIr.projectId,
      projectName: repIr.projectName,
      irNumber: repIr.irNumber,
      normalizedCode: repIr.normalizedCode,
      rev: repIr.rev,
      floorZone: extractFloorZoneFromText(repIr.description),
      discipline: inferDisciplineFromCodeOrText(repIr.irNumber, repIr.description),
      completionPercent:
        repIr.statusCode === 'A' || repIr.statusCode === 'B'
          ? 100
          : repIr.statusCode === 'W'
            ? 80
            : 50,
      statusCode: repIr.statusCode,
      description: repIr.description,
      notes: repIr.notes,
      submittedDate: repIr.reportDate,
      daysOpen,
      isDelayedW: repIr.statusCode === 'W' && daysOpen >= stalledDaysLimit,
      sourceType: 'daily_report',
      editable: false
    };
    const arr = unifiedIrsByProject.get(repIr.projectId) || [];
    arr.push(unified);
    unifiedIrsByProject.set(repIr.projectId, arr);
  });

  // 5. Compute per-project BOQ + IR linkage and weighted KPIs
  const projectSummaries: ProjectExecutionSummary[] = [];
  const allBoqRows: ComputedExecutionBoqItem[] = [];
  const allIrRecords: UnifiedExecutionIr[] = [];

  const boqByProject = new Map<string, BoqWorkItem[]>();
  boqItems.forEach((b) => {
    if (!projectMap.has(b.projectId)) return;
    const arr = boqByProject.get(b.projectId) || [];
    arr.push(b);
    boqByProject.set(b.projectId, arr);
  });

  projects.forEach((project) => {
    const projBoqs = (boqByProject.get(project.id) || []).sort((a, b) => {
      const ordA = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
      const ordB = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
      if (ordA !== ordB) return ordA - ordB;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

    const projIrs = (unifiedIrsByProject.get(project.id) || []).sort((a, b) =>
      (b.submittedDate || '').localeCompare(a.submittedDate || '')
    );
    const excelSnap = excelSnapshotByProject.get(project.id);

    const computedBoqs: ComputedExecutionBoqItem[] = projBoqs.map((boq, idx) => {
      const opening =
        typeof boq.openingExecutedQuantity === 'number' && Number.isFinite(boq.openingExecutedQuantity)
          ? Math.max(0, boq.openingExecutedQuantity)
          : 0;
      const loggedQty = executedQtyByBoqId.get(boq.id) || 0;
      const executedQuantity = round2(opening + loggedQty);
      const totalQuantity = Math.max(0.0001, boq.totalQuantity);
      const remainingQuantity = round2(Math.max(0, totalQuantity - executedQuantity));
      const executionPercent = round1(Math.min(100, (executedQuantity / totalQuantity) * 100));
      const executionStatus: BoqExecutionState =
        executionPercent >= 99.9
          ? 'completed'
          : executedQuantity > 0
            ? 'in_progress'
            : 'not_started';

      // Match linked IRs via 4 deterministic rules
      const boqLinkedTokens = new Set<string>(
        (boq.linkedIrCodes || []).map((c) => normalizeCodeToken(c)).filter(Boolean)
      );
      const workTokens = workSubmittalsByBoqId.get(boq.id);
      if (workTokens) {
        workTokens.forEach((tok) => boqLinkedTokens.add(tok));
      }
      const normTag = normalizeArabicText(boq.approvalCategoryTag);

      const linkedIrs = projIrs.filter((ir) => {
        if (ir.boqItemId && ir.boqItemId === boq.id) return true;
        if (boqLinkedTokens.size > 0 && boqLinkedTokens.has(ir.normalizedCode)) return true;
        if (normTag && normTag.length >= 2) {
          const hay = normalizeArabicText(`${ir.irNumber} ${ir.description} ${ir.floorZone || ''}`);
          if (hay.includes(normTag)) return true;
        }
        return false;
      });

      // Backfill boqItemName on daily-report IRs when matched by code/tag
      linkedIrs.forEach((ir) => {
        if (!ir.boqItemId) {
          ir.boqItemId = boq.id;
          ir.boqItemName = boq.itemName;
        }
      });

      const approvedIrs = linkedIrs.filter((i) => i.statusCode === 'A' || i.statusCode === 'B');
      const pendingIrs = linkedIrs.filter((i) => i.statusCode === 'W');
      const rejectedIrs = linkedIrs.filter((i) => i.statusCode === 'C' || i.statusCode === 'D');
      const holdIrs = linkedIrs.filter((i) => i.statusCode === 'H');
      const delayedWCount = pendingIrs.filter((i) => i.isDelayedW).length;
      const openIrCount = pendingIrs.length + rejectedIrs.length + holdIrs.length;

      let approvedQuantity = 0;
      let effectiveApprovalStatus: SubmittalStatusCode | null = null;
      let approvalSource: 'auto' | 'manual' | 'none' = 'none';
      let matchedExcelSheetName: string | undefined;

      if (boq.approvalMode === 'manual') {
        approvalSource = 'manual';
        effectiveApprovalStatus = boq.manualApprovalStatus || null;
        if (typeof boq.manualApprovedQuantity === 'number' && Number.isFinite(boq.manualApprovedQuantity)) {
          approvedQuantity = round2(Math.min(executedQuantity > 0 ? executedQuantity : totalQuantity, Math.max(0, boq.manualApprovedQuantity)));
        } else if (effectiveApprovalStatus === 'A' || effectiveApprovalStatus === 'B') {
          approvedQuantity = executedQuantity;
        } else {
          approvedQuantity = 0;
        }
      } else if (linkedIrs.length > 0) {
        approvalSource = 'auto';
        // Determine dominant effective status
        if (approvedIrs.length > 0 && openIrCount === 0) {
          effectiveApprovalStatus = approvedIrs.some((i) => i.statusCode === 'A') ? 'A' : 'B';
        } else if (rejectedIrs.length > 0) {
          effectiveApprovalStatus = rejectedIrs.some((i) => i.statusCode === 'D') ? 'D' : 'C';
        } else if (pendingIrs.length > 0) {
          effectiveApprovalStatus = 'W';
        } else if (holdIrs.length > 0) {
          effectiveApprovalStatus = 'H';
        }

        // Weighted approved quantity calculation (quantity-weighted when available, else completionPercent-weighted)
        const irsWithQty = linkedIrs.filter(
          (i) => typeof i.approvedQuantity === 'number' && i.approvedQuantity > 0
        );
        if (irsWithQty.length > 0) {
          const sumApprovedQty = approvedIrs.reduce(
            (sum, i) => sum + (typeof i.approvedQuantity === 'number' ? i.approvedQuantity : 0),
            0
          );
          approvedQuantity = round2(Math.min(executedQuantity, sumApprovedQty));
        } else if (approvedIrs.length === linkedIrs.length) {
          // All linked IRs are approved (A/B) -> weight by max completion percent if < 100, else full executed
          const avgCompletion =
            approvedIrs.reduce((sum, i) => sum + (i.completionPercent || 100), 0) /
            approvedIrs.length;
          approvedQuantity = round2(executedQuantity * Math.min(1, avgCompletion / 100));
        } else {
          const totalWeight = linkedIrs.reduce(
            (sum, i) => sum + Math.max(1, i.completionPercent || 50),
            0
          );
          const approvedWeight = approvedIrs.reduce(
            (sum, i) => sum + Math.max(1, i.completionPercent || 50),
            0
          );
          const share = totalWeight > 0 ? approvedWeight / totalWeight : 0;
          approvedQuantity = round2(executedQuantity * share);
        }
      } else if (normTag && excelSnap && excelSnap.sheets.length > 0) {
        const matchedSheet = excelSnap.sheets.find((s) =>
          normalizeArabicText(s.name).includes(normTag) || normTag.includes(normalizeArabicText(s.name))
        );
        if (matchedSheet && matchedSheet.total > 0) {
          approvalSource = 'auto';
          matchedExcelSheetName = matchedSheet.name;
          const ratio = matchedSheet.approved / matchedSheet.total;
          approvedQuantity = round2(executedQuantity * Math.min(1, Math.max(0, ratio)));
          if (matchedSheet.approved === matchedSheet.total) {
            effectiveApprovalStatus = 'A';
          } else if (matchedSheet.rejected > 0) {
            effectiveApprovalStatus = 'C';
          } else if (matchedSheet.pending > 0) {
            effectiveApprovalStatus = 'W';
          }
        }
      }

      const gapQuantity = round2(Math.max(0, executedQuantity - approvedQuantity));
      const approvalOfExecutedPercent =
        executedQuantity > 0
          ? round1(Math.min(100, (approvedQuantity / executedQuantity) * 100))
          : 0;
      const approvalOfTotalPercent = round1(
        Math.min(100, (approvedQuantity / totalQuantity) * 100)
      );
      const gapPercentOfExecuted =
        executedQuantity > 0 ? round1(Math.max(0, 100 - approvalOfExecutedPercent)) : 0;

      const isExecutedNoIr =
        executedQuantity > 0 &&
        linkedIrs.length === 0 &&
        approvalSource !== 'manual' &&
        !matchedExcelSheetName;
      const isExecutedDelayedW =
        executedQuantity > 0 &&
        (delayedWCount > 0 ||
          (effectiveApprovalStatus === 'W' && pendingIrs.some((i) => i.isDelayedW)));
      const isApprovedReady =
        executedQuantity > 0 &&
        (effectiveApprovalStatus === 'A' || effectiveApprovalStatus === 'B') &&
        gapQuantity <= 0.01;
      const hasApprovalGap = executedQuantity > 0 && gapQuantity > 0.01;

      return {
        item: boq,
        indexInProject: idx + 1,
        totalQuantity,
        executedQuantity,
        remainingQuantity,
        executionPercent,
        executionStatus,
        approvedQuantity,
        approvalOfExecutedPercent,
        approvalOfTotalPercent,
        gapQuantity,
        gapPercentOfExecuted,
        effectiveApprovalStatus,
        approvalSource,
        matchedExcelSheetName,
        linkedIrs,
        totalLinkedIrsCount: linkedIrs.length,
        approvedIrsCount: approvedIrs.length,
        openIrCount,
        pendingWCount: pendingIrs.length,
        delayedWCount,
        rejectedCount: rejectedIrs.length,
        isExecutedNoIr,
        isExecutedDelayedW,
        isApprovedReady,
        hasApprovalGap
      };
    });

    // Weighted project-level execution & approval percentages
    const totalBoqCount = computedBoqs.length;
    const completedBoqCount = computedBoqs.filter((b) => b.executionStatus === 'completed').length;
    const inProgressBoqCount = computedBoqs.filter((b) => b.executionStatus === 'in_progress').length;
    const notStartedBoqCount = computedBoqs.filter((b) => b.executionStatus === 'not_started').length;

    const sumExecPct = computedBoqs.reduce((sum, b) => sum + b.executionPercent, 0);
    const sumApprovedTotalPct = computedBoqs.reduce((sum, b) => sum + b.approvalOfTotalPercent, 0);

    const weightedExecutionPercent =
      totalBoqCount > 0 ? round1(sumExecPct / totalBoqCount) : 0;
    const weightedApprovalOfTotalPercent =
      totalBoqCount > 0 ? round1(sumApprovedTotalPct / totalBoqCount) : 0;
    const weightedApprovalOfExecutedPercent =
      sumExecPct > 0
        ? round1(Math.min(100, (sumApprovedTotalPct / sumExecPct) * 100))
        : 0;
    const approvalGapPercent = round1(
      Math.max(0, weightedExecutionPercent - weightedApprovalOfTotalPercent)
    );

    const approvedIrsCount = projIrs.filter(
      (i) => i.statusCode === 'A' || i.statusCode === 'B'
    ).length;
    const pendingIrsCount = projIrs.filter((i) => i.statusCode === 'W').length;
    const rejectedIrsCount = projIrs.filter(
      (i) => i.statusCode === 'C' || i.statusCode === 'D'
    ).length;
    const holdIrsCount = projIrs.filter((i) => i.statusCode === 'H').length;
    const delayedWIrsCount = projIrs.filter((i) => i.isDelayedW).length;
    const totalIrsCount = projIrs.length;
    const approvedToSubmittedPercent =
      totalIrsCount > 0 ? round1((approvedIrsCount / totalIrsCount) * 100) : 0;

    projectSummaries.push({
      project,
      boqItems: computedBoqs,
      irRecords: projIrs,
      totalBoqCount,
      completedBoqCount,
      inProgressBoqCount,
      notStartedBoqCount,
      weightedExecutionPercent,
      weightedApprovalOfTotalPercent,
      weightedApprovalOfExecutedPercent,
      approvalGapPercent,
      gapBoqItemsCount: computedBoqs.filter((b) => b.hasApprovalGap).length,
      executedNoIrCount: computedBoqs.filter((b) => b.isExecutedNoIr).length,
      executedDelayedWCount: computedBoqs.filter((b) => b.isExecutedDelayedW).length,
      approvedReadyCount: computedBoqs.filter((b) => b.isApprovedReady).length,
      totalIrsCount,
      approvedIrsCount,
      pendingIrsCount,
      rejectedIrsCount,
      holdIrsCount,
      delayedWIrsCount,
      approvedToSubmittedPercent,
      excelLogSnapshot: excelSnap
    });

    allBoqRows.push(...computedBoqs);
    allIrRecords.push(...projIrs);
  });

  // Portfolio-level KPIs
  const totalBoqCount = allBoqRows.length;
  const completedBoqCount = allBoqRows.filter((b) => b.executionStatus === 'completed').length;
  const inProgressBoqCount = allBoqRows.filter((b) => b.executionStatus === 'in_progress').length;
  const notStartedBoqCount = allBoqRows.filter((b) => b.executionStatus === 'not_started').length;

  const portfolioExecSum = allBoqRows.reduce((sum, b) => sum + b.executionPercent, 0);
  const portfolioAppTotalSum = allBoqRows.reduce((sum, b) => sum + b.approvalOfTotalPercent, 0);
  const weightedExecutionPercent =
    totalBoqCount > 0 ? round1(portfolioExecSum / totalBoqCount) : 0;
  const weightedApprovalOfTotalPercent =
    totalBoqCount > 0 ? round1(portfolioAppTotalSum / totalBoqCount) : 0;
  const weightedApprovalOfExecutedPercent =
    portfolioExecSum > 0
      ? round1(Math.min(100, (portfolioAppTotalSum / portfolioExecSum) * 100))
      : 0;

  const totalIrsCount = allIrRecords.length;
  const approvedIrsCount = allIrRecords.filter(
    (i) => i.statusCode === 'A' || i.statusCode === 'B'
  ).length;
  const pendingIrsCount = allIrRecords.filter((i) => i.statusCode === 'W').length;
  const rejectedIrsCount = allIrRecords.filter(
    (i) => i.statusCode === 'C' || i.statusCode === 'D'
  ).length;
  const holdIrsCount = allIrRecords.filter((i) => i.statusCode === 'H').length;
  const delayedWIrsCount = allIrRecords.filter((i) => i.isDelayedW).length;
  const approvedToSubmittedPercent =
    totalIrsCount > 0 ? round1((approvedIrsCount / totalIrsCount) * 100) : 0;

  return {
    projectSummaries,
    allBoqRows,
    allIrRecords,
    kpis: {
      totalBoqCount,
      completedBoqCount,
      inProgressBoqCount,
      notStartedBoqCount,
      weightedExecutionPercent,
      weightedApprovalOfTotalPercent,
      weightedApprovalOfExecutedPercent,
      totalIrsCount,
      approvedIrsCount,
      pendingIrsCount,
      rejectedIrsCount,
      holdIrsCount,
      delayedWIrsCount,
      approvedToSubmittedPercent,
      gapBoqItemsCount: allBoqRows.filter((b) => b.hasApprovalGap).length,
      executedNoIrCount: allBoqRows.filter((b) => b.isExecutedNoIr).length,
      executedDelayedWCount: allBoqRows.filter((b) => b.isExecutedDelayedW).length,
      approvedReadyCount: allBoqRows.filter((b) => b.isApprovedReady).length,
      approvalGapPercent: round1(
        Math.max(0, weightedExecutionPercent - weightedApprovalOfTotalPercent)
      )
    }
  };
}

/**
 * Generates realistic Arabic engineering preview data ONLY when no real BOQ items
 * or IR records exist yet, so the user can inspect the Hybrid Drill-Down immediately.
 */
export function buildExecutionDemoDataset(accessibleProjects: Project[]): {
  projects: Project[];
  boqItems: BoqWorkItem[];
  irRecords: ExecutionIrRecord[];
} {
  const nowIso = new Date().toISOString();
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString().slice(0, 10);
  };

  const targetProjects: Project[] =
    accessibleProjects.length > 0
      ? accessibleProjects.slice(0, 2)
      : [
          {
            id: 'demo-proj-alfy',
            name: 'مشروع تطوير مستشفى الألفي (معاينة)',
            code: 'ALFY-01',
            status: 'active',
            createdAt: nowIso,
            updatedAt: nowIso
          },
          {
            id: 'demo-proj-tower',
            name: 'المبنى الإداري والتجاري - القطاع ب (معاينة)',
            code: 'ADM-02',
            status: 'active',
            createdAt: nowIso,
            updatedAt: nowIso
          }
        ];

  const p1 = targetProjects[0];
  const p2 = targetProjects[1];
  const prefix1 = (p1.code || 'ALFY').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || 'ALFY';

  const boqItems: BoqWorkItem[] = [
    {
      id: 'demo-boq-1',
      projectId: p1.id,
      projectName: p1.name,
      itemName: 'أعمال المباني بالطوب الأسمنتي المصمت سمك 25 سم - الدور الأرضي والأول',
      discipline: 'architectural',
      unit: 'م²',
      totalQuantity: 1450,
      openingExecutedQuantity: 1450,
      weeklyTarget: 150,
      sortOrder: 1,
      linkedIrCodes: [`${prefix1}_IR_ARCH_0735`],
      approvalMode: 'auto',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'demo-boq-2',
      projectId: p1.id,
      projectName: p1.name,
      itemName: 'أعمال البياض الأسمنتي الداخلي للغرف والممرات - الدور الثاني',
      discipline: 'architectural',
      unit: 'م²',
      totalQuantity: 2200,
      openingExecutedQuantity: 1650,
      weeklyTarget: 320,
      obstacles: 'تأخر رد الاستشاري على طلب فحص البؤج والأوتار بالمحور C-F',
      sortOrder: 2,
      linkedIrCodes: [`${prefix1}_IR_ARCH_0742`],
      approvalMode: 'auto',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'demo-boq-3',
      projectId: p1.id,
      projectName: p1.name,
      itemName: 'صب الخرسانة المسلحة لأعمدة وحوائط الدور الثالث',
      discipline: 'civil_structural',
      unit: 'م³',
      totalQuantity: 480,
      openingExecutedQuantity: 410,
      weeklyTarget: 70,
      obstacles: 'لم يتم إصدار IR استلام صب آخر 90 م³ للقطاع الغربي بعد',
      sortOrder: 3,
      approvalMode: 'auto',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'demo-boq-4',
      projectId: p1.id,
      projectName: p1.name,
      itemName: 'توريد وتركيب مسارات الكابلات الكهربائية (Cable Trays) بالدور الأول',
      discipline: 'electrical',
      unit: 'م.ط',
      totalQuantity: 640,
      openingExecutedQuantity: 480,
      weeklyTarget: 100,
      obstacles: 'ملاحظة تعارض ارتفاع مسار التكييف عند محور 7 (كود C)',
      sortOrder: 4,
      linkedIrCodes: [`${prefix1}_IR_ELEC_0318`],
      approvalMode: 'auto',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'demo-boq-5',
      projectId: p1.id,
      projectName: p1.name,
      itemName: 'تأسيس مواسير التغذية والصرف الصحي ومكافحة الحريق - البدروم',
      discipline: 'mechanical',
      unit: 'م.ط',
      totalQuantity: 920,
      openingExecutedQuantity: 740,
      weeklyTarget: 120,
      sortOrder: 5,
      approvalMode: 'manual',
      manualApprovedQuantity: 600,
      manualApprovalStatus: 'B',
      approvalNotes: 'اعتماد جزئي مع ملاحظات عزل المحابس بالمحضر رقم 14',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'demo-boq-6',
      projectId: p1.id,
      projectName: p1.name,
      itemName: 'أعمال تجليد الحوائط بالرخام الطبيعي للمدخل الرئيسي',
      discipline: 'finishing',
      unit: 'م²',
      totalQuantity: 380,
      openingExecutedQuantity: 0,
      weeklyTarget: 60,
      obstacles: 'في انتظار اعتماد عينة الرخام (MS)',
      sortOrder: 6,
      approvalMode: 'auto',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ];

  const irRecords: ExecutionIrRecord[] = [
    {
      id: 'demo-ir-1',
      projectId: p1.id,
      projectName: p1.name,
      boqItemId: 'demo-boq-1',
      boqItemName: boqItems[0].itemName,
      irNumber: `${prefix1}_IR_ARCH_0735`,
      rev: 0,
      floorZone: 'الدور الأرضي والأول',
      discipline: 'architectural',
      completionPercent: 100,
      approvedQuantity: 1450,
      statusCode: 'A',
      description: 'استلام أعمال مباني الطوب الأسمنتي المصمت كامل المحاور بعد التأكد من الرأسية والوزنات',
      submittedDate: daysAgo(12),
      sourceType: 'excel_log',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'demo-ir-2',
      projectId: p1.id,
      projectName: p1.name,
      boqItemId: 'demo-boq-2',
      boqItemName: boqItems[1].itemName,
      irNumber: `${prefix1}_IR_ARCH_0742`,
      rev: 1,
      floorZone: 'الدور الثاني - قطاع C-F',
      discipline: 'architectural',
      completionPercent: 75,
      approvedQuantity: 1650,
      statusCode: 'W',
      description: 'طلب فحص واستلام أعمال الطرطشة والبؤج والأوتار للبياض الداخلي بالغرف',
      notes: 'متأخر رد الاستشاري منذ 11 يوماً — يلزم تصعيد فوري قبل المستخلص الشهري',
      submittedDate: daysAgo(11),
      sourceType: 'daily_report',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'demo-ir-3',
      projectId: p1.id,
      projectName: p1.name,
      boqItemId: 'demo-boq-4',
      boqItemName: boqItems[3].itemName,
      irNumber: `${prefix1}_IR_ELEC_0318`,
      rev: 0,
      floorZone: 'الدور الأول - الممر الرئيسي',
      discipline: 'electrical',
      completionPercent: 75,
      approvedQuantity: 480,
      statusCode: 'C',
      description: 'استلام حوامل الكابلات الكهربائية (Cable Trays) للتيار الخفيف والباور',
      notes: 'مرفوض (C) لوجود تعارض ارتفاع مع دكت التكييف — جاري التعديل وإعادة التقديم Rev 1',
      submittedDate: daysAgo(5),
      sourceType: 'daily_report',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ];

  if (p2) {
    const prefix2 = (p2.code || 'ADM').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || 'ADM';
    boqItems.push(
      {
        id: 'demo-boq-7',
        projectId: p2.id,
        projectName: p2.name,
        itemName: 'أعمال الحفر والإحلال بالرمال النظيفة حتى منسوب التأسيس',
        discipline: 'civil_structural',
        unit: 'م³',
        totalQuantity: 3200,
        openingExecutedQuantity: 3200,
        sortOrder: 1,
        linkedIrCodes: [`${prefix2}_IR_STR_0104`],
        approvalMode: 'auto',
        createdBy: 'demo',
        createdByName: 'بيانات معاينة',
        createdAt: nowIso,
        updatedAt: nowIso
      },
      {
        id: 'demo-boq-8',
        projectId: p2.id,
        projectName: p2.name,
        itemName: 'أعمال العزل المائي للأساسات والحوائط الساندة (طبقتين بيتومين)',
        discipline: 'civil_structural',
        unit: 'م²',
        totalQuantity: 1850,
        openingExecutedQuantity: 1120,
        weeklyTarget: 400,
        obstacles: 'جاري تجهيز طلب الفحص للجزء الشرقي المنفذ حديثاً',
        sortOrder: 2,
        approvalMode: 'auto',
        createdBy: 'demo',
        createdByName: 'بيانات معاينة',
        createdAt: nowIso,
        updatedAt: nowIso
      }
    );
    irRecords.push({
      id: 'demo-ir-4',
      projectId: p2.id,
      projectName: p2.name,
      boqItemId: 'demo-boq-7',
      boqItemName: 'أعمال الحفر والإحلال بالرمال النظيفة حتى منسوب التأسيس',
      irNumber: `${prefix2}_IR_STR_0104`,
      rev: 0,
      floorZone: 'منسوب التأسيس (-4.50)',
      discipline: 'civil_structural',
      completionPercent: 100,
      approvedQuantity: 3200,
      statusCode: 'B',
      description: 'استلام اختبارات الدمك (Proctor Test ≥ 98%) لطبقة الإحلال النهائية',
      notes: 'معتمد مع ملاحظة إرفاق شهادة المعمل المعتمدة بالمستخلص',
      submittedDate: daysAgo(9),
      sourceType: 'excel_log',
      createdBy: 'demo',
      createdByName: 'بيانات معاينة',
      createdAt: nowIso,
      updatedAt: nowIso
    });
  }

  return { projects: targetProjects, boqItems, irRecords };
}
