import { DailyReport, IssueReport, ExecutedWork, BoqWorkItem, WorkDiscipline } from '../types';
import { SUBMITTAL_STATUS_CONFIG, WORK_DISCIPLINE_CONFIG } from '../config';

/**
 * Export a single Daily Report to an Excel (.xlsx) workbook matching the original Excel form
 */
export async function exportDailyReportToExcel(report: DailyReport): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  // Prepare worksheet data rows
  const rows: (string | number)[][] = [
    ['تقرير الأعمال اليومي - إدارة مراقبة الوثائق (Document Control)'],
    [''],
    ['المشروع:', report.projectName, '', 'التاريخ:', report.reportDate],
    ['مرسل التقرير:', report.senderName, '', 'حالة الاعتماد:', report.status === 'reviewed' ? 'تمت المراجعة' : 'قيد المتابعة'],
    [''],
    ['الأعمال المقدمة (Submitted Works)'],
    ['م', 'البند (Item Description)', 'رقم التقديم (Submittal No.)', 'REV', 'الموقف (Status)', 'وصف الموقف'],
  ];

  // Submitted works rows
  if (report.submittedWorks.length === 0) {
    rows.push(['-', 'لا توجد تقديمات مسجلة لهذا اليوم', '-', '-', '-', '-']);
  } else {
    report.submittedWorks.forEach((item, idx) => {
      const statusMeta = SUBMITTAL_STATUS_CONFIG[item.status];
      rows.push([
        idx + 1,
        item.itemDescription,
        item.submittalNumber,
        item.rev,
        item.status,
        statusMeta ? statusMeta.labelAr : item.status
      ]);
    });
  }

  rows.push(['']);
  rows.push(['الأعمال المستلمة (Received Works)']);
  rows.push(['م', 'البند (Item Description)', 'رقم التقديم (Submittal No.)', 'REV', 'الموقف (Status)', 'وصف الموقف']);

  // Received works rows
  if (report.receivedWorks.length === 0) {
    rows.push(['-', 'لا توجد أعمال مستلمة مسجلة لهذا اليوم', '-', '-', '-', '-']);
  } else {
    report.receivedWorks.forEach((item, idx) => {
      const statusMeta = SUBMITTAL_STATUS_CONFIG[item.status];
      rows.push([
        idx + 1,
        item.itemDescription,
        item.submittalNumber,
        item.rev,
        item.status,
        statusMeta ? statusMeta.labelAr : item.status
      ]);
    });
  }

  rows.push(['']);
  rows.push(['ملاحظات عامة ومرفقات:']);
  rows.push([report.notes || 'لا توجد ملاحظات إضافية']);

  if (report.adminFeedback) {
    rows.push(['ملاحظات وتعليقات إدارة مراقبة الوثائق (DC):']);
    rows.push([report.adminFeedback]);
  }

  // Create worksheet
  const ws = XLSX.utils.aoa_to_sheet(rows);

  // Set column widths
  ws['!cols'] = [
    { wch: 6 },   // م
    { wch: 45 },  // البند
    { wch: 28 },  // رقم التقديم
    { wch: 8 },   // REV
    { wch: 10 },  // الموقف
    { wch: 32 }   // وصف الموقف
  ];

  // Append worksheet
  XLSX.utils.book_append_sheet(wb, ws, 'تقرير الأعمال اليومي');

  // Trigger download
  const safeProject = report.projectName.replace(/[\\/:*?"<>|]/g, '_');
  const filename = `تقرير_أعمال_${safeProject}_${report.reportDate}.xlsx`;
  XLSX.writeFile(wb, filename);
}

/**
 * Export all submittals across all reports to CSV
 */
export function exportSubmittalsLogToCSV(reports: DailyReport[]) {
  const rows: string[][] = [
    ['المشروع', 'التاريخ', 'النوع', 'م', 'البند', 'رقم التقديم', 'REV', 'الموقف', 'المرسل']
  ];

  reports.forEach((rep) => {
    rep.submittedWorks.forEach((sub, i) => {
      rows.push([
        `"${rep.projectName}"`,
        `"${rep.reportDate}"`,
        '"مقدم"',
        `"${i + 1}"`,
        `"${sub.itemDescription.replace(/"/g, '""')}"`,
        `"${sub.submittalNumber}"`,
        `"${sub.rev}"`,
        `"${sub.status}"`,
        `"${rep.senderName}"`
      ]);
    });

    rep.receivedWorks.forEach((rec, i) => {
      rows.push([
        `"${rep.projectName}"`,
        `"${rep.reportDate}"`,
        '"مستلم"',
        `"${i + 1}"`,
        `"${rec.itemDescription.replace(/"/g, '""')}"`,
        `"${rec.submittalNumber}"`,
        `"${rec.rev}"`,
        `"${rec.status}"`,
        `"${rep.senderName}"`
      ]);
    });
  });

  downloadCSV(rows, `سجل_التقديمات_الشامل_${new Date().toISOString().split('T')[0]}.csv`);
}

/**
 * Export site issues list to CSV
 */
export function exportIssuesLogToCSV(issues: IssueReport[]) {
  const rows: string[][] = [
    ['رقم البلاغ', 'المشروع', 'النوع', 'الأولوية', 'الحالة', 'المرسل', 'التاريخ', 'الوصف', 'تعليق الإدارة']
  ];

  issues.forEach((iss) => {
    rows.push([
      `"${iss.issueNumber}"`,
      `"${iss.projectName}"`,
      `"${iss.type}"`,
      `"${iss.priority === 'urgent' ? 'عاجل' : 'عادي'}"`,
      `"${iss.status}"`,
      `"${iss.authorName}"`,
      `"${iss.createdAt.split('T')[0]}"`,
      `"${iss.description.replace(/"/g, '""')}"`,
      `"${(iss.adminComment || '').replace(/"/g, '""')}"`
    ]);
  });

  downloadCSV(rows, `سجل_البلاغات_والمشكلات_${new Date().toISOString().split('T')[0]}.csv`);
}

// Helper to trigger UTF-8 BOM CSV download for Excel Arabic support
function downloadCSV(rows: string[][], filename: string) {
  const csvContent = '\uFEFF' + rows.map((r) => r.join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Export Executed Works on Site log to an Excel (.xlsx) workbook
 */
export async function exportExecutedWorksToExcel(works: ExecutedWork[]): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  const rows: (string | number)[][] = [
    ['سجل الأعمال المنفذة بالموقع - إدارة مراقبة الوثائق (Document Control)'],
    [''],
    [
      'م',
      'المشروع / الموقع',
      'التاريخ',
      'التخصص',
      'وصف العمل المنفذ',
      'النطاق / المنطقة',
      'الكمية',
      'الوحدة',
      'نسبة الإنجاز %',
      'رقم التقديم المرتبط',
      'المهندس المسجل',
      'حالة الاعتماد',
      'ملاحظات'
    ]
  ];

  works.forEach((w, idx) => {
    const discLabel = WORK_DISCIPLINE_CONFIG[w.discipline]?.labelAr || w.discipline;
    rows.push([
      idx + 1,
      w.projectName,
      w.workDate,
      discLabel,
      w.workDescription,
      w.locationArea || '-',
      w.quantity !== undefined ? w.quantity : '-',
      w.unit || '-',
      w.completionPercent,
      w.relatedSubmittalNumber || '-',
      w.authorName,
      w.reviewStatus === 'approved' ? 'معتمد من DC' : 'قيد المراجعة',
      [w.notes, w.adminNote ? `DC: ${w.adminNote}` : ''].filter(Boolean).join(' | ') || '-'
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 5 },
    { wch: 24 },
    { wch: 12 },
    { wch: 22 },
    { wch: 42 },
    { wch: 22 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 22 },
    { wch: 18 },
    { wch: 14 },
    { wch: 30 }
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'الأعمال المنفذة بالموقع');
  const filename = `الأعمال_المنفذة_بالموقع_${new Date().toISOString().split('T')[0]}.xlsx`;
  XLSX.writeFile(wb, filename);
}

export interface BoqProgressExportRow {
  item: BoqWorkItem;
  executedQuantity: number;
  remainingQuantity: number;
  completionPercent: number;
  thisWeekExecuted: number;
  linkedEntriesCount: number;
  periodAddedQuantity?: number;
  periodProgressPercent?: number;
  periodChangesCount?: number;
  periodContributors?: string[];
}

export interface BoqExportPeriodInfo {
  from?: string;
  to?: string;
  label: string;
}

/**
 * Export BOQ & Weekly Progress Table to an Excel (.xlsx) workbook
 */
export async function exportBoqProgressToExcel(
  rowsData: BoqProgressExportRow[],
  projectTitle?: string,
  periodInfo?: BoqExportPeriodInfo | null
): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const todayStr = new Date().toISOString().split('T')[0];
  const hasPeriod = Boolean(periodInfo && (periodInfo.from || periodInfo.to));

  const headerRow: string[] = [
    'م',
    'المشروع',
    'البند',
    'التخصص',
    'الوحدة',
    'الحصر الكلي للبند',
    'كمية المنفذ',
    'المتبقي',
    'نسبة الإنجاز %'
  ];

  if (hasPeriod) {
    headerRow.push('التقدم خلال الفترة', 'نسبة تقدم الفترة %', 'عدد التعديلات في الفترة', 'المهندسون خلال الفترة');
  }

  headerRow.push(
    'المستهدف خلال أسبوع التقرير',
    hasPeriod ? 'المنفذ الفعلي خلال الفترة' : 'المنفذ خلال آخر 7 أيام',
    'المعوقات'
  );

  const metaLine = hasPeriod
    ? `تاريخ التقرير: ${todayStr}  |  فترة التقدم: ${periodInfo?.label}`
    : `تاريخ التقرير: ${todayStr}`;

  const rows: (string | number)[][] = [
    [
      projectTitle
        ? `جدول حصر وإنجاز الأعمال المنفذة — ${projectTitle}`
        : 'جدول حصر وإنجاز الأعمال المنفذة — جميع المشاريع'
    ],
    [metaLine],
    [''],
    headerRow
  ];

  rowsData.forEach((entry, idx) => {
    const {
      item,
      executedQuantity,
      remainingQuantity,
      completionPercent,
      thisWeekExecuted,
      periodAddedQuantity = 0,
      periodProgressPercent = 0,
      periodChangesCount = 0,
      periodContributors = []
    } = entry;
    const discLabel = WORK_DISCIPLINE_CONFIG[item.discipline]?.labelAr || item.discipline;
    const row: (string | number)[] = [
      idx + 1,
      item.projectName,
      item.itemName,
      discLabel,
      item.unit || 'م³',
      item.totalQuantity,
      executedQuantity,
      remainingQuantity,
      `${completionPercent}%`
    ];

    if (hasPeriod) {
      const sign = periodAddedQuantity > 0 ? '+' : '';
      const pctSign = periodProgressPercent > 0 ? '+' : '';
      row.push(
        periodAddedQuantity !== 0 ? `${sign}${periodAddedQuantity}` : 0,
        periodProgressPercent !== 0 ? `${pctSign}${periodProgressPercent}%` : '0%',
        periodChangesCount,
        periodContributors.length > 0 ? periodContributors.join('، ') : '-'
      );
    }

    row.push(
      item.weeklyTarget !== undefined ? item.weeklyTarget : '-',
      hasPeriod ? (periodAddedQuantity !== 0 ? periodAddedQuantity : '-') : thisWeekExecuted > 0 ? thisWeekExecuted : '-',
      item.obstacles || '-'
    );
    rows.push(row);
  });

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!views'] = [{ RTL: true }];
  const cols = [
    { wch: 5 },
    { wch: 24 },
    { wch: 34 },
    { wch: 20 },
    { wch: 10 },
    { wch: 18 },
    { wch: 16 },
    { wch: 15 },
    { wch: 14 }
  ];
  if (hasPeriod) {
    cols.push({ wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 24 });
  }
  cols.push({ wch: 24 }, { wch: 20 }, { wch: 36 });
  ws['!cols'] = cols;

  XLSX.utils.book_append_sheet(wb, ws, 'حصر وإنجاز البنود');
  const safeProj = projectTitle ? projectTitle.replace(/[\\/:*?"<>|\s]+/g, '_') + '_' : '';
  const periodSuffix =
    hasPeriod && periodInfo?.from && periodInfo?.to ? `${periodInfo.from}_الى_${periodInfo.to}_` : '';
  XLSX.writeFile(wb, `جدول_الحصر_والإنجاز_${safeProj}${periodSuffix}${todayStr}.xlsx`);
}

/**
 * Download a ready-to-fill Arabic BOQ Excel template matching the progress sheet columns
 */
export async function downloadBoqTemplateExcel(): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const rows: (string | number)[][] = [
    [
      'البند',
      'الحصر الكلي للبند',
      'كمية المنفذ',
      'الوحدة',
      'المستهدف خلال أسبوع التقرير',
      'المعوقات'
    ],
    ['أعمال حفر', 6183, 6183, 'م³', 0, ''],
    ['خرسانة عادية للأساسات', 450, 320, 'م³', 80, 'بانتظار اعتماد اختبار الخرسانة'],
    ['خرسانة مسلحة للأعمدة', 820, 410, 'م³', 120, '']
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!views'] = [{ RTL: true }];
  ws['!cols'] = [
    { wch: 32 },
    { wch: 18 },
    { wch: 15 },
    { wch: 10 },
    { wch: 26 },
    { wch: 36 }
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'نموذج الحصر');
  XLSX.writeFile(wb, 'نموذج_استيراد_الحصر_والإنجاز.xlsx');
}

export interface ParsedBoqImportRow {
  itemName: string;
  totalQuantity: number;
  openingExecutedQuantity: number;
  unit: string;
  weeklyTarget?: number;
  obstacles?: string;
  discipline: WorkDiscipline;
}

const ARABIC_DIGITS_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '٫': '.',
  '٬': ''
};

function parseFlexNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (raw === null || raw === undefined) return null;
  const str = String(raw)
    .replace(/[٠-٩٫٬]/g, (ch) => ARABIC_DIGITS_MAP[ch] ?? ch)
    .replace(/,/g, '')
    .replace(/[^\d.\-]/g, '')
    .trim();
  if (!str || str === '.' || str === '-') return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function normalizeHeaderText(val: unknown): string {
  return String(val ?? '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferDisciplineFromText(text: string, fallback: WorkDiscipline): WorkDiscipline {
  const t = normalizeHeaderText(text);
  if (/كهرب|كابل|لوح|انار|electric|cable|panel/.test(t)) return 'electrical';
  if (/ميكانيك|تكييف|صح|سباك|حريق|مواسير|hvac|plumb|fire|mech/.test(t)) return 'mechanical';
  if (/تشطيب|محار|دهان|سيراميك|رخام|جبس|ارضيات|paint|tile|plaster|finish/.test(t)) return 'finishing';
  if (/مبان|طوب|معمار|عزل|باب|شباك|واجهة|arch|masonry|block/.test(t)) return 'architectural';
  if (/بنيه|طرق|اسفلت|صرف|مياه|انترلوك|infra|road|network/.test(t)) return 'infrastructure';
  if (/حفر|ردم|خرسان|حديد|اساس|قواعد|اعمد|سقف|صب|مدن|انشائ|excav|concrete|steel|civil/.test(t)) {
    return 'civil_structural';
  }
  return fallback;
}

/**
 * Parse BOQ work items from an uploaded Excel (.xlsx/.xls/.csv) file with automatic Arabic/English header detection
 */
export async function parseBoqItemsFromExcelFile(
  file: File,
  defaultDiscipline: WorkDiscipline = 'civil_structural',
  defaultUnit = 'م³'
): Promise<ParsedBoqImportRow[]> {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return [];
  const ws = wb.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (matrix.length < 2) return [];

  // Locate header row in the first 12 rows
  let headerRowIdx = -1;
  let colItem = -1;
  let colTotal = -1;
  let colExecuted = -1;
  let colUnit = -1;
  let colTarget = -1;
  let colObstacles = -1;

  for (let r = 0; r < Math.min(12, matrix.length); r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    let foundItem = -1;
    let foundTotal = -1;
    let foundExec = -1;
    let foundUnit = -1;
    let foundTarget = -1;
    let foundObs = -1;

    row.forEach((cell, cIdx) => {
      const h = normalizeHeaderText(cell);
      if (!h) return;
      if (foundItem === -1 && /(البند|بيان الاعمال|اسم البند|وصف البند|item|description|activity)/.test(h)) {
        foundItem = cIdx;
      } else if (
        foundTotal === -1 &&
        /(الحصر الكلي|الكميه الكليه|اجمالي الكميه|الكميه التعاقديه|المقايسه|total qty|total quantity|boq qty|contract qty)/.test(h)
      ) {
        foundTotal = cIdx;
      } else if (
        foundExec === -1 &&
        /(كميه المنفذ|المنفذ|الكميه المنفذه|executed|actual qty|done qty)/.test(h) &&
        !/(مستهدف|المتبقي|نسبه)/.test(h)
      ) {
        foundExec = cIdx;
      } else if (foundUnit === -1 && /(الوحده|وحده|unit|uom)/.test(h)) {
        foundUnit = cIdx;
      } else if (foundTarget === -1 && /(المستهدف|مستهدف|target|planned)/.test(h)) {
        foundTarget = cIdx;
      } else if (foundObs === -1 && /(المعوقات|معوقات|عوائق|ملاحظات|obstacle|blocker|issue|remark)/.test(h)) {
        foundObs = cIdx;
      }
    });

    if (foundItem !== -1 && foundTotal !== -1) {
      headerRowIdx = r;
      colItem = foundItem;
      colTotal = foundTotal;
      colExecuted = foundExec;
      colUnit = foundUnit;
      colTarget = foundTarget;
      colObstacles = foundObs;
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'لم يتم العثور على عمودي «البند» و«الحصر الكلي للبند» في الملف. يمكنك تحميل النموذج الجاهز كمثال.'
    );
  }

  // Extract unit hint from weekly target header (e.g., "المستهدف صبه خلال أسبوع التقرير م٣")
  let detectedDefaultUnit = defaultUnit;
  const headerRow = matrix[headerRowIdx];
  if (colTarget !== -1 && Array.isArray(headerRow)) {
    const targetHeader = String(headerRow[colTarget] ?? '');
    if (/م3|م٣|م³|m3/i.test(targetHeader)) detectedDefaultUnit = 'م³';
    else if (/م2|م٢|م²|m2/i.test(targetHeader)) detectedDefaultUnit = 'م²';
    else if (/م\.ط|متر طولي|ml/i.test(targetHeader)) detectedDefaultUnit = 'م.ط';
    else if (/طن|ton/i.test(targetHeader)) detectedDefaultUnit = 'طن';
  }

  const parsed: ParsedBoqImportRow[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    const rawName = String(row[colItem] ?? '').trim();
    if (!rawName || /^(الاجمالي|الإجمالي|المجموع|total)$/i.test(rawName)) continue;

    const totalVal = parseFlexNumber(row[colTotal]);
    if (totalVal === null || totalVal <= 0) continue;

    const execVal = colExecuted !== -1 ? parseFlexNumber(row[colExecuted]) : null;
    const targetVal = colTarget !== -1 ? parseFlexNumber(row[colTarget]) : null;
    const rawUnit = colUnit !== -1 ? String(row[colUnit] ?? '').trim() : '';
    const rawObs = colObstacles !== -1 ? String(row[colObstacles] ?? '').trim() : '';

    parsed.push({
      itemName: rawName.slice(0, 300),
      totalQuantity: Math.round(totalVal * 1000) / 1000,
      openingExecutedQuantity: execVal !== null && execVal > 0 ? Math.round(execVal * 1000) / 1000 : 0,
      unit: rawUnit.slice(0, 40) || detectedDefaultUnit,
      weeklyTarget: targetVal !== null && targetVal > 0 ? Math.round(targetVal * 1000) / 1000 : undefined,
      obstacles: rawObs ? rawObs.slice(0, 2000) : undefined,
      discipline: inferDisciplineFromText(rawName, defaultDiscipline)
    });
  }

  return parsed;
}

