import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Search,
  X,
  FileText,
  FileSpreadsheet,
  Paperclip,
  Hash,
  ArrowUpLeft,
  History,
  Layers,
  RefreshCw,
  Loader2,
  Eye,
  Download,
  Copy,
  Check,
  BarChart3,
  CloudUpload
} from 'lucide-react';
import {
  AppTabId,
  DailyReport,
  Project,
  SharedExcelLogFile,
  SubmittalStatusCode,
  UserProfile
} from '../../types';
import { canAccessProject, canAccessTab } from '../../utils/accessControl';
import {
  isStandaloneLogProjectId,
  parseExcelLogAnalysisSummary
} from '../../utils/excelLogAnalytics';
import {
  ExcelLogIndexSyncProgress,
  getExcelLogVersionKey,
  getInMemoryExcelLogSearchIndexes,
  IndexedExcelLogRow,
  IndexedExcelLogWorkbook,
  loadAllCachedExcelLogIndexes,
  subscribeExcelLogSearchIndex,
  syncExcelLogSearchIndexes
} from '../../utils/excelLogSearchIndex';
import { dataService } from '../../services/dataService';

export type GlobalSearchScope = 'all' | 'excel-logs' | 'daily-reports';

export type GlobalSearchCategoryId =
  | 'excel-log-rows'
  | 'excel-log-sheets'
  | 'report-submittals'
  | 'daily-reports'
  | 'report-attachments';

export interface GlobalSearchResultTarget {
  tabId: AppTabId;
  projectId?: string;
  reportId?: string;
  submittalNumber?: string;
  taskId?: string;
  queryHint?: string;
  section?: 'boq' | 'daily';
  logId?: string;
  sheetIndex?: number;
  sheetName?: string;
}

interface ExcelLogRowPreviewData {
  log: SharedExcelLogFile;
  row: IndexedExcelLogRow;
  projectName: string;
  isStandalone: boolean;
}

interface SearchResultItem {
  id: string;
  category: GlobalSearchCategoryId;
  scope: 'excel-logs' | 'daily-reports';
  title: string;
  subtitle?: string;
  codeBadge?: string;
  revBadge?: string;
  statusCode?: SubmittalStatusCode | 'OTHER';
  isStandalone?: boolean;
  tabLabel: string;
  score: number;
  target?: GlobalSearchResultTarget;
  previewRow?: ExcelLogRowPreviewData;
}

interface SearchGroup {
  id: GlobalSearchCategoryId;
  label: string;
  totalCount: number;
  topScore: number;
  items: SearchResultItem[];
}

interface GlobalSearchBarProps {
  currentUser: UserProfile;
  projects: Project[];
  reports: DailyReport[];
  sharedLogs: SharedExcelLogFile[];
  onSelectResult: (target: GlobalSearchResultTarget) => void;
}

interface PreparedLogRowEntry {
  log: SharedExcelLogFile;
  row: IndexedExcelLogRow;
  projectName: string;
  isStandalone: boolean;
  normPrimary: string[];
  normSecondary: string[];
  fastHaystack: string;
  compactHaystack: string;
}

const MAX_PER_GROUP = 7;
const MAX_SCORED_LOG_ROWS_CANDIDATES = 400;
const RECENT_SEARCHES_KEY = 'almasa_global_search_recent_v1';
const MAX_RECENT_SEARCHES = 6;

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;
const INVISIBLE_CHARS_RE = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const CODE_SEPARATORS_RE = /[\s_\-./\\]+/g;

function normalizeSearchText(value?: string | null): string {
  if (!value) return '';
  let out = String(value)
    .replace(INVISIBLE_CHARS_RE, '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/\u00A0/g, ' ');
  out = out.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)));
  out = out
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىيیئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ء/g, '')
    .replace(/ك|ک/g, 'ك')
    .replace(/[ڤڥ]/g, 'ف')
    .replace(/پ/g, 'ب')
    .replace(/گ/g, 'ك')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

function stripArabicPrefixesFromWord(word: string): string {
  if (word.length >= 5 && /^(?:وال|بال|كال|فال)/.test(word)) {
    return word.slice(3);
  }
  if (word.length >= 4 && /^(?:ال|لل)/.test(word)) {
    return word.slice(2);
  }
  return word;
}

function stripArabicPrefixes(normalized: string): string {
  if (!normalized) return '';
  return normalized
    .split(' ')
    .map((w) => stripArabicPrefixesFromWord(w))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function foldArabicDots(normalized: string): string {
  return normalized
    .replace(/ث/g, 'ت')
    .replace(/[خ]/g, 'ح')
    .replace(/ذ/g, 'د')
    .replace(/ز/g, 'ر')
    .replace(/ش/g, 'س')
    .replace(/ض/g, 'ص')
    .replace(/ظ/g, 'ط')
    .replace(/غ/g, 'ع')
    .replace(/ق/g, 'ف');
}

const ARABIC_TO_EN_KEY_MAP: Record<string, string> = {
  ض: 'q', ص: 'w', ث: 'e', ق: 'r', ف: 't', غ: 'y', ع: 'u', ه: 'i', خ: 'o', ح: 'p', ج: '[', د: ']',
  ش: 'a', س: 's', ي: 'd', ب: 'f', ل: 'g', ا: 'h', أ: 'h', إ: 'y', آ: 'n', ت: 'j', ن: 'k', م: 'l', ك: ';', ط: "'",
  ئ: 'z', ء: 'x', ؤ: 'c', ر: 'v', ى: 'n', ة: 'm', و: ',', ز: '.', ظ: '/', ذ: '`'
};

const EN_TO_ARABIC_KEY_MAP: Record<string, string> = {
  q: 'ض', w: 'ص', e: 'ث', r: 'ق', t: 'ف', y: 'غ', u: 'ع', i: 'ه', o: 'خ', p: 'ح', '[': 'ج', ']': 'د',
  a: 'ش', s: 'س', d: 'ي', f: 'ب', g: 'ل', h: 'ا', j: 'ت', k: 'ن', l: 'م', ';': 'ك', "'": 'ط',
  z: 'ئ', x: 'ء', c: 'ؤ', v: 'ر', b: 'لا', n: 'ى', m: 'ة', ',': 'و', '.': 'ز', '/': 'ظ', '`': 'ذ'
};

const ARABIC_MONTH_KEYWORDS: Record<string, string> = {
  '01': 'يناير jan january',
  '02': 'فبراير feb february',
  '03': 'مارس mar march',
  '04': 'ابريل apr april',
  '05': 'مايو may',
  '06': 'يونيو jun june',
  '07': 'يوليو jul july',
  '08': 'اغسطس aug august',
  '09': 'سبتمبر sep september',
  '10': 'اكتوبر oct october',
  '11': 'نوفمبر nov november',
  '12': 'ديسمبر dec december'
};

function swapKeyboardLayout(raw: string): string {
  const input = (raw || '').trim();
  if (!input) return '';
  const hasArabic = /[\u0600-\u06FF]/.test(input);
  const hasLatin = /[a-zA-Z]/.test(input);
  if (hasArabic && !hasLatin) {
    const replacedLamAlif = input.replace(/لا/g, 'b');
    return Array.from(replacedLamAlif)
      .map((ch) => ARABIC_TO_EN_KEY_MAP[ch] ?? ch)
      .join('');
  }
  if (hasLatin && !hasArabic) {
    return Array.from(input.toLowerCase())
      .map((ch) => EN_TO_ARABIC_KEY_MAP[ch] ?? ch)
      .join('');
  }
  return '';
}

function getLocalIsoDateOffset(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function expandDateSearchAliases(dateStr?: string | null, todayIso?: string, yesterdayIso?: string): string {
  const clean = (dateStr || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  if (!m) return clean;
  const [, year, month, day] = m;
  const iso = `${year}-${month}-${day}`;
  const dayNum = String(Number(day));
  const monthNum = String(Number(month));
  const parts = [
    iso,
    `${day}/${month}/${year}`,
    `${day}-${month}-${year}`,
    `${day}/${month}`,
    `${day}-${month}`,
    `${dayNum}/${monthNum}`,
    `${dayNum}-${monthNum}`,
    `${day} ${month}`,
    ARABIC_MONTH_KEYWORDS[month] || ''
  ];
  if (todayIso && iso === todayIso) {
    parts.push('اليوم النهارده النهاردة نهارده today');
  }
  if (yesterdayIso && iso === yesterdayIso) {
    parts.push('امس أمس امبارح مبارح البارح yesterday');
  }
  return parts.filter(Boolean).join(' ');
}

function getSubmittalStatusSearchAliases(status?: SubmittalStatusCode | string): string {
  switch (String(status || '').toUpperCase()) {
    case 'A':
      return 'A معتمد مقبول موافق عليه approved';
    case 'B':
      return 'B معتمد بملاحظات بملاحظات ملاحظات approved comments';
    case 'W':
      return 'W معلق انتظار بانتظار قيد المراجعة مراجعة waiting pending review';
    case 'C':
      return 'C مرفوض اعادة تقديم تعديل revise resubmit rejected';
    case 'D':
      return 'D مرفوض مرفوض نهائي rejected';
    case 'H':
      return 'H موقوف معلق مؤقتا hold';
    default:
      return String(status || '');
  }
}

function getReportStatusSearchAliases(status?: DailyReport['status']): string {
  if (status === 'reviewed') return 'معتمد مراجع تمت المراجعة reviewed approved';
  if (status === 'needs_revision') return 'يتطلب تعديل تعديل معاد مرفوض revision';
  return 'مقدم مرسل بانتظار المراجعة قيد المراجعة معلق submitted pending';
}

function getStatusBadgeMeta(status?: SubmittalStatusCode | 'OTHER' | string): {
  label: string;
  className: string;
} | null {
  switch (String(status || '').toUpperCase()) {
    case 'A':
      return {
        label: 'A',
        className:
          'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
      };
    case 'B':
      return {
        label: 'B',
        className:
          'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30'
      };
    case 'W':
      return {
        label: 'W',
        className:
          'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
      };
    case 'C':
      return {
        label: 'C',
        className:
          'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30'
      };
    case 'D':
      return {
        label: 'D',
        className:
          'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30'
      };
    case 'H':
      return {
        label: 'H',
        className:
          'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-700/60 dark:text-zinc-300 dark:border-zinc-600'
      };
    default:
      return null;
  }
}

function getStatusFullArabicLabel(status?: SubmittalStatusCode | 'OTHER' | string): string {
  switch (String(status || '').toUpperCase()) {
    case 'A':
      return 'معتمد (A)';
    case 'B':
      return 'معتمد بملاحظات (B)';
    case 'W':
      return 'قيد المراجعة (W)';
    case 'C':
      return 'إعادة تقديم / تعديل (C)';
    case 'D':
      return 'مرفوض (D)';
    case 'H':
      return 'موقوف مؤقتاً (H)';
    default:
      return 'غير محدد';
  }
}

function loadRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

function saveRecentSearches(items: string[]): void {
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES)));
  } catch {
    // ignore storage errors
  }
}

