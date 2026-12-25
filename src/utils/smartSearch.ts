/**
 * Unified Bilingual Smart Search Engine (Arabic ↔ English)
 *
 * Capabilities:
 * 1. Full Arabic normalization (alef/hamza, teh marbuta, alef maqsura, diacritics, Arabic-Indic digits).
 * 2. Punctuation, dot, comma, slash, hyphen, underscore, and leading-zero insensitivity
 *    (e.g. "IR 14" matches "IR.STR-0014", "IR_0014", "IR/14").
 * 3. Definite-article & conjunction prefix stripping ("ال / وال / بال / لل") + Arabic dot folding.
 * 4. Bidirectional Arabic ↔ English Phonetic Transliteration Skeleton
 *    (e.g. "ارماد" / "ارمادا" ↔ "Armada", "الماسة" ↔ "Almasa/Elmassa", "بوديوم" ↔ "Podium").
 * 5. Construction & Document Control Bilingual Synonym Dictionary
 *    (e.g. "خرسانة" ↔ "Concrete", "كهرباء" ↔ "Electrical/ELEC", "مرفوض" ↔ "Rejected").
 * 6. Keyboard layout swap recovery (Arabic ↔ QWERTY English) + bounded fuzzy typo tolerance.
 */

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;
const INVISIBLE_CHARS_RE = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const NON_ALNUM_AR_RE = /[^a-z0-9\u0600-\u06FF]+/g;
const SEPARATOR_TO_SPACE_RE = /[\s_\-.,،;:؛/\\()[\]{}"'«»|+*@#&]+/g;
const LEADING_ZEROS_RE = /(^|[^0-9])0+([1-9][0-9]*)/g;
const HAS_ARABIC_RE = /[\u0600-\u06FF]/;
const HAS_LATIN_RE = /[a-zA-Z]/;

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

// Construction & Document Control Bilingual Synonym Groups (already normalized)
const RAW_BILINGUAL_SYNONYM_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ['ir', 'wir', 'inspection', 'فحص', 'استلام'],
  ['sd', 'shop', 'shop drawing', 'shop drawings', 'رسومات تنفيذيه', 'شوب درونج', 'تنفيذيه'],
  ['ms', 'material', 'materials', 'مواد', 'خامات', 'عينات', 'عينه'],
  ['mir', 'material inspection', 'فحص مواد', 'توريد'],
  ['rfi', 'information', 'استفسار', 'استفسارات'],
  ['rfp', 'proposal', 'عرض', 'عروض'],
  ['ncr', 'non conformance', 'عدم مطابقه', 'مخالفه'],
  ['qs', 'quantity', 'quantities', 'حصر', 'كميات', 'مستخلص', 'مستخلصات'],
  ['as built', 'asbuilt', 'ما تم تنفيذه'],
  ['mos', 'method', 'method statement', 'طريقه عمل', 'طريقه تنفيذ'],
  ['str', 'struct', 'structural', 'civil', 'انشائي', 'مدني'],
  ['arc', 'arch', 'architectural', 'finishing', 'معماري', 'تشطيب', 'تشطيبات'],
  ['elec', 'elc', 'electrical', 'power', 'lighting', 'كهرباء', 'كهربا', 'اناره', 'اضاءه'],
  ['mech', 'mechanical', 'mep', 'ميكانيكا', 'ميكانيكي'],
  ['hvac', 'ac', 'chiller', 'duct', 'تكييف', 'تبريد', 'تشيلر', 'دكت'],
  ['plumbing', 'sanitary', 'drainage', 'صحي', 'سباكه', 'صرف', 'تغذيه'],
  ['fire', 'firefighting', 'sprinkler', 'حريق', 'اطفاء', 'مكافحه حريق'],
  ['sur', 'survey', 'survy', 'surveying', 'مساحه', 'مساحي'],
  ['concrete', 'pouring', 'خرسانه', 'صب', 'صبه', 'كونكريت'],
  ['steel', 'rebar', 'reinforcement', 'حديد', 'تسليح', 'حداده'],
  ['formwork', 'shuttering', 'نجاره', 'شده'],
  ['column', 'columns', 'عمود', 'اعمده'],
  ['slab', 'slabs', 'سقف', 'اسقف', 'بلاطه'],
  ['beam', 'beams', 'كمره', 'كمرات'],
  ['foundation', 'footing', 'raft', 'pile', 'piles', 'اساسات', 'قواعد', 'لبشه', 'خوازيق'],
  ['wall', 'walls', 'masonry', 'block', 'brick', 'حائط', 'حوائط', 'مباني', 'طوب', 'بلوك'],
  ['plaster', 'plastering', 'محاره', 'بياض', 'لياسه', 'بلاستر'],
  ['paint', 'painting', 'دهان', 'دهانات', 'نقاشه'],
  ['waterproofing', 'insulation', 'عزل', 'عوازل'],
  ['tile', 'tiles', 'ceramic', 'porcelain', 'marble', 'flooring', 'بلاط', 'سيراميك', 'بورسلين', 'رخام', 'ارضيات'],
  ['gypsum', 'ceiling', 'جبس', 'جبسمبورد'],
  ['door', 'doors', 'باب', 'ابواب'],
  ['window', 'windows', 'aluminum', 'aluminium', 'شباك', 'شبابيك', 'المونيوم', 'الوميتال'],
  ['excavation', 'backfill', 'حفر', 'ردم'],
  ['pipe', 'pipes', 'piping', 'مواسير', 'ماسوره'],
  ['cable', 'cables', 'كابل', 'كابلات'],
  ['panel', 'switchgear', 'transformer', 'لوحه', 'لوحات', 'محول'],
  ['elevator', 'lift', 'مصعد', 'مصاعد', 'اسانسير'],
  ['basement', 'بدروم', 'قبو'],
  ['ground', 'ارضي'],
  ['roof', 'سطح', 'روف'],
  ['floor', 'level', 'دور', 'طابق'],
  ['tower', 'برج', 'تاور'],
  ['building', 'مبني', 'عماره'],
  ['villa', 'فيلا', 'فيلات'],
  ['mall', 'مول'],
  ['podium', 'بوديوم'],
  ['facade', 'واجهه', 'واجهات', 'فاساد'],
  ['report', 'reports', 'تقرير', 'تقارير'],
  ['approved', 'معتمد', 'مقبول', 'موافق'],
  ['rejected', 'resubmit', 'مرفوض', 'اعاده تقديم'],
  ['pending', 'waiting', 'review', 'معلق', 'انتظار', 'قيد المراجعه'],
  ['hold', 'موقوف']
];

