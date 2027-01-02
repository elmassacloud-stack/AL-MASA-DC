import React, { useState, useMemo, useEffect } from 'react';
import {
  GraduationCap,
  Search,
  BookOpen,
  FileCode2,
  ClipboardList,
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
  ArrowUpLeft,
  Lightbulb
} from 'lucide-react';
import { AppTabId, UserProfile } from '../../types';
import { canAccessTab } from '../../utils/accessControl';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import {
  DC_DOC_CATEGORIES,
  DocCategoryId,
  TOTAL_DC_DOC_ITEMS_COUNT
} from '../../data/dcDocumentsCatalog';

interface EducationHubViewProps {
  currentUser: UserProfile;
  onNavigateTab?: (tabId: string) => void;
}

type SectionFilter = 'all' | 'app-guide' | 'dc-codes' | 'sop';

interface LessonGuide {
  id: string;
  category: 'app-guide' | 'sop';
  order: string;
  title: string;
  summary: string;
  durationMinutes: number;
  targetTab?: AppTabId;
  targetLabel?: string;
  steps: string[];
  tip: string;
  keywords: string[];
}

interface StatusCodeReference {
  code: 'A' | 'B' | 'C' | 'D' | 'W' | 'H';
  titleAr: string;
  titleEn: string;
  meaning: string;
  actionRequired: string;
  accentClass: string;
}

