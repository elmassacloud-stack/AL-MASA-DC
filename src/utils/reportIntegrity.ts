import { DailyReport, SubmittalItem, SubmittalStatusCode } from '../types';
import { DEFAULT_STALLED_DAYS_THRESHOLD } from '../config';
import { normalizeSubmittalNumberKey } from './submittalTracking';
import { loadAllStoredExcelFiles } from './excelLogsStorage';
import { analyzeWorkbook, parseDriveExcelWorkbook } from './driveLogParser';
import { dataService } from '../services/dataService';

export type ReportWorkSection = 'submitted' | 'received';

export interface DuplicateSubmittalConflict {
  section: ReportWorkSection;
  rowIndex: number;
  submittalNumber: string;
  normalizedKey: string;
  rev: number;
  source: 'same_report' | 'previous_report';
  existingReportId?: string;
  existingReportDate?: string;
}

export interface PendingAgeInfo {
  isPending: boolean;
  daysElapsed: number;
  isOverdue: boolean;
}

export interface ExcelLogIndexedItem {
  code: string;
  normalizedKey: string;
  sheetName: string;
  rev: number;
  description: string;
  statusCode: string;
  submissionDate: string;
  isExactCodeMatch: boolean;
}

export interface ProjectExcelLogIndex {
  projectId: string;
  fileName: string;
  sheetsCount: number;
  source: 'workbook' | 'summary';
  itemsByKey: Map<string, ExcelLogIndexedItem>;
  lastCodesByKey: Map<string, ExcelLogIndexedItem>;
}

const excelLogIndexCache = new Map<string, { signature: string; index: ProjectExcelLogIndex }>();

