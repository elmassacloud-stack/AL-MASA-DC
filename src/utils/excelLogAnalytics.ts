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

export interface LogItemFilterChild {
  id: string;
  parentId: string;
  label: string;
  /** Canonical discipline code (STR | ARC | SUR | ELEC | MECH) or null for base parent sheet */
  discipline: 'STR' | 'ARC' | 'SUR' | 'ELEC' | 'MECH' | null;
  searchAliases: string[];
}

export interface LogItemFilterGroup {
  id: string;
  code: string;
  englishName: string;
  arabicName: string;
  children: LogItemFilterChild[];
}

export const LOG_ITEM_FILTER_TREE: readonly LogItemFilterGroup[] = [
  {
    id: 'IR',
    code: 'IR',
    englishName: 'Inspection Request',
    arabicName: 'طلبات الفحص',
    children: [
      { id: 'IR_STR', parentId: 'IR', label: 'IR_STR', discipline: 'STR', searchAliases: ['IR_STR', 'IR STR', 'STRUCTURAL', 'انشائي'] },
      { id: 'IR_ARC', parentId: 'IR', label: 'IR_ARC / IR_ARCH', discipline: 'ARC', searchAliases: ['IR_ARC', 'IR_ARCH', 'ARCHITECTURAL', 'معماري'] },
      { id: 'IR_SUR', parentId: 'IR', label: 'IR_SUR / IR_SURVEY', discipline: 'SUR', searchAliases: ['IR_SUR', 'IR_SURVEY', 'IR_SURVY', 'مساحة'] },
      { id: 'IR_ELEC', parentId: 'IR', label: 'IR_ELEC', discipline: 'ELEC', searchAliases: ['IR_ELEC', 'IR_ELC', 'ELECTRICAL', 'كهرباء'] },
      { id: 'IR_MECH', parentId: 'IR', label: 'IR_MECH', discipline: 'MECH', searchAliases: ['IR_MECH', 'MECHANICAL', 'ميكانيكا'] }
    ]
  },
  {
    id: 'SD',
    code: 'SD',
    englishName: 'Shop Drawings',
    arabicName: 'الرسومات التنفيذية',
    children: [
      { id: 'SD', parentId: 'SD', label: 'SD', discipline: null, searchAliases: ['SD', 'SHOP DRAWING', 'عام'] },
      { id: 'SD_STR', parentId: 'SD', label: 'SD_STR', discipline: 'STR', searchAliases: ['SD_STR', 'STRUCTURAL', 'انشائي'] },
      { id: 'SD_ARC', parentId: 'SD', label: 'SD_ARC / SD_ARCH', discipline: 'ARC', searchAliases: ['SD_ARC', 'SD_ARCH', 'ARCHITECTURAL', 'معماري'] },
      { id: 'SD_SUR', parentId: 'SD', label: 'SD_SUR', discipline: 'SUR', searchAliases: ['SD_SUR', 'SD_SURVEY', 'SD_SURVY', 'مساحة'] },
      { id: 'SD_ELEC', parentId: 'SD', label: 'SD_ELEC', discipline: 'ELEC', searchAliases: ['SD_ELEC', 'SD_ELC', 'ELECTRICAL', 'كهرباء'] },
      { id: 'SD_MECH', parentId: 'SD', label: 'SD_MECH', discipline: 'MECH', searchAliases: ['SD_MECH', 'MECHANICAL', 'ميكانيكا'] }
    ]
  },
  {
    id: 'MS',
    code: 'MS',
    englishName: 'Material Submittal',
    arabicName: 'اعتماد المواد',
    children: [
      { id: 'MS', parentId: 'MS', label: 'MS', discipline: null, searchAliases: ['MS', 'MATERIAL SUBMITTAL', 'عام'] },
      { id: 'MS_STR', parentId: 'MS', label: 'MS_STR', discipline: 'STR', searchAliases: ['MS_STR', 'STRUCTURAL', 'انشائي'] },
      { id: 'MS_ARC', parentId: 'MS', label: 'MS_ARC / MS_ARCH', discipline: 'ARC', searchAliases: ['MS_ARC', 'MS_ARCH', 'ARCHITECTURAL', 'معماري'] },
      { id: 'MS_ELEC', parentId: 'MS', label: 'MS_ELEC', discipline: 'ELEC', searchAliases: ['MS_ELEC', 'MS_ELC', 'ELECTRICAL', 'كهرباء'] },
      { id: 'MS_MECH', parentId: 'MS', label: 'MS_MECH', discipline: 'MECH', searchAliases: ['MS_MECH', 'MECHANICAL', 'ميكانيكا'] }
    ]
  },
  {
    id: 'QS',
    code: 'QS',
    englishName: 'Quantity Survey',
    arabicName: 'حصر الكميات',
    children: [
      { id: 'QS_STR', parentId: 'QS', label: 'QS_STR', discipline: 'STR', searchAliases: ['QS_STR', 'STRUCTURAL', 'انشائي'] },
      { id: 'QS_ARC', parentId: 'QS', label: 'QS_ARC / QS_ARCH', discipline: 'ARC', searchAliases: ['QS_ARC', 'QS_ARCH', 'ARCHITECTURAL', 'معماري'] },
      { id: 'QS_SUR', parentId: 'QS', label: 'QS_SUR / QS_SURVEY', discipline: 'SUR', searchAliases: ['QS_SUR', 'QS_SURVEY', 'QS_SURVY', 'مساحة'] },
      { id: 'QS_ELEC', parentId: 'QS', label: 'QS_ELEC', discipline: 'ELEC', searchAliases: ['QS_ELEC', 'QS_ELC', 'ELECTRICAL', 'كهرباء'] },
      { id: 'QS_MECH', parentId: 'QS', label: 'QS_MECH', discipline: 'MECH', searchAliases: ['QS_MECH', 'MECHANICAL', 'ميكانيكا'] }
    ]
  },
  {
    id: 'DS',
    code: 'DS',
    englishName: 'Document/Drawing Submittal',
    arabicName: 'تقديمات المخططات والمستندات',
    children: [
      { id: 'DS', parentId: 'DS', label: 'DS', discipline: null, searchAliases: ['DS', 'DOCUMENT SUBMITTAL', 'DRAWING SUBMITTAL', 'عام'] },
      { id: 'DS_STR', parentId: 'DS', label: 'DS_STR', discipline: 'STR', searchAliases: ['DS_STR', 'STRUCTURAL', 'انشائي'] },
      { id: 'DS_ARC', parentId: 'DS', label: 'DS_ARC', discipline: 'ARC', searchAliases: ['DS_ARC', 'DS_ARCH', 'ARCHITECTURAL', 'معماري'] },
      { id: 'DS_SUR', parentId: 'DS', label: 'DS_SUR / DS_SURVEY', discipline: 'SUR', searchAliases: ['DS_SUR', 'DS_SURVEY', 'DS_SURVY', 'مساحة'] },
      { id: 'DS_ELEC', parentId: 'DS', label: 'DS_ELEC', discipline: 'ELEC', searchAliases: ['DS_ELEC', 'DS_ELC', 'ELECTRICAL', 'كهرباء'] },
      { id: 'DS_MECH', parentId: 'DS', label: 'DS_MECH', discipline: 'MECH', searchAliases: ['DS_MECH', 'MECHANICAL', 'ميكانيكا'] }
    ]
  },
  {
    id: 'MIR',
    code: 'MIR',
    englishName: 'Material Inspection Request',
    arabicName: 'فحص المواد',
    children: [
      { id: 'MIR', parentId: 'MIR', label: 'MIR', discipline: null, searchAliases: ['MIR', 'MATERIAL INSPECTION', 'عام'] },
      { id: 'MIR_STR', parentId: 'MIR', label: 'MIR_STR', discipline: 'STR', searchAliases: ['MIR_STR', 'STRUCTURAL', 'انشائي'] },
      { id: 'MIR_ARC', parentId: 'MIR', label: 'MIR_ARC', discipline: 'ARC', searchAliases: ['MIR_ARC', 'MIR_ARCH', 'ARCHITECTURAL', 'معماري'] },
      { id: 'MIR_ELEC', parentId: 'MIR', label: 'MIR_ELEC', discipline: 'ELEC', searchAliases: ['MIR_ELEC', 'MIR_ELC', 'ELECTRICAL', 'كهرباء'] },
      { id: 'MIR_MECH', parentId: 'MIR', label: 'MIR_MECH', discipline: 'MECH', searchAliases: ['MIR_MECH', 'MECHANICAL', 'ميكانيكا'] }
    ]
  },
  {
    id: 'RFI',
    code: 'RFI',
    englishName: 'Request for Information',
    arabicName: 'الاستفسارات الفنية',
    children: [
      { id: 'RFI', parentId: 'RFI', label: 'RFI', discipline: null, searchAliases: ['RFI', 'REQUEST FOR INFORMATION', 'عام'] },
      { id: 'RFI_STR', parentId: 'RFI', label: 'RFI_STR', discipline: 'STR', searchAliases: ['RFI_STR', 'STRUCTURAL', 'انشائي'] },
      { id: 'RFI_ARC', parentId: 'RFI', label: 'RFI_ARC / RFI_ARCH', discipline: 'ARC', searchAliases: ['RFI_ARC', 'RFI_ARCH', 'ARCHITECTURAL', 'معماري'] },
      { id: 'RFI_ELEC', parentId: 'RFI', label: 'RFI_ELEC', discipline: 'ELEC', searchAliases: ['RFI_ELEC', 'RFI_ELC', 'ELECTRICAL', 'كهرباء'] },
      { id: 'RFI_MECH', parentId: 'RFI', label: 'RFI_MECH', discipline: 'MECH', searchAliases: ['RFI_MECH', 'MECHANICAL', 'ميكانيكا'] }
    ]
  },
  {
    id: 'RFP',
    code: 'RFP',
    englishName: 'Request for Proposal',
    arabicName: 'طلبات العروض',
    children: [
      { id: 'RFP', parentId: 'RFP', label: 'RFP', discipline: null, searchAliases: ['RFP', 'REQUEST FOR PROPOSAL', 'عام'] },
      { id: 'RFP_STR', parentId: 'RFP', label: 'RFP_STR', discipline: 'STR', searchAliases: ['RFP_STR', 'STRUCTURAL', 'انشائي'] }
    ]
  },
  {
    id: 'NCR',
    code: 'NCR',
    englishName: 'Non-Conformance Report',
    arabicName: 'تقارير عدم المطابقة',
    children: [
      { id: 'NCR', parentId: 'NCR', label: 'NCR', discipline: null, searchAliases: ['NCR', 'NON CONFORMANCE', 'عام'] },
      { id: 'NCR_ARC', parentId: 'NCR', label: 'NCR_ARC', discipline: 'ARC', searchAliases: ['NCR_ARC', 'NCR_ARCH', 'ARCHITECTURAL', 'معماري'] }
    ]
  },
  {
    id: 'AS',
    code: 'AS',
    englishName: 'As-Built',
    arabicName: 'رسومات ما تم تنفيذه',
    children: [
      { id: 'AS_STR', parentId: 'AS', label: 'AS_STR', discipline: 'STR', searchAliases: ['AS_STR', 'AS BUILT STR', 'ASBUILT STR', 'انشائي'] },
      { id: 'AS_MECH', parentId: 'AS', label: 'AS_MECH', discipline: 'MECH', searchAliases: ['AS_MECH', 'AS BUILT MECH', 'ASBUILT MECH', 'ميكانيكا'] },
      { id: 'AS_ARC', parentId: 'AS', label: 'AS_ARC', discipline: 'ARC', searchAliases: ['AS_ARC', 'AS_ARCH', 'AS BUILT ARC', 'معماري'] },
      { id: 'AS_ELEC', parentId: 'AS', label: 'AS_ELEC', discipline: 'ELEC', searchAliases: ['AS_ELEC', 'AS_ELC', 'AS BUILT ELEC', 'كهرباء'] }
    ]
  }
] as const;

