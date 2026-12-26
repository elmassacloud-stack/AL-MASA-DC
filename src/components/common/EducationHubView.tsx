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
  Award,
  RotateCcw,
  Check,
  X,
  Lightbulb
} from 'lucide-react';
import { AppTabId, UserProfile } from '../../types';
import { canAccessTab } from '../../utils/accessControl';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

interface EducationHubViewProps {
  currentUser: UserProfile;
  onNavigateTab?: (tabId: string) => void;
}

type SectionFilter = 'all' | 'app-guide' | 'dc-codes' | 'sop' | 'quiz';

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

interface DocTypeReference {
  code: string;
  nameAr: string;
  nameEn: string;
  usage: string;
  exampleCode: string;
}

interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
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
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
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

const DOC_TYPES: DocTypeReference[] = [
  {
    code: 'IR / WIR',
    nameAr: 'طلب فحص واستلام أعمال',
    nameEn: 'Inspection / Work Inspection Request',
    usage: 'يُقدم قبل أو أثناء تنفيذ بند بالموقع لاستلامه فنياً من مهندس الاستشاري (مثل صب خرسانة أو تأسيس كهرباء).',
    exampleCode: 'MAS-IR-STR-0124'
  },
  {
    code: 'MIR',
    nameAr: 'طلب فحص خامات ومواد',
    nameEn: 'Material Inspection Request',
    usage: 'لفحص المواد المورّدة إلى الموقع والتأكد من مطابقتها للاعتماد المسبق (MAT) قبل التركيب.',
    exampleCode: 'MAS-MIR-ELEC-0042'
  },
  {
    code: 'SD',
    nameAr: 'رسومات تنفيذية (شوب درونج)',
    nameEn: 'Shop Drawings',
    usage: 'الرسومات التفصيلية المعدّة من المكتب الفني للتنفيذ بالموقع بعد اعتمادها من الاستشاري.',
    exampleCode: 'MAS-SD-ARC-0088'
  },
  {
    code: 'MS / MOS',
    nameAr: 'طريقة تنفيذ الأعمال',
    nameEn: 'Method Statement',
    usage: 'مستند فني يشرح خطوات تنفيذ بند محدد ومعايير الجودة والسلامة المهنية المتبعة.',
    exampleCode: 'MAS-MOS-STR-0015'
  },
  {
    code: 'RFI',
    nameAr: 'طلب استفسار فني',
    nameEn: 'Request for Information',
    usage: 'يُرسل للاستشاري لتوضيح تعارض في المخططات أو استكمال معلومة تصميمية ناقصة.',
    exampleCode: 'MAS-RFI-MEP-0031'
  },
  {
    code: 'MAT / MAR',
    nameAr: 'اعتماد مواد وعينات',
    nameEn: 'Material Approval Request',
    usage: 'تقديم كتالوجات وعينات وموردين لاعتماد الخامة قبل توريدها للمشروع.',
    exampleCode: 'MAS-MAT-ARC-0019'
  },
  {
    code: 'NCR',
    nameAr: 'تقرير عدم مطابقة',
    nameEn: 'Non-Conformance Report',
    usage: 'مستند يُصدر عند وجود مخالفة للمواصفات الفنية ويتطلب خطة تصحيحية رسمية لإغلاقه.',
    exampleCode: 'MAS-NCR-STR-0004'
  },
  {
    code: 'QS / BOQ',
    nameAr: 'حصر كميات ومقايسة',
    nameEn: 'Quantity Surveying / Bill of Quantities',
    usage: 'جداول الكميات والمستخلصات ومقارنة الأعمال المنفذة بالمقايسة التعاقدية للمشروع.',
    exampleCode: 'MAS-QS-CIV-0007'
  }
];