const LESSONS: LessonGuide[] = [
  {
    id: 'lesson-daily-report',
    category: 'app-guide',
    order: '01',
    title: 'إرسال التقرير اليومي للموقع (Daily Work Report)',
    summary: 'خطوات تسجيل الأعمال المقدمة والمستلمة، لصق الصفوف من إكسيل، ورفع المرفقات اليومية.',
    durationMinutes: 3,
    targetTab: 'daily-report',
    targetLabel: 'افتح التقرير اليومي',
    steps: [
      'اختر المشروع والتاريخ من أعلى النموذج (يظهر اسم المهندس تلقائياً من حسابك).',
      'أضف البنود في جدول «الأعمال المقدمة» أو «الأعمال المستلمة» يدوياً أو عبر زر «لصق من إكسيل» لنقل عدة صفوف دفعة واحدة.',
      'أدخل رقم التقديم بدقة مع رقم المراجعة (REV) وكود الموقف الصحيح (A / B / C / D / W / H).',
      'أرفق ملفات PDF أو صور الموقع إن وُجدت، ثم اضغط «إرسال التقرير اليومي للإدارة» ليصل لحظياً.'
    ],
    tip: 'عند تكرار رقم التقديم بنفس رقم المراجعة (REV) في نفس المشروع، ينبّهك النظام تلقائياً لمنع تضارب السجلات.',
    keywords: ['تقرير يومي', 'daily report', 'اعمال مقدمة', 'اعمال مستلمة', 'لصق اكسل', 'مرفقات']
  },
  {
    id: 'lesson-excel-upload',
    category: 'app-guide',
    order: '02',
    title: 'رفع شيتات اللوج وتحليلها في لوحة المؤشرات',
    summary: 'كيفية رفع شيت اللوج من مركز الرفع، حفظه مركزياً، ومتابعة نسب الاعتماد عبر الفلتر الشجري.',
    durationMinutes: 4,
    targetTab: 'excel-logs-dashboard',
    targetLabel: 'افتح لوحة تحليل اللوجات',
    steps: [
      'انتقل إلى «مركز رفع اللوجات» واختر المشروع أو أنشئ لوجاً مستقلاً ثم ارفع ملف Excel (.xlsx).',
      'يحلل النظام جميع أوراق العمل تلقائياً ويستخرج إجمالي البنود والمعتمد (A+B) وقيد المراجعة (W) والمرفوض (C+D).',
      'في «لوحة تحليل اللوجات» استخدم زر «فلتر البنود» الشجري لاختيار تخصصات أو شيتات محددة مثل IR_STR أو SD_ELEC.',
      'تتحدث جميع الكروت والرسوم البيانية وجدول مقارنة المشاريع فوراً وفقاً للبنود المحددة فقط.'
    ],
    tip: 'يمكنك تحديث شيت أي مشروع في أي وقت بنفس الزر «تحديث الشيت» لتتحدث المؤشرات والبحث الذكي تلقائياً.',
    keywords: ['لوج', 'اكسل', 'excel', 'لوحة تحليل', 'مركز الرفع', 'فلتر شجري', 'مؤشرات']
  },
  {
    id: 'lesson-smart-search',
    category: 'app-guide',
    order: '03',
    title: 'استخدام محرك البحث الذكي ثنائي اللغة وفلتر المشروع',
    summary: 'ابحث بالعربي أو الإنجليزي داخل صفوف الإكسل والتقارير اليومية وحصر النتائج بمشروع واحد.',
    durationMinutes: 2,
    steps: [
      'اضغط على شريط البحث في أعلى الصفحة واكتب أي كلمة بالعربي أو الإنجليزي أو جزء من كود التقديمة.',
      'يطابق المحرك الكلمات الصوتية والمصطلحات الهندسية تلقائياً (مثل كتابة «ارماد» لإظهار «Armada» أو «أعمدة» لإظهار «Columns»).',
      'اختر النطاق بين «الكل» أو «شيتات اللوج» أو «التقارير اليومية»، ثم افتح قائمة «المشروع» لحصر البحث داخل مشروع محدد.',
      'اضغط على أي نتيجة لفتح معاينة فورية بكامل تفاصيل الصف أو الانتقال مباشرة إلى موقع البند.'
    ],
    tip: 'يتجاهل محرك البحث النقط والشرط والأصفار البادئة والأخطاء الإملائية البسيطة، فلا داعي لكتابة الكود حرفياً.',
    keywords: ['بحث ذكي', 'smart search', 'عربي انجليزي', 'فلتر المشروع', 'ارماد', 'armada']
  },
  {
    id: 'lesson-submittal-tracker',
    category: 'app-guide',
    order: '04',
    title: 'رادار تتبع التقديمات (Submittal Tracker)',
    summary: 'متابعة دورة المراجعات لكل تقديمة (REV 0 → REV 1 → REV 2) ورصد البنود المعلقة المتأخرة.',
    durationMinutes: 3,
    targetTab: 'submittal-tracker',
    targetLabel: 'تتبع التقديمات',
    steps: [
      'افتح «تتبع التقديمات» من قائمة المشروع لعرض كل التقديمات مجمعة حسب رقم التقديم الأساسي.',
      'يُظهر النظام آخر مراجعة (REV) والموقف الحالي وتاريخ الإرسال وعدد أيام التأخير في الرد.',
      'استخدم الفلاتر السريعة لعزل البنود قيد المراجعة (W) أو المرفوضة (C/D) التي تحتاج إعادة تقديم عاجلة.',
      'اضغط على أي بند لعرض تسلسل المراجعات السابق كاملاً ومعرفة تاريخه داخل المشروع.'
    ],
    tip: 'الحفاظ على توحيد رقم التقديم الأساسي وتغيير رقم الـ REV فقط يضمن دمج السلسلة الزمنية للبند بدقة 100%.',
    keywords: ['تتبع التقديمات', 'submittal tracker', 'rev', 'مراجعات', 'متأخرات']
  },
  {
    id: 'lesson-boq-deliverables',
    category: 'app-guide',
    order: '05',
    title: 'الأعمال المنفذة والمقايسة (BOQ) واستلامات الموقع',
    summary: 'ربط نسب الإنجاز ببنود المقايسة وتوثيق الاستلامات والملفات المتبادلة بين الموقع والإدارة.',
    durationMinutes: 3,
    targetTab: 'executed-works',
    targetLabel: 'الأعمال المنفذة',
    steps: [
      'في شاشة «الأعمال المنفذة» راجع بنود المقايسة (BOQ) وكمياتها وسجّل الأعمال المنفذة اليومية لحساب نسبة الإنجاز تلقائياً.',
      'في شاشة «استلامات الموقع» ارفع ملفات التسليمات (PDF / Excel) وحدد جهة الاستلام لتتبع حالة التسليم حتى تأكيد الاستلام.',
      'راجع شاشة «المهام» و«المشكلات» لمتابعة العوائق العاجلة وإغلاقها فور حلها.'
    ],
    tip: 'تظهر شارة رقمية بجانب كل مشروع في القائمة الجانبية تنبّهك فوراً بعدد التسليمات المعلقة بانتظار الاستلام.',
    keywords: ['مقايسة', 'boq', 'اعمال منفذة', 'استلامات الموقع', 'تسليمات', 'نسبة الانجاز']
  },
  {
    id: 'sop-naming',
    category: 'sop',
    order: '06',
    title: 'معيار ترقيم التقديمات الهندسية (Submittal Naming SOP)',
    summary: 'القواعد القياسية لكتابة أكواد التقديمات بدون تضارب لتسهيل الفرز والربط مع شيت اللوج.',
    durationMinutes: 3,
    steps: [
      'التزم بالصيغة القياسية للمشروع: كود المشروع - نوع المستند - التخصص - الرقم التسلسلي (مثال: MAS-RAV-IR-STR-0145).',
      'لا تضف رقم المراجعة داخل الرقم الأساسي إذا كان له عمود REV منفصل، واكتفِ بوضع الرقم (0، 1، 2) في خانة REV.',
      'تجنّب المسافات الزائدة أو الرموز العشوائية داخل رقم التقديم حتى يسهل ربط ملفات PDF باللوج تلقائياً.',
      'تأكد من تطابق كود التخصص (STR / ARC / ELEC / MECH / MEP / CIV) مع اسم الورقة في شيت اللوج.'
    ],
    tip: 'توحيد صيغة الكود من أول يوم في المشروع يوفر أكثر من 70% من وقت المراجعة والأرشفة لاحقاً.',
    keywords: ['ترقيم', 'تسمية', 'naming', 'sop', 'كود', 'معيار', 'تخصصات']
  },
  {
    id: 'sop-revision-cycle',
    category: 'sop',
    order: '07',
    title: 'دورة المراجعات والرد على ملاحظات الاستشاري (REV Cycle)',
    summary: 'متى ترفع مراجعة جديدة (REV +1) وكيف تتعامل مع حالات B و C و D و H.',
    durationMinutes: 3,
    steps: [
      'يبدأ كل بند جديد بـ REV 0 ويحمل حالة W (قيد المراجعة) فور إرساله للاستشاري.',
      'إذا عاد البند بحالة A (معتمد) أو B (معتمد مع ملاحظات)، يُسجّل ضمن نسبة الاعتماد ويُلتزم بتنفيذ ملاحظات B في الموقع.',
      'إذا عاد البند بحالة C (مرفوض — يعاد تقديمه) أو D (مرفوض نهائياً)، يُجهّز تعديل فني فوري ويُرفع برقم REV أعلى (REV 1 ثم REV 2).',
      'الحالة H (معلّق / Hold) تعني إيقاف مؤقت لحين استيفاء مستند أو قرار تصميمي ويجب متابعتها أسبوعياً.'
    ],
    tip: 'لا تعدّل الموقف القديم لـ REV 0 عند إعادة التقديم؛ بل أضف سطراً جديداً بـ REV 1 للحفاظ على سجل تاريخي سليم.',
    keywords: ['دورة المراجعة', 'ملاحظات الاستشاري', 'rev', 'مرفوض', 'معتمد', 'معلق']
  },
  {
    id: 'sop-daily-checklist',
    category: 'sop',
    order: '08',
    title: 'قائمة التحقق اليومية لمهندس مراقبة الوثائق (DC Checklist)',
    summary: 'الروتين اليومي المختصر لضمان عدم ضياع أي مستند أو تأخر أي اعتماد.',
    durationMinutes: 2,
    steps: [
      'صباحاً: راجع البنود قيد المراجعة (W) التي تجاوزت مدة الرد القياسية وأعد قائمة متابعة مع الاستشاري.',
      'ظهراً: طابق أرقام التقديمات الجديدة مع شيت اللوج قبل تسليمها رسمياً للتأكد من عدم تكرار الأرقام.',
      'نهاية اليوم: ارفع «التقرير اليومي» بجميع الأعمال المقدمة والمستلمة وأرفق نسخ المسح الضوئي المعتمدة (PDF).',
      'أسبوعياً: حدّث شيت اللوج الرئيسي من «مركز رفع اللوجات» وصدّر تقرير الموقف للإدارة بصيغة PDF أو Excel.'
    ],
    tip: 'تحديث التقرير اليومي في نهاية كل يوم عمل يمنع تراكم الملفات ويُبقي لوحة المؤشرات دقيقة لحظة بلحظة.',
    keywords: ['قائمة تحقق', 'checklist', 'روتين يومي', 'مراقبة الوثائق', 'dc']
  }
];

