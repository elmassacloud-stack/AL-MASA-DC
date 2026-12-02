import { SubmittalItem, SubmittalStatusCode } from '../types';

const VALID_STATUS_CODES: ReadonlySet<SubmittalStatusCode> = new Set(['W', 'A', 'B', 'C', 'D', 'H']);

/**
 * Parses tab-separated values copied from Excel / Google Sheets,
 * properly handling double-quoted cells that contain newlines or escaped quotes.
 */
export function parseTsvMatrix(rawText: string): string[][] {
  if (!rawText) return [];

  // Normalize CRLF and lone CR to LF
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"' && currentCell.length === 0) {
      inQuotes = true;
    } else if (ch === '\t') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  // Push trailing cell/row if non-empty
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }

  // Drop completely empty rows
  return rows.filter((cells) => cells.some((cell) => cell.length > 0));
}

function normalizeStatusCode(
  raw: string | undefined,
  defaultStatus: SubmittalStatusCode
): SubmittalStatusCode {
  if (!raw) return defaultStatus;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return defaultStatus;

  if (VALID_STATUS_CODES.has(cleaned as SubmittalStatusCode)) {
    return cleaned as SubmittalStatusCode;
  }

  // Support copied strings like "A - Approved", "W - قيد المراجعة", "H - Hold"
  const firstToken = cleaned.split(/[\s\-–—:]+/)[0];
  if (VALID_STATUS_CODES.has(firstToken as SubmittalStatusCode)) {
    return firstToken as SubmittalStatusCode;
  }

  if (cleaned.includes('HOLD') || cleaned.includes('معلق')) {
    return 'H';
  }

  return defaultStatus;
}

function normalizeRev(raw: string | undefined): number {
  if (!raw) return 0;
  const match = raw.trim().match(/\d+/);
  if (!match) return 0;
  const parsed = parseInt(match[0], 10);
  if (Number.isNaN(parsed) || parsed < 0) return 0;
  return Math.min(parsed, 99);
}

function isLikelyHeaderRow(cells: string[]): boolean {
  const joined = cells.join(' ').toLowerCase();
  const hasDescHeader =
    joined.includes('item description') ||
    joined.includes('description') ||
    joined.includes('البند');
  const hasSubmittalHeader =
    joined.includes('submittal') ||
    joined.includes('رقم التقديم');
  const hasRevOrStatus =
    /\brev\b/.test(joined) ||
    joined.includes('status') ||
    joined.includes('الموقف');

  return (hasDescHeader && hasSubmittalHeader) || (hasSubmittalHeader && hasRevOrStatus);
}

/**
 * Parses clipboard text copied from Excel into SubmittalItem rows.
 * Expected column order:
 *   [Item Description, Submittal No., REV, Status]
 * Also tolerates an optional leading serial-number column (`م`).
 */
export function parseExcelSubmittalRows(
  rawText: string,
  defaultStatus: SubmittalStatusCode,
  idPrefix: 'sub' | 'rec'
): SubmittalItem[] {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) return [];

  const dataRows = isLikelyHeaderRow(matrix[0]) ? matrix.slice(1) : matrix;
  const stamp = Date.now().toString(36);

  const items: SubmittalItem[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    let cells = dataRows[i];

    // If 5+ columns and first cell is a pure serial number (e.g. "1", "2"), skip it
    if (cells.length >= 5 && /^\d+$/.test(cells[0]) && cells[1].length > 0) {
      cells = cells.slice(1);
    }

    const itemDescription = (cells[0] || '').replace(/\s*\n\s*/g, ' ').trim();
    const submittalNumber = (cells[1] || '').replace(/\s*\n\s*/g, ' ').trim();
    const rev = normalizeRev(cells[2]);
    const status = normalizeStatusCode(cells[3], defaultStatus);

    if (!itemDescription && !submittalNumber) {
      continue;
    }

    items.push({
      id: `${idPrefix}-paste-${stamp}-${i}-${Math.random().toString(36).substring(2, 5)}`,
      rowNumber: items.length + 1,
      itemDescription,
      submittalNumber,
      rev,
      status
    });
  }

  return items;
}

export function isSubmittalRowEmpty(row: SubmittalItem): boolean {
  return !row.itemDescription.trim() && !row.submittalNumber.trim();
}
