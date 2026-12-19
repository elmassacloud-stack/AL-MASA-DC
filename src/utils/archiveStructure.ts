/**
 * Standard Project Folder Structure for Cloudflare R2 Project Archive (`dc/projects/{projectCode}/...`).
 * Purely programmatic — requires zero placeholder files in Firestore or R2.
 */

export const ARCHIVE_LEVEL_1_FOLDERS: readonly string[] = [
  '00_SENT',
  '01_LOG',
  '02_CONCRETE TEST',
  '03_STORE',
  '04_CASTING',
  '05_REPORTS'
] as const;

export const ARCHIVE_LOG_ROOT = '01_LOG';

/**
 * `01_LOG` folders that accept adding custom disciplines (e.g. MEP, ELEC, MECH).
 * Adding a discipline automatically generates `{folder}/{DISCIPLINE}/INCOMING` and `OUTGOING`.
 */
export const DISCIPLINE_ENABLED_LOG_FOLDERS: readonly string[] = [
  '01_LOG/01-SD',
  '01_LOG/02-IR',
  '01_LOG/04-DS',
  '01_LOG/06-MS',
  '01_LOG/07-MIR',
  '01_LOG/09-QS',
  '01_LOG/10-RFI'
] as const;

export const QUICK_DISCIPLINE_SUGGESTIONS: readonly string[] = [
  'MEP',
  'ELEC',
  'MECH',
  'HVAC',
  'PLUMB',
  'FIRE',
  'CIVIL',
  'LANDSCAPE',
  'ID'
] as const;

export const STANDARD_LOG_CATEGORY_CODES: readonly string[] = [
  'SD',
  'IR',
  'CPR',
  'DS',
  'TS',
  'MS',
  'MIR',
  'MOS',
  'QS',
  'RFI',
  'RFP',
  'SWI',
  'REPORTS',
  'LETTER',
  'MOM'
] as const;

export const STANDARD_ARCHIVE_FOLDER_PATHS: readonly string[] = [
  // Level 1: Main Project Sections
  '00_SENT',
  '01_LOG',
  '02_CONCRETE TEST',
  '03_STORE',
  '04_CASTING',
  '05_REPORTS',

  // Level 2: Inside 01_LOG
  '01_LOG/00-B.O.Q',
  '01_LOG/00-FORMS',

  // 01-SD: STR & ARC -> INCOMING / OUTGOING
  '01_LOG/01-SD',
  '01_LOG/01-SD/STR',
  '01_LOG/01-SD/STR/INCOMING',
  '01_LOG/01-SD/STR/OUTGOING',
  '01_LOG/01-SD/ARC',
  '01_LOG/01-SD/ARC/INCOMING',
  '01_LOG/01-SD/ARC/OUTGOING',

  // 02-IR: STR, ARC & SURVEY -> INCOMING / OUTGOING
  '01_LOG/02-IR',
  '01_LOG/02-IR/STR',
  '01_LOG/02-IR/STR/INCOMING',
  '01_LOG/02-IR/STR/OUTGOING',
  '01_LOG/02-IR/ARC',
  '01_LOG/02-IR/ARC/INCOMING',
  '01_LOG/02-IR/ARC/OUTGOING',
  '01_LOG/02-IR/SURVEY',
  '01_LOG/02-IR/SURVEY/INCOMING',
  '01_LOG/02-IR/SURVEY/OUTGOING',

  // 03-CPR: Direct INCOMING / OUTGOING
  '01_LOG/03-CPR',
  '01_LOG/03-CPR/INCOMING',
  '01_LOG/03-CPR/OUTGOING',

  // 04-DS: ARC -> INCOMING / OUTGOING, plus direct INCOMING / OUTGOING
  '01_LOG/04-DS',
  '01_LOG/04-DS/ARC',
  '01_LOG/04-DS/ARC/INCOMING',
  '01_LOG/04-DS/ARC/OUTGOING',
  '01_LOG/04-DS/INCOMING',
  '01_LOG/04-DS/OUTGOING',

  // 05-TS: Direct INCOMING / OUTGOING
  '01_LOG/05-TS',
  '01_LOG/05-TS/INCOMING',
  '01_LOG/05-TS/OUTGOING',

  // 06-MS: STR -> INCOMING / OUTGOING
  '01_LOG/06-MS',
  '01_LOG/06-MS/STR',
  '01_LOG/06-MS/STR/INCOMING',
  '01_LOG/06-MS/STR/OUTGOING',

  // 07-MIR: STR & ARC -> INCOMING / OUTGOING
  '01_LOG/07-MIR',
  '01_LOG/07-MIR/STR',
  '01_LOG/07-MIR/STR/INCOMING',
  '01_LOG/07-MIR/STR/OUTGOING',
  '01_LOG/07-MIR/ARC',
  '01_LOG/07-MIR/ARC/INCOMING',
  '01_LOG/07-MIR/ARC/OUTGOING',

  // 08-MOS: Direct INCOMING / OUTGOING
  '01_LOG/08-MOS',
  '01_LOG/08-MOS/INCOMING',
  '01_LOG/08-MOS/OUTGOING',

  // 09-QS: STR, ARC & SUR -> INCOMING / OUTGOING
  '01_LOG/09-QS',
  '01_LOG/09-QS/STR',
  '01_LOG/09-QS/STR/INCOMING',
  '01_LOG/09-QS/STR/OUTGOING',
  '01_LOG/09-QS/ARC',
  '01_LOG/09-QS/ARC/INCOMING',
  '01_LOG/09-QS/ARC/OUTGOING',
  '01_LOG/09-QS/SUR',
  '01_LOG/09-QS/SUR/INCOMING',
  '01_LOG/09-QS/SUR/OUTGOING',

  // 10-RFI: STR & ARC -> INCOMING / OUTGOING
  '01_LOG/10-RFI',
  '01_LOG/10-RFI/STR',
  '01_LOG/10-RFI/STR/INCOMING',
  '01_LOG/10-RFI/STR/OUTGOING',
  '01_LOG/10-RFI/ARC',
  '01_LOG/10-RFI/ARC/INCOMING',
  '01_LOG/10-RFI/ARC/OUTGOING',

  // 11-RFP
  '01_LOG/11-RFP',

  // 12-SWI: INCOMING only
  '01_LOG/12-SWI',
  '01_LOG/12-SWI/INCOMING',

  // 13_REPORTS: INCOMING only
  '01_LOG/13_REPORTS',
  '01_LOG/13_REPORTS/INCOMING',

  // 14-LETTER: TO & FROM
  '01_LOG/14-LETTER',
  '01_LOG/14-LETTER/TO',
  '01_LOG/14-LETTER/FROM',

  // 15-MOM
  '01_LOG/15-MOM'
] as const;