export const ALL_LOG_ITEM_FILTER_CHILD_IDS: readonly string[] = LOG_ITEM_FILTER_TREE.flatMap(
  (group) => group.children.map((c) => c.id)
);

const LOG_ITEM_CHILD_BY_ID = new Map<string, LogItemFilterChild>();
const LOG_ITEM_GROUP_BY_ID = new Map<string, LogItemFilterGroup>();
for (const group of LOG_ITEM_FILTER_TREE) {
  LOG_ITEM_GROUP_BY_ID.set(group.id, group);
  for (const child of group.children) {
    LOG_ITEM_CHILD_BY_ID.set(child.id, child);
  }
}

type CanonicalDiscipline = 'STR' | 'ARC' | 'SUR' | 'ELEC' | 'MECH';

function normalizeDisciplineToken(token: string): CanonicalDiscipline | null {
  switch (token) {
    case 'STR':
    case 'STRUCT':
    case 'STRUCTURAL':
      return 'STR';
    case 'ARC':
    case 'ARCH':
    case 'ARCHITECTURAL':
      return 'ARC';
    case 'SUR':
    case 'SURVEY':
    case 'SURVY':
    case 'SURVEYING':
      return 'SUR';
    case 'ELEC':
    case 'ELC':
    case 'ELECTRICAL':
      return 'ELEC';
    case 'MECH':
    case 'MECHANICAL':
      return 'MECH';
    default:
      return null;
  }
}