function compactSearchCode(value?: string | null): string {
  return normalizeSearchText(value).replace(CODE_SEPARATORS_RE, '');
}

function scoreFieldList(
  normQuery: string,
  compactQuery: string,
  strippedQuery: string,
  compactStrippedQuery: string,
  dotFoldedQuery: string,
  normFields: string[],
  allowCompactCode: boolean,
  isPrimary: boolean
): number {
  if (!normQuery || normFields.length === 0) return 0;

  let best = 0;
  const isArabicQuery = /[\u0600-\u06FF]/.test(normQuery);

  const exactScore = isPrimary ? 1000 : 340;
  const exactCompactScore = isPrimary ? 950 : 320;
  const prefixScore = isPrimary ? 800 : 300;
  const prefixCompactScore = isPrimary ? 760 : 285;
  const wordStartScore = isPrimary ? 640 : 270;
  const substrScore = isPrimary ? 580 : 255;
  const strippedExactScore = isPrimary ? 560 : 240;
  const strippedPrefixScore = isPrimary ? 520 : 230;
  const strippedSubstrScore = isPrimary ? 480 : 220;
  const compactSubstrScore = isPrimary ? 440 : 200;
  const dotFoldedScore = isPrimary ? 360 : 160;

  const canCompact =
    compactQuery.length >= 2 && (allowCompactCode || normQuery.includes(' ') || isArabicQuery);

  for (const norm of normFields) {
    if (norm === normQuery) return exactScore;
    if (canCompact) {
      const compactNorm = norm.replace(CODE_SEPARATORS_RE, '');
      if (compactNorm === compactQuery) {
        if (exactCompactScore > best) best = exactCompactScore;
        continue;
      }
      if (compactNorm.startsWith(compactQuery) && prefixCompactScore > best) {
        best = prefixCompactScore;
      }
    }
    if (norm.startsWith(normQuery)) {
      if (prefixScore > best) best = prefixScore;
      continue;
    }

    const idx = norm.indexOf(normQuery);
    if (idx !== -1) {
      const prevChar = idx > 0 ? norm[idx - 1] : ' ';
      const isWordStart = /[\s_\-./\\]/.test(prevChar);
      const candidate = isWordStart ? wordStartScore : substrScore;
      if (candidate > best) best = candidate;
      continue;
    }

    const strippedNorm = stripArabicPrefixes(norm);
    if (strippedQuery.length >= 2) {
      if (strippedNorm === strippedQuery && strippedExactScore > best) {
        best = strippedExactScore;
        continue;
      }
      if (strippedNorm.startsWith(strippedQuery) && strippedPrefixScore > best) {
        best = strippedPrefixScore;
        continue;
      }
      if (strippedNorm.includes(strippedQuery) && strippedSubstrScore > best) {
        best = strippedSubstrScore;
        continue;
      }
    }

    if (canCompact) {
      const compactNorm = norm.replace(CODE_SEPARATORS_RE, '');
      if (compactNorm.includes(compactQuery) && compactSubstrScore > best) {
        best = compactSubstrScore;
        continue;
      }
      const compactStrippedNorm = strippedNorm.replace(CODE_SEPARATORS_RE, '');
      if (
        compactStrippedQuery.length >= 2 &&
        compactStrippedNorm.includes(compactStrippedQuery) &&
        compactSubstrScore > best
      ) {
        best = compactSubstrScore;
        continue;
      }
    }

    if (dotFoldedQuery.length >= 3 && isArabicQuery) {
      const dotFoldedNorm = foldArabicDots(strippedNorm);
      if (dotFoldedNorm.includes(dotFoldedQuery) && dotFoldedScore > best) {
        best = dotFoldedScore;
      }
    }
  }

  return best;
}

function scoreSingleQuery(
  normQuery: string,
  compactQuery: string,
  normPrimary: string[],
  normSecondary: string[],
  allowCompactCode = false
): number {
  if (!normQuery) return 0;

  const strippedQuery = stripArabicPrefixes(normQuery);
  const compactStrippedQuery = strippedQuery.replace(CODE_SEPARATORS_RE, '');
  const dotFoldedQuery = foldArabicDots(strippedQuery);

  let best = scoreFieldList(
    normQuery,
    compactQuery,
    strippedQuery,
    compactStrippedQuery,
    dotFoldedQuery,
    normPrimary,
    allowCompactCode,
    true
  );

  if (best < 360 && normSecondary.length > 0) {
    const secScore = scoreFieldList(
      normQuery,
      compactQuery,
      strippedQuery,
      compactStrippedQuery,
      dotFoldedQuery,
      normSecondary,
      allowCompactCode,
      false
    );
    if (secScore > best) best = secScore;
  }

  if (best === 0) {
    const queryTokens = normQuery.split(' ').filter(Boolean);
    if (queryTokens.length >= 2) {
      const checkAllTokens = (fields: string[]): boolean => {
        if (fields.length === 0) return false;
        const combined = fields.join(' ');
        const combinedStripped = stripArabicPrefixes(combined);
        const combinedCompact = combinedStripped.replace(CODE_SEPARATORS_RE, '');
        const combinedDotFolded = foldArabicDots(combinedStripped);

        return queryTokens.every((token) => {
          if (combined.includes(token)) return true;
          const st = stripArabicPrefixesFromWord(token);
          if (st.length >= 2 && combinedStripped.includes(st)) return true;
          if (st.length >= 2 && combinedCompact.includes(st.replace(CODE_SEPARATORS_RE, ''))) {
            return true;
          }
          if (st.length >= 3 && /[\u0600-\u06FF]/.test(st)) {
            if (combinedDotFolded.includes(foldArabicDots(st))) return true;
          }
          return false;
        });
      };

      if (checkAllTokens(normPrimary)) {
        best = 250;
      } else if (checkAllTokens([...normPrimary, ...normSecondary])) {
        best = 180;
      }
    }
  }

  return best;
}

