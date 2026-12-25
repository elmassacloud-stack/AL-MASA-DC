import { Project, ProjectReviewExecutionStatus, ReportAttachment } from '../types';

export interface ExportableReviewRow {
  category: string;
  itemName: string;
  executionStatus: ProjectReviewExecutionStatus;
  currentStatus: string;
  actionRequired: string;
  startDate: string;
  endDate: string;
  reportAttachment?: ReportAttachment;
}

export interface ExportableReviewGroup {
  category: string;
  rows: ExportableReviewRow[];
}

export const EXECUTION_STATUS_LABELS: Record<ProjectReviewExecutionStatus, string> = {
  not_started: 'لم يبدأ',
  in_progress: 'جاري',
  under_review: 'انتظار المراجعة',
  completed: 'مكتمل'
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Exports «سجل متابعة البنود والموقف التنفيذي» to Excel (.xlsx) preserving the official
 * vertically-merged المشروع and النوع cells with RTL sheet orientation.
 */
export async function exportProjectReviewsToExcel(
  project: Project,
  groups: ExportableReviewGroup[]
): Promise<void> {
  const XLSX = await import('xlsx');

  const titleRow = ['سجل متابعة البنود والموقف التنفيذي'];
  const headerRow = [
    'المشروع',
    'النوع',
    'البند',
    'الحالة التنفيذية',
    'الموقف الحالي',
    'الإجراء',
    'تاريخ البداية',
    'تاريخ الانتهاء',
    'التقرير'
  ];

  const bodyRows: string[][] = [];
  const merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } }
  ];

  let currentRowIdx = 2; // 0 = title, 1 = headers
  const firstBodyRow = currentRowIdx;

  groups.forEach((group) => {
    const groupStartRow = currentRowIdx;
    group.rows.forEach((row, idx) => {
      bodyRows.push([
        currentRowIdx === firstBodyRow ? project.name : '',
        idx === 0 ? group.category : '',
        row.itemName,
        EXECUTION_STATUS_LABELS[row.executionStatus] || 'لم يبدأ',
        row.currentStatus || '',
        row.actionRequired || '',
        row.startDate || '',
        row.endDate || '',
        row.reportAttachment ? row.reportAttachment.name : ''
      ]);
      currentRowIdx += 1;
    });
    if (group.rows.length > 1) {
      merges.push({
        s: { r: groupStartRow, c: 1 },
        e: { r: currentRowIdx - 1, c: 1 }
      });
    }
  });

  if (bodyRows.length > 1) {
    merges.push({
      s: { r: firstBodyRow, c: 0 },
      e: { r: firstBodyRow + bodyRows.length - 1, c: 0 }
    });
  }

  const ws = XLSX.utils.aoa_to_sheet([titleRow, headerRow, ...bodyRows]);
  ws['!merges'] = merges;
  ws['!cols'] = [
    { wch: 24 },
    { wch: 22 },
    { wch: 24 },
    { wch: 16 },
    { wch: 36 },
    { wch: 36 },
    { wch: 14 },
    { wch: 14 },
    { wch: 28 }
  ];
  ws['!views'] = [{ rightToLeft: true }];

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'المراجعة والتقارير');

  const dateSlug = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `المراجعة_والتقارير_${project.code || 'dorrat'}_${dateSlug}.xlsx`);
}

/**
 * Generates an executive Arabic RTL print / Save-as-PDF report using an isolated hidden iframe
 * (never calls window.open so it works reliably inside sandboxed iframes).
 */