function normalizeParentPrefixToken(token: string): string | null {
  switch (token) {
    case 'MIR':
      return 'MIR';
    case 'RFI':
      return 'RFI';
    case 'RFP':
      return 'RFP';
    case 'NCR':
      return 'NCR';
    case 'IR':
    case 'WIR':
      return 'IR';
    case 'SD':
      return 'SD';
    case 'MS':
      return 'MS';
    case 'QS':
      return 'QS';
    case 'DS':
      return 'DS';
    case 'AS':
    case 'ASBUILT':
      return 'AS';
    default:
      return null;
  }
}

const COMPACT_PREFIX_DISCIPLINE_RE =
  /^(MIR|RFI|RFP|NCR|WIR|IR|SD|MS|QS|DS|ASBUILT|AS)(STRUCTURAL|STRUCT|STR|ARCHITECTURAL|ARCH|ARC|SURVEYING|SURVEY|SURVY|SUR|ELECTRICAL|ELEC|ELC|MECHANICAL|MECH)(?:$|[0-9])/;

const COMPACT_PREFIX_ONLY_RE = /^(MIR|RFI|RFP|NCR|WIR|IR|SD|MS|QS|DS|ASBUILT|AS)(?:LOG|LIST|SHEET|REGISTER)?[0-9]*$/;

