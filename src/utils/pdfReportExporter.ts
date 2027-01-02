import { DailyReport, Project, SubmittalStatusCode, UserProfile } from '../types';
import { SUBMITTAL_STATUS_CONFIG } from '../config';
import { getReportIdentityAudit } from './identityAudit';
import { dataService } from '../services/dataService';
import { generateBrandPalette } from './brandTheme';
import type {
  DateTimelineBucket,
  ExtractedLogRow,
  SerialRevisionSummary,
  SheetAnalytics,
  WorkbookTotals
} from './driveLogParser';

export type PdfExportPeriodMode = 'daily' | 'monthly' | 'range' | 'single';

const COMPANY_LOGO_URL = '/assets/aistudio/WhatsApp_Image_2026-10-28_at_10.05.14_AM_da55daa3.jpeg';

function renderBrandLogoHtml(maxHeightPx = 38): string {
  return `<div class="brand-logo-box"><img src="${COMPANY_LOGO_URL}" alt="AL MASA Construction &amp; Design" style="height:${maxHeightPx}px; width:auto; display:block; object-fit:contain;" /></div>`;
}

export interface PdfReportExportOptions {
  mode: PdfExportPeriodMode;
  title: string;
  periodLabel: string;
  projectLabel: string;
  workDirection?: 'both' | 'submitted' | 'received';
  filterSummaryLabel?: string;
  reports: DailyReport[];
  projects?: Project[];
  users?: UserProfile[];
  fileName?: string;
}

export interface GeneratedPdfResult {
  blob: Blob;
  fileName: string;
  pageCount: number;
}

const ARABIC_MONTHS: Record<string, string> = {
  '01': 'يناير',
  '02': 'فبراير',
  '03': 'مارس',
  '04': 'أبريل',
  '05': 'مايو',
  '06': 'يونيو',
  '07': 'يوليو',
  '08': 'أغسطس',
  '09': 'سبتمبر',
  '10': 'أكتوبر',
  '11': 'نوفمبر',
  '12': 'ديسمبر'
};

export function formatArabicMonthLabel(yearMonth: string): string {
  const [year, month] = yearMonth.split('-');
  if (!year || !month) return yearMonth;
  return `${ARABIC_MONTHS[month] || month} ${year}`;
}

function escapeHtml(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatGeneratedTimestamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}  ${hh}:${mm}`;
}

function getReportStatusLabel(status: DailyReport['status']): {
  label: string;
  bg: string;
  fg: string;
  border: string;
} {
  if (status === 'reviewed') {
    return { label: 'معتمد ومراجع من DC', bg: '#ecfdf5', fg: '#065f46', border: '#6ee7b7' };
  }
  if (status === 'needs_revision') {
    return { label: 'يتطلب تعديل من الموقع', bg: '#f5f3ff', fg: '#5b21b6', border: '#c4b5fd' };
  }
  return { label: 'بانتظار مراجعة DC', bg: '#eff6ff', fg: '#1e40af', border: '#93c5fd' };
}

function getSubmittalStatusColors(code: SubmittalStatusCode): {
  bg: string;
  fg: string;
  border: string;
  shortAr: string;
} {
  switch (code) {
    case 'A':
      return { bg: '#dcfce7', fg: '#166534', border: '#86efac', shortAr: 'معتمد' };
    case 'B':
      return { bg: '#ccfbf1', fg: '#115e59', border: '#5eead4', shortAr: 'معتمد بملاحظات' };
    case 'W':
      return { bg: '#ede9fe', fg: '#5b21b6', border: '#c4b5fd', shortAr: 'قيد المراجعة' };
    case 'C':
      return { bg: '#ffe4e6', fg: '#9f1239', border: '#fda4af', shortAr: 'إعادة تقديم' };
    case 'D':
      return { bg: '#fee2e2', fg: '#991b1b', border: '#fca5a5', shortAr: 'مرفوض' };
    case 'H':
      return { bg: '#f3e8ff', fg: '#6b21a8', border: '#d8b4fe', shortAr: 'معلق' };
    default: {
      const codeKey = String(code);
      const fallbackCfg = (SUBMITTAL_STATUS_CONFIG as Record<string, { labelAr?: string }>)[codeKey];
      const fallback = fallbackCfg?.labelAr?.split('(')[0]?.trim() || codeKey;
      return { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1', shortAr: fallback };
    }
  }
}

function sanitizeFileName(raw: string): string {
  return raw.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
}

/**
 * Build a clean, self-contained pure-HTML/hex-CSS RTL Arabic document optimized
 * specifically for pixel-accurate html2canvas rasterization and print-to-PDF.
 *
 * Key layout guarantees:
 * - Uses system Tahoma / Arial metrics (avoids html2canvas Cairo RTL space collapse & baseline drop).
 * - Uses table-based layout for KPI cards & status strips for rock-solid vertical centering.
 * - Marks atomic units with `data-pdf-block` so pagination NEVER slices through text, rows, or boxes.
 */
export function buildReportsPrintableHtml(options: PdfReportExportOptions): string {
  const {
    title,
    periodLabel,
    projectLabel,
    workDirection = 'both',
    filterSummaryLabel,
    reports,
    projects = [],
    users = []
  } = options;
  const includeSubmitted = workDirection !== 'received';
  const includeReceived = workDirection !== 'submitted';
  const brandPalette = generateBrandPalette(dataService.getBrandColor());

  const sortedReports = [...reports].sort((a, b) => {
    if (a.reportDate !== b.reportDate) return b.reportDate.localeCompare(a.reportDate);
    return a.projectName.localeCompare(b.projectName, 'ar');
  });

  // Aggregate summary KPIs
  let totalSubmitted = 0;
  let totalReceived = 0;
  let reviewedCount = 0;
  const statusTotals: Record<SubmittalStatusCode, number> = { A: 0, B: 0, W: 0, C: 0, D: 0, H: 0 };
  const projectMap = new Map<
    string,
    {
      name: string;
      code: string;
      reportsCount: number;
      submitted: number;
      received: number;
      approved: number;
      pending: number;
      rejected: number;
    }
  >();

  for (const rep of sortedReports) {
    totalSubmitted += rep.submittedWorks.length;
    totalReceived += rep.receivedWorks.length;
    if (rep.status === 'reviewed') reviewedCount++;

    const projObj = projects.find((p) => p.id === rep.projectId);
    const existing = projectMap.get(rep.projectId) || {
      name: rep.projectName,
      code: projObj?.code || '',
      reportsCount: 0,
      submitted: 0,
      received: 0,
      approved: 0,
      pending: 0,
      rejected: 0
    };
    existing.reportsCount += 1;
    existing.submitted += rep.submittedWorks.length;
    existing.received += rep.receivedWorks.length;

    const allItems = [...rep.submittedWorks, ...rep.receivedWorks];
    for (const item of allItems) {
      if (item.status in statusTotals) {
        statusTotals[item.status] += 1;
      }
      if (item.status === 'A' || item.status === 'B') existing.approved += 1;
      else if (item.status === 'W') existing.pending += 1;
      else if (item.status === 'C' || item.status === 'D') existing.rejected += 1;
    }

    projectMap.set(rep.projectId, existing);
  }

  const projectSummaryRows = Array.from(projectMap.values()).sort(
    (a, b) => b.reportsCount - a.reportsCount
  );

  const generatedAt = formatGeneratedTimestamp();

  const projectSummaryTableHtml =
    projectSummaryRows.length > 1
      ? `
      <div class="section">
        <div class="section-title" data-pdf-keep-next="true">ملخص الأداء حسب المشروع (${projectSummaryRows.length} مشروع)</div>
        <table class="data-table">
          <thead>
            <tr data-pdf-block="true">
              <th style="width: 36%;">المشروع / الموقع</th>
              <th style="width: 12%; text-align:center;">التقارير</th>
              <th style="width: 13%; text-align:center;">المقدمة</th>
              <th style="width: 13%; text-align:center;">المستلمة</th>
              <th style="width: 13%; text-align:center;">معتمد (A/B)</th>
              <th style="width: 13%; text-align:center;">مراجعة (W)</th>
            </tr>
          </thead>
          <tbody>
            ${projectSummaryRows
              .map(
                (p) => `
              <tr data-pdf-block="true">
                <td>
                  <div style="font-weight:700; color:#0f172a;">${escapeHtml(p.name)}</div>
                  ${p.code ? `<div class="ltr-inline" style="font-size:10px; color:#64748b; margin-top:2px;">${escapeHtml(p.code)}</div>` : ''}
                </td>
                <td style="text-align:center; font-weight:700;">${p.reportsCount}</td>
                <td style="text-align:center; color:#1d4ed8; font-weight:700;">${p.submitted}</td>
                <td style="text-align:center; color:#047857; font-weight:700;">${p.received}</td>
                <td style="text-align:center; color:#166534; font-weight:700;">${p.approved}</td>
                <td style="text-align:center; color:#6d28d9; font-weight:700;">${p.pending}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `
      : '';

  const renderWorksTable = (
    headingAr: string,
    headingEn: string,
    accentColor: string,
    items: DailyReport['submittedWorks']
  ) => {
    if (items.length === 0) {
      return `
        <div class="sub-section" data-pdf-block="true">
          <div class="sub-heading" style="border-right-color:${accentColor};">
            <span class="sub-heading-ar">${escapeHtml(headingAr)}</span>
            <span class="sub-heading-count">(${items.length})</span>
            <span class="sub-heading-en ltr-inline">${escapeHtml(headingEn)}</span>
          </div>
          <div class="empty-note">لا توجد بنود مسجلة في هذا القسم.</div>
        </div>
      `;
    }
    return `
      <div class="sub-section">
        <div class="sub-heading" data-pdf-keep-next="true" style="border-right-color:${accentColor};">
          <span class="sub-heading-ar">${escapeHtml(headingAr)}</span>
          <span class="sub-heading-count">(${items.length})</span>
          <span class="sub-heading-en ltr-inline">${escapeHtml(headingEn)}</span>
        </div>
        <table class="data-table">
          <thead>
            <tr data-pdf-block="true">
              <th style="width: 6%; text-align:center;">م</th>
              <th style="width: 44%;">وصف البند</th>
              <th style="width: 24%; text-align:center;">رقم التقديم</th>
              <th style="width: 7%; text-align:center;">REV</th>
              <th style="width: 19%; text-align:center;">الموقف</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map((item, idx) => {
                const st = getSubmittalStatusColors(item.status);
                return `
                  <tr data-pdf-block="true">
                    <td style="text-align:center; color:#64748b; font-weight:700;">${idx + 1}</td>
                    <td style="font-weight:600; color:#0f172a; line-height:1.6;">${escapeHtml(item.itemDescription)}</td>
                    <td style="text-align:center;">
                      <span class="submittal-code ltr-inline">${escapeHtml(item.submittalNumber)}</span>
                    </td>
                    <td style="text-align:center; font-family: Consolas, 'Courier New', monospace; font-weight:700; color:#334155;">${escapeHtml(item.rev)}</td>
                    <td style="text-align:center;">
                      <span class="status-chip" style="background:${st.bg}; color:${st.fg}; border-color:${st.border}; min-width:30px; justify-content:center;">
                        <span class="ltr-code">${escapeHtml(item.status)}</span>
                      </span>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  };

  const reportsBlocksHtml = sortedReports
    .map((rep, idx) => {
      const audit = getReportIdentityAudit(rep, users);
      const repStatus = getReportStatusLabel(rep.status);
      const projObj = projects.find((p) => p.id === rep.projectId);

      return `
        <div class="report-block">
          <table class="report-header-table" data-pdf-block="true" data-pdf-keep-next="true">
            <tr>
              <td style="vertical-align:middle;">
                <div class="report-title-line">
                  <span class="report-num">#${idx + 1}</span>
                  <span class="report-proj-name">${escapeHtml(rep.projectName)}</span>
                  ${projObj?.code ? `<span class="proj-code-chip ltr-inline">${escapeHtml(projObj.code)}</span>` : ''}
                </div>
                <div class="report-meta-line">
                  <span>التاريخ: <strong class="ltr-inline">${escapeHtml(rep.reportDate)}</strong></span>
                  <span class="meta-sep">|</span>
                  <span>المرسل: <strong>${escapeHtml(audit.currentName)}</strong></span>
                  ${
                    includeSubmitted
                      ? `<span class="meta-sep">|</span><span>المقدمة: <strong>${rep.submittedWorks.length}</strong></span>`
                      : ''
                  }
                  ${
                    includeReceived
                      ? `<span class="meta-sep">|</span><span>المستلمة: <strong>${rep.receivedWorks.length}</strong></span>`
                      : ''
                  }
                </div>
              </td>
              <td style="width:170px; text-align:left; vertical-align:middle;">
                <span class="status-chip" style="background:${repStatus.bg}; color:${repStatus.fg}; border-color:${repStatus.border};">
                  ${escapeHtml(repStatus.label)}
                </span>
              </td>
            </tr>
          </table>

          ${
            includeSubmitted
              ? renderWorksTable(
                  'الأعمال المقدمة',
                  'Submitted Works',
                  brandPalette['600'],
                  rep.submittedWorks
                )
              : ''
          }
          ${
            includeReceived
              ? renderWorksTable('الأعمال المستلمة', 'Received Works', '#059669', rep.receivedWorks)
              : ''
          }

          ${
            rep.notes
              ? `<div class="note-box" data-pdf-block="true"><strong>ملاحظات الموقع:</strong> ${escapeHtml(rep.notes)}</div>`
              : ''
          }
          ${
            rep.adminFeedback
              ? `<div class="note-box dc-note" data-pdf-block="true"><strong>تعليق إدارة مراقبة الوثائق (DC):</strong> ${escapeHtml(rep.adminFeedback)}</div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      letter-spacing: 0 !important;
    }
    body {
      font-family: Tahoma, Arial, 'Segoe UI', sans-serif;
      background: #ffffff;
      color: #0f172a;
      direction: rtl;
      width: 794px;
      padding: 20px 26px 26px;
      line-height: 1.65;
      font-size: 12px;
      word-spacing: 1.5px;
    }
    .ltr-inline {
      direction: ltr;
      unicode-bidi: isolate;
      display: inline-block;
      font-family: Consolas, 'Courier New', monospace;
    }
    .ltr-code {
      direction: ltr;
      unicode-bidi: isolate;
      display: inline;
      font-family: Tahoma, Arial, 'Segoe UI', sans-serif;
      font-weight: 700;
    }

    /* Executive Brand Accent Bar & Logo Frame */
    .brand-accent-bar {
      height: 5px;
      border-radius: 4px;
      background: ${brandPalette['700']};
      margin-bottom: 12px;
    }
    .brand-lockup-table {
      border-collapse: collapse;
      margin-bottom: 5px;
    }
    .brand-lockup-table td {
      padding: 0 !important;
      vertical-align: middle !important;
    }
    .brand-logo-box {
      display: inline-block;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 7px;
      padding: 4px 10px;
      margin-left: 10px;
    }

    /* Top Document Header */
    .header-table {
      width: 100%;
      border-collapse: collapse;
      border-bottom: 2px solid ${brandPalette['800']};
      margin-bottom: 14px;
    }
    .header-table > tbody > tr > td {
      padding-bottom: 12px;
      vertical-align: middle;
    }
    .brand-tag {
      font-size: 10.5px;
      font-weight: 700;
      color: ${brandPalette['700']};
      margin-bottom: 2px;
    }
    .doc-title {
      font-size: 18px;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.4;
      margin-bottom: 3px;
    }
    .doc-subtitle {
      font-size: 11.5px;
      color: #334155;
      line-height: 1.5;
    }
    .meta-card {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-right: 3.5px solid ${brandPalette['600']};
      border-radius: 8px;
      padding: 7px 12px 10px;
      font-size: 10.5px;
      color: #334155;
      line-height: 1.75;
      text-align: right;
    }

    /* KPI Strip (Table for pixel-exact alignment in html2canvas) */
    .kpi-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 8px 0;
      margin: 0 -8px 12px;
      table-layout: fixed;
    }
    .kpi-cell {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-top: 3px solid ${brandPalette['600']};
      border-radius: 8px;
      padding: 7px 12px 11px;
      vertical-align: top;
    }
    .kpi-label {
      font-size: 10.5px;
      font-weight: 700;
      color: #475569;
      margin-bottom: 3px;
    }
    .kpi-value {
      font-size: 20px;
      font-weight: 700;
      color: #0f172a;
      font-family: Consolas, 'Courier New', monospace;
      line-height: 1.25;
    }
    .kpi-sub {
      font-size: 10px;
      color: #64748b;
      margin-top: 2px;
    }

    /* Status Distribution Bar */
    .status-bar-table {
      width: 100%;
      border-collapse: collapse;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      margin-bottom: 14px;
    }
    .status-bar-table > tbody > tr > td {
      padding: 7px 10px;
      vertical-align: middle;
      font-size: 11px;
    }
    .status-bar-label {
      width: 150px;
      font-weight: 700;
      color: #0f172a;
      white-space: nowrap;
      padding: 5px 12px 10px !important;
      line-height: 1.3;
    }
    .status-chips-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 5px 0;
    }
    .status-chip-cell {
      border-radius: 6px;
      border: 1px solid #cbd5e1;
      font-size: 10.5px;
      font-weight: 700;
      line-height: 1.2;
      padding: 3px 8px 9px;
      text-align: center;
      white-space: nowrap;
      vertical-align: middle;
    }

    /* Section Headings */
    .section {
      margin-bottom: 14px;
    }
    .section-title {
      font-size: 13.5px;
      font-weight: 700;
      color: #0f172a;
      background: #f1f5f9;
      border-right: 4px solid ${brandPalette['600']};
      padding: 3px 12px 10px;
      margin-bottom: 10px;
      border-radius: 4px;
      line-height: 1.3;
    }

    /* Report Block */
    .report-block {
      margin-bottom: 16px;
    }
    .report-header-table {
      width: 100%;
      border-collapse: collapse;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      margin-bottom: 10px;
    }
    .report-header-table td {
      padding: 7px 12px 11px;
    }
    .report-title-line {
      font-size: 13.5px;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.5;
      margin-bottom: 4px;
    }
    .report-num {
      display: inline-block;
      background: ${brandPalette['100']};
      color: ${brandPalette['800']};
      border: 1px solid ${brandPalette['300']};
      border-radius: 4px;
      padding: 1px 7px 6px;
      font-size: 11px;
      font-family: Tahoma, Arial, sans-serif;
      font-weight: 700;
      line-height: 1.2;
      vertical-align: middle;
      margin-left: 6px;
    }
    .report-proj-name {
      font-weight: 700;
      vertical-align: middle;
    }
    .proj-code-chip {
      background: #e2e8f0;
      color: #334155;
      font-size: 10px;
      font-weight: 700;
      padding: 1px 8px 6px;
      line-height: 1.2;
      vertical-align: middle;
      border-radius: 4px;
      margin-right: 6px;
    }
    .report-meta-line {
      font-size: 11px;
      color: #475569;
      line-height: 1.6;
    }
    .meta-sep {
      color: #cbd5e1;
      margin: 0 6px;
    }

    /* Sub-section Heading */
    .sub-section {
      margin-bottom: 12px;
    }
    .sub-heading {
      font-size: 12px;
      font-weight: 700;
      color: #1e293b;
      border-right: 4px solid #2563eb;
      padding: 2px 10px 9px;
      margin-bottom: 6px;
      background: #f8fafc;
      line-height: 1.3;
    }
    .sub-heading-ar {
      font-weight: 700;
    }
    .sub-heading-count {
      font-family: Tahoma, Arial, sans-serif;
      font-weight: 700;
      color: #1d4ed8;
      margin: 0 4px;
    }
    .sub-heading-en {
      font-size: 10.5px;
      color: #64748b;
      font-weight: 600;
      margin-right: 6px;
    }
    .empty-note {
      font-size: 11px;
      color: #64748b;
      padding: 5px 12px 10px;
      line-height: 1.4;
      background: #f8fafc;
      border: 1px dashed #cbd5e1;
      border-radius: 6px;
    }

    /* Data Tables */
    .data-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      word-wrap: break-word;
      font-size: 11px;
      margin-bottom: 4px;
    }
    .data-table th {
      background: ${brandPalette['800']};
      color: #ffffff;
      font-weight: 700;
      padding: 5px 8px 10px;
      border: 1px solid ${brandPalette['800']};
      text-align: right;
      line-height: 1.3;
    }
    .data-table td {
      padding: 5px 8px 9px;
      border: 1px solid #cbd5e1;
      vertical-align: middle;
      line-height: 1.45;
    }
    .data-table tbody tr:nth-child(even) td {
      background: #f8fafc;
    }
    .submittal-code {
      font-size: 10.5px;
      font-weight: 700;
      color: #1e3a8a;
      word-break: break-all;
    }

    /* Clean Rectangular Chips (Baseline-compensated for dead-center html2canvas rendering) */
    .status-chip {
      display: inline-block;
      padding: 2px 10px 8px;
      border-radius: 5px;
      border: 1px solid #cbd5e1;
      font-size: 10.5px;
      font-weight: 700;
      line-height: 1.2;
      vertical-align: middle;
      white-space: nowrap;
    }

    /* Notes Boxes */
    .note-box {
      padding: 6px 12px 11px;
      border-radius: 8px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      font-size: 11.5px;
      color: #1e293b;
      line-height: 1.65;
      margin-top: 8px;
    }
    .dc-note {
      background: #eff6ff;
      border-color: #93c5fd;
      color: #1e3a8a;
    }

    @media print {
      body { width: auto; padding: 10mm; }
      .data-table tr, .note-box, .report-header-table { page-break-inside: avoid; }
      .status-chip, .status-chip-cell { padding: 4px 10px !important; }
      .section-title { padding: 6px 12px !important; }
      .sub-heading { padding: 5px 10px !important; }
      .data-table th, .data-table td { padding: 7px 8px !important; }
      .report-num, .proj-code-chip { padding: 2px 7px !important; }
    }
  </style>