export function printExecutiveProjectReviewsReport(
  project: Project,
  groups: ExportableReviewGroup[],
  summary: {
    total: number;
    completed: number;
    completionPercent: number;
    underReview: number;
    attached: number;
  }
): void {
  const todayFormatted = new Date().toLocaleDateString('ar-EG', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  const statusColorMap: Record<ProjectReviewExecutionStatus, { bg: string; color: string }> = {
    not_started: { bg: '#f1f5f9', color: '#475569' },
    in_progress: { bg: '#dbeafe', color: '#1d4ed8' },
    under_review: { bg: '#fef3c7', color: '#b45309' },
    completed: { bg: '#d1fae5', color: '#047857' }
  };

  const totalRows = groups.reduce((s, g) => s + g.rows.length, 0);
  let renderedProj = false;

  const tableBodyHtml = groups
    .map((group) =>
      group.rows
        .map((row, idx) => {
          const projCell = !renderedProj
            ? `<td rowspan="${totalRows}" class="proj-cell">${escapeHtml(project.name)}${
                project.code ? `<div class="code-tag">${escapeHtml(project.code)}</div>` : ''
              }</td>`
            : '';
          if (!renderedProj) renderedProj = true;

          const catCell =
            idx === 0
              ? `<td rowspan="${group.rows.length}" class="cat-cell">${escapeHtml(group.category)}</td>`
              : '';

          const stStyle = statusColorMap[row.executionStatus] || statusColorMap.not_started;
          const stLabel = EXECUTION_STATUS_LABELS[row.executionStatus] || 'لم يبدأ';

          return `<tr>
            ${projCell}
            ${catCell}
            <td class="item-cell">${escapeHtml(row.itemName)}</td>
            <td class="status-cell">
              <span class="status-tag" style="background:${stStyle.bg};color:${stStyle.color};">${escapeHtml(stLabel)}</span>
            </td>
            <td class="text-cell">${row.currentStatus ? escapeHtml(row.currentStatus).replace(/\n/g, '<br/>') : '—'}</td>
            <td class="text-cell">${row.actionRequired ? escapeHtml(row.actionRequired).replace(/\n/g, '<br/>') : '—'}</td>
            <td class="date-cell">${row.startDate ? escapeHtml(row.startDate) : '—'}</td>
            <td class="date-cell">${row.endDate ? escapeHtml(row.endDate) : '—'}</td>
            <td class="att-cell">${row.reportAttachment ? escapeHtml(row.reportAttachment.name) : '—'}</td>
          </tr>`;
        })
        .join('')
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>تقرير المراجعة والتقارير — ${escapeHtml(project.name)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 0;
      font-size: 11px;
      line-height: 1.5;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 2px solid #1e3a8a;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .header h1 {
      margin: 0;
      font-size: 18px;
      color: #1e3a8a;
    }
    .header p {
      margin: 3px 0 0;
      color: #475569;
      font-size: 11.5px;
      font-weight: 600;
    }
    .meta {
      text-align: left;
      color: #475569;
      font-size: 10.5px;
    }
    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi-box {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 12px;
      background: #f8fafc;
    }
    .kpi-label { font-size: 10px; color: #64748b; font-weight: 700; }
    .kpi-value { font-size: 16px; font-weight: 800; color: #0f172a; margin-top: 2px; }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    th {
      background: #1e3a8a;
      color: #ffffff;
      font-weight: 700;
      padding: 7px 6px;
      border: 1px solid #1e3a8a;
      text-align: center;
      font-size: 10.5px;
    }
    td {
      border: 1px solid #cbd5e1;
      padding: 6px;
      vertical-align: middle;
      word-wrap: break-word;
    }
    .proj-cell {
      text-align: center;
      font-weight: 800;
      background: #f8fafc;
      font-size: 12px;
    }
    .code-tag {
      font-family: monospace;
      font-size: 9.5px;
      color: #1d4ed8;
      margin-top: 4px;
    }
    .cat-cell {
      text-align: center;
      font-weight: 800;
      background: #f1f5f9;
    }
    .item-cell {
      text-align: center;
      font-weight: 700;
    }
    .status-cell {
      text-align: center;
    }
    .status-tag {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 9.5px;
      font-weight: 700;
    }
    .text-cell {
      text-align: right;
    }
    .date-cell {
      text-align: center;
      font-family: monospace;
      direction: ltr;
      font-size: 10px;
    }
    .att-cell {
      text-align: center;
      font-size: 9.5px;
      color: #334155;
    }
    .footer {
      margin-top: 12px;
      display: flex;
      justify-content: space-between;
      font-size: 9.5px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>سجل متابعة البنود والموقف التنفيذي</h1>
      <p>${escapeHtml(project.name)}${project.code ? ` (${escapeHtml(project.code)})` : ''} — إدارة مراقبة الوثائق (DC)</p>
    </div>
    <div class="meta">
      <div>تاريخ الطباعة: ${escapeHtml(todayFormatted)}</div>
      <div>نسبة الإنجاز الإجمالية: <strong>${summary.completionPercent}%</strong></div>
    </div>
  </div>

  <div class="kpi-strip">
    <div class="kpi-box">
      <div class="kpi-label">إجمالي البنود</div>
      <div class="kpi-value">${summary.total}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">البنود المكتملة</div>
      <div class="kpi-value">${summary.completed} (${summary.completionPercent}%)</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">انتظار المراجعة</div>
      <div class="kpi-value" style="color:${summary.underReview > 0 ? '#b45309' : '#047857'}">${summary.underReview}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">التقارير المرفقة</div>
      <div class="kpi-value">${summary.attached} / ${summary.total}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:11%">المشروع</th>
        <th style="width:10%">النوع</th>
        <th style="width:11%">البند</th>
        <th style="width:9%">الحالة</th>
        <th style="width:20%">الموقف الحالي</th>
        <th style="width:18%">الإجراء</th>
        <th style="width:7%">البداية</th>
        <th style="width:7%">الانتهاء</th>
        <th style="width:7%">التقرير</th>
      </tr>
    </thead>
    <tbody>
      ${tableBodyHtml}
    </tbody>
  </table>

  <div class="footer">
    <span>TieMAS · DC Department — منظومة متابعة المواقع والمراجعة والتقارير</span>
    <span>${escapeHtml(project.name)}</span>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentWindow?.document;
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
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, 1500);
    }
  }, 250);
}
