import {
  SubmittalStatusCode,
  SubmittalStatusMeta,
  IssueType,
  IssuePriority,
  WorkDiscipline,
  SiteDeliverableType,
  SiteDeliverableStatus
} from './types';

/**
 * ============================================================================
 * CONFIGURATION SETTINGS - إعدادات النظام وثوابت الإدارة
 * ============================================================================
 */

// 0. APPLICATION URLS (روابط التطبيق للمشاركة وفرق المواقع)
function resolveConfiguredAppUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined'
      ? (
          (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
            ?.VITE_APP_URL || ''
        ).trim()
      : '';
  if (envUrl) return envUrl.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
}

export const SHARED_APP_URL = resolveConfiguredAppUrl();
export const DEV_APP_URL = resolveConfiguredAppUrl();

export function getAppUrl(): string {
  return resolveConfiguredAppUrl();
}

// 1. PRIMARY SUPER ADMIN EMAIL (البريد الإلكتروني المعتمد للمسؤول الرئيسي)
export const SUPER_ADMIN_EMAIL = 'elmassacloud@gmail.com';
export const ADMIN_EMAIL_CONFIG = SUPER_ADMIN_EMAIL;

// Helper to check if an email is the primary Super Admin
export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

// 2. SUBMITTAL STATUS CODES CONFIGURATION (مواقف التقديمات الهندسية)
// Easy to modify in one centralized object
export const SUBMITTAL_STATUS_CONFIG: Record<SubmittalStatusCode, SubmittalStatusMeta> = {
  W: {
    code: 'W',
    labelAr: 'قيد المراجعة (Under Review)',
    labelEn: 'Under Review',
    badgeClass: 'bg-[#F59E0B]/12 text-[#F59E0B] border-[#F59E0B]/35 dark:bg-[#F59E0B]/15 dark:text-[#F59E0B] dark:border-[#F59E0B]/40',
    bgLight: 'bg-[#F59E0B]',
    textColor: 'text-[#F59E0B]',
    borderClass: 'border-[#F59E0B]',
    description: 'قيد تدقيق ومراجعة الاستشاري أو إدارة المشروع'
  },
  A: {
    code: 'A',
    labelAr: 'معتمد (Approved)',
    labelEn: 'Approved',
    badgeClass: 'bg-[#10B981]/12 text-[#10B981] border-[#10B981]/35 dark:bg-[#10B981]/15 dark:text-[#10B981] dark:border-[#10B981]/40',
    bgLight: 'bg-[#10B981]',
    textColor: 'text-[#10B981]',
    borderClass: 'border-[#10B981]',
    description: 'معتمد بالكامل وبدون أي ملاحظات'
  },
  B: {
    code: 'B',
    labelAr: 'معتمد بملاحظات (Approved w/ comments)',
    labelEn: 'Approved with Comments',
    badgeClass: 'bg-[#10B981]/12 text-[#10B981] border-[#10B981]/35 dark:bg-[#10B981]/15 dark:text-[#10B981] dark:border-[#10B981]/40',
    bgLight: 'bg-[#10B981]',
    textColor: 'text-[#10B981]',
    borderClass: 'border-[#10B981]',
    description: 'معتمد مع مراعاة ملاحظات الاستشاري المدونة'
  },
  C: {
    code: 'C',
    labelAr: 'إعادة تقديم (Resubmit)',
    labelEn: 'Revise & Resubmit',
    badgeClass: 'bg-[#FF0000]/12 text-[#FF0000] border-[#FF0000]/35 dark:bg-[#FF0000]/15 dark:text-[#FF0000] dark:border-[#FF0000]/40',
    bgLight: 'bg-[#FF0000]',
    textColor: 'text-[#FF0000]',
    borderClass: 'border-[#FF0000]',
    description: 'يجب تعديل التقديم وإعادة إرساله للمراجعة'
  },
  D: {
    code: 'D',
    labelAr: 'مرفوض (Rejected)',
    labelEn: 'Rejected',
    badgeClass: 'bg-[#FF0000]/15 text-[#FF0000] border-[#FF0000]/45 dark:bg-[#FF0000]/18 dark:text-[#FF0000] dark:border-[#FF0000]/50 font-bold',
    bgLight: 'bg-[#FF0000]',
    textColor: 'text-[#FF0000]',
    borderClass: 'border-[#FF0000]',
    description: 'مرفوض كلياً ويتطلب إعداد تقديم جديد'
  },
  H: {
    code: 'H',
    labelAr: 'معلق (Hold)',
    labelEn: 'On Hold',
    badgeClass: 'bg-purple-100 text-purple-900 border-purple-300 dark:bg-purple-950/80 dark:text-purple-300 dark:border-purple-700',
    bgLight: 'bg-purple-500',
    textColor: 'text-purple-700 dark:text-purple-400',
    borderClass: 'border-purple-400',
    description: 'معلق مؤقتاً لحين استيفاء متطلبات أو توجيهات إضافية'
  }
};

// 3. SUBMITTAL STALLED THRESHOLD (الحد الزمني لتعثر التقديمات قيد المراجعة)
// Submittals stuck in status 'W' for more than N days are flagged
export const DEFAULT_STALLED_DAYS_THRESHOLD = 7;