export interface SheetItemClassification {
  parentId: string;
  itemId: string | null;
}

/**
 * Classifies an Excel sheet name into the hierarchical item filter tree,
 * unifying equivalent abbreviations (ARC/ARCH, SUR/SURVEY/SURVY, etc.)
 * and ignoring case, underscores, hyphens, and extra spaces.
 */
export function classifySheetToItemFilter(sheetName: string): SheetItemClassification | null {
  const upper = (sheetName || '').trim().toUpperCase();
  if (!upper) return null;

  const tokens = upper
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let parentId: string | null = null;
  let discipline: CanonicalDiscipline | null = null;

  // 1. Check multi-token form first (e.g. "IR_ARCH", "QS - SURVY", "AS BUILT MECH", "IR STR 2026")
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!parentId) {
      if (tok === 'AS' && tokens[i + 1] === 'BUILT') {
        parentId = 'AS';
        i += 1;
        continue;
      }
      const p = normalizeParentPrefixToken(tok);
      if (p) {
        parentId = p;
        continue;
      }
    }
    if (!discipline) {
      const d = normalizeDisciplineToken(tok);
      if (d) {
        discipline = d;
        continue;
      }
    }
  }

  // 2. Handle concatenated tokens without separators (e.g. "IRARCH", "QSSURVY", "SDSTR", "ASMECH")
  if (!parentId || !discipline) {
    for (const tok of tokens) {
      const compactMatch = tok.match(COMPACT_PREFIX_DISCIPLINE_RE);
      if (compactMatch) {
        const p = normalizeParentPrefixToken(compactMatch[1]);
        const d = normalizeDisciplineToken(compactMatch[2]);
        if (p && !parentId) parentId = p;
        if (d && !discipline) discipline = d;
        if (parentId && discipline) break;
      }
    }
  }

  if (!parentId) {
    const compactAll = upper.replace(/[^A-Z0-9]/g, '');
    const fullCompactMatch = compactAll.match(COMPACT_PREFIX_DISCIPLINE_RE);
    if (fullCompactMatch) {
      parentId = normalizeParentPrefixToken(fullCompactMatch[1]);
      discipline = normalizeDisciplineToken(fullCompactMatch[2]);
    } else {
      const prefixOnly = compactAll.match(COMPACT_PREFIX_ONLY_RE);
      if (prefixOnly) {
        parentId = normalizeParentPrefixToken(prefixOnly[1]);
      }
    }
  }

  if (!parentId) return null;

  if (discipline) {
    const candidateId = `${parentId}_${discipline}`;
    if (LOG_ITEM_CHILD_BY_ID.has(candidateId)) {
      return { parentId, itemId: candidateId };
    }
  }

  // If no matching discipline child exists, check if the parent has a base child (e.g. SD, MS, DS, MIR, RFI, RFP, NCR)
  if (LOG_ITEM_CHILD_BY_ID.has(parentId)) {
    return { parentId, itemId: parentId };
  }

  // Parent-only match (e.g. generic "IR" or "QS" or "AS" sheet without discipline suffix)
  return { parentId, itemId: null };
}