const QUIZ_QUESTIONS: QuizQuestion[] = [
  {
    id: 'q1',
    question: 'عندما يعود تقديم هندسي من الاستشاري بكود (B)، ماذا يعني ذلك؟',
    options: [
      'مرفوض ويجب إيقاف التنفيذ فوراً',
      'معتمد مع ملاحظات ويُسمح بالعمل مع تنفيذ الملاحظات',
      'قيد المراجعة ولم يصدر رد بعد',
      'معلّق مؤقتاً لحين قرار المالك'
    ],
    correctIndex: 1,
    explanation: 'الكود (B — Approved with Comments) يعني اعتماد البند مع الالتزام بتنفيذ ملاحظات الاستشاري، ويُحتسب ضمن نسبة الاعتماد (A+B).'
  },
  {
    id: 'q2',
    question: 'إذا رُفض بند برقم مراجعة (REV 0) بحالة (C)، ما الإجراء الصحيح في نظام TieMAS؟',
    options: [
      'تعديل السجل القديم وحذف REV 0 تماماً',
      'إعادة التقديم بنفس رقم REV 0',
      'إضافة تقديمة جديدة برقم REV 1 بعد تعديل الملاحظات',
      'تغيير رقم المشروع بالكامل'
    ],
    correctIndex: 2,
    explanation: 'الحفاظ على REV 0 كما هو وإضافة REV 1 يحفظ السجل التاريخي الكامل للتقديمة ويتيح لرادار التتبع ربط جميع المراجعات تلقائياً.'
  },
  {
    id: 'q3',
    question: 'ما نوع المستند المستخدم لفحص الخامات والمواد المورّدة للموقع قبل تركيبها؟',
    options: ['RFI', 'MIR', 'NCR', 'MOS'],
    correctIndex: 1,
    explanation: 'MIR (Material Inspection Request) هو طلب فحص المواد المورّدة للموقع ومطابقتها للاعتماد المسبق قبل التركيب.'
  },
  {
    id: 'q4',
    question: 'كيف يمكنك تصفية مؤشرات لوحة تحليل اللوجات لتعرض تخصصاً محدداً فقط مثل (IR_STR)؟',
    options: [
      'حذف باقي الأوراق من ملف الإكسل يدوياً',
      'استخدام زر «فلتر البنود» الشجري داخل لوحة تحليل اللوجات',
      'إنشاء مشروع جديد لكل تخصص',
      'لا يمكن تصفية المؤشرات حسب التخصص'
    ],
    correctIndex: 1,
    explanation: 'يتيح زر «فلتر البنود» الشجري اختيار تخصصات أو شيتات محددة لتُعاد حسابات الكروت والرسوم البيانية لحظياً.'
  }
];