const STATUS_CODES: StatusCodeReference[] = [
  {
    code: 'A',
    titleAr: 'معتمد بدون ملاحظات',
    titleEn: 'Approved',
    meaning: 'المستند أو الفحص مقبول بالكامل من الاستشاري ويمكن التنفيذ أو الإغلاق فوراً.',
    actionRequired: 'حفظ النسخة المعتمدة في الأرشيف وتوزيعها على فريق التنفيذ.',
    accentClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
  },
  {
    code: 'B',
    titleAr: 'معتمد مع ملاحظات',
    titleEn: 'Approved with Comments',
    meaning: 'مقبول ويُسمح بالعمل به بشرط تنفيذ ملاحظات الاستشاري المسجلة على النسخة.',
    actionRequired: 'تعميم الملاحظات على مهندس التنفيذ وتوثيق استيفائها دون توقف العمل.',
    accentClass:
      'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30'
  },
  {
    code: 'W',
    titleAr: 'قيد المراجعة',
    titleEn: 'Under Review / Waiting',
    meaning: 'تم التسليم للاستشاري وفي انتظار صدور الرد الرسمي ضمن المدة التعاقدية.',
    actionRequired: 'متابعة الاستشاري دورياً ورصد أي تأخير يتجاوز المدة المقررة.',
    accentClass:
      'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30'
  },
  {
    code: 'C',
    titleAr: 'مرفوض — يعاد تقديمه',
    titleEn: 'Revise & Resubmit',
    meaning: 'يوجد ملاحظات جوهرية تمنع الاعتماد ويجب تعديل المستند وإعادة تقديمه.',
    actionRequired: 'تصحيح الملاحظات وإعادة الإرسال برقم مراجعة جديد (REV +1).',
    accentClass:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30'
  },
  {
    code: 'D',
    titleAr: 'مرفوض',
    titleEn: 'Rejected',
    meaning: 'غير مطابق للمواصفات أو العقد ولا يُقبل العمل به إطلاقاً.',
    actionRequired: 'تجهيز بديل فني مطابق تماماً للمواصفات وإعادة التقديم من جديد.',
    accentClass:
      'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30'
  },
  {
    code: 'H',
    titleAr: 'معلّق مؤقتاً',
    titleEn: 'On Hold',
    meaning: 'تم تعليق البت في التقديمة لحين استكمال معلومة أو اعتماد مرتبط.',
    actionRequired: 'تحديد سبب التعليق ومتابعة إزالته مع المكتب الفني أو الاستشاري.',
    accentClass:
      'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-700/40 dark:text-slate-300 dark:border-slate-600/50'
  }
];

