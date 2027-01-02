/**
 * Centralized code-split screen loaders and smart prefetch utilities.
 * Keeps React.lazy() and hover/idle prefetching using the exact same chunk imports.
 */

export const screenLoaders = {
  // Admin screens
  dashboard: () =>
    import('../components/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
  reports: () =>
    import('../components/admin/AdminReportsView').then((m) => ({ default: m.AdminReportsView })),
  'submittal-tracker': () =>
    import('../components/admin/SubmittalTrackerView').then((m) => ({
      default: m.SubmittalTrackerView
    })),
  'excel-logs': () =>
    import('../components/admin/AdminExcelLogsView').then((m) => ({
      default: m.AdminExcelLogsView
    })),
  'excel-logs-dashboard': () =>
    import('../components/admin/ExcelLogsDashboardView').then((m) => ({
      default: m.ExcelLogsDashboardView
    })),
  'excel-logs-upload-center': () =>
    import('../components/admin/ExcelLogsUploadCenterView').then((m) => ({
      default: m.ExcelLogsUploadCenterView
    })),
  'project-archive': () =>
    import('../components/admin/ProjectArchiveView').then((m) => ({
      default: m.ProjectArchiveView
    })),
  issues: () =>
    import('../components/admin/AdminIssuesView').then((m) => ({ default: m.AdminIssuesView })),
  tasks: () =>
    import('../components/admin/AdminTasksView').then((m) => ({ default: m.AdminTasksView })),
  projects: () =>
    import('../components/admin/AdminProjectsView').then((m) => ({ default: m.AdminProjectsView })),
  users: () =>
    import('../components/admin/AdminUsersView').then((m) => ({ default: m.AdminUsersView })),
  'export-center': () =>
    import('../components/admin/ExportCenterView').then((m) => ({ default: m.ExportCenterView })),

  // Site user screens
  'daily-report': () =>
    import('../components/site/DailyReportForm').then((m) => ({ default: m.DailyReportForm })),
  'report-issue': () =>
    import('../components/site/IssueReportForm').then((m) => ({ default: m.IssueReportForm })),
  'my-submissions': () =>
    import('../components/site/MySubmissionsView').then((m) => ({ default: m.MySubmissionsView })),
  'my-tasks': () =>
    import('../components/site/MyTasksView').then((m) => ({ default: m.MyTasksView })),

  // Shared screens
  execution: () =>
    import('../components/common/ExecutionView').then((m) => ({
      default: m.ExecutionView
    })),
  'executed-works': () =>
    import('../components/common/ExecutedWorksView').then((m) => ({
      default: m.ExecutedWorksView
    })),
  'site-deliverables': () =>
    import('../components/common/SiteDeliverablesView').then((m) => ({
      default: m.SiteDeliverablesView
    })),
  'personal-notes': () =>
    import('../components/common/PersonalNotesView').then((m) => ({
      default: m.PersonalNotesView
    })),
  'my-expenses': () =>
    import('../components/common/MyExpensesView').then((m) => ({ default: m.MyExpensesView })),
  education: () =>
    import('../components/common/EducationHubView').then((m) => ({
      default: m.EducationHubView
    })),
  profile: () =>
    import('../components/common/UserProfileView').then((m) => ({
      default: m.UserProfileView
    }))
} as const;

export const modalLoaders = {
  notifications: () =>
    import('../components/common/NotificationsDrawer').then((m) => ({
      default: m.NotificationsDrawer
    })),
  settings: () =>
    import('../components/common/SettingsModal').then((m) => ({ default: m.SettingsModal })),
  share: () =>
    import('../components/common/ShareAppModal').then((m) => ({ default: m.ShareAppModal }))
} as const;

export type ScreenLoaderKey = keyof typeof screenLoaders;

const prefetchedTabs = new Set<string>();

function isSaveDataEnabled(): boolean {
  try {
    const nav = navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    };
    return Boolean(nav.connection?.saveData);
  } catch {
    return false;
  }
}

/**
 * Triggers a deduplicated background import for a given tab ID.
 * Safe to call repeatedly on hover, focus, or touch start.
 */
export function prefetchTab(tabId: string): void {
  if (!tabId || prefetchedTabs.has(tabId)) return;
  const loader = (screenLoaders as Record<string, (() => Promise<unknown>) | undefined>)[tabId];
  if (!loader) return;

  prefetchedTabs.add(tabId);
  void loader().catch(() => {
    // Allow retry if a transient network error occurred
    prefetchedTabs.delete(tabId);
  });
}

/**
 * Schedules gentle, staggered background prefetching of high-priority tabs
 * during browser idle time so switching tabs feels instantaneous.
 */
export function scheduleIdlePrefetch(tabIds: string[], initialDelayMs = 1800): () => void {
  if (typeof window === 'undefined' || tabIds.length === 0 || isSaveDataEnabled()) {
    return () => undefined;
  }

  let cancelled = false;
  const timers: number[] = [];
  const idleIds: number[] = [];

  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };

  const queue = tabIds.filter((id) => !prefetchedTabs.has(id));
  if (queue.length === 0) return () => undefined;

  const scheduleNext = (index: number) => {
    if (cancelled || index >= queue.length) return;
    const run = () => {
      if (cancelled) return;
      prefetchTab(queue[index]);
      const nextTimer = window.setTimeout(() => scheduleNext(index + 1), 650);
      timers.push(nextTimer);
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(run, { timeout: 2500 });
      idleIds.push(idleId);
    } else {
      const timerId = window.setTimeout(run, 150);
      timers.push(timerId);
    }
  };

  const startTimer = window.setTimeout(() => scheduleNext(0), initialDelayMs);
  timers.push(startTimer);

  return () => {
    cancelled = true;
    timers.forEach((id) => window.clearTimeout(id));
    if (typeof win.cancelIdleCallback === 'function') {
      idleIds.forEach((id) => win.cancelIdleCallback?.(id));
    }
  };
}