export const EducationHubView: React.FC<EducationHubViewProps> = ({
  currentUser,
  onNavigateTab
}) => {
  const storageKey = `tiemas_edu_completed_${currentUser.id}`;

  const [activeSection, setActiveSection] = useState<SectionFilter>('all');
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

  // Quick Quiz state
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState<boolean>(false);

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
      if (activeSection === 'dc-codes' || activeSection === 'quiz') return false;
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

  const filteredDocTypes = useMemo(() => {
    if (activeSection !== 'all' && activeSection !== 'dc-codes') return [];
    if (!preparedQuery.norm) return DOC_TYPES;
    return DOC_TYPES.filter((item) =>
      matchesSmartSearch(preparedQuery, [
        item.code,
        item.nameAr,
        item.nameEn,
        item.usage,
        item.exampleCode
      ])
    );
  }, [activeSection, preparedQuery]);

  const completedCount = completedLessons.length;
  const totalLessons = LESSONS.length;
  const completionPct = totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;

  const quizScore = useMemo(() => {
    return QUIZ_QUESTIONS.reduce(
      (acc, q) => acc + (quizAnswers[q.id] === q.correctIndex ? 1 : 0),
      0
    );
  }, [quizAnswers]);

  const allQuizAnswered = QUIZ_QUESTIONS.every((q) => typeof quizAnswers[q.id] === 'number');

  const hasAnyVisibleResult =
    filteredLessons.length > 0 ||
    filteredStatusCodes.length > 0 ||
    filteredDocTypes.length > 0 ||
    activeSection === 'quiz';

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-16">
      {/* Header & Learning Progress */}
      <section className="bg-white dark:bg-[#121212] rounded-2xl p-4 sm:p-6 border border-[#D8E1EE] dark:border-[#262626] shadow-xs dark:shadow-none">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-[#F59E0B]/15 border border-blue-200/80 dark:border-[#F59E0B]/30 text-blue-600 dark:text-[#F59E0B] flex items-center justify-center shrink-0">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-[#F4F4F5]">
                المركز التعليمي — إدارة مراقبة الوثائق (DC)
              </h1>
              <p className="hidden md:block text-xs sm:text-sm text-slate-600 dark:text-[#A1A1AA] mt-0.5">
                دليل عملي تفاعلي لشرح شاشات منظومة TieMAS، أكواد الاعتماد والمستندات الهندسية، وإجراءات العمل القياسية.
              </p>
            </div>
          </div>

          {/* Progress Indicator */}
          <div className="flex items-center gap-3 bg-slate-50 dark:bg-[#181818] border border-slate-200 dark:border-[#262626] rounded-xl px-3.5 py-2.5 shrink-0">
            <div className="min-w-[110px]">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                <span className="text-slate-600 dark:text-[#A1A1AA]">تقدمك التعليمي</span>
                <span dir="ltr" className="font-mono tabular-nums text-blue-600 dark:text-[#F59E0B]">
                  {completedCount}/{totalLessons}
                </span>
              </div>
              <div className="mt-1.5 w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#262626] overflow-hidden">
                <div
                  style={{ width: `${completionPct}%` }}
                  className="h-full bg-blue-600 dark:bg-[#F59E0B] transition-all duration-200"
                />
              </div>
            </div>
            <span
              dir="ltr"
              className="font-mono tabular-nums text-sm font-extrabold text-slate-900 dark:text-[#F4F4F5]"
            >
              {completionPct}%
            </span>
          </div>
        </div>

        {/* Filter Tabs + Smart Search */}
        <div className="mt-4 pt-4 border-t border-slate-200/80 dark:border-[#262626] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1A1A1A] border border-slate-200/80 dark:border-[#262626]"
            role="tablist"
            aria-label="أقسام المركز التعليمي"
          >
            {(
              [
                { id: 'all', label: 'الكل' },
                { id: 'app-guide', label: 'دليل التطبيق' },
                { id: 'dc-codes', label: 'أكواد ومصطلحات DC' },
                { id: 'sop', label: 'إجراءات العمل' },
                { id: 'quiz', label: 'اختبار سريع' }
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
                      ? 'bg-blue-600 text-white shadow-2xs dark:bg-[#F59E0B] dark:text-[#0A0A0A] dark:shadow-none'
                      : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {activeSection !== 'quiz' && (
            <div className="relative w-full lg:w-80">
              <Search className="w-4 h-4 text-slate-400 dark:text-[#71717A] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن شرح، كود (IR / MIR / REV)..."
                className="w-full h-10 pr-9 pl-3 rounded-xl bg-slate-50 dark:bg-[#181818] border border-slate-200 dark:border-[#262626] text-xs sm:text-sm text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-none focus:ring-2 focus:ring-blue-500/35 dark:focus:ring-[#F59E0B]/35 focus:border-blue-500 dark:focus:border-[#F59E0B]"
              />
            </div>
          )}
        </div>
      </section>

      {/* Empty Search Result State */}
      {!hasAnyVisibleResult && (
        <div className="bg-white dark:bg-[#121212] rounded-2xl p-8 text-center border border-[#D8E1EE] dark:border-[#262626] text-sm text-slate-500 dark:text-[#A1A1AA]">
          لا توجد دروس أو أكواد مطابقة لعبارة البحث «{searchQuery}».
        </div>
      )}

      {/* Lessons & Guides Section */}
      {filteredLessons.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F5] flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-blue-600 dark:text-[#F59E0B] shrink-0" />
              <span>
                {activeSection === 'sop'
                  ? 'إجراءات العمل القياسية (SOP)'
                  : activeSection === 'app-guide'
                    ? 'دليل استخدام شاشات TieMAS'
                    : 'الدروس التفاعلية وإجراءات العمل'}
              </span>
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-[#A1A1AA]">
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
                  className="bg-white dark:bg-[#121212] rounded-2xl border border-[#D8E1EE] dark:border-[#262626] shadow-xs dark:shadow-none overflow-hidden transition-colors"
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
                            : 'bg-slate-100 text-slate-700 border border-slate-200 dark:bg-[#1A1A1A] dark:text-[#F59E0B] dark:border-[#2A2A2A]'
                        }`}
                      >
                        {lesson.order}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-[#A1A1AA] mb-0.5">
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
                        <h3 className="text-sm sm:text-[15px] font-extrabold text-slate-900 dark:text-[#F4F4F5] leading-snug">
                          {lesson.title}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-[#A1A1AA] mt-1 leading-relaxed">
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
                            : 'text-slate-400 hover:text-blue-600 dark:hover:text-[#F59E0B] hover:bg-slate-100 dark:hover:bg-[#1E1E1E]'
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
                        className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1E1E1E] transition-colors cursor-pointer"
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
                    <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-slate-200/80 dark:border-[#262626] bg-slate-50/60 dark:bg-[#161616] space-y-4">
                      <ol className="space-y-2.5">
                        {lesson.steps.map((step, idx) => (
                          <li
                            key={idx}
                            className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed"
                          >
                            <span
                              dir="ltr"
                              className="w-5 h-5 rounded-md bg-white dark:bg-[#222222] border border-slate-200 dark:border-[#333333] text-blue-600 dark:text-[#F59E0B] font-mono tabular-nums text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5"
                            >
                              {idx + 1}
                            </span>
                            <span>{step}</span>
                          </li>
                        ))}
                      </ol>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200/70 dark:border-[#262626]">
                        <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-[#A1A1AA]">
                          <Lightbulb className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                          <span>{lesson.tip}</span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                          {canJump && lesson.targetTab && (
                            <button
                              type="button"
                              onClick={() => onNavigateTab?.(lesson.targetTab!)}
                              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-[#F59E0B] dark:hover:bg-[#D97706] text-white dark:text-[#0A0A0A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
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
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F5] flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-blue-600 dark:text-[#F59E0B] shrink-0" />
              <span>دليل أكواد موقف الاستشاري (A / B / C / D / W / H)</span>
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredStatusCodes.map((item) => (
              <div
                key={item.code}
                className="bg-white dark:bg-[#121212] rounded-2xl p-4 border border-[#D8E1EE] dark:border-[#262626] shadow-xs dark:shadow-none space-y-2.5"
              >
                <div className="flex items-center gap-3">
                  <span
                    dir="ltr"
                    className={`w-10 h-10 rounded-xl border font-mono text-base font-extrabold flex items-center justify-center shrink-0 ${item.accentClass}`}
                  >
                    {item.code}
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-[#F4F4F5] truncate">
                      {item.titleAr}
                    </h3>
                    <div
                      dir="ltr"
                      className="text-[11px] font-mono text-slate-500 dark:text-[#A1A1AA] text-right truncate"
                    >
                      {item.titleEn}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {item.meaning}
                </p>
                <div className="pt-2 border-t border-slate-100 dark:border-[#262626] text-[11.5px] text-slate-500 dark:text-[#A1A1AA]">
                  <span className="font-bold text-slate-700 dark:text-slate-200">الإجراء المطلوب: </span>
                  {item.actionRequired}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Document Types Reference Table */}
      {filteredDocTypes.length > 0 && (
        <section className="bg-white dark:bg-[#121212] rounded-2xl border border-[#D8E1EE] dark:border-[#262626] shadow-xs dark:shadow-none overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-[#262626] flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F5] flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-blue-600 dark:text-[#F59E0B] shrink-0" />
              <span>دليل اختصارات المستندات الهندسية (IR, MIR, SD, RFI...)</span>
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-[#A1A1AA]">
              {filteredDocTypes.length} نوع
            </span>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-[#262626]">
            {filteredDocTypes.map((doc) => (
              <div
                key={doc.code}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-[#171717] transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    dir="ltr"
                    className="min-w-[74px] px-2.5 py-1.5 rounded-lg bg-blue-50 dark:bg-[#F59E0B]/15 border border-blue-200/80 dark:border-[#F59E0B]/30 text-blue-700 dark:text-[#F59E0B] font-mono text-xs font-extrabold text-center shrink-0"
                  >
                    {doc.code}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-sm font-extrabold text-slate-900 dark:text-[#F4F4F5]">
                        {doc.nameAr}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                        ·
                      </span>
                      <span dir="ltr" className="text-xs font-mono text-slate-500 dark:text-[#A1A1AA]">
                        {doc.nameEn}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                      {doc.usage}
                    </p>
                  </div>
                </div>

                <div
                  dir="ltr"
                  className="text-[11px] font-mono font-semibold text-slate-500 dark:text-[#A1A1AA] bg-slate-100 dark:bg-[#1A1A1A] px-2.5 py-1 rounded-lg self-start sm:self-center shrink-0"
                >
                  {doc.exampleCode}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Interactive Quick Knowledge Quiz */}
      {activeSection === 'quiz' && (
        <section className="bg-white dark:bg-[#121212] rounded-2xl p-4 sm:p-6 border border-[#D8E1EE] dark:border-[#262626] shadow-xs dark:shadow-none space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#262626]">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-[#F4F4F5] flex items-center gap-2">
                <Award className="w-5 h-5 text-blue-600 dark:text-[#F59E0B]" />
                <span>اختبار سريع لإجراءات مراقبة الوثائق و TieMAS</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-[#A1A1AA] mt-1">
                اختر الإجابة الصحيحة لكل سؤال للتأكد من إتقان أكواد الاستشاري وآلية العمل على النظام.
              </p>
            </div>

            {quizSubmitted && (
              <div className="flex items-center gap-3">
                <span className="text-sm font-extrabold text-blue-600 dark:text-[#F59E0B] font-mono tabular-nums">
                  النتيجة: {quizScore} / {QUIZ_QUESTIONS.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQuizAnswers({});
                    setQuizSubmitted(false);
                  }}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-[#333333] text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1C1C1C] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>إعادة المحاولة</span>
                </button>
              </div>
            )}
          </div>

          <div className="space-y-5">
            {QUIZ_QUESTIONS.map((q, qIdx) => {
              const selected = quizAnswers[q.id];
              return (
                <div
                  key={q.id}
                  className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#161616] border border-slate-200/80 dark:border-[#262626] space-y-3"
                >
                  <div className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5] flex items-start gap-2">
                    <span dir="ltr" className="font-mono text-blue-600 dark:text-[#F59E0B]">
                      0{qIdx + 1}.
                    </span>
                    <span>{q.question}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((option, optIdx) => {
                      const isChosen = selected === optIdx;
                      const isCorrect = optIdx === q.correctIndex;

                      let optionStyle =
                        'bg-white dark:bg-[#121212] border-slate-200 dark:border-[#2A2A2A] text-slate-700 dark:text-slate-200 hover:border-blue-400 dark:hover:border-[#F59E0B]/60';
                      if (quizSubmitted) {
                        if (isCorrect) {
                          optionStyle =
                            'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/50 text-emerald-900 dark:text-emerald-200 font-bold';
                        } else if (isChosen && !isCorrect) {
                          optionStyle =
                            'bg-rose-50 dark:bg-rose-500/15 border-rose-400 dark:border-rose-500/50 text-rose-900 dark:text-rose-200';
                        }
                      } else if (isChosen) {
                        optionStyle =
                          'bg-blue-50 dark:bg-[#F59E0B]/15 border-blue-500 dark:border-[#F59E0B] text-blue-900 dark:text-[#F59E0B] font-bold';
                      }

                      return (
                        <button
                          key={optIdx}
                          type="button"
                          disabled={quizSubmitted}
                          onClick={() =>
                            setQuizAnswers((prev) => ({
                              ...prev,
                              [q.id]: optIdx
                            }))
                          }
                          className={`p-3 rounded-xl border text-right text-xs sm:text-sm transition-colors flex items-center justify-between gap-2 ${
                            quizSubmitted ? 'cursor-default' : 'cursor-pointer'
                          } ${optionStyle}`}
                        >
                          <span>{option}</span>
                          {quizSubmitted && isCorrect && (
                            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          )}
                          {quizSubmitted && isChosen && !isCorrect && (
                            <X className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {quizSubmitted && (
                    <p className="text-xs text-slate-600 dark:text-[#A1A1AA] pt-1 leading-relaxed">
                      <span className="font-bold text-slate-800 dark:text-slate-200">التوضيح: </span>
                      {q.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {!quizSubmitted && (
            <div className="flex items-center justify-end">
              <button
                type="button"
                disabled={!allQuizAnswered}
                onClick={() => setQuizSubmitted(true)}
                className="min-h-[42px] px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-[#F59E0B] dark:hover:bg-[#D97706] disabled:opacity-45 disabled:cursor-not-allowed text-white dark:text-[#0A0A0A] text-sm font-bold cursor-pointer transition-colors"
              >
                عرض النتيجة والتصحيح
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
