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
  urgentIssuesCount: number;
  openTasksCount: number;
  pendingDeliverablesCount: number;
  pendingDeliverablesByProject?: Record<string, number>;
  personalNotesPendingCount: number;
  canAccessExecutedWorks: boolean;
  canAccessSiteDeliverables: boolean;
  isViewOnly?: boolean;
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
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
    const badgeColor =
      item.badgeTone === 'rose'
        ? 'bg-rose-500 text-white'
        : item.badgeTone === 'amber'
          ? 'bg-amber-500 text-white'
          : 'bg-blue-600 text-white';

    return (
      <button
        key={item.id}
        type="button"
        title={isCollapsed ? item.label : undefined}
        onClick={() => handleMainNavClick(item.id)}
        className={`w-full flex items-center ${
          isCollapsed ? 'justify-center px-2' : 'justify-between px-3'
        } py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer relative group ${
          isActive
            ? 'bg-blue-600 text-white shadow-xs shadow-blue-600/20 dark:bg-[#F59E0B] dark:text-[#0A0A0A] dark:shadow-none'
            : 'text-slate-700 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1A1A1A] dark:hover:text-[#F4F4F5]'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Icon
            className={`w-4 h-4 shrink-0 ${
              isActive
                ? 'text-white dark:text-[#0A0A0A]'
                : 'text-slate-500 dark:text-[#A1A1AA] group-hover:text-blue-600 dark:group-hover:text-[#F59E0B]'
            }`}
          />
          {!isCollapsed && <span className="truncate">{item.label}</span>}
        </div>

        {!isCollapsed && typeof item.badge === 'number' && item.badge > 0 && (
          <span
            dir="ltr"
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums font-extrabold shrink-0 ${
              isActive ? 'bg-white/20 text-white dark:bg-[#0A0A0A]/20 dark:text-[#0A0A0A]' : badgeColor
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
    <div className="h-full flex flex-col bg-white dark:bg-[#0F0F0F] border-l border-[#D8E1EE] dark:border-[#262626] shadow-[-2px_0_12px_-4px_rgba(15,23,42,0.07)] dark:shadow-none select-none">
      {/* Sidebar Brand & Collapse Header */}
      <div
        className={`h-16 px-3.5 border-b border-slate-200 dark:border-[#262626] flex items-center shrink-0 ${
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
                <span className="text-[9.5px] font-mono font-bold text-[#A1A1AA] shrink-0">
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
              <div className="text-[10px] font-semibold text-slate-500 dark:text-[#A1A1AA] truncate flex items-center gap-1.5 mt-0.5">
                <span className="truncate">
                  {role === 'admin' ? 'لوحة الإدارة المركزية' : 'بوابة مهندس الموقع'}
                </span>
                {isViewOnly && (
                  <span
                    dir="ltr"
                    className="px-1.5 py-0.2 rounded bg-amber-100 dark:bg-[#F59E0B]/15 text-amber-800 dark:text-[#F59E0B] font-mono text-[9px] font-extrabold shrink-0"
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
                    ? 'bg-blue-50 dark:bg-[#F59E0B]/10 text-blue-700 dark:text-[#F59E0B] border border-blue-200/80 dark:border-[#F59E0B]/30'
                    : 'text-slate-700 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1A1A1A] dark:hover:text-[#F4F4F5]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FolderKanban
                    className={`w-4 h-4 shrink-0 ${
                      isAnyProjectSubTabActive
                        ? 'text-blue-600 dark:text-[#F59E0B]'
                        : 'text-slate-500 dark:text-[#A1A1AA]'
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
                          ? 'bg-blue-600 text-white dark:bg-[#F59E0B] dark:text-[#0A0A0A]'
                          : 'bg-slate-100 dark:bg-[#1A1A1A] text-slate-600 dark:text-[#A1A1AA]'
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
                <div className="mt-1.5 mr-2.5 pr-2.5 border-r-2 border-slate-200 dark:border-[#262626] space-y-1">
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
                                ? 'bg-blue-50/90 dark:bg-[#F59E0B]/10 text-blue-700 dark:text-[#F59E0B]'
                                : 'text-slate-700 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1A1A1A] dark:hover:text-[#F4F4F5]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  isProjectSelected
                                    ? 'bg-blue-600 dark:bg-[#F59E0B]'
                                    : project.status === 'active'
                                      ? 'bg-emerald-500 dark:bg-[#34D399]'
                                      : 'bg-slate-400'
                                }`}
                              />
                              <span className="truncate">{project.name}</span>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {projPendingDeliverables > 0 && (
                                <span
                                  dir="ltr"
                                  className="px-1.5 py-0.2 rounded bg-amber-100 dark:bg-[#F59E0B]/15 text-amber-800 dark:text-[#F59E0B] font-mono tabular-nums text-[10px] font-bold"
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
                            <div className="mr-2.5 pr-2.5 border-r border-slate-200 dark:border-[#262626] space-y-0.5 py-0.5">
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
                                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer ${
                                      isSubActive
                                        ? 'bg-blue-600 text-white shadow-2xs dark:bg-[#F59E0B] dark:text-[#0A0A0A] dark:shadow-none'
                                        : 'text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1A1A1A] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <SubIcon
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          isSubActive
                                            ? 'text-white dark:text-[#0A0A0A]'
                                            : 'text-slate-400 dark:text-[#71717A]'
                                        }`}
                                      />
                                      <span className="truncate">{sub.label}</span>
                                    </div>
                                    {showDeliverableBadge && (
                                      <span
                                        dir="ltr"
                                        className={`px-1.5 py-0.2 rounded font-mono tabular-nums text-[10px] font-bold shrink-0 ${
                                          isSubActive
                                            ? 'bg-white/20 text-white dark:bg-[#0A0A0A]/20 dark:text-[#0A0A0A]'
                                            : 'bg-amber-100 text-amber-800 dark:bg-[#F59E0B]/15 dark:text-[#F59E0B]'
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

            {canAccessTab(currentUser, 'project-reviews') &&
              renderMainNavButton({
                id: 'project-reviews',
                label: 'المراجعة والتقارير',
                icon: ClipboardCheck
              })}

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
                    ? 'bg-blue-50 dark:bg-[#F59E0B]/10 text-blue-700 dark:text-[#F59E0B] border border-blue-200/80 dark:border-[#F59E0B]/30'
                    : 'text-slate-700 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1A1A1A] dark:hover:text-[#F4F4F5]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FolderKanban
                    className={`w-4 h-4 shrink-0 ${
                      isAnyProjectSubTabActive
                        ? 'text-blue-600 dark:text-[#F59E0B]'
                        : 'text-slate-500 dark:text-[#A1A1AA]'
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
                          ? 'bg-blue-600 text-white dark:bg-[#F59E0B] dark:text-[#0A0A0A]'
                          : 'bg-slate-100 dark:bg-[#1A1A1A] text-slate-600 dark:text-[#A1A1AA]'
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
                <div className="mt-1.5 mr-2.5 pr-2.5 border-r-2 border-slate-200 dark:border-[#262626] space-y-1">
                  {sortedProjects.length > 6 && (
                    <div className="relative mb-1.5">
                      <input
                        type="text"
                        value={projectSearch}
                        onChange={(e) => setProjectSearch(e.target.value)}
                        placeholder="بحث سريع في المشاريع..."
                        className="w-full h-8 pr-7 pl-2 bg-slate-50 dark:bg-[#121212] border border-slate-200 dark:border-[#262626] rounded-lg text-[11px] text-slate-800 dark:text-[#F4F4F5] focus:outline-none focus:ring-1 focus:ring-blue-500 dark:focus:ring-[#F59E0B]"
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
                                ? 'bg-blue-50/90 dark:bg-[#F59E0B]/10 text-blue-700 dark:text-[#F59E0B]'
                                : 'text-slate-700 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1A1A1A] dark:hover:text-[#F4F4F5]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  isProjectSelected
                                    ? 'bg-blue-600 dark:bg-[#F59E0B]'
                                    : project.status === 'active'
                                      ? 'bg-emerald-500 dark:bg-[#34D399]'
                                      : 'bg-slate-400'
                                }`}
                              />
                              <span className="truncate">{project.name}</span>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {projPendingDeliverables > 0 && (
                                <span
                                  dir="ltr"
                                  className="px-1.5 py-0.2 rounded bg-amber-100 dark:bg-[#F59E0B]/15 text-amber-800 dark:text-[#F59E0B] font-mono tabular-nums text-[10px] font-bold"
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
                            <div className="mr-2.5 pr-2.5 border-r border-slate-200 dark:border-[#262626] space-y-0.5 py-0.5">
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
                                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer ${
                                      isSubActive
                                        ? 'bg-blue-600 text-white shadow-2xs dark:bg-[#F59E0B] dark:text-[#0A0A0A] dark:shadow-none'
                                        : 'text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1A1A1A] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <SubIcon
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          isSubActive
                                            ? 'text-white dark:text-[#0A0A0A]'
                                            : 'text-slate-400 dark:text-[#71717A]'
                                        }`}
                                      />
                                      <span className="truncate">{sub.label}</span>
                                    </div>
                                    {showDeliverableBadge && (
                                      <span
                                        dir="ltr"
                                        className={`px-1.5 py-0.2 rounded font-mono tabular-nums text-[10px] font-bold shrink-0 ${
                                          isSubActive
                                            ? 'bg-white/20 text-white dark:bg-[#0A0A0A]/20 dark:text-[#0A0A0A]'
                                            : 'bg-amber-100 text-amber-800 dark:bg-[#F59E0B]/15 dark:text-[#F59E0B]'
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

            {canAccessTab(currentUser, 'project-reviews') &&
              renderMainNavButton({
                id: 'project-reviews',
                label: 'المراجعة والتقارير',
                icon: ClipboardCheck
              })}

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
      <div className="shrink-0 border-t border-slate-200 dark:border-[#262626] px-2.5 py-3 space-y-1 bg-slate-50/70 dark:bg-[#0F0F0F]">
        {!isCollapsed && (
          <div className="px-3 pb-1 text-[10.5px] font-extrabold text-slate-400 dark:text-[#71717A] tracking-wide">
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
};
