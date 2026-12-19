import { ProjectArchiveFileItem } from '../services/r2Storage';
import { SubmittalStatusCode } from '../types';
import { ExtractedLogRow } from './driveLogParser';

export type ArchiveDirection = 'IN' | 'OUT';

export type IncomingExpectation = 'expected' | 'waiting' | 'other';

export interface RowR2MatchResult {
  code: string;
  normalizedCode: string;
  inFile: ProjectArchiveFileItem | null;
  outFile: ProjectArchiveFileItem | null;
  inTargetFolder: string;
  outTargetFolder: string;
}

const IGNORED_SYSTEM_FILE_NAMES = new Set([
  'desktop.ini',
  '.ds_store',
  'thumbs.db',
  'ehthumbs.db',
  'icon\r',
  '.localized'
]);

/**
 * Returns true for OS-generated junk/system files such as `desktop.ini`, `.DS_Store`, `Thumbs.db`.
 */
export function isIgnoredSystemFileName(fileName: string): boolean {
  const base = (fileName || '').trim().split('/').pop()?.toLowerCase() || '';
  if (!base) return true;
  if (IGNORED_SYSTEM_FILE_NAMES.has(base)) return true;
  if (base.startsWith('~$') || base.startsWith('._')) return true;
  return false;
}

/**
 * Returns true ONLY when the file resides inside a `01_LOG/.../INCOMING` (or legacy `1_LOG/.../INCOMING`)
 * folder path on Cloudflare R2. Also normalizes the common typo `INGOMING` to `INCOMING`.
 */
export function isIncomingLogFolder(folderPath?: string): boolean {
  const cleaned = (folderPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toUpperCase();
  if (!cleaned) return false;
  const segments = cleaned
    .split('/')
    .filter(Boolean)
    .map((seg) => (seg === 'INGOMING' ? 'INCOMING' : seg));
  return (segments[0] === '01_LOG' || segments[0] === '1_LOG') && segments.includes('INCOMING');
}

/**
 * Determines whether a log row is expected to have a PDF inside `INCOMING` based on its status code:
 * - `'expected'` for A / B / C / D (and R&R / revise / resubmit aliases)
 * - `'waiting'` for W (and empty/pending statuses not yet replied to)
 * - `'other'` for Hold (H) or unclassified statuses
 */
export function getRowIncomingExpectation(
  statusCode: SubmittalStatusCode | 'OTHER',
  statusRaw: string
): IncomingExpectation {
  const rawTrim = (statusRaw || '').trim();
  const rawUpper = rawTrim.toUpperCase();

  if (
    statusCode === 'A' ||
    statusCode === 'B' ||
    statusCode === 'C' ||
    statusCode === 'D'
  ) {
    return 'expected';
  }

  if (statusCode === 'OTHER' && /R\s*&?\s*R|REVISE|RESUBMIT/i.test(rawUpper)) {
    return 'expected';
  }

  if (
    statusCode === 'W' ||
    (statusCode === 'OTHER' && (!rawTrim || /PEND|OPEN|WAIT|UNDER/i.test(rawUpper)))
  ) {
    return 'waiting';
  }

  return 'other';
}

/**
 * Strips file extension and lower/upper-normalizes separators so
 * `IR_ARCH_0001-00.pdf`, `IR-ARCH-0001.pdf`, and `IR ARCH 0001` all compare reliably.
 */
function stripExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 && idx < name.length - 1 ? name.slice(idx + 1).toLowerCase() : '';
}

/**
 * Normalizes a document code into an uppercase alphanumeric-only key for strict core comparison,
 * and also produces a dashed token representation (e.g. `SD-STR-0009`).
 */
export function normalizeCodeForMatching(rawCode: string): {
  compact: string;
  dashed: string;
  baseCompact: string;
  baseDashed: string;
  revDigits: string | null;
} {
  const trimmed = (rawCode || '').trim().toUpperCase();
  if (!trimmed) {
    return { compact: '', dashed: '', baseCompact: '', baseDashed: '', revDigits: null };
  }

  const dashed = trimmed
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  // Detect optional trailing revision like -00, -R01, -REV02
  let baseDashed = dashed;
  let revDigits: string | null = null;
  const revMatch = dashed.match(/^(.*?)-(?:REV|R)?(\d{1,2})$/);
  if (revMatch && revMatch[1] && /\d/.test(revMatch[1])) {
    baseDashed = revMatch[1];
    revDigits = revMatch[2];
  }

  return {
    compact: dashed.replace(/-/g, ''),
    dashed,
    baseCompact: baseDashed.replace(/-/g, ''),
    baseDashed,
    revDigits
  };
}

