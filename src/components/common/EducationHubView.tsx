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

type DocCategoryId =
  | 'contractual'
  | 'qaqc-planning'
  | 'technical-submittals'
  | 'site-inspections'
  | 'correspondence'
  | 'closeout';

interface DocTypeReference {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  usage: string;
}

interface DocTypeCategory {
  id: DocCategoryId;
  order: string;
  shortLabel: string;
  titleAr: string;
  titleEn: string;
  items: DocTypeReference[];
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

const DOC_CATEGORIES: DocTypeCategory[] = [
  {
    id: 'contractual',
    order: '01',
    shortLabel: 'ما قبل التنفيذ والتعاقد',
    titleAr: 'أولاً: مستندات ما قبل التنفيذ والتعاقد',
    titleEn: 'Contractual & Baseline',
    items: [
      {
        id: 'contract-agreement',
        code: 'Contract',
        nameAr: 'العقد',
        nameEn: 'Contract Agreement',
        usage: 'الوثيقة القانونية الملزمة بين المالك والمقاول.'
      },
      {
        id: 'loa-loi',
        code: 'LOA / LOI',
        nameAr: 'خطاب الترسية أو النوايا',
        nameEn: 'Letter of Award / Intent',
        usage: 'الخطاب الرسمي بقبول العرض المالي والفني والبدء في إجراءات التعاقد.'
      },
      {
        id: 'ntp',
        code: 'NTP',
        nameAr: 'أمر الإسناد / محضر استلام الموقع',
        nameEn: 'Notice to Proceed',
        usage: 'يحدد رسمياً تاريخ بداية مدة المشروع.'
      },
      {
        id: 'boq',
        code: 'BOQ',
        nameAr: 'جدول الكميات والأسعار',
        nameEn: 'Bill of Quantities',
        usage: 'تفصيل كل بنود الأعمال وكمياتها وأسعارها.'
      },
      {
        id: 'ifc-drawings',
        code: 'IFC Drawings',
        nameAr: 'لوحات التنفيذ المعتمدة',
        nameEn: 'Issued for Construction',
        usage: 'اللوحات التصميمية النهائية الموقّعة والمختومة للبدء في التنفيذ.'
      },
      {
        id: 'project-specs',
        code: 'Specs',
        nameAr: 'المواصفات الفنية للمشروع',
        nameEn: 'Project Specifications',
        usage: 'اشتراطات الخامات والاختبارات وطرق التنفيذ القياسية.'
      },
      {
        id: 'baseline-schedule',
        code: 'Baseline',
        nameAr: 'البرنامج الزمني المعتمد',
        nameEn: 'Baseline Schedule',
        usage: 'خطة العمل الزمنية (غالباً على Primavera P6) لقياس تقدم المشروع والتأخيرات.'
      },
      {
        id: 'org-chart',
        code: 'Org Chart',
        nameAr: 'الهيكل التنظيمي للمشروع',
        nameEn: 'Project Organization Chart',
        usage: 'يحدد أسماء ومسؤوليات فريق العمل وصلاحيات التوقيع والاعتماد.'
      },
      {
        id: 'pq',
        code: 'PQ',
        nameAr: 'التأهيل المسبق',
        nameEn: 'Pre-Qualification',
        usage: 'ملف تأهيل المقاولين الباطن أو الموردين لاعتمادهم من المالك/الاستشاري قبل التعاقد معهم.'
      }
    ]
  },
  {
    id: 'qaqc-planning',
    order: '02',
    shortLabel: 'الجودة والتخطيط',
    titleAr: 'ثانياً: مستندات الجودة والتخطيط',
    titleEn: 'QA/QC & Planning',
    items: [
      {
        id: 'pqp',
        code: 'PQP',
        nameAr: 'خطة جودة المشروع',
        nameEn: 'Project Quality Plan',
        usage: 'السياسة والإجراءات التي ستُطبق لضمان الجودة طوال فترة المشروع.'
      },
      {
        id: 'hse-plan',
        code: 'HSE Plan',
        nameAr: 'خطة السلامة والصحة المهنية',
        nameEn: 'Health, Safety & Environment Plan',
        usage: 'إجراءات الأمن والسلامة وإدارة المخاطر بالموقع.'
      },
      {
        id: 'itp',
        code: 'ITP',
        nameAr: 'خطة الفحص والاختبار',
        nameEn: 'Inspection and Test Plan',
        usage: 'تحدد نقاط التفتيش (Hold Points / Witness Points) لكل بند والاختبارات المطلوبة.'
      },
      {
        id: 'ms-mos',
        code: 'MS / MOS',
        nameAr: 'طريقة التنفيذ',
        nameEn: 'Method Statement',
        usage: 'شرح تفصيلي لكيفية تنفيذ بند معين خطوة بخطوة مع احتياطات السلامة.'
      },
      {
        id: 'ir-wir',
        code: 'IR / WIR',
        nameAr: 'طلب فحص أعمال',
        nameEn: 'Inspection Request / Work Inspection Request',
        usage: 'لتقديم الأعمال المنفذة بالموقع للاستشاري وفريق الجودة لفحصها واعتمادها قبل الانتقال للمرحلة التالية.'
      },
      {
        id: 'ts-test-report',
        code: 'TS',
        nameAr: 'تقرير اختبار',
        nameEn: 'Test Report',
        usage: 'يوثّق نتائج الاختبارات الميدانية أو المعملية للخامات والأعمال المنفذة (مثل اختبارات تكسير الخرسانة، اختبار ضغط المواسير، أو اختبارات الكابلات والتربة) لإثبات مطابقتها للمواصفات.'
      },
      {
        id: 'ppr-wpr-mpr',
        code: 'PPR / WPR / MPR',
        nameAr: 'تقارير الإنجاز',
        nameEn: 'Daily / Weekly / Monthly Progress Reports',
        usage: 'التقارير الدورية الرسمية لمتابعة نسب التنفيذ، العمالة، المعدات، والمعوقات.'
      }
    ]
  },
  {
    id: 'technical-submittals',
    order: '03',
    shortLabel: 'التقديمات الفنية',
    titleAr: 'ثالثاً: التقديمات الفنية واللوحات',
    titleEn: 'Technical Submittals',
    items: [
      {
        id: 'mat-mar',
        code: 'MAT / MAR',
        nameAr: 'طلب اعتماد خامات',
        nameEn: 'Material Approval Request',
        usage: 'لتقديم عينات وكتالوجات وشهادات اختبار أي مادة قبل شرائها وتوريدها للموقع.'
      },
      {
        id: 'sd',
        code: 'SD',
        nameAr: 'اللوحات التنفيذية',
        nameEn: 'Shop Drawings',
        usage: 'لوحات التفصيل التي يُعدها المقاول بناءً على لوحات الـ IFC لاعتمادها قبل التنفيذ.'
      },
      {
        id: 'cal',
        code: 'CAL',
        nameAr: 'الحسابات التصميمية',
        nameEn: 'Design Calculations',
        usage: 'مذكرات حسابية تُقدم لدعم اعتماد خامة أو لوحة تنفيذية.'
      },
      {
        id: 'cs',
        code: 'CS',
        nameAr: 'بيان المطابقة',
        nameEn: 'Compliance Statement',
        usage: 'مقارنة بين مواصفات المشروع ومواصفات الخامة المقدمة لإثبات مطابقتها.'
      },
      {
        id: 'rfi',
        code: 'RFI',
        nameAr: 'طلب استفسار فني',
        nameEn: 'Request for Information',
        usage: 'يُرسل للاستشاري عند وجود غموض أو تعارض في اللوحات أو المواصفات.'
      },
      {
        id: 'ts-technical',
        code: 'TS',
        nameAr: 'تقديم فني عام',
        nameEn: 'Technical Submittal',
        usage: 'يُستخدم للأنظمة المتكاملة أو المعدات أو المخططات الهندسية الخاصة.'
      }
    ]
  },
  {
    id: 'site-inspections',
    order: '04',
    shortLabel: 'الفحص الميداني',
    titleAr: 'رابعاً: طلبات الفحص والتفتيش الميداني',
    titleEn: 'Site Inspections',
    items: [
      {
        id: 'mir',
        code: 'MIR',
        nameAr: 'طلب فحص خامات',
        nameEn: 'Material Inspection Request',
        usage: 'يُرفع فور وصول الخامات المعتمدة إلى الموقع لفحصها ظاهرياً والتأكد من مطابقتها للـ MAR.'
      },
      {
        id: 'si-sit',
        code: 'SI / SIT',
        nameAr: 'تقرير فحص أو اختبار',
        nameEn: 'Site Inspection / Test Report',
        usage: 'نتائج الاختبارات الميدانية أو المعملية (مثل تكسير مكعبات الخرسانة أو اختبار ضغط المواسير).'
      },
      {
        id: 'sur',
        code: 'SUR',
        nameAr: 'طلب فحص مساحي',
        nameEn: 'Survey Request',
        usage: 'لفحص المناسيب والإحداثيات والحدود.'
      },
      {
        id: 'ncr',
        code: 'NCR',
        nameAr: 'تقرير عدم مطابقة',
        nameEn: 'Non-Conformance Report',
        usage: 'يُصدره الاستشاري أو فريق الجودة عند تنفيذ عمل مخالف للمواصفات ويتطلب إصلاحاً وإغلاقاً رسمياً.'
      },
      {
        id: 'sor-obs',
        code: 'SOR / OBS',
        nameAr: 'تقرير ملاحظات موقع',
        nameEn: 'Site Observation Report',
        usage: 'ملاحظات استباقية أو بسيطة لتصحيحها قبل أن تتحول إلى NCR.'
      },
      {
        id: 'crs',
        code: 'CRS',
        nameAr: 'شيت الرد على الملاحظات',
        nameEn: 'Comment Resolution Sheet',
        usage: 'جدول رسمي يوضح كل ملاحظة للاستشاري وكيفية الرد عليها ومعالجتها في المراجعة التالية (REV).'
      }
    ]
  },
  {
    id: 'correspondence',
    order: '05',
    shortLabel: 'المراسلات والتغييرات',
    titleAr: 'خامساً: المراسلات والتعليمات والتغييرات',
    titleEn: 'Correspondence & Contractual',
    items: [
      {
        id: 'tr',
        code: 'TR',
        nameAr: 'مذكرة تسليم رسمية',
        nameEn: 'Transmittal',
        usage: '«الغلاف الرسمي» الذي يُثبت إرسال واستلام أي مستند أو لوحة أو عينة بين الأطراف برقم وتاريخ وتوقيع.'
      },
      {
        id: 'ltr',
        code: 'LTR',
        nameAr: 'خطاب رسمي',
        nameEn: 'Official Letter',
        usage: 'المراسلات الرسمية عالية المستوى بين المقاول والاستشاري والمالك.'
      },
      {
        id: 'mom',
        code: 'MOM',
        nameAr: 'محضر اجتماع',
        nameEn: 'Minutes of Meeting',
        usage: 'توثيق رسمي لكل ما نوقش واتُفق عليه في الاجتماعات الدورية مع تحديد المسؤوليات والمواعيد.'
      },
      {
        id: 'si-instruction',
        code: 'SI',
        nameAr: 'تعليمات موقع',
        nameEn: 'Site Instruction',
        usage: 'توجيهات رسمية يصدرها الاستشاري بالموقع (وقد يترتب عليها تكلفة أو مدة زمنية).'
      },
      {
        id: 'vo-co',
        code: 'VO / CO',
        nameAr: 'أمر تغيير',
        nameEn: 'Variation Order / Change Order',
        usage: 'التعديلات الرسمية في نطاق العمل أو الكميات أو المواصفات المعتمدة مالياً وزمنياً.'
      },
      {
        id: 'eot',
        code: 'EOT',
        nameAr: 'طلب تمديد مدة',
        nameEn: 'Extension of Time',
        usage: 'طلب رسمي لمد زمن المشروع بسبب تأخيرات لا يتحملها المقاول.'
      },
      {
        id: 'ipc',
        code: 'IPC',
        nameAr: 'المستخلص الدوري',
        nameEn: 'Interim Payment Certificate',
        usage: 'المطالبة المالية الرسمية المعتمدة بقيمة الأعمال المنفذة خلال الفترة.'
      }
    ]
  },
  {
    id: 'closeout',
    order: '06',
    shortLabel: 'التسليم والإغلاق',
    titleAr: 'سادساً: مستندات التسليم النهائي والإغلاق',
    titleEn: 'Closeout & Handover',
    items: [
      {
        id: 'as-built',
        code: 'As-Built',
        nameAr: 'لوحات ما تم تنفيذه فعلياً',
        nameEn: 'As-Built Drawings',
        usage: 'لوحات محدثة بالكامل تعكس الوضع النهائي الفعلي للمشروع بعد كل التعديلات الميدانية.'
      },
      {
        id: 'om-manual',
        code: 'O&M Manual',
        nameAr: 'كتيبات التشغيل والصيانة',
        nameEn: 'Operation & Maintenance Manual',
        usage: 'أدلة التشغيل والصيانة للمعدات والأنظمة الميكانيكية والكهربائية.'
      },
      {
        id: 'snag-punch',
        code: 'Snag / Punch',
        nameAr: 'قائمة الملاحظات النهائية',
        nameEn: 'Snag List / Punch List',
        usage: 'حصر بكل الملاحظات النهائية البسيطة المطلوب إنهاؤها قبل الاستلام الابتدائي.'
      },
      {
        id: 'tc-reports',
        code: 'T&C Reports',
        nameAr: 'تقارير الاختبار والتشغيل التجريبي',
        nameEn: 'Testing & Commissioning Reports',
        usage: 'إثبات أن جميع الأنظمة تعمل بكفاءة وفق التصميم.'
      },
      {
        id: 'warranties',
        code: 'Warranties',
        nameAr: 'شهادات الضمان',
        nameEn: 'Warranties & Guarantees',
        usage: 'ضمانات المصنعين والموردين (مثل العزل، المصاعد، التكييف).'
      },
      {
        id: 'spare-parts',
        code: 'Spare Parts',
        nameAr: 'قائمة قطع الغيار',
        nameEn: 'Spare Parts List',
        usage: 'تسليم قطع الغيار المتفق عليها تعاقدياً.'
      },
      {
        id: 'toc',
        code: 'TOC',
        nameAr: 'شهادة الاستلام الابتدائي',
        nameEn: 'Taking-Over Certificate',
        usage: 'الإقرار الرسمي بانتهاء المشروع وتسليمه للمالك وبدء فترة الضمان (DLP).'
      },
      {
        id: 'dlc-fac',
        code: 'DLC / FAC',
        nameAr: 'شهادة الاستلام النهائي',
        nameEn: 'Defects Liability / Final Acceptance Certificate',
        usage: 'الإغلاق النهائي للتعاقد بعد انتهاء فترة الضمان وإغلاق كافة الملاحظات.'
      }
    ]
  }
];

const TOTAL_DOC_ITEMS_COUNT = DOC_CATEGORIES.reduce((sum, cat) => sum + cat.items.length, 0);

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
    explanation: 'MIR (Material Inspection Request) هو طلب فحص المواد المورّدة للموقع ومطابقتها للاعتماد المسبق (MAR) قبل التركيب.'
  },
  {
    id: 'q4',
    question: 'ما المستند الذي يُعد «الغلاف الرسمي» لإثبات إرسال واستلام أي لوحة أو مستند برقم وتاريخ وتوقيع؟',
    options: ['TR (Transmittal)', 'SOR', 'IPC', 'EOT'],
    correctIndex: 0,
    explanation: 'مذكرة التسليم الرسمية TR (Transmittal) توثق إرسال واستلام أي مستند أو لوحة أو عينة بين الأطراف برقم وتاريخ وتوقيع.'
  },
  {
    id: 'q5',
    question: 'أي شهادة تُصدر للإقرار الرسمي بانتهاء المشروع وتسليمه للمالك وبدء فترة الضمان (DLP)؟',
    options: ['PQ', 'NTP', 'TOC (Taking-Over Certificate)', 'ITP'],
    correctIndex: 2,
    explanation: 'شهادة الاستلام الابتدائي TOC تُقر بانتهاء المشروع وتسليمه للمالك وبدء فترة الضمان، بينما DLC / FAC هي الاستلام النهائي بعد انتهاء الضمان.'
  },
  {
    id: 'q6',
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
  const [selectedDocPhase, setSelectedDocPhase] = useState<'all' | DocCategoryId>('all');
  const [collapsedDocPhases, setCollapsedDocPhases] = useState<Set<DocCategoryId>>(() => new Set());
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

  const filteredDocCategories = useMemo(() => {
    if (activeSection !== 'all' && activeSection !== 'dc-codes') return [];
    const scopedCategories =
      selectedDocPhase === 'all'
        ? DOC_CATEGORIES
        : DOC_CATEGORIES.filter((cat) => cat.id === selectedDocPhase);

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
    filteredDocCategories.length > 0 ||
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

      {/* 6-Phase Comprehensive Document Control Encyclopedia */}
      {(activeSection === 'all' || activeSection === 'dc-codes') && (
        <section className="space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-[#F4F4F5] flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-blue-600 dark:text-[#F59E0B] shrink-0" />
              <span>موسوعة مستندات المشروع ومراقبة الوثائق (6 مراحل)</span>
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-[#A1A1AA]">
              {filteredDocItemsTotal} / {TOTAL_DOC_ITEMS_COUNT} مستند
            </span>
          </div>

          {/* Interactive Phase Selector Bar */}
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="تصفية المستندات حسب مرحلة المشروع"
          >
            <button
              type="button"
              onClick={() => setSelectedDocPhase('all')}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                selectedDocPhase === 'all'
                  ? 'bg-blue-600 text-white border-blue-600 dark:bg-[#F59E0B] dark:text-[#0A0A0A] dark:border-[#F59E0B]'
                  : 'bg-white dark:bg-[#121212] text-slate-700 dark:text-[#A1A1AA] border-[#D8E1EE] dark:border-[#262626] hover:border-blue-300 dark:hover:border-[#3A3A3A]'
              }`}
            >
              كل المراحل ({TOTAL_DOC_ITEMS_COUNT})
            </button>
            {DOC_CATEGORIES.map((cat) => {
              const isSelected = selectedDocPhase === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedDocPhase(cat.id)}
                  className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600 dark:bg-[#F59E0B] dark:text-[#0A0A0A] dark:border-[#F59E0B]'
                      : 'bg-white dark:bg-[#121212] text-slate-700 dark:text-[#A1A1AA] border-[#D8E1EE] dark:border-[#262626] hover:border-blue-300 dark:hover:border-[#3A3A3A]'
                  }`}
                >
                  <span dir="ltr" className="font-mono text-[11px] opacity-75">
                    {cat.order}
                  </span>
                  <span>{cat.shortLabel}</span>
                </button>
              );
            })}
          </div>

          {/* Categorized Document Cards */}
          {filteredDocCategories.length > 0 && (
            <div className="space-y-3">
              {filteredDocCategories.map((category) => {
                const isCollapsed =
                  !preparedQuery.norm && collapsedDocPhases.has(category.id);

                return (
                  <div
                    key={category.id}
                    className="bg-white dark:bg-[#121212] rounded-2xl border border-[#D8E1EE] dark:border-[#262626] shadow-xs dark:shadow-none overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleDocPhaseCollapse(category.id)}
                      aria-expanded={!isCollapsed}
                      className="w-full p-4 sm:px-5 border-b border-slate-200 dark:border-[#262626] bg-slate-50/70 dark:bg-[#161616] flex items-center justify-between gap-3 text-right cursor-pointer hover:bg-slate-100/70 dark:hover:bg-[#1B1B1B] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          dir="ltr"
                          className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-[#F59E0B]/15 border border-blue-200/80 dark:border-[#F59E0B]/30 text-blue-700 dark:text-[#F59E0B] font-mono tabular-nums text-xs font-extrabold flex items-center justify-center shrink-0"
                        >
                          {category.order}
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-sm sm:text-[15px] font-extrabold text-slate-900 dark:text-[#F4F4F5] truncate">
                            {category.titleAr}
                          </h3>
                          <div
                            dir="ltr"
                            className="text-[11px] font-mono font-semibold text-slate-500 dark:text-[#A1A1AA] text-right truncate"
                          >
                            {category.titleEn}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-xs font-mono tabular-nums font-bold text-slate-500 dark:text-[#A1A1AA] whitespace-nowrap">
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
                      <div className="divide-y divide-slate-200 dark:divide-[#262626]">
                        {category.items.map((doc) => (
                          <div
                            key={doc.id}
                            className="p-4 sm:px-5 flex items-start gap-3.5 hover:bg-slate-50/70 dark:hover:bg-[#171717] transition-colors"
                          >
                            <span
                              dir="ltr"
                              className="min-w-[96px] sm:min-w-[116px] px-2.5 py-1.5 rounded-lg bg-blue-50 dark:bg-[#F59E0B]/15 border border-blue-200/80 dark:border-[#F59E0B]/30 text-blue-700 dark:text-[#F59E0B] font-mono text-[11px] sm:text-xs font-extrabold text-center shrink-0 mt-0.5"
                            >
                              {doc.code}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-sm font-extrabold text-slate-900 dark:text-[#F4F4F5]">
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
                                  className="text-xs font-mono font-medium text-slate-500 dark:text-[#A1A1AA]"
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
