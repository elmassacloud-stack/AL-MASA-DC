import React, { useState, useEffect, useMemo } from 'react';
import {
  LayoutDashboard,
  FolderKanban,
  Building2,
  FileText,
  FileUp,
  Hammer,
  Search,
  FileSpreadsheet,
  AlertTriangle,
  CheckSquare,
  StickyNote,
  Download,
  Users,
  UserCircle,
  ChevronDown,
  ChevronLeft,
  PanelRightClose,
  PanelRightOpen,
  X,
  ClipboardPlus,
  ClipboardCheck,
  History,
  FolderArchive,
  Wallet,
  BarChart3,
  UploadCloud,
  GraduationCap
} from 'lucide-react';
import { Project, UserProfile, UserRole } from '../../types';
import { canAccessTab, isArchivePilotProject } from '../../utils/accessControl';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

export type ProjectScopedTabId =
  | 'reports'
  | 'daily-report'
  | 'site-deliverables'
  | 'executed-works'
  | 'submittal-tracker'
  | 'my-submissions'
  | 'excel-logs'
  | 'project-archive';

export const PROJECT_SUB_TABS: Array<{
  id: ProjectScopedTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
  pilotArchiveOnly?: boolean;
}> = [
  { id: 'reports', label: 'التقارير', icon: FileText, adminOnly: true },
  { id: 'site-deliverables', label: 'استلامات الموقع', icon: FileUp },
  { id: 'executed-works', label: 'الأعمال المنفذة', icon: Hammer },
  { id: 'submittal-tracker', label: 'تتبع التقديمات', icon: Search, adminOnly: true },
  { id: 'excel-logs', label: 'شيت اللوج', icon: FileSpreadsheet, adminOnly: true },
  {
    id: 'project-archive',
    label: 'أرشيف المشروع',
    icon: FolderArchive,
    adminOnly: true,
    pilotArchiveOnly: true
  }
];

export const SITE_PROJECT_SUB_TABS: Array<{
  id: ProjectScopedTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'daily-report', label: 'التقرير اليومي', icon: ClipboardPlus },
  { id: 'reports', label: 'التقارير', icon: FileText },
  { id: 'executed-works', label: 'الأعمال المنفذة', icon: Hammer },
  { id: 'site-deliverables', label: 'استلامات الموقع', icon: FileUp },
  { id: 'my-submissions', label: 'تقديماتي', icon: History },
  { id: 'submittal-tracker', label: 'تتبع التقديمات', icon: Search },
  { id: 'excel-logs', label: 'شيت اللوج', icon: FileSpreadsheet }
];

interface AppSidebarProps {
  currentUser: UserProfile;
  role: UserRole;
  activeTab: string;
  selectedProjectId: string | null;
  projects: Project[];
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectTab: (tabId: string) => void;
  onSelectProjectTab: (projectId: string, tabId: ProjectScopedTabId) => void;
  onPrefetchTab?: (tabId: string) => void;
  urgentIssuesCount: number;
  openTasksCount: number;
  pendingDeliverablesCount: number;
  pendingDeliverablesByProject?: Record<string, number>;
  personalNotesPendingCount: number;
  canAccessExecutedWorks: boolean;
  canAccessSiteDeliverables: boolean;
  isViewOnly?: boolean;
}