export function normalizeSearchText(value?: string | null): string {
  if (!value) return '';
  let out = String(value)
    .replace(INVISIBLE_CHARS_RE, '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/\u00A0/g, ' ');
  out = out.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)));
  out = out.replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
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
    .replace(/چ/g, 'ج')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .toLowerCase()
    .replace(SEPARATOR_TO_SPACE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

export function compactSearchKey(normalized: string): string {
  if (!normalized) return '';
  return normalized.replace(NON_ALNUM_AR_RE, '');
}

export function stripLeadingZerosInNumbers(text: string): string {
  if (!text) return '';
  return text.replace(LEADING_ZEROS_RE, '$1$2');
}

export function stripArabicPrefixesFromWord(word: string): string {
  if (word.length >= 5 && /^(?:وال|بال|كال|فال)/.test(word)) {
    return word.slice(3);
  }
  if (word.length >= 4 && /^(?:ال|لل)/.test(word)) {
    return word.slice(2);
  }
  return word;
}

export function stripArabicPrefixes(normalized: string): string {
  if (!normalized) return '';
  return normalized
    .split(' ')
    .map((w) => stripArabicPrefixesFromWord(w))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function foldArabicDots(normalized: string): string {
  if (!normalized) return '';
  return normalized
    .replace(/ث/g, 'ت')
    .replace(/خ/g, 'ح')
    .replace(/ذ/g, 'د')
    .replace(/ز/g, 'ر')
    .replace(/ش/g, 'س')
    .replace(/ض/g, 'ص')
    .replace(/ظ/g, 'ط')
    .replace(/غ/g, 'ع')
    .replace(/ق/g, 'ف');
}

export function swapKeyboardLayout(raw: string): string {
  const input = (raw || '').trim();
  if (!input) return '';
  const hasArabic = HAS_ARABIC_RE.test(input);
  const hasLatin = HAS_LATIN_RE.test(input);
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

/**
 * Converts a single normalized Arabic or Latin word into a language-agnostic
 * phonetic consonant skeleton so Arabic ↔ English transliterations match naturally:
 *   "armada" → "rmd" | "ارماد" / "ارمادا" / "أرمادة" → "rmd"
 *   "almasa" / "elmassa" → "lms" & "ms" | "الماسة" → "lms" & "ms"
 *   "podium" → "bdm" | "بوديوم" → "bdm"
 *   "concrete" → "knkrt" | "كونكريت" → "knkrt"
 *   "chiller" → "slr" | "تشيلر" → "slr"
 */
function collapseDuplicates(s: string): string {
  if (s.length <= 1) return s;
  let out = s[0];
  for (let i = 1; i < s.length; i++) {
    if (s[i] !== s[i - 1]) out += s[i];
  }
  return out;
}

function latinWordToPhoneticSkeleton(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!w) return '';
  // Drop silent trailing 'e' in English words (e.g. concrete -> concret, facade -> facad)
  if (w.length > 3 && w.endsWith('e')) {
    w = w.slice(0, -1);
  }

  let out = '';
  for (let i = 0; i < w.length; i++) {
    const ch = w[i];
    const next = w[i + 1] || '';

    if (ch >= '0' && ch <= '9') {
      out += ch;
      continue;
    }

    // Common English digraphs mapped to canonical Arabic-aligned sounds
    if (ch === 'p' && next === 'h') {
      out += 'f';
      i += 1;
      continue;
    }
    if ((ch === 's' || ch === 'c') && next === 'h') {
      out += 's';
      i += 1;
      continue;
    }
    if (ch === 't' && next === 'h') {
      out += 't';
      i += 1;
      continue;
    }
    if (ch === 'k' && next === 'h') {
      out += 'h';
      i += 1;
      continue;
    }
    if (ch === 'g' && next === 'h') {
      // Silent gh (light, high) vs Arabic gh (ghada): drop before t, else 'g'
      if (w[i + 2] !== 't') out += 'g';
      i += 1;
      continue;
    }
    if (ch === 'd' && next === 'h') {
      out += 'd';
      i += 1;
      continue;
    }
    if (ch === 'c' && next === 'k') {
      out += 'k';
      i += 1;
      continue;
    }
    if (ch === 'q' && next === 'u') {
      out += 'k';
      i += 1;
      continue;
    }

    switch (ch) {
      case 'a':
      case 'e':
      case 'i':
      case 'o':
      case 'u':
      case 'y':
      case 'w':
        // Vowels & semi-vowels dropped from consonant skeleton
        break;
      case 'b':
      case 'p':
        out += 'b';
        break;
      case 'f':
      case 'v':
        out += 'f';
        break;
      case 'c':
        out += next === 'e' || next === 'i' || next === 'y' ? 's' : 'k';
        break;
      case 'k':
      case 'q':
        out += 'k';
        break;
      case 'd':
        out += 'd';
        break;
      case 't':
        out += 't';
        break;
      case 'g':
      case 'j':
        out += 'g';
        break;
      case 'h':
        out += 'h';
        break;
      case 'l':
        out += 'l';
        break;
      case 'm':
        out += 'm';
        break;
      case 'n':
        out += 'n';
        break;
      case 'r':
        out += 'r';
        break;
      case 's':
        out += 's';
        break;
      case 'x':
        out += 'ks';
        break;
      case 'z':
        out += 'z';
        break;
      default:
        break;
    }
  }

  return collapseDuplicates(out);
}

function arabicWordToPhoneticSkeleton(word: string): string {
  let w = word;
  if (!w) return '';
  // Drop trailing 'ه' (normalized from feminine 'ة' / silent final heh) when word has >= 3 chars
  if (w.length >= 3 && w.endsWith('ه')) {
    w = w.slice(0, -1);
  }

  let out = '';
  for (let i = 0; i < w.length; i++) {
    const ch = w[i];
    const next = w[i + 1] || '';

    if (ch >= '0' && ch <= '9') {
      out += ch;
      continue;
    }

    // "تش" corresponds to English "ch" (e.g. تشيلر ↔ chiller)
    if (ch === 'ت' && next === 'ش') {
      out += 's';
      i += 1;
      continue;
    }

    switch (ch) {
      case 'ا':
      case 'و':
      case 'ي':
      case 'ع':
        // Long vowels & 'ayn dropped to match Latin transliterations (ali→l, amr→mr, armada→rmd)
        break;
      case 'ب':
        out += 'b';
        break;
      case 'ت':
      case 'ث':
      case 'ط':
        out += 't';
        break;
      case 'ج':
        out += 'g';
        break;
      case 'ح':
      case 'خ':
      case 'ه':
        out += 'h';
        break;
      case 'د':
      case 'ذ':
      case 'ض':
        out += 'd';
        break;
      case 'ر':
        out += 'r';
        break;
      case 'ز':
      case 'ظ':
        out += 'z';
        break;
      case 'س':
      case 'ش':
      case 'ص':
        out += 's';
        break;
      case 'غ':
        out += 'g';
        break;
      case 'ف':
        out += 'f';
        break;
      case 'ق':
      case 'ك':
        out += 'k';
        break;
      case 'ل':
        out += 'l';
        break;
      case 'م':
        out += 'm';
        break;
      case 'ن':
        out += 'n';
        break;
      default:
        break;
    }
  }

  return collapseDuplicates(out);
}

/**
 * Produces 1 or 2 phonetic skeletons for a normalized word (with and without "ال"/"al"/"el" prefix).
 */
export function getWordPhoneticSkeletons(normWord: string): string[] {
  if (!normWord || normWord.length < 2) return [];
  const results = new Set<string>();

  if (HAS_ARABIC_RE.test(normWord)) {
    const sk = arabicWordToPhoneticSkeleton(normWord);
    if (sk.length >= 2) results.add(sk);
    const stripped = stripArabicPrefixesFromWord(normWord);
    if (stripped !== normWord) {
      const skStripped = arabicWordToPhoneticSkeleton(stripped);
      if (skStripped.length >= 2) results.add(skStripped);
    }
  } else if (HAS_LATIN_RE.test(normWord)) {
    const sk = latinWordToPhoneticSkeleton(normWord);
    if (sk.length >= 2) results.add(sk);
    if (normWord.length >= 5 && (normWord.startsWith('al') || normWord.startsWith('el'))) {
      const skStripped = latinWordToPhoneticSkeleton(normWord.slice(2));
      if (skStripped.length >= 2) results.add(skStripped);
    }
  }

  return Array.from(results);
}

export function extractPhoneticSkeletonsFromNormalized(normalized: string): string[] {
  if (!normalized) return [];
  const tokens = normalized.split(' ').filter(Boolean);
  const out = new Set<string>();
  for (const tok of tokens) {
    for (const sk of getWordPhoneticSkeletons(tok)) {
      out.add(sk);
    }
  }
  return Array.from(out);
}

// Build fast synonym lookup map once at module load
const SYNONYM_LOOKUP = new Map<string, string[]>();
for (const group of RAW_BILINGUAL_SYNONYM_GROUPS) {
  const normTerms = Array.from(
    new Set(
      group.flatMap((raw) => {
        const n = normalizeSearchText(raw);
        const s = stripArabicPrefixes(n);
        return s && s !== n ? [n, s] : [n];
      })
    )
  ).filter(Boolean);

  for (const term of normTerms) {
    const existing = SYNONYM_LOOKUP.get(term) || [];
    for (const other of normTerms) {
      if (other !== term && !existing.includes(other)) {
        existing.push(other);
      }
    }
    SYNONYM_LOOKUP.set(term, existing);
  }
}

export function getBilingualSynonyms(normQuery: string): string[] {
  if (!normQuery) return [];
  const results = new Set<string>();

  const direct = SYNONYM_LOOKUP.get(normQuery);
  if (direct) direct.forEach((s) => results.add(s));

  const stripped = stripArabicPrefixes(normQuery);
  const strippedSyns = SYNONYM_LOOKUP.get(stripped);
  if (strippedSyns) strippedSyns.forEach((s) => results.add(s));

  // Also check individual tokens when query has 1-3 words
  const tokens = normQuery.split(' ').filter(Boolean);
  if (tokens.length === 1) {
    const dotFolded = foldArabicDots(stripped);
    const foldedSyns = SYNONYM_LOOKUP.get(dotFolded);
    if (foldedSyns) foldedSyns.forEach((s) => results.add(s));
  }

  results.delete(normQuery);
  return Array.from(results);
}

/**
 * Fast bounded Levenshtein distance check (returns true iff edit distance <= maxDist).
 * Also allows a single adjacent transposition (Damerau-style) as 1 edit.
 */
function isWithinEditDistance(a: string, b: string, maxDist: number): boolean {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return false;
  if (a === b) return true;
  if (maxDist <= 0) return false;

  // Fast path for maxDist === 1
  if (maxDist === 1) {
    if (lenA === lenB) {
      let diffs = 0;
      let firstDiff = -1;
      for (let i = 0; i < lenA; i++) {
        if (a[i] !== b[i]) {
          diffs += 1;
          if (diffs === 1) firstDiff = i;
          else if (diffs === 2) {
            // Allow single adjacent transposition (e.g. "amrda" <-> "armda")
            if (i === firstDiff + 1 && a[firstDiff] === b[i] && a[i] === b[firstDiff]) {
              continue;
            }
            return false;
          } else {
            return false;
          }
        }
      }
      return diffs >= 1;
    }
    // Single insertion or deletion
    const shorter = lenA < lenB ? a : b;
    const longer = lenA < lenB ? b : a;
    let i = 0;
    let j = 0;
    let skipped = false;
    while (i < shorter.length && j < longer.length) {
      if (shorter[i] === longer[j]) {
        i += 1;
        j += 1;
      } else {
        if (skipped) return false;
        skipped = true;
        j += 1;
      }
    }
    return true;
  }

  // General DP for maxDist === 2
  const prev = new Int32Array(lenB + 1);
  const curr = new Int32Array(lenB + 1);
  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = i;
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        v = Math.min(v, prev[j - 2] + 1);
      }
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return false;
    for (let j = 0; j <= lenB; j++) prev[j] = curr[j];
  }

  return prev[lenB] <= maxDist;
}