// 4. DAILY REPORT SUBMISSION CUTOFF TIME (وقت نهاية استلام التقارير اليومية)
// Used to flag missing daily reports for projects (Format: HH:MM in 24h)
export const DEFAULT_DAILY_REPORT_CUTOFF_HOUR = 16; // 4:00 PM
export const DEFAULT_DAILY_REPORT_CUTOFF_MINUTE = 0;

// 5. ISSUE CATEGORIES (أنواع العوائق والمشكلات)
export const ISSUE_TYPES_CONFIG: Record<IssueType, { labelAr: string; icon: string }> = {
  equipment: { labelAr: 'معدات وأجهزة', icon: 'Wrench' },
  network: { labelAr: 'شبكات واتصالات', icon: 'Wifi' },
  electrical_ac: { labelAr: 'كهرباء وتكييف', icon: 'Zap' },
  documents_archive: { labelAr: 'وثائق وأرشفة ومخططات', icon: 'FolderArchive' },
  other: { labelAr: 'أخرى / متفرقات', icon: 'HelpCircle' }
};

export const ISSUE_PRIORITY_CONFIG: Record<IssuePriority, { labelAr: string; badgeClass: string }> = {
  normal: {
    labelAr: 'عادي (Normal)',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
  },
  urgent: {
    labelAr: 'عاجل (Urgent)',
    badgeClass: 'bg-red-100 text-red-700 border-red-300 dark:bg-red-950/90 dark:text-red-300 dark:border-red-800 animate-pulse font-bold'
  }
};

// 6. EXECUTED WORKS DISCIPLINES (تصنيفات الأعمال المنفذة بالموقع)
export const WORK_DISCIPLINE_CONFIG: Record<WorkDiscipline, { labelAr: string; badgeClass: string }> = {
  civil_structural: {
    labelAr: 'أعمال مدنية وإنشائية',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800'
  },
  architectural: {
    labelAr: 'أعمال معمارية ومباني',
    badgeClass: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800'
  },
  electrical: {
    labelAr: 'أعمال كهرباء وتيار خفيف',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-700'
  },
  mechanical: {
    labelAr: 'ميكانيكا وسباكة وتكييف (MEP)',
    badgeClass: 'bg-cyan-100 text-cyan-800 border-cyan-300 dark:bg-cyan-950/70 dark:text-cyan-300 dark:border-cyan-800'
  },
  finishing: {
    labelAr: 'تشطيبات ودهانات وأرضيات',
    badgeClass: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/70 dark:text-purple-300 dark:border-purple-800'
  },
  infrastructure: {
    labelAr: 'بنية تحتية وموقع عام',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800'
  },
  other: {
    labelAr: 'أعمال أخرى',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
  }
};

// 7. SITE PDF DELIVERABLES CONFIGURATION (إعدادات مرسلات واستلامات PDF المؤقتة - 48 ساعة)
export const SITE_DELIVERABLE_RETENTION_HOURS = 48;
export const SITE_DELIVERABLE_RETENTION_MS = SITE_DELIVERABLE_RETENTION_HOURS * 60 * 60 * 1000;
export const MAX_PDF_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB max PDF / Excel / deliverable file

// 8. DAILY REPORT ATTACHMENTS CONFIGURATION (إعدادات مرفقات التقرير اليومي الدائمة)
export const MAX_REPORT_ATTACHMENT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB max per attachment
export const MAX_REPORT_ATTACHMENTS = 5; // Max 5 attachments per daily report

// 9. ADMIN TASK ATTACHMENTS CONFIGURATION (إعدادات مرفقات المهام من مدير النظام - حذف تلقائي بعد 48 ساعة)
export const TASK_ATTACHMENT_RETENTION_HOURS = 48;
export const TASK_ATTACHMENT_RETENTION_MS = TASK_ATTACHMENT_RETENTION_HOURS * 60 * 60 * 1000;
export const MAX_TASK_ATTACHMENT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB max per task file
export const MAX_TASK_ATTACHMENTS = 5; // Max 5 attachments per task

export const DELIVERABLE_TYPE_CONFIG: Record<
  SiteDeliverableType,
  { labelAr: string; badgeClass: string }
> = {
  ir: {
    labelAr: 'طلب فحص واستلام (IR)',
    badgeClass: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800'
  },
  mir: {
    labelAr: 'اعتماد وتوريد مواد (MIR)',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800'
  },
  shop_drawing: {
    labelAr: 'مخطط تنفيذي معتمد (Shop Drawing)',
    badgeClass: 'bg-cyan-100 text-cyan-800 border-cyan-300 dark:bg-cyan-950/70 dark:text-cyan-300 dark:border-cyan-800'
  },
  handover: {
    labelAr: 'محضر استلام / تسليم أعمال',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800'
  },
  other: {
    labelAr: 'مستند PDF آخر',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
  }
};

export const DELIVERABLE_STATUS_CONFIG: Record<
  SiteDeliverableStatus,
  { labelAr: string; badgeClass: string }
> = {
  pending_receipt: {
    labelAr: 'في انتظار استلام الإدارة',
    badgeClass: 'bg-violet-100 text-violet-900 border-violet-300 dark:bg-violet-950/75 dark:text-violet-300 dark:border-violet-800'
  },
  received: {
    labelAr: 'تم الاستلام والأرشفة',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800'
  },
  needs_revision: {
    labelAr: 'يحتاج مراجعة / إعادة إرسال',
    badgeClass: 'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800'
  }
};