export const AppSidebar: React.FC<AppSidebarProps> = React.memo(({
  currentUser,
  role,
  activeTab,
  selectedProjectId,
  projects,
  isCollapsed,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile,
  onSelectTab,
  onSelectProjectTab,
  onPrefetchTab,
  urgentIssuesCount,
  openTasksCount,
  pendingDeliverablesCount,
  pendingDeliverablesByProject = {},
  personalNotesPendingCount,
  isViewOnly = false
}) => {
  const [isProjectsGroupOpen, setIsProjectsGroupOpen] = useState<boolean>(true);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (selectedProjectId) initial.add(selectedProjectId);
    return initial;
  });
  const [projectSearch, setProjectSearch] = useState<string>('');

  // Auto-expand the active project whenever selectedProjectId changes
  useEffect(() => {
    if (!selectedProjectId) return;
    setIsProjectsGroupOpen(true);
    setExpandedProjects((prev) => {
      if (prev.has(selectedProjectId)) return prev;
      const next = new Set(prev);
      next.add(selectedProjectId);
      return next;
    });
  }, [selectedProjectId]);

  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const pq = prepareSmartSearchQuery(projectSearch);
    if (!pq.norm) return sortedProjects;
    return sortedProjects.filter((p) =>
      matchesSmartSearch(pq, [p.name, p.code, p.clientName])
    );
  }, [sortedProjects, projectSearch]);

  const visibleSubTabs = useMemo(() => {
    const baseTabs = role === 'admin' ? PROJECT_SUB_TABS : SITE_PROJECT_SUB_TABS;
    return baseTabs.filter((sub) => canAccessTab(currentUser, sub.id));
  }, [role, currentUser]);

  const isAnyProjectSubTabActive = useMemo(() => {
    const activeSet = role === 'admin' ? PROJECT_SUB_TABS : SITE_PROJECT_SUB_TABS;
    return (
      selectedProjectId !== null &&
      activeSet.some((sub) => sub.id === activeTab)
    );
  }, [role, selectedProjectId, activeTab]);

  const toggleProjectNode = (projectId: string) => {
    setExpandedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      return next;
    });
  };

  const handleMainNavClick = (tabId: string) => {
    onSelectTab(tabId);
    onCloseMobile();
  };

  const handleSubTabClick = (projectId: string, subTabId: ProjectScopedTabId) => {
    onSelectProjectTab(projectId, subTabId);
    onCloseMobile();
  };

  const handleProjectsAccordionClick = () => {
    if (isCollapsed) {
      onToggleCollapse();
      setIsProjectsGroupOpen(true);
      return;
    }
    setIsProjectsGroupOpen((prev) => !prev);
  };

  const renderMainNavButton = (item: {
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    badgeTone?: 'rose' | 'blue' | 'amber';
  }) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id && !selectedProjectId;
    const isAdminSidebar = role === 'admin';
    const badgeColor =
      item.badgeTone === 'rose'
        ? 'bg-rose-500 text-white dark:bg-rose-500/20 dark:text-rose-300 dark:border dark:border-rose-500/40'
        : item.badgeTone === 'amber'
          ? 'bg-[#F5B301] text-[#0B0D11] dark:bg-[#F5B301]/20 dark:text-[#F1F5F9] dark:border dark:border-[#F5B301]/45'
          : isAdminSidebar
            ? 'bg-[#F5B301] text-[#0B0D11] dark:bg-[#F5B301]/20 dark:text-[#F1F5F9] dark:border dark:border-[#F5B301]/45'
            : 'bg-blue-600 text-white dark:bg-blue-500/20 dark:text-blue-300 dark:border dark:border-blue-500/40';

    return (
      <button
        key={item.id}
        type="button"
        title={isCollapsed ? item.label : undefined}
        onClick={() => handleMainNavClick(item.id)}
        onMouseEnter={() => onPrefetchTab?.(item.id)}
        onFocus={() => onPrefetchTab?.(item.id)}
        onTouchStart={() => onPrefetchTab?.(item.id)}
        className={`w-full flex items-center ${
          isCollapsed ? 'justify-center px-2' : 'justify-between px-3'
        } py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer relative group ${
          isActive
            ? isAdminSidebar
              ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs shadow-[#F5B301]/25 dark:bg-[#F5B301] dark:text-[#0B0D11] dark:border dark:border-[#FFD04D]/60 dark:shadow-sm'
              : 'bg-blue-600 text-white shadow-xs shadow-blue-600/20 dark:bg-blue-600/90 dark:text-white dark:border dark:border-blue-400/30 dark:shadow-sm'
            : 'text-slate-700 dark:text-[#9AA6B8] hover:bg-slate-100 dark:hover:bg-[#1A1E26] dark:hover:text-[#F1F5F9]'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Icon
            className={`w-4 h-4 shrink-0 ${
              isActive
                ? isAdminSidebar
                  ? 'text-[#0B0D11]'
                  : 'text-white'
                : isAdminSidebar
                  ? 'text-slate-500 dark:text-[#9AA6B8] group-hover:text-slate-900 dark:group-hover:text-[#F1F5F9]'
                  : 'text-slate-500 dark:text-[#9AA6B8] group-hover:text-blue-600 dark:group-hover:text-blue-400'
            }`}
          />
          {!isCollapsed && <span className="truncate">{item.label}</span>}
        </div>

        {!isCollapsed && typeof item.badge === 'number' && item.badge > 0 && (
          <span
            dir="ltr"
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums font-extrabold shrink-0 ${
              isActive
                ? isAdminSidebar
                  ? 'bg-[#0B0D11]/15 text-[#0B0D11] dark:bg-[#0B0D11]/20 dark:text-[#0B0D11]'
                  : 'bg-white/20 text-white'
                : badgeColor
            }`}
          >
            {item.badge}
          </span>
        )}

        {isCollapsed && typeof item.badge === 'number' && item.badge > 0 && (
          <span
            className={`absolute top-1.5 left-1.5 w-2 h-2 rounded-full ${badgeColor}`}
          />
        )}
      </button>
    );
  };

  const sidebarContent = (
    <div className="h-full flex flex-col bg-white dark:bg-[#101319] border-l border-[#D8E1EE] dark:border-[#252A35] shadow-[-2px_0_12px_-4px_rgba(15,23,42,0.07)] dark:shadow-none select-none">
      {/* Sidebar Brand & Collapse Header */}
      <div
        className={`h-16 px-3.5 border-b border-slate-200 dark:border-[#252A35] flex items-center shrink-0 ${
          isCollapsed ? 'justify-center' : 'justify-between gap-2'
        }`}
      >
        {!isCollapsed && (
          <div className="flex items-center gap-2 min-w-0">
            <div className="min-w-0">
              {/* Dark Mode: New TieMAS Logo + DC */}
              <div
                dir="ltr"
                className="hidden dark:flex items-center justify-end gap-1.5"
                style={{ unicodeBidi: 'isolate' }}
              >
                <img
                  src="/assets/aistudio/Generated_Image_December_25__2026_-_1_46PM_13d69df3.png"
                  alt="TieMAS"
                  className="h-7 w-auto max-w-[100px] object-contain shrink-0 select-none"
                />
                <span className="text-[9.5px] font-mono font-bold text-[#A3A6B0] shrink-0">
                  · DC
                </span>
              </div>
              {/* Light Mode: New TieMAS Logo + DC */}
              <div
                dir="ltr"
                className="flex dark:hidden items-center justify-end gap-1.5"
                style={{ unicodeBidi: 'isolate' }}
              >
                <img
                  src="/assets/tiemas-logo-light.png"
                  alt="TieMAS"
                  className="h-7 w-auto max-w-[100px] object-contain shrink-0 select-none"
                />
                <span className="text-[9.5px] font-mono font-bold text-slate-500 shrink-0">
                  · DC
                </span>
              </div>
              <div className="text-[10px] font-semibold text-slate-500 dark:text-[#A3A6B0] truncate flex items-center gap-1.5 mt-0.5">
                <span className="truncate">
                  {role === 'admin' ? 'لوحة الإدارة المركزية' : 'بوابة مهندس الموقع'}
                </span>
                {isViewOnly && (
                  <span
                    dir="ltr"
                    className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-[#1E2027] text-slate-800 dark:text-[#D6D8DE] border border-slate-300 dark:border-[#363944] font-mono text-[9px] font-extrabold shrink-0"
                  >
                    VIEW
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Desktop collapse toggle */}
        <button
          type="button"
          onClick={onToggleCollapse}
          title={isCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
          aria-label={isCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
          className="hidden lg:flex w-8 h-8 rounded-lg items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
        >
          {isCollapsed ? (
            <PanelRightOpen className="w-4 h-4" />
          ) : (
            <PanelRightClose className="w-4 h-4" />
          )}
        </button>

        {/* Mobile close drawer button */}
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="إغلاق القائمة"
          className="flex lg:hidden w-8 h-8 rounded-lg items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Main Scrollable Navigation Body */}
      <nav
        aria-label="القائمة الرئيسية"
        className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1.5"
      >
        {/* ADMIN MAIN TABS */}
        {role === 'admin' && (
          <>
            {canAccessTab(currentUser, 'dashboard') &&
              renderMainNavButton({
                id: 'dashboard',
                label: 'المؤشرات',
                icon: LayoutDashboard
              })}

            {canAccessTab(currentUser, 'reports') &&
              renderMainNavButton({
                id: 'reports',
                label: 'التقارير',
                icon: FileText
              })}

            {canAccessTab(currentUser, 'excel-logs-dashboard') &&
              renderMainNavButton({
                id: 'excel-logs-dashboard',
                label: 'لوحة تحليل اللوجات',
                icon: BarChart3
              })}

            {canAccessTab(currentUser, 'excel-logs-upload-center') &&
              renderMainNavButton({
                id: 'excel-logs-upload-center',
                label: 'مركز رفع اللوجات',
                icon: UploadCloud
              })}

            {canAccessTab(currentUser, 'submittal-tracker') &&
              renderMainNavButton({
                id: 'submittal-tracker',
                label: 'تتبع التقديمات',
                icon: Search
              })}

            {canAccessTab(currentUser, 'execution') &&
              renderMainNavButton({
                id: 'execution',
                label: 'التنفيذ',
                icon: ClipboardCheck
              })}

            {/* LEVEL 1: PROJECTS 3-LEVEL NESTED ACCORDION */}
            {visibleSubTabs.length > 0 && (
            <div className="pt-0.5">
              <button
                type="button"
                title={isCollapsed ? `المشاريع (${sortedProjects.length})` : undefined}
                onClick={handleProjectsAccordionClick}
                aria-expanded={isProjectsGroupOpen}
                className={`w-full flex items-center ${
                  isCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                } py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  isAnyProjectSubTabActive
                    ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 text-slate-900 dark:text-[#F1F5F9] border border-[#F5B301]/40 dark:border-[#F5B301]/40'
                    : 'text-slate-700 dark:text-[#9AA6B8] hover:bg-slate-100 dark:hover:bg-[#1A1E26] dark:hover:text-[#F1F5F9]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FolderKanban
                    className={`w-4 h-4 shrink-0 ${
                      isAnyProjectSubTabActive
                        ? 'text-slate-900 dark:text-[#F1F5F9]'
                        : 'text-slate-500 dark:text-[#9AA6B8]'
                    }`}
                  />
                  {!isCollapsed && <span className="truncate">المشاريع</span>}
                </div>

                {!isCollapsed && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      dir="ltr"
                      className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] font-extrabold ${
                        isAnyProjectSubTabActive
                          ? 'bg-[#F5B301] text-[#0B0D11] dark:bg-[#F5B301]/25 dark:text-[#F1F5F9] dark:border dark:border-[#F5B301]/45'
                          : 'bg-slate-100 dark:bg-[#1A1E26] text-slate-600 dark:text-[#9AA6B8]'
                      }`}
                    >
                      {sortedProjects.length}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                        isProjectsGroupOpen ? 'rotate-0' : 'rotate-90'
                      }`}
                    />
                  </div>
                )}
              </button>

              {/* LEVEL 2: DYNAMIC PROJECTS LIST */}
              {!isCollapsed && isProjectsGroupOpen && (
                <div className="mt-1.5 mr-2.5 pr-2.5 border-r-2 border-slate-200 dark:border-[#2A2B30] space-y-1">
                  {sortedProjects.length > 6 && (
                    <div className="relative mb-1.5">
                      <input
                        type="text"
                        value={projectSearch}
                        onChange={(e) => setProjectSearch(e.target.value)}
                        placeholder="بحث سريع في المشاريع..."
                        className="w-full h-8 pr-7 pl-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-2.5 pointer-events-none" />
                    </div>
                  )}

                  {filteredProjects.length === 0 ? (
                    <div className="px-2.5 py-2 text-[11px] text-slate-400 text-center">
                      لا توجد مشاريع مطابقة
                    </div>
                  ) : (
                    filteredProjects.map((project) => {
                      const isProjectExpanded = expandedProjects.has(project.id);
                      const isProjectSelected =
                        selectedProjectId === project.id && isAnyProjectSubTabActive;
                      const projPendingDeliverables =
                        pendingDeliverablesByProject[project.id] || 0;

                      return (
                        <div key={project.id} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => toggleProjectNode(project.id)}
                            aria-expanded={isProjectExpanded}
                            title={`${project.name}${project.code ? ` (${project.code})` : ''}`}
                            className={`w-full flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                              isProjectSelected
                                ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 text-slate-900 dark:text-[#F1F5F9] border border-[#F5B301]/40 dark:border-[#F5B301]/40'
                                : 'text-slate-700 dark:text-[#9AA6B8] hover:bg-slate-100 dark:hover:bg-[#1A1E26] dark:hover:text-[#F1F5F9]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  isProjectSelected
                                    ? 'bg-[#F5B301]'
                                    : project.status === 'active'
                                      ? 'bg-emerald-500 dark:bg-emerald-400'
                                      : 'bg-slate-400 dark:bg-slate-600'
                                }`}
                              />
                              <span className="truncate">{project.name}</span>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {projPendingDeliverables > 0 && (
                                <span
                                  dir="ltr"
                                  className="px-1.5 py-0.2 rounded bg-[#F5B301]/18 dark:bg-[#F5B301]/20 text-slate-900 dark:text-[#F1F5F9] border border-[#F5B301]/45 font-mono tabular-nums text-[10px] font-bold"
                                  title={`${projPendingDeliverables} تسليم بانتظار الاستلام`}
                                >
                                  {projPendingDeliverables}
                                </span>
                              )}
                              {isProjectExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                              ) : (
                                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                              )}
                            </div>
                          </button>

                          {/* LEVEL 3: SUB-TABS FOR THIS PROJECT */}
                          {isProjectExpanded && (
                            <div className="mr-2.5 pr-2.5 border-r border-slate-200 dark:border-[#252A35] space-y-0.5 py-0.5">
                              {visibleSubTabs
                                .filter((sub) => {
                                  if (sub.id === 'project-archive') {
                                    return role === 'admin' && isArchivePilotProject(project);
                                  }
                                  return true;
                                })
                                .map((sub) => {
                                const SubIcon = sub.icon;
                                const isSubActive =
                                  selectedProjectId === project.id &&
                                  activeTab === sub.id;
                                const showDeliverableBadge =
                                  sub.id === 'site-deliverables' &&
                                  projPendingDeliverables > 0;

                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    onClick={() => handleSubTabClick(project.id, sub.id)}
                                    onMouseEnter={() => onPrefetchTab?.(sub.id)}
                                    onFocus={() => onPrefetchTab?.(sub.id)}
                                    onTouchStart={() => onPrefetchTab?.(sub.id)}
                                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer ${
                                      isSubActive
                                        ? 'bg-[#F5B301] text-[#0B0D11] shadow-2xs dark:bg-[#F5B301] dark:text-[#0B0D11] dark:border dark:border-[#FFD04D]/60'
                                        : 'text-slate-600 dark:text-[#9AA6B8] hover:bg-slate-100 dark:hover:bg-[#1A1E26] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <SubIcon
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          isSubActive
                                            ? 'text-[#0B0D11]'
                                            : 'text-slate-400 dark:text-[#768396]'
                                        }`}
                                      />
                                      <span className="truncate">{sub.label}</span>
                                    </div>
                                    {showDeliverableBadge && (
                                      <span
                                        dir="ltr"
                                        className={`px-1.5 py-0.2 rounded font-mono tabular-nums text-[10px] font-bold shrink-0 ${
                                          isSubActive
                                            ? 'bg-[#0B0D11]/15 text-[#0B0D11] dark:bg-[#0B0D11]/20 dark:text-[#0B0D11]'
                                            : 'bg-[#F5B301]/18 text-slate-900 dark:bg-[#F5B301]/20 dark:text-[#F1F5F9] border border-[#F5B301]/45'
                                        }`}
                                      >
                                        {projPendingDeliverables}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
            )}

            {canAccessTab(currentUser, 'issues') &&
              renderMainNavButton({
                id: 'issues',
                label: 'المشكلات',
                icon: AlertTriangle,
                badge: urgentIssuesCount,
                badgeTone: 'rose'
              })}

            {canAccessTab(currentUser, 'tasks') &&
              renderMainNavButton({
                id: 'tasks',
                label: 'المهام',
                icon: CheckSquare,
                badge: openTasksCount,
                badgeTone: 'blue'
              })}

            {canAccessTab(currentUser, 'personal-notes') &&
              renderMainNavButton({
                id: 'personal-notes',
                label: 'مهامي الشخصية',
                icon: StickyNote,
                badge: personalNotesPendingCount,
                badgeTone: 'amber'
              })}

            {canAccessTab(currentUser, 'my-expenses') &&
              renderMainNavButton({
                id: 'my-expenses',
                label: 'مصاريفي',
                icon: Wallet
              })}

            {canAccessTab(currentUser, 'export-center') &&
              renderMainNavButton({
                id: 'export-center',
                label: 'مركز التصدير',
                icon: Download
              })}

            {canAccessTab(currentUser, 'education') &&
              renderMainNavButton({
                id: 'education',
                label: 'تعليمي',
                icon: GraduationCap
              })}
          </>
        )}

        {/* SITE ENGINEER MAIN TABS */}
        {role === 'site' && (
          <>
            {canAccessTab(currentUser, 'reports') &&
              renderMainNavButton({
                id: 'reports',
                label: 'التقارير',
                icon: FileText
              })}

            {canAccessTab(currentUser, 'excel-logs-dashboard') &&
              renderMainNavButton({
                id: 'excel-logs-dashboard',
                label: 'لوحة تحليل اللوجات',
                icon: BarChart3
              })}

            {canAccessTab(currentUser, 'excel-logs-upload-center') &&
              renderMainNavButton({
                id: 'excel-logs-upload-center',
                label: 'مركز رفع اللوجات',
                icon: UploadCloud
              })}

            {canAccessTab(currentUser, 'submittal-tracker') &&
              renderMainNavButton({
                id: 'submittal-tracker',
                label: 'تتبع التقديمات',
                icon: Search
              })}

            {canAccessTab(currentUser, 'execution') &&
              renderMainNavButton({
                id: 'execution',
                label: 'التنفيذ',
                icon: ClipboardCheck
              })}

            {/* LEVEL 1: PROJECTS 3-LEVEL NESTED ACCORDION */}
            {visibleSubTabs.length > 0 && (
            <div className="pt-0.5">
              <button
                type="button"
                title={isCollapsed ? `المشاريع (${sortedProjects.length})` : undefined}
                onClick={handleProjectsAccordionClick}
                aria-expanded={isProjectsGroupOpen}
                className={`w-full flex items-center ${
                  isCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                } py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  isAnyProjectSubTabActive
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/70'
                    : 'text-slate-700 dark:text-[#9AA6B8] hover:bg-slate-100 dark:hover:bg-[#1A1E26] dark:hover:text-[#F1F5F9]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FolderKanban
                    className={`w-4 h-4 shrink-0 ${
                      isAnyProjectSubTabActive
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-[#9AA6B8]'
                    }`}
                  />
                  {!isCollapsed && <span className="truncate">المشاريع</span>}
                </div>
                {!isCollapsed && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      dir="ltr"
                      className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] font-extrabold ${
                        isAnyProjectSubTabActive
                          ? 'bg-blue-600 text-white dark:bg-blue-500/25 dark:text-blue-200 dark:border dark:border-blue-500/40'
                          : 'bg-slate-100 dark:bg-[#1A1E26] text-slate-600 dark:text-[#9AA6B8]'
                      }`}
                    >
                      {sortedProjects.length}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                        isProjectsGroupOpen ? 'rotate-0' : 'rotate-90'
                      }`}
                    />
                  </div>
                )}
              </button>

              {/* LEVEL 2: ASSIGNED PROJECTS LIST */}
              {!isCollapsed && isProjectsGroupOpen && (
                <div className="mt-1.5 mr-2.5 pr-2.5 border-r-2 border-slate-200 dark:border-[#2A2B30] space-y-1">
                  {sortedProjects.length > 6 && (
                    <div className="relative mb-1.5">
                      <input
                        type="text"
                        value={projectSearch}
                        onChange={(e) => setProjectSearch(e.target.value)}
                        placeholder="بحث سريع في المشاريع..."
                        className="w-full h-8 pr-7 pl-2 bg-slate-50 dark:bg-[#131417] border border-slate-200 dark:border-[#2A2B30] rounded-lg text-[11px] text-slate-800 dark:text-[#F4F4F6] focus:outline-none focus:ring-1 focus:ring-blue-500 dark:focus:ring-[#555A69]"
                      />
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-2.5 pointer-events-none" />
                    </div>
                  )}

                  {filteredProjects.length === 0 ? (
                    <div className="px-2.5 py-2 text-[11px] text-slate-400 text-center">
                      {sortedProjects.length === 0
                        ? 'لا توجد مشاريع مخصصة حالياً'
                        : 'لا توجد مشاريع مطابقة'}
                    </div>
                  ) : (
                    filteredProjects.map((project) => {
                      const isProjectExpanded = expandedProjects.has(project.id);
                      const isProjectSelected =
                        selectedProjectId === project.id && isAnyProjectSubTabActive;
                      const projPendingDeliverables =
                        pendingDeliverablesByProject[project.id] || 0;

                      return (
                        <div key={project.id} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => toggleProjectNode(project.id)}
                            aria-expanded={isProjectExpanded}
                            title={`${project.name}${project.code ? ` (${project.code})` : ''}`}
                            className={`w-full flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                              isProjectSelected
                                ? 'bg-blue-50/90 dark:bg-blue-950/45 text-blue-700 dark:text-blue-300 dark:border dark:border-blue-800/60'
                                : 'text-slate-700 dark:text-[#9AA6B8] hover:bg-slate-100 dark:hover:bg-[#1A1E26] dark:hover:text-[#F1F5F9]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  isProjectSelected
                                    ? 'bg-blue-600 dark:bg-blue-400'
                                    : project.status === 'active'
                                      ? 'bg-emerald-500 dark:bg-emerald-400'
                                      : 'bg-slate-400 dark:bg-slate-600'
                                }`}
                              />
                              <span className="truncate">{project.name}</span>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {projPendingDeliverables > 0 && (
                                <span
                                  dir="ltr"
                                  className="px-1.5 py-0.2 rounded bg-violet-100/80 dark:bg-violet-950/60 text-slate-900 dark:text-[#F1F5F9] border border-violet-300/70 dark:border-violet-800/60 font-mono tabular-nums text-[10px] font-bold"
                                  title={`${projPendingDeliverables} تسليم بانتظار الاستلام`}
                                >
                                  {projPendingDeliverables}
                                </span>
                              )}
                              {isProjectExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                              ) : (
                                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                              )}
                            </div>
                          </button>

                          {/* LEVEL 3: SITE SUB-TABS FOR THIS PROJECT */}
                          {isProjectExpanded && (
                            <div className="mr-2.5 pr-2.5 border-r border-slate-200 dark:border-[#252A35] space-y-0.5 py-0.5">
                              {visibleSubTabs.map((sub) => {
                                const SubIcon = sub.icon;
                                const isSubActive =
                                  selectedProjectId === project.id &&
                                  activeTab === sub.id;
                                const showDeliverableBadge =
                                  sub.id === 'site-deliverables' &&
                                  projPendingDeliverables > 0;

                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    onClick={() => handleSubTabClick(project.id, sub.id)}
                                    onMouseEnter={() => onPrefetchTab?.(sub.id)}
                                    onFocus={() => onPrefetchTab?.(sub.id)}
                                    onTouchStart={() => onPrefetchTab?.(sub.id)}
                                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer ${
                                      isSubActive
                                        ? 'bg-blue-600 text-white shadow-2xs dark:bg-blue-600/90 dark:text-white dark:border dark:border-blue-400/30'
                                        : 'text-slate-600 dark:text-[#9AA6B8] hover:bg-slate-100 dark:hover:bg-[#1A1E26] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <SubIcon
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          isSubActive
                                            ? 'text-white'
                                            : 'text-slate-400 dark:text-[#768396]'
                                        }`}
                                      />
                                      <span className="truncate">{sub.label}</span>
                                    </div>
                                    {showDeliverableBadge && (
                                      <span
                                        dir="ltr"
                                        className={`px-1.5 py-0.2 rounded font-mono tabular-nums text-[10px] font-bold shrink-0 ${
                                          isSubActive
                                            ? 'bg-white/20 text-white'
                                            : 'bg-violet-100/80 text-slate-900 dark:bg-violet-950/60 dark:text-[#F1F5F9] border border-violet-300/70 dark:border-violet-800/60'
                                        }`}
                                      >
                                        {projPendingDeliverables}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
            )}

            {canAccessTab(currentUser, 'report-issue') &&
              renderMainNavButton({
                id: 'report-issue',
                label: 'إبلاغ عن عائق',
                icon: AlertTriangle
              })}

            {canAccessTab(currentUser, 'my-tasks') &&
              renderMainNavButton({
                id: 'my-tasks',
                label: 'المهام',
                icon: CheckSquare,
                badge: openTasksCount,
                badgeTone: 'blue'
              })}

            {canAccessTab(currentUser, 'personal-notes') &&
              renderMainNavButton({
                id: 'personal-notes',
                label: 'مهامي الشخصية',
                icon: StickyNote,
                badge: personalNotesPendingCount,
                badgeTone: 'amber'
              })}

            {canAccessTab(currentUser, 'my-expenses') &&
              renderMainNavButton({
                id: 'my-expenses',
                label: 'مصاريفي',
                icon: Wallet
              })}

            {canAccessTab(currentUser, 'education') &&
              renderMainNavButton({
                id: 'education',
                label: 'تعليمي',
                icon: GraduationCap
              })}
          </>
        )}
      </nav>

      {/* BOTTOM SECTION: الإدارة والحساب */}
      <div className="shrink-0 border-t border-slate-200 dark:border-[#252A35] px-2.5 py-3 space-y-1 bg-slate-50/70 dark:bg-[#101319]">
        {!isCollapsed && (
          <div className="px-3 pb-1 text-[10.5px] font-extrabold text-slate-400 dark:text-[#7A7D87] tracking-wide">
            الإدارة والحساب
          </div>
        )}

        {role === 'admin' &&
          canAccessTab(currentUser, 'projects') &&
          renderMainNavButton({
            id: 'projects',
            label: 'إدارة المشاريع',
            icon: Building2
          })}

        {role === 'admin' &&
          canAccessTab(currentUser, 'users') &&
          renderMainNavButton({
            id: 'users',
            label: 'إدارة المستخدمين',
            icon: Users
          })}

        {renderMainNavButton({
          id: 'profile',
          label: 'ملفي الشخصي',
          icon: UserCircle
        })}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Fixed Right Vertical Sidebar (RTL) */}
      <aside
        className={`hidden lg:block fixed top-0 right-0 bottom-0 z-30 transition-[width] duration-200 ease-out ${
          isCollapsed ? 'w-[72px]' : 'w-[280px]'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Right Drawer */}
      {isMobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex justify-start">
          {/* Drawer Panel on the right in RTL */}
          <aside className="relative z-10 w-[280px] max-w-[85vw] h-full shadow-2xl">
            {sidebarContent}
          </aside>
          {/* Backdrop */}
          <button
            type="button"
            aria-label="إغلاق القائمة الجانبية"
            onClick={onCloseMobile}
            className="flex-1 bg-slate-950/50 backdrop-blur-[1px] cursor-pointer"
          />
        </div>
      )}
    </>
  );
});