export interface PreparedSmartSearchQuery {
  raw: string;
  norm: string;
  compact: string;
  zeroCompact: string;
  stripped: string;
  compactStripped: string;
  dotFolded: string;
  tokens: string[];
  isArabic: boolean;
  phoneticTokens: string[][];
  allPhonetics: string[];
  synonyms: string[];
  tokenSynonyms: string[][];
  swapped: { norm: string; compact: string; zeroCompact: string } | null;
}

export function prepareSmartSearchQuery(rawQuery: string): PreparedSmartSearchQuery {
  const norm = normalizeSearchText(rawQuery);
  if (!norm) {
    return {
      raw: rawQuery || '',
      norm: '',
      compact: '',
      zeroCompact: '',
      stripped: '',
      compactStripped: '',
      dotFolded: '',
      tokens: [],
      isArabic: false,
      phoneticTokens: [],
      allPhonetics: [],
      synonyms: [],
      tokenSynonyms: [],
      swapped: null
    };
  }

  const compact = compactSearchKey(norm);
  const zeroCompact = stripLeadingZerosInNumbers(compact);
  const stripped = stripArabicPrefixes(norm);
  const compactStripped = compactSearchKey(stripped);
  const isArabic = HAS_ARABIC_RE.test(norm);
  const dotFolded = isArabic ? foldArabicDots(stripped) : '';
  const tokens = norm.split(' ').filter(Boolean);

  const phoneticTokens = tokens.map((tok) => getWordPhoneticSkeletons(tok));
  const allPhonetics = Array.from(new Set(phoneticTokens.flat()));

  const synonyms = getBilingualSynonyms(norm);
  const tokenSynonyms = tokens.map((tok) => getBilingualSynonyms(tok));

  const swappedRaw = swapKeyboardLayout(rawQuery);
  let swapped: PreparedSmartSearchQuery['swapped'] = null;
  if (swappedRaw) {
    const sNorm = normalizeSearchText(swappedRaw);
    if (sNorm && sNorm !== norm) {
      const sCompact = compactSearchKey(sNorm);
      if (sCompact.length >= 2) {
        swapped = {
          norm: sNorm,
          compact: sCompact,
          zeroCompact: stripLeadingZerosInNumbers(sCompact)
        };
      }
    }
  }

  return {
    raw: rawQuery,
    norm,
    compact,
    zeroCompact,
    stripped,
    compactStripped,
    dotFolded,
    tokens,
    isArabic,
    phoneticTokens,
    allPhonetics,
    synonyms,
    tokenSynonyms,
    swapped
  };
}