function scoreNormalizedFields(
  normQuery: string,
  compactQuery: string,
  normPrimary: string[],
  normSecondary: string[] = [],
  allowCompactCode = false,
  swappedQuery?: { norm: string; compact: string } | null
): number {
  if (!normQuery || (normPrimary.length === 0 && normSecondary.length === 0)) return 0;

  const directScore = scoreSingleQuery(
    normQuery,
    compactQuery,
    normPrimary,
    normSecondary,
    allowCompactCode
  );
  if (directScore > 0) return directScore;

  if (
    swappedQuery &&
    swappedQuery.compact.length >= 2 &&
    swappedQuery.norm !== normQuery
  ) {
    const rawSwapped = scoreSingleQuery(
      swappedQuery.norm,
      swappedQuery.compact,
      normPrimary,
      normSecondary,
      true
    );
    if (rawSwapped > 0) {
      return Math.max(10, Math.floor(rawSwapped * 0.14));
    }
  }

  return 0;
}

function scoreMatch(
  normQuery: string,
  compactQuery: string,
  primaryFields: Array<string | undefined | null>,
  secondaryFields: Array<string | undefined | null> = [],
  allowCompactCode = false,
  swappedQuery?: { norm: string; compact: string } | null
): number {
  if (!normQuery) return 0;

  const normPrimary: string[] = [];
  for (const raw of primaryFields) {
    if (!raw) continue;
    const norm = normalizeSearchText(raw);
    if (norm) normPrimary.push(norm);
  }

  const normSecondary: string[] = [];
  for (const raw of secondaryFields) {
    if (!raw) continue;
    const norm = normalizeSearchText(raw);
    if (norm) normSecondary.push(norm);
  }

  return scoreNormalizedFields(
    normQuery,
    compactQuery,
    normPrimary,
    normSecondary,
    allowCompactCode,
    swappedQuery
  );
}

