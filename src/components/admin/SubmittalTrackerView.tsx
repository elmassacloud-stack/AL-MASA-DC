import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  AlertTriangle,
  History,
  Clock,
  Layers,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Building,
  Calendar,
  Sparkles,
  FileDown,
  Loader2,
  X
} from 'lucide-react';
import { DailyReport, SubmittalStatusCode, Project } from '../../types';
import { StatusBadge } from '../common/StatusBadge';
import { DEFAULT_STALLED_DAYS_THRESHOLD, SUBMITTAL_STATUS_CONFIG } from '../../config';
import {
  generateTabularSectionPdfBlob,
  triggerPdfDownload,
  TabularPdfSection,
  TabularPdfTone
} from '../../utils/pdfReportExporter';

interface Props {
  reports: DailyReport[];
  projects?: Project[];
  stalledDaysThreshold?: number;
  onUpdateStalledDays?: (days: number) => void;
  selectedProjectId?: string;
  projectSelectionTick?: number;
}

interface SubmittalHistoryEntry {
  reportId: string;
  reportDate: string;
  projectId: string;
  projectName: string;
  senderName: string;
  sourceType: 'submitted' | 'received';
  itemDescription: string;
  submittalNumber: string;
  rev: number;
  status: SubmittalStatusCode;
}

interface GroupedSubmittal {
  key: string;
  submittalNumber: string;
  itemDescription: string;
  projectName: string;
  projectId: string;
  latestEntry: SubmittalHistoryEntry;
  history: SubmittalHistoryEntry[];
  isStalled: boolean;
  stalledDays: number;
}