/**
 * Extracts a zero-padded/unpadded numeric-tolerant signature from a code like `IR_ARCH_0001` -> `IR|ARCH|1`.
 * Helps match `IR_ARCH_0001` even if someone named a file `IR_ARCH_001-00.pdf` or `IR-ARCH-0001-00.pdf`.
 */
function buildNumericTolerantKey(dashedCode: string): string {
  if (!dashedCode) return '';
  return dashedCode
    .split('-')
    .filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? String(parseInt(part, 10)) : part))
    .join('|');
}

export interface IndexedArchivePdf {
  file: ProjectArchiveFileItem;
  isPdf: boolean;
  direction: ArchiveDirection;
  stemDashed: string;
  stemCompact: string;
  baseDashed: string;
  baseCompact: string;
  tolerantBaseKey: string;
  revNum: number | null;
  lastModifiedMs: number;
}

/**
 * Pre-indexes ONLY non-system R2 archive files inside `1_LOG/.../INCOMING`
 * for fast matching against hundreds of log rows.
 */
export function indexArchiveFilesForLogMatching(
  files: ProjectArchiveFileItem[]
): IndexedArchivePdf[] {
  return files
    .filter(
      (f) =>
        Boolean(f && f.fileName) &&
        !isIgnoredSystemFileName(f.fileName) &&
        isIncomingLogFolder(f.folderPath)
    )
    .map((file) => {
      const ext = getExtension(file.fileName);
      const isPdf = ext === 'pdf';
      const stem = stripExtension(file.fileName);
      const norm = normalizeCodeForMatching(stem);
      const revNum = norm.revDigits !== null ? parseInt(norm.revDigits, 10) : null;

      return {
        file,
        isPdf,
        direction: 'IN' as ArchiveDirection,
        stemDashed: norm.dashed,
        stemCompact: norm.compact,
        baseDashed: norm.baseDashed,
        baseCompact: norm.baseCompact,
        tolerantBaseKey: buildNumericTolerantKey(norm.baseDashed),
        revNum: Number.isFinite(revNum) ? revNum : null,
        lastModifiedMs: Date.parse(file.lastModified || '') || 0
      };
    });
}

/**
 * Scores how closely an indexed R2 file matches a given log row code & revision.
 * Higher score wins; 0 means no match.
 */
function scoreFileMatch(
  candidate: IndexedArchivePdf,
  rowNorm: ReturnType<typeof normalizeCodeForMatching>,
  rowTolerantBase: string,
  rowRevNumber: number
): number {
  if (!rowNorm.compact) return 0;

  let baseScore = 0;

  // 1. Exact full code match (including revision if present in both)
  if (candidate.stemCompact === rowNorm.compact) {
    baseScore = 100;
  } else if (
    rowNorm.baseCompact &&
    (candidate.baseCompact === rowNorm.baseCompact || candidate.stemCompact === rowNorm.baseCompact)
  ) {
    // 2. Exact base code match (e.g. row `IR_ARCH_0001` vs file `IR_ARCH_0001-00.pdf`)
    baseScore = 92;
  } else if (
    rowTolerantBase &&
    rowTolerantBase.includes('|') &&
    candidate.tolerantBaseKey === rowTolerantBase
  ) {
    // 3. Same tokens with slightly different zero-padding (e.g. 001 vs 0001)
    baseScore = 84;
  } else if (
    rowNorm.baseDashed.length >= 6 &&
    (candidate.stemDashed.startsWith(`${rowNorm.baseDashed}-`) ||
      candidate.stemDashed.includes(`-${rowNorm.baseDashed}-`) ||
      candidate.stemDashed.endsWith(`-${rowNorm.baseDashed}`))
  ) {
    // 4. Contained clean token boundary match (e.g. `PROJ-SD-STR-0009-00.pdf` vs `SD_STR_0009`)
    baseScore = 76;
  } else if (
    rowNorm.compact.length >= 6 &&
    candidate.stemCompact.includes(rowNorm.baseCompact || rowNorm.compact)
  ) {
    // 5. Substring compact match for prefixes/suffixes like `_SIGNED` or `_REV00`
    baseScore = 68;
  }

  if (baseScore === 0) return 0;

  // Prefer PDF files strongly (as requested: PDF matching the same code)
  if (candidate.isPdf) {
    baseScore += 25;
  }

  // Prefer files inside `01_LOG/` (or legacy `1_LOG/`)
  const folderUpper = (candidate.file.folderPath || '').toUpperCase();
  if (folderUpper.startsWith('01_LOG')) {
    baseScore += 10;
  } else if (folderUpper.startsWith('1_LOG')) {
    baseScore += 8;
  }

  // Bonus if revision matches row's revNumber
  if (candidate.revNum !== null && candidate.revNum === rowRevNumber) {
    baseScore += 10;
  }

  return baseScore;
}

/**
 * Resolves the recommended R2 archive folder inside the standard `01_LOG/...` hierarchy
 * for a given log row and direction.
 */