export interface PrecomputedSmartTarget {
  normPrimary: string[];
  normSecondary: string[];
  combinedNorm: string;
  combinedCompact: string;
  combinedZeroCompact: string;
  combinedStripped: string;
  combinedDotFolded: string;
  words: string[];
  phonetics: string[];
}

export function buildSmartSearchTarget(
  primaryFields: Array<string | undefined | null>,
  secondaryFields: Array<string | undefined | null> = []
): PrecomputedSmartTarget {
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

  const combinedNorm = [...normPrimary, ...normSecondary].join(' ').trim();
  const combinedCompact = compactSearchKey(combinedNorm);
  const combinedZeroCompact = stripLeadingZerosInNumbers(combinedCompact);
  const combinedStripped = stripArabicPrefixes(combinedNorm);
  const combinedDotFolded = HAS_ARABIC_RE.test(combinedStripped)
    ? foldArabicDots(combinedStripped)
    : '';
  const words = combinedNorm ? Array.from(new Set(combinedNorm.split(' ').filter(Boolean))) : [];
  const phonetics = extractPhoneticSkeletonsFromNormalized(combinedNorm);

  return {
    normPrimary,
    normSecondary,
    combinedNorm,
    combinedCompact,
    combinedZeroCompact,
    combinedStripped,
    combinedDotFolded,
    words,
    phonetics
  };
}