export const SubmittalTrackerView: React.FC<Props> = ({
  reports,
  projects = [],
  stalledDaysThreshold = DEFAULT_STALLED_DAYS_THRESHOLD,
  onUpdateStalledDays,
  selectedProjectId,
  projectSelectionTick
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterProject, setFilterProject] = useState<string>(selectedProjectId || 'all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [thresholdDays, setThresholdDays] = useState<number>(stalledDaysThreshold);
  const [expandedSubmittals, setExpandedSubmittals] = useState<Set<string>>(new Set());

  useEffect(() => {
    setFilterProject(selectedProjectId || 'all');
  }, [selectedProjectId, projectSelectionTick]);

  // Aggregate all submittal entries across all reports
  const allSubmittals = useMemo(() => {
    const list: SubmittalHistoryEntry[] = [];

    reports.forEach((report) => {
      report.submittedWorks.forEach((item) => {
        if (item.submittalNumber.trim()) {
          list.push({
            reportId: report.id,
            reportDate: report.reportDate,
            projectId: report.projectId,
            projectName: report.projectName,
            senderName: report.senderName,
            sourceType: 'submitted',
            itemDescription: item.itemDescription,
            submittalNumber: item.submittalNumber.trim(),
            rev: item.rev,
            status: item.status
          });
        }
      });

      report.receivedWorks.forEach((item) => {
        if (item.submittalNumber.trim()) {
          list.push({
            reportId: report.id,
            reportDate: report.reportDate,
            projectId: report.projectId,
            projectName: report.projectName,
            senderName: report.senderName,
            sourceType: 'received',
            itemDescription: item.itemDescription,
            submittalNumber: item.submittalNumber.trim(),
            rev: item.rev,
            status: item.status
          });
        }
      });
    });

    return list;
  }, [reports]);

  // Group by project + submittal number so projects never collide
  const groupedSubmittals = useMemo(() => {
    const map = new Map<string, SubmittalHistoryEntry[]>();

    allSubmittals.forEach((entry) => {
      const normalizedNo = entry.submittalNumber.toUpperCase();
      const key = `${entry.projectId}::${normalizedNo}`;
      if (!map.has(key)) {
        map.set(key, []);
      }
      map.get(key)!.push(entry);
    });

    const now = new Date().getTime();
    const result: GroupedSubmittal[] = [];

    map.forEach((entries, groupKey) => {
      // Sort history descending by date and REV
      entries.sort((a, b) => {
        const dateDiff = new Date(b.reportDate).getTime() - new Date(a.reportDate).getTime();
        if (dateDiff !== 0) return dateDiff;
        return b.rev - a.rev;
      });

      const latest = entries[0];
      const latestDate = new Date(latest.reportDate).getTime();
      const elapsedDays = Math.floor((now - latestDate) / (1000 * 60 * 60 * 24));

      // Stalled if latest status is 'W' (under review) for more than thresholdDays
      const isStalled = latest.status === 'W' && elapsedDays >= thresholdDays;

      result.push({
        key: groupKey,
        submittalNumber: latest.submittalNumber.toUpperCase(),
        itemDescription: latest.itemDescription,
        projectName: latest.projectName,
        projectId: latest.projectId,
        latestEntry: latest,
        history: entries,
        isStalled,
        stalledDays: elapsedDays
      });
    });

    return result;
  }, [allSubmittals, thresholdDays]);

  // Unified projects list (all projects from props + any project referenced in reports) with live counts
  const projectOptions = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; code: string; count: number; stalledCount: number }
    >();

    projects.forEach((p) => {
      map.set(p.id, {
        id: p.id,
        name: p.name,
        code: p.code || '',
        count: 0,
        stalledCount: 0
      });
    });

    reports.forEach((r) => {
      if (r.projectId && !map.has(r.projectId)) {
        map.set(r.projectId, {
          id: r.projectId,
          name: r.projectName || r.projectId,
          code: '',
          count: 0,
          stalledCount: 0
        });
      }
    });

    groupedSubmittals.forEach((s) => {
      const existing = map.get(s.projectId);
      if (existing) {
        existing.count += 1;
        if (s.isStalled) existing.stalledCount += 1;
      } else {
        map.set(s.projectId, {
          id: s.projectId,
          name: s.projectName || s.projectId,
          code: '',
          count: 1,
          stalledCount: s.isStalled ? 1 : 0
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [projects, reports, groupedSubmittals]);

  // Project-scoped submittals (used for stalled alerts & quick codes)
  const projectScopedSubmittals = useMemo(() => {
    if (filterProject === 'all') return groupedSubmittals;
    return groupedSubmittals.filter((s) => s.projectId === filterProject);
  }, [groupedSubmittals, filterProject]);

  // Filtered by project, status, and search query
  const filteredSubmittals = useMemo(() => {
    return projectScopedSubmittals.filter((s) => {
      if (filterStatus === 'stalled' && !s.isStalled) return false;
      if (filterStatus !== 'all' && filterStatus !== 'stalled' && s.latestEntry.status !== filterStatus) {
        return false;
      }
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        s.submittalNumber.toLowerCase().includes(q) ||
        s.itemDescription.toLowerCase().includes(q) ||
        s.projectName.toLowerCase().includes(q)
      );
    });
  }, [projectScopedSubmittals, searchQuery, filterStatus]);

  // Stalled Submittals list (respects active project filter)
  const stalledSubmittals = useMemo(() => {
    return projectScopedSubmittals.filter((s) => s.isStalled);
  }, [projectScopedSubmittals]);

  const quickSampleCodes = useMemo(() => {
    return projectScopedSubmittals.slice(0, 3).map((s) => s.submittalNumber);
  }, [projectScopedSubmittals]);

  const hasActiveFilters =
    filterProject !== 'all' || filterStatus !== 'all' || searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    setFilterProject('all');
    setFilterStatus('all');
    setSearchQuery('');
  };

  const toggleExpand = (subNo: string) => {
    setExpandedSubmittals((prev) => {
      const next = new Set(prev);
      if (next.has(subNo)) {
        next.delete(subNo);
      } else {
        next.add(subNo);
      }
      return next;
    });
  };

  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  const handleThresholdChange = (newVal: number) => {
    const val = Math.max(1, newVal);
    setThresholdDays(val);
    if (onUpdateStalledDays) {
      onUpdateStalledDays(val);
    }
  };

  const getStatusTone = (code: SubmittalStatusCode): TabularPdfTone => {
    if (code === 'A') return 'emerald';
    if (code === 'B') return 'teal';
    if (code === 'W') return 'amber';
    if (code === 'H') return 'indigo';
    if (code === 'C' || code === 'D') return 'rose';
    return 'slate';
  };

  const handleExportPdf = async () => {
    if (filteredSubmittals.length === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const selectedProj = projectOptions.find((p) => p.id === filterProject);
      const approvedCount = filteredSubmittals.filter(
        (s) => s.latestEntry.status === 'A' || s.latestEntry.status === 'B'
      ).length;
      const waitingCount = filteredSubmittals.filter((s) => s.latestEntry.status === 'W').length;
      const rejectedCount = filteredSubmittals.filter(
        (s) => s.latestEntry.status === 'C' || s.latestEntry.status === 'D'
      ).length;
      const filteredStalled = filteredSubmittals.filter((s) => s.isStalled);

      const sections: TabularPdfSection[] = [];
      if (filteredStalled.length > 0) {
        sections.push({
          title: `تقديمات متعثرة قيد المراجعة (W) لأكثر من ${thresholdDays} أيام (${filteredStalled.length})`,
          columns: [
            { header: 'م', width: '5%', align: 'center' },
            { header: 'رقم التقديم', width: '24%', align: 'center' },
            { header: 'المشروع', width: '20%' },
            { header: 'وصف البند', width: '27%' },
            { header: 'REV', width: '7%', align: 'center' },
            { header: 'آخر تاريخ', width: '10%', align: 'center' },
            { header: 'التأخير', width: '7%', align: 'center' }
          ],
          rows: filteredStalled.map((sub, idx) => [
            { text: String(idx + 1), bold: true, tone: 'slate' },
            { text: sub.submittalNumber, ltr: true, mono: true, bold: true, tone: 'blue' },
            { text: sub.projectName, bold: true },
            { text: sub.itemDescription },
            { text: `R${sub.latestEntry.rev}`, ltr: true, mono: true, bold: true },
            { text: sub.latestEntry.reportDate, ltr: true, mono: true },
            { text: '', badge: { label: `${sub.stalledDays} يوم`, tone: 'amber' } }
          ])
        });
      }

      sections.push({
        title: `سجل التقديمات الهندسية (${filteredSubmittals.length} تقديم فريد)`,
        columns: [
          { header: 'م', width: '4%', align: 'center' },
          { header: 'رقم التقديم', width: '22%', align: 'center' },
          { header: 'المشروع', width: '17%' },
          { header: 'وصف البند', width: '25%' },
          { header: 'آخر REV', width: '7%', align: 'center' },
          { header: 'الموقف', width: '11%', align: 'center' },
          { header: 'آخر تاريخ', width: '9%', align: 'center' },
          { header: 'السجل', width: '5%', align: 'center' }
        ],
        rows: filteredSubmittals.map((sub, idx) => {
          const cfg = SUBMITTAL_STATUS_CONFIG[sub.latestEntry.status];
          const statusShort = cfg?.labelAr?.split('(')[0]?.trim() || sub.latestEntry.status;
          return [
            { text: String(idx + 1), bold: true, tone: 'slate' },
            { text: sub.submittalNumber, ltr: true, mono: true, bold: true },
            { text: sub.projectName, bold: true },
            {
              text: sub.itemDescription,
              subtext:
                sub.latestEntry.sourceType === 'submitted'
                  ? `أعمال مقدمة · ${sub.latestEntry.senderName}`
                  : `أعمال مستلمة · ${sub.latestEntry.senderName}`
            },
            { text: `REV ${sub.latestEntry.rev}`, ltr: true, mono: true, bold: true },
            {
              text: sub.isStalled ? `متعثر (${sub.stalledDays} يوم)` : '',
              badge: {
                label: `${statusShort} (${sub.latestEntry.status})`,
                tone: getStatusTone(sub.latestEntry.status)
              }
            },
            { text: sub.latestEntry.reportDate, ltr: true, mono: true },
            { text: String(sub.history.length), mono: true, bold: true }
          ];
        })
      });

      const result = await generateTabularSectionPdfBlob({
        title: 'تقرير متتبع التقديمات الهندسية (Submittal Tracker)',
        subtitle: 'حصر أرقام التقديمات، آخر مراجعة (REV)، المواقف الحالية، وتنبيهات التعثر قيد المراجعة',
        meta: [
          { label: 'نطاق المشروع', value: selectedProj ? selectedProj.name : 'كافة المشاريع' },
          ...(filterStatus !== 'all'
            ? [
                {
                  label: 'تصفية الموقف',
                  value:
                    filterStatus === 'stalled'
                      ? `متعثرة (> ${thresholdDays} أيام)`
                      : SUBMITTAL_STATUS_CONFIG[filterStatus as SubmittalStatusCode]?.labelAr || filterStatus
                }
              ]
            : []),
          { label: 'حد تعثر المراجعة', value: `${thresholdDays} أيام` },
          ...(searchQuery.trim() ? [{ label: 'بحث مخصص', value: searchQuery.trim() }] : [])
        ],
        kpis: [
          {
            label: 'إجمالي التقديمات الفريدة',
            value: filteredSubmittals.length,
            subtext: `من ${allSubmittals.length} حركة مسجلة`,
            tone: 'blue'
          },
          {
            label: 'معتمد (A / B)',
            value: approvedCount,
            subtext: `${Math.round((approvedCount / Math.max(1, filteredSubmittals.length)) * 100)}% نسبة الاعتماد`,
            tone: 'emerald'
          },
          {
            label: 'قيد المراجعة (W)',
            value: waitingCount,
            subtext: `منها ${filteredStalled.length} متعثرة`,
            tone: 'amber'
          },
          {
            label: 'إعادة تقديم / مرفوض (C / D)',
            value: rejectedCount,
            subtext: 'تتطلب إعادة تقديم أو تعديل',
            tone: 'rose'
          }
        ],
        sections,
        fileName: `متتبع_التقديمات_${selectedProj ? selectedProj.code || selectedProj.name : 'الكل'}_${new Date().toISOString().slice(0, 10)}.pdf`
      });

      triggerPdfDownload(result.blob, result.fileName);
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Header Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Search className="w-5 h-5 text-blue-600" />
            <span>متتبع التقديمات الهندسية الشامل (Submittal Tracker)</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 font-medium">
            تتبع دورة حياة أي تقديم، تاريخ مراجعاته (REV)، وتنبيهات التعثر قيد المراجعة (W)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Stalled days configuration slider / input */}
          <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
            <Clock className="w-4 h-4 text-amber-500 shrink-0" />
            <span className="font-bold text-slate-700 dark:text-slate-300">حد تعثر المراجعة:</span>
            <input
              type="number"
              min={1}
              max={60}
              value={thresholdDays}
              onChange={(e) => handleThresholdChange(parseInt(e.target.value) || 7)}
              className="w-14 px-2 py-1 bg-white dark:bg-slate-700 text-center font-bold font-mono rounded-lg border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white"
            />
            <span className="text-slate-700 dark:text-slate-300 font-medium">أيام</span>
          </div>

          <button
            type="button"
            disabled={filteredSubmittals.length === 0 || isExportingPdf}
            onClick={() => void handleExportPdf()}
            className="px-3.5 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
          >
            {isExportingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4" />
            )}
            <span>{isExportingPdf ? 'جاري التصدير...' : `تصدير PDF (${filteredSubmittals.length})`}</span>
          </button>
        </div>
      </div>

      {/* =========================================================================
          PROJECTS FILTER STRIP (ALL PROJECTS WITH SUBMITTAL COUNTS)
          ========================================================================= */}
      {projectOptions.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200">
              <Building className="w-4 h-4 text-blue-600 shrink-0" />
              <span>تصفية حسب المشروع ({projectOptions.length} مشروع)</span>
            </div>
            {filterProject !== 'all' && (
              <button
                type="button"
                onClick={() => setFilterProject('all')}
                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>عرض كافة المشاريع</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setFilterProject('all')}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-2 ${
                filterProject === 'all'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
              }`}
            >
              <span>كافة المشاريع</span>
              <span
                className={`px-1.5 py-0.5 rounded-md font-mono text-[11px] ${
                  filterProject === 'all'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {groupedSubmittals.length}
              </span>
            </button>

            {projectOptions.map((proj) => {
              const isSelected = filterProject === proj.id;
              return (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => setFilterProject(proj.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-2 ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                  }`}
                >
                  <span>{proj.name}</span>
                  {proj.code && (
                    <span
                      className={`font-mono text-[10px] ${
                        isSelected ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      ({proj.code})
                    </span>
                  )}
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-mono text-[11px] ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {proj.count}
                  </span>
                  {proj.stalledCount > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-extrabold ${
                        isSelected
                          ? 'bg-amber-300 text-amber-950'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                      }`}
                      title={`${proj.stalledCount} تقديم متعثر`}
                    >
                      {proj.stalledCount} متعثر
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* =========================================================================
          HIGHLIGHTED STALLED SUBMITTALS (W > N days)
          ========================================================================= */}
      {stalledSubmittals.length > 0 && (
        <div className="bg-amber-50/70 dark:bg-amber-950/40 rounded-2xl p-4 sm:p-5 border-2 border-amber-300 dark:border-amber-700 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center font-bold">
                <AlertTriangle className="w-5 h-5 animate-bounce" />
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base text-amber-900 dark:text-amber-200">
                  تقديمات متعثرة قيد المراجعة (W) لأكثر من {thresholdDays} أيام!
                </h3>
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  يوجد {stalledSubmittals.length} تقديم لم يصدر عليه رد من الاستشاري المشرف، يلزم المتابعة العاجلة
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {stalledSubmittals.map((sub) => (
              <div
                key={sub.key}
                className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-submittal font-mono font-bold text-sm text-blue-700 dark:text-blue-400">
                      {sub.submittalNumber}
                    </span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                      متعثر منذ {sub.stalledDays} يوم!
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {sub.itemDescription}
                  </p>
                  <p className="text-xs text-slate-700 dark:text-slate-300 mt-1 font-medium">
                    المشروع: {sub.projectName} • آخر تحديث: {sub.latestEntry.reportDate} (REV {sub.latestEntry.rev})
                  </p>
                </div>

                <div className="flex justify-end mt-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    onClick={() => {
                      setSearchQuery(sub.submittalNumber);
                      toggleExpand(sub.key);
                    }}
                    className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <span>عرض سجل التقديم بالكامل</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search, Project & Status Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          {projectOptions.length > 0 && (
            <select
              aria-label="تصفية التقديمات حسب المشروع"
              value={filterProject}
              onChange={(e) => setFilterProject(e.target.value)}
              className="h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white text-xs sm:text-sm font-bold md:w-60 cursor-pointer"
            >
              <option value="all">كافة المشاريع ({groupedSubmittals.length})</option>
              {projectOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.code ? `(${p.code})` : ''} — {p.count}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="تصفية حسب موقف الاعتماد"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white text-xs sm:text-sm font-bold md:w-48 cursor-pointer"
          >
            <option value="all">كافة المواقف</option>
            <option value="A">معتمد (A)</option>
            <option value="B">معتمد بملاحظات (B)</option>
            <option value="W">قيد المراجعة (W)</option>
            <option value="stalled">متعثرة فقط (&gt; {thresholdDays} أيام)</option>
            <option value="C">إعادة تقديم (C)</option>
            <option value="D">مرفوض (D)</option>
            <option value="H">معلق (H)</option>
          </select>

          <div className="relative flex-1">
            <input
              type="text"
              placeholder="ابحث برقم التقديم، كود المخطط، أو وصف البند..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-11 pr-10 pl-4 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none dark:text-white text-xs sm:text-sm font-submittal"
            />
            <Search className="w-5 h-5 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="h-11 px-3.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <X className="w-4 h-4" />
              <span>إعادة ضبط</span>
            </button>
          )}
        </div>

        {/* Dynamic quick-search sample codes from current project */}
        {quickSampleCodes.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap ml-1">
              بحث سريع:
            </span>
            {quickSampleCodes.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setSearchQuery(code)}
                className="px-2.5 py-1 rounded-lg text-xs font-mono bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800 whitespace-nowrap cursor-pointer hover:bg-blue-100"
              >
                {code}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Submittals List with History */}
      <div className="space-y-4">
        {filteredSubmittals.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-10 text-center border border-slate-200 dark:border-slate-800 space-y-2">
            <Search className="w-12 h-12 text-slate-400 mx-auto mb-2" />
            <p className="font-bold text-slate-700 dark:text-slate-300">
              {searchQuery.trim()
                ? `لم يتم العثور على أي تقديم مطابق لبحثك: "${searchQuery}"`
                : 'لا توجد تقديمات مسجلة تطابق معايير التصفية الحالية'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="mt-2 px-4 py-2 rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 text-xs font-bold hover:bg-blue-100 cursor-pointer"
              >
                عرض كافة التقديمات
              </button>
            )}
          </div>
        ) : (
          filteredSubmittals.map((sub) => {
            const isExpanded = expandedSubmittals.has(sub.key);
            return (
              <div
                key={sub.key}
                className={`bg-white dark:bg-slate-900 rounded-2xl border transition-all shadow-xs ${
                  sub.isStalled
                    ? 'border-amber-300 dark:border-amber-800'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {/* Submittal Card Header */}
                <div
                  onClick={() => toggleExpand(sub.key)}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="flex items-start sm:items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
                      <Layers className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-submittal font-mono font-extrabold text-base sm:text-lg text-blue-700 dark:text-blue-400">
                          {sub.submittalNumber}
                        </span>
                        <span className="text-xs px-2 py-0.5 rounded-md font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          REV {sub.latestEntry.rev}
                        </span>
                        {sub.isStalled && (
                          <span className="text-xs px-2 py-0.5 rounded-md font-bold bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                            متعثر ({sub.stalledDays} يوم)
                          </span>
                        )}
                      </div>
                      <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-200 mt-1">
                        {sub.itemDescription}
                      </h3>
                      <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                        <Building className="w-3.5 h-3.5" />
                        <span>{sub.projectName}</span>
                        <span>•</span>
                        <span>آخر تحديث: {sub.latestEntry.reportDate}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 self-end sm:self-auto">
                    <div className="text-right">
                      <span className="text-[11px] text-slate-700 dark:text-slate-300 block font-medium">الموقف الحالي:</span>
                      <StatusBadge status={sub.latestEntry.status} size="sm" />
                    </div>
                    <div className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500">
                      {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                    </div>
                  </div>
                </div>

                {/* Submittal History Timeline (Expanded) */}
                {isExpanded && (
                  <div className="border-t border-slate-200 dark:border-slate-800 p-4 sm:p-5 bg-slate-50/60 dark:bg-slate-800/30 space-y-3">
                    <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <History className="w-4 h-4 text-blue-600" />
                      <span>سجل وتاريخ التقديم عبر التقارير ({sub.history.length} مرات ظهور)</span>
                    </h4>

                    <div className="relative border-r-2 border-blue-500 dark:border-blue-600 mr-2 pr-4 space-y-3 text-xs">
                      {sub.history.map((entry, idx) => (
                        <div key={idx} className="relative">
                          {/* Dot on timeline */}
                          <div className="absolute -right-[21px] top-1.5 w-2.5 h-2.5 rounded-full bg-blue-600 ring-4 ring-white dark:ring-slate-900" />

                          <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {entry.reportDate}
                                </span>
                                <span className="px-2 py-0.5 rounded-md font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                                  REV {entry.rev}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md font-semibold ${
                                    entry.sourceType === 'submitted'
                                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                                      : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                  }`}
                                >
                                  {entry.sourceType === 'submitted' ? 'ضمن الأعمال المقدمة' : 'ضمن الأعمال المستلمة'}
                                </span>
                              </div>

                              <StatusBadge status={entry.status} size="sm" />
                            </div>

                            <p className="text-slate-600 dark:text-slate-400">
                              {entry.itemDescription}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              المرسل: {entry.senderName} • المشروع: {entry.projectName}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
