import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Search,
  X,
  Building2,
  FileText,
  CheckSquare,
  User,
  Paperclip,
  Hash,
  ArrowUpLeft,
  History
} from 'lucide-react';
import {
  AppTabId,
  DailyReport,
  ExecutedWork,
  PersonalExpense,
  Project,
  ProjectReviewItem,
  ProjectTask,
  SiteDeliverable,
  SubmittalStatusCode,
  UserProfile
} from '../../types';
import { canAccessProject, canAccessTab } from '../../utils/accessControl';

export type GlobalSearchCategoryId =
  | 'submittals'
  | 'projects'
  | 'reports'
  | 'tasks'
  | 'users'
  | 'attachments';

export interface GlobalSearchResultTarget {
  tabId: AppTabId;
  projectId?: string;
  reportId?: string;
  submittalNumber?: string;
  taskId?: string;
  queryHint?: string;
  section?: 'boq' | 'daily';
}

interface SearchResultItem {
  id: string;
  category: GlobalSearchCategoryId;
  title: string;
  subtitle?: string;
  codeBadge?: string;
  tabLabel: string;
  score: number;
  target: GlobalSearchResultTarget;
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
  tasks: ProjectTask[];
  users: UserProfile[];
  siteDeliverables: SiteDeliverable[];
  executedWorks: ExecutedWork[];
  personalExpenses: PersonalExpense[];
  projectReviews: ProjectReviewItem[];
  onSelectResult: (target: GlobalSearchResultTarget) => void;
}

const MAX_PER_GROUP = 5;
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

/**
 * Strips common Arabic definite/conjunction prefixes ("ال", "وال", "بال", "كال", "فال", "لل")
 * from individual words so "الماسه" matches "ماسه", "التقرير" matches "تقرير", etc.
 */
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

/**
 * Relaxes common single-dot Arabic letter confusions (e.g. س/ش, د/ذ, ر/ز, ص/ض, ط/ظ, ع/غ, ف/ق, ح/خ, ت/ث)
 * so typing without dots or with a minor dot typo still finds the right record.
 */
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

/**
 * Converts text mistyped in the wrong keyboard language (Arabic ↔ US QWERTY English),
 * e.g. "هق" → "ir", "سيهق" → "sdir", "hpl]" → "احمد".
 */
function swapKeyboardLayout(raw: string): string {
  const input = (raw || '').trim();
  if (!input) return '';
  const hasArabic = /[\u0600-\u06FF]/.test(input);
  const hasLatin = /[a-zA-Z]/.test(input);
  // Only swap when clearly typed in a single layout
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

function getTaskStatusSearchAliases(task: ProjectTask, todayIso: string): string {
  const tokens: string[] = [];
  if (task.status === 'done') {
    tokens.push('مكتمل مكتملة منجز منتهي تم done completed');
  } else if (task.status === 'in_progress') {
    tokens.push('قيد التنفيذ جاري شغال مفتوح open in progress');
  } else {
    tokens.push('معلق منتظر قيد الانتظار مفتوح open pending');
  }
  if (task.status !== 'done' && task.deadline && task.deadline < todayIso) {
    tokens.push('متاخر متأخر متاخره متأخرة تاخير تأخير overdue late');
  }
  if (task.priority === 'urgent') {
    tokens.push('عاجل مهم هام urgent priority');
  }
  return tokens.join(' ');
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

  // Tier scores: primary fields always outrank secondary fields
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
    // 1. Exact & prefix direct matches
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

    // 2. Direct substring (word-start preferred over mid-word)
    const idx = norm.indexOf(normQuery);
    if (idx !== -1) {
      const prevChar = idx > 0 ? norm[idx - 1] : ' ';
      const isWordStart = /[\s_\-./\\]/.test(prevChar);
      const candidate = isWordStart ? wordStartScore : substrScore;
      if (candidate > best) best = candidate;
      continue;
    }

    // 3. Definite-article tolerant match (ال / وال / بال / لل ...)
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

    // 4. Space/separator-insensitive substring match ("عبدالله" ↔ "عبد الله", "IR-001" ↔ "IR_001")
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

    // 5. Dot-relaxed Arabic fallback for queries >= 3 chars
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

  // Only check secondary if we don't already have a stronger primary match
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

  // Multi-word cross-field token match (order-independent, prefix & dot tolerant)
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

/**
 * Returns a relevance score (> 0 if matched, 0 if no match):
 * - Primary exact/prefix/partial matches rank highest (1000..360)
 * - Secondary & multi-word matches follow (340..160)
 * - Keyboard-layout-swapped matches always rank last (<= 140)
 */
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

  if (normPrimary.length === 0 && normSecondary.length === 0) return 0;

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
      // Scale into [10..140] so keyboard-swap fallbacks always appear after direct/tolerant matches
      return Math.max(10, Math.floor(rawSwapped * 0.14));
    }
  }

  return 0;
}

