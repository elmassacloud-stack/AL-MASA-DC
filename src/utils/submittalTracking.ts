import { SubmittalStatusCode } from '../types';

export type SubmittalSourceType = 'submitted' | 'received';

export interface SubmittalComparableEntry {
  rev: number;
  status: SubmittalStatusCode;
  sourceType: SubmittalSourceType;
  reportDate: string;
  timestamp?: string;
}

/**
 * Normalize submittal numbers for reliable cross-report matching.
 * Strips invisible Unicode/Bidi characters (common when pasting from Excel/WhatsApp),
 * trims stray spaces around separators, and unifies '-' and '_' within the grouping key.
 */
export function normalizeSubmittalNumberKey(raw: string): string {
  return (raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .trim()
    .toUpperCase()
    .replace(/\s*([-_/\\])\s*/g, '$1')
    .replace(/[-_]+/g, '_')
    .replace(/\s+/g, ' ');
}

/**
 * Decision-stage rank within the SAME revision (REV).
 * In Document Control, once a specific REV has received a consultant code (A/B/C/D or H),
 * a Waiting (W) submission for that same REV must never override the received code —
 * regardless of whether the submission was backfilled with an older, same, or newer report date.
 * A submittal only returns to Waiting (W) when a NEW, higher REV is submitted.
 */
export function getSubmittalDecisionRank(
  status: SubmittalStatusCode,
  sourceType: SubmittalSourceType
): number {
  const normalized = String(status || 'W').trim().toUpperCase();
  if (normalized === 'A' || normalized === 'B' || normalized === 'C' || normalized === 'D') return 3;
  if (normalized === 'H') return 2;
  if (sourceType === 'received') return 1;
  return 0;
}

/**
 * Comparator to determine which entry represents the authoritative CURRENT status
 * of a submittal (descending: negative means `a` supersedes `b`).
 *
 * Priority order:
 * 1. Highest REV (e.g., REV 1 always supersedes REV 0)
 * 2. Within the same REV: consultant decision code (A/B/C/D > H > received > submitted W)
 * 3. Within the same REV & decision tier: latest reportDate
 * 4. Tie-breaker: received over submitted, then latest timestamp
 */
export function compareSubmittalCurrentStatus(
  a: SubmittalComparableEntry,
  b: SubmittalComparableEntry
): number {
  const revA = Number.isFinite(Number(a.rev)) ? Number(a.rev) : 0;
  const revB = Number.isFinite(Number(b.rev)) ? Number(b.rev) : 0;
  if (revB !== revA) return revB - revA;

  const rankA = getSubmittalDecisionRank(a.status, a.sourceType);
  const rankB = getSubmittalDecisionRank(b.status, b.sourceType);
  if (rankB !== rankA) return rankB - rankA;

  const dateCmp = (b.reportDate || '').localeCompare(a.reportDate || '');
  if (dateCmp !== 0) return dateCmp;

  const srcA = a.sourceType === 'received' ? 1 : 0;
  const srcB = b.sourceType === 'received' ? 1 : 0;
  if (srcB !== srcA) return srcB - srcA;

  return (b.timestamp || '').localeCompare(a.timestamp || '');
}

/**
 * Chronological comparator for displaying a submittal's history timeline (newest first).
 * On the same reportDate, shows higher REV first and received decisions above submitted entries.
 */
export function compareSubmittalTimeline(
  a: SubmittalComparableEntry,
  b: SubmittalComparableEntry
): number {
  const dateCmp = (b.reportDate || '').localeCompare(a.reportDate || '');
  if (dateCmp !== 0) return dateCmp;

  const revA = Number.isFinite(Number(a.rev)) ? Number(a.rev) : 0;
  const revB = Number.isFinite(Number(b.rev)) ? Number(b.rev) : 0;
  if (revB !== revA) return revB - revA;

  const rankA = getSubmittalDecisionRank(a.status, a.sourceType);
  const rankB = getSubmittalDecisionRank(b.status, b.sourceType);
  if (rankB !== rankA) return rankB - rankA;

  const srcA = a.sourceType === 'received' ? 1 : 0;
  const srcB = b.sourceType === 'received' ? 1 : 0;
  if (srcB !== srcA) return srcB - srcA;

  return (b.timestamp || '').localeCompare(a.timestamp || '');
}