export const EducationHubView: React.FC<EducationHubViewProps> = ({
  currentUser,
  onNavigateTab
}) => {
  const storageKey = `tiemas_edu_completed_${currentUser.id}`;

  const [activeSection, setActiveSection] = useState<SectionFilter>('all');
  const [selectedDocPhase, setSelectedDocPhase] = useState<'all' | DocCategoryId>('all');
  const [collapsedDocPhases, setCollapsedDocPhases] = useState<Set<DocCategoryId>>(
    () => new Set<DocCategoryId>(['engineering', 'qaqc', 'hse_correspondence', 'closeout'])
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedLessonIds, setExpandedLessonIds] = useState<Set<string>>(
    () => new Set(['lesson-daily-report'])
  );
  const [completedLessons, setCompletedLessons] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  const toggleDocPhaseCollapse = (phaseId: DocCategoryId) => {
    setCollapsedDocPhases((prev) => {
      const next = new Set(prev);
      if (next.has(phaseId)) {
        next.delete(phaseId);
      } else {
        next.add(phaseId);
      }
      return next;
    });
  };

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(completedLessons));
    } catch {
      // ignore storage errors
    }
  }, [completedLessons, storageKey]);

  const toggleLessonComplete = (lessonId: string) => {
    setCompletedLessons((prev) =>
      prev.includes(lessonId) ? prev.filter((id) => id !== lessonId) : [...prev, lessonId]
    );
  };

  const toggleLessonExpand = (lessonId: string) => {
    setExpandedLessonIds((prev) => {
      const next = new Set(prev);
      if (next.has(lessonId)) {
        next.delete(lessonId);
      } else {
        next.add(lessonId);
      }
      return next;
    });
  };

  const preparedQuery = useMemo(() => prepareSmartSearchQuery(searchQuery), [searchQuery]);

  const filteredLessons = useMemo(() => {
    return LESSONS.filter((lesson) => {
      if (activeSection === 'app-guide' && lesson.category !== 'app-guide') return false;
      if (activeSection === 'sop' && lesson.category !== 'sop') return false;
      if (activeSection === 'dc-codes') return false;
      if (!preparedQuery.norm) return true;
      return matchesSmartSearch(preparedQuery, [
        lesson.title,
        lesson.summary,
        lesson.tip,
        ...lesson.steps,
        ...lesson.keywords
      ]);
    });
  }, [activeSection, preparedQuery]);

  const filteredStatusCodes = useMemo(() => {
    if (activeSection !== 'all' && activeSection !== 'dc-codes') return [];
    if (!preparedQuery.norm) return STATUS_CODES;
    return STATUS_CODES.filter((item) =>
      matchesSmartSearch(preparedQuery, [
        item.code,
        item.titleAr,
        item.titleEn,
        item.meaning,
        item.actionRequired
      ])
    );
  }, [activeSection, preparedQuery]);

  const filteredDocCategories = useMemo(() => {
    if (activeSection !== 'all' && activeSection !== 'dc-codes') return [];
    const scopedCategories =
      selectedDocPhase === 'all'
        ? DC_DOC_CATEGORIES
        : DC_DOC_CATEGORIES.filter((cat) => cat.id === selectedDocPhase);

    if (!preparedQuery.norm) return scopedCategories;

    return scopedCategories
      .map((cat) => {
        const categoryMatches = matchesSmartSearch(preparedQuery, [
          cat.titleAr,
          cat.titleEn,
          cat.shortLabel
        ]);
        const matchingItems = categoryMatches
          ? cat.items
          : cat.items.filter((item) =>
              matchesSmartSearch(preparedQuery, [
                String(item.num),
                item.code,
                item.nameAr,
                item.nameEn,
                item.usage
              ])
            );
        return { ...cat, items: matchingItems };
      })
      .filter((cat) => cat.items.length > 0);
  }, [activeSection, selectedDocPhase, preparedQuery]);

  const filteredDocItemsTotal = useMemo(
    () => filteredDocCategories.reduce((sum, cat) => sum + cat.items.length, 0),
    [filteredDocCategories]
  );

  const areAllVisiblePhasesExpanded = useMemo(
    () =>
      filteredDocCategories.length > 0 &&
      filteredDocCategories.every((cat) => !collapsedDocPhases.has(cat.id)),
    [filteredDocCategories, collapsedDocPhases]
  );

  const handleToggleAllDocPhases = () => {
    if (areAllVisiblePhasesExpanded) {
      setCollapsedDocPhases(new Set(DC_DOC_CATEGORIES.map((c) => c.id)));
    } else {
      setCollapsedDocPhases(new Set());
    }
  };

  const completedCount = completedLessons.length;
  const totalLessons = LESSONS.length;
  const completionPct = totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;

  const hasAnyVisibleResult =
    filteredLessons.length > 0 ||
    filteredStatusCodes.length > 0 ||
    filteredDocCategories.length > 0;

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-16">
      {/* Header & Learning Progress */}
      <section className="bg-white dark:bg-[#131417] rounded-2xl p-4 sm:p-6 border border-[#D8E1EE] dark:border-[#2A2B30] shadow-xs dark:shadow-none">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-[#1E2027] border border-blue-200/80 dark:border-[#3F434F] text-blue-600 dark:text-[#D6D8DE] flex items-center justify-center shrink-0">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-[#F4F4F6]">
                المركز التعليمي — إدارة مراقبة الوثائق (DC)
              </h1>
              <p className="hidden md:block text-xs sm:text-sm text-slate-600 dark:text-[#A3A6B0] mt-0.5">
                دليل عملي تفاعلي لشرح شاشات منظومة TieMAS، أكواد الاعتماد والمستندات الهندسية، وإجراءات العمل القياسية.
              </p>
            </div>
          </div>

          {/* Progress Indicator */}
          <div className="flex items-center gap-3 bg-slate-50 dark:bg-[#1A1B1F] border border-slate-200 dark:border-[#2A2B30] rounded-xl px-3.5 py-2.5 shrink-0">
            <div className="min-w-[110px]">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                <span className="text-slate-600 dark:text-[#A3A6B0]">تقدمك التعليمي</span>
                <span dir="ltr" className="font-mono tabular-nums text-blue-600 dark:text-[#D6D8DE]">
                  {completedCount}/{totalLessons}
                </span>
              </div>
              <div className="mt-1.5 w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#2A2B30] overflow-hidden">
                <div
                  style={{ width: `${completionPct}%` }}
                  className="h-full bg-blue-600 dark:bg-[#B8BCC7] transition-all duration-200"
                />
              </div>
            </div>
            <span
              dir="ltr"
              className="font-mono tabular-nums text-sm font-extrabold text-slate-900 dark:text-[#F4F4F6]"
            >
              {completionPct}%
            </span>
          </div>
        </div>

        {/* Filter Tabs + Smart Search */}
        <div className="mt-4 pt-4 border-t border-slate-200/80 dark:border-[#2A2B30] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1A1B1F] border border-slate-200/80 dark:border-[#2A2B30]"
            role="tablist"
            aria-label="أقسام المركز التعليمي"
          >
            {(
              [
                { id: 'all', label: 'الكل' },
                { id: 'app-guide', label: 'دليل التطبيق' },
                { id: 'dc-codes', label: 'أكواد ومصطلحات DC' },
                { id: 'sop', label: 'إجراءات العمل' }
              ] as const
            ).map((tab) => {
              const isActive = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveSection(tab.id)}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-2xs dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:text-[#F8F9FA] dark:shadow-none'
                      : 'text-slate-600 dark:text-[#A3A6B0] hover:text-slate-900 dark:hover:text-[#F4F4F6]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-80">
            <Search className="w-4 h-4 text-slate-400 dark:text-[#7A7D87] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث عن شرح، كود (IR / MIR / REV)..."
              className="w-full h-10 pr-9 pl-3 rounded-xl bg-slate-50 dark:bg-[#1A1B1F] border border-slate-200 dark:border-[#2A2B30] text-xs sm:text-sm text-slate-900 dark:text-[#F4F4F6] placeholder:text-slate-400 dark:placeholder:text-[#7A7D87] focus:outline-none focus:ring-2 focus:ring-blue-500/35 dark:focus:ring-[#555A69]/40 focus:border-blue-500 dark:focus:border-[#555A69]"
            />
          </div>
        </div>
      </section>

      {/* Empty Search Result State */}
      {!hasAnyVisibleResult && (
        <div className="bg-white dark:bg-[#131417] rounded-2xl p-8 text-center border border-[#D8E1EE] dark:border-[#2A2B30] text-sm text-slate-500 dark:text-[#A3A6B0]">
          لا توجد دروس أو أكواد مطابقة لعبارة البحث «{searchQuery}».
        </div>
      )}

      {/* Lessons & Guides Section */}
      {filteredLessons.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F6] flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-blue-600 dark:text-[#D6D8DE] shrink-0" />
              <span>
                {activeSection === 'sop'
                  ? 'إجراءات العمل القياسية (SOP)'
                  : activeSection === 'app-guide'
                    ? 'دليل استخدام شاشات TieMAS'
                    : 'الدروس التفاعلية وإجراءات العمل'}
              </span>
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-[#A3A6B0]">
              {filteredLessons.length} درس
            </span>
          </div>

          <div className="space-y-2.5">
            {filteredLessons.map((lesson) => {
              const isExpanded = expandedLessonIds.has(lesson.id);
              const isDone = completedLessons.includes(lesson.id);
              const canJump =
                Boolean(lesson.targetTab && onNavigateTab) &&
                canAccessTab(currentUser, lesson.targetTab!);

              return (
                <article
                  key={lesson.id}
                  className="bg-white dark:bg-[#131417] rounded-2xl border border-[#D8E1EE] dark:border-[#2A2B30] shadow-xs dark:shadow-none overflow-hidden transition-colors"
                >
                  <div className="p-4 sm:p-5 flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleLessonExpand(lesson.id)}
                      aria-expanded={isExpanded}
                      className="flex-1 text-right flex items-start gap-3 cursor-pointer min-w-0"
                    >
                      <span
                        dir="ltr"
                        className={`w-8 h-8 rounded-lg font-mono tabular-nums text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${
                          isDone
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                            : 'bg-slate-100 text-slate-700 border border-slate-200 dark:bg-[#1A1B1F] dark:text-[#D6D8DE] dark:border-[#2A2B30]'
                        }`}
                      >
                        {lesson.order}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-[#A3A6B0] mb-0.5">
                          <span>
                            {lesson.category === 'app-guide' ? 'دليل التطبيق' : 'إجراء قياسي'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{lesson.durationMinutes} دقائق</span>
                          {isDone && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                تمت المراجعة
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="text-sm sm:text-[15px] font-extrabold text-slate-900 dark:text-[#F4F4F6] leading-snug">
                          {lesson.title}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-[#A3A6B0] mt-1 leading-relaxed">
                          {lesson.summary}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleLessonComplete(lesson.id)}
                        title={isDone ? 'إلغاء علامة الإتمام' : 'تحديد كمقروء'}
                        aria-label={isDone ? 'إلغاء علامة الإتمام' : 'تحديد كمقروء'}
                        className={`p-2 rounded-lg transition-colors cursor-pointer ${
                          isDone
                            ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10'
                            : 'text-slate-400 hover:text-blue-600 dark:hover:text-[#F8F9FA] hover:bg-slate-100 dark:hover:bg-[#1E1F24]'
                        }`}
                      >
                        {isDone ? (
                          <CheckCircle2 className="w-5 h-5" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleLessonExpand(lesson.id)}
                        aria-label={isExpanded ? 'إخفاء الخطوات' : 'عرض الخطوات'}
                        className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1E1F24] transition-colors cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-slate-200/80 dark:border-[#2A2B30] bg-slate-50/60 dark:bg-[#15161A] space-y-4">
                      <ol className="space-y-2.5">
                        {lesson.steps.map((step, idx) => (
                          <li
                            key={idx}
                            className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed"
                          >
                            <span
                              dir="ltr"
                              className="w-5 h-5 rounded-md bg-white dark:bg-[#222329] border border-slate-200 dark:border-[#34353D] text-blue-600 dark:text-[#D6D8DE] font-mono tabular-nums text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5"
                            >
                              {idx + 1}
                            </span>
                            <span>{step}</span>
                          </li>
                        ))}
                      </ol>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200/70 dark:border-[#2A2B30]">
                        <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-[#A3A6B0]">
                          <Lightbulb className="w-4 h-4 text-violet-500 shrink-0 mt-0.5" />
                          <span>{lesson.tip}</span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                          {canJump && lesson.targetTab && (
                            <button
                              type="button"
                              onClick={() => onNavigateTab?.(lesson.targetTab!)}
                              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-[#24262D] dark:border dark:border-[#3F434F] dark:hover:bg-[#2C2F38] dark:hover:border-[#555A69] text-white dark:text-[#F8F9FA] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                            >
                              <span>{lesson.targetLabel || 'جرّبها الآن'}</span>
                              <ArrowUpLeft className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* DC Status Codes Reference (A, B, C, D, W, H) */}
      {filteredStatusCodes.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F6] flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-blue-600 dark:text-[#D6D8DE] shrink-0" />
              <span>دليل أكواد موقف الاستشاري (A / B / C / D / W / H)</span>
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {filteredStatusCodes.map((item) => (
              <div
                key={item.code}
                className="bg-white dark:bg-[#131417] rounded-xl p-2.5 sm:p-3 border border-[#D8E1EE] dark:border-[#2A2B30] shadow-xs dark:shadow-none space-y-1.5"
              >
                <div className="flex items-center gap-2">
                  <span
                    dir="ltr"
                    className={`w-7 h-7 rounded-lg border font-mono text-xs font-extrabold flex items-center justify-center shrink-0 ${item.accentClass}`}
                  >
                    {item.code}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-1.5">
                      <h3 className="text-xs font-extrabold text-slate-900 dark:text-[#F4F4F6] truncate">
                        {item.titleAr}
                      </h3>
                      <span
                        dir="ltr"
                        className="text-[10px] font-mono text-slate-500 dark:text-[#A3A6B0] truncate shrink-0"
                      >
                        {item.titleEn}
                      </span>
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                  {item.meaning}
                </p>
                <div className="pt-1.5 border-t border-slate-100 dark:border-[#2A2B30] text-[10.5px] leading-snug text-slate-500 dark:text-[#A3A6B0]">
                  <span className="font-bold text-slate-700 dark:text-slate-200">الإجراء: </span>
                  {item.actionRequired}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 5-Category Comprehensive Document Control Encyclopedia (102 Documents) */}
      {(activeSection === 'all' || activeSection === 'dc-codes') && (
        <section className="space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F6] flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-blue-600 dark:text-[#D6D8DE] shrink-0" />
              <span>موسوعة مستندات المشروع ومراقبة الوثائق (5 تصنيفات · {TOTAL_DC_DOC_ITEMS_COUNT} مستند)</span>
            </h2>
            <div className="flex items-center gap-3 self-start sm:self-auto">
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-[#A3A6B0]">
                {filteredDocItemsTotal} / {TOTAL_DC_DOC_ITEMS_COUNT} مستند
              </span>
              {selectedDocPhase === 'all' && !preparedQuery.norm && filteredDocCategories.length > 1 && (
                <button
                  type="button"
                  onClick={handleToggleAllDocPhases}
                  className="text-xs font-bold text-blue-600 dark:text-[#D6D8DE] hover:underline cursor-pointer whitespace-nowrap"
                >
                  {areAllVisiblePhasesExpanded ? 'طيّ الكل' : 'فتح الكل'}
                </button>
              )}
            </div>
          </div>

          {/* Interactive 5-Category Selector Bar */}
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="تصفية المستندات حسب التصنيف"
          >
            <button
              type="button"
              onClick={() => setSelectedDocPhase('all')}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                selectedDocPhase === 'all'
                  ? 'bg-blue-600 text-white border-blue-600 dark:bg-[#24262D] dark:text-[#F8F9FA] dark:border-[#3F434F]'
                  : 'bg-white dark:bg-[#131417] text-slate-700 dark:text-[#A3A6B0] border-[#D8E1EE] dark:border-[#2A2B30] hover:border-blue-300 dark:hover:border-[#3A3B44]'
              }`}
            >
              كل التصنيفات ({TOTAL_DC_DOC_ITEMS_COUNT})
            </button>
            {DC_DOC_CATEGORIES.map((cat) => {
              const isSelected = selectedDocPhase === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSelectedDocPhase(cat.id);
                    setCollapsedDocPhases((prev) => {
                      const next = new Set(prev);
                      next.delete(cat.id);
                      return next;
                    });
                  }}
                  className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600 dark:bg-[#24262D] dark:text-[#F8F9FA] dark:border-[#3F434F]'
                      : 'bg-white dark:bg-[#131417] text-slate-700 dark:text-[#A3A6B0] border-[#D8E1EE] dark:border-[#2A2B30] hover:border-blue-300 dark:hover:border-[#3A3B44]'
                  }`}
                >
                  <span dir="ltr" className="font-mono text-[11px] opacity-75">
                    {cat.order}
                  </span>
                  <span>{cat.shortLabel}</span>
                  <span dir="ltr" className="font-mono text-[10px] opacity-75">
                    ({cat.items.length})
                  </span>
                </button>
              );
            })}
          </div>

          {/* Categorized Document Cards */}
          {filteredDocCategories.length > 0 && (
            <div className="space-y-3">
              {filteredDocCategories.map((category) => {
                const isCollapsed =
                  selectedDocPhase === 'all' &&
                  !preparedQuery.norm &&
                  collapsedDocPhases.has(category.id);

                return (
                  <div
                    key={category.id}
                    className="bg-white dark:bg-[#131417] rounded-2xl border border-[#D8E1EE] dark:border-[#2A2B30] shadow-xs dark:shadow-none overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleDocPhaseCollapse(category.id)}
                      aria-expanded={!isCollapsed}
                      className="w-full p-4 sm:px-5 border-b border-slate-200 dark:border-[#2A2B30] bg-slate-50/70 dark:bg-[#15161A] flex items-center justify-between gap-3 text-right cursor-pointer hover:bg-slate-100/70 dark:hover:bg-[#1A1B1F] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          dir="ltr"
                          className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-[#1E2027] border border-blue-200/80 dark:border-[#3F434F] text-blue-700 dark:text-[#D6D8DE] font-mono tabular-nums text-xs font-extrabold flex items-center justify-center shrink-0"
                        >
                          {category.order}
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-sm sm:text-[15px] font-extrabold text-slate-900 dark:text-[#F4F4F6] truncate">
                            {category.titleAr}
                          </h3>
                          <div
                            dir="ltr"
                            className="text-[11px] font-mono font-semibold text-slate-500 dark:text-[#A3A6B0] text-right truncate"
                          >
                            {category.titleEn}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-xs font-mono tabular-nums font-bold text-slate-500 dark:text-[#A3A6B0] whitespace-nowrap">
                          {category.items.length} مستند
                        </span>
                        {isCollapsed ? (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {!isCollapsed && (
                      <div className="divide-y divide-slate-200 dark:divide-[#2A2B30]">
                        {category.items.map((doc) => (
                          <div
                            key={doc.id}
                            className="p-3.5 sm:px-5 flex items-start gap-3 hover:bg-slate-50/70 dark:hover:bg-[#1A1B1F] transition-colors"
                          >
                            <span
                              dir="ltr"
                              className="w-7 text-[11px] font-mono tabular-nums font-bold text-slate-400 dark:text-[#7A7D87] pt-1.5 text-center shrink-0"
                            >
                              {doc.num}
                            </span>
                            <span
                              dir="ltr"
                              className="min-w-[92px] sm:min-w-[112px] px-2.5 py-1.5 rounded-lg bg-blue-50 dark:bg-[#1E2027] border border-blue-200/80 dark:border-[#3F434F] text-blue-700 dark:text-[#D6D8DE] font-mono text-[11px] sm:text-xs font-extrabold text-center shrink-0 mt-0.5"
                            >
                              {doc.code}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-sm font-extrabold text-slate-900 dark:text-[#F4F4F6]">
                                  {doc.nameAr}
                                </span>
                                <span
                                  aria-hidden="true"
                                  className="text-slate-300 dark:text-slate-600"
                                >
                                  ·
                                </span>
                                <span
                                  dir="ltr"
                                  className="text-xs font-mono font-medium text-slate-500 dark:text-[#A3A6B0]"
                                >
                                  {doc.nameEn}
                                </span>
                              </div>
                              <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                                {doc.usage}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