export function resolveTargetArchiveFolder(
  row: ExtractedLogRow,
  sheetName: string,
  direction: ArchiveDirection
): string {
  const codeUpper = (row.submittalNumber || row.lastCode || row.baseCode || '').toUpperCase();
  const sheetUpper = (sheetName || '').toUpperCase();
  const discUpper = (row.discipline || '').toUpperCase();
  const docTypeUpper = (row.docType || '').toUpperCase();
  const combined = `${codeUpper} ${sheetUpper} ${discUpper} ${docTypeUpper}`;
  const dirFolder = direction === 'OUT' ? 'OUTGOING' : 'INCOMING';

  const hasToken = (text: string, pattern: RegExp) => pattern.test(text);

  // Detect discipline (STR, ARC, SURVEY/SUR, or common custom disciplines)
  const isSurvey =
    hasToken(combined, /(?:^|[^A-Z])(SURVEY|SUR)(?:[^A-Z]|$)/) ||
    combined.includes('مساح');
  const isArc =
    hasToken(combined, /(?:^|[^A-Z])(ARCH|ARC|ARCHITECTURAL)(?:[^A-Z]|$)/) ||
    combined.includes('معمار');
  const isMep = hasToken(combined, /(?:^|[^A-Z])(MEP)(?:[^A-Z]|$)/);
  const isElec = hasToken(combined, /(?:^|[^A-Z])(ELEC|ELECTRICAL)(?:[^A-Z]|$)/);
  const isMech = hasToken(combined, /(?:^|[^A-Z])(MECH|MECHANICAL|HVAC)(?:[^A-Z]|$)/);

  const pickDisc = (defaultDisc: string, allowSurvey: 'SURVEY' | 'SUR' | false): string => {
    if (allowSurvey && isSurvey) return allowSurvey;
    if (isArc) return 'ARC';
    if (isMep) return 'MEP';
    if (isElec) return 'ELEC';
    if (isMech) return 'MECH';
    return defaultDisc;
  };

  // Match exact standard category under 01_LOG
  if (hasToken(codeUpper, /(?:^|[^A-Z])(MIR)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(MIR)(?:[^A-Z]|$)/)) {
    return `01_LOG/07-MIR/${pickDisc('STR', false)}/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(W?IR)(?:[^A-Z]|$)/) || docTypeUpper === 'IR' || hasToken(sheetUpper, /(?:^|[^A-Z])(W?IR|INSPECTION)(?:[^A-Z]|$)/)) {
    return `01_LOG/02-IR/${pickDisc('STR', 'SURVEY')}/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(CPR)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(CPR)(?:[^A-Z]|$)/)) {
    return `01_LOG/03-CPR/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(RFI)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(RFI)(?:[^A-Z]|$)/)) {
    return `01_LOG/10-RFI/${pickDisc('STR', false)}/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(QS)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(QS)(?:[^A-Z]|$)/)) {
    return `01_LOG/09-QS/${pickDisc('STR', 'SUR')}/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(MOS)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(MOS)(?:[^A-Z]|$)/)) {
    return `01_LOG/08-MOS/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(MS)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(MS)(?:[^A-Z]|$)/)) {
    return `01_LOG/06-MS/${pickDisc('STR', false)}/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(DS)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(DS)(?:[^A-Z]|$)/)) {
    return isArc ? `01_LOG/04-DS/ARC/${dirFolder}` : `01_LOG/04-DS/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(TS)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(TS)(?:[^A-Z]|$)/)) {
    return `01_LOG/05-TS/${dirFolder}`;
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(SWI)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(SWI)(?:[^A-Z]|$)/)) {
    return '01_LOG/12-SWI/INCOMING';
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(RFP)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(RFP)(?:[^A-Z]|$)/)) {
    return '01_LOG/11-RFP';
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(MOM)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(MOM)(?:[^A-Z]|$)/)) {
    return '01_LOG/15-MOM';
  }
  if (hasToken(codeUpper, /(?:^|[^A-Z])(SD|SHOP)(?:[^A-Z]|$)/) || hasToken(sheetUpper, /(?:^|[^A-Z])(SD|SHOP)(?:[^A-Z]|$)/)) {
    return `01_LOG/01-SD/${pickDisc('STR', false)}/${dirFolder}`;
  }

  return `01_LOG/01-SD/${pickDisc('STR', false)}/${dirFolder}`;
}

/**
 * Matches a single ExtractedLogRow strictly to its best `INCOMING` PDF under `1_LOG/.../INCOMING`.
 * (`OUTGOING` matching is disabled in the current phase.)
 */
