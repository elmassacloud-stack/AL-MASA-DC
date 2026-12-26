export type DocCategoryId =
  | 'contractual'
  | 'engineering'
  | 'qaqc'
  | 'hse_correspondence'
  | 'closeout';

export interface DocTypeReference {
  num: number;
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  usage: string;
}

export interface DocTypeCategory {
  id: DocCategoryId;
  order: string;
  shortLabel: string;
  titleAr: string;
  titleEn: string;
  items: DocTypeReference[];
}

export const DC_DOC_CATEGORIES: DocTypeCategory[] = [
  {
    id: 'contractual',
    order: '01',
    shortLabel: 'تعاقدي وتجاري ومالي',
    titleAr: 'التصنيف 1: تعاقدي وتجاري ومالي',
    titleEn: 'Contractual, Commercial & Financial',
    items: [
      {
        num: 1,
        id: 'contract-agreement',
        code: 'Contract',
        nameAr: 'العقد',
        nameEn: 'Contract Agreement',
        usage: 'الوثيقة القانونية الملزمة التي تحدد حقوق والتزامات المالك والمقاول ونطاق الأعمال وقيمة ومدة المشروع.'
      },
      {
        num: 2,
        id: 'loa-loi',
        code: 'LOA / LOI',
        nameAr: 'خطاب الترسية أو النوايا',
        nameEn: 'Letter of Award / Intent',
        usage: 'الخطاب الرسمي بقبول العرض المالي والفني وإخطار المقاول بالبدء في إجراءات التعاقد والتجهيز.'
      },
      {
        num: 3,
        id: 'ntp',
        code: 'NTP',
        nameAr: 'أمر الإسناد / محضر استلام الموقع',
        nameEn: 'Notice to Proceed',
        usage: 'المستند الرسمي الذي يحدد تاريخ بداية مدة المشروع التعاقدية وبدء التنفيذ الفعلي بالموقع.'
      },
      {
        num: 4,
        id: 'boq',
        code: 'BOQ',
        nameAr: 'جدول الكميات والأسعار',
        nameEn: 'Bill of Quantities',
        usage: 'تفصيل جميع بنود الأعمال التعاقدية وكمياتها ووحدات القياس وأسعارها الإفرادية والإجمالية.'
      },
      {
        num: 5,
        id: 'addendum-corrigendum',
        code: 'Addendum',
        nameAr: 'ملحق عقد / تصحيح مناقصة',
        nameEn: 'Addendum / Corrigendum',
        usage: 'مستند رسمي لتعديل أو توضيح أو تصحيح بنود في مستندات المناقصة أو العقد قبل أو بعد التوقيع.'
      },
      {
        num: 6,
        id: 'subcontract-agreement',
        code: 'Subcontract',
        nameAr: 'عقد مقاول الباطن',
        nameEn: 'Subcontract Agreement',
        usage: 'الاتفاقية القانونية والفنية بين المقاول الرئيسي ومقاول الباطن لتنفيذ نطاق محدد من الأعمال.'
      },
      {
        num: 7,
        id: 'pq',
        code: 'PQ',
        nameAr: 'التأهيل المسبق للمقاولين والموردين',
        nameEn: 'Pre-Qualification',
        usage: 'ملف فني ومالي وسابقة أعمال لاعتماد مقاولي الباطن أو الموردين من المالك والاستشاري قبل التعاقد.'
      },
      {
        num: 8,
        id: 'org-chart',
        code: 'Org Chart',
        nameAr: 'الهيكل التنظيمي للمشروع وصلاحيات الاعتماد',
        nameEn: 'Project Org Chart',
        usage: 'يحدد أسماء ومسؤوليات فريق العمل ومصفوفة التواصل وصلاحيات التوقيع والاعتماد داخل المشروع.'
      },
      {
        num: 9,
        id: 'ipc',
        code: 'IPC',
        nameAr: 'المستخلص الدوري',
        nameEn: 'Interim Payment Certificate',
        usage: 'المطالبة المالية الدورية المعتمدة بقيمة الأعمال المنفذة والتشوينات المستحقة خلال الفترة.'
      },
      {
        num: 10,
        id: 'final-account',
        code: 'Final Account',
        nameAr: 'الحساب الختامي / المستخلص الختامي',
        nameEn: 'Final Account Statement',
        usage: 'التسوية المالية النهائية الشاملة لكافة الأعمال المنفذة وأوامر التغيير والمطالبات في نهاية المشروع.'
      },
      {
        num: 11,
        id: 'discharge-cert',
        code: 'Discharge',
        nameAr: 'مخالصة نهائية',
        nameEn: 'Discharge Certificate',
        usage: 'إقرار رسمي بإبراء الذمة المالية واستلام كافة المستحقات التعاقدية دون مطالبات لاحقة.'
      },
      {
        num: 12,
        id: 'qs-boq-breakdown',
        code: 'QS / BOQ',
        nameAr: 'شيتات الحصر التفصيلية',
        nameEn: 'Quantity Surveying Sheets / BOQ Breakdown',
        usage: 'جداول حصر الكميات الهندسية التفصيلية من اللوحات والطبيعة لدعم المستخلصات ومراجعة المقايسة.'
      },
      {
        num: 13,
        id: 'rfq',
        code: 'RFQ',
        nameAr: 'طلب عرض سعر',
        nameEn: 'Request for Quotation',
        usage: 'مستند يُرسل للموردين أو مقاولي الباطن للحصول على عروض أسعار فنية ومالية ومقارنتها.'
      },
      {
        num: 14,
        id: 'po',
        code: 'PO',
        nameAr: 'أمر شراء',
        nameEn: 'Purchase Order',
        usage: 'مستند تجاري رسمي يُصدر للمورد لتأكيد شراء خامات أو معدات بكميات وأسعار ومواعيد توريد محددة.'
      },
      {
        num: 15,
        id: 'delivery-note',
        code: 'DN',
        nameAr: 'إذن تسليم / بوليصة شحن',
        nameEn: 'Delivery Note',
        usage: 'إيصال رسمي يرافق شحنة الخامات عند وصولها للموقع لإثبات الكمية والمواصفات وقت الاستلام.'
      },
      {
        num: 16,
        id: 'performance-bond',
        code: 'Bond / BG',
        nameAr: 'خطاب ضمان حسن التنفيذ / الدفعة المقدمة',
        nameEn: 'Performance Bond / Bank Guarantee',
        usage: 'ضمان بنكي يقدمه المقاول للمالك لضمان حسن تنفيذ الالتزامات التعاقدية أو مقابل الدفعة المقدمة.'
      },
      {
        num: 17,
        id: 'insurance-policies',
        code: 'Insurance',
        nameAr: 'وثائق التأمين CAR والمسؤولية',
        nameEn: 'Insurance Policies',
        usage: 'بوالص التأمين الإلزامية على جميع أخطار المقاولين (CAR) والمسؤولية تجاه الغير والعمالة طوال المشروع.'
      },
      {
        num: 18,
        id: 'vo-co',
        code: 'VO / CO',
        nameAr: 'أمر تغيير',
        nameEn: 'Variation Order / Change Order',
        usage: 'التعديلات الرسمية في نطاق العمل أو الكميات أو المواصفات المعتمدة مالياً وزمنياً.'
      },
      {
        num: 19,
        id: 'star-rate',
        code: 'Star Rate',
        nameAr: 'اعتماد سعر بند مستجد',
        nameEn: 'Determined Cost / Star Rate Approval',
        usage: 'تحليل واعتماد سعر لبند جديد غير مدرج في جدول الكميات الأصلي (BOQ) بناءً على دراسة التكلفة.'
      },
      {
        num: 20,
        id: 'eot',
        code: 'EOT',
        nameAr: 'طلب تمديد مدة',
        nameEn: 'Extension of Time',
        usage: 'طلب رسمي لمد الزمن التعاقدي للمشروع بسبب تأخيرات أو أحداث مبررة لا يتحملها المقاول.'
      },
      {
        num: 21,
        id: 'claim-notice',
        code: 'Claim',
        nameAr: 'مطالبة تعاقدية / إخطار بمطالبة',
        nameEn: 'Claim / Notice of Claim',
        usage: 'إخطار ومستند رسمي يقدمه المقاول للمطالبة بتعويض مالي أو زمني وفق شروط العقد.'
      },
      {
        num: 22,
        id: 'nom',
        code: 'NOM',
        nameAr: 'إخطار تخفيف الأضرار',
        nameEn: 'Notice of Mitigation',
        usage: 'إخطار رسمي يوضح الإجراءات المتخذة لتقليل أثر تأخير أو عائق طارئ على زمن وتكلفة المشروع.'
      },
      {
        num: 23,
        id: 'daab-dab',
        code: 'DAAB / DAB',
        nameAr: 'ملف مجلس فض المنازعات',
        nameEn: 'DAAB / DAB Submission',
        usage: 'المذكرات والمستندات الداعمة المقدمة لمجلس تجنب وفض المنازعات للفصل في خلاف تعاقدي.'
      },
      {
        num: 24,
        id: 'suspension-termination',
        code: 'Suspension',
        nameAr: 'إخطار إيقاف مؤقت أو إنهاء عقد',
        nameEn: 'Suspension / Termination Notice',
        usage: 'إخطار رسمي بتعليق الأعمال مؤقتاً أو إنهاء العقد وفق البنود القانونية المنظمة لذلك.'
      }
    ]
  },
  {
    id: 'engineering',
    order: '02',
    shortLabel: 'هندسي وتخطيط',
    titleAr: 'التصنيف 2: هندسي وتخطيط',
    titleEn: 'Engineering, Design & Planning',
    items: [
      {
        num: 25,
        id: 'ifc-drawings',
        code: 'IFC',
        nameAr: 'لوحات التنفيذ المعتمدة',
        nameEn: 'IFC Drawings (Issued for Construction)',
        usage: 'اللوحات التصميمية النهائية الموقّعة والمختومة للبدء في إعداد اللوحات التنفيذية والتنفيذ بالموقع.'
      },
      {
        num: 26,
        id: 'project-specs',
        code: 'Specs',
        nameAr: 'المواصفات الفنية للمشروع',
        nameEn: 'Project Specifications',
        usage: 'المرجع الفني التفصيلي لاشتراطات الخامات والاختبارات ومعايير التنفيذ القياسية لكل تخصص.'
      },
      {
        num: 27,
        id: 'sd',
        code: 'SD',
        nameAr: 'اللوحات التنفيذية',
        nameEn: 'Shop Drawings',
        usage: 'لوحات التفصيل التي يُعدها المقاول بناءً على لوحات الـ IFC لاعتمادها من الاستشاري قبل التنفيذ.'
      },
      {
        num: 28,
        id: 'red-line',
        code: 'Red-Line',
        nameAr: 'اللوحات الحمراء المعدلة ميدانياً',
        nameEn: 'Red-Line Drawings',
        usage: 'نسخ ميدانية يُعلّم عليها باللون الأحمر أي تعديلات فعلية تمت أثناء التنفيذ تمهيداً لإعداد الـ As-Built.'
      },
      {
        num: 29,
        id: 'dcd-design-freeze',
        code: 'DCD',
        nameAr: 'مستند تثبيت التصميم',
        nameEn: 'DCD / Design Freeze',
        usage: 'إقرار رسمي بتثبيت التصميم النهائي لمرحلة أو منطقة محددة لمنع التعديلات المتكررة أثناء التنفيذ.'
      },
      {
        num: 30,
        id: 'bep',
        code: 'BEP / BIM',
        nameAr: 'خطة تنفيذ نمذجة معلومات البناء',
        nameEn: 'BIM Execution Plan',
        usage: 'تحدد معايير العمل بنماذج الـ BIM ومستويات التفاصيل (LOD) وتنسيق التعارضات وتبادل الملفات.'
      },
      {
        num: 31,
        id: 'mat-mar',
        code: 'MAT / MAR',
        nameAr: 'طلب اعتماد خامات',
        nameEn: 'Material Approval Request',
        usage: 'لتقديم عينات وكتالوجات وشهادات اختبار أي مادة لاعتمادها من الاستشاري قبل الشراء والتوريد.'
      },
      {
        num: 32,
        id: 'cal',
        code: 'CAL',
        nameAr: 'الحسابات التصميمية',
        nameEn: 'Design Calculations',
        usage: 'مذكرات حسابية هندسية تُقدم لدعم اعتماد خامة أو نظام أو لوحة تنفيذية.'
      },
      {
        num: 33,
        id: 'cs',
        code: 'CS',
        nameAr: 'بيان المطابقة',
        nameEn: 'Compliance Statement',
        usage: 'جدول مقارنة بنداً ببند بين مواصفات المشروع ومواصفات الخامة أو النظام المقدم لإثبات المطابقة.'
      },
      {
        num: 34,
        id: 'ts-technical',
        code: 'TS',
        nameAr: 'تقديم فني عام',
        nameEn: 'Technical Submittal',
        usage: 'تقديم فني متكامل للأنظمة أو المعدات أو المخططات الهندسية الخاصة لاعتمادها فنياً.'
      },
      {
        num: 35,
        id: 'rfi',
        code: 'RFI',
        nameAr: 'طلب استفسار فني',
        nameEn: 'Request for Information',
        usage: 'يُرسل للاستشاري لتوضيح غموض أو تعارض في اللوحات التصميمية أو المواصفات الفنية.'
      },
      {
        num: 36,
        id: 'rfa',
        code: 'RFA',
        nameAr: 'طلب اعتماد عام',
        nameEn: 'Request for Approval',
        usage: 'نموذج رسمي لطلب موافقة الاستشاري على مقترح فني أو خطة أو مورد أو إجراء داخل المشروع.'
      },
      {
        num: 37,
        id: 'mockup-approval',
        code: 'Mock-up',
        nameAr: 'طلب اعتماد نموذج تجريبي',
        nameEn: 'Mock-up Approval Request',
        usage: 'فحص واعتماد عينة تنفيذية كاملة بالموقع (مثل واجهة أو غرفة نموذجية) قبل تعميم التنفيذ.'
      },
      {
        num: 38,
        id: 'crs',
        code: 'CRS',
        nameAr: 'شيت الرد على الملاحظات',
        nameEn: 'Comment Resolution Sheet',
        usage: 'جدول رسمي يوضح كل ملاحظة للاستشاري وكيفية الرد عليها ومعالجتها في المراجعة التالية (REV).'
      },
      {
        num: 39,
        id: 'baseline-schedule',
        code: 'Baseline',
        nameAr: 'البرنامج الزمني المعتمد',
        nameEn: 'Baseline Schedule',
        usage: 'خطة العمل الزمنية المعتمدة (غالباً على Primavera P6) لقياس تقدم المشروع والتأخيرات.'
      },
      {
        num: 40,
        id: 'recovery-schedule',
        code: 'Recovery',
        nameAr: 'البرنامج الزمني التعويضي',
        nameEn: 'Recovery Schedule',
        usage: 'خطة زمنية معدّلة بموارد إضافية لتعويض التأخيرات واستعادة موعد الانتهاء التعاقدي.'
      },
      {
        num: 41,
        id: 'tia',
        code: 'TIA',
        nameAr: 'تحليل الأثر الزمني',
        nameEn: 'Time Impact Analysis',
        usage: 'دراسة تخطيطية تقيس أثر أحداث التأخير على المسار الحرج لدعم طلبات تمديد المدة (EOT).'
      },
      {
        num: 42,
        id: 'ppr-wpr-mpr',
        code: 'PPR / WPR / MPR',
        nameAr: 'تقارير الإنجاز',
        nameEn: 'Daily / Weekly / Monthly Progress Reports',
        usage: 'التقارير الدورية الرسمية لمتابعة نسب التنفيذ، العمالة، المعدات، التوريدات، والمعوقات.'
      },
      {
        num: 43,
        id: 'risk-register',
        code: 'Risk Register',
        nameAr: 'سجل المخاطر',
        nameEn: 'Risk Register',
        usage: 'حصر وتقييم المخاطر الفنية والزمنية والمالية المحتملة وخطط الاستجابة والتخفيف لكل منها.'
      },
      {
        num: 44,
        id: 'soil-geotech',
        code: 'Geotech',
        nameAr: 'تقرير فحص التربة',
        nameEn: 'Soil Investigation / Geotechnical Report',
        usage: 'نتائج الجسات والاختبارات المعملية للتربة وتوصيات الأساسات ومستوى المياه الجوفية.'
      },
      {
        num: 45,
        id: 'topo-survey',
        code: 'Topo Survey',
        nameAr: 'تقرير الرفع المساحي',
        nameEn: 'Topographical Survey Report',
        usage: 'خرائط ومناسيب الأرض الطبيعية وحدود الموقع ومعالمه قبل بدء أعمال الحفر والتنفيذ.'
      },
      {
        num: 46,
        id: 'dilapidation-survey',
        code: 'Dilapidation',
        nameAr: 'تقرير معاينة المنشآت المجاورة',
        nameEn: 'Dilapidation Survey',
        usage: 'توثيق مصوّر ومفصّل لحالة المباني والطرق المجاورة قبل الحفر لحماية الأطراف من أي نزاعات لاحقة.'
      },
      {
        num: 47,
        id: 'benchmark-handover',
        code: 'Benchmark',
        nameAr: 'محضر تسليم نقاط الثوابت المساحية',
        nameEn: 'Setting-Out / Benchmark Handover Certificate',
        usage: 'توثيق تسليم واستلام الروبير ونقاط الإحداثيات المعتمدة المرجعية لتوقيع المباني والمرافق.'
      },
      {
        num: 48,
        id: 'site-layout-plan',
        code: 'Site Layout',
        nameAr: 'مخطط تنظيم الموقع',
        nameEn: 'Logistics & Site Layout Plan',
        usage: 'مخطط توزيع البوابات، المكاتب، التشوينات، الأوناش، ومسارات الحركة والطوارئ داخل الموقع.'
      },
      {
        num: 49,
        id: 'utilities-detection',
        code: 'Utilities',
        nameAr: 'تقرير كشف المرافق القائمة',
        nameEn: 'Existing Utilities Detection Report',
        usage: 'تحديد مسارات وأعماق الكابلات ومواسير المياه والغاز القائمة تحت الأرض قبل أعمال الحفر.'
      }
    ]
  },
  {
    id: 'qaqc',
    order: '03',
    shortLabel: 'جودة وفحص واختبارات',
    titleAr: 'التصنيف 3: جودة وفحص واختبارات',
    titleEn: 'QA/QC, Inspections & Testing',
    items: [
      {
        num: 50,
        id: 'pqp',
        code: 'PQP',
        nameAr: 'خطة جودة المشروع',
        nameEn: 'Project Quality Plan',
        usage: 'السياسة والإجراءات والهيكل التنظيمي لضمان وتوكيد الجودة طوال فترة تنفيذ المشروع.'
      },
      {
        num: 51,
        id: 'itp',
        code: 'ITP',
        nameAr: 'خطة الفحص والاختبار',
        nameEn: 'Inspection and Test Plan',
        usage: 'تحدد نقاط التفتيش (Hold Points / Witness Points) ومعايير القبول والاختبارات المطلوبة لكل بند.'
      },
      {
        num: 52,
        id: 'ms-mos',
        code: 'MS / MOS',
        nameAr: 'طريقة التنفيذ',
        nameEn: 'Method Statement',
        usage: 'شرح تفصيلي لكيفية تنفيذ بند معين خطوة بخطوة مع المعدات والمواد واحتياطات الجودة والسلامة.'
      },
      {
        num: 53,
        id: 'audit-report',
        code: 'Audit',
        nameAr: 'تقرير تدقيق جودة',
        nameEn: 'Audit Report',
        usage: 'نتائج المراجعة الداخلية أو الخارجية لمدى التزام المشروع بإجراءات خطة الجودة والمواصفات.'
      },
      {
        num: 54,
        id: 'ir-wir',
        code: 'IR / WIR',
        nameAr: 'طلب فحص أعمال',
        nameEn: 'Inspection Request / Work Inspection Request',
        usage: 'لتقديم الأعمال المنفذة بالموقع للاستشاري وفريق الجودة لفحصها واعتمادها قبل الانتقال للمرحلة التالية.'
      },
      {
        num: 55,
        id: 'mir',
        code: 'MIR',
        nameAr: 'طلب فحص خامات',
        nameEn: 'Material Inspection Request',
        usage: 'يُرفع فور وصول الخامات المعتمدة إلى الموقع لفحصها ظاهرياً والتأكد من مطابقتها للـ MAR.'
      },
      {
        num: 56,
        id: 'sur',
        code: 'SUR',
        nameAr: 'طلب فحص مساحي',
        nameEn: 'Survey Request',
        usage: 'لفحص ومراجعة المناسيب والإحداثيات والمحاور والحدود التنفيذية مع الاستشاري.'
      },
      {
        num: 57,
        id: 'hold-point-release',
        code: 'HPR',
        nameAr: 'محضر فك نقطة توقف',
        nameEn: 'Hold Point Release Certificate',
        usage: 'اعتماد رسمي يسمح باستكمال الأعمال بعد اجتياز نقطة تفتيش إلزامية (Hold Point) في الـ ITP.'
      },
      {
        num: 58,
        id: 'ts-test-report',
        code: 'TS',
        nameAr: 'تقرير اختبار',
        nameEn: 'Test Report',
        usage: 'يوثّق نتائج الاختبارات الميدانية أو المعملية للخامات والأعمال المنفذة لإثبات مطابقتها للمواصفات.'
      },
      {
        num: 59,
        id: 'si-sit',
        code: 'SI / SIT',
        nameAr: 'تقرير فحص أو اختبار ميداني',
        nameEn: 'Site Inspection / Test Report',
        usage: 'نتائج الفحوصات والاختبارات الميدانية أو المعملية (مثل تكسير مكعبات الخرسانة أو اختبار ضغط المواسير).'
      },
      {
        num: 60,
        id: 'fat',
        code: 'FAT',
        nameAr: 'اختبار القبول في المصنع',
        nameEn: 'Factory Acceptance Test',
        usage: 'اختبار المعدات والأنظمة الرئيسية داخل المصنع بحضور الاستشاري قبل شحنها وتوريدها للموقع.'
      },
      {
        num: 61,
        id: 'sat',
        code: 'SAT',
        nameAr: 'اختبار القبول في الموقع',
        nameEn: 'Site Acceptance Test',
        usage: 'اختبار المعدات والأنظمة بعد تركيبها وتوصيلها بالموقع للتأكد من أدائها وفق التصميم.'
      },
      {
        num: 62,
        id: 'third-party-test',
        code: '3rd Party',
        nameAr: 'شهادة اختبار طرف ثالث',
        nameEn: 'Third-Party Test Certificate',
        usage: 'شهادة صادرة من مختبر أو جهة فحص مستقلة ومعتمدة تؤكد مطابقة الخامة أو الاختبار.'
      },
      {
        num: 63,
        id: 'calibration-cert',
        code: 'Calibration',
        nameAr: 'شهادة معايرة الأجهزة',
        nameEn: 'Calibration Certificate',
        usage: 'شهادة سارية تثبت دقة ومعايرة أجهزة القياس والمساحة والاختبار المستخدمة بالموقع.'
      },
      {
        num: 64,
        id: 'mtc',
        code: 'MTC',
        nameAr: 'شهادة اختبار المصنع للخامات',
        nameEn: 'MTC / Mill Test Certificate',
        usage: 'شهادة صادرة من المصنع توضح الخواص الكيميائية والميكانيكية للتشغيلة (مثل حديد التسليح والصلب).'
      },
      {
        num: 65,
        id: 'tab-report',
        code: 'TAB',
        nameAr: 'تقرير اختبار وموازنة التكييف',
        nameEn: 'Testing, Adjusting & Balancing Report',
        usage: 'تقرير قياس وضبط وموازنة تدفق الهواء والمياه المبردة لأنظمة التكييف والتهوية (HVAC).'
      },
      {
        num: 66,
        id: 'megger-earthing',
        code: 'Megger / Earth',
        nameAr: 'تقارير اختبارات الكهرباء',
        nameEn: 'Megger / Continuity / Earthing Test Reports',
        usage: 'نتائج اختبارات مقاومة العزل والاستمرارية والتأريض للكابلات واللوحات الكهربائية قبل إطلاق التيار.'
      },
      {
        num: 67,
        id: 'hydrostatic-test',
        code: 'Hydro Test',
        nameAr: 'شهادة اختبار الضغط',
        nameEn: 'Hydrostatic / Pressure Test Certificate',
        usage: 'توثيق اختبار شبكات المواسير (المياه، الصرف، الحريق) تحت ضغط محدد للتأكد من عدم وجود تسريب.'
      },
      {
        num: 68,
        id: 'ncr',
        code: 'NCR',
        nameAr: 'تقرير عدم مطابقة',
        nameEn: 'Non-Conformance Report',
        usage: 'يُصدره الاستشاري أو فريق الجودة عند تنفيذ عمل مخالف للمواصفات ويتطلب إصلاحاً وإغلاقاً رسمياً.'
      },
      {
        num: 69,
        id: 'sor-obs',
        code: 'SOR / OBS',
        nameAr: 'تقرير ملاحظات موقع',
        nameEn: 'Site Observation Report',
        usage: 'ملاحظات استباقية أو بسيطة تُسجل لتصحيحها سريعاً قبل أن تتطور إلى تقرير عدم مطابقة (NCR).'
      },
      {
        num: 70,
        id: 'car',
        code: 'CAR',
        nameAr: 'طلب إجراء تصحيحي',
        nameEn: 'Corrective Action Request',
        usage: 'خطة وإجراء رسمي لتحليل السبب الجذري لمخالفة أو عيب ومعالجته ومنع تكراره.'
      },
      {
        num: 71,
        id: 'par',
        code: 'PAR',
        nameAr: 'طلب إجراء وقائي',
        nameEn: 'Preventive Action Request',
        usage: 'إجراء استباقي يُتخذ لإزالة أسباب عدم مطابقة محتملة قبل حدوثها فعلياً في الموقع.'
      }
    ]
  },
  {
    id: 'hse_correspondence',
    order: '04',
    shortLabel: 'سلامة ومراسلات رسمية',
    titleAr: 'التصنيف 4: سلامة ومراسلات رسمية',
    titleEn: 'HSE & Official Correspondence',
    items: [
      {
        num: 72,
        id: 'hse-plan',
        code: 'HSE Plan',
        nameAr: 'خطة السلامة والصحة المهنية',
        nameEn: 'Health, Safety & Environment Plan',
        usage: 'إجراءات الأمن والسلامة وإدارة المخاطر والطوارئ وحماية العاملين داخل الموقع.'
      },
      {
        num: 73,
        id: 'ptw',
        code: 'PTW',
        nameAr: 'تصريح عمل',
        nameEn: 'Permit to Work',
        usage: 'تصريح سلامة إلزامي قبل تنفيذ الأعمال عالية الخطورة (العمل على ارتفاع، الحفر، الأعمال الساخنة، الأماكن المغلقة).'
      },
      {
        num: 74,
        id: 'ra-jsa',
        code: 'RA / JSA',
        nameAr: 'تقييم المخاطر',
        nameEn: 'Risk Assessment / Job Safety Analysis',
        usage: 'تحليل مخاطر كل خطوة في النشاط وتحديد وسائل التحكم ومعدات الوقاية المطلوبة قبل التنفيذ.'
      },
      {
        num: 75,
        id: 'incident-report',
        code: 'Incident',
        nameAr: 'تقرير حادث أو إصابة',
        nameEn: 'Incident / Accident Report',
        usage: 'توثيق رسمي وتحقيق فوري في أي حادث أو إصابة أو وشيك وقوع (Near Miss) مع الإجراءات التصحيحية.'
      },
      {
        num: 76,
        id: 'tbt',
        code: 'TBT',
        nameAr: 'محاضرة السلامة اليومية',
        nameEn: 'Toolbox Talk',
        usage: 'سجل توعية يومية مختصرة للعمالة قبل بدء الوردية حول مخاطر العمل اليومي وإجراءات الوقاية.'
      },
      {
        num: 77,
        id: 'cemp',
        code: 'CEMP',
        nameAr: 'خطة الإدارة البيئية',
        nameEn: 'Construction Environmental Management Plan',
        usage: 'ضوابط التحكم في الضوضاء والأتربة والمخلفات وحماية البيئة المحيطة أثناء فترة الإنشاء.'
      },
      {
        num: 78,
        id: 'msds',
        code: 'MSDS',
        nameAr: 'نشرة بيانات سلامة المواد',
        nameEn: 'Material Safety Data Sheet',
        usage: 'وثيقة السلامة الفنية لأي مادة كيميائية توضح مخاطرها وطرق تخزينها وتداولها والإسعافات الأولية.'
      },
      {
        num: 79,
        id: 'tr',
        code: 'TR',
        nameAr: 'مذكرة تسليم رسمية',
        nameEn: 'Transmittal',
        usage: '«الغلاف الرسمي» الذي يُثبت إرسال واستلام أي مستند أو لوحة أو عينة بين الأطراف برقم وتاريخ وتوقيع.'
      },
      {
        num: 80,
        id: 'ltr',
        code: 'LTR',
        nameAr: 'خطاب رسمي',
        nameEn: 'Official Letter',
        usage: 'المراسلات الرسمية عالية المستوى بين المقاول والاستشاري والمالك في الشؤون التعاقدية والإدارية.'
      },
      {
        num: 81,
        id: 'mom',
        code: 'MOM',
        nameAr: 'محضر اجتماع',
        nameEn: 'Minutes of Meeting',
        usage: 'توثيق رسمي لكل ما نوقش واتُفق عليه في الاجتماعات الدورية مع تحديد المسؤوليات والمواعيد.'
      },
      {
        num: 82,
        id: 'si-instruction',
        code: 'SI',
        nameAr: 'تعليمات موقع',
        nameEn: 'Site Instruction',
        usage: 'توجيهات رسمية يصدرها الاستشاري بالموقع (وقد يترتب عليها أثر في التكلفة أو المدة الزمنية).'
      },
      {
        num: 83,
        id: 'cvi',
        code: 'CVI',
        nameAr: 'تأكيد تعليمات شفهية',
        nameEn: 'Confirmation of Verbal Instruction',
        usage: 'مستند يرسله المقاول لتوثيق تعليمات شفهية صدرت من الاستشاري أو المالك بالموقع بشكل كتابي رسمي.'
      },
      {
        num: 84,
        id: 'swi',
        code: 'SWI',
        nameAr: 'أمر إيقاف عمل',
        nameEn: 'SWI / Stop Work Instruction',
        usage: 'أمر فوري بإيقاف نشاط معين لوجود مخالفة سلامة جسيمة أو عدم مطابقة فنية خطيرة لحين التصحيح.'
      },
      {
        num: 85,
        id: 'nocs',
        code: 'NOCs',
        nameAr: 'موافقات الجهات الرسمية وشهادات عدم الممانعة',
        nameEn: 'Statutory Approvals / NOCs',
        usage: 'التراخيص وموافقات الجهات الحكومية وشركات المرافق والدفاع المدني اللازمة للتنفيذ والتشغيل.'
      }
    ]
  },
  {
    id: 'closeout',
    order: '05',
    shortLabel: 'تسليم نهائي وأرشفة',
    titleAr: 'التصنيف 5: تسليم نهائي وأرشفة',
    titleEn: 'Closeout, Handover & Archiving',
    items: [
      {
        num: 86,
        id: 'as-built',
        code: 'As-Built',
        nameAr: 'لوحات ما تم تنفيذه فعلياً',
        nameEn: 'As-Built Drawings',
        usage: 'لوحات محدثة بالكامل تعكس الوضع النهائي الفعلي للمشروع بعد كل التعديلات الميدانية.'
      },
      {
        num: 87,
        id: 'om-manual',
        code: 'O&M Manual',
        nameAr: 'كتيبات التشغيل والصيانة',
        nameEn: 'Operation & Maintenance Manual',
        usage: 'أدلة التشغيل والصيانة الدورية للمعدات والأنظمة الميكانيكية والكهربائية والمعمارية.'
      },
      {
        num: 88,
        id: 'tc-reports',
        code: 'T&C',
        nameAr: 'تقارير الاختبار والتشغيل التجريبي',
        nameEn: 'Testing & Commissioning Reports',
        usage: 'إثبات أن جميع الأنظمة والمعدات تعمل بكفاءة وتكامل كامل وفق معايير التصميم.'
      },
      {
        num: 89,
        id: 'snag-punch',
        code: 'Snag / Punch',
        nameAr: 'قائمة الملاحظات النهائية',
        nameEn: 'Snag List / Punch List',
        usage: 'حصر بكل الملاحظات النهائية البسيطة المطلوب إنهاؤها وإغلاقها قبل الاستلام الابتدائي.'
      },
      {
        num: 90,
        id: 'warranties',
        code: 'Warranties',
        nameAr: 'شهادات الضمان',
        nameEn: 'Warranties & Guarantees',
        usage: 'ضمانات المصنعين والموردين والمقاولين (مثل العزل، المصاعد، التكييف، والأنظمة الخاصة).'
      },
      {
        num: 91,
        id: 'spare-parts',
        code: 'Spare Parts',
        nameAr: 'قائمة قطع الغيار',
        nameEn: 'Spare Parts List',
        usage: 'جرد وتسليم قطع الغيار والعدد الاحتياطية المتفق عليها تعاقدياً لفريق التشغيل والصيانة.'
      },
      {
        num: 92,
        id: 'cert-of-origin',
        code: 'CO',
        nameAr: 'شهادة المنشأ',
        nameEn: 'Certificate of Origin',
        usage: 'مستند رسمي موثّق يثبت بلد تصنيع ومنشأ الخامات والمعدات المورّدة للمشروع.'
      },
      {
        num: 93,
        id: 'local-content',
        code: 'Local Content',
        nameAr: 'شهادة المحتوى المحلي',
        nameEn: 'Country of Origin / Local Content Certificate',
        usage: 'إثبات نسبة المكون المحلي في التوريدات والأعمال وفق الاشتراطات التعاقدية والتنظيمية.'
      },
      {
        num: 94,
        id: 'packing-bol',
        code: 'PL / BoL',
        nameAr: 'قائمة التعبئة وبوليصة الشحن',
        nameEn: 'Packing List & Bill of Lading',
        usage: 'مستندات الشحن والتخليص الجمركي لتفاصيل الطرود والكميات للمعدات والخامات المستوردة.'
      },
      {
        num: 95,
        id: 'asset-cobie',
        code: 'Asset / COBie',
        nameAr: 'سجل الأصول',
        nameEn: 'Asset Register / COBie Sheet',
        usage: 'قاعدة بيانات منظمة لكل الأصول والمعدات بأرقامها التسلسلية ومواقعها لإدارة المرافق (FM).'
      },
      {
        num: 96,
        id: 'key-access',
        code: 'Key Register',
        nameAr: 'سجل تسليم المفاتيح وكروت الدخول',
        nameEn: 'Key & Access Register',
        usage: 'كشف رسمي لتسليم جميع مفاتيح الأبواب والغرف الفنية وكروت الدخول وأكواد الأنظمة للمالك.'
      },
      {
        num: 97,
        id: 'training-records',
        code: 'Training',
        nameAr: 'محاضر تدريب فريق المالك',
        nameEn: 'Training Records',
        usage: 'توثيق تدريب فريق تشغيل وصيانة المالك على تشغيل الأنظمة والمعدات مع كشوف الحضور والتوقيع.'
      },
      {
        num: 98,
        id: 'toc',
        code: 'TOC',
        nameAr: 'شهادة الاستلام الابتدائي',
        nameEn: 'Taking-Over Certificate',
        usage: 'الإقرار الرسمي بانتهاء المشروع وتسليمه للمالك وبدء فترة ضمان العيوب (DLP).'
      },
      {
        num: 99,
        id: 'dlc-fac',
        code: 'DLC / FAC',
        nameAr: 'شهادة الاستلام النهائي',
        nameEn: 'Defects Liability / Final Acceptance Certificate',
        usage: 'الإغلاق النهائي للتعاقد بعد انتهاء فترة الضمان وإغلاق كافة الملاحظات والإفراج عن الضمانات.'
      },
      {
        num: 100,
        id: 'mdl-mdr',
        code: 'MDL / MDR',
        nameAr: 'سجل المستندات الرئيسي',
        nameEn: 'Master Document Register',
        usage: 'الفهرس المركزي الشامل لكل مستندات ولوحات وتقديمات المشروع وحالاتها ومراجعاتها.'
      },
      {
        num: 101,
        id: 'lessons-learned',
        code: 'Lessons',
        nameAr: 'تقرير الدروس المستفادة',
        nameEn: 'Lessons Learned Report',
        usage: 'توثيق التحديات والحلول الناجحة والممارسات الفضلى للاستفادة منها في المشاريع المستقبلية.'
      },
      {
        num: 102,
        id: 'archiving-index',
        code: 'Handover Index',
        nameAr: 'فهرس الأرشفة والتسليم النهائي',
        nameEn: 'Archiving & Handover Index',
        usage: 'الدليل النهائي لتنظيم ملفات الأرشفة الرقمية والورقية وتسليمها بصورة مرتبة وقابلة للرجوع السريع.'
      }
    ]
  }
];

export const TOTAL_DC_DOC_ITEMS_COUNT = DC_DOC_CATEGORIES.reduce(
  (sum, cat) => sum + cat.items.length,
  0
);
