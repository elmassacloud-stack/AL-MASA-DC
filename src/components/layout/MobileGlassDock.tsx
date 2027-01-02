import React, { useEffect, useMemo, useState } from 'react';
import {
  FileText,
  ClipboardPlus,
  BarChart3,
  Building2,
  CheckSquare
} from 'lucide-react';
import { UserProfile } from '../../types';
import { canAccessTab } from '../../utils/accessControl';

interface MobileGlassDockProps {
  currentUser: UserProfile;
  activeTab: string;
  isHidden: boolean;
  unreadNotificationsCount?: number;
  hasUrgentNotification?: boolean;
  pendingDeliverablesCount?: number;
  urgentIssuesCount?: number;
  openTasksCount: number;
  personalNotesPendingCount?: number;
  onSelectTab: (tabId: string) => void;
  onOpenSearch?: () => void;
  onOpenNotifications?: () => void;
  onOpenMenu: () => void;
}

interface DockItem {
  id: string;
  label: string;
  ariaLabel: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  isActive: boolean;
  dotTone?: 'amber' | 'rose' | null;
  onClick: () => void;
}

export const MobileGlassDock: React.FC<MobileGlassDockProps> = ({
  currentUser,
  activeTab,
  isHidden,
  openTasksCount,
  personalNotesPendingCount = 0,
  onSelectTab,
  onOpenMenu
}) => {
  const [isInputFocused, setIsInputFocused] = useState(false);

  // Hide the floating dock while typing in inputs/textareas so the virtual keyboard & save buttons stay clear
  useEffect(() => {
    const isEditableElement = (el: Element | null): boolean => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (tag === 'INPUT') {
        const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
        return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
      }
      return (el as HTMLElement).isContentEditable === true;
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (isEditableElement(e.target as Element | null)) {
        setIsInputFocused(true);
      }
    };

    const handleFocusOut = () => {
      window.setTimeout(() => {
        setIsInputFocused(isEditableElement(document.activeElement));
      }, 60);
    };

    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  const dockItems = useMemo<DockItem[]>(() => {
    const isAdmin = currentUser.role === 'admin';

    // 1. التقرير اليومي
    const dailyReportTab =
      !isAdmin && canAccessTab(currentUser, 'daily-report')
        ? 'daily-report'
        : canAccessTab(currentUser, 'reports')
          ? 'reports'
          : canAccessTab(currentUser, 'my-submissions')
            ? 'my-submissions'
            : null;

    // 2. تحليل اللوجات
    const logsAnalyticsTab = canAccessTab(currentUser, 'excel-logs-dashboard')
      ? 'excel-logs-dashboard'
      : canAccessTab(currentUser, 'excel-logs')
        ? 'excel-logs'
        : null;

    // 3. المشاريع
    const projectsTab = canAccessTab(currentUser, 'projects') ? 'projects' : null;

    // 4. المهام
    const tasksTab =
      isAdmin && canAccessTab(currentUser, 'tasks')
        ? 'tasks'
        : !isAdmin && canAccessTab(currentUser, 'my-tasks')
          ? 'my-tasks'
          : canAccessTab(currentUser, 'personal-notes')
            ? 'personal-notes'
            : null;

    const isDailyReportActive = ['daily-report', 'reports'].includes(activeTab);
    const isLogsAnalyticsActive = [
      'excel-logs-dashboard',
      'excel-logs',
      'excel-logs-upload-center'
    ].includes(activeTab);
    const isProjectsActive = ['projects', 'project-archive'].includes(activeTab);
    const isTasksActive = ['tasks', 'my-tasks', 'personal-notes'].includes(activeTab);

    return [
      {
        id: 'daily-report',
        label: 'التقرير اليومي',
        ariaLabel: 'التقرير اليومي',
        icon: !isAdmin && dailyReportTab === 'daily-report' ? ClipboardPlus : FileText,
        isActive: isDailyReportActive,
        dotTone: null,
        onClick: () => (dailyReportTab ? onSelectTab(dailyReportTab) : onOpenMenu())
      },
      {
        id: 'logs-analytics',
        label: 'تحليل اللوجات',
        ariaLabel: 'تحليل اللوجات',
        icon: BarChart3,
        isActive: isLogsAnalyticsActive,
        dotTone: null,
        onClick: () => (logsAnalyticsTab ? onSelectTab(logsAnalyticsTab) : onOpenMenu())
      },
      {
        id: 'projects',
        label: 'المشاريع',
        ariaLabel: 'المشاريع',
        icon: Building2,
        isActive: isProjectsActive,
        dotTone: null,
        onClick: () => (projectsTab ? onSelectTab(projectsTab) : onOpenMenu())
      },
      {
        id: 'tasks',
        label: 'المهام',
        ariaLabel:
          openTasksCount > 0 ? `المهام (${openTasksCount} مفتوحة)` : 'المهام',
        icon: CheckSquare,
        isActive: isTasksActive,
        dotTone: openTasksCount > 0 || personalNotesPendingCount > 0 ? 'amber' : null,
        onClick: () => (tasksTab ? onSelectTab(tasksTab) : onOpenMenu())
      }
    ];
  }, [
    currentUser,
    activeTab,
    openTasksCount,
    personalNotesPendingCount,
    onSelectTab,
    onOpenMenu
  ]);

  const activeIndex = dockItems.findIndex((item) => item.isActive);
  const shouldHide = isHidden || isInputFocused;

  return (
    <div
      className={`lg:hidden fixed inset-x-0 bottom-0 z-40 px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1 pointer-events-none transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
        shouldHide ? 'translate-y-24 opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      <nav
        aria-label="التنقل السريع"
        className="pointer-events-auto mx-auto w-full max-w-[360px] h-[60px] rounded-full p-1.5 bg-white/82 dark:bg-[#101319]/90 backdrop-blur-2xl backdrop-saturate-150 border border-slate-900/[0.10] dark:border-[#282E3A] shadow-[0_12px_34px_rgba(15,23,42,0.16),inset_0_1px_0_rgba(255,255,255,0.92)] dark:shadow-[0_16px_42px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.08)]"
      >
        <div className="relative grid grid-cols-4 h-full items-center">
          {/* Sliding Liquid Glass Active Bubble (RTL: index 0 starts from right) */}
          {activeIndex >= 0 && (
            <div
              aria-hidden="true"
              style={{ transform: `translateX(${-activeIndex * 100}%)` }}
              className={`absolute top-0 bottom-0 right-0 w-1/4 rounded-full border shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none pointer-events-none ${
                currentUser.role === 'admin'
                  ? 'bg-[#F5B301]/14 border-[#F5B301]/30 dark:bg-[#F5B301]/18 dark:border-[#F5B301]/40'
                  : 'bg-slate-900/[0.08] border-slate-900/[0.06] dark:bg-blue-500/15 dark:border-blue-400/25'
              }`}
            />
          )}

          {dockItems.map((item) => {
            const Icon = item.icon;
            const isAdminDock = currentUser.role === 'admin';
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                aria-label={item.ariaLabel}
                aria-current={item.isActive ? 'page' : undefined}
                title={item.ariaLabel}
                className={`relative z-10 h-full min-h-[46px] w-full rounded-full flex flex-col items-center justify-center gap-0.5 px-1 touch-manipulation cursor-pointer select-none transition-[transform,color] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 ${
                  isAdminDock ? 'focus-visible:ring-[#F5B301]/65' : 'focus-visible:ring-blue-500/60'
                } ${
                  item.isActive
                    ? isAdminDock
                      ? 'text-slate-900 dark:text-white'
                      : 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-[#9AA6B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                }`}
              >
                <span className="relative flex items-center justify-center">
                  <Icon
                    className={`transition-transform duration-150 ${
                      item.isActive ? 'w-[19px] h-[19px] scale-105' : 'w-[21px] h-[21px]'
                    }`}
                    strokeWidth={item.isActive ? 2.35 : 1.85}
                  />
                  {item.dotTone && (
                    <span
                      aria-hidden="true"
                      className={`absolute -top-0.5 -right-1 w-2.5 h-2.5 rounded-full ring-2 ring-white/95 dark:ring-[#101319] ${
                        item.dotTone === 'rose' ? 'bg-rose-500 dark:bg-rose-400' : 'bg-[#8B5CF6] dark:bg-violet-400'
                      }`}
                    />
                  )}
                </span>
                {item.isActive && (
                  <span className="text-[9.5px] font-bold leading-none tracking-tight whitespace-nowrap truncate max-w-[78px]">
                    {item.label}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