export function matchLogRowToR2Files(
  row: ExtractedLogRow,
  sheetName: string,
  indexedFiles: IndexedArchivePdf[]
): RowR2MatchResult {
  const rawCode = (row.submittalNumber || row.lastCode || row.baseCode || '').trim();
  const rowNorm = normalizeCodeForMatching(rawCode);
  const rowTolerantBase = buildNumericTolerantKey(rowNorm.baseDashed);

  let bestIn: { item: IndexedArchivePdf; score: number } | null = null;

  if (rowNorm.compact) {
    for (const candidate of indexedFiles) {
      if (
        !candidate.file?.fileName ||
        isIgnoredSystemFileName(candidate.file.fileName) ||
        !isIncomingLogFolder(candidate.file.folderPath)
      ) {
        continue;
      }

      const score = scoreFileMatch(candidate, rowNorm, rowTolerantBase, row.revNumber || 0);
      if (score <= 0) continue;

      if (
        !bestIn ||
        score > bestIn.score ||
        (score === bestIn.score &&
          ((candidate.revNum ?? -1) > (bestIn.item.revNum ?? -1) ||
            candidate.lastModifiedMs > bestIn.item.lastModifiedMs))
      ) {
        bestIn = { item: candidate, score };
      }
    }
  }

  return {
    code: rawCode,
    normalizedCode: rowNorm.baseDashed || rowNorm.dashed,
    inFile: bestIn ? bestIn.item.file : null,
    outFile: null,
    inTargetFolder: resolveTargetArchiveFolder(row, sheetName, 'IN'),
    outTargetFolder: resolveTargetArchiveFolder(row, sheetName, 'OUT')
  };
}

/**
 * Shared helper for matching a sheet summary row (using its latest code / latest row)
 * to its best `INCOMING` PDF on Cloudflare R2 using the exact same matching & normalization
 * logic as `matchLogRowToR2Files` in "أرشيف المشروع".
 */
export function matchSheetSummaryToR2Incoming(
  sheetName: string,
  lastCode: string,
  rows: ExtractedLogRow[],
  indexedFiles: IndexedArchivePdf[]
): { match: RowR2MatchResult; referenceRow: ExtractedLogRow } {
  const cleanLastCode = (lastCode || '').trim();
  const normalizedTarget = normalizeCodeForMatching(cleanLastCode).baseCompact;

  const matchedRow =
    (cleanLastCode &&
      rows.find(
        (r) =>
          normalizeCodeForMatching(r.submittalNumber || r.lastCode || r.baseCode || '')
            .baseCompact === normalizedTarget
      )) ||
    rows[rows.length - 1] || {
      rowIndex: 0,
      submittalNumber: cleanLastCode,
      lastCode: cleanLastCode,
      baseCode: cleanLastCode,
      revNumber: 0,
      isLatestRevision: true,
      revisionHistoryCount: 1,
      docType: 'OTHER' as const,
      docTypeRaw: '',
      description: '',
      discipline: '',
      rev: '00',
      statusCode: 'OTHER' as const,
      statusRaw: '',
      submissionDate: '',
      replyDate: '',
      location: '',
      remarks: '',
      rawCells: {}
    };

  const match = matchLogRowToR2Files(matchedRow, sheetName, indexedFiles);
  return { match, referenceRow: matchedRow };
}

/**
 * Builds a clean PDF filename automatically linked to the row's code when uploading from the Smart Log Table.
 * If the selected filename already contains the row's normalized code, keeps its cleaned name;
 * otherwise prefixes/names it as `{CODE}-{REV}.pdf` (e.g. `IR_ARCH_0001-00.pdf` or `SD_STR_0009-00.pdf`).
 */
export function buildLinkedPdfFileName(
  originalFileName: string,
  row: ExtractedLogRow
): string {
  const rawCode = (row.submittalNumber || row.lastCode || row.baseCode || '').trim();
  const ext = getExtension(originalFileName) || 'pdf';
  if (!rawCode) {
    return originalFileName;
  }

  const rowNorm = normalizeCodeForMatching(rawCode);
  const fileNorm = normalizeCodeForMatching(stripExtension(originalFileName));

  // If the user's file already contains the code, keep their original name as-is
  if (
    rowNorm.baseCompact &&
    (fileNorm.compact.includes(rowNorm.baseCompact) ||
      fileNorm.baseCompact === rowNorm.baseCompact)
  ) {
    return originalFileName;
  }

  const safeCode = rawCode
    .replace(/[/\\:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  const hasRevAlready = /[-_](?:REV|R)?\d{1,2}$/i.test(safeCode);
  const revDigits =
    row.rev && /\d/.test(row.rev)
      ? String(parseInt(row.rev.replace(/[^\d]/g, ''), 10) || 0).padStart(2, '0')
      : String(row.revNumber || 0).padStart(2, '0');

  return hasRevAlready ? `${safeCode}.${ext}` : `${safeCode}-${revDigits}.${ext}`;
}