function getCategoryIcon(category: GlobalSearchCategoryId) {
  switch (category) {
    case 'excel-log-rows':
      return <FileSpreadsheet className="w-4 h-4 text-amber-600 dark:text-[#F5B301] shrink-0" />;
    case 'excel-log-sheets':
      return <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    case 'report-submittals':
      return <Hash className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
    case 'daily-reports':
      return <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
    case 'report-attachments':
      return <Paperclip className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />;
  }
}

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({
  currentUser,
  projects,
  reports,
  sharedLogs,
  onSelectResult
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<GlobalSearchScope>('all');
  const [isDesktopOpen, setIsDesktopOpen] = useState(false);
  const [isMobileModalOpen, setIsMobileModalOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [indexedWorkbooks, setIndexedWorkbooks] = useState<Map<string, IndexedExcelLogWorkbook>>(
    () => getInMemoryExcelLogSearchIndexes()
  );
  const [syncProgress, setSyncProgress] = useState<ExcelLogIndexSyncProgress | null>(null);
  const [previewModalData, setPreviewModalData] = useState<ExcelLogRowPreviewData | null>(null);
  const [isDownloadingPreview, setIsDownloadingPreview] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const desktopContainerRef = useRef<HTMLDivElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);
  const hasAutoSyncedSignatureRef = useRef<string>('');

  const isAdmin = currentUser.role === 'admin';
  const canExcelLogsTab = canAccessTab(currentUser, 'excel-logs');
  const canExcelLogsDashboard = canAccessTab(currentUser, 'excel-logs-dashboard');
  const canExcelLogsUploadCenter = canAccessTab(currentUser, 'excel-logs-upload-center');
  const canSearchExcelLogs =
    isAdmin || canExcelLogsTab || canExcelLogsDashboard || canExcelLogsUploadCenter;
  const canReportsTab = canAccessTab(currentUser, 'reports');
  const canMySubmissions = canAccessTab(currentUser, 'my-submissions');
  const canSearchReports = canReportsTab || canMySubmissions;

  // Accessible uploaded Excel logs (latest per project or all distinct logs authorized for the user)
  const accessibleLogs = useMemo(() => {
    if (!canSearchExcelLogs) return [];
    const list: SharedExcelLogFile[] = [];
    for (const log of sharedLogs) {
      if (!log?.id || !log.projectId) continue;
      if (isStandaloneLogProjectId(log.projectId)) {
        if (isAdmin || canExcelLogsDashboard || canExcelLogsUploadCenter) {
          list.push(log);
        }
      } else if (canAccessProject(currentUser, log.projectId)) {
        list.push(log);
      }
    }
    return list;
  }, [
    canSearchExcelLogs,
    sharedLogs,
    isAdmin,
    canExcelLogsDashboard,
    canExcelLogsUploadCenter,
    currentUser
  ]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      map.set(p.id, p.name);
    }
    return map;
  }, [projects]);

  // Hydrate IndexedDB cache on mount and subscribe to live index updates
  useEffect(() => {
    let active = true;
    void loadAllCachedExcelLogIndexes().then((loaded) => {
      if (active) setIndexedWorkbooks(loaded);
    });
    const unsubscribe = subscribeExcelLogSearchIndex(() => {
      if (active) setIndexedWorkbooks(getInMemoryExcelLogSearchIndexes());
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const triggerIndexSync = useCallback(
    (forceRefresh = false) => {
      if (!canSearchExcelLogs || accessibleLogs.length === 0) return;
      syncAbortRef.current?.abort();
      const controller = new AbortController();
      syncAbortRef.current = controller;

      void syncExcelLogSearchIndexes(
        accessibleLogs,
        (log) => dataService.fetchSharedExcelLogBuffer(log),
        {
          forceRefresh,
          concurrency: 2,
          signal: controller.signal,
          onProgress: (prog) => {
            if (!controller.signal.aborted) {
              setSyncProgress(prog);
            }
          }
        }
      );
    },
    [canSearchExcelLogs, accessibleLogs]
  );

  // Automatically sync missing/updated Excel log indexes when user opens search
  const isSearchOpen = isDesktopOpen || isMobileModalOpen;
  const accessibleLogsSignature = useMemo(
    () => accessibleLogs.map((l) => `${l.id}:${getExcelLogVersionKey(l)}`).join('|'),
    [accessibleLogs]
  );

  useEffect(() => {
    if (!isSearchOpen || !canSearchExcelLogs || accessibleLogs.length === 0) return;
    const hasMissing = accessibleLogs.some((log) => {
      const cached = indexedWorkbooks.get(log.id);
      return !cached || cached.versionKey !== getExcelLogVersionKey(log);
    });
    if (!hasMissing) return;
    if (hasAutoSyncedSignatureRef.current === accessibleLogsSignature) return;
    hasAutoSyncedSignatureRef.current = accessibleLogsSignature;
    triggerIndexSync(false);
  }, [
    isSearchOpen,
    canSearchExcelLogs,
    accessibleLogs,
    indexedWorkbooks,
    accessibleLogsSignature,
    triggerIndexSync
  ]);

  useEffect(() => {
    return () => {
      syncAbortRef.current?.abort();
    };
  }, []);

  // Pre-normalize indexed Excel log rows once per index update for instant (<5ms) search
  const preparedLogRows = useMemo<PreparedLogRowEntry[]>(() => {
    if (!canSearchExcelLogs || accessibleLogs.length === 0) return [];
    const entries: PreparedLogRowEntry[] = [];

    for (const log of accessibleLogs) {
      const wb = indexedWorkbooks.get(log.id);
      if (!wb || !Array.isArray(wb.rows) || wb.rows.length === 0) continue;
      const resolvedProjectName =
        (!isStandaloneLogProjectId(log.projectId) && projectNameById.get(log.projectId)) ||
        log.projectName ||
        wb.projectName ||
        'مشروع';
      const standalone = isStandaloneLogProjectId(log.projectId);
      const normProject = normalizeSearchText(resolvedProjectName);
      const normFile = normalizeSearchText(log.fileName);

      for (const row of wb.rows) {
        const normPrimary: string[] = [];
        const pCode = normalizeSearchText(row.code);
        const pDesc = normalizeSearchText(row.description);
        if (pCode) normPrimary.push(pCode);
        if (pDesc) normPrimary.push(pDesc);

        const normSecondary: string[] = [];
        const sSheet = normalizeSearchText(row.sheetName);
        const sDisc = normalizeSearchText(row.discipline);
        const sRev = normalizeSearchText(row.rev ? `rev ${row.rev} ${row.rev}` : '');
        const sStatus = normalizeSearchText(
          `${getSubmittalStatusSearchAliases(row.statusCode)} ${row.statusRaw}`
        );
        const sDates = normalizeSearchText(`${row.submissionDate} ${row.replyDate}`);
        const sLoc = normalizeSearchText(row.location);
        const sRemarks = normalizeSearchText(row.remarks);

        if (sSheet) normSecondary.push(sSheet);
        if (normProject) normSecondary.push(normProject);
        if (sDisc) normSecondary.push(sDisc);
        if (sRev) normSecondary.push(sRev);
        if (sStatus) normSecondary.push(sStatus);
        if (sDates) normSecondary.push(sDates);
        if (sLoc) normSecondary.push(sLoc);
        if (sRemarks) normSecondary.push(sRemarks);
        if (normFile) normSecondary.push(normFile);

        const fastHaystack = `${normPrimary.join(' ')} ${normSecondary.join(' ')}`;
        const compactHaystack = fastHaystack.replace(CODE_SEPARATORS_RE, '');

        entries.push({
          log,
          row,
          projectName: resolvedProjectName,
          isStandalone: standalone,
          normPrimary,
          normSecondary,
          fastHaystack,
          compactHaystack
        });
      }
    }

    return entries;
  }, [canSearchExcelLogs, accessibleLogs, indexedWorkbooks, projectNameById]);

  const indexStats = useMemo(() => {
    let indexedLogsCount = 0;
    let totalRowsCount = 0;
    for (const log of accessibleLogs) {
      const wb = indexedWorkbooks.get(log.id);
      if (wb && wb.versionKey === getExcelLogVersionKey(log)) {
        indexedLogsCount += 1;
        totalRowsCount += wb.totalRows;
      } else if (wb) {
        totalRowsCount += wb.totalRows;
      }
    }
    return {
      totalLogs: accessibleLogs.length,
      indexedLogs: indexedLogsCount,
      totalRows: totalRowsCount
    };
  }, [accessibleLogs, indexedWorkbooks]);

  const normQuery = useMemo(() => normalizeSearchText(query), [query]);
  const compactQuery = useMemo(() => compactSearchCode(query), [query]);
  const swappedQuery = useMemo(() => {
    const swappedRaw = swapKeyboardLayout(query);
    if (!swappedRaw) return null;
    const norm = normalizeSearchText(swappedRaw);
    const compact = norm.replace(CODE_SEPARATORS_RE, '');
    return norm ? { norm, compact } : null;
  }, [query]);

  const recordRecentSearch = useCallback((term: string) => {
    const cleaned = term.trim();
    if (!cleaned || cleaned.length < 2) return;
    setRecentSearches((prev) => {
      const next = [cleaned, ...prev.filter((item) => item !== cleaned)].slice(0, MAX_RECENT_SEARCHES);
      saveRecentSearches(next);
      return next;
    });
  }, []);

  const removeRecentSearch = useCallback((term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item !== term);
      saveRecentSearches(next);
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    saveRecentSearches([]);
  }, []);

  const searchResultsBundle = useMemo(() => {
    if (!normQuery) {
      return {
        allGroups: [] as SearchGroup[],
        excelLogsTotal: 0,
        dailyReportsTotal: 0
      };
    }

    const todayIso = getLocalIsoDateOffset(0);
    const yesterdayIso = getLocalIsoDateOffset(-1);

    const excelLogRowsAll: SearchResultItem[] = [];
    const excelLogSheetsAll: SearchResultItem[] = [];
    const reportSubmittalsAll: SearchResultItem[] = [];
    const dailyReportsAll: SearchResultItem[] = [];
    const reportAttachmentsAll: SearchResultItem[] = [];

    // 1. Uploaded Excel Log Rows (Deep Row-Level Search across all indexed sheets)
    if (canSearchExcelLogs && preparedLogRows.length > 0) {
      const queryTokens = normQuery.split(' ').filter(Boolean);
      const isArabicQuery = /[\u0600-\u06FF]/.test(normQuery);
      const strippedFirst = queryTokens[0] ? stripArabicPrefixesFromWord(queryTokens[0]) : '';
      const compactSwapped = swappedQuery?.compact || '';
      let scoredCandidates = 0;

      for (let i = 0; i < preparedLogRows.length; i++) {
        const entry = preparedLogRows[i];

        // Ultra-fast pre-filter before full fuzzy scoring
        let passesFastGate = false;
        if (entry.fastHaystack.includes(normQuery)) {
          passesFastGate = true;
        } else if (compactQuery.length >= 2 && entry.compactHaystack.includes(compactQuery)) {
          passesFastGate = true;
        } else if (
          queryTokens.length >= 2 &&
          queryTokens.every(
            (tok) =>
              entry.fastHaystack.includes(tok) ||
              entry.compactHaystack.includes(tok.replace(CODE_SEPARATORS_RE, '')) ||
              (isArabicQuery && stripArabicPrefixesFromWord(tok).length >= 2 && entry.fastHaystack.includes(stripArabicPrefixesFromWord(tok)))
          )
        ) {
          passesFastGate = true;
        } else if (isArabicQuery && strippedFirst.length >= 2 && entry.fastHaystack.includes(strippedFirst)) {
          passesFastGate = true;
        } else if (compactSwapped.length >= 2 && entry.compactHaystack.includes(compactSwapped)) {
          passesFastGate = true;
        } else if (isArabicQuery && normQuery.length >= 3) {
          // Allow dot-folded Arabic fallback
          const folded = foldArabicDots(stripArabicPrefixes(normQuery));
          if (folded.length >= 3 && foldArabicDots(entry.fastHaystack).includes(folded)) {
            passesFastGate = true;
          }
        }

        if (!passesFastGate) continue;

        const rowScore = scoreNormalizedFields(
          normQuery,
          compactQuery,
          entry.normPrimary,
          entry.normSecondary,
          true,
          swappedQuery
        );

        if (rowScore > 0) {
          scoredCandidates += 1;
          const canDeepLinkToExcelTab = !entry.isStandalone && canExcelLogsTab;
          const dateHint = entry.row.submissionDate || entry.row.replyDate || '';
          const subtitleParts = [
            entry.projectName,
            entry.row.sheetName,
            entry.row.discipline || undefined,
            dateHint || undefined
          ].filter(Boolean);

          excelLogRowsAll.push({
            id: `logrow:${entry.log.id}:${entry.row.sheetIndex}:${entry.row.rowIndex}:${entry.row.code}`,
            category: 'excel-log-rows',
            scope: 'excel-logs',
            title: entry.row.description || entry.row.code || entry.row.sheetName,
            subtitle: subtitleParts.join(' • '),
            codeBadge: entry.row.code || undefined,
            revBadge: entry.row.rev ? `Rev ${entry.row.rev}` : undefined,
            statusCode: entry.row.statusCode,
            isStandalone: entry.isStandalone,
            tabLabel: canDeepLinkToExcelTab ? 'شيت اللوج' : 'معاينة البند',
            score: rowScore,
            target: canDeepLinkToExcelTab
              ? {
                  tabId: 'excel-logs',
                  projectId: entry.log.projectId,
                  logId: entry.log.id,
                  sheetIndex: entry.row.sheetIndex,
                  sheetName: entry.row.sheetName,
                  queryHint: entry.row.code || entry.row.description
                }
              : undefined,
            previewRow: {
              log: entry.log,
              row: entry.row,
              projectName: entry.projectName,
              isStandalone: entry.isStandalone
            }
          });

          if (scoredCandidates >= MAX_SCORED_LOG_ROWS_CANDIDATES) {
            break;
          }
        }
      }
    }

    // 2. Uploaded Excel Log Files & Internal Sheets (Instant metadata search from analysisSummaryJson)
    if (canSearchExcelLogs && accessibleLogs.length > 0) {
      for (const log of accessibleLogs) {
        const standalone = isStandaloneLogProjectId(log.projectId);
        const resolvedProjectName =
          (!standalone && projectNameById.get(log.projectId)) || log.projectName || 'مشروع';
        const canDeepLinkToExcelTab = !standalone && canExcelLogsTab;
        const summary = parseExcelLogAnalysisSummary(log.analysisSummaryJson);

        // File / Project log match
        const fileScore = scoreMatch(
          normQuery,
          compactQuery,
          [log.fileName, resolvedProjectName, log.sourceLabel],
          [log.uploaderName, summary ? summary.sheetNames.join(' ') : ''],
          true,
          swappedQuery
        );
        if (fileScore > 0) {
          const targetTab: AppTabId | null = canDeepLinkToExcelTab
            ? 'excel-logs'
            : canExcelLogsDashboard
              ? 'excel-logs-dashboard'
              : canExcelLogsUploadCenter
                ? 'excel-logs-upload-center'
                : null;

          if (targetTab) {
            excelLogSheetsAll.push({
              id: `logfile:${log.id}`,
              category: 'excel-log-sheets',
              scope: 'excel-logs',
              title: log.fileName,
              subtitle: [
                resolvedProjectName,
                summary ? `${summary.sheetsCount} ورقة • ${summary.totalRows.toLocaleString('en-US')} بند` : undefined
              ]
                .filter(Boolean)
                .join(' • '),
              codeBadge: log.sourceLabel || undefined,
              isStandalone: standalone,
              tabLabel:
                targetTab === 'excel-logs'
                  ? 'شيت اللوج'
                  : targetTab === 'excel-logs-dashboard'
                    ? 'لوحة اللوجات'
                    : 'مركز الرفع',
              score: fileScore,
              target: {
                tabId: targetTab,
                projectId: targetTab === 'excel-logs' ? log.projectId : undefined,
                logId: log.id
              }
            });
          }
        }

        // Individual internal sheet names & lastCode match
        if (summary?.sheets?.length) {
          for (const sheet of summary.sheets) {
            const sheetScore = scoreMatch(
              normQuery,
              compactQuery,
              [sheet.sheetName, sheet.lastCode],
              [resolvedProjectName, log.fileName],
              true,
              swappedQuery
            );
            if (sheetScore > 0) {
              const targetTab: AppTabId | null = canDeepLinkToExcelTab
                ? 'excel-logs'
                : canExcelLogsDashboard
                  ? 'excel-logs-dashboard'
                  : canExcelLogsUploadCenter
                    ? 'excel-logs-upload-center'
                    : null;

              if (targetTab) {
                excelLogSheetsAll.push({
                  id: `logsheet:${log.id}:${sheet.sheetIndex}:${sheet.sheetName}`,
                  category: 'excel-log-sheets',
                  scope: 'excel-logs',
                  title: `${sheet.sheetName} — ${resolvedProjectName}`,
                  subtitle: [
                    `${sheet.totalRows.toLocaleString('en-US')} بند`,
                    `اعتماد ${sheet.approvalRate}%`,
                    sheet.lastCode ? `آخر كود: ${sheet.lastCode}` : undefined
                  ]
                    .filter(Boolean)
                    .join(' • '),
                  codeBadge: sheet.lastCode || sheet.sheetName,
                  isStandalone: standalone,
                  tabLabel: targetTab === 'excel-logs' ? 'شيت اللوج' : 'لوحة اللوجات',
                  score: sheetScore,
                  target: {
                    tabId: targetTab,
                    projectId: targetTab === 'excel-logs' ? log.projectId : undefined,
                    logId: log.id,
                    sheetIndex: sheet.sheetIndex,
                    sheetName: sheet.sheetName
                  }
                });
              }
            }
          }
        }
      }
    }

    // 3. Daily Reports, Report Submittals, and Report Attachments
    if (canSearchReports) {
      for (const r of reports) {
        const accessible = canAccessProject(currentUser, r.projectId) || r.senderId === currentUser.id;
        if (!accessible) continue;

        const reportTab: AppTabId | null = canReportsTab
          ? 'reports'
          : canMySubmissions && r.senderId === currentUser.id
            ? 'my-submissions'
            : null;
        if (!reportTab) continue;

        const reportDateAliases = expandDateSearchAliases(r.reportDate, todayIso, yesterdayIso);
        const reportStatusAliases = getReportStatusSearchAliases(r.status);

        // Daily Report match
        const reportScore = scoreMatch(
          normQuery,
          compactQuery,
          [r.reportDate, r.projectName],
          [reportDateAliases, reportStatusAliases, r.senderName, r.senderEmail, r.notes],
          false,
          swappedQuery
        );
        if (reportScore > 0) {
          dailyReportsAll.push({
            id: `report:${r.id}`,
            category: 'daily-reports',
            scope: 'daily-reports',
            title: `تقرير يومي — ${r.projectName}`,
            subtitle: [r.senderName, r.notes ? r.notes.slice(0, 65) : undefined]
              .filter(Boolean)
              .join(' • '),
            codeBadge: r.reportDate,
            tabLabel: reportTab === 'reports' ? 'التقارير اليومية' : 'تقديماتي',
            score: reportScore,
            target: {
              tabId: reportTab,
              projectId: r.projectId,
              reportId: r.id
            }
          });
        }

        // Submittal / IR / Ref No inside Daily Report
        const works = [...(r.submittedWorks || []), ...(r.receivedWorks || [])];
        const seenSub = new Set<string>();
        for (const item of works) {
          const code = item.submittalNumber?.trim();
          const desc = item.itemDescription?.trim();
          if (!code && !desc) continue;
          const dedupKey = `${(code || '').toLowerCase()}::${item.rev ?? ''}::${(desc || '').slice(0, 30)}`;
          if (seenSub.has(dedupKey)) continue;
          const subScore = scoreMatch(
            normQuery,
            compactQuery,
            [code, desc],
            [r.projectName, getSubmittalStatusSearchAliases(item.status), reportDateAliases, r.senderName],
            true,
            swappedQuery
          );
          if (subScore > 0) {
            seenSub.add(dedupKey);
            reportSubmittalsAll.push({
              id: `sub:report:${r.id}:${dedupKey}`,
              category: 'report-submittals',
              scope: 'daily-reports',
              title: desc || code || 'تقديمة',
              subtitle: `${r.projectName} • ${r.reportDate}`,
              codeBadge: code || undefined,
              revBadge: item.rev ? `Rev ${item.rev}` : undefined,
              statusCode: item.status,
              tabLabel: reportTab === 'reports' ? 'التقارير اليومية' : 'تقديماتي',
              score: subScore,
              target: {
                tabId: reportTab,
                projectId: r.projectId,
                reportId: r.id,
                submittalNumber: code || undefined
              }
            });
          }
        }

        // Daily Report Attachments
        for (const att of r.attachments || []) {
          if (!att?.name) continue;
          const attScore = scoreMatch(
            normQuery,
            compactQuery,
            [att.name],
            [r.projectName, reportDateAliases],
            true,
            swappedQuery
          );
          if (attScore > 0) {
            reportAttachmentsAll.push({
              id: `att:report:${r.id}:${att.id || att.name}`,
              category: 'report-attachments',
              scope: 'daily-reports',
              title: att.name,
              subtitle: `مرفق تقرير يومي • ${r.projectName} • ${r.reportDate}`,
              tabLabel: reportTab === 'reports' ? 'التقارير اليومية' : 'تقديماتي',
              score: attScore,
              target: {
                tabId: reportTab,
                projectId: r.projectId,
                reportId: r.id
              }
            });
          }
        }
      }
    }

    const rawGroups: Array<{
      id: GlobalSearchCategoryId;
      label: string;
      list: SearchResultItem[];
    }> = [
      { id: 'excel-log-rows', label: 'بنود شيتات اللوج المرفوعة', list: excelLogRowsAll },
      { id: 'excel-log-sheets', label: 'ملفات وأوراق شيتات اللوج', list: excelLogSheetsAll },
      { id: 'report-submittals', label: 'تقديمات التقارير اليومية (Submittal / IR)', list: reportSubmittalsAll },
      { id: 'daily-reports', label: 'التقارير اليومية', list: dailyReportsAll },
      { id: 'report-attachments', label: 'مرفقات التقارير اليومية', list: reportAttachmentsAll }
    ];

    const allGroups = rawGroups
      .filter((g) => g.list.length > 0)
      .map((g, orderIdx) => {
        const sorted = [...g.list].sort((a, b) => b.score - a.score);
        return {
          id: g.id,
          label: g.label,
          totalCount: sorted.length,
          topScore: sorted[0]?.score ?? 0,
          orderIdx,
          items: sorted.slice(0, MAX_PER_GROUP)
        };
      })
      .sort((a, b) => (b.topScore !== a.topScore ? b.topScore - a.topScore : a.orderIdx - b.orderIdx))
      .map(({ orderIdx: _orderIdx, ...rest }) => rest);

    const excelLogsTotal = excelLogRowsAll.length + excelLogSheetsAll.length;
    const dailyReportsTotal =
      reportSubmittalsAll.length + dailyReportsAll.length + reportAttachmentsAll.length;

    return {
      allGroups,
      excelLogsTotal,
      dailyReportsTotal
    };
  }, [
    normQuery,
    compactQuery,
    swappedQuery,
    canSearchExcelLogs,
    canSearchReports,
    canExcelLogsTab,
    canExcelLogsDashboard,
    canExcelLogsUploadCenter,
    canReportsTab,
    canMySubmissions,
    preparedLogRows,
    accessibleLogs,
    projectNameById,
    reports,
    currentUser
  ]);

  const groups = useMemo(() => {
    if (scope === 'all') return searchResultsBundle.allGroups;
    if (scope === 'excel-logs') {
      return searchResultsBundle.allGroups.filter(
        (g) => g.id === 'excel-log-rows' || g.id === 'excel-log-sheets'
      );
    }
    return searchResultsBundle.allGroups.filter(
      (g) =>
        g.id === 'report-submittals' ||
        g.id === 'daily-reports' ||
        g.id === 'report-attachments'
    );
  }, [scope, searchResultsBundle.allGroups]);

  const flatItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const itemIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    flatItems.forEach((item, idx) => map.set(item.id, idx));
    return map;
  }, [flatItems]);

  const totalMatches = useMemo(
    () => groups.reduce((sum, g) => sum + g.totalCount, 0),
    [groups]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [normQuery, scope]);

  const closeAll = useCallback(() => {
    setIsDesktopOpen(false);
    setIsMobileModalOpen(false);
  }, []);

  const handleSelect = useCallback(
    (item: SearchResultItem) => {
      recordRecentSearch(query);
      if (item.target) {
        onSelectResult(item.target);
        closeAll();
        setQuery('');
      } else if (item.previewRow) {
        setPreviewModalData(item.previewRow);
        setCopiedCode(false);
        closeAll();
      }
    },
    [onSelectResult, closeAll, query, recordRecentSearch]
  );

  const handleOpenQuickPreview = useCallback(
    (e: React.MouseEvent, preview: ExcelLogRowPreviewData) => {
      e.stopPropagation();
      recordRecentSearch(query);
      setPreviewModalData(preview);
      setCopiedCode(false);
      closeAll();
    },
    [closeAll, query, recordRecentSearch]
  );

  const handleDownloadPreviewLog = async () => {
    if (!previewModalData || isDownloadingPreview) return;
    setIsDownloadingPreview(true);
    try {
      await dataService.downloadSharedExcelLogFile(previewModalData.log);
    } catch {
      // ignore download errors silently in quick preview
    } finally {
      setIsDownloadingPreview(false);
    }
  };

  const handleCopyPreviewCode = async () => {
    const text = previewModalData?.row.code || previewModalData?.row.baseCode;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (window.innerWidth < 768) {
          setIsMobileModalOpen(true);
        } else {
          desktopInputRef.current?.focus();
          setIsDesktopOpen(true);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Click outside desktop dropdown
  useEffect(() => {
    if (!isDesktopOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (desktopContainerRef.current && !desktopContainerRef.current.contains(e.target as Node)) {
        setIsDesktopOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isDesktopOpen]);

  // Autofocus mobile modal input
  useEffect(() => {
    if (isMobileModalOpen) {
      const timer = setTimeout(() => {
        mobileInputRef.current?.focus();
      }, 30);
      return () => clearTimeout(timer);
    }
  }, [isMobileModalOpen]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAll();
      return;
    }
    if (flatItems.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIsDesktopOpen(true);
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const targetItem = flatItems[activeIndex] || flatItems[0];
      if (targetItem) handleSelect(targetItem);
    }
  };

  const renderScopeBar = () => (
    <div className="px-3 py-2 border-b border-slate-100 dark:border-[#262626] bg-slate-50/70 dark:bg-[#121215] flex flex-wrap items-center justify-between gap-2">
      <div className="inline-flex items-center gap-1 bg-slate-200/70 dark:bg-[#1A1A1F] p-0.5 rounded-lg">
        <button
          type="button"
          onClick={() => setScope('all')}
          className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
            scope === 'all'
              ? 'bg-white dark:bg-[#F5B301] text-slate-900 dark:text-[#0A0A0A] shadow-xs'
              : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          الكل
          {normQuery && (
            <span className="mr-1 text-[10px] opacity-80 tabular-nums">
              ({searchResultsBundle.excelLogsTotal + searchResultsBundle.dailyReportsTotal})
            </span>
          )}
        </button>
        {canSearchExcelLogs && (
          <button
            type="button"
            onClick={() => setScope('excel-logs')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
              scope === 'excel-logs'
                ? 'bg-white dark:bg-[#F5B301] text-slate-900 dark:text-[#0A0A0A] shadow-xs'
                : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileSpreadsheet className="w-3 h-3" />
            <span>شيتات اللوج</span>
            {normQuery && (
              <span className="text-[10px] opacity-80 tabular-nums">
                ({searchResultsBundle.excelLogsTotal})
              </span>
            )}
          </button>
        )}
        {canSearchReports && (
          <button
            type="button"
            onClick={() => setScope('daily-reports')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
              scope === 'daily-reports'
                ? 'bg-white dark:bg-[#F5B301] text-slate-900 dark:text-[#0A0A0A] shadow-xs'
                : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileText className="w-3 h-3" />
            <span>التقارير اليومية</span>
            {normQuery && (
              <span className="text-[10px] opacity-80 tabular-nums">
                ({searchResultsBundle.dailyReportsTotal})
              </span>
            )}
          </button>
        )}
      </div>

      {canSearchExcelLogs && indexStats.totalLogs > 0 && (
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 dark:text-[#A1A1AA]">
          {syncProgress?.isSyncing ? (
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-[#F5B301]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>
                فهرسة اللوجات ({syncProgress.completed}/{syncProgress.total})
              </span>
            </span>
          ) : (
            <>
              <span className="tabular-nums">
                مُفهرس: {indexStats.indexedLogs}/{indexStats.totalLogs} لوج
                {indexStats.totalRows > 0
                  ? ` (${indexStats.totalRows.toLocaleString('en-US')} بند)`
                  : ''}
              </span>
              <button
                type="button"
                onClick={() => triggerIndexSync(true)}
                title="إعادة فهرسة شيتات اللوج المرفوعة"
                className="p-1 rounded-md hover:bg-slate-200/80 dark:hover:bg-[#26262C] text-slate-500 hover:text-slate-800 dark:text-[#A1A1AA] dark:hover:text-[#F5B301] transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );

  const renderResultsList = () => {
    if (!normQuery) {
      return (
        <div>
          {renderScopeBar()}
          <div className="p-3 space-y-2.5">
            {recentSearches.length > 0 && (
              <div className="space-y-1.5">
                <div className="px-1.5 flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    <span>آخر عمليات البحث</span>
                  </span>
                  <button
                    type="button"
                    onClick={clearRecentSearches}
                    className="text-[11px] font-semibold text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                  >
                    مسح الكل
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 px-1">
                  {recentSearches.map((term) => (
                    <div
                      key={term}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-[#1A1A1F] border border-slate-200/80 dark:border-[#2C2C34] text-xs text-slate-700 dark:text-slate-200 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(term);
                          setIsDesktopOpen(true);
                        }}
                        className="px-2.5 py-1 hover:bg-blue-50 dark:hover:bg-[#F5B301]/15 hover:text-blue-700 dark:hover:text-[#F5B301] font-semibold cursor-pointer transition-colors"
                      >
                        {term}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRecentSearch(term);
                        }}
                        aria-label={`حذف ${term}`}
                        className="pl-1.5 pr-1 py-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="px-2 py-2.5 text-center text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              ابحث داخل <span className="font-bold text-slate-700 dark:text-[#F5B301]">شيتات اللوج المرفوعة</span> و<span className="font-bold text-slate-700 dark:text-slate-200">التقارير اليومية</span> برقم الكود (<span dir="ltr" className="font-mono font-bold">IR / SD / MS / RFI</span>)، الوصف، اسم الورقة، الحالة (<span className="font-bold">معتمد / معلق / مرفوض</span>)، أو التاريخ (<span className="font-bold">اليوم / أمس</span>).
            </div>
          </div>
        </div>
      );
    }

    if (groups.length === 0) {
      return (
        <div>
          {renderScopeBar()}
          <div className="px-4 py-8 text-center">
            <Search className="w-7 h-7 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
            <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
              لا توجد نتائج مطابقة لـ «{query.trim()}»
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              {syncProgress?.isSyncing
                ? 'جاري استكمال فهرسة شيتات اللوج، ستظهر النتائج تلقائياً فور اكتمال الفهرسة...'
                : 'جرّب البحث بجزء من الكود أو كلمة أخرى، أو بدّل بين شيتات اللوج والتقارير اليومية.'}
            </p>
          </div>
        </div>
      );
    }

    return (
      <div>
        {renderScopeBar()}
        <div className="divide-y divide-slate-100 dark:divide-[#242429]">
          {groups.map((group) => (
            <div key={group.id} className="py-1.5">
              <div className="px-3.5 py-1 flex items-center justify-between gap-2 text-[11px] font-bold text-slate-500 dark:text-[#A1A1AA]">
                <span>{group.label}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1E1E24] text-slate-600 dark:text-slate-300 tabular-nums">
                  {group.totalCount}
                </span>
              </div>
              <div className="space-y-0.5 px-1.5">
                {group.items.map((item) => {
                  const idx = itemIndexMap.get(item.id) ?? -1;
                  const isActive = idx === activeIndex;
                  const statusMeta = getStatusBadgeMeta(item.statusCode);
                  return (
                    <div
                      key={item.id}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(item)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelect(item);
                        }
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-right transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-blue-50 dark:bg-[#F5B301]/12 text-blue-950 dark:text-[#F4F4F5]'
                          : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#18181D]'
                      }`}
                    >
                      <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#1E1E24] flex items-center justify-center shrink-0">
                        {getCategoryIcon(item.category)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          {item.codeBadge && (
                            <span
                              dir="ltr"
                              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#23232B] border border-slate-200/80 dark:border-[#34343F] text-[10px] font-mono font-bold text-slate-800 dark:text-[#F5B301] shrink-0"
                            >
                              {item.codeBadge}
                            </span>
                          )}
                          {statusMeta && (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-extrabold shrink-0 ${statusMeta.className}`}
                            >
                              {statusMeta.label}
                            </span>
                          )}
                          {item.revBadge && (
                            <span
                              dir="ltr"
                              className="px-1 py-0.5 rounded bg-slate-100 dark:bg-[#1E1E24] text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-400 shrink-0"
                            >
                              {item.revBadge}
                            </span>
                          )}
                          {item.isStandalone && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 text-[9px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                              <CloudUpload className="w-2.5 h-2.5" />
                              مركز الرفع
                            </span>
                          )}
                          <span
                            dir={item.category === 'report-attachments' ? 'ltr' : 'auto'}
                            className={`text-xs font-bold truncate ${
                              item.category === 'report-attachments' ? 'font-mono' : ''
                            }`}
                          >
                            {item.title}
                          </span>
                        </div>
                        {item.subtitle && (
                          <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] truncate mt-0.5">
                            {item.subtitle}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0 text-[10px] font-bold text-slate-500 dark:text-[#A1A1AA]">
                        {item.previewRow && item.target && (
                          <button
                            type="button"
                            onClick={(e) => handleOpenQuickPreview(e, item.previewRow!)}
                            title="معاينة سريعة لتفاصيل البند"
                            className="p-1 rounded-md hover:bg-slate-200/80 dark:hover:bg-[#2A2A32] text-slate-500 hover:text-blue-700 dark:text-[#A1A1AA] dark:hover:text-[#F5B301] transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <span className="hidden sm:inline">{item.tabLabel}</span>
                        <ArrowUpLeft className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="px-3.5 py-2 bg-slate-50/80 dark:bg-[#121215] flex items-center justify-between text-[11px] text-slate-500 dark:text-[#A1A1AA]">
            <span>
              إجمالي النتائج:{' '}
              <strong className="text-slate-700 dark:text-slate-200 tabular-nums">
                {totalMatches}
              </strong>
            </span>
            <span className="hidden sm:inline">↑↓ للتنقل • Enter للفتح • Esc للإغلاق</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop / Tablet Inline Search Bar */}
      <div
        ref={desktopContainerRef}
        className="hidden md:block relative flex-1 min-w-0 max-w-md mx-1 lg:mx-3"
      >
        <div
          className={`flex items-center gap-2 h-9 px-3 rounded-xl border transition-all ${
            isDesktopOpen
              ? 'bg-white dark:bg-[#16161B] border-blue-500 dark:border-[#F5B301] ring-2 ring-blue-500/20 dark:ring-[#F5B301]/20'
              : 'bg-slate-100/90 dark:bg-[#141418] border-slate-200/80 dark:border-[#26262C] hover:border-slate-300 dark:hover:border-[#3A3A44]'
          }`}
        >
          <Search className="w-4 h-4 text-slate-400 dark:text-[#A1A1AA] shrink-0" />
          <input
            ref={desktopInputRef}
            type="text"
            value={query}
            onFocus={() => setIsDesktopOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsDesktopOpen(true);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="بحث في شيتات اللوج والتقارير اليومية..."
            aria-label="بحث في شيتات اللوج المرفوعة والتقارير اليومية"
            className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          {syncProgress?.isSyncing && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500 dark:text-[#F5B301] shrink-0" />
          )}
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                desktopInputRef.current?.focus();
              }}
              className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
              aria-label="مسح البحث"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd
              dir="ltr"
              className="hidden xl:inline-flex items-center px-1.5 py-0.5 rounded bg-white/80 dark:bg-[#1E1E24] border border-slate-200 dark:border-[#2E2E36] text-[10px] font-mono font-bold text-slate-400 shrink-0"
            >
              Ctrl+K
            </kbd>
          )}
        </div>

        {isDesktopOpen && (
          <div className="absolute top-full mt-2 right-0 w-[min(94vw,600px)] max-h-[72vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#101014] border border-slate-200 dark:border-[#26262E] shadow-2xl z-50">
            {renderResultsList()}
          </div>
        )}
      </div>

      {/* Mobile Compact Search Trigger */}
      <button
        type="button"
        onClick={() => setIsMobileModalOpen(true)}
        className="md:hidden w-7 h-7 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg sm:rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors touch-manipulation shrink-0 cursor-pointer"
        aria-label="بحث في شيتات اللوج والتقارير اليومية"
        title="بحث في شيتات اللوج والتقارير اليومية"
      >
        <Search className="w-4 h-4 sm:w-5 sm:h-5" />
      </button>

      {/* Mobile Full-Width Search Overlay */}
      {isMobileModalOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden bg-slate-950/65 backdrop-blur-xs flex flex-col p-3"
          onClick={closeAll}
        >
          <div
            className="w-full max-h-[86vh] flex flex-col rounded-2xl bg-white dark:bg-[#101014] border border-slate-200 dark:border-[#26262E] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-b border-slate-200 dark:border-[#26262E] flex items-center gap-2">
              <Search className="w-4 h-4 text-blue-600 dark:text-[#F5B301] shrink-0" />
              <input
                ref={mobileInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="بحث في شيتات اللوج والتقارير اليومية..."
                aria-label="بحث في شيتات اللوج المرفوعة والتقارير اليومية"
                className="w-full min-w-0 bg-transparent text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    mobileInputRef.current?.focus();
                  }}
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  aria-label="مسح البحث"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={closeAll}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1E1E24] text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
              >
                إغلاق
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{renderResultsList()}</div>
          </div>
        </div>
      )}

      {/* Quick Row Preview Modal (for Standalone Upload Center logs or quick peek) */}
      {previewModalData && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setPreviewModalData(null)}
        >
          <div
            className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#121216] border border-slate-200 dark:border-[#2A2A34] shadow-2xl overflow-hidden text-right"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-[#24242E] flex items-start justify-between gap-3 bg-slate-50/80 dark:bg-[#16161C]">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <FileSpreadsheet className="w-4 h-4 text-amber-600 dark:text-[#F5B301] shrink-0" />
                  <span className="text-xs font-extrabold text-slate-900 dark:text-[#F4F4F5] truncate">
                    تفاصيل بند شيت اللوج
                  </span>
                  {previewModalData.isStandalone && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                      <CloudUpload className="w-3 h-3" />
                      مشروع مستقل (مركز الرفع)
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] mt-1 truncate">
                  {previewModalData.projectName} • {previewModalData.log.fileName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModalData(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#24242E] transition-colors cursor-pointer shrink-0"
                aria-label="إغلاق المعاينة"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 space-y-3.5 max-h-[68vh] overflow-y-auto">
              {/* Primary Code + Status strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-[#18181F] border border-slate-200/80 dark:border-[#282832]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    dir="ltr"
                    className="text-sm font-mono font-extrabold text-slate-900 dark:text-[#F5B301]"
                  >
                    {previewModalData.row.code || 'بدون كود'}
                  </span>
                  {previewModalData.row.rev && (
                    <span
                      dir="ltr"
                      className="px-2 py-0.5 rounded bg-slate-200/80 dark:bg-[#24242E] text-[11px] font-mono font-bold text-slate-700 dark:text-slate-300"
                    >
                      Rev {previewModalData.row.rev}
                    </span>
                  )}
                  {previewModalData.row.code && (
                    <button
                      type="button"
                      onClick={() => void handleCopyPreviewCode()}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#2A2A36] cursor-pointer transition-colors"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-500" />
                          <span>تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>نسخ</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg border text-xs font-extrabold ${
                    getStatusBadgeMeta(previewModalData.row.statusCode)?.className ||
                    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700'
                  }`}
                >
                  {getStatusFullArabicLabel(previewModalData.row.statusCode)}
                </span>
              </div>

              {/* Description */}
              {previewModalData.row.description && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-[#A1A1AA]">
                    وصف البند
                  </div>
                  <p className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-[#F4F4F5] leading-relaxed bg-slate-50/70 dark:bg-[#16161C] p-3 rounded-xl border border-slate-200/70 dark:border-[#24242E]">
                    {previewModalData.row.description}
                  </p>
                </div>
              )}

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#16161C] border border-slate-200/70 dark:border-[#24242E]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A1A1AA]">الورقة الداخلية</div>
                  <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                    {previewModalData.row.sheetName}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#16161C] border border-slate-200/70 dark:border-[#24242E]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A1A1AA]">التخصص</div>
                  <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                    {previewModalData.row.discipline || '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#16161C] border border-slate-200/70 dark:border-[#24242E]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A1A1AA]">رقم الصف في الشيت</div>
                  <div className="text-xs font-mono font-extrabold text-slate-800 dark:text-slate-100 mt-0.5">
                    #{previewModalData.row.rowIndex}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#16161C] border border-slate-200/70 dark:border-[#24242E]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A1A1AA]">تاريخ التقديم</div>
                  <div dir="ltr" className="text-xs font-mono font-bold text-slate-800 dark:text-slate-100 mt-0.5 text-right">
                    {previewModalData.row.submissionDate || '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#16161C] border border-slate-200/70 dark:border-[#24242E]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A1A1AA]">تاريخ الرد</div>
                  <div dir="ltr" className="text-xs font-mono font-bold text-slate-800 dark:text-slate-100 mt-0.5 text-right">
                    {previewModalData.row.replyDate || '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50/70 dark:bg-[#16161C] border border-slate-200/70 dark:border-[#24242E]">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-[#A1A1AA]">الموقع / المنطقة</div>
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                    {previewModalData.row.location || '—'}
                  </div>
                </div>
              </div>

              {previewModalData.row.remarks && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-[#A1A1AA]">ملاحظات</div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-[#16161C] p-2.5 rounded-xl border border-slate-200/70 dark:border-[#24242E]">
                    {previewModalData.row.remarks}
                  </p>
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div className="px-4 py-3 border-t border-slate-200 dark:border-[#24242E] bg-slate-50/80 dark:bg-[#16161C] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {!previewModalData.isStandalone && canExcelLogsTab && (
                  <button
                    type="button"
                    onClick={() => {
                      const d = previewModalData;
                      setPreviewModalData(null);
                      onSelectResult({
                        tabId: 'excel-logs',
                        projectId: d.log.projectId,
                        logId: d.log.id,
                        sheetIndex: d.row.sheetIndex,
                        sheetName: d.row.sheetName,
                        queryHint: d.row.code || d.row.description
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-[#F5B301] dark:hover:bg-[#E0A400] text-white dark:text-[#0A0A0A] text-xs font-extrabold cursor-pointer transition-colors"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>فتح في شيت اللوج</span>
                  </button>
                )}
                {canExcelLogsDashboard && (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewModalData(null);
                      onSelectResult({ tabId: 'excel-logs-dashboard' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-200/80 hover:bg-slate-200 dark:bg-[#22222C] dark:hover:bg-[#2B2B38] text-slate-800 dark:text-slate-100 text-xs font-bold cursor-pointer transition-colors"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>لوحة تحليل اللوجات</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownloadPreviewLog()}
                  disabled={isDownloadingPreview}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-[#343440] bg-white dark:bg-[#18181F] hover:bg-slate-50 dark:hover:bg-[#20202A] text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer transition-colors disabled:opacity-60"
                >
                  {isDownloadingPreview ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>تحميل الشيت</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModalData(null)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer transition-colors"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