</head>
<body>
  <!-- Document Header -->
  <div class="brand-accent-bar" data-pdf-block="true"></div>
  <table class="header-table" data-pdf-block="true">
    <tr>
      <td style="width: 66%; padding-left: 14px;">
        <table class="brand-lockup-table">
          <tr>
            <td>${renderBrandLogoHtml(34)}</td>
            <td>
              <div class="brand-tag">شركة الماسة للمقاولات والتصميم &nbsp;·&nbsp; إدارة مراقبة الوثائق <span class="ltr-inline">(DC)</span></div>
              <div class="doc-title">${escapeHtml(title)}</div>
            </td>
          </tr>
        </table>
        <div class="doc-subtitle">المشروع / النطاق: <strong>${escapeHtml(projectLabel)}</strong></div>
        ${
          filterSummaryLabel
            ? `<div class="doc-subtitle" style="margin-top:3px;">نطاق الأعمال والأنشطة: <strong>${escapeHtml(filterSummaryLabel)}</strong></div>`
            : ''
        }
      </td>
      <td style="width: 34%;">
        <div class="meta-card">
          <div><strong>الفترة:</strong> ${/^[\d\s\-/.,:]+$/.test(periodLabel.trim()) ? `<span class="ltr-inline">${escapeHtml(periodLabel)}</span>` : `<span>${escapeHtml(periodLabel)}</span>`}</div>
          <div><strong>عدد التقارير:</strong> ${sortedReports.length} تقرير</div>
          <div><strong>تاريخ الاستخراج:</strong> <span class="ltr-inline">${escapeHtml(generatedAt)}</span></div>
        </div>
      </td>
    </tr>
  </table>

  <!-- KPI Summary Strip -->
  <table class="kpi-table" data-pdf-block="true">
    <tr>
      <td class="kpi-cell">
        <div class="kpi-label">إجمالي التقارير</div>
        <div class="kpi-value">${sortedReports.length}</div>
        <div class="kpi-sub">${reviewedCount} معتمد من DC</div>
      </td>
      <td class="kpi-cell">
        <div class="kpi-label">المشاريع المشمولة</div>
        <div class="kpi-value">${projectMap.size}</div>
        <div class="kpi-sub">موقع / مشروع</div>
      </td>
      <td class="kpi-cell">
        <div class="kpi-label">الأعمال المقدمة</div>
        <div class="kpi-value" style="color:#1d4ed8;">${totalSubmitted}</div>
        <div class="kpi-sub ltr-inline">Submitted Works</div>
      </td>
      <td class="kpi-cell">
        <div class="kpi-label">الأعمال المستلمة</div>
        <div class="kpi-value" style="color:#047857;">${totalReceived}</div>
        <div class="kpi-sub ltr-inline">Received Works</div>
      </td>
    </tr>
  </table>

  <!-- Status Distribution Strip -->
  <table class="status-bar-table" data-pdf-block="true">
    <tr>
      <td class="status-bar-label">توزيع مواقف التقديمات:</td>
      <td>
        <table class="status-chips-table">
          <tr>
            <td class="status-chip-cell" style="background:#dcfce7;color:#166534;border-color:#86efac;">معتمد (<span class="ltr-code">A</span>): ${statusTotals.A}</td>
            <td class="status-chip-cell" style="background:#ccfbf1;color:#115e59;border-color:#5eead4;">بملاحظات (<span class="ltr-code">B</span>): ${statusTotals.B}</td>
            <td class="status-chip-cell" style="background:#ede9fe;color:#5b21b6;border-color:#c4b5fd;">قيد المراجعة (<span class="ltr-code">W</span>): ${statusTotals.W}</td>
            <td class="status-chip-cell" style="background:#ffe4e6;color:#9f1239;border-color:#fda4af;">إعادة تقديم (<span class="ltr-code">C</span>): ${statusTotals.C}</td>
            <td class="status-chip-cell" style="background:#fee2e2;color:#991b1b;border-color:#fca5a5;">مرفوض (<span class="ltr-code">D</span>): ${statusTotals.D}</td>
            <td class="status-chip-cell" style="background:#f3e8ff;color:#6b21a8;border-color:#d8b4fe;">معلق (<span class="ltr-code">H</span>): ${statusTotals.H}</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>

  ${projectSummaryTableHtml}

  <div class="section">
    <div class="section-title" data-pdf-keep-next="true">تفاصيل تقارير الأعمال (${sortedReports.length})</div>
    ${reportsBlocksHtml}
  </div>