function getCategoryIcon(category: GlobalSearchCategoryId) {
  switch (category) {
    case 'submittals':
      return <Hash className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
    case 'projects':
      return <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
    case 'reports':
      return <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    case 'tasks':
      return <CheckSquare className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
    case 'users':
      return <User className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />;
    case 'attachments':
      return <Paperclip className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />;
  }
}

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({
  currentUser,
  projects,
  reports,
  tasks,
  users,
  siteDeliverables,
  executedWorks,
  personalExpenses,
  projectReviews,
  onSelectResult
}) => {
  const [query, setQuery] = useState('');
  const [isDesktopOpen, setIsDesktopOpen] = useState(false);
  const [isMobileModalOpen, setIsMobileModalOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());

  const desktopContainerRef = useRef<HTMLDivElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);

  const isAdmin = currentUser.role === 'admin';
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

  const groups: SearchGroup[] = useMemo(() => {
    if (!normQuery) return [];

    const todayIso = getLocalIsoDateOffset(0);
    const yesterdayIso = getLocalIsoDateOffset(-1);

    const canReports = canAccessTab(currentUser, 'reports');
    const canProjectsTab = canAccessTab(currentUser, 'projects');
    const canDeliverables = canAccessTab(currentUser, 'site-deliverables');
    const canExecuted = canAccessTab(currentUser, 'executed-works');
    const canTasksTab = canAccessTab(currentUser, isAdmin ? 'tasks' : 'my-tasks');
    const canUsersTab = canAccessTab(currentUser, 'users');
    const canMySubmissions = canAccessTab(currentUser, 'my-submissions');
    const canMyExpenses = canAccessTab(currentUser, 'my-expenses');
    const canProjectReviews = canAccessTab(currentUser, 'project-reviews');

    const resolveProjectLandingTab = (): AppTabId | null => {
      if (canReports) return 'reports';
      if (canDeliverables) return 'site-deliverables';
      if (canExecuted) return 'executed-works';
      if (canAccessTab(currentUser, 'submittal-tracker')) return 'submittal-tracker';
      if (canAccessTab(currentUser, 'excel-logs')) return 'excel-logs';
      if (canProjectsTab) return 'projects';
      return null;
    };

    const submittalsAll: SearchResultItem[] = [];
    const projectsAll: SearchResultItem[] = [];
    const reportsAll: SearchResultItem[] = [];
    const tasksAll: SearchResultItem[] = [];
    const usersAll: SearchResultItem[] = [];
    const attachmentsAll: SearchResultItem[] = [];

    // 1. Projects
    const projectTargetTab = resolveProjectLandingTab();
    if (projectTargetTab) {
      for (const p of projects) {
        if (!canAccessProject(currentUser, p.id)) continue;
        const score = scoreMatch(
          normQuery,
          compactQuery,
          [p.name, p.code],
          [p.location, p.clientName],
          true,
          swappedQuery
        );
        if (score > 0) {
          projectsAll.push({
            id: `project:${p.id}`,
            category: 'projects',
            title: p.name,
            subtitle: [p.location, p.clientName].filter(Boolean).join(' • ') || undefined,
            codeBadge: p.code || undefined,
            score,
            tabLabel:
              projectTargetTab === 'reports'
                ? 'التقارير'
                : projectTargetTab === 'site-deliverables'
                  ? 'استلامات الموقع'
                  : projectTargetTab === 'executed-works'
                    ? 'الأعمال المنفذة'
                    : projectTargetTab === 'submittal-tracker'
                      ? 'تتبع التقديمات'
                      : projectTargetTab === 'excel-logs'
                        ? 'شيت اللوج'
                        : 'إدارة المشاريع',
            target: {
              tabId: projectTargetTab,
              projectId: projectTargetTab === 'projects' ? undefined : p.id
            }
          });
        }
      }
    }

    // 2. Reports, Report Submittals, and Report Attachments
    for (const r of reports) {
      const accessible = canAccessProject(currentUser, r.projectId) || r.senderId === currentUser.id;
      if (!accessible) continue;

      const reportTab: AppTabId | null = canReports
        ? 'reports'
        : canMySubmissions && r.senderId === currentUser.id
          ? 'my-submissions'
          : null;

      if (reportTab) {
        // Daily Report match (includes flexible dates & status keywords)
        const reportDateAliases = expandDateSearchAliases(r.reportDate, todayIso, yesterdayIso);
        const reportStatusAliases = getReportStatusSearchAliases(r.status);
        const reportScore = scoreMatch(
          normQuery,
          compactQuery,
          [r.reportDate],
          [r.projectName, reportDateAliases, reportStatusAliases, r.senderName, r.senderEmail, r.notes],
          false,
          swappedQuery
        );
        if (reportScore > 0) {
          reportsAll.push({
            id: `report:${r.id}`,
            category: 'reports',
            title: `تقرير يومي — ${r.projectName}`,
            subtitle: [r.senderName, r.notes ? r.notes.slice(0, 60) : undefined]
              .filter(Boolean)
              .join(' • '),
            codeBadge: r.reportDate,
            score: reportScore,
            tabLabel: reportTab === 'reports' ? 'التقارير' : 'تقديماتي',
            target: {
              tabId: reportTab,
              projectId: r.projectId,
              reportId: r.id
            }
          });
        }

        // Submittal / IR / Ref No inside report
        const works = [...(r.submittedWorks || []), ...(r.receivedWorks || [])];
        const seenSub = new Set<string>();
        for (const item of works) {
          const code = item.submittalNumber?.trim();
          if (!code) continue;
          const dedupKey = `${code.toLowerCase()}::${item.rev ?? ''}`;
          if (seenSub.has(dedupKey)) continue;
          const subScore = scoreMatch(
            normQuery,
            compactQuery,
            [code, item.itemDescription],
            [getSubmittalStatusSearchAliases(item.status), reportDateAliases],
            true,
            swappedQuery
          );
          if (subScore > 0) {
            seenSub.add(dedupKey);
            submittalsAll.push({
              id: `sub:report:${r.id}:${dedupKey}`,
              category: 'submittals',
              title: item.itemDescription || code,
              subtitle: `${r.projectName} • ${r.reportDate}`,
              codeBadge: code,
              score: subScore,
              tabLabel: reportTab === 'reports' ? 'التقارير' : 'تقديماتي',
              target: {
                tabId: reportTab,
                projectId: r.projectId,
                reportId: r.id,
                submittalNumber: code
              }
            });
          }
        }

        // Report Attachments
        for (const att of r.attachments || []) {
          if (!att?.name) continue;
          const attScore = scoreMatch(normQuery, compactQuery, [att.name], [], true, swappedQuery);
          if (attScore > 0) {
            attachmentsAll.push({
              id: `att:report:${r.id}:${att.id || att.name}`,
              category: 'attachments',
              title: att.name,
              subtitle: `مرفق تقرير • ${r.projectName} • ${r.reportDate}`,
              score: attScore,
              tabLabel: reportTab === 'reports' ? 'التقارير' : 'تقديماتي',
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

    // 3. Site Deliverables (submittalNumber + fileName)
    if (canDeliverables) {
      for (const d of siteDeliverables) {
        const accessible = canAccessProject(currentUser, d.projectId) || d.senderId === currentUser.id;
        if (!accessible) continue;

        if (d.submittalNumber) {
          const delivScore = scoreMatch(
            normQuery,
            compactQuery,
            [d.submittalNumber, d.title],
            [],
            true,
            swappedQuery
          );
          if (delivScore > 0) {
            submittalsAll.push({
              id: `sub:deliv:${d.id}`,
              category: 'submittals',
              title: d.title || d.submittalNumber,
              subtitle: `استلامات الموقع • ${d.projectName}`,
              codeBadge: d.submittalNumber,
              score: delivScore,
              tabLabel: 'استلامات الموقع',
              target: {
                tabId: 'site-deliverables',
                projectId: d.projectId,
                queryHint: d.submittalNumber
              }
            });
          }
        }

        if (d.fileName) {
          const fileScore = scoreMatch(normQuery, compactQuery, [d.fileName], [], true, swappedQuery);
          if (fileScore > 0) {
            attachmentsAll.push({
              id: `att:deliv:${d.id}`,
              category: 'attachments',
              title: d.fileName,
              subtitle: `استلامات الموقع • ${d.projectName}`,
              codeBadge: d.submittalNumber || undefined,
              score: fileScore,
              tabLabel: 'استلامات الموقع',
              target: {
                tabId: 'site-deliverables',
                projectId: d.projectId,
                queryHint: d.fileName
              }
            });
          }
        }
      }
    }

    // 4. Executed Works (relatedSubmittalNumber + attachments)
    if (canExecuted) {
      for (const w of executedWorks) {
        if (!canAccessProject(currentUser, w.projectId)) continue;

        if (w.relatedSubmittalNumber) {
          const workScore = scoreMatch(
            normQuery,
            compactQuery,
            [w.relatedSubmittalNumber, w.workDescription],
            [expandDateSearchAliases(w.workDate, todayIso, yesterdayIso)],
            true,
            swappedQuery
          );
          if (workScore > 0) {
            submittalsAll.push({
              id: `sub:work:${w.id}`,
              category: 'submittals',
              title: w.workDescription || w.relatedSubmittalNumber,
              subtitle: `الأعمال المنفذة • ${w.projectName} • ${w.workDate}`,
              codeBadge: w.relatedSubmittalNumber,
              score: workScore,
              tabLabel: 'الأعمال المنفذة',
              target: {
                tabId: 'executed-works',
                projectId: w.projectId,
                section: 'daily',
                queryHint: w.relatedSubmittalNumber
              }
            });
          }
        }

        for (const att of w.attachments || []) {
          if (!att?.name) continue;
          const attScore = scoreMatch(normQuery, compactQuery, [att.name], [], true, swappedQuery);
          if (attScore > 0) {
            attachmentsAll.push({
              id: `att:work:${w.id}:${att.id || att.name}`,
              category: 'attachments',
              title: att.name,
              subtitle: `الأعمال المنفذة • ${w.projectName} • ${w.workDate}`,
              score: attScore,
              tabLabel: 'الأعمال المنفذة',
              target: {
                tabId: 'executed-works',
                projectId: w.projectId,
                section: 'daily',
                queryHint: att.name
              }
            });
          }
        }
      }
    }

    // 5. Tasks + Task Attachments
    if (canTasksTab) {
      const targetTaskTab: AppTabId = isAdmin ? 'tasks' : 'my-tasks';
      for (const t of tasks) {
        const accessible =
          canAccessProject(currentUser, t.projectId) &&
          (isAdmin || !t.assignedToUserId || t.assignedToUserId === currentUser.id);
        if (!accessible) continue;

        const taskScore = scoreMatch(
          normQuery,
          compactQuery,
          [t.title],
          [
            t.description,
            t.projectName,
            t.assignedToUserName,
            getTaskStatusSearchAliases(t, todayIso),
            expandDateSearchAliases(t.deadline, todayIso, yesterdayIso)
          ],
          false,
          swappedQuery
        );
        if (taskScore > 0) {
          tasksAll.push({
            id: `task:${t.id}`,
            category: 'tasks',
            title: t.title,
            subtitle: [t.projectName, t.assignedToUserName].filter(Boolean).join(' • '),
            codeBadge: t.deadline || undefined,
            score: taskScore,
            tabLabel: 'المهام',
            target: {
              tabId: targetTaskTab,
              projectId: isAdmin ? t.projectId : undefined,
              taskId: t.id,
              queryHint: t.title
            }
          });
        }

        for (const att of t.attachments || []) {
          if (!att?.name) continue;
          const attScore = scoreMatch(normQuery, compactQuery, [att.name], [], true, swappedQuery);
          if (attScore > 0) {
            attachmentsAll.push({
              id: `att:task:${t.id}:${att.id}`,
              category: 'attachments',
              title: att.name,
              subtitle: `مرفق مهمة • ${t.title}`,
              score: attScore,
              tabLabel: 'المهام',
              target: {
                tabId: targetTaskTab,
                projectId: isAdmin ? t.projectId : undefined,
                taskId: t.id,
                queryHint: t.title
              }
            });
          }
        }
      }
    }

    // 6. Users / Engineers (Admin users tab)
    if (canUsersTab) {
      for (const u of users) {
        const userScore = scoreMatch(
          normQuery,
          compactQuery,
          [u.displayName],
          [u.email, u.jobTitle, u.phone],
          false,
          swappedQuery
        );
        if (userScore > 0) {
          usersAll.push({
            id: `user:${u.id}`,
            category: 'users',
            title: u.displayName,
            subtitle: [u.jobTitle, u.email].filter(Boolean).join(' • '),
            codeBadge: u.role === 'admin' ? 'Admin' : 'Site',
            score: userScore,
            tabLabel: 'إدارة المستخدمين',
            target: {
              tabId: 'users',
              queryHint: u.displayName
            }
          });
        }
      }
    }

    // 7. Expense Receipts & Project Review Attachments
    if (canMyExpenses) {
      for (const exp of personalExpenses) {
        if (!isAdmin && exp.userId !== currentUser.id) continue;
        const receiptName = exp.receipt?.name;
        if (receiptName) {
          const expScore = scoreMatch(
            normQuery,
            compactQuery,
            [receiptName],
            [exp.description, expandDateSearchAliases(exp.expenseDate, todayIso, yesterdayIso)],
            true,
            swappedQuery
          );
          if (expScore > 0) {
            attachmentsAll.push({
              id: `att:expense:${exp.id}`,
              category: 'attachments',
              title: receiptName,
              subtitle: `إيصال مصروف • ${exp.description}`,
              codeBadge: exp.expenseDate,
              score: expScore,
              tabLabel: 'مصاريفي',
              target: { tabId: 'my-expenses' }
            });
          }
        }
      }
    }

    if (canProjectReviews) {
      for (const item of projectReviews) {
        const attName = item.reportAttachment?.name;
        if (!attName) continue;
        const revScore = scoreMatch(
          normQuery,
          compactQuery,
          [attName],
          [item.itemName, item.projectName],
          true,
          swappedQuery
        );
        if (revScore > 0) {
          attachmentsAll.push({
            id: `att:review:${item.id}`,
            category: 'attachments',
            title: attName,
            subtitle: `المراجعة والتقارير • ${item.projectName} • ${item.itemName}`,
            score: revScore,
            tabLabel: 'المراجعة والتقارير',
            target: { tabId: 'project-reviews', projectId: item.projectId }
          });
        }
      }
    }

    const rawGroups: Array<{ id: GlobalSearchCategoryId; label: string; list: SearchResultItem[] }> = [
      { id: 'submittals', label: 'أرقام التقديمات (Submittal / IR)', list: submittalsAll },
      { id: 'projects', label: 'المشاريع', list: projectsAll },
      { id: 'reports', label: 'التقارير اليومية', list: reportsAll },
      { id: 'tasks', label: 'المهام', list: tasksAll },
      { id: 'users', label: 'المهندسون والمستخدمون', list: usersAll },
      { id: 'attachments', label: 'الملفات المرفقة', list: attachmentsAll }
    ];

    return rawGroups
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
  }, [
    normQuery,
    compactQuery,
    swappedQuery,
    currentUser,
    isAdmin,
    projects,
    reports,
    tasks,
    users,
    siteDeliverables,
    executedWorks,
    personalExpenses,
    projectReviews
  ]);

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
  }, [normQuery]);

  const closeAll = useCallback(() => {
    setIsDesktopOpen(false);
    setIsMobileModalOpen(false);
  }, []);

  const handleSelect = useCallback(
    (item: SearchResultItem) => {
      recordRecentSearch(query);
      onSelectResult(item.target);
      closeAll();
      setQuery('');
    },
    [onSelectResult, closeAll, query, recordRecentSearch]
  );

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

  const renderResultsList = () => {
    if (!normQuery) {
      return (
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
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQuery(term);
                        setIsDesktopOpen(true);
                      }}
                      className="px-2.5 py-1 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-700 dark:hover:text-blue-300 font-semibold cursor-pointer transition-colors"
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
            ابحث برقم التقديمة، اسم المشروع، المهمة، التقرير، المهندس، أو الملف — ويدعم أيضاً البحث بالحالة أو التاريخ مثل: <span className="font-bold text-slate-700 dark:text-slate-300">مرفوض</span>، <span className="font-bold text-slate-700 dark:text-slate-300">معلق</span>، <span className="font-bold text-slate-700 dark:text-slate-300">متأخرة</span>، <span className="font-bold text-slate-700 dark:text-slate-300">اليوم</span>، <span className="font-bold text-slate-700 dark:text-slate-300">أمس</span>.
          </div>
        </div>
      );
    }

    if (groups.length === 0) {
      return (
        <div className="px-4 py-8 text-center">
          <Search className="w-7 h-7 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
          <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
            لا توجد نتائج مطابقة لـ «{query.trim()}»
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            جرّب البحث بكلمة أخرى بالعربية أو الإنجليزية أو بجزء من الكود.
          </p>
        </div>
      );
    }

    return (
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {groups.map((group) => (
          <div key={group.id} className="py-1.5">
            <div className="px-3.5 py-1 flex items-center justify-between gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400">
              <span>{group.label}</span>
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                {group.totalCount}
              </span>
            </div>
            <div className="space-y-0.5 px-1.5">
              {group.items.map((item) => {
                const idx = itemIndexMap.get(item.id) ?? -1;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(item)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-right transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-900 dark:text-blue-100'
                        : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                      {getCategoryIcon(item.category)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          dir={item.category === 'attachments' ? 'ltr' : 'auto'}
                          className={`text-xs font-bold truncate ${
                            item.category === 'attachments' ? 'font-mono' : ''
                          }`}
                        >
                          {item.title}
                        </span>
                        {item.codeBadge && (
                          <span
                            dir="ltr"
                            className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[10px] font-mono font-bold text-slate-700 dark:text-slate-300 shrink-0"
                          >
                            {item.codeBadge}
                          </span>
                        )}
                      </div>
                      {item.subtitle && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {item.subtitle}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                      <span className="hidden sm:inline">{item.tabLabel}</span>
                      <ArrowUpLeft className="w-3.5 h-3.5 text-slate-400" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <div className="px-3.5 py-2 bg-slate-50/80 dark:bg-slate-800/40 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            إجمالي النتائج: <strong className="text-slate-700 dark:text-slate-200 tabular-nums">{totalMatches}</strong>
          </span>
          <span className="hidden sm:inline">↑↓ للتنقل • Enter للفتح • Esc للإغلاق</span>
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
              ? 'bg-white dark:bg-slate-800 border-blue-500 ring-2 ring-blue-500/20'
              : 'bg-slate-100/90 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600'
          }`}
        >
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-400 shrink-0" />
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
            placeholder="بحث شامل: تقديمة، مشروع، مهمة، مهندس، ملف..."
            aria-label="بحث شامل في التطبيق"
            className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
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
              className="hidden xl:inline-flex items-center px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-[10px] font-mono font-bold text-slate-400 shrink-0"
            >
              Ctrl+K
            </kbd>
          )}
        </div>

        {isDesktopOpen && (
          <div className="absolute top-full mt-2 right-0 w-[min(92vw,520px)] max-h-[70vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl z-50">
            {renderResultsList()}
          </div>
        )}
      </div>

      {/* Mobile Compact Search Trigger */}
      <button
        type="button"
        onClick={() => setIsMobileModalOpen(true)}
        className="md:hidden w-7 h-7 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg sm:rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors touch-manipulation shrink-0 cursor-pointer"
        aria-label="بحث شامل"
        title="بحث شامل في التطبيق"
      >
        <Search className="w-4 h-4 sm:w-5 sm:h-5" />
      </button>

      {/* Mobile Full-Width Search Overlay */}
      {isMobileModalOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden bg-slate-950/60 backdrop-blur-xs flex flex-col p-3"
          onClick={closeAll}
        >
          <div
            className="w-full max-h-[85vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <Search className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <input
                ref={mobileInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="بحث: تقديمة، مشروع، مهمة، مهندس، ملف..."
                aria-label="بحث شامل في التطبيق"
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
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
              >
                إغلاق
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{renderResultsList()}</div>
          </div>
        </div>
      )}
    </>
  );
};