export function doesSheetMatchItemFilter(
  sheetName: string,
  selectedItemIds?: Set<string> | null
): boolean {
  if (!selectedItemIds || selectedItemIds.size === 0) return true;
  const classified = classifySheetToItemFilter(sheetName);
  if (!classified) return false;
  if (classified.itemId) {
    return selectedItemIds.has(classified.itemId);
  }
  // Undifferentiated parent sheet matches when all children of that parent are selected
  const group = LOG_ITEM_GROUP_BY_ID.get(classified.parentId);
  if (!group || group.children.length === 0) return false;
  return group.children.every((child) => selectedItemIds.has(child.id));
}

export interface LogItemFilterCounts {
  byParent: Record<string, number>;
  byChild: Record<string, number>;
}

/**
 * Computes matching record counts for every parent group and sub-item
 * across the currently included projects (respecting project scope / exclusions).
 */
export function computeLogItemFilterCounts(
  accessibleProjects: Project[],
  sharedLogs: SharedExcelLogFile[],
  excludedProjectIds: Set<string>
): LogItemFilterCounts {
  const byParent: Record<string, number> = {};
  const byChild: Record<string, number> = {};

  for (const group of LOG_ITEM_FILTER_TREE) {
    byParent[group.id] = 0;
    for (const child of group.children) {
      byChild[child.id] = 0;
    }
  }

  const latestByProject = new Map<string, SharedExcelLogFile>();
  for (const log of sharedLogs) {
    if (!log.projectId || excludedProjectIds.has(log.projectId)) continue;
    const prev = latestByProject.get(log.projectId);
    const prevTime = prev?.updatedAt || prev?.createdAt || '';
    const currTime = log.updatedAt || log.createdAt || '';
    if (!prev || currTime >= prevTime) {
      latestByProject.set(log.projectId, log);
    }
  }

  for (const project of accessibleProjects) {
    if (excludedProjectIds.has(project.id)) continue;
    const latestLog = latestByProject.get(project.id);
    if (!latestLog) continue;
    const summary = parseExcelLogAnalysisSummary(latestLog.analysisSummaryJson);
    if (!summary) continue;

    for (const sheet of summary.sheets) {
      if (sheet.totalRows <= 0) continue;
      const classified = classifySheetToItemFilter(sheet.sheetName);
      if (!classified) continue;
      byParent[classified.parentId] = (byParent[classified.parentId] || 0) + sheet.totalRows;
      if (classified.itemId) {
        byChild[classified.itemId] = (byChild[classified.itemId] || 0) + sheet.totalRows;
      }
    }
  }

  return { byParent, byChild };
}

export const STANDALONE_LOG_PROJECT_PREFIX = 'extlog_';

export function isStandaloneLogProjectId(projectId?: string | null): boolean {
  return Boolean(projectId && projectId.startsWith(STANDALONE_LOG_PROJECT_PREFIX));
}