</body>
</html>`;
}

interface AtomicBlockRange {
  top: number;
  bottom: number;
  keepWithNext: boolean;
}

/**
 * Compute clean page-break Y coordinates (in canvas pixels) that NEVER cut inside
 * any table row, heading, KPI card, or notes box, and never leave an orphan heading
 * stranded at the bottom of a page.
 */
function computeSmartPageBreaks(
  totalHeightPx: number,
  maxSliceHeightPx: number,
  blocks: AtomicBlockRange[]
): Array<{ startY: number; endY: number }> {
  const pages: Array<{ startY: number; endY: number }> = [];
  let cursorY = 0;

  // Sort blocks top-to-bottom
  const sortedBlocks = [...blocks].sort((a, b) => a.top - b.top);
  const minProgressPx = Math.floor(maxSliceHeightPx * 0.25);

  while (cursorY < totalHeightPx - 4) {
    const idealEndY = cursorY + maxSliceHeightPx;

    // If the remaining content fits cleanly on this final page, finish!
    if (idealEndY >= totalHeightPx) {
      pages.push({ startY: cursorY, endY: totalHeightPx });
      break;
    }

    let chosenEndY = idealEndY;

    // 1. Check if any atomic block straddles the boundary `chosenEndY`
    for (const blk of sortedBlocks) {
      if (blk.top < chosenEndY && blk.bottom > chosenEndY) {
        // Pull the break cleanly ABOVE this block (as long as we still make meaningful progress)
        if (blk.top - cursorY >= minProgressPx) {
          chosenEndY = Math.max(cursorY + minProgressPx, Math.floor(blk.top - 4));
        }
        break;
      }
    }

    // 2. Prevent orphan headings (a keep-with-next heading left near the bottom of the page)
    for (let i = sortedBlocks.length - 1; i >= 0; i--) {
      const blk = sortedBlocks[i];
      if (!blk.keepWithNext) continue;
      if (blk.top >= cursorY + minProgressPx && blk.bottom <= chosenEndY) {
        // If there is very little space left after this heading (< 180 canvas px), move heading to next page
        if (chosenEndY - blk.bottom < 180) {
          chosenEndY = Math.floor(blk.top - 4);
        }
      }
    }

    // Safety guard against non-advancing cursor
    if (chosenEndY <= cursorY + 20) {
      chosenEndY = Math.min(totalHeightPx, idealEndY);
    }

    pages.push({ startY: cursorY, endY: chosenEndY });
    cursorY = chosenEndY;
  }

  return pages;
}

interface RenderHtmlChunksOptions {
  title: string;
  fileName: string;
  landscape?: boolean;
}

/**
 * Render one or more self-contained RTL HTML documents inside an isolated off-screen
 * iframe, rasterize each chunk safely via html2canvas (preventing browser max-canvas
 * height overflow on large tables), paginate cleanly onto A4 PDF pages via pdf-lib
 * with ZERO sliced text, and merge all pages with continuous page numbering.
 */
async function renderHtmlDocumentsToPdfBlob(
  htmlDocs: string[],
  options: RenderHtmlChunksOptions
): Promise<GeneratedPdfResult> {
  if (htmlDocs.length === 0) {
    throw new Error('لا توجد بيانات متاحة للتصدير إلى PDF.');
  }

  const isLandscape = Boolean(options.landscape);
  const BODY_WIDTH_PX = isLandscape ? 1123 : 794;
  // A4 dimensions in PDF points (72 DPI)
  const PAGE_WIDTH = isLandscape ? 841.89 : 595.28;
  const PAGE_HEIGHT = isLandscape ? 595.28 : 841.89;
  const MARGIN_X = 20;
  const MARGIN_TOP = 18;
  const FOOTER_HEIGHT = 26;
  const DRAW_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
  const MAX_DRAW_HEIGHT = PAGE_HEIGHT - MARGIN_TOP - FOOTER_HEIGHT - 10;

  const [{ default: html2canvas }, { PDFDocument, StandardFonts, rgb }] = await Promise.all([
    import('html2canvas'),
    import('pdf-lib')
  ]);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(options.title);
  pdfDoc.setCreator('AL MASA Construction & Design - Document Control (DC)');
  const footerFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-12000px';
  iframe.style.top = '0';
  iframe.style.width = `${BODY_WIDTH_PX + 30}px`;
  iframe.style.height = '1400px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const createdPages: ReturnType<typeof pdfDoc.addPage>[] = [];

  try {
    for (const html of htmlDocs) {
      const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!iframeDoc) {
        throw new Error('تعذر تهيئة مستند PDF في المتصفح.');
      }

      iframeDoc.open();
      iframeDoc.write(html);
      iframeDoc.close();

      if (iframeDoc.fonts?.ready) {
        await Promise.race([
          iframeDoc.fonts.ready,
          new Promise((resolve) => window.setTimeout(resolve, 350))
        ]);
      }
      const imgs = Array.from(iframeDoc.images || []);
      if (imgs.length > 0) {
        await Promise.race([
          Promise.all(
            imgs.map(
              (img) =>
                img.complete
                  ? Promise.resolve()
                  : new Promise<void>((resolve) => {
                      img.onload = () => resolve();
                      img.onerror = () => resolve();
                    })
            )
          ),
          new Promise((resolve) => window.setTimeout(resolve, 1500))
        ]);
      }
      await new Promise((resolve) => window.setTimeout(resolve, 80));

      const targetBody = iframeDoc.body;
      const renderHeight = Math.max(targetBody.scrollHeight, targetBody.offsetHeight, 400);
      iframe.style.height = `${renderHeight + 40}px`;

      // Cap canvas pixel height safely below browser canvas limits (~16,384px)
      const SCALE = renderHeight > 5200 ? 1.5 : 2;
      const bodyRect = targetBody.getBoundingClientRect();
      const atomicEls = Array.from(
        targetBody.querySelectorAll('[data-pdf-block], [data-pdf-keep-next]')
      );
      const atomicBlocks: AtomicBlockRange[] = atomicEls
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            top: Math.max(0, (rect.top - bodyRect.top) * SCALE),
            bottom: Math.max(0, (rect.bottom - bodyRect.top) * SCALE),
            keepWithNext: el.getAttribute('data-pdf-keep-next') === 'true'
          };
        })
        .filter((b) => b.bottom > b.top + 4);

      const fullCanvas = await html2canvas(targetBody, {
        scale: SCALE,
        useCORS: true,
        backgroundColor: '#ffffff',
        width: BODY_WIDTH_PX,
        windowWidth: BODY_WIDTH_PX,
        height: renderHeight,
        windowHeight: renderHeight,
        logging: false
      });

      const pxPerPt = fullCanvas.width / DRAW_WIDTH;
      const maxSliceHeightPx = Math.floor(MAX_DRAW_HEIGHT * pxPerPt);
      const pageSlices = computeSmartPageBreaks(fullCanvas.height, maxSliceHeightPx, atomicBlocks);

      for (const { startY, endY } of pageSlices) {
        const slicePx = Math.max(1, endY - startY);

        const sliceCanvas = document.createElement('canvas');
        sliceCanvas.width = fullCanvas.width;
        sliceCanvas.height = slicePx;

        const ctx = sliceCanvas.getContext('2d');
        if (!ctx) {
          throw new Error('تعذر معالجة صفحات ملف PDF.');
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
        ctx.drawImage(
          fullCanvas,
          0,
          startY,
          fullCanvas.width,
          slicePx,
          0,
          0,
          fullCanvas.width,
          slicePx
        );

        const dataUrl = sliceCanvas.toDataURL('image/png');
        const pngBytes = await fetch(dataUrl).then((res) => res.arrayBuffer());
        const embeddedPng = await pdfDoc.embedPng(pngBytes);

        const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        const drawnHeightPt = slicePx / pxPerPt;
        page.drawImage(embeddedPng, {
          x: MARGIN_X,
          y: PAGE_HEIGHT - MARGIN_TOP - drawnHeightPt,
          width: DRAW_WIDTH,
          height: drawnHeightPt
        });
        createdPages.push(page);
      }
    }

    const totalPages = createdPages.length;
    for (let idx = 0; idx < totalPages; idx++) {
      const page = createdPages[idx];
      const footerLineY = FOOTER_HEIGHT;
      page.drawLine({
        start: { x: MARGIN_X, y: footerLineY },
        end: { x: PAGE_WIDTH - MARGIN_X, y: footerLineY },
        thickness: 0.6,
        color: rgb(0.8, 0.84, 0.89)
      });

      const pageNumLabel = `Page ${idx + 1} / ${totalPages}`;
      page.drawText(pageNumLabel, {
        x: MARGIN_X,
        y: 10,
        size: 8.5,
        font: footerFont,
        color: rgb(0.42, 0.48, 0.56)
      });

      const rightBrandLabel = 'AL MASA Construction & Design  |  Document Control (DC)';
      const brandWidth = footerFont.widthOfTextAtSize(rightBrandLabel, 8.5);
      page.drawText(rightBrandLabel, {
        x: PAGE_WIDTH - MARGIN_X - brandWidth,
        y: 10,
        size: 8.5,
        font: footerFont,
        color: rgb(0.32, 0.39, 0.49)
      });
    }

    const pdfBytes = await pdfDoc.save();
    const pdfBuffer = new Uint8Array(pdfBytes);
    const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
    const finalName = options.fileName.endsWith('.pdf')
      ? options.fileName
      : `${options.fileName}.pdf`;

    return {
      blob,
      fileName: finalName,
      pageCount: totalPages
    };
  } finally {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
}

/**
 * Render the RTL Arabic HTML report inside an isolated off-screen iframe,
 * measure atomic DOM block bounds, rasterize with html2canvas at 2x DPI,
 * paginate cleanly onto A4 PDF pages via pdf-lib with ZERO sliced text,
 * and return a genuine downloadable PDF Blob.
 */
export async function generateReportsPdfBlob(
  options: PdfReportExportOptions
): Promise<GeneratedPdfResult> {
  if (options.reports.length === 0) {
    throw new Error('لا توجد تقارير متاحة للتصدير في الفترة المحددة.');
  }

  const html = buildReportsPrintableHtml(options);
  const defaultName =
    options.fileName ||
    `${sanitizeFileName(options.title)}_${sanitizeFileName(options.periodLabel)}.pdf`;

  return renderHtmlDocumentsToPdfBlob([html], {
    title: options.title,
    fileName: defaultName,
    landscape: false
  });
}

// =============================================================================
// EXCEL LOGS ANALYTICS PDF EXPORTERS (ALL PROJECTS / WORKBOOK / SINGLE SHEET)
// =============================================================================

function buildSharedLandscapePdfCss(brandHex600: string, brandHex700: string, brandHex800: string): string {
  return `
    * { box-sizing: border-box; margin: 0; padding: 0; letter-spacing: 0 !important; }
    body {
      font-family: Tahoma, Arial, 'Segoe UI', sans-serif;
      background: #ffffff;
      color: #0f172a;
      direction: rtl;
      width: 1123px;
      padding: 18px 24px 24px;
      line-height: 1.55;
      font-size: 11.5px;
      word-spacing: 1px;
    }
    .ltr-inline {
      direction: ltr;
      unicode-bidi: isolate;
      display: inline-block;
      font-family: Consolas, 'Courier New', monospace;
    }
    .ltr-code {
      direction: ltr;
      unicode-bidi: isolate;
      display: inline;
      font-family: Tahoma, Arial, sans-serif;
      font-weight: 700;
    }
    .brand-accent-bar {
      height: 5px;
      border-radius: 4px;
      background: ${brandHex700};
      margin-bottom: 10px;
    }
    .brand-lockup-table {
      border-collapse: collapse;
      margin-bottom: 4px;
    }
    .brand-lockup-table td {
      padding: 0 !important;
      vertical-align: middle !important;
    }
    .brand-logo-box {
      display: inline-block;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 7px;
      padding: 4px 10px;
      margin-left: 10px;
    }
    .header-table {
      width: 100%;
      border-collapse: collapse;
      border-bottom: 2px solid ${brandHex800};
      margin-bottom: 12px;
    }
    .header-table > tbody > tr > td { padding-bottom: 10px; vertical-align: middle; }
    .brand-tag { font-size: 10.5px; font-weight: 700; color: ${brandHex700}; margin-bottom: 2px; }
    .doc-title { font-size: 17.5px; font-weight: 700; color: #0f172a; line-height: 1.4; margin-bottom: 2px; }
    .doc-subtitle { font-size: 11px; color: #334155; line-height: 1.5; }
    .meta-card {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-right: 3.5px solid ${brandHex600};
      border-radius: 8px;
      padding: 6px 12px 10px;
      font-size: 10.5px;
      color: #334155;
      line-height: 1.7;
      text-align: right;
    }
    .kpi-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 8px 0;
      margin: 0 -8px 12px;
      table-layout: fixed;
    }
    .kpi-cell {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-top: 3px solid ${brandHex600};
      border-radius: 8px;
      padding: 7px 12px 10px;
      vertical-align: top;
    }
    .kpi-label { font-size: 10px; font-weight: 700; color: #475569; margin-bottom: 3px; }
    .kpi-value { font-size: 18px; font-weight: 700; color: #0f172a; font-family: Consolas, 'Courier New', monospace; line-height: 1.25; }
    .kpi-sub { font-size: 9.5px; color: #64748b; margin-top: 2px; line-height: 1.4; }
    .status-bar-table {
      width: 100%;
      border-collapse: collapse;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      margin-bottom: 12px;
    }
    .status-bar-table > tbody > tr > td { padding: 6px 10px; vertical-align: middle; font-size: 10.5px; }
    .status-bar-label {
      width: 165px;
      font-weight: 700;
      color: #0f172a;
      white-space: nowrap;
      padding: 5px 12px 9px !important;
    }
    .status-chips-table { width: 100%; border-collapse: separate; border-spacing: 5px 0; }
    .status-chip-cell {
      border-radius: 6px;
      border: 1px solid #cbd5e1;
      font-size: 10px;
      font-weight: 700;
      line-height: 1.2;
      padding: 3px 8px 8px;
      text-align: center;
      white-space: nowrap;
      vertical-align: middle;
    }
    .section { margin-bottom: 12px; }
    .section-title {
      font-size: 12.5px;
      font-weight: 700;
      color: #0f172a;
      background: #f1f5f9;
      border-right: 4px solid ${brandHex600};
      padding: 3px 12px 9px;
      margin-bottom: 8px;
      border-radius: 4px;
      line-height: 1.3;
    }
    .continuation-bar {
      font-size: 11px;
      font-weight: 700;
      color: #334155;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-right: 4px solid ${brandHex600};
      padding: 4px 12px 9px;
      margin-bottom: 8px;
      border-radius: 6px;
    }
    .data-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      word-wrap: break-word;
      font-size: 10.5px;
      margin-bottom: 4px;
    }
    .data-table th {
      background: ${brandHex800};
      color: #ffffff;
      font-weight: 700;
      padding: 5px 7px 9px;
      border: 1px solid ${brandHex800};
      text-align: right;
      line-height: 1.3;
    }
    .data-table td {
      padding: 4px 7px 8px;
      border: 1px solid #cbd5e1;
      vertical-align: middle;
      line-height: 1.4;
    }
    .data-table tbody tr:nth-child(even) td { background: #f8fafc; }
    .submittal-code { font-size: 10px; font-weight: 700; color: #1e3a8a; word-break: break-all; }
    .status-chip {
      display: inline-block;
      padding: 2px 8px 7px;
      border-radius: 5px;
      border: 1px solid #cbd5e1;
      font-size: 9.5px;
      font-weight: 700;
      line-height: 1.2;
      vertical-align: middle;
      white-space: nowrap;
    }
    .rate-pill {
      display: inline-block;
      padding: 1px 7px 6px;
      border-radius: 5px;
      font-family: Consolas, 'Courier New', monospace;
      font-weight: 700;
      font-size: 10px;
      border: 1px solid #cbd5e1;
    }
    .note-box {
      padding: 6px 12px 10px;
      border-radius: 8px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      font-size: 10.5px;
      color: #1e3a8a;
      margin-bottom: 10px;
      line-height: 1.5;
    }
    .charts-grid-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 10px 0;
      margin: 0 -10px 12px;
      table-layout: fixed;
    }
    .charts-grid-table > tbody > tr > td {
      vertical-align: top;
    }
    .chart-card {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 11px 14px 12px;
    }
    .chart-card-header {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 8px;
    }
    .chart-card-title {
      font-size: 12px;
      font-weight: 700;
      color: #0f172a;
      text-align: right;
    }
    .chart-card-meta {
      font-size: 10px;
      font-weight: 700;
      color: #64748b;
      text-align: left;
      white-space: nowrap;
    }
    .donut-wrap {
      position: relative;
      width: 168px;
      height: 168px;
      margin: 4px auto 10px;
    }
    .donut-center {
      position: absolute;
      top: 0;
      left: 0;
      width: 168px;
      height: 168px;
      display: table;
      text-align: center;
    }
    .donut-center-inner {
      display: table-cell;
      vertical-align: middle;
    }
    .donut-pct {
      font-size: 22px;
      font-weight: 700;
      color: #0f172a;
      font-family: Consolas, 'Courier New', monospace;
      line-height: 1.15;
    }
    .donut-sub {
      font-size: 10px;
      font-weight: 700;
      color: #64748b;
      margin-top: 2px;
    }
    .donut-legend-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10px;
      margin-top: 4px;
    }
    .donut-legend-table td {
      padding: 3px 4px;
      vertical-align: middle;
    }
    .legend-dot {
      display: inline-block;
      width: 9px;
      height: 9px;
      border-radius: 2px;
      vertical-align: middle;
      margin-left: 5px;
    }
    .bar-legend-row {
      text-align: center;
      margin-top: 8px;
      padding-top: 6px;
      border-top: 1px solid #f1f5f9;
      font-size: 10px;
      color: #334155;
      font-weight: 700;
    }
    .bar-legend-item {
      display: inline-block;
      margin: 0 8px;
      white-space: nowrap;
    }
    @media print {
      @page { size: A4 landscape; margin: 10mm; }
      body { width: auto; padding: 0; }
      .data-table tr, .note-box, .charts-grid-table, .chart-card { page-break-inside: avoid; }
      .status-chip, .status-chip-cell, .rate-pill { padding: 3px 8px !important; }
      .section-title, .continuation-bar { padding: 5px 12px !important; }
      .data-table th, .data-table td { padding: 6px 7px !important; }
    }
  `;
}

interface PdfDonutSegment {
  label: string;
  count: number;
  color: string;
}

function polarToCartesian(cx: number, cy: number, radius: number, angleInDegrees: number): { x: number; y: number } {
  const angleInRadians = ((angleInDegrees - 90) * Math.PI) / 180.0;
  return {
    x: cx + radius * Math.cos(angleInRadians),
    y: cy + radius * Math.sin(angleInRadians)
  };
}

function describeDonutArcPath(
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  startAngle: number,
  endAngle: number
): string {
  const outerStart = polarToCartesian(cx, cy, outerRadius, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerRadius, endAngle);
  const innerEnd = polarToCartesian(cx, cy, innerRadius, endAngle);
  const innerStart = polarToCartesian(cx, cy, innerRadius, startAngle);
  const largeArcFlag = endAngle - startAngle > 180 ? 1 : 0;

  return [
    `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArcFlag} 1 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
    `L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 0 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
    'Z'
  ].join(' ');
}

function buildDonutChartCardHtml(options: {
  title: string;
  totalCount: number;
  approvalRate: number;
  segments: PdfDonutSegment[];
}): string {
  const { title, totalCount, approvalRate, segments } = options;
  const nonZero = segments.filter((s) => s.count > 0);
  const sum = nonZero.reduce((acc, s) => acc + s.count, 0);

  let svgInner = '';
  if (sum === 0) {
    svgInner = `<circle cx="84" cy="84" r="61" fill="none" stroke="#e2e8f0" stroke-width="26" />`;
  } else if (nonZero.length === 1) {
    svgInner = `<circle cx="84" cy="84" r="61" fill="none" stroke="${nonZero[0].color}" stroke-width="26" />`;
  } else {
    let currentAngle = 0;
    const paths: string[] = [];
    for (const seg of nonZero) {
      const sweep = (seg.count / sum) * 360;
      const clampedSweep = Math.min(359.5, Math.max(1.2, sweep));
      const d = describeDonutArcPath(84, 84, 74, 48, currentAngle, currentAngle + clampedSweep);
      paths.push(`<path d="${d}" fill="${seg.color}" stroke="#ffffff" stroke-width="2" />`);
      currentAngle += sweep;
    }
    svgInner = paths.join('');
  }

  // Pair segments into 2-column legend rows matching the dashboard layout
  const legendRows: string[] = [];
  for (let i = 0; i < segments.length; i += 2) {
    const first = segments[i];
    const second = segments[i + 1];
    const renderCell = (seg?: PdfDonutSegment) => {
      if (!seg) return '<td></td>';
      const pct = sum > 0 ? Math.round((seg.count / sum) * 100) : 0;
      return `
        <td style="width:50%;">
          <table style="width:100%; border-collapse:collapse;">
            <tr>
              <td style="text-align:right; color:#334155; font-weight:700; white-space:nowrap;">
                <span class="legend-dot" style="background:${seg.color};"></span>${escapeHtml(seg.label)}
              </td>
              <td style="text-align:left; white-space:nowrap; font-family:Consolas,'Courier New',monospace;">
                <strong style="color:#0f172a;">${seg.count}</strong>
                <span style="color:#64748b; font-size:9px;">(${pct}%)</span>
              </td>
            </tr>
          </table>
        </td>
      `;
    };
    legendRows.push(`<tr>${renderCell(first)}${renderCell(second)}</tr>`);
  }

  return `
    <div class="chart-card">
      <table class="chart-card-header">
        <tr>
          <td class="chart-card-title">${escapeHtml(title)}</td>
          <td class="chart-card-meta">${totalCount} بند</td>
        </tr>
      </table>
      <div class="donut-wrap">
        <svg xmlns="http://www.w3.org/2000/svg" width="168" height="168" viewBox="0 0 168 168" style="display:block;">
          ${svgInner}
        </svg>
        <div class="donut-center">
          <div class="donut-center-inner">
            <div class="donut-pct">${approvalRate}%</div>
            <div class="donut-sub">نسبة الاعتماد</div>
          </div>
        </div>
      </div>
      <table class="donut-legend-table">
        <tbody>${legendRows.join('')}</tbody>
      </table>
    </div>
  `;
}

interface PdfStackedBarItem {
  label: string;
  approved: number;
  pending: number;
  rejected: number;
  other: number;
}

function computeNiceAxisMax(rawMax: number): number {
  if (rawMax <= 4) return 4;
  if (rawMax <= 10) return 10;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const normalized = rawMax / magnitude;
  let niceNorm = 10;
  if (normalized <= 1.2) niceNorm = 1.2;
  else if (normalized <= 1.5) niceNorm = 1.6;
  else if (normalized <= 2) niceNorm = 2;
  else if (normalized <= 2.5) niceNorm = 2.8;
  else if (normalized <= 3) niceNorm = 3.2;
  else if (normalized <= 4) niceNorm = 4;
  else if (normalized <= 5) niceNorm = 5;
  else if (normalized <= 6) niceNorm = 6;
  else if (normalized <= 8) niceNorm = 8;
  return Math.ceil((niceNorm * magnitude) / 4) * 4;
}

function buildStackedBarChartCardHtml(options: {
  title: string;
  subtitle?: string;
  items: PdfStackedBarItem[];
}): string {
  const { title, subtitle } = options;
  const nonEmpty = options.items.filter(
    (item) => item.approved + item.pending + item.rejected + item.other > 0
  );
  // Keep up to 26 bars in original order so all sheets (e.g. 22 sheets) match the dashboard chart
  const displayItems =
    nonEmpty.length <= 26
      ? nonEmpty
      : [...nonEmpty]
          .sort(
            (a, b) =>
              b.approved + b.pending + b.rejected + b.other -
              (a.approved + a.pending + a.rejected + a.other)
          )
          .slice(0, 26);

  if (displayItems.length === 0) {
    return `
      <div class="chart-card">
        <table class="chart-card-header">
          <tr>
            <td class="chart-card-title">${escapeHtml(title)}</td>
          </tr>
        </table>
        <div style="text-align:center; padding:60px 10px; color:#64748b; font-size:11px;">لا توجد بيانات كافية لعرض الرسم البياني.</div>
      </div>
    `;
  }

  const maxTotal = Math.max(
    1,
    ...displayItems.map((i) => i.approved + i.pending + i.rejected + i.other)
  );
  const axisMax = computeNiceAxisMax(maxTotal);
  const PLOT_HEIGHT = 176;
  const ticks = [axisMax, Math.round(axisMax * 0.75), Math.round(axisMax * 0.5), Math.round(axisMax * 0.25), 0];
  const barCount = displayItems.length;
  const barWidthPx =
    barCount <= 6 ? 34 : barCount <= 10 ? 24 : barCount <= 14 ? 18 : barCount <= 20 ? 14 : 11;
  const labelFontSize =
    barCount <= 8 ? '9.5px' : barCount <= 13 ? '8.5px' : barCount <= 18 ? '7.5px' : '6.8px';
  const maxLabelChars = barCount <= 8 ? 14 : barCount <= 13 ? 10 : 8;
  const showTopTotals = barCount <= 14;

  const barsHtml = displayItems
    .map((item) => {
      const total = item.approved + item.pending + item.rejected + item.other;
      const toPx = (v: number) => (v > 0 ? Math.max(2, Math.round((v / axisMax) * (PLOT_HEIGHT - 14))) : 0);
      let hApp = toPx(item.approved);
      let hPen = toPx(item.pending);
      let hRej = toPx(item.rejected);
      let hOth = toPx(item.other);
      const sumH = hApp + hPen + hRej + hOth;
      const maxBarPx = PLOT_HEIGHT - 14;
      if (sumH > maxBarPx) {
        const ratio = maxBarPx / sumH;
        hApp = Math.floor(hApp * ratio);
        hPen = Math.floor(hPen * ratio);
        hRej = Math.floor(hRej * ratio);
        hOth = Math.floor(hOth * ratio);
      }

      return `
        <td style="vertical-align:bottom; text-align:center; padding:0 2px; height:${PLOT_HEIGHT}px;">
          ${showTopTotals ? `<div style="font-size:8.5px; font-weight:700; color:#475569; font-family:Consolas,'Courier New',monospace; line-height:1.1; margin-bottom:2px;">${total}</div>` : ''}
          <div style="width:${barWidthPx}px; margin:0 auto;">
            ${hOth > 0 ? `<div style="height:${hOth}px; background:#64748b; border-radius:2px 2px 0 0;"></div>` : ''}
            ${hRej > 0 ? `<div style="height:${hRej}px; background:#dc2626;${hOth === 0 ? ' border-radius:2px 2px 0 0;' : ''}"></div>` : ''}
            ${hPen > 0 ? `<div style="height:${hPen}px; background:#7c3aed;${hOth === 0 && hRej === 0 ? ' border-radius:2px 2px 0 0;' : ''}"></div>` : ''}
            ${hApp > 0 ? `<div style="height:${hApp}px; background:#16a34a;${hOth === 0 && hRej === 0 && hPen === 0 ? ' border-radius:2px 2px 0 0;' : ''}"></div>` : ''}
          </div>
        </td>
      `;
    })
    .join('');

  const labelsHtml = displayItems
    .map((item) => {
      const clean = item.label.trim();
      const shortLabel = clean.length > maxLabelChars ? clean.slice(0, maxLabelChars - 1) + '…' : clean;
      return `<td style="text-align:center; vertical-align:top; padding:4px 1px 0; font-size:${labelFontSize}; font-weight:700; color:#475569; line-height:1.2; word-break:break-word;">${escapeHtml(shortLabel)}</td>`;
    })
    .join('');

  return `
    <div class="chart-card">
      <table class="chart-card-header">
        <tr>
          <td class="chart-card-title">${escapeHtml(title)}</td>
          ${subtitle ? `<td class="chart-card-meta">${escapeHtml(subtitle)}</td>` : ''}
        </tr>
      </table>

      <div style="direction:ltr; width:100%;">
        <table style="width:100%; border-collapse:collapse; table-layout:fixed;">
          <tr>
            <td style="width:36px; vertical-align:top; padding-right:4px;">
              <div style="position:relative; height:${PLOT_HEIGHT}px;">
                ${ticks
                  .map((t, i) => {
                    const topPct = i * 25;
                    return `<div style="position:absolute; right:2px; top:${topPct}%; margin-top:${i === 0 ? '0px' : i === 4 ? '-10px' : '-6px'}; font-size:9px; font-family:Consolas,'Courier New',monospace; color:#64748b; font-weight:700;">${t}</div>`;
                  })
                  .join('')}
              </div>
            </td>
            <td style="vertical-align:top;">
              <div style="position:relative; height:${PLOT_HEIGHT}px; border-left:1px solid #cbd5e1; border-bottom:1px solid #94a3b8;">
                <div style="position:absolute; left:0; right:0; top:0%; border-top:1px dashed #e2e8f0;"></div>
                <div style="position:absolute; left:0; right:0; top:25%; border-top:1px dashed #e2e8f0;"></div>
                <div style="position:absolute; left:0; right:0; top:50%; border-top:1px dashed #e2e8f0;"></div>
                <div style="position:absolute; left:0; right:0; top:75%; border-top:1px dashed #e2e8f0;"></div>
                <table style="position:relative; z-index:2; width:100%; height:${PLOT_HEIGHT}px; border-collapse:collapse; table-layout:fixed;">
                  <tr>${barsHtml}</tr>
                </table>
              </div>
              <table style="width:100%; border-collapse:collapse; table-layout:fixed;">
                <tr>${labelsHtml}</tr>
              </table>
            </td>
          </tr>
        </table>
      </div>

      <div class="bar-legend-row">
        <span class="bar-legend-item"><span class="legend-dot" style="background:#16a34a;"></span>معتمد (A/B)</span>
        <span class="bar-legend-item"><span class="legend-dot" style="background:#7c3aed;"></span>تحت المراجعة (W)</span>
        <span class="bar-legend-item"><span class="legend-dot" style="background:#dc2626;"></span>تعديل/مرفوض (C/D)</span>
        <span class="bar-legend-item"><span class="legend-dot" style="background:#64748b;"></span>أخرى</span>
      </div>
    </div>
  `;
}

function getRateBadgeStyle(rate: number): string {
  if (rate >= 80) return 'background:#dcfce7;color:#166534;border-color:#86efac;';
  if (rate >= 50) return 'background:#ede9fe;color:#5b21b6;border-color:#c4b5fd;';
  return 'background:#fee2e2;color:#991b1b;border-color:#fca5a5;';
}

function getLogStatusChipStyle(code: SubmittalStatusCode | 'OTHER', raw?: string): {
  bg: string;
  fg: string;
  border: string;
  label: string;
} {
  if (code !== 'OTHER') {
    const c = getSubmittalStatusColors(code);
    return { bg: c.bg, fg: c.fg, border: c.border, label: `${code} - ${c.shortAr}` };
  }
  const cleanRaw = (raw || '').trim();
  return {
    bg: '#f1f5f9',
    fg: '#334155',
    border: '#cbd5e1',
    label: cleanRaw ? (cleanRaw.length > 22 ? cleanRaw.slice(0, 21) + '…' : cleanRaw) : '—'
  };
}

export interface ExcelLogsAllProjectsPdfItem {
  projectName: string;
  projectCode: string;
  filesCount: number;
  sheetsCount: number;
  totalRows: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  otherCount: number;
  approvalRate: number;
  latestFileName?: string;
}

export interface ExcelLogsAllProjectsPdfOptions {
  periodLabel: string;
  items: ExcelLogsAllProjectsPdfItem[];
  totals: {
    projectsCount: number;
    projectsWithLogs: number;
    filesCount: number;
    sheetsCount: number;
    totalRows: number;
    approvedCount: number;
    pendingCount: number;
    rejectedCount: number;
  };
  fileName?: string;
}

export function buildExcelLogsAllProjectsPrintableHtml(
  options: ExcelLogsAllProjectsPdfOptions
): string {
  const brand = generateBrandPalette(dataService.getBrandColor());
  const generatedAt = formatGeneratedTimestamp();
  const overallRate =
    options.totals.totalRows > 0
      ? Math.round((options.totals.approvedCount / options.totals.totalRows) * 100)
      : 0;

  const activeItems = options.items.filter((i) => i.filesCount > 0 || i.totalRows > 0);
  const rowsToShow = activeItems.length > 0 ? activeItems : options.items;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>تقرير تحليل شيتات اللوج — جميع المشاريع</title>
  <style>${buildSharedLandscapePdfCss(brand['600'], brand['700'], brand['800'])}</style>
</head>
<body>
  <div class="brand-accent-bar" data-pdf-block="true"></div>
  <table class="header-table" data-pdf-block="true">
    <tr>
      <td style="width:68%; padding-left:14px;">
        <table class="brand-lockup-table">
          <tr>
            <td>${renderBrandLogoHtml(32)}</td>
            <td>
              <div class="brand-tag">شركة الماسة للمقاولات والتصميم &nbsp;·&nbsp; إدارة مراقبة الوثائق <span class="ltr-inline">(DC)</span></div>
              <div class="doc-title">تقرير تحليل شيتات اللوج — ملخص جميع المشاريع</div>
            </td>
          </tr>
        </table>
        <div class="doc-subtitle">موقف الاعتماد التراكمي بناءً على أحدث مراجعة (<span class="ltr-code">Latest REV</span>) لكل مستند بشكل مستقل</div>
      </td>
      <td style="width:32%;">
        <div class="meta-card">
          <div><strong>الفترة:</strong> ${escapeHtml(options.periodLabel || 'كافة الفترات')}</div>
          <div><strong>المواقع المغطاة:</strong> ${options.totals.projectsWithLogs} من ${options.totals.projectsCount} مشروع</div>
          <div><strong>تاريخ الاستخراج:</strong> <span class="ltr-inline">${escapeHtml(generatedAt)}</span></div>
        </div>
      </td>
    </tr>
  </table>

  <table class="kpi-table" data-pdf-block="true">
    <tr>
      <td class="kpi-cell">
        <div class="kpi-label">المشاريع والملفات</div>
        <div class="kpi-value">${options.totals.filesCount}</div>
        <div class="kpi-sub">${options.totals.projectsWithLogs} مشروع · ${options.totals.sheetsCount} ورقة داخلية</div>
      </td>
      <td class="kpi-cell">
        <div class="kpi-label">إجمالي البنود (آخر REV)</div>
        <div class="kpi-value">${options.totals.totalRows}</div>
        <div class="kpi-sub">سيريال فريد بدون تكرار مراجعات</div>
      </td>
      <td class="kpi-cell" style="background:#f0fdf4; border-color:#bbf7d0;">
        <div class="kpi-label" style="color:#047857;">المعتمد (A / B)</div>
        <div class="kpi-value" style="color:#047857;">${options.totals.approvedCount} <span style="font-size:12px;">(${overallRate}%)</span></div>
        <div class="kpi-sub" style="color:#065f46;">نسبة الاعتماد الإجمالية</div>
      </td>
      <td class="kpi-cell" style="background:#f5f3ff; border-color:#ddd6fe;">
        <div class="kpi-label" style="color:#6d28d9;">تحت المراجعة (W)</div>
        <div class="kpi-value" style="color:#6d28d9;">${options.totals.pendingCount}</div>
        <div class="kpi-sub" style="color:#5b21b6;">بانتظار رد الاستشاري</div>
      </td>
      <td class="kpi-cell" style="background:#fff1f2; border-color:#fecdd3;">
        <div class="kpi-label" style="color:#be123c;">تعديل / مرفوض (C / D)</div>
        <div class="kpi-value" style="color:#be123c;">${options.totals.rejectedCount}</div>
        <div class="kpi-sub" style="color:#9f1239;">بحسب آخر مراجعة لكل سيريال</div>
      </td>
    </tr>
  </table>

  <table class="charts-grid-table" data-pdf-block="true">
    <tr>
      <td style="width:38%;">
        ${buildDonutChartCardHtml({
          title: 'توزيع حالات التقديمات الإجمالي',
          totalCount: options.totals.totalRows,
          approvalRate: overallRate,
          segments: [
            { label: 'معتمد (A/B)', count: options.totals.approvedCount, color: '#16a34a' },
            { label: 'مراجعة (W)', count: options.totals.pendingCount, color: '#7c3aed' },
            { label: 'مرفوض (C/D)', count: options.totals.rejectedCount, color: '#dc2626' },
            {
              label: 'أخرى',
              count: Math.max(
                0,
                options.totals.totalRows -
                  options.totals.approvedCount -
                  options.totals.pendingCount -
                  options.totals.rejectedCount
              ),
              color: '#64748b'
            }
          ]
        })}
      </td>
      <td style="width:62%;">
        ${buildStackedBarChartCardHtml({
          title: 'توزيع عدد التقديمات ومواقفها حسب المشروع',
          subtitle: `${rowsToShow.length} مشروع`,
          items: rowsToShow.map((item) => ({
            label: item.projectCode || item.projectName,
            approved: item.approvedCount,
            pending: item.pendingCount,
            rejected: item.rejectedCount,
            other: item.otherCount
          }))
        })}
      </td>
    </tr>
  </table>

  <div class="section">
    <div class="section-title" data-pdf-keep-next="true">مقارنة موقف شيتات اللوج حسب المشروع (${rowsToShow.length} مشروع)</div>
    <table class="data-table">
      <thead>
        <tr data-pdf-block="true">
          <th style="width:4%; text-align:center;">م</th>
          <th style="width:26%;">المشروع / الموقع</th>
          <th style="width:18%;">آخر ملف لوج</th>
          <th style="width:7%; text-align:center;">الأوراق</th>
          <th style="width:9%; text-align:center;">البنود</th>
          <th style="width:9%; text-align:center;">معتمد (A/B)</th>
          <th style="width:9%; text-align:center;">مراجعة (W)</th>
          <th style="width:9%; text-align:center;">مرفوض (C/D)</th>
          <th style="width:9%; text-align:center;">الاعتماد</th>
        </tr>
      </thead>
      <tbody>
        ${rowsToShow
          .map(
            (item, idx) => `
          <tr data-pdf-block="true">
            <td style="text-align:center; color:#64748b; font-weight:700;">${idx + 1}</td>
            <td>
              <div style="font-weight:700; color:#0f172a;">${escapeHtml(item.projectName)}</div>
              ${item.projectCode ? `<div class="ltr-inline" style="font-size:9.5px; color:#64748b;">${escapeHtml(item.projectCode)}</div>` : ''}
            </td>
            <td style="font-size:9.5px; color:#475569; word-break:break-word;">${escapeHtml(item.latestFileName || '—')}</td>
            <td style="text-align:center; font-weight:700;">${item.sheetsCount}</td>
            <td style="text-align:center; font-weight:700; color:#0f172a;">${item.totalRows}</td>
            <td style="text-align:center; font-weight:700; color:#047857;">${item.approvedCount}</td>
            <td style="text-align:center; font-weight:700; color:#6d28d9;">${item.pendingCount}</td>
            <td style="text-align:center; font-weight:700; color:#be123c;">${item.rejectedCount}</td>
            <td style="text-align:center;">
              <span class="rate-pill" style="${getRateBadgeStyle(item.approvalRate)}">${item.approvalRate}%</span>
            </td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  </div>
</body>
</html>`;
}

export async function generateExcelLogsAllProjectsPdfBlob(
  options: ExcelLogsAllProjectsPdfOptions
): Promise<GeneratedPdfResult> {
  if (options.items.length === 0) {
    throw new Error('لا توجد بيانات مشاريع متاحة للتصدير.');
  }
  const html = buildExcelLogsAllProjectsPrintableHtml(options);
  const fileName =
    options.fileName ||
    `تقرير_شيتات_اللوج_جميع_المشاريع_${new Date().toISOString().slice(0, 10)}.pdf`;
  return renderHtmlDocumentsToPdfBlob([html], {
    title: 'تقرير تحليل شيتات اللوج — جميع المشاريع',
    fileName: sanitizeFileName(fileName),
    landscape: true
  });
}

export interface ExcelLogsWorkbookPdfOptions {
  projectName: string;
  projectCode?: string;
  fileName: string;
  periodLabel?: string;
  totals: WorkbookTotals;
  sheets: SheetAnalytics[];
  timelineBuckets?: DateTimelineBucket[];
  outputFileName?: string;
}

export function buildExcelLogsWorkbookPrintableHtml(
  options: ExcelLogsWorkbookPdfOptions
): string {
  const brand = generateBrandPalette(dataService.getBrandColor());
  const generatedAt = formatGeneratedTimestamp();
  const { totals, sheets, timelineBuckets = [] } = options;

  const timelineSectionHtml =
    timelineBuckets.length > 0
      ? `
      <div class="section">
        <div class="section-title" data-pdf-keep-next="true">التوزيع الزمني للبنود حسب الفترات (${timelineBuckets.length} فترة)</div>
        <div style="margin-bottom:10px;" data-pdf-block="true">
          ${buildStackedBarChartCardHtml({
            title: 'مقارنة التقديمات ومواقفها عبر الفترات الزمنية',
            subtitle: `${timelineBuckets.length} فترة`,
            items: timelineBuckets.map((b) => ({
              label: b.label,
              approved: b.approved,
              pending: b.pending,
              rejected: b.rejected,
              other: b.other
            }))
          })}
        </div>
        <table class="data-table">
          <thead>
            <tr data-pdf-block="true">
              <th style="width:28%;">الفترة</th>
              <th style="width:12%; text-align:center;">إجمالي البنود</th>
              <th style="width:15%; text-align:center;">معتمد (A/B)</th>
              <th style="width:15%; text-align:center;">تحت المراجعة (W)</th>
              <th style="width:15%; text-align:center;">مرفوض (C/D)</th>
              <th style="width:15%; text-align:center;">نسبة الاعتماد</th>
            </tr>
          </thead>
          <tbody>
            ${timelineBuckets
              .map(
                (b) => `
              <tr data-pdf-block="true">
                <td style="font-weight:700; color:#0f172a;">${escapeHtml(b.label)}</td>
                <td style="text-align:center; font-weight:700;">${b.total}</td>
                <td style="text-align:center; font-weight:700; color:#047857;">${b.approved}</td>
                <td style="text-align:center; font-weight:700; color:#6d28d9;">${b.pending}</td>
                <td style="text-align:center; font-weight:700; color:#be123c;">${b.rejected}</td>
                <td style="text-align:center;"><span class="rate-pill" style="${getRateBadgeStyle(b.approvalRate)}">${b.approvalRate}%</span></td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `
      : '';

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>التحليل الشامل لشيت اللوج — ${escapeHtml(options.projectName)}</title>
  <style>${buildSharedLandscapePdfCss(brand['600'], brand['700'], brand['800'])}</style>
</head>
<body>
  <div class="brand-accent-bar" data-pdf-block="true"></div>
  <table class="header-table" data-pdf-block="true">
    <tr>
      <td style="width:65%; padding-left:14px;">
        <table class="brand-lockup-table">
          <tr>
            <td>${renderBrandLogoHtml(32)}</td>
            <td>
              <div class="brand-tag">شركة الماسة للمقاولات والتصميم &nbsp;·&nbsp; إدارة مراقبة الوثائق <span class="ltr-inline">(DC)</span></div>
              <div class="doc-title">تقرير التحليل الشامل لشيت اللوج</div>
            </td>
          </tr>
        </table>
        <div class="doc-subtitle">
          المشروع: <strong>${escapeHtml(options.projectName)}</strong>
          ${options.projectCode ? `<span class="ltr-inline" style="margin-right:6px; color:#64748b;">(${escapeHtml(options.projectCode)})</span>` : ''}
          &nbsp;·&nbsp; الملف: <span class="ltr-inline">${escapeHtml(options.fileName)}</span>
        </div>
      </td>
      <td style="width:35%;">
        <div class="meta-card">
          <div><strong>الفترة:</strong> ${escapeHtml(options.periodLabel || 'كافة الفترات')}</div>
          <div><strong>الأوراق الداخلية:</strong> ${totals.sheetsCount} ورقة</div>
          <div><strong>تاريخ الاستخراج:</strong> <span class="ltr-inline">${escapeHtml(generatedAt)}</span></div>
        </div>
      </td>
    </tr>
  </table>

  <table class="kpi-table" data-pdf-block="true">
    <tr>
      <td class="kpi-cell">
        <div class="kpi-label">الأوراق الداخلية بالملف</div>
        <div class="kpi-value">${totals.sheetsCount}</div>
        <div class="kpi-sub">${totals.nonEmptySheetsCount} ورقة بها بيانات</div>
      </td>
      <td class="kpi-cell">
        <div class="kpi-label">إجمالي البنود (آخر REV)</div>
        <div class="kpi-value">${totals.totalRows}</div>
        <div class="kpi-sub">${
          totals.totalSupersededRevisions > 0
            ? `من ${totals.totalRawRows} صف · مستبعد ${totals.totalSupersededRevisions} مراجعة قديمة`
            : `${totals.totalUniqueCodes} كود فريد · ${totals.totalRevisions} مراجعة`
        }</div>
      </td>
      <td class="kpi-cell" style="background:#f0fdf4; border-color:#bbf7d0;">
        <div class="kpi-label" style="color:#047857;">معتمد (A / B)</div>
        <div class="kpi-value" style="color:#047857;">${totals.approvedCount} <span style="font-size:12px;">(${totals.approvalRate}%)</span></div>
        <div class="kpi-sub" style="color:#065f46;">A: ${totals.statusCounts.A} · B: ${totals.statusCounts.B}</div>
      </td>
      <td class="kpi-cell" style="background:#f5f3ff; border-color:#ddd6fe;">
        <div class="kpi-label" style="color:#6d28d9;">تحت المراجعة (W)</div>
        <div class="kpi-value" style="color:#6d28d9;">${totals.pendingCount}</div>
        <div class="kpi-sub" style="color:#5b21b6;">بانتظار رد الاستشاري</div>
      </td>
      <td class="kpi-cell" style="background:#fff1f2; border-color:#fecdd3;">
        <div class="kpi-label" style="color:#be123c;">إعادة تقديم / مرفوض (C / D)</div>
        <div class="kpi-value" style="color:#be123c;">${totals.rejectedCount}</div>
        <div class="kpi-sub" style="color:#9f1239;">C: ${totals.statusCounts.C} · D: ${totals.statusCounts.D}</div>
      </td>
    </tr>
  </table>

  <table class="charts-grid-table" data-pdf-block="true">
    <tr>
      <td style="width:39%;">
        ${buildDonutChartCardHtml({
          title: 'توزيع حالات التقديمات (Submittals)',
          totalCount: totals.totalRows,
          approvalRate: totals.approvalRate,
          segments: [
            { label: 'معتمد (A)', count: totals.statusCounts.A, color: '#16a34a' },
            { label: 'بملاحظات (B)', count: totals.statusCounts.B, color: '#0d9488' },
            { label: 'مراجعة (W)', count: totals.statusCounts.W, color: '#7c3aed' },
            { label: 'إعادة تقديم (C)', count: totals.statusCounts.C, color: '#ea580c' },
            { label: 'مرفوض (D)', count: totals.statusCounts.D, color: '#dc2626' },
            { label: 'معلق (H)', count: totals.statusCounts.H, color: '#7c3aed' },
            { label: 'أخرى', count: totals.statusCounts.OTHER, color: '#64748b' }
          ]
        })}
      </td>
      <td style="width:61%;">
        ${buildStackedBarChartCardHtml({
          title: 'توزيع عدد التقديمات ومواقفها حسب الأوراق',
          subtitle: `${sheets.length} ورقة`,
          items: sheets.map((s) => ({
            label: s.sheetName,
            approved: s.approvedCount,
            pending: s.pendingCount,
            rejected: s.rejectedCount,
            other: s.statusCounts.H + s.statusCounts.OTHER
          }))
        })}
      </td>
    </tr>
  </table>

  <div class="section">
    <div class="section-title" data-pdf-keep-next="true">ملخص جميع الأوراق الداخلية (${sheets.length} ورقة)</div>
    <table class="data-table">
      <thead>
        <tr data-pdf-block="true">
          <th style="width:4%; text-align:center;">م</th>
          <th style="width:14%;">اسم الورقة</th>
          <th style="width:6%; text-align:center;">البنود</th>
          <th style="width:16%; text-align:center;">آخر كود</th>
          <th style="width:16%; text-align:center;">الكود المقترح</th>
          <th style="width:5%; text-align:center;">A</th>
          <th style="width:5%; text-align:center;">B</th>
          <th style="width:5%; text-align:center;">W</th>
          <th style="width:5%; text-align:center;">C</th>
          <th style="width:5%; text-align:center;">D</th>
          <th style="width:5%; text-align:center;">H</th>
          <th style="width:6%; text-align:center;">الاعتماد</th>
          <th style="width:8%; text-align:center;">آخر تاريخ</th>
        </tr>
      </thead>
      <tbody>
        ${sheets
          .map(
            (s, idx) => `
          <tr data-pdf-block="true">
            <td style="text-align:center; color:#64748b; font-weight:700;">${idx + 1}</td>
            <td style="font-weight:700; color:#0f172a;">${escapeHtml(s.sheetName)}</td>
            <td style="text-align:center; font-weight:700;">${s.totalRows}</td>
            <td style="text-align:center;"><span class="submittal-code ltr-inline">${escapeHtml(s.lastCode || '—')}</span></td>
            <td style="text-align:center;"><span class="submittal-code ltr-inline" style="color:#0369a1;">${escapeHtml(s.nextSuggestedCode || '—')}</span></td>
            <td style="text-align:center; color:#166534; font-weight:700;">${s.statusCounts.A}</td>
            <td style="text-align:center; color:#115e59; font-weight:700;">${s.statusCounts.B}</td>
            <td style="text-align:center; color:#5b21b6; font-weight:700;">${s.statusCounts.W}</td>
            <td style="text-align:center; color:#9f1239; font-weight:700;">${s.statusCounts.C}</td>
            <td style="text-align:center; color:#991b1b; font-weight:700;">${s.statusCounts.D}</td>
            <td style="text-align:center; color:#6b21a8; font-weight:700;">${s.statusCounts.H}</td>
            <td style="text-align:center;"><span class="rate-pill" style="${getRateBadgeStyle(s.approvalRate)}">${s.approvalRate}%</span></td>
            <td style="text-align:center;"><span class="ltr-inline" style="font-size:9.5px; color:#475569;">${escapeHtml(s.latestSubmissionDate || s.latestReplyDate || '—')}</span></td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  </div>

  ${timelineSectionHtml}
</body>
</html>`;
}

export async function generateExcelLogsWorkbookPdfBlob(
  options: ExcelLogsWorkbookPdfOptions
): Promise<GeneratedPdfResult> {
  if (options.sheets.length === 0) {
    throw new Error('لا توجد أوراق تحليلية للتصدير.');
  }
  const html = buildExcelLogsWorkbookPrintableHtml(options);
  const baseName = options.fileName.replace(/\.[^/.]+$/, '');
  const outName =
    options.outputFileName ||
    `تحليل_شيت_اللوج_${baseName}_${new Date().toISOString().slice(0, 10)}.pdf`;
  return renderHtmlDocumentsToPdfBlob([html], {
    title: `التحليل الشامل لشيت اللوج — ${options.projectName}`,
    fileName: sanitizeFileName(outName),
    landscape: true
  });
}

export interface ExcelLogsSheetPdfOptions {
  projectName: string;
  projectCode?: string;
  fileName: string;
  sheet: SheetAnalytics;
  serialSummary?: SerialRevisionSummary | null;
  rows: ExtractedLogRow[];
  includeRowsTable?: boolean;
  singleDocument?: boolean;
  filterSummary?: string;
  outputFileName?: string;
}

function buildSheetRowsTableChunkHtml(
  rows: ExtractedLogRow[],
  startIndex: number,
  hasDiscipline: boolean,
  hasDate: boolean
): string {
  const descWidth = hasDiscipline && hasDate ? '34%' : hasDiscipline || hasDate ? '43%' : '52%';
  return `
    <table class="data-table">
      <thead>
        <tr data-pdf-block="true">
          <th style="width:4%; text-align:center;">م</th>
          <th style="width:20%; text-align:center;">رقم التقديم / الكود</th>
          <th style="width:6%; text-align:center;">REV</th>
          <th style="width:${descWidth};">وصف البند</th>
          ${hasDiscipline ? '<th style="width:11%; text-align:center;">التخصص</th>' : ''}
          ${hasDate ? '<th style="width:10%; text-align:center;">التاريخ</th>' : ''}
          <th style="width:15%; text-align:center;">الموقف</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((row, localIdx) => {
            const chip = getLogStatusChipStyle(row.statusCode, row.statusRaw);
            const dateStr = row.submissionDate || row.replyDate || '—';
            const descText = row.description || row.remarks || '—';
            return `
              <tr data-pdf-block="true">
                <td style="text-align:center; color:#64748b; font-weight:700;">${startIndex + localIdx + 1}</td>
                <td style="text-align:center;"><span class="submittal-code ltr-inline">${escapeHtml(row.submittalNumber || row.baseCode || '—')}</span></td>
                <td style="text-align:center; font-family:Consolas,'Courier New',monospace; font-weight:700; color:#334155;">${escapeHtml(row.rev || '00')}</td>
                <td style="font-weight:600; color:#0f172a; line-height:1.45;">${escapeHtml(descText)}</td>
                ${hasDiscipline ? `<td style="text-align:center; color:#334155;">${escapeHtml(row.discipline || '—')}</td>` : ''}
                ${hasDate ? `<td style="text-align:center;"><span class="ltr-inline" style="font-size:9.5px; color:#475569;">${escapeHtml(dateStr)}</span></td>` : ''}
                <td style="text-align:center;">
                  <span class="status-chip" style="background:${chip.bg};color:${chip.fg};border-color:${chip.border};">${escapeHtml(chip.label)}</span>
                </td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;
}

export function buildExcelLogsSheetPrintableHtmlChunks(
  options: ExcelLogsSheetPdfOptions
): string[] {
  const brand = generateBrandPalette(dataService.getBrandColor());
  const css = buildSharedLandscapePdfCss(brand['600'], brand['700'], brand['800']);
  const generatedAt = formatGeneratedTimestamp();
  const { sheet, serialSummary, rows, includeRowsTable = true, filterSummary } = options;

  const statusCounts = serialSummary?.statusCounts ?? sheet.statusCounts;
  const totalUnique = serialSummary?.uniqueSerialsCount ?? sheet.totalRows;
  const approvedCount = serialSummary?.approvedCount ?? sheet.approvedCount;
  const rejectedCount = serialSummary?.rejectedCount ?? sheet.rejectedCount;
  const approvalRate = serialSummary?.approvalRate ?? sheet.approvalRate;
  const supersededCount = serialSummary?.supersededCount ?? sheet.supersededCount;
  const supersededRejected = serialSummary?.supersededRejectedCount ?? 0;

  const hasDiscipline = rows.some((r) => Boolean(r.discipline?.trim()));
  const hasDate = rows.some((r) => Boolean(r.submissionDate?.trim() || r.replyDate?.trim()));

  const disciplinesHtml =
    sheet.disciplines.length > 1
      ? `
      <div class="section">
        <div class="section-title" data-pdf-keep-next="true">توزيع البنود حسب التخصص (${sheet.disciplines.length})</div>
        <table class="data-table">
          <thead>
            <tr data-pdf-block="true">
              <th style="width:40%;">التخصص</th>
              <th style="width:15%; text-align:center;">الإجمالي</th>
              <th style="width:15%; text-align:center;">معتمد (A/B)</th>
              <th style="width:15%; text-align:center;">مراجعة (W)</th>
              <th style="width:15%; text-align:center;">مرفوض (C/D)</th>
            </tr>
          </thead>
          <tbody>
            ${sheet.disciplines
              .slice(0, 12)
              .map(
                (d) => `
              <tr data-pdf-block="true">
                <td style="font-weight:700; color:#0f172a;">${escapeHtml(d.name)}</td>
                <td style="text-align:center; font-weight:700;">${d.count}</td>
                <td style="text-align:center; font-weight:700; color:#047857;">${d.approved}</td>
                <td style="text-align:center; font-weight:700; color:#6d28d9;">${d.pending}</td>
                <td style="text-align:center; font-weight:700; color:#be123c;">${d.rejected}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `
      : '';

  const headerAndSummaryBody = `
    <div class="brand-accent-bar" data-pdf-block="true"></div>
    <table class="header-table" data-pdf-block="true">
      <tr>
        <td style="width:65%; padding-left:14px;">
          <table class="brand-lockup-table">
            <tr>
              <td>${renderBrandLogoHtml(32)}</td>
              <td>
                <div class="brand-tag">شركة الماسة للمقاولات والتصميم &nbsp;·&nbsp; إدارة مراقبة الوثائق <span class="ltr-inline">(DC)</span></div>
                <div class="doc-title">تقرير تحليل ورقة اللوج — ${escapeHtml(sheet.sheetName)}</div>
              </td>
            </tr>
          </table>
          <div class="doc-subtitle">
            المشروع: <strong>${escapeHtml(options.projectName)}</strong>
            ${options.projectCode ? `<span class="ltr-inline" style="margin-right:6px; color:#64748b;">(${escapeHtml(options.projectCode)})</span>` : ''}
            &nbsp;·&nbsp; الملف: <span class="ltr-inline">${escapeHtml(options.fileName)}</span>
          </div>
        </td>
        <td style="width:35%;">
          <div class="meta-card">
            <div><strong>الورقة:</strong> ${escapeHtml(sheet.sheetName)}</div>
            <div><strong>البنود المصدّرة:</strong> ${rows.length} بند</div>
            <div><strong>تاريخ الاستخراج:</strong> <span class="ltr-inline">${escapeHtml(generatedAt)}</span></div>
          </div>
        </td>
      </tr>
    </table>

    ${
      filterSummary
        ? `<div class="note-box" data-pdf-block="true"><strong>نطاق الفلترة المطبق:</strong> ${escapeHtml(filterSummary)}</div>`
        : ''
    }

    <table class="kpi-table" data-pdf-block="true">
      <tr>
        <td class="kpi-cell">
          <div class="kpi-label">آخر كود في «${escapeHtml(sheet.sheetName)}»</div>
          <div class="kpi-value" style="font-size:13.5px; color:#1e3a8a;">${escapeHtml(sheet.lastCode || '—')}</div>
          <div class="kpi-sub">آخر تاريخ: <span class="ltr-inline">${escapeHtml(sheet.latestSubmissionDate || sheet.latestReplyDate || '—')}</span></div>
        </td>
        <td class="kpi-cell">
          <div class="kpi-label">الكود التالي المقترح</div>
          <div class="kpi-value" style="font-size:13.5px; color:#0369a1;">${escapeHtml(sheet.nextSuggestedCode || '—')}</div>
          <div class="kpi-sub">تسلسل تلقائي مقترح</div>
        </td>
        <td class="kpi-cell">
          <div class="kpi-label">العدد في التحليل (آخر REV فقط)</div>
          <div class="kpi-value">${totalUnique}</div>
          <div class="kpi-sub">${
            supersededCount > 0
              ? `من ${sheet.totalRawRows} صف · مستبعد ${supersededCount} مراجعة قديمة`
              : `${totalUnique} كود فريد`
          }</div>
        </td>
        <td class="kpi-cell">
          <div class="kpi-label">موقف الاعتماد</div>
          <div class="kpi-value" style="color:#047857;">${approvalRate}%</div>
          <div class="kpi-sub">معتمد: ${approvedCount} · مرفوض (C/D): ${rejectedCount}${
            supersededRejected > 0 ? ` · مستبعد ${supersededRejected} مرفوض سابق` : ''
          }</div>
        </td>
      </tr>
    </table>

    <table class="charts-grid-table" data-pdf-block="true">
      <tr>
        <td style="width:40%;">
          ${buildDonutChartCardHtml({
            title: `توزيع حالات الورقة (${sheet.sheetName})`,
            totalCount: totalUnique,
            approvalRate,
            segments: [
              { label: 'معتمد (A)', count: statusCounts.A, color: '#16a34a' },
              { label: 'بملاحظات (B)', count: statusCounts.B, color: '#0d9488' },
              { label: 'مراجعة (W)', count: statusCounts.W, color: '#7c3aed' },
              { label: 'إعادة تقديم (C)', count: statusCounts.C, color: '#ea580c' },
              { label: 'مرفوض (D)', count: statusCounts.D, color: '#dc2626' },
              { label: 'معلق (H)', count: statusCounts.H, color: '#7c3aed' },
              { label: 'أخرى', count: statusCounts.OTHER, color: '#64748b' }
            ]
          })}
        </td>
        <td style="width:60%;">
          ${
            sheet.disciplines.length > 1
              ? buildStackedBarChartCardHtml({
                  title: 'توزيع البنود ومواقفها حسب التخصص',
                  subtitle: `${sheet.disciplines.length} تخصص`,
                  items: sheet.disciplines.slice(0, 14).map((d) => ({
                    label: d.name,
                    approved: d.approved,
                    pending: d.pending,
                    rejected: d.rejected,
                    other: Math.max(0, d.count - d.approved - d.pending - d.rejected)
                  }))
                })
              : buildStackedBarChartCardHtml({
                  title: 'تفصيل مواقف الاعتماد في الورقة',
                  subtitle: `${totalUnique} بند`,
                  items: [
                    { label: 'معتمد (A)', approved: statusCounts.A, pending: 0, rejected: 0, other: 0 },
                    { label: 'بملاحظات (B)', approved: statusCounts.B, pending: 0, rejected: 0, other: 0 },
                    { label: 'مراجعة (W)', approved: 0, pending: statusCounts.W, rejected: 0, other: 0 },
                    { label: 'إعادة تقديم (C)', approved: 0, pending: 0, rejected: statusCounts.C, other: 0 },
                    { label: 'مرفوض (D)', approved: 0, pending: 0, rejected: statusCounts.D, other: 0 },
                    { label: 'معلق (H)', approved: 0, pending: 0, rejected: 0, other: statusCounts.H },
                    { label: 'أخرى', approved: 0, pending: 0, rejected: 0, other: statusCounts.OTHER }
                  ]
                })
          }
        </td>
      </tr>
    </table>

    ${disciplinesHtml}
  `;

  const wrapHtml = (bodyContent: string) => `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>تقرير ورقة ${escapeHtml(sheet.sheetName)} — ${escapeHtml(options.projectName)}</title>
  <style>${css}</style>
</head>
<body>${bodyContent}</body>
</html>`;

  if (!includeRowsTable || rows.length === 0) {
    return [wrapHtml(headerAndSummaryBody)];
  }

  if (options.singleDocument) {
    return [
      wrapHtml(`
        ${headerAndSummaryBody}
        <div class="section">
          <div class="section-title" data-pdf-keep-next="true">جدول بنود الورقة (${rows.length} بند)</div>
          ${buildSheetRowsTableChunkHtml(rows, 0, hasDiscipline, hasDate)}
        </div>
      `)
    ];
  }

  // Chunk table rows so large sheets (e.g. 300–1000 rows) never overflow html2canvas height limits
  const FIRST_CHUNK_SIZE = 32;
  const NEXT_CHUNK_SIZE = 44;
  const chunks: string[] = [];

  const firstRows = rows.slice(0, FIRST_CHUNK_SIZE);
  chunks.push(
    wrapHtml(`
      ${headerAndSummaryBody}
      <div class="section">
        <div class="section-title" data-pdf-keep-next="true">جدول بنود الورقة (${rows.length} بند)</div>
        ${buildSheetRowsTableChunkHtml(firstRows, 0, hasDiscipline, hasDate)}
      </div>
    `)
  );

  for (let offset = FIRST_CHUNK_SIZE; offset < rows.length; offset += NEXT_CHUNK_SIZE) {
    const slice = rows.slice(offset, offset + NEXT_CHUNK_SIZE);
    const fromNum = offset + 1;
    const toNum = offset + slice.length;
    chunks.push(
      wrapHtml(`
        <div class="continuation-bar" data-pdf-block="true" data-pdf-keep-next="true">
          تابع جدول بنود ورقة «${escapeHtml(sheet.sheetName)}» — ${escapeHtml(options.projectName)} (البنود ${fromNum} إلى ${toNum} من ${rows.length})
        </div>
        ${buildSheetRowsTableChunkHtml(slice, offset, hasDiscipline, hasDate)}
      `)
    );
  }

  return chunks;
}

export async function generateExcelLogsSheetPdfBlob(
  options: ExcelLogsSheetPdfOptions
): Promise<GeneratedPdfResult> {
  const htmlChunks = buildExcelLogsSheetPrintableHtmlChunks(options);
  const outName =
    options.outputFileName ||
    `تقرير_${options.sheet.sheetName}_${options.projectName}_${new Date().toISOString().slice(0, 10)}.pdf`;
  return renderHtmlDocumentsToPdfBlob(htmlChunks, {
    title: `تقرير ورقة ${options.sheet.sheetName} — ${options.projectName}`,
    fileName: sanitizeFileName(outName),
    landscape: true
  });
}

// =============================================================================
// GENERIC TABULAR SECTION PDF EXPORTER (DASHBOARD, SUBMITTALS, WORKS, TASKS, ISSUES, PROJECTS, DELIVERABLES)
// =============================================================================

export type TabularPdfTone =
  | 'neutral'
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'indigo'
  | 'teal'
  | 'slate';

export interface TabularPdfKpi {
  label: string;
  value: string | number;
  subtext?: string;
  tone?: TabularPdfTone;
}

export interface TabularPdfMetaItem {
  label: string;
  value: string;
}

export interface TabularPdfColumn {
  header: string;
  width?: string;
  align?: 'right' | 'center' | 'left';
}

export interface TabularPdfCell {
  text: string;
  subtext?: string;
  badge?: {
    label: string;
    tone?: TabularPdfTone;
  };
  ltr?: boolean;
  mono?: boolean;
  bold?: boolean;
  tone?: TabularPdfTone;
}

export interface TabularPdfSection {
  title: string;
  columns: TabularPdfColumn[];
  rows: TabularPdfCell[][];
  emptyMessage?: string;
}

export interface TabularSectionPdfOptions {
  title: string;
  subtitle?: string;
  brandTag?: string;
  meta?: TabularPdfMetaItem[];
  kpis?: TabularPdfKpi[];
  note?: string;
  sections: TabularPdfSection[];
  fileName?: string;
  landscape?: boolean;
}

function getTabularToneStyles(tone: TabularPdfTone = 'neutral'): {
  bg: string;
  fg: string;
  border: string;
  sub: string;
} {
  switch (tone) {
    case 'blue':
      return { bg: '#eff6ff', fg: '#1d4ed8', border: '#bfdbfe', sub: '#1e40af' };
    case 'emerald':
      return { bg: '#f0fdf4', fg: '#047857', border: '#bbf7d0', sub: '#065f46' };
    case 'amber':
      return { bg: '#f5f3ff', fg: '#6d28d9', border: '#ddd6fe', sub: '#5b21b6' };
    case 'rose':
      return { bg: '#fff1f2', fg: '#be123c', border: '#fecdd3', sub: '#9f1239' };
    case 'indigo':
      return { bg: '#eef2ff', fg: '#4338ca', border: '#c7d2fe', sub: '#3730a3' };
    case 'teal':
      return { bg: '#f0fdfa', fg: '#0f766e', border: '#99f6e4', sub: '#115e59' };
    case 'slate':
      return { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1', sub: '#475569' };
    default:
      return { bg: '#f8fafc', fg: '#0f172a', border: '#e2e8f0', sub: '#475569' };
  }
}

function renderTabularCellHtml(cell: TabularPdfCell | undefined): string {
  if (!cell) return '<span style="color:#94a3b8;">—</span>';
  const toneStyle = cell.tone ? getTabularToneStyles(cell.tone) : null;
  const textStyleParts: string[] = [];
  if (cell.bold) textStyleParts.push('font-weight:700');
  if (toneStyle) textStyleParts.push(`color:${toneStyle.fg}`);
  if (cell.mono) textStyleParts.push("font-family:Consolas,'Courier New',monospace");
  const textStyle = textStyleParts.length > 0 ? ` style="${textStyleParts.join(';')}"` : '';

  const mainContent = cell.badge
    ? (() => {
        const b = getTabularToneStyles(cell.badge.tone || 'slate');
        return `<span class="status-chip" style="background:${b.bg};color:${b.fg};border-color:${b.border};">${escapeHtml(cell.badge.label)}</span>`;
      })()
    : cell.ltr
      ? `<span class="ltr-inline"${textStyle}>${escapeHtml(cell.text || '—')}</span>`
      : `<span${textStyle}>${escapeHtml(cell.text || '—')}</span>`;

  const extraText =
    cell.badge && cell.text
      ? `<div style="margin-top:3px;font-size:9.5px;color:#334155;${cell.bold ? 'font-weight:700;' : ''}">${escapeHtml(cell.text)}</div>`
      : '';

  const subHtml = cell.subtext
    ? `<div style="margin-top:2px;font-size:9.5px;color:#64748b;font-weight:400;line-height:1.4;">${escapeHtml(cell.subtext)}</div>`
    : '';

  return `${mainContent}${extraText}${subHtml}`;
}

function buildTabularTableChunkHtml(
  columns: TabularPdfColumn[],
  rows: TabularPdfCell[][],
  emptyMessage?: string
): string {
  if (rows.length === 0) {
    return `<div class="note-box" data-pdf-block="true">${escapeHtml(
      emptyMessage || 'لا توجد بيانات متاحة ضمن نطاق التصفية الحالي.'
    )}</div>`;
  }

  const headerCells = columns
    .map((col) => {
      const styleParts: string[] = [];
      if (col.width) styleParts.push(`width:${col.width}`);
      if (col.align) styleParts.push(`text-align:${col.align}`);
      const styleAttr = styleParts.length > 0 ? ` style="${styleParts.join(';')}"` : '';
      return `<th${styleAttr}>${escapeHtml(col.header)}</th>`;
    })
    .join('');

  const bodyRows = rows
    .map((row) => {
      const cells = columns
        .map((col, colIdx) => {
          const alignStyle = col.align ? ` style="text-align:${col.align};"` : '';
          return `<td${alignStyle}>${renderTabularCellHtml(row[colIdx])}</td>`;
        })
        .join('');
      return `<tr data-pdf-block="true">${cells}</tr>`;
    })
    .join('');

  return `
    <table class="data-table">
      <thead>
        <tr data-pdf-block="true">${headerCells}</tr>
      </thead>
      <tbody>${bodyRows}</tbody>
    </table>
  `;
}

export function buildTabularSectionPrintableHtmlChunks(
  options: TabularSectionPdfOptions
): string[] {
  const brand = generateBrandPalette(dataService.getBrandColor());
  const landscape = options.landscape !== false;
  const baseCss = buildSharedLandscapePdfCss(brand[600], brand[700], brand[800]);
  const orientationOverride = landscape
    ? ''
    : `
      body { width: 794px; padding: 18px 20px 24px; }
      @media print { @page { size: A4 portrait; margin: 10mm; } }
    `;
  const css = `${baseCss}\n${orientationOverride}`;

  const generatedAt = formatGeneratedTimestamp();
  const metaRows = [
    ...(options.meta || []),
    { label: 'تاريخ الاستخراج', value: generatedAt }
  ];

  const metaHtml = metaRows
    .map(
      (m) => `
      <div>
        <span class="meta-label">${escapeHtml(m.label)}:</span>
        <span class="meta-val">${escapeHtml(m.value)}</span>
      </div>`
    )
    .join('');

  const kpisHtml =
    options.kpis && options.kpis.length > 0
      ? `
    <table class="kpi-table" data-pdf-block="true">
      <tr>
        ${options.kpis
          .map((kpi) => {
            const t = getTabularToneStyles(kpi.tone || 'neutral');
            return `
            <td class="kpi-cell" style="background:${t.bg};border-color:${t.border};">
              <div class="kpi-label" style="color:${t.fg};">${escapeHtml(kpi.label)}</div>
              <div class="kpi-value" style="color:${t.fg};">${escapeHtml(kpi.value)}</div>
              ${kpi.subtext ? `<div class="kpi-sub" style="color:${t.sub};">${escapeHtml(kpi.subtext)}</div>` : ''}
            </td>`;
          })
          .join('')}
      </tr>
    </table>`
      : '';

  const noteHtml = options.note
    ? `<div class="note-box" data-pdf-block="true">${escapeHtml(options.note)}</div>`
    : '';

  const headerHtml = `
    <div class="brand-accent-bar" data-pdf-block="true"></div>
    <table class="header-table" data-pdf-block="true">
      <tr>
        <td style="width:65%; padding-left:14px;">
          <table class="brand-lockup-table">
            <tr>
              <td>${renderBrandLogoHtml(32)}</td>
              <td>
                <div class="brand-tag">${escapeHtml(
                  options.brandTag || 'شركة الماسة للمقاولات والتصميم · إدارة مراقبة الوثائق (DC)'
                )}</div>
                <div class="doc-title">${escapeHtml(options.title)}</div>
              </td>
            </tr>
          </table>
          ${options.subtitle ? `<div class="doc-subtitle">${escapeHtml(options.subtitle)}</div>` : ''}
        </td>
        <td style="width:35%;">
          <div class="meta-card">${metaHtml}</div>
        </td>
      </tr>
    </table>
    ${kpisHtml}
    ${noteHtml}
  `;

  const wrapHtml = (bodyContent: string) => `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(options.title)}</title>
  <style>${css}</style>
</head>
<body>${bodyContent}</body>
</html>`;

  const FIRST_CHUNK_SIZE = 32;
  const NEXT_CHUNK_SIZE = 44;
  const chunks: string[] = [];

  if (options.sections.length === 0) {
    return [wrapHtml(headerHtml)];
  }

  let firstChunkBody = headerHtml;
  let hasFlushedFirst = false;

  options.sections.forEach((section) => {
    const totalRows = section.rows.length;
    if (totalRows <= FIRST_CHUNK_SIZE && !hasFlushedFirst) {
      firstChunkBody += `
        <div class="section">
          <div class="section-title" data-pdf-keep-next="true">${escapeHtml(section.title)}</div>
          ${buildTabularTableChunkHtml(section.columns, section.rows, section.emptyMessage)}
        </div>
      `;
      return;
    }

    if (!hasFlushedFirst) {
      const firstSlice = section.rows.slice(0, FIRST_CHUNK_SIZE);
      firstChunkBody += `
        <div class="section">
          <div class="section-title" data-pdf-keep-next="true">${escapeHtml(section.title)}</div>
          ${buildTabularTableChunkHtml(section.columns, firstSlice, section.emptyMessage)}
        </div>
      `;
      chunks.push(wrapHtml(firstChunkBody));
      hasFlushedFirst = true;

      for (let offset = FIRST_CHUNK_SIZE; offset < totalRows; offset += NEXT_CHUNK_SIZE) {
        const slice = section.rows.slice(offset, offset + NEXT_CHUNK_SIZE);
        chunks.push(
          wrapHtml(`
            <div class="continuation-bar" data-pdf-block="true" data-pdf-keep-next="true">
              تابع: ${escapeHtml(section.title)} (${offset + 1} إلى ${offset + slice.length} من ${totalRows})
            </div>
            ${buildTabularTableChunkHtml(section.columns, slice, section.emptyMessage)}
          `)
        );
      }
      return;
    }

    if (totalRows === 0) {
      chunks.push(
        wrapHtml(`
          <div class="section">
            <div class="section-title" data-pdf-keep-next="true">${escapeHtml(section.title)}</div>
            ${buildTabularTableChunkHtml(section.columns, [], section.emptyMessage)}
          </div>
        `)
      );
      return;
    }

    for (let offset = 0; offset < totalRows; offset += NEXT_CHUNK_SIZE) {
      const slice = section.rows.slice(offset, offset + NEXT_CHUNK_SIZE);
      const headingHtml =
        offset === 0
          ? `<div class="section-title" data-pdf-keep-next="true">${escapeHtml(section.title)}</div>`
          : `<div class="continuation-bar" data-pdf-block="true" data-pdf-keep-next="true">تابع: ${escapeHtml(
              section.title
            )} (${offset + 1} إلى ${offset + slice.length} من ${totalRows})</div>`;
      chunks.push(
        wrapHtml(`
          <div class="section">
            ${headingHtml}
            ${buildTabularTableChunkHtml(section.columns, slice, section.emptyMessage)}
          </div>
        `)
      );
    }
  });

  if (!hasFlushedFirst) {
    chunks.push(wrapHtml(firstChunkBody));
  }

  return chunks;
}

export async function generateTabularSectionPdfBlob(
  options: TabularSectionPdfOptions
): Promise<GeneratedPdfResult> {
  const htmlChunks = buildTabularSectionPrintableHtmlChunks(options);
  const outName =
    options.fileName ||
    `${sanitizeFileName(options.title)}_${new Date().toISOString().slice(0, 10)}.pdf`;
  return renderHtmlDocumentsToPdfBlob(htmlChunks, {
    title: options.title,
    fileName: sanitizeFileName(outName.endsWith('.pdf') ? outName : `${outName}.pdf`),
    landscape: options.landscape !== false
  });
}

export function triggerPdfDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Share a generated PDF using the Web Share API when supported, falling back to direct download.
 */
export async function shareOrDownloadPdf(
  blob: Blob,
  fileName: string,
  shareTitle: string
): Promise<'shared' | 'downloaded'> {
  try {
    const file = new File([blob], fileName, { type: 'application/pdf' });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({
        title: shareTitle,
        text: shareTitle,
        files: [file]
      });
      return 'shared';
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'shared';
    }
  }

  triggerPdfDownload(blob, fileName);
  return 'downloaded';
}

/**
 * Trigger direct print / browser Save-as-PDF for any self-contained HTML via a hidden same-origin iframe (avoids window.open)
 */
export function printHtmlViaHiddenIframe(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!iframeDoc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  iframeDoc.open();
  iframeDoc.write(html);
  iframeDoc.close();

  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 2000);
    }
  }, 300);
}

/**
 * Trigger direct print / browser Save-as-PDF via a hidden same-origin iframe (avoids window.open)
 */
export function printReportsViaHiddenIframe(options: PdfReportExportOptions): void {
  printHtmlViaHiddenIframe(buildReportsPrintableHtml(options));
}