function matchPhoneticAgainstPool(
  querySkeletons: string[],
  targetSkeletons: string[],
  rawTokenLength = 0
): number {
  if (querySkeletons.length === 0 || targetSkeletons.length === 0) return 0;
  let best = 0;

  for (const qSk of querySkeletons) {
    for (const tSk of targetSkeletons) {
      if (qSk === tSk) {
        // Exact phonetic skeleton match (e.g. "ارماد"/"ارمادا" rmd === "armada" rmd, "مول" ml === "mall" ml)
        if (qSk.length >= 2 && 320 > best) best = 320;
      } else if (qSk.length >= 3 && tSk.length >= 3) {
        if (tSk.startsWith(qSk) || qSk.startsWith(tSk)) {
          if (275 > best) best = 275;
        } else if (qSk.length >= 4 && tSk.includes(qSk)) {
          if (245 > best) best = 245;
        } else if (
          qSk.length >= 4 &&
          tSk.length >= 4 &&
          isWithinEditDistance(qSk, tSk, 1)
        ) {
          if (220 > best) best = 220;
        }
      } else if (qSk.length === 2 && rawTokenLength >= 4 && tSk.length >= 3 && tSk.startsWith(qSk)) {
        // Partial word with long vowels like "ارما" (rm) matching "Armada" (rmd)
        if (235 > best) best = 235;
      }
    }
  }
  return best;
}