function parseLocalDateStart(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((dateStr || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  return new Date(year, month - 1, day);
}

/**
 * Computes elapsed calendar days for Waiting (W) submittals and flags those
 * meeting or exceeding the stalled threshold (default: 7 days).
 */
export function getPendingSubmittalAgeInfo(
  reportDate: string,
  status: SubmittalStatusCode,
  thresholdDays: number = DEFAULT_STALLED_DAYS_THRESHOLD
): PendingAgeInfo {
  if (status !== 'W') {
    return { isPending: false, daysElapsed: 0, isOverdue: false };
  }
  const parsed = parseLocalDateStart(reportDate);
  if (!parsed) {
    return { isPending: true, daysElapsed: 0, isOverdue: false };
  }
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffMs = todayStart.getTime() - parsed.getTime();
  const daysElapsed = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
  return {
    isPending: true,
    daysElapsed,
    isOverdue: daysElapsed >= thresholdDays
  };
}

/**
 * Detects strict duplicate `(submittalNumber, rev)` entries within the same report section
 * AND against previous reports of the same project.
 * Note: Submitting `CODE REV 0` in `submittedWorks` and receiving `CODE REV 0` in `receivedWorks`
 * is a normal DC workflow cycle and is NOT treated as a duplicate.
 */
export function findDuplicateSubmittalConflicts(params: {
  projectId: string;
  submittedWorks: SubmittalItem[];
  receivedWorks: SubmittalItem[];
  existingReports: DailyReport[];
  excludeReportId?: string;
}): DuplicateSubmittalConflict[] {
  const { projectId, submittedWorks, receivedWorks, existingReports, excludeReportId } = params;
  if (!projectId) return [];

  const conflicts: DuplicateSubmittalConflict[] = [];

  // Index existing reports for the same project by `${section}|${normalizedKey}|${rev}`
  const existingMap = new Map<string, { reportId: string; reportDate: string }>();
  for (const rep of existingReports) {
    if (rep.projectId !== projectId) continue;
    if (excludeReportId && rep.id === excludeReportId) continue;

    for (const item of rep.submittedWorks || []) {
      const key = normalizeSubmittalNumberKey(item.submittalNumber);
      if (!key) continue;
      const rev = Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0;
      const composite = `submitted|${key}|${rev}`;
      const existing = existingMap.get(composite);
      if (!existing || (rep.reportDate || '') > existing.reportDate) {
        existingMap.set(composite, { reportId: rep.id, reportDate: rep.reportDate });
      }
    }

    for (const item of rep.receivedWorks || []) {
      const key = normalizeSubmittalNumberKey(item.submittalNumber);
      if (!key) continue;
      const rev = Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0;
      const composite = `received|${key}|${rev}`;
      const existing = existingMap.get(composite);
      if (!existing || (rep.reportDate || '') > existing.reportDate) {
        existingMap.set(composite, { reportId: rep.id, reportDate: rep.reportDate });
      }
    }
  }

  const checkSection = (section: ReportWorkSection, rows: SubmittalItem[]) => {
    const seenInSection = new Map<string, number>();

    rows.forEach((row, rowIndex) => {
      const rawCode = (row.submittalNumber || '').trim();
      if (!rawCode) return;
      const normalizedKey = normalizeSubmittalNumberKey(rawCode);
      if (!normalizedKey) return;
      const rev = Number.isFinite(Number(row.rev)) ? Number(row.rev) : 0;
      const sectionKey = `${normalizedKey}|${rev}`;

      if (seenInSection.has(sectionKey)) {
        conflicts.push({
          section,
          rowIndex,
          submittalNumber: rawCode,
          normalizedKey,
          rev,
          source: 'same_report'
        });
        return;
      }
      seenInSection.set(sectionKey, rowIndex);

      const prevMatch = existingMap.get(`${section}|${normalizedKey}|${rev}`);
      if (prevMatch) {
        conflicts.push({
          section,
          rowIndex,
          submittalNumber: rawCode,
          normalizedKey,
          rev,
          source: 'previous_report',
          existingReportId: prevMatch.reportId,
          existingReportDate: prevMatch.reportDate
        });
      }
    });
  };

  checkSection('submitted', submittedWorks);
  checkSection('received', receivedWorks);

  return conflicts;
}

/**
 * Finds the best Excel Log entry matching a submittal number (by normalized exact key).
 */
export function matchSubmittalInExcelLogIndex(
  index: ProjectExcelLogIndex | null | undefined,
  submittalNumber: string
): ExcelLogIndexedItem | null {
  if (!index) return null;
  const key = normalizeSubmittalNumberKey(submittalNumber);
  if (!key) return null;
  return index.itemsByKey.get(key) || index.lastCodesByKey.get(key) || null;
}

/**
 * Builds a lightweight Excel Log lookup index for a given project from the locally cached
 * IndexedDB workbook (instant full-row matching), falling back to the cloud `analysisSummaryJson`
 * when no workbook buffer is cached on this device yet.
 */
export async function loadProjectExcelLogIndex(
  projectId: string
): Promise<ProjectExcelLogIndex | null> {
  if (!projectId) return null;

  try {
    const storedFiles = await loadAllStoredExcelFiles();
    const projectFiles = storedFiles
      .filter((f) => f.projectId === projectId)
      .sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));

    if (projectFiles.length > 0) {
      const latest = projectFiles[0];
      const signature = `wb:${latest.id}:${latest.savedAtMs || 0}:${latest.fileSize || 0}`;
      const cached = excelLogIndexCache.get(projectId);
      if (cached && cached.signature === signature) {
        return cached.index;
      }

      if (latest.buffer && latest.buffer.byteLength > 0) {
        const workbook = await parseDriveExcelWorkbook(latest.buffer, latest.fileName);
        const analysis = analyzeWorkbook(
          workbook,
          latest.sheetOverrides || {},
          latest.excludedSheetIndices || []
        );

        const itemsByKey = new Map<string, ExcelLogIndexedItem>();
        const lastCodesByKey = new Map<string, ExcelLogIndexedItem>();

        for (const sheet of analysis.sheets) {
          for (const row of sheet.rows) {
            const candidateCodes = [row.submittalNumber, row.lastCode, row.baseCode].filter(
              (c): c is string => Boolean(c && c.trim())
            );
            for (const raw of candidateCodes) {
              const key = normalizeSubmittalNumberKey(raw);
              if (!key) continue;
              const existing = itemsByKey.get(key);
              const nextRev = Number.isFinite(Number(row.revNumber)) ? Number(row.revNumber) : 0;
              if (!existing || nextRev >= existing.rev) {
                itemsByKey.set(key, {
                  code: raw.trim(),
                  normalizedKey: key,
                  sheetName: sheet.sheetName,
                  rev: nextRev,
                  description: (row.description || '').trim(),
                  statusCode: String(row.statusCode || row.statusRaw || '').trim(),
                  submissionDate: (row.submissionDate || '').trim(),
                  isExactCodeMatch: true
                });
              }
            }
          }

          if (sheet.lastCode) {
            const lastKey = normalizeSubmittalNumberKey(sheet.lastCode);
            if (lastKey) {
              lastCodesByKey.set(lastKey, {
                code: sheet.lastCode.trim(),
                normalizedKey: lastKey,
                sheetName: sheet.sheetName,
                rev: 0,
                description: '',
                statusCode: '',
                submissionDate: sheet.latestSubmissionDate || '',
                isExactCodeMatch: true
              });
            }
          }
        }

        const index: ProjectExcelLogIndex = {
          projectId,
          fileName: latest.fileName,
          sheetsCount: analysis.totals.sheetsCount,
          source: 'workbook',
          itemsByKey,
          lastCodesByKey
        };
        excelLogIndexCache.set(projectId, { signature, index });
        return index;
      }
    }
  } catch {
    // Fall back to cloud summary below if local workbook parsing fails
  }

  // Fallback: cloud-synced analysisSummaryJson
  try {
    const cloudLogs = dataService
      .getSharedExcelLogs()
      .filter((f) => f.projectId === projectId && f.analysisSummaryJson);
    if (cloudLogs.length === 0) return null;

    cloudLogs.sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
    const latest = cloudLogs[0];
    const signature = `sum:${latest.id}:${latest.updatedAt || latest.createdAt || ''}`;
    const cached = excelLogIndexCache.get(projectId);
    if (cached && cached.signature === signature) {
      return cached.index;
    }

    const parsed = JSON.parse(latest.analysisSummaryJson || '{}') as {
      sheetsCount?: number;
      sheets?: Array<{ sheetName?: string; lastCode?: string; latestSubmissionDate?: string }>;
    };
    const sheets = Array.isArray(parsed.sheets) ? parsed.sheets : [];
    const lastCodesByKey = new Map<string, ExcelLogIndexedItem>();

    for (const s of sheets) {
      const code = (s.lastCode || '').trim();
      if (!code) continue;
      const key = normalizeSubmittalNumberKey(code);
      if (!key) continue;
      lastCodesByKey.set(key, {
        code,
        normalizedKey: key,
        sheetName: (s.sheetName || '').trim(),
        rev: 0,
        description: '',
        statusCode: '',
        submissionDate: (s.latestSubmissionDate || '').trim(),
        isExactCodeMatch: true
      });
    }

    const index: ProjectExcelLogIndex = {
      projectId,
      fileName: latest.fileName,
      sheetsCount: typeof parsed.sheetsCount === 'number' ? parsed.sheetsCount : sheets.length,
      source: 'summary',
      itemsByKey: new Map(),
      lastCodesByKey
    };
    excelLogIndexCache.set(projectId, { signature, index });
    return index;
  } catch {
    return null;
  }
}

/**
 * Computes a YYYY-MM-DD deadline string `daysFromToday` days in the future (local time).
 */
export function getFutureDateIso(daysFromToday: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
