import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Search,
  X,
  Building2,
  FileText,
  CheckSquare,
  User,
  Paperclip,
  Hash,
  ArrowUpLeft
} from 'lucide-react';
import {
  AppTabId,
  DailyReport,
  ExecutedWork,
  PersonalExpense,
  Project,
  ProjectReviewItem,
  ProjectTask,
  SiteDeliverable,
  UserProfile
} from '../../types';
import { canAccessProject, canAccessTab } from '../../utils/accessControl';

export type GlobalSearchCategoryId =
  | 'submittals'
  | 'projects'
  | 'reports'
  | 'tasks'
  | 'users'
  | 'attachments';

export interface GlobalSearchResultTarget {
  tabId: AppTabId;
  projectId?: string;
  reportId?: string;
  submittalNumber?: string;
  taskId?: string;
  queryHint?: string;
  section?: 'boq' | 'daily';
}

interface SearchResultItem {
  id: string;
  category: GlobalSearchCategoryId;
  title: string;
  subtitle?: string;
  codeBadge?: string;
  tabLabel: string;
  target: GlobalSearchResultTarget;
}

interface SearchGroup {
  id: GlobalSearchCategoryId;
  label: string;
  totalCount: number;
  items: SearchResultItem[];
}

interface GlobalSearchBarProps {
  currentUser: UserProfile;
  projects: Project[];
  reports: DailyReport[];
  tasks: ProjectTask[];
  users: UserProfile[];
  siteDeliverables: SiteDeliverable[];
  executedWorks: ExecutedWork[];
  personalExpenses: PersonalExpense[];
  projectReviews: ProjectReviewItem[];
  onSelectResult: (target: GlobalSearchResultTarget) => void;
}

const MAX_PER_GROUP = 5;

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const CODE_SEPARATORS_RE = /[\s_\-./\\]+/g;

function normalizeSearchText(value?: string | null): string {
  if (!value) return '';
  let out = String(value).replace(ARABIC_DIACRITICS_RE, '');
  out = out.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)));
  out = out
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

function compactSearchCode(value?: string | null): string {
  return normalizeSearchText(value).replace(CODE_SEPARATORS_RE, '');
}

function matchesQuery(
  normQuery: string,
  compactQuery: string,
  fields: Array<string | undefined | null>,
  allowCompactCode = false
): boolean {
  if (!normQuery) return false;
  for (const raw of fields) {
    if (!raw) continue;
    const norm = normalizeSearchText(raw);
    if (norm.includes(normQuery)) return true;
    if (allowCompactCode && compactQuery.length >= 2) {
      const compact = norm.replace(CODE_SEPARATORS_RE, '');
      if (compact.includes(compactQuery)) return true;
    }
  }
  return false;
}