function scoreFieldListDirect(
  normQuery: string,
  compactQuery: string,
  zeroCompactQuery: string,
  strippedQuery: string,
  compactStrippedQuery: string,
  dotFoldedQuery: string,
  isArabicQuery: boolean,
  normFields: string[],
  allowCompactCode: boolean,
  isPrimary: boolean
): number {
  if (!normQuery || normFields.length === 0) return 0;

  let best = 0;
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
      const compactNorm = compactSearchKey(norm);
      if (compactNorm === compactQuery) {
        if (exactCompactScore > best) best = exactCompactScore;
        continue;
      }
      const zeroCompactNorm = stripLeadingZerosInNumbers(compactNorm);
      if (zeroCompactQuery.length >= 2 && zeroCompactNorm === zeroCompactQuery) {
        if (exactCompactScore - 10 > best) best = exactCompactScore - 10;
        continue;
      }
      if (compactNorm.startsWith(compactQuery) && prefixCompactScore > best) {
        best = prefixCompactScore;
      } else if (
        zeroCompactQuery.length >= 2 &&
        zeroCompactNorm.startsWith(zeroCompactQuery) &&
        prefixCompactScore - 10 > best
      ) {
        best = prefixCompactScore - 10;
      }
    }

    if (norm.startsWith(normQuery)) {
      if (prefixScore > best) best = prefixScore;
      continue;
    }

    const idx = norm.indexOf(normQuery);
    if (idx !== -1) {
      const prevChar = idx > 0 ? norm[idx - 1] : ' ';
      const isWordStart = prevChar === ' ';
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
      const compactNorm = compactSearchKey(norm);
      const zeroCompactNorm = stripLeadingZerosInNumbers(compactNorm);
      if (
        (compactNorm.includes(compactQuery) ||
          (zeroCompactQuery.length >= 2 && zeroCompactNorm.includes(zeroCompactQuery))) &&
        compactSubstrScore > best
      ) {
        best = compactSubstrScore;
        continue;
      }
      const compactStrippedNorm = compactSearchKey(strippedNorm);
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

function matchSingleTokenAgainstTarget(
  token: string,
  tokenPhonetics: string[],
  tokenSynonyms: string[],
  target: PrecomputedSmartTarget
): boolean {
  if (!token) return true;
  if (target.combinedNorm.includes(token)) return true;

  const compactTok = compactSearchKey(token);
  if (compactTok.length >= 2) {
    if (target.combinedCompact.includes(compactTok)) return true;
    const zeroTok = stripLeadingZerosInNumbers(compactTok);
    if (zeroTok.length >= 2 && target.combinedZeroCompact.includes(zeroTok)) return true;
  }

  const strippedTok = stripArabicPrefixesFromWord(token);
  if (strippedTok.length >= 2) {
    if (target.combinedStripped.includes(strippedTok)) return true;
    if (HAS_ARABIC_RE.test(strippedTok) && strippedTok.length >= 3 && target.combinedDotFolded) {
      if (target.combinedDotFolded.includes(foldArabicDots(strippedTok))) return true;
    }
  }

  // Bilingual synonyms for this token
  for (const syn of tokenSynonyms) {
    if (target.combinedNorm.includes(syn) || target.combinedStripped.includes(syn)) {
      return true;
    }
  }

  // Phonetic Arabic ↔ English match for this token
  if (matchPhoneticAgainstPool(tokenPhonetics, target.phonetics, strippedTok.length) > 0) {
    return true;
  }

  // Bounded typo tolerance on words of length >= 4
  if (strippedTok.length >= 4) {
    const maxDist = strippedTok.length >= 7 ? 2 : 1;
    for (const w of target.words) {
      const sw = stripArabicPrefixesFromWord(w);
      if (sw.length >= 4 && isWithinEditDistance(strippedTok, sw, maxDist)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Full ranked bilingual smart search against a precomputed target.
 * Ideal for high-volume datasets (e.g. 15,000+ Excel log rows).
 */
export function scorePrecomputedSmartTarget(
  pq: PreparedSmartSearchQuery,
  target: PrecomputedSmartTarget,
  allowCompactCode = true
): number {
  if (!pq.norm || !target.combinedNorm) return 0;

  // 1. Direct, compact, leading-zero, prefix-stripped, and dot-folded match on primary & secondary
  let best = scoreFieldListDirect(
    pq.norm,
    pq.compact,
    pq.zeroCompact,
    pq.stripped,
    pq.compactStripped,
    pq.dotFolded,
    pq.isArabic,
    target.normPrimary,
    allowCompactCode,
    true
  );

  if (best < 360 && target.normSecondary.length > 0) {
    const secScore = scoreFieldListDirect(
      pq.norm,
      pq.compact,
      pq.zeroCompact,
      pq.stripped,
      pq.compactStripped,
      pq.dotFolded,
      pq.isArabic,
      target.normSecondary,
      allowCompactCode,
      false
    );
    if (secScore > best) best = secScore;
  }
  if (best > 0) return best;

  // 2. Bilingual Engineering Synonym Match (e.g. "خرسانة" ↔ "concrete", "كهرباء" ↔ "ELEC")
  if (pq.synonyms.length > 0) {
    for (const syn of pq.synonyms) {
      if (target.combinedNorm.includes(syn) || target.combinedStripped.includes(syn)) {
        return 330;
      }
      const compactSyn = compactSearchKey(syn);
      if (compactSyn.length >= 2 && target.combinedCompact.includes(compactSyn)) {
        return 315;
      }
    }
  }

  // 3. Single-word Arabic ↔ English Phonetic Transliteration Match (e.g. "ارماد" ↔ "Armada")
  if (pq.tokens.length === 1 && pq.allPhonetics.length > 0) {
    const phoneticScore = matchPhoneticAgainstPool(
      pq.allPhonetics,
      target.phonetics,
      pq.stripped.length
    );
    if (phoneticScore > 0) return phoneticScore;
  }

  // 4. Multi-word cross-field intelligent token match (each word can match via text, code, synonym, phonetic, or typo)
  if (pq.tokens.length >= 2) {
    const allTokensMatch = pq.tokens.every((tok, idx) =>
      matchSingleTokenAgainstTarget(
        tok,
        pq.phoneticTokens[idx] || [],
        pq.tokenSynonyms[idx] || [],
        target
      )
    );
    if (allTokensMatch) return 260;
  }

  // 5. Fuzzy typo tolerance for single-word queries >= 4 chars (e.g. "armda" ↔ "armada", "ارماد" ↔ "ارمادا")
  if (pq.tokens.length === 1 && pq.stripped.length >= 4) {
    const maxDist = pq.stripped.length >= 7 ? 2 : 1;
    for (const w of target.words) {
      const sw = stripArabicPrefixesFromWord(w);
      if (sw.length >= 4 && isWithinEditDistance(pq.stripped, sw, maxDist)) {
        return 210;
      }
    }
  }

  // 6. Keyboard-layout-swapped fallback (lowest rank)
  if (pq.swapped) {
    const sw = pq.swapped;
    const swStripped = stripArabicPrefixes(sw.norm);
    const swCompactStripped = compactSearchKey(swStripped);
    const swIsAr = HAS_ARABIC_RE.test(sw.norm);
    const swDot = swIsAr ? foldArabicDots(swStripped) : '';

    let rawSwapped = scoreFieldListDirect(
      sw.norm,
      sw.compact,
      sw.zeroCompact,
      swStripped,
      swCompactStripped,
      swDot,
      swIsAr,
      target.normPrimary,
      true,
      true
    );
    if (rawSwapped === 0 && target.normSecondary.length > 0) {
      rawSwapped = scoreFieldListDirect(
        sw.norm,
        sw.compact,
        sw.zeroCompact,
        swStripped,
        swCompactStripped,
        swDot,
        swIsAr,
        target.normSecondary,
        true,
        false
      );
    }
    if (rawSwapped > 0) {
      return Math.max(10, Math.floor(rawSwapped * 0.14));
    }
  }

  return 0;
}

/**
 * Convenience ranked scorer when fields are not precomputed.
 */
export function scoreSmartSearch(
  queryOrPrepared: string | PreparedSmartSearchQuery,
  primaryFields: Array<string | undefined | null>,
  secondaryFields: Array<string | undefined | null> = [],
  allowCompactCode = true
): number {
  const pq =
    typeof queryOrPrepared === 'string'
      ? prepareSmartSearchQuery(queryOrPrepared)
      : queryOrPrepared;
  if (!pq.norm) return 0;
  const target = buildSmartSearchTarget(primaryFields, secondaryFields);
  return scorePrecomputedSmartTarget(pq, target, allowCompactCode);
}

/**
 * Fast boolean matcher for filtering lists/tables anywhere in the app.
 * Pass a `PreparedSmartSearchQuery` (computed once with useMemo) for optimal performance.
 */
export function matchesSmartSearch(
  queryOrPrepared: string | PreparedSmartSearchQuery,
  fields: Array<string | number | undefined | null>
): boolean {
  const pq =
    typeof queryOrPrepared === 'string'
      ? prepareSmartSearchQuery(queryOrPrepared)
      : queryOrPrepared;
  if (!pq.norm) return true;

  const stringFields = fields
    .filter((f): f is string | number => f !== null && f !== undefined && f !== '')
    .map((f) => String(f));
  if (stringFields.length === 0) return false;

  const target = buildSmartSearchTarget(stringFields);
  return scorePrecomputedSmartTarget(pq, target, true) > 0;
}