export const DEFAULT_EXPANDED_ARCHIVE_FOLDERS: readonly string[] = [
  '01_LOG'
] as const;

const DISCIPLINE_ENABLED_SET = new Set<string>(DISCIPLINE_ENABLED_LOG_FOLDERS);
const STANDARD_PATH_SET = new Set<string>(STANDARD_ARCHIVE_FOLDER_PATHS);

const RESERVED_DISCIPLINE_NAMES = new Set([
  'INCOMING',
  'INGOMING',
  'OUTGOING',
  'TO',
  'FROM',
  'CON',
  'PRN',
  'AUX',
  'NUL'
]);

const CUSTOM_DISCIPLINES_STORAGE_PREFIX = 'almasa_archive_custom_disciplines_v1:';
const DISCIPLINE_CODE_REGEX = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;

/**
 * Normalizes any archive folder path:
 * - Converts backslashes to forward slashes
 * - Trims leading/trailing slashes and extra spaces
 * - Unifies the common typo `INGOMING` -> `INCOMING`
 */
export function normalizeArchiveFolderPath(rawPath?: string | null): string {
  if (!rawPath) return '';
  const cleaned = String(rawPath)
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => Boolean(seg) && seg !== '.' && seg !== '..')
    .map((seg) => (seg.toUpperCase() === 'INGOMING' ? 'INCOMING' : seg))
    .join('/');
}

export function isIncomingArchiveFolder(rawPath?: string | null): boolean {
  const normalized = normalizeArchiveFolderPath(rawPath);
  if (!normalized) return false;
  return normalized
    .split('/')
    .some((seg) => seg.toUpperCase() === 'INCOMING');
}

export function isDisciplineEnabledFolder(folderPath: string): boolean {
  return DISCIPLINE_ENABLED_SET.has(normalizeArchiveFolderPath(folderPath));
}

export function isStandardArchiveFolder(folderPath: string): boolean {
  return STANDARD_PATH_SET.has(normalizeArchiveFolderPath(folderPath));
}

export function validateDisciplineCode(raw: string): { valid: boolean; value: string; error?: string } {
  const value = (raw || '').trim().toUpperCase().replace(/\s+/g, '_');
  if (!value) {
    return { valid: false, value: '', error: 'يرجى إدخال رمز التخصص (مثل: MEP أو ELEC أو MECH).' };
  }
  if (value.includes('..') || !DISCIPLINE_CODE_REGEX.test(value)) {
    return {
      valid: false,
      value,
      error: 'رمز التخصص يجب أن يحتوي على حروف إنجليزية وأرقام فقط (مثل: MEP, ELEC, MECH).'
    };
  }
  if (RESERVED_DISCIPLINE_NAMES.has(value)) {
    return {
      valid: false,
      value,
      error: `الاسم "${value}" محجوز للنظام ولا يمكن استخدامه كاسم تخصص.`
    };
  }
  return { valid: true, value };
}

/**
 * Returns the 3 virtual paths generated for a custom discipline inside a log folder.
 */
export function expandDisciplineFolderPaths(parentFolder: string, disciplineCode: string): string[] {
  const parent = normalizeArchiveFolderPath(parentFolder);
  const disc = disciplineCode.trim().toUpperCase();
  if (!parent || !disc) return [];
  const base = `${parent}/${disc}`;
  return [base, `${base}/INCOMING`, `${base}/OUTGOING`];
}

export type CustomDisciplinesMap = Record<string, string[]>;

export function loadCustomDisciplines(projectCode: string): CustomDisciplinesMap {
  if (!projectCode) return {};
  try {
    const raw = window.localStorage.getItem(`${CUSTOM_DISCIPLINES_STORAGE_PREFIX}${projectCode}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: CustomDisciplinesMap = {};
    for (const [folder, list] of Object.entries(parsed as Record<string, unknown>)) {
      const cleanFolder = normalizeArchiveFolderPath(folder);
      if (!isDisciplineEnabledFolder(cleanFolder) || !Array.isArray(list)) continue;
      const validList = Array.from(
        new Set(
          list
            .filter((item): item is string => typeof item === 'string')
            .map((item) => validateDisciplineCode(item))
            .filter((res) => res.valid)
            .map((res) => res.value)
        )
      );
      if (validList.length > 0) {
        out[cleanFolder] = validList;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCustomDisciplines(projectCode: string, map: CustomDisciplinesMap): void {
  if (!projectCode) return;
  try {
    window.localStorage.setItem(
      `${CUSTOM_DISCIPLINES_STORAGE_PREFIX}${projectCode}`,
      JSON.stringify(map)
    );
  } catch {
    // ignore storage errors
  }
}