function getCategoryIcon(category: GlobalSearchCategoryId) {
  switch (category) {
    case 'submittals':
      return <Hash className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
    case 'projects':
      return <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
    case 'reports':
      return <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    case 'tasks':
      return <CheckSquare className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
    case 'users':
      return <User className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />;
    case 'attachments':
      return <Paperclip className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />;
  }
}

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({
  currentUser,
  projects,
  reports,
  tasks,
  users,
  siteDeliverables,
  executedWorks,
  personalExpenses,
  projectReviews,
  onSelectResult
}) => {
  const [query, setQuery] = useState('');
  const [isDesktopOpen, setIsDesktopOpen] = useState(false);
  const [isMobileModalOpen, setIsMobileModalOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const desktopContainerRef = useRef<HTMLDivElement | null>(null);
  const desktopInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);

  const isAdmin = currentUser.role === 'admin';
  const normQuery = useMemo(() => normalizeSearchText(query), [query]);
  const compactQuery = useMemo(() => compactSearchCode(query), [query]);

  const groups: SearchGroup[] = useMemo(() => {
    if (!normQuery) return [];

    const canReports = canAccessTab(currentUser, 'reports');
    const canProjectsTab = canAccessTab(currentUser, 'projects');
    const canDeliverables = canAccessTab(currentUser, 'site-deliverables');
    const canExecuted = canAccessTab(currentUser, 'executed-works');
    const canTasksTab = canAccessTab(currentUser, isAdmin ? 'tasks' : 'my-tasks');
    const canUsersTab = canAccessTab(currentUser, 'users');
    const canMySubmissions = canAccessTab(currentUser, 'my-submissions');
    const canMyExpenses = canAccessTab(currentUser, 'my-expenses');
    const canProjectReviews = canAccessTab(currentUser, 'project-reviews');

    const resolveProjectLandingTab = (): AppTabId | null => {
      if (canReports) return 'reports';
      if (canDeliverables) return 'site-deliverables';
      if (canExecuted) return 'executed-works';
      if (canAccessTab(currentUser, 'submittal-tracker')) return 'submittal-tracker';
      if (canAccessTab(currentUser, 'excel-logs')) return 'excel-logs';
      if (canProjectsTab) return 'projects';
      return null;
    };

    const submittalsAll: SearchResultItem[] = [];
    const projectsAll: SearchResultItem[] = [];
    const reportsAll: SearchResultItem[] = [];
    const tasksAll: SearchResultItem[] = [];
    const usersAll: SearchResultItem[] = [];
    const attachmentsAll: SearchResultItem[] = [];

    // 1. Projects
    const projectTargetTab = resolveProjectLandingTab();
    if (projectTargetTab) {
      for (const p of projects) {
        if (!canAccessProject(currentUser, p.id)) continue;
        if (matchesQuery(normQuery, compactQuery, [p.name, p.code, p.location, p.clientName], true)) {
          projectsAll.push({
            id: `project:${p.id}`,
            category: 'projects',
            title: p.name,
            subtitle: [p.location, p.clientName].filter(Boolean).join(' • ') || undefined,
            codeBadge: p.code || undefined,
            tabLabel:
              projectTargetTab === 'reports'
                ? 'التقارير'
                : projectTargetTab === 'site-deliverables'
                  ? 'استلامات الموقع'
                  : projectTargetTab === 'executed-works'
                    ? 'الأعمال المنفذة'
                    : projectTargetTab === 'submittal-tracker'
                      ? 'تتبع التقديمات'
                      : projectTargetTab === 'excel-logs'
                        ? 'شيت اللوج'
                        : 'إدارة المشاريع',
            target: {
              tabId: projectTargetTab,
              projectId: projectTargetTab === 'projects' ? undefined : p.id
            }
          });
        }
      }
    }

    // 2. Reports, Report Submittals, and Report Attachments
    for (const r of reports) {
      const accessible = canAccessProject(currentUser, r.projectId) || r.senderId === currentUser.id;
      if (!accessible) continue;

      const reportTab: AppTabId | null = canReports
        ? 'reports'
        : canMySubmissions && r.senderId === currentUser.id
          ? 'my-submissions'
          : null;

      if (reportTab) {
        // Daily Report match
        if (
          matchesQuery(
            normQuery,
            compactQuery,
            [r.projectName, r.reportDate, r.senderName, r.senderEmail, r.notes],
            false
          )
        ) {
          reportsAll.push({
            id: `report:${r.id}`,
            category: 'reports',
            title: `تقرير يومي — ${r.projectName}`,
            subtitle: [r.senderName, r.notes ? r.notes.slice(0, 60) : undefined]
              .filter(Boolean)
              .join(' • '),
            codeBadge: r.reportDate,
            tabLabel: reportTab === 'reports' ? 'التقارير' : 'تقديماتي',
            target: {
              tabId: reportTab,
              projectId: r.projectId,
              reportId: r.id
            }
          });
        }

        // Submittal / IR / Ref No inside report
        const works = [...(r.submittedWorks || []), ...(r.receivedWorks || [])];
        const seenSub = new Set<string>();
        for (const item of works) {
          const code = item.submittalNumber?.trim();
          if (!code) continue;
          const dedupKey = `${code.toLowerCase()}::${item.rev ?? ''}`;
          if (seenSub.has(dedupKey)) continue;
          if (matchesQuery(normQuery, compactQuery, [code, item.itemDescription], true)) {
            seenSub.add(dedupKey);
            submittalsAll.push({
              id: `sub:report:${r.id}:${dedupKey}`,
              category: 'submittals',
              title: item.itemDescription || code,
              subtitle: `${r.projectName} • ${r.reportDate}`,
              codeBadge: code,
              tabLabel: reportTab === 'reports' ? 'التقارير' : 'تقديماتي',
              target: {
                tabId: reportTab,
                projectId: r.projectId,
                reportId: r.id,
                submittalNumber: code
              }
            });
          }
        }

        // Report Attachments
        for (const att of r.attachments || []) {
          if (!att?.name) continue;
          if (matchesQuery(normQuery, compactQuery, [att.name], true)) {
            attachmentsAll.push({
              id: `att:report:${r.id}:${att.id || att.name}`,
              category: 'attachments',
              title: att.name,
              subtitle: `مرفق تقرير • ${r.projectName} • ${r.reportDate}`,
              tabLabel: reportTab === 'reports' ? 'التقارير' : 'تقديماتي',
              target: {
                tabId: reportTab,
                projectId: r.projectId,
                reportId: r.id
              }
            });
          }
        }
      }
    }

    // 3. Site Deliverables (submittalNumber + fileName)
    if (canDeliverables) {
      for (const d of siteDeliverables) {
        const accessible = canAccessProject(currentUser, d.projectId) || d.senderId === currentUser.id;
        if (!accessible) continue;

        if (
          d.submittalNumber &&
          matchesQuery(normQuery, compactQuery, [d.submittalNumber, d.title], true)
        ) {
          submittalsAll.push({
            id: `sub:deliv:${d.id}`,
            category: 'submittals',
            title: d.title || d.submittalNumber,
            subtitle: `استلامات الموقع • ${d.projectName}`,
            codeBadge: d.submittalNumber,
            tabLabel: 'استلامات الموقع',
            target: {
              tabId: 'site-deliverables',
              projectId: d.projectId,
              queryHint: d.submittalNumber
            }
          });
        }

        if (d.fileName && matchesQuery(normQuery, compactQuery, [d.fileName], true)) {
          attachmentsAll.push({
            id: `att:deliv:${d.id}`,
            category: 'attachments',
            title: d.fileName,
            subtitle: `استلامات الموقع • ${d.projectName}`,
            codeBadge: d.submittalNumber || undefined,
            tabLabel: 'استلامات الموقع',
            target: {
              tabId: 'site-deliverables',
              projectId: d.projectId,
              queryHint: d.fileName
            }
          });
        }
      }
    }

    // 4. Executed Works (relatedSubmittalNumber + attachments)
    if (canExecuted) {
      for (const w of executedWorks) {
        if (!canAccessProject(currentUser, w.projectId)) continue;

        if (
          w.relatedSubmittalNumber &&
          matchesQuery(normQuery, compactQuery, [w.relatedSubmittalNumber, w.workDescription], true)
        ) {
          submittalsAll.push({
            id: `sub:work:${w.id}`,
            category: 'submittals',
            title: w.workDescription || w.relatedSubmittalNumber,
            subtitle: `الأعمال المنفذة • ${w.projectName} • ${w.workDate}`,
            codeBadge: w.relatedSubmittalNumber,
            tabLabel: 'الأعمال المنفذة',
            target: {
              tabId: 'executed-works',
              projectId: w.projectId,
              section: 'daily',
              queryHint: w.relatedSubmittalNumber
            }
          });
        }

        for (const att of w.attachments || []) {
          if (!att?.name) continue;
          if (matchesQuery(normQuery, compactQuery, [att.name], true)) {
            attachmentsAll.push({
              id: `att:work:${w.id}:${att.id || att.name}`,
              category: 'attachments',
              title: att.name,
              subtitle: `الأعمال المنفذة • ${w.projectName} • ${w.workDate}`,
              tabLabel: 'الأعمال المنفذة',
              target: {
                tabId: 'executed-works',
                projectId: w.projectId,
                section: 'daily',
                queryHint: att.name
              }
            });
          }
        }
      }
    }

    // 5. Tasks + Task Attachments
    if (canTasksTab) {
      const targetTaskTab: AppTabId = isAdmin ? 'tasks' : 'my-tasks';
      for (const t of tasks) {
        const accessible =
          canAccessProject(currentUser, t.projectId) &&
          (isAdmin || !t.assignedToUserId || t.assignedToUserId === currentUser.id);
        if (!accessible) continue;

        if (
          matchesQuery(
            normQuery,
            compactQuery,
            [t.title, t.description, t.projectName, t.assignedToUserName],
            false
          )
        ) {
          tasksAll.push({
            id: `task:${t.id}`,
            category: 'tasks',
            title: t.title,
            subtitle: [t.projectName, t.assignedToUserName].filter(Boolean).join(' • '),
            codeBadge: t.deadline || undefined,
            tabLabel: 'المهام',
            target: {
              tabId: targetTaskTab,
              projectId: isAdmin ? t.projectId : undefined,
              taskId: t.id,
              queryHint: t.title
            }
          });
        }

        for (const att of t.attachments || []) {
          if (!att?.name) continue;
          if (matchesQuery(normQuery, compactQuery, [att.name], true)) {
            attachmentsAll.push({
              id: `att:task:${t.id}:${att.id}`,
              category: 'attachments',
              title: att.name,
              subtitle: `مرفق مهمة • ${t.title}`,
              tabLabel: 'المهام',
              target: {
                tabId: targetTaskTab,
                projectId: isAdmin ? t.projectId : undefined,
                taskId: t.id,
                queryHint: t.title
              }
            });
          }
        }
      }
    }

    // 6. Users / Engineers (Admin users tab)
    if (canUsersTab) {
      for (const u of users) {
        if (matchesQuery(normQuery, compactQuery, [u.displayName, u.email, u.jobTitle, u.phone], false)) {
          usersAll.push({
            id: `user:${u.id}`,
            category: 'users',
            title: u.displayName,
            subtitle: [u.jobTitle, u.email].filter(Boolean).join(' • '),
            codeBadge: u.role === 'admin' ? 'Admin' : 'Site',
            tabLabel: 'إدارة المستخدمين',
            target: {
              tabId: 'users',
              queryHint: u.displayName
            }
          });
        }
      }
    }

    // 7. Expense Receipts & Project Review Attachments
    if (canMyExpenses) {
      for (const exp of personalExpenses) {
        if (!isAdmin && exp.userId !== currentUser.id) continue;
        const receiptName = exp.receipt?.name;
        if (receiptName && matchesQuery(normQuery, compactQuery, [receiptName, exp.description], true)) {
          attachmentsAll.push({
            id: `att:expense:${exp.id}`,
            category: 'attachments',
            title: receiptName,
            subtitle: `إيصال مصروف • ${exp.description}`,
            codeBadge: exp.expenseDate,
            tabLabel: 'مصاريفي',
            target: { tabId: 'my-expenses' }
          });
        }
      }
    }

    if (canProjectReviews) {
      for (const item of projectReviews) {
        const attName = item.reportAttachment?.name;
        if (!attName) continue;
        if (matchesQuery(normQuery, compactQuery, [attName, item.itemName, item.projectName], true)) {
          attachmentsAll.push({
            id: `att:review:${item.id}`,
            category: 'attachments',
            title: attName,
            subtitle: `المراجعة والتقارير • ${item.projectName} • ${item.itemName}`,
            tabLabel: 'المراجعة والتقارير',
            target: { tabId: 'project-reviews', projectId: item.projectId }
          });
        }
      }
    }

    const rawGroups: Array<{ id: GlobalSearchCategoryId; label: string; list: SearchResultItem[] }> = [
      { id: 'submittals', label: 'أرقام التقديمات (Submittal / IR)', list: submittalsAll },
      { id: 'projects', label: 'المشاريع', list: projectsAll },
      { id: 'reports', label: 'التقارير اليومية', list: reportsAll },
      { id: 'tasks', label: 'المهام', list: tasksAll },
      { id: 'users', label: 'المهندسون والمستخدمون', list: usersAll },
      { id: 'attachments', label: 'الملفات المرفقة', list: attachmentsAll }
    ];

    return rawGroups
      .filter((g) => g.list.length > 0)
      .map((g) => ({
        id: g.id,
        label: g.label,
        totalCount: g.list.length,
        items: g.list.slice(0, MAX_PER_GROUP)
      }));
  }, [
    normQuery,
    compactQuery,
    currentUser,
    isAdmin,
    projects,
    reports,
    tasks,
    users,
    siteDeliverables,
    executedWorks,
    personalExpenses,
    projectReviews
  ]);

  const flatItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const itemIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    flatItems.forEach((item, idx) => map.set(item.id, idx));
    return map;
  }, [flatItems]);

  const totalMatches = useMemo(
    () => groups.reduce((sum, g) => sum + g.totalCount, 0),
    [groups]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [normQuery]);

  const closeAll = useCallback(() => {
    setIsDesktopOpen(false);
    setIsMobileModalOpen(false);
  }, []);

  const handleSelect = useCallback(
    (item: SearchResultItem) => {
      onSelectResult(item.target);
      closeAll();
      setQuery('');
    },
    [onSelectResult, closeAll]
  );

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (window.innerWidth < 768) {
          setIsMobileModalOpen(true);
        } else {
          desktopInputRef.current?.focus();
          setIsDesktopOpen(true);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Click outside desktop dropdown
  useEffect(() => {
    if (!isDesktopOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (desktopContainerRef.current && !desktopContainerRef.current.contains(e.target as Node)) {
        setIsDesktopOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isDesktopOpen]);

  // Autofocus mobile modal input
  useEffect(() => {
    if (isMobileModalOpen) {
      const timer = setTimeout(() => {
        mobileInputRef.current?.focus();
      }, 30);
      return () => clearTimeout(timer);
    }
  }, [isMobileModalOpen]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAll();
      return;
    }
    if (flatItems.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIsDesktopOpen(true);
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const targetItem = flatItems[activeIndex] || flatItems[0];
      if (targetItem) handleSelect(targetItem);
    }
  };

  const renderResultsList = () => {
    if (!normQuery) {
      return (
        <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          ابحث برقم التقديمة (IR / Submittal)، اسم المشروع، عنوان المهمة، التقرير اليومي، اسم المهندس، أو اسم الملف المرفق.
        </div>
      );
    }

    if (groups.length === 0) {
      return (
        <div className="px-4 py-8 text-center">
          <Search className="w-7 h-7 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
          <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
            لا توجد نتائج مطابقة لـ «{query.trim()}»
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            جرّب البحث بكلمة أخرى بالعربية أو الإنجليزية أو بجزء من الكود.
          </p>
        </div>
      );
    }

    return (
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {groups.map((group) => (
          <div key={group.id} className="py-1.5">
            <div className="px-3.5 py-1 flex items-center justify-between gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400">
              <span>{group.label}</span>
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                {group.totalCount}
              </span>
            </div>
            <div className="space-y-0.5 px-1.5">
              {group.items.map((item) => {
                const idx = itemIndexMap.get(item.id) ?? -1;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(item)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-right transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-900 dark:text-blue-100'
                        : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                      {getCategoryIcon(item.category)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          dir={item.category === 'attachments' ? 'ltr' : 'auto'}
                          className={`text-xs font-bold truncate ${
                            item.category === 'attachments' ? 'font-mono' : ''
                          }`}
                        >
                          {item.title}
                        </span>
                        {item.codeBadge && (
                          <span
                            dir="ltr"
                            className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[10px] font-mono font-bold text-slate-700 dark:text-slate-300 shrink-0"
                          >
                            {item.codeBadge}
                          </span>
                        )}
                      </div>
                      {item.subtitle && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {item.subtitle}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                      <span className="hidden sm:inline">{item.tabLabel}</span>
                      <ArrowUpLeft className="w-3.5 h-3.5 text-slate-400" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <div className="px-3.5 py-2 bg-slate-50/80 dark:bg-slate-800/40 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            إجمالي النتائج: <strong className="text-slate-700 dark:text-slate-200 tabular-nums">{totalMatches}</strong>
          </span>
          <span className="hidden sm:inline">↑↓ للتنقل • Enter للفتح • Esc للإغلاق</span>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop / Tablet Inline Search Bar */}
      <div
        ref={desktopContainerRef}
        className="hidden md:block relative flex-1 min-w-0 max-w-md mx-1 lg:mx-3"
      >
        <div
          className={`flex items-center gap-2 h-9 px-3 rounded-xl border transition-all ${
            isDesktopOpen
              ? 'bg-white dark:bg-slate-800 border-blue-500 ring-2 ring-blue-500/20'
              : 'bg-slate-100/90 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600'
          }`}
        >
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-400 shrink-0" />
          <input
            ref={desktopInputRef}
            type="text"
            value={query}
            onFocus={() => setIsDesktopOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsDesktopOpen(true);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="بحث شامل: تقديمة، مشروع، مهمة، مهندس، ملف..."
            aria-label="بحث شامل في التطبيق"
            className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                desktopInputRef.current?.focus();
              }}
              className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
              aria-label="مسح البحث"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd
              dir="ltr"
              className="hidden xl:inline-flex items-center px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-[10px] font-mono font-bold text-slate-400 shrink-0"
            >
              Ctrl+K
            </kbd>
          )}
        </div>

        {isDesktopOpen && (
          <div className="absolute top-full mt-2 right-0 w-[min(92vw,520px)] max-h-[70vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl z-50">
            {renderResultsList()}
          </div>
        )}
      </div>

      {/* Mobile Compact Search Trigger */}
      <button
        type="button"
        onClick={() => setIsMobileModalOpen(true)}
        className="md:hidden w-9 h-9 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors touch-manipulation shrink-0 cursor-pointer"
        aria-label="بحث شامل"
        title="بحث شامل في التطبيق"
      >
        <Search className="w-5 h-5" />
      </button>

      {/* Mobile Full-Width Search Overlay */}
      {isMobileModalOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden bg-slate-950/60 backdrop-blur-xs flex flex-col p-3"
          onClick={closeAll}
        >
          <div
            className="w-full max-h-[85vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <Search className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <input
                ref={mobileInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="بحث: تقديمة، مشروع، مهمة، مهندس، ملف..."
                aria-label="بحث شامل في التطبيق"
                className="w-full min-w-0 bg-transparent text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    mobileInputRef.current?.focus();
                  }}
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  aria-label="مسح البحث"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={closeAll}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
              >
                إغلاق
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{renderResultsList()}</div>
          </div>
        </div>
      )}
    </>
  );
};