export function createStandaloneLogProjectId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 7);
  return `${STANDALONE_LOG_PROJECT_PREFIX}${ts}_${rand}`;
}

export function buildStandaloneProjectsFromLogs(
  sharedLogs: SharedExcelLogFile[],
  existingProjectIds: Set<string>
): Project[] {
  const latestByProjectId = new Map<string, SharedExcelLogFile>();
  for (const log of sharedLogs) {
    if (!isStandaloneLogProjectId(log.projectId)) continue;
    if (existingProjectIds.has(log.projectId)) continue;
    const prev = latestByProjectId.get(log.projectId);
    const prevTime = prev?.updatedAt || prev?.createdAt || '';
    const currTime = log.updatedAt || log.createdAt || '';
    if (!prev || currTime >= prevTime) {
      latestByProjectId.set(log.projectId, log);
    }
  }

  return Array.from(latestByProjectId.values())
    .map((log) => ({
      id: log.projectId,
      name: (log.projectName || 'مشروع مستقل').trim(),
      code: (log.sourceLabel || '').trim(),
      status: 'active' as const,
      createdAt: log.createdAt || log.updatedAt || new Date().toISOString(),
      updatedAt: log.updatedAt || log.createdAt || new Date().toISOString()
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

export interface ExcelLogNavigationIntent {
  projectId: string;
  projectName?: string;
  isStandalone?: boolean;
  standaloneProject?: Project;
  /** Optional internal sheet name to open directly (e.g. from Bottlenecks Radar) */
  sheetName?: string;
  /** Optional row status filter ('REJECTED' covers both C and D) */
  statusFilter?: 'A' | 'B' | 'W' | 'C' | 'D' | 'H' | 'REJECTED';
  /** Optional hierarchical item filter child IDs carried over from Dashboard */
  itemFilterIds?: string[];
  /** Optional category code (e.g. 'IR', 'SD', 'MS', 'NCR') from Category cards */
  categoryCode?: string;
  /** Human-readable Arabic context label shown in the return banner */
  sourceLabel?: string;
  /** Monotonic tick so repeated navigations re-trigger cleanly */
  nonce: number;
}

export interface ProjectLogAnalyticsRow {
  project: Project;
  isStandalone: boolean;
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
    code: 'NCR',
    labelAr: 'تقارير عدم المطابقة (NCR)',
    shortLabelAr: 'عدم المطابقة',
    patterns: [/\bncr\b/i, /(?:^|[\s_\-.0-9])ncr(?:[\s_\-.0-9]|$)/i, /عدم\s*مطابق/]
  },
  {
    code: 'AS',
    labelAr: 'رسومات ما تم تنفيذه (As-Built)',
    shortLabelAr: 'As-Built',
    patterns: [
      /\bas[\s_-]*built\b/i,
      /(?:^|[\s_\-.0-9])as(?:[\s_\-.]+(?:str|mech|arc|arch|elec|elc))\b/i
    ]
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
  staleDaysThreshold = 7,
  selectedItemIds?: Set<string>
): ExcelLogsDashboardModel {
  const nowMs = Date.now();
  const hasItemFilter = Boolean(selectedItemIds && selectedItemIds.size > 0);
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
    const rawSummary = latestLog ? parseExcelLogAnalysisSummary(latestLog.analysisSummaryJson) : null;
    const updatedAtIso = latestLog ? latestLog.updatedAt || latestLog.createdAt || null : null;
    const daysSinceUpdate = computeDaysSinceIso(updatedAtIso, nowMs);
    const isStale = Boolean(latestLog && daysSinceUpdate !== null && daysSinceUpdate >= staleDaysThreshold);

    let summary: ExcelLogAnalysisSummary | null = rawSummary;
    let statusCounts: LogStatusCounts = rawSummary
      ? { ...rawSummary.statusCounts }
      : createEmptyStatusCounts();
    let sheetsCount = rawSummary?.sheetsCount ?? 0;
    let totalRows = rawSummary?.totalRows ?? 0;
    let totalRawRows = rawSummary?.totalRawRows ?? 0;
    let supersededRevisions = rawSummary?.totalSupersededRevisions ?? 0;
    let approvedCount = rawSummary ? rawSummary.approvedCount : 0;
    let pendingCount = rawSummary ? rawSummary.pendingCount : 0;
    let rejectedCount = rawSummary ? rawSummary.rejectedCount : 0;
    let holdCount = statusCounts.H;
    let otherCount = statusCounts.OTHER;
    let approvalRate =
      rawSummary && totalRows > 0
        ? Math.round((approvedCount / totalRows) * 100)
        : rawSummary?.approvalRate ?? 0;

    if (rawSummary && hasItemFilter) {
      const matchedSheets = rawSummary.sheets.filter((sheet) =>
        doesSheetMatchItemFilter(sheet.sheetName, selectedItemIds)
      );
      const nextStatus = createEmptyStatusCounts();
      let fTotalRows = 0;
      let fRawRows = 0;
      let fSuperseded = 0;
      let fApproved = 0;
      let fPending = 0;
      let fRejected = 0;
      let fOther = 0;

      for (const sheet of matchedSheets) {
        fTotalRows += sheet.totalRows;
        fRawRows += sheet.rawRows;
        fSuperseded += sheet.supersededRevisions;
        fApproved += sheet.approvedCount;
        fPending += sheet.pendingCount;
        fRejected += sheet.rejectedCount;
        fOther += sheet.statusCounts?.OTHER ?? sheet.otherCount ?? 0;
        nextStatus.A += sheet.statusCounts?.A ?? 0;
        nextStatus.B += sheet.statusCounts?.B ?? 0;
        nextStatus.W += sheet.statusCounts?.W ?? 0;
        nextStatus.C += sheet.statusCounts?.C ?? 0;
        nextStatus.D += sheet.statusCounts?.D ?? 0;
        nextStatus.H += sheet.statusCounts?.H ?? 0;
        nextStatus.OTHER += sheet.statusCounts?.OTHER ?? sheet.otherCount ?? 0;
      }

      const fRate = fTotalRows > 0 ? Math.round((fApproved / fTotalRows) * 100) : 0;
      statusCounts = nextStatus;
      sheetsCount = matchedSheets.length;
      totalRows = fTotalRows;
      totalRawRows = fRawRows;
      supersededRevisions = fSuperseded;
      approvedCount = fApproved;
      pendingCount = fPending;
      rejectedCount = fRejected;
      holdCount = nextStatus.H;
      otherCount = fOther;
      approvalRate = fRate;

      summary = {
        ...rawSummary,
        sheetsCount: matchedSheets.length,
        sheetNames: matchedSheets.map((s) => s.sheetName),
        totalRows: fTotalRows,
        totalRawRows: fRawRows,
        totalSupersededRevisions: fSuperseded,
        approvedCount: fApproved,
        pendingCount: fPending,
        rejectedCount: fRejected,
        otherCount: fOther,
        approvalRate: fRate,
        statusCounts: nextStatus,
        sheets: matchedSheets
      };
    }

    return {
      project,
      isStandalone: isStandaloneLogProjectId(project.id),
      latestLog,
      logsCount: projectLogs.length,
      summary,
      hasLog: Boolean(latestLog),
      hasSummary: Boolean(rawSummary),
      isExcluded: excludedProjectIds.has(project.id),
      updatedAtIso,
      daysSinceUpdate,
      isStale,
      sheetsCount,
      totalRows,
      totalRawRows,
      supersededRevisions,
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
      const coveredForScope = hasItemFilter
        ? Boolean(row.hasSummary && row.sheetsCount > 0 && row.totalRows > 0)
        : true;
      if (coveredForScope) {
        projectsWithLog += 1;
      }
      if (row.isStale) staleProjectsCount += 1;
      if (row.updatedAtIso && (!latestUpdateIso || row.updatedAtIso > latestUpdateIso)) {
        latestUpdateIso = row.updatedAtIso;
      }
      if (!row.hasSummary) {
        projectsMissingSummary += 1;
      }
    }

    if (row.hasSummary && row.summary) {
      if (!hasItemFilter || (row.sheetsCount > 0 && row.totalRows > 0)) {
        projectsWithSummary += 1;
      }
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
