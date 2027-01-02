import React, { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import {
  Loader2,
  BellRing,
  X,
  ArrowUpLeft,
  AlertTriangle,
  ChevronLeft,
  Building2,
  Eye
} from 'lucide-react';
import { Header } from './components/common/Header';
import {
  GlobalSearchBar,
  GlobalSearchResultTarget
} from './components/common/GlobalSearchBar';
import {
  AppSidebar,
  PROJECT_SUB_TABS,
  SITE_PROJECT_SUB_TABS,
  ProjectScopedTabId
} from './components/layout/AppSidebar';
import { MobileGlassDock } from './components/layout/MobileGlassDock';
import { LoginScreen } from './components/common/LoginScreen';
import { isAdminAuthoredReport } from './components/common/SeenStatusBadge';
import {
  screenLoaders,
  modalLoaders,
  prefetchTab,
  scheduleIdlePrefetch
} from './utils/screenPrefetch';
import { ExcelLogNavigationIntent } from './utils/excelLogAnalytics';

// Lazy-loaded drawers & modals (loaded only when opened)
const NotificationsDrawer = lazy(modalLoaders.notifications);
const SettingsModal = lazy(modalLoaders.settings);
const ShareAppModal = lazy(modalLoaders.share);

// Lazy-loaded role & shared views (code-split + prefetched on hover & idle)
const DailyReportForm = lazy(screenLoaders['daily-report']);
const IssueReportForm = lazy(screenLoaders['report-issue']);
const MySubmissionsView = lazy(screenLoaders['my-submissions']);
const MyTasksView = lazy(screenLoaders['my-tasks']);

const AdminDashboard = lazy(screenLoaders.dashboard);
const AdminIssuesView = lazy(screenLoaders.issues);
const AdminTasksView = lazy(screenLoaders.tasks);
const AdminUsersView = lazy(screenLoaders.users);
const AdminReportsView = lazy(screenLoaders.reports);
const SubmittalTrackerView = lazy(screenLoaders['submittal-tracker']);
const AdminProjectsView = lazy(screenLoaders.projects);
const ExportCenterView = lazy(screenLoaders['export-center']);
const AdminExcelLogsView = lazy(screenLoaders['excel-logs']);
const ExcelLogsDashboardView = lazy(screenLoaders['excel-logs-dashboard']);
const ExcelLogsUploadCenterView = lazy(screenLoaders['excel-logs-upload-center']);
const ProjectArchiveView = lazy(screenLoaders['project-archive']);

const ExecutionView = lazy(screenLoaders.execution);
const ExecutedWorksView = lazy(screenLoaders['executed-works']);
const SiteDeliverablesView = lazy(screenLoaders['site-deliverables']);
const PersonalNotesView = lazy(screenLoaders['personal-notes']);
const MyExpensesView = lazy(screenLoaders['my-expenses']);
const EducationHubView = lazy(screenLoaders.education);
const UserProfileView = lazy(screenLoaders.profile);

import { dataService } from './services/dataService';
import {
  subscribeToAuthState,
  signOutUser,
  isFirestoreQuotaExhausted,
  subscribeToFirestoreQuotaState
} from './services/firebase';
import {
  canAccessProject,
  canAccessProjectArchive,
  canAccessExecutedWorksTab,
  canAccessSiteDeliverablesTab,
  canAccessTab,
  getDefaultLandingTab,
  isArchivePilotProject,
  isProjectScopedTab,
  isViewOnlyUser,
  canExportPdf
} from './utils/accessControl';
import {
  showBrowserNotification,
  initNotificationAudioUnlock,
  playNotificationSoundForEvent,
  resolveNotificationSoundKind
} from './utils/browserNotifications';
import { applyBrandColorToDocument } from './utils/brandTheme';
import {
  UserProfile,
  NotificationPreferences,
  Project,
  DailyReport,
  IssueReport,
  ProjectTask,
  AppNotification,
  ExecutedWork,
  BoqWorkItem,
  ExecutionIrRecord,
  SiteDeliverable,
  PersonalNote,
  PersonalExpense,
  SharedExcelLogFile
} from './types';
import { getTodayDateStr } from './seedData';

export default function App() {
  // Theme state
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('dc_theme');
      if (saved) return saved === 'dark';
    } catch {
      // ignore storage errors
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  // Firebase Auth Gate State (No dashboard access until authenticated & authorized)
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authTimedOut, setAuthTimedOut] = useState<boolean>(false);
  const [authRetryTick, setAuthRetryTick] = useState<number>(0);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [quotaExhausted, setQuotaExhausted] = useState<boolean>(() => isFirestoreQuotaExhausted());

  // Active navigation tab & selected project scope (for 3-level sidebar accordion)
  const [activeTab, setActiveTab] = useState<string>('daily-report');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectSelectionTick, setProjectSelectionTick] = useState<number>(0);
  const [pendingOpenReport, setPendingOpenReport] = useState<{
    reportId: string;
    projectId: string;
    submittalNumber?: string;
    tick: number;
  } | null>(null);
  const [pendingSearchTarget, setPendingSearchTarget] = useState<{
    tabId: string;
    projectId?: string;
    taskId?: string;
    queryHint?: string;
    section?: 'boq' | 'daily';
    logId?: string;
    sheetIndex?: number;
    sheetName?: string;
    tick: number;
  } | null>(null);
  const [dashboardExcelLogIntent, setDashboardExcelLogIntent] =
    useState<ExcelLogNavigationIntent | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('dc_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);

  // Live collections state
  const [projects, setProjects] = useState<Project[]>(() => dataService.getProjects());
  const [reports, setReports] = useState<DailyReport[]>(() => dataService.getReports());
  const [issues, setIssues] = useState<IssueReport[]>(() => dataService.getIssues());
  const [tasks, setTasks] = useState<ProjectTask[]>(() => dataService.getTasks());
  const [executedWorks, setExecutedWorks] = useState<ExecutedWork[]>(() =>
    dataService.getExecutedWorks()
  );
  const [boqItems, setBoqItems] = useState<BoqWorkItem[]>(() =>
    dataService.getBoqItems()
  );
  const [executionIrRecords, setExecutionIrRecords] = useState<ExecutionIrRecord[]>(() =>
    dataService.getExecutionIrRecords()
  );
  const [siteDeliverables, setSiteDeliverables] = useState<SiteDeliverable[]>(() =>
    dataService.getSiteDeliverables()
  );
  const [users, setUsers] = useState<UserProfile[]>(() => dataService.getUsers());
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    dataService.getNotifications(null)
  );
  const [personalNotes, setPersonalNotes] = useState<PersonalNote[]>(() =>
    dataService.getPersonalNotes()
  );
  const [personalExpenses, setPersonalExpenses] = useState<PersonalExpense[]>(() =>
    dataService.getPersonalExpenses()
  );
  const [sharedLogs, setSharedLogs] = useState<SharedExcelLogFile[]>(() =>
    dataService.getSharedExcelLogs()
  );
  const [stalledDays, setStalledDays] = useState<number>(() =>
    dataService.getStalledDaysThreshold()
  );
  const [cutoffHour, setCutoffHour] = useState<number>(() =>
    dataService.getCutoffHour()
  );
  const [brandColor, setBrandColor] = useState<string>(() => {
    const initial = dataService.getBrandColor();
    applyBrandColorToDocument(initial);
    return initial;
  });

  // Modals & Live Toast state
  const [isNotificationsOpen, setIsNotificationsOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isShareOpen, setIsShareOpen] = useState<boolean>(false);
  const [liveToast, setLiveToast] = useState<AppNotification | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const autoInitSiteProjectUidRef = useRef<string | null>(null);

  // Sync dark mode class with HTML element & keep brand/browser chrome synchronized
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      try {
        localStorage.setItem('dc_theme', 'dark');
      } catch {
        // ignore storage errors
      }
    } else {
      document.documentElement.classList.remove('dark');
      try {
        localStorage.setItem('dc_theme', 'light');
      } catch {
        // ignore storage errors
      }
    }
    applyBrandColorToDocument(brandColor);
  }, [darkMode, brandColor]);

  // Subscribe to global Firestore daily write quota exhaustion state
  useEffect(() => {
    setQuotaExhausted(isFirestoreQuotaExhausted());
    return subscribeToFirestoreQuotaState((exhausted) => {
      setQuotaExhausted(exhausted);
    });
  }, []);

  // Listen to Firebase Auth State with 15s safety & profile resolution timeouts
  useEffect(() => {
    let active = true;
    let authStateReceived = false;
    const AUTH_TIMEOUT_MS = 15000;

    const authInitSafetyTimer = window.setTimeout(() => {
      if (!active || authStateReceived) return;
      setAuthError('تعذر التحقق من صلاحيات الحساب. يرجى المحاولة مرة أخرى.');
      setAuthTimedOut(true);
      setAuthChecking(false);
    }, AUTH_TIMEOUT_MS);

    const unsubscribeAuth = subscribeToAuthState(async (firebaseUser) => {
      if (!active) return;
      authStateReceived = true;
      window.clearTimeout(authInitSafetyTimer);

      if (!firebaseUser) {
        dataService.clearSession();
        setCurrentUser(null);
        setAuthTimedOut(false);
        setAuthChecking(false);
        return;
      }

      setAuthChecking(true);
      let profileTimeoutId: number | null = null;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          profileTimeoutId = window.setTimeout(() => {
            reject(new Error('AUTH_PROFILE_TIMEOUT'));
          }, AUTH_TIMEOUT_MS);
        });
        const resolvedProfile = await Promise.race([
          dataService.resolveAuthenticatedProfile(firebaseUser),
          timeoutPromise
        ]);
        if (!active) return;
        const landingTab = getDefaultLandingTab(resolvedProfile);
        prefetchTab(landingTab);
        setAuthError(null);
        setAuthTimedOut(false);
        setCurrentUser(resolvedProfile);
        setActiveTab(landingTab);
      } catch (err) {
        if (!active) return;
        const code = err instanceof Error ? err.message : '';
        if (code === 'AUTH_PROFILE_TIMEOUT') {
          setAuthError('تعذر التحقق من صلاحيات الحساب. يرجى المحاولة مرة أخرى.');
          setAuthTimedOut(true);
          setCurrentUser(null);
        } else if (code === 'ACCOUNT_DISABLED') {
          setAuthError('هذا الحساب معطل حالياً. يرجى التواصل مع مسؤول النظام لإعادة التفعيل.');
          setAuthTimedOut(false);
          await signOutUser().catch(() => undefined);
          dataService.clearSession();
          setCurrentUser(null);
        } else if (code === 'SESSION_REVOKED_REMOTE') {
          setAuthError('تم تسجيل الخروج من هذا الجهاز لأنك قمت بإنهاء الجلسات من جهاز آخر.');
          setAuthTimedOut(false);
          await signOutUser().catch(() => undefined);
          dataService.clearSession('manual');
          setCurrentUser(null);
        } else if (code === 'ACCOUNT_NOT_AUTHORIZED') {
          setAuthError('هذا الحساب غير مسجل أو تم حذفه من قبل مسؤول النظام.');
          setAuthTimedOut(false);
          await signOutUser().catch(() => undefined);
          dataService.clearSession('manual');
          setCurrentUser(null);
        } else {
          setAuthError('تعذر التحقق من صلاحيات الحساب. يرجى المحاولة مرة أخرى.');
          setAuthTimedOut(true);
          setCurrentUser(null);
        }
      } finally {
        if (profileTimeoutId !== null) {
          window.clearTimeout(profileTimeoutId);
        }
        if (active) setAuthChecking(false);
      }
    });

    return () => {
      active = false;
      window.clearTimeout(authInitSafetyTimer);
      unsubscribeAuth();
      dataService.stopRealtimeSync();
    };
  }, [authRetryTick]);

  const handleRetryAuth = () => {
    setAuthError(null);
    setAuthTimedOut(false);
    setAuthChecking(true);
    setAuthRetryTick((prev) => prev + 1);
  };

  // Subscribe to reactive data store changes
  useEffect(() => {
    const unsubscribe = dataService.subscribe(() => {
      const activeUser = dataService.getCurrentUser();
      setProjects(dataService.getProjects());
      setReports(dataService.getReports());
      setIssues(dataService.getIssues());
      setTasks(dataService.getTasks());
      setExecutedWorks(dataService.getExecutedWorks());
      setBoqItems(dataService.getBoqItems());
      setExecutionIrRecords(dataService.getExecutionIrRecords());
      setSiteDeliverables(dataService.getSiteDeliverables());
      setUsers(dataService.getUsers());
      setNotifications(dataService.getNotifications(activeUser));
      setPersonalNotes(dataService.getPersonalNotes(activeUser?.id));
      setPersonalExpenses(dataService.getPersonalExpenses(activeUser));
      setSharedLogs(dataService.getSharedExcelLogs());
      setStalledDays(dataService.getStalledDaysThreshold());
      setCutoffHour(dataService.getCutoffHour());
      setBrandColor(dataService.getBrandColor());
      setCurrentUser((prev) => {
        if (prev && !activeUser) {
          const reason = dataService.consumeSessionRevocationReason();
          if (reason === 'signed_out_elsewhere') {
            signOutUser().catch(() => undefined);
            setAuthError('تم تسجيل الخروج من هذا الجهاز لأنك قمت بإنهاء الجلسات من جهاز آخر.');
          } else if (reason === 'disabled_or_deleted') {
            signOutUser().catch(() => undefined);
            setAuthError('تم تحديث حالة حسابك أو إيقافه من قبل مسؤول النظام.');
          }
          return null;
        }
        if (prev && activeUser && JSON.stringify(prev) === JSON.stringify(activeUser)) {
          return prev;
        }
        return activeUser;
      });
    });
    return unsubscribe;
  }, []);

  // Redirect away from removed or restricted tabs immediately if permissions change,
  // and guard direct URL access to the admin-only "dashboard" (المؤشرات) route.
  useEffect(() => {
    if (!currentUser) return;

    const searchParams = new URLSearchParams(window.location.search);
    const urlRequestsDashboard =
      window.location.pathname.toLowerCase().includes('/dashboard') ||
      window.location.hash.toLowerCase().replace(/^#\/?/, '') === 'dashboard' ||
      searchParams.get('tab') === 'dashboard';

    const blockedFromDashboard =
      (activeTab === 'dashboard' || urlRequestsDashboard) &&
      (currentUser.role !== 'admin' || !canAccessTab(currentUser, 'dashboard'));

    const selectedProjectForGuard = selectedProjectId
      ? projects.find((p) => p.id === selectedProjectId) || null
      : null;
    const blockedFromProjectArchive =
      activeTab === 'project-archive' &&
      !canAccessProjectArchive(currentUser, selectedProjectForGuard);

    if (blockedFromDashboard || blockedFromProjectArchive || !canAccessTab(currentUser, activeTab)) {
      const nextTab = getDefaultLandingTab(currentUser);
      setActiveTab(nextTab);
      if (urlRequestsDashboard && blockedFromDashboard) {
        try {
          window.history.replaceState(null, '', '/');
        } catch {
          // ignore history errors in sandboxed iframes
        }
      }
      if (
        isProjectScopedTab(nextTab) &&
        nextTab !== 'reports' &&
        nextTab !== 'submittal-tracker' &&
        !selectedProjectId
      ) {
        const accessible = projects
          .filter((p) => canAccessProject(currentUser, p.id))
          .sort((a, b) => {
            if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
            return a.name.localeCompare(b.name, 'ar');
          });
        if (accessible.length > 0) {
          setSelectedProjectId(accessible[0].id);
        }
      }
    }
  }, [currentUser, activeTab, projects, selectedProjectId]);

  // Auto-select the first assigned project on initial login when landing on a strictly project-scoped tab
  useEffect(() => {
    if (!currentUser) {
      autoInitSiteProjectUidRef.current = null;
      return;
    }
    if (autoInitSiteProjectUidRef.current === currentUser.id) return;
    if (activeTab === 'reports' || activeTab === 'submittal-tracker') return;
    if (currentUser.role !== 'site' && !isProjectScopedTab(activeTab)) return;
    const accessible = projects
      .filter((p) => canAccessProject(currentUser, p.id))
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return a.name.localeCompare(b.name, 'ar');
      });
    if (accessible.length === 0) return;
    autoInitSiteProjectUidRef.current = currentUser.id;
    setSelectedProjectId((prev) => prev || accessible[0].id);
  }, [currentUser, projects, activeTab]);

  // Unlock Web Audio on first user interaction so live real-time alerts play reliably
  useEffect(() => {
    return initNotificationAudioUnlock();
  }, []);

  // Real-time live notifications (in-app toast + distinct instant audio + Web Notification)
  useEffect(() => {
    if (!currentUser) return;
    const unsubscribeLive = dataService.subscribeToLiveNotifications((notif) => {
      const soundKind = playNotificationSoundForEvent(notif);
      setLiveToast(notif);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const durationMs = soundKind === 'urgent_issue' ? 11000 : 7500;
      toastTimerRef.current = window.setTimeout(() => {
        setLiveToast(null);
        toastTimerRef.current = null;
      }, durationMs);

      showBrowserNotification(
        notif.title,
        notif.message,
        () => {
          dataService.markNotificationAsRead(notif.id);
          if (notif.linkTab) {
            setActiveTab(notif.linkTab);
          } else {
            setIsNotificationsOpen(true);
          }
        },
        { requireInteraction: soundKind === 'urgent_issue' }
      );
    });

    return () => {
      unsubscribeLive();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, [currentUser?.id]);

  // Preload shared Excel log metadata after initial screen settles so header search covers uploaded logs
  // without competing with critical startup rendering
  useEffect(() => {
    if (!currentUser) return;
    const canSeeLogs =
      currentUser.role === 'admin' ||
      canAccessTab(currentUser, 'excel-logs') ||
      canAccessTab(currentUser, 'excel-logs-dashboard') ||
      canAccessTab(currentUser, 'excel-logs-upload-center');
    if (!canSeeLogs) return;
    const timer = window.setTimeout(() => {
      void dataService.fetchSharedExcelLogsFromFirestore().catch(() => undefined);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [currentUser?.id, currentUser?.role]);

  // Smart idle background prefetch for the user's most-used next tabs
  useEffect(() => {
    if (!currentUser) return;
    const candidateTabs =
      currentUser.role === 'admin'
        ? [
            'reports',
            'execution',
            'excel-logs-dashboard',
            'excel-logs',
            'tasks',
            'issues',
            'submittal-tracker'
          ]
        : [
            'my-submissions',
            'execution',
            'reports',
            'my-tasks',
            'site-deliverables',
            'executed-works',
            'excel-logs'
          ];
    const allowedTabs = candidateTabs.filter(
      (tabId) => tabId !== activeTab && canAccessTab(currentUser, tabId)
    );
    return scheduleIdlePrefetch(allowedTabs, 1600);
  }, [currentUser?.id, currentUser?.role]);

  // Background delivery receipts (✓) when a site user has the app open and visible
  useEffect(() => {
    if (!currentUser || currentUser.role !== 'site') return;

    const markVisibleDeliveries = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const undeliveredTaskIds = tasks
        .filter(
          (t) =>
            canAccessProject(currentUser, t.projectId) &&
            (!t.assignedToUserId || t.assignedToUserId === currentUser.id) &&
            !t.seenBy?.[currentUser.id] &&
            !t.deliveredBy?.[currentUser.id]
        )
        .map((t) => t.id);

      if (undeliveredTaskIds.length > 0) {
        void dataService.markTasksAsDelivered(undeliveredTaskIds, currentUser);
      }

      const undeliveredAdminReportIds = reports
        .filter(
          (r) =>
            canAccessProject(currentUser, r.projectId) &&
            isAdminAuthoredReport(r, users) &&
            !r.seenBy?.[currentUser.id] &&
            !r.deliveredBy?.[currentUser.id]
        )
        .map((r) => r.id);

      if (undeliveredAdminReportIds.length > 0) {
        void dataService.markReportsAsDelivered(undeliveredAdminReportIds, currentUser);
      }

      const announcementsList = dataService.getAnnouncements();
      const undeliveredAnnouncementIds = announcementsList
        .filter((a) => {
          const targetsUser =
            !Array.isArray(a.targetProjects) ||
            a.targetProjects.length === 0 ||
            a.targetProjects.some((pid) => canAccessProject(currentUser, pid));
          return (
            targetsUser &&
            !a.seenBy?.[currentUser.id] &&
            !a.deliveredBy?.[currentUser.id]
          );
        })
        .map((a) => a.id);

      if (undeliveredAnnouncementIds.length > 0) {
        void dataService.markAnnouncementsAsDelivered(undeliveredAnnouncementIds, currentUser);
      }
    };

    markVisibleDeliveries();
    document.addEventListener('visibilitychange', markVisibleDeliveries);
    return () => {
      document.removeEventListener('visibilitychange', markVisibleDeliveries);
    };
  }, [currentUser, tasks, reports, users]);

  const handleLogout = async () => {
    setIsNotificationsOpen(false);
    setIsSettingsOpen(false);
    setIsShareOpen(false);
    setIsMobileSidebarOpen(false);
    setSelectedProjectId(null);
    setLiveToast(null);
    setAuthError(null);
    dataService.clearSession();
    setCurrentUser(null);
    await signOutUser().catch(() => undefined);
  };

  const handleToggleSidebarCollapse = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('dc_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleNavigateGlobalTab = useCallback(
    (tabId: string) => {
      if (currentUser && !canAccessTab(currentUser, tabId)) return;
      setDashboardExcelLogIntent(null);
      setSelectedProjectId(null);
      setProjectSelectionTick((prev) => prev + 1);
      setActiveTab(tabId);
    },
    [currentUser]
  );

  const handleSelectProjectTab = useCallback(
    (projectId: string, tabId: ProjectScopedTabId) => {
      if (currentUser && !canAccessTab(currentUser, tabId)) return;
      if (tabId === 'project-archive') {
        const targetProject = projects.find((p) => p.id === projectId) || null;
        if (!canAccessProjectArchive(currentUser, targetProject)) return;
      }
      setDashboardExcelLogIntent(null);
      setSelectedProjectId(projectId);
      setProjectSelectionTick((prev) => prev + 1);
      setActiveTab(tabId);
    },
    [currentUser, projects]
  );

  const handleOpenExcelLogFromDashboard = useCallback(
    (intent: ExcelLogNavigationIntent) => {
      if (currentUser && !canAccessTab(currentUser, 'excel-logs')) return;
      setPendingSearchTarget(null);
      setDashboardExcelLogIntent(intent);
      if (intent.isStandalone) {
        setSelectedProjectId(null);
      } else {
        setSelectedProjectId(intent.projectId);
      }
      setProjectSelectionTick((prev) => prev + 1);
      setActiveTab('excel-logs');
      setIsMobileSidebarOpen(false);
    },
    [currentUser]
  );

  const handleCloseMobileSidebar = useCallback(() => {
    setIsMobileSidebarOpen(false);
  }, []);

  const handleSelectGlobalSearchResult = (target: GlobalSearchResultTarget) => {
    if (!currentUser || !canAccessTab(currentUser, target.tabId)) return;
    setDashboardExcelLogIntent(null);

    const tick = Date.now();
    if (target.projectId && isProjectScopedTab(target.tabId)) {
      if (!canAccessProject(currentUser, target.projectId)) return;
      setSelectedProjectId(target.projectId);
      setProjectSelectionTick((prev) => prev + 1);
    } else if (!isProjectScopedTab(target.tabId)) {
      setSelectedProjectId(null);
      setProjectSelectionTick((prev) => prev + 1);
    }

    if (target.reportId && target.projectId && target.tabId === 'reports') {
      setPendingOpenReport({
        reportId: target.reportId,
        projectId: target.projectId,
        submittalNumber: target.submittalNumber,
        tick
      });
    } else {
      setPendingOpenReport(null);
    }

    setPendingSearchTarget({
      tabId: target.tabId,
      projectId: target.projectId,
      taskId: target.taskId,
      queryHint: target.queryHint,
      section: target.section,
      logId: target.logId,
      sheetIndex: target.sheetIndex,
      sheetName: target.sheetName,
      tick
    });

    setActiveTab(target.tabId);
    setIsMobileSidebarOpen(false);
  };

  const handleToggleDarkMode = () => {
    setDarkMode((prev) => !prev);
  };

  const handleUpdateStalledDays = (days: number) => {
    dataService.setStalledDaysThreshold(days);
    setStalledDays(days);
  };

  const handleUpdateCutoffHour = (hour: number) => {
    dataService.setCutoffHour(hour);
    setCutoffHour(hour);
  };

  const handleResetSeedData = async () => {
    await dataService.resetToSeed();
  };

  const handleUpdateNotificationPreferences = async (
    prefs: NotificationPreferences
  ): Promise<boolean> => {
    return dataService.updateMyNotificationPreferences(prefs);
  };

  const handleUpdateBrandColor = async (hex: string): Promise<boolean> => {
    const ok = await dataService.saveBrandColor(hex);
    if (ok) {
      setBrandColor(dataService.getBrandColor());
    }
    return ok;
  };

  // Memoized derived sidebar/badge counts so unrelated collection updates avoid recomputing & re-rendering
  const urgentIssuesCount = useMemo(() => {
    if (!currentUser) return 0;
    return issues.filter(
      (i) => i.priority === 'urgent' && i.status !== 'resolved' && canAccessProject(currentUser, i.projectId)
    ).length;
  }, [issues, currentUser]);

  const userOpenTasksCount = useMemo(() => {
    if (!currentUser) return 0;
    return tasks.filter(
      (t) =>
        t.status !== 'done' &&
        canAccessProject(currentUser, t.projectId) &&
        (currentUser.role === 'admin' || !t.assignedToUserId || t.assignedToUserId === currentUser.id)
    ).length;
  }, [tasks, currentUser]);

  const { pendingDeliverablesCount, pendingDeliverablesByProject } = useMemo(() => {
    if (!currentUser) {
      return {
        pendingDeliverablesCount: 0,
        pendingDeliverablesByProject: {} as Record<string, number>
      };
    }
    let count = 0;
    const byProject: Record<string, number> = {};
    siteDeliverables.forEach((d) => {
      if (
        d.status === 'pending_receipt' &&
        (d.senderId === currentUser.id || canAccessProject(currentUser, d.projectId))
      ) {
        count += 1;
        byProject[d.projectId] = (byProject[d.projectId] || 0) + 1;
      }
    });
    return { pendingDeliverablesCount: count, pendingDeliverablesByProject: byProject };
  }, [siteDeliverables, currentUser]);

  const personalNotesPendingCount = useMemo(() => {
    if (!currentUser) return 0;
    const todayDateStr = getTodayDateStr();
    return personalNotes.filter(
      (n) => n.userId === currentUser.id && !n.isCompleted && n.noteDate <= todayDateStr
    ).length;
  }, [personalNotes, currentUser]);

  const sidebarProjects = useMemo(() => {
    if (!currentUser) return [] as Project[];
    return currentUser.role === 'admin'
      ? projects
      : projects.filter((p) => canAccessProject(currentUser, p.id));
  }, [projects, currentUser]);

  const handleOpenSubmittalTrackerProject = useCallback((projectId?: string) => {
    if (projectId) {
      setSelectedProjectId(projectId);
      setProjectSelectionTick((t) => t + 1);
    }
    setActiveTab('submittal-tracker');
    setIsMobileSidebarOpen(false);
  }, []);

  // Loading Screen while resolving Firebase Auth session
  if (authChecking) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#E9EEF5] dark:bg-[#0B0C0E] text-slate-800 dark:text-[#F4F4F6] p-4">
        <div className="flex flex-col items-center mb-5">
          <img
            src="/assets/aistudio/Generated_Image_December_25__2026_-_1_46PM_13d69df3.png"
            alt="TieMAS"
            className="hidden dark:block h-14 sm:h-16 w-auto max-w-[230px] object-contain select-none"
          />
          <img
            src="/assets/tiemas-logo-light.png"
            alt="TieMAS"
            className="block dark:hidden h-14 sm:h-16 w-auto max-w-[230px] object-contain select-none"
          />
          <span
            dir="ltr"
            className="mt-2 font-mono text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full font-bold tracking-wider bg-white text-blue-700 border border-[#D8E1EE] shadow-xs dark:bg-[#1E2027] dark:text-[#D6D8DE] dark:border-[#363944] dark:shadow-none"
          >
            DC DEPARTMENT
          </span>
        </div>
        <div className="flex items-center gap-2.5 text-sm font-bold text-slate-700 dark:text-[#A3A6B0]">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-[#D6D8DE]" />
          <span>جاري التحقق من جلسة الدخول والصلاحيات...</span>
        </div>
      </div>
    );
  }

  const quotaBanner = quotaExhausted ? (
    <div
      role="status"
      aria-live="polite"
      className="w-full bg-violet-50 dark:bg-violet-950/90 border-b border-violet-200 dark:border-violet-800 px-4 py-2 text-violet-900 dark:text-violet-200 text-xs sm:text-sm font-bold flex items-center justify-center gap-2"
    >
      <AlertTriangle className="w-4 h-4 shrink-0 text-violet-600 dark:text-violet-400" />
      <span>قاعدة البيانات وصلت الحد اليومي للكتابة</span>
    </div>
  ) : null;

  // Strict Auth Gate: Show ONLY LoginScreen when unauthenticated
  if (!currentUser) {
    return (
      <>
        {quotaBanner}
        <LoginScreen
          darkMode={darkMode}
          onToggleDarkMode={handleToggleDarkMode}
          externalError={authError}
          onClearExternalError={() => {
            setAuthError(null);
            setAuthTimedOut(false);
          }}
          onRetryAuth={authTimedOut ? handleRetryAuth : undefined}
        />
      </>
    );
  }

  const canAccessExecutedWorks = canAccessExecutedWorksTab(currentUser);
  const canAccessSiteDeliverables = canAccessSiteDeliverablesTab(currentUser);
  const isViewOnly = isViewOnlyUser(currentUser);

  // Ensure selectedProjectId remains valid if projects update
  const activeSelectedProject = selectedProjectId
    ? projects.find((p) => p.id === selectedProjectId) || null
    : null;
  const effectiveProjectId = activeSelectedProject ? activeSelectedProject.id : null;

  const TAB_LABELS: Record<string, string> = {
    dashboard: 'المؤشرات',
    reports: 'التقارير',
    'site-deliverables': 'استلامات الموقع',
    'executed-works': 'الأعمال المنفذة',
    execution: 'التنفيذ',
    'submittal-tracker': 'تتبع التقديمات',
    'excel-logs': 'شيت اللوج',
    'excel-logs-dashboard': 'لوحة تحليل اللوجات',
    'excel-logs-upload-center': 'مركز رفع اللوجات',
    'project-archive': 'أرشيف المشروع',
    issues: 'المشكلات',
    tasks: 'المهام',
    projects: 'إدارة المشاريع',
    users: 'إدارة المستخدمين',
    'export-center': 'مركز التصدير',
    education: 'تعليمي',
    'personal-notes': 'مهامي الشخصية',
    'my-expenses': 'مصاريفي',
    profile: 'ملفي الشخصي',
    'daily-report': 'التقرير اليومي',
    'report-issue': 'إبلاغ عن عائق',
    'my-submissions': 'تقديماتي',
    'my-tasks': 'المهام'
  };

  const activeSubTabInfo = (
    currentUser.role === 'admin' ? PROJECT_SUB_TABS : SITE_PROJECT_SUB_TABS
  ).find((t) => t.id === activeTab);

  return (
    <div className="min-h-[100dvh] flex flex-col overflow-x-clip bg-[#E9EEF5] dark:bg-[#0B0C0E] text-slate-800 dark:text-[#F4F4F6] transition-colors font-sans antialiased">
      {/* Right Vertical Collapsible Sidebar (RTL) */}
      <AppSidebar
        currentUser={currentUser}
        role={currentUser.role}
        activeTab={activeTab}
        selectedProjectId={effectiveProjectId}
        projects={sidebarProjects}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={handleToggleSidebarCollapse}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={handleCloseMobileSidebar}
        onSelectTab={handleNavigateGlobalTab}
        onSelectProjectTab={handleSelectProjectTab}
        onPrefetchTab={prefetchTab}
        urgentIssuesCount={urgentIssuesCount}
        openTasksCount={userOpenTasksCount}
        pendingDeliverablesCount={pendingDeliverablesCount}
        pendingDeliverablesByProject={pendingDeliverablesByProject}
        personalNotesPendingCount={personalNotesPendingCount}
        canAccessExecutedWorks={canAccessExecutedWorks}
        canAccessSiteDeliverables={canAccessSiteDeliverables}
        isViewOnly={isViewOnly}
      />

      {/* Main Content Shell (offset on right in RTL to clear fixed sidebar) */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-[margin] duration-200 ease-out ${
          isSidebarCollapsed ? 'lg:mr-[72px]' : 'lg:mr-[280px]'
        }`}
      >
        {quotaBanner}

        {/* Minimal Top Application Header */}
        <Header
          currentUser={currentUser}
          activeTab={activeTab}
          onNavigateTab={handleNavigateGlobalTab}
          darkMode={darkMode}
          onToggleDarkMode={handleToggleDarkMode}
          brandColor={brandColor}
          onSelectBrandColor={(hex) => {
            setBrandColor(hex);
            void handleUpdateBrandColor(hex);
          }}
          onOpenNotifications={() => setIsNotificationsOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onLogout={handleLogout}
          onOpenShare={() => setIsShareOpen(true)}
          notifications={notifications}
          onOpenMobileMenu={() => setIsMobileSidebarOpen(true)}
          searchSlot={
            <GlobalSearchBar
              currentUser={currentUser}
              projects={projects}
              reports={reports}
              sharedLogs={sharedLogs}
              onSelectResult={handleSelectGlobalSearchResult}
            />
          }
        />

        {/* Compact Breadcrumb Bar (always visible on desktop; on mobile only when drilling into a specific project) */}
        <div
          className={`${
            activeSelectedProject && activeSubTabInfo ? 'block' : 'hidden lg:block'
          } bg-white dark:bg-[#0E0F12] border-b border-[#D8E1EE] dark:border-[#2A2B30] shadow-[0_1px_4px_rgba(15,23,42,0.04)] dark:shadow-none px-2.5 sm:px-5 lg:px-6 py-2 sm:py-2.5`}
        >
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 text-xs sm:text-sm">
              {activeSelectedProject && activeSubTabInfo ? (
                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                  <span className="text-slate-500 dark:text-[#A3A6B0] font-semibold">
                    المشاريع
                  </span>
                  <ChevronLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-blue-50 dark:bg-[#1E2027] text-blue-700 dark:text-[#F4F4F6] border border-blue-200/80 dark:border-[#363944] font-extrabold truncate max-w-[200px] sm:max-w-xs">
                    <Building2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{activeSelectedProject.name}</span>
                  </span>
                  <ChevronLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="font-extrabold text-slate-900 dark:text-[#F4F4F6]">
                    {activeSubTabInfo.label}
                  </span>
                </div>
              ) : (
                <span className="font-extrabold text-slate-800 dark:text-[#F4F4F6] truncate">
                  {TAB_LABELS[activeTab] || activeTab}
                </span>
              )}
            </div>

            {activeSelectedProject && activeSubTabInfo && (
              <button
                type="button"
                onClick={() => {
                  setSelectedProjectId(null);
                  setProjectSelectionTick((prev) => prev + 1);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] text-slate-700 dark:text-[#F4F4F6] text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                <span>عرض كافة المشاريع</span>
              </button>
            )}
          </div>
        </div>

        {/* Read-Only (VIEW) Mode Banner */}
        {isViewOnly && (
          <div
            role="status"
            className="bg-violet-50/90 dark:bg-violet-950/50 border-b border-violet-200 dark:border-violet-800/80 px-2.5 sm:px-5 lg:px-6 py-2"
          >
            <div className="w-full flex items-center gap-2 text-xs font-bold text-violet-900 dark:text-violet-200">
              <Eye className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
              <span>
                وضع القراءة فقط (VIEW) — يمكنك استعراض وتصفية وتصدير كافة التقارير والبيانات المصرح بها دون إمكانية الإضافة أو التعديل أو الحذف.
              </span>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <main className="flex-1 w-full px-2.5 py-2.5 sm:px-5 sm:py-5 lg:px-6 lg:py-6 transition-all pb-28 sm:pb-28 lg:pb-12 dc-main-fluid">
          <Suspense
            fallback={
              <div className="flex flex-col items-center justify-center py-20 gap-3 text-slate-600 dark:text-slate-300">
                <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                <span className="text-sm font-semibold">جاري تحميل الشاشة...</span>
              </div>
            }
          >
          {/* SITE USER SCREENS */}
          {currentUser.role === 'site' && (
            <>
              {activeTab === 'daily-report' && canAccessTab(currentUser, 'daily-report') && (
                <DailyReportForm
                  currentUser={currentUser}
                  projects={projects}
                  reports={reports}
                  initialProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  onReportSubmitted={() => {
                    if (canAccessTab(currentUser, 'my-submissions')) {
                      if (effectiveProjectId) {
                        handleSelectProjectTab(effectiveProjectId, 'my-submissions');
                      } else {
                        handleNavigateGlobalTab('my-submissions');
                      }
                    }
                  }}
                />
              )}

              {activeTab === 'reports' && canAccessTab(currentUser, 'reports') && (
                <AdminReportsView
                  reports={reports.filter((r) => canAccessProject(currentUser, r.projectId))}
                  projects={sidebarProjects}
                  users={users}
                  currentUser={currentUser}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  initialOpenReportId={pendingOpenReport?.reportId}
                  initialHighlightSubmittal={pendingOpenReport?.submittalNumber}
                  openReportTick={pendingOpenReport?.tick}
                  onConsumeOpenReport={() => setPendingOpenReport(null)}
                />
              )}

              {activeTab === 'site-deliverables' && canAccessSiteDeliverables && (
                <SiteDeliverablesView
                  currentUser={currentUser}
                  projects={projects}
                  deliverables={siteDeliverables}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  initialSearchQuery={
                    pendingSearchTarget?.tabId === 'site-deliverables'
                      ? pendingSearchTarget.queryHint
                      : undefined
                  }
                  searchQueryTick={
                    pendingSearchTarget?.tabId === 'site-deliverables'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                />
              )}

              {activeTab === 'executed-works' && canAccessExecutedWorks && (
                <ExecutedWorksView
                  currentUser={currentUser}
                  projects={projects}
                  executedWorks={executedWorks}
                  boqItems={boqItems}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  initialSearchQuery={
                    pendingSearchTarget?.tabId === 'executed-works'
                      ? pendingSearchTarget.queryHint
                      : undefined
                  }
                  initialSection={
                    pendingSearchTarget?.tabId === 'executed-works'
                      ? pendingSearchTarget.section
                      : undefined
                  }
                  searchQueryTick={
                    pendingSearchTarget?.tabId === 'executed-works'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                />
              )}

              {activeTab === 'my-submissions' && canAccessTab(currentUser, 'my-submissions') && (
                <MySubmissionsView
                  currentUser={currentUser}
                  projects={projects}
                  reports={reports}
                  issues={issues}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                />
              )}

              {activeTab === 'submittal-tracker' && canAccessTab(currentUser, 'submittal-tracker') && (
                <SubmittalTrackerView
                  reports={reports.filter((r) => canAccessProject(currentUser, r.projectId))}
                  projects={sidebarProjects}
                  stalledDaysThreshold={stalledDays}
                  canEdit={!isViewOnly}
                  canExportPdf={canExportPdf(currentUser)}
                  onOpenReport={
                    canAccessTab(currentUser, 'reports')
                      ? (reportId, projectId, submittalNumber) => {
                          setSelectedProjectId(projectId);
                          setProjectSelectionTick((t) => t + 1);
                          setPendingOpenReport({
                            reportId,
                            projectId,
                            submittalNumber,
                            tick: Date.now()
                          });
                          setActiveTab('reports');
                          setIsMobileSidebarOpen(false);
                        }
                      : undefined
                  }
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                />
              )}

              {activeTab === 'excel-logs' && canAccessTab(currentUser, 'excel-logs') && (
                <AdminExcelLogsView
                  currentUser={currentUser}
                  projects={projects}
                  siteDeliverables={siteDeliverables}
                  reports={reports}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  initialTargetLogId={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.logId
                      : undefined
                  }
                  initialTargetSheetIndex={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.sheetIndex
                      : undefined
                  }
                  initialTargetSheetName={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.sheetName
                      : undefined
                  }
                  initialSearchQuery={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.queryHint
                      : undefined
                  }
                  searchNavigationTick={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                  dashboardNavIntent={dashboardExcelLogIntent}
                  onOpenDashboard={
                    canAccessTab(currentUser, 'excel-logs-dashboard')
                      ? () => handleNavigateGlobalTab('excel-logs-dashboard')
                      : undefined
                  }
                  onDismissDashboardContext={() => setDashboardExcelLogIntent(null)}
                />
              )}

              {activeTab === 'report-issue' && canAccessTab(currentUser, 'report-issue') && (
                <IssueReportForm
                  currentUser={currentUser}
                  projects={projects}
                  onIssueReported={() => {
                    if (canAccessTab(currentUser, 'my-submissions')) {
                      handleNavigateGlobalTab('my-submissions');
                    }
                  }}
                />
              )}

              {activeTab === 'my-tasks' && canAccessTab(currentUser, 'my-tasks') && (
                <MyTasksView
                  currentUser={currentUser}
                  tasks={tasks}
                  initialHighlightTaskId={
                    pendingSearchTarget?.tabId === 'my-tasks'
                      ? pendingSearchTarget.taskId
                      : undefined
                  }
                  highlightTick={
                    pendingSearchTarget?.tabId === 'my-tasks'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                />
              )}
            </>
          )}

          {/* ADMIN (DC MANAGER) SCREENS */}
          {currentUser.role === 'admin' && (
            <>
              {activeTab === 'dashboard' && canAccessTab(currentUser, 'dashboard') && (
                <AdminDashboard
                  projects={projects}
                  reports={reports}
                  issues={issues}
                  tasks={tasks}
                  stalledDaysThreshold={stalledDays}
                  onNavigateTab={handleNavigateGlobalTab}
                  onOpenSubmittalTrackerProject={handleOpenSubmittalTrackerProject}
                />
              )}

              {activeTab === 'reports' && canAccessTab(currentUser, 'reports') && (
                <AdminReportsView
                  reports={reports}
                  projects={projects}
                  users={users}
                  currentUser={currentUser}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  initialOpenReportId={pendingOpenReport?.reportId}
                  initialHighlightSubmittal={pendingOpenReport?.submittalNumber}
                  openReportTick={pendingOpenReport?.tick}
                  onConsumeOpenReport={() => setPendingOpenReport(null)}
                />
              )}

              {activeTab === 'site-deliverables' && canAccessTab(currentUser, 'site-deliverables') && (
                <SiteDeliverablesView
                  currentUser={currentUser}
                  projects={projects}
                  deliverables={siteDeliverables}
                  users={users}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  initialSearchQuery={
                    pendingSearchTarget?.tabId === 'site-deliverables'
                      ? pendingSearchTarget.queryHint
                      : undefined
                  }
                  searchQueryTick={
                    pendingSearchTarget?.tabId === 'site-deliverables'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                />
              )}

              {activeTab === 'executed-works' && canAccessTab(currentUser, 'executed-works') && (
                <ExecutedWorksView
                  currentUser={currentUser}
                  projects={projects}
                  executedWorks={executedWorks}
                  boqItems={boqItems}
                  users={users}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  initialSearchQuery={
                    pendingSearchTarget?.tabId === 'executed-works'
                      ? pendingSearchTarget.queryHint
                      : undefined
                  }
                  initialSection={
                    pendingSearchTarget?.tabId === 'executed-works'
                      ? pendingSearchTarget.section
                      : undefined
                  }
                  searchQueryTick={
                    pendingSearchTarget?.tabId === 'executed-works'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                />
              )}

              {activeTab === 'submittal-tracker' && canAccessTab(currentUser, 'submittal-tracker') && (
                <SubmittalTrackerView
                  reports={reports}
                  projects={projects}
                  stalledDaysThreshold={stalledDays}
                  onUpdateStalledDays={isViewOnly ? undefined : handleUpdateStalledDays}
                  canEdit={!isViewOnly}
                  canExportPdf={canExportPdf(currentUser)}
                  onOpenReport={
                    canAccessTab(currentUser, 'reports')
                      ? (reportId, projectId, submittalNumber) => {
                          setSelectedProjectId(projectId);
                          setProjectSelectionTick((t) => t + 1);
                          setPendingOpenReport({
                            reportId,
                            projectId,
                            submittalNumber,
                            tick: Date.now()
                          });
                          setActiveTab('reports');
                          setIsMobileSidebarOpen(false);
                        }
                      : undefined
                  }
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                />
              )}

              {activeTab === 'excel-logs' && canAccessTab(currentUser, 'excel-logs') && (
                <AdminExcelLogsView
                  currentUser={currentUser}
                  projects={projects}
                  siteDeliverables={siteDeliverables}
                  reports={reports}
                  selectedProjectId={effectiveProjectId || undefined}
                  projectSelectionTick={projectSelectionTick}
                  initialTargetLogId={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.logId
                      : undefined
                  }
                  initialTargetSheetIndex={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.sheetIndex
                      : undefined
                  }
                  initialTargetSheetName={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.sheetName
                      : undefined
                  }
                  initialSearchQuery={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.queryHint
                      : undefined
                  }
                  searchNavigationTick={
                    pendingSearchTarget?.tabId === 'excel-logs'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                  dashboardNavIntent={dashboardExcelLogIntent}
                  onOpenDashboard={
                    canAccessTab(currentUser, 'excel-logs-dashboard')
                      ? () => handleNavigateGlobalTab('excel-logs-dashboard')
                      : undefined
                  }
                  onDismissDashboardContext={() => setDashboardExcelLogIntent(null)}
                />
              )}

              {activeTab === 'project-archive' &&
                activeSelectedProject &&
                isArchivePilotProject(activeSelectedProject) &&
                canAccessProjectArchive(currentUser, activeSelectedProject) && (
                  <ProjectArchiveView
                    currentUser={currentUser}
                    project={activeSelectedProject}
                  />
                )}

              {activeTab === 'issues' && canAccessTab(currentUser, 'issues') && (
                <AdminIssuesView
                  issues={issues}
                  projects={projects}
                  users={users}
                  currentUser={currentUser}
                />
              )}

              {activeTab === 'tasks' && canAccessTab(currentUser, 'tasks') && (
                <AdminTasksView
                  tasks={tasks}
                  projects={projects}
                  users={users}
                  currentUser={currentUser}
                  initialProjectFilter={
                    pendingSearchTarget?.tabId === 'tasks'
                      ? pendingSearchTarget.projectId
                      : undefined
                  }
                  initialHighlightTaskId={
                    pendingSearchTarget?.tabId === 'tasks'
                      ? pendingSearchTarget.taskId
                      : undefined
                  }
                  highlightTick={
                    pendingSearchTarget?.tabId === 'tasks'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                />
              )}

              {activeTab === 'projects' && canAccessTab(currentUser, 'projects') && (
                <AdminProjectsView
                  projects={projects}
                  reports={reports}
                  issues={issues}
                  tasks={tasks}
                  users={users}
                  siteDeliverables={siteDeliverables}
                  executedWorks={executedWorks}
                  currentUser={currentUser}
                  onNavigateTab={handleNavigateGlobalTab}
                />
              )}

              {activeTab === 'users' && canAccessTab(currentUser, 'users') && (
                <AdminUsersView
                  users={users}
                  projects={projects}
                  currentUser={currentUser}
                  initialSearchQuery={
                    pendingSearchTarget?.tabId === 'users'
                      ? pendingSearchTarget.queryHint
                      : undefined
                  }
                  searchQueryTick={
                    pendingSearchTarget?.tabId === 'users'
                      ? pendingSearchTarget.tick
                      : undefined
                  }
                />
              )}

              {activeTab === 'export-center' && canAccessTab(currentUser, 'export-center') && (
                <ExportCenterView
                  reports={reports}
                  issues={issues}
                  projects={projects}
                />
              )}
            </>
          )}

          {/* SHARED TOP-LEVEL EXCEL LOGS ANALYTICS DASHBOARD (SCOPED TO ACCESSIBLE PROJECTS + STANDALONE LOGS) */}
          {activeTab === 'excel-logs-dashboard' &&
            canAccessTab(currentUser, 'excel-logs-dashboard') && (
              <ExcelLogsDashboardView
                currentUser={currentUser}
                projects={sidebarProjects}
                onOpenProjectExcelLog={handleOpenExcelLogFromDashboard}
                onOpenUploadCenter={() => handleNavigateGlobalTab('excel-logs-upload-center')}
              />
            )}

          {/* SHARED TOP-LEVEL EXCEL LOGS UPLOAD CENTER (STANDALONE + APP PROJECTS) */}
          {activeTab === 'excel-logs-upload-center' &&
            canAccessTab(currentUser, 'excel-logs-upload-center') && (
              <ExcelLogsUploadCenterView
                currentUser={currentUser}
                projects={sidebarProjects}
                onOpenDashboard={() => handleNavigateGlobalTab('excel-logs-dashboard')}
              />
            )}

          {/* SHARED TOP-LEVEL EXECUTION & APPROVAL STATUS SCREEN */}
          {activeTab === 'execution' && canAccessTab(currentUser, 'execution') && (
            <ExecutionView
              currentUser={currentUser}
              projects={sidebarProjects}
              boqItems={boqItems}
              executedWorks={executedWorks}
              reports={reports}
              executionIrRecords={executionIrRecords}
              sharedExcelLogs={sharedLogs}
              stalledDaysLimit={stalledDays}
            />
          )}

          {/* SHARED PRIVATE PERSONAL NOTES SCREEN (FOR EVERY USER WITH ACCESS) */}
          {activeTab === 'personal-notes' && canAccessTab(currentUser, 'personal-notes') && (
            <PersonalNotesView
              currentUser={currentUser}
              personalNotes={personalNotes}
            />
          )}

          {/* SHARED MY EXPENSES SCREEN (FOR EVERY USER WITH ACCESS) */}
          {activeTab === 'my-expenses' && canAccessTab(currentUser, 'my-expenses') && (
            <MyExpensesView
              currentUser={currentUser}
              expenses={personalExpenses}
              users={users}
            />
          )}

          {/* SHARED EDUCATIONAL HUB SCREEN */}
          {activeTab === 'education' && canAccessTab(currentUser, 'education') && (
            <EducationHubView
              currentUser={currentUser}
              onNavigateTab={handleNavigateGlobalTab}
            />
          )}

          {/* SHARED USER PROFILE SCREEN (FOR EVERY USER) */}
          {activeTab === 'profile' && (
            <UserProfileView
              currentUser={currentUser}
              projects={projects}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* Global Drawers & Modals (lazy-loaded on first open) */}
      <Suspense fallback={null}>
        {isNotificationsOpen && (
          <NotificationsDrawer
            isOpen={isNotificationsOpen}
            onClose={() => setIsNotificationsOpen(false)}
            notifications={notifications}
            onNavigateTab={handleNavigateGlobalTab}
            onOpenPreferences={() => setIsSettingsOpen(true)}
          />
        )}

        {isSettingsOpen && (
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            currentUser={currentUser}
            onUpdateNotificationPreferences={handleUpdateNotificationPreferences}
            brandColor={brandColor}
            onUpdateBrandColor={handleUpdateBrandColor}
            stalledDays={stalledDays}
            onUpdateStalledDays={handleUpdateStalledDays}
            cutoffHour={cutoffHour}
            onUpdateCutoffHour={handleUpdateCutoffHour}
            onResetSeedData={handleResetSeedData}
          />
        )}

        {isShareOpen && (
          <ShareAppModal
            isOpen={isShareOpen}
            onClose={() => setIsShareOpen(false)}
          />
        )}
      </Suspense>

      {/* Mobile Floating Liquid Glass Bottom Navigation Dock */}
      <MobileGlassDock
        currentUser={currentUser}
        activeTab={activeTab}
        isHidden={
          isMobileSidebarOpen || isNotificationsOpen || isSettingsOpen || isShareOpen
        }
        unreadNotificationsCount={notifications.filter((n) => !n.isRead).length}
        hasUrgentNotification={notifications.some(
          (n) => !n.isRead && (n.priority === 'urgent' || n.type === 'urgent_issue')
        )}
        pendingDeliverablesCount={pendingDeliverablesCount}
        urgentIssuesCount={urgentIssuesCount}
        openTasksCount={userOpenTasksCount}
        personalNotesPendingCount={personalNotesPendingCount}
        onSelectTab={handleNavigateGlobalTab}
        onOpenSearch={() => window.dispatchEvent(new CustomEvent('tiemas:open-global-search'))}
        onOpenNotifications={() => setIsNotificationsOpen(true)}
        onOpenMenu={() => setIsMobileSidebarOpen(true)}
      />

      {/* Live Real-Time Notification Floating Toast */}
      {liveToast && (() => {
        const toastKind = resolveNotificationSoundKind(liveToast);
        const toastBorderClass =
          toastKind === 'urgent_issue'
            ? 'border-red-300 dark:border-red-800/80'
            : toastKind === 'issue_reported'
              ? 'border-violet-300 dark:border-violet-800/80'
              : toastKind === 'report_submitted'
                ? 'border-emerald-300 dark:border-emerald-800/80'
                : 'border-blue-200 dark:border-[#2A2B30]';
        const toastIconBoxClass =
          toastKind === 'urgent_issue'
            ? 'bg-red-100 text-red-600 dark:bg-red-950/60 dark:text-red-400'
            : toastKind === 'issue_reported'
              ? 'bg-violet-100 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400'
              : toastKind === 'report_submitted'
                ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400'
                : 'bg-blue-100 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400';

        return (
          <div
            role={toastKind === 'urgent_issue' ? 'alert' : 'status'}
            aria-live={toastKind === 'urgent_issue' ? 'assertive' : 'polite'}
            className={`fixed bottom-24 lg:bottom-6 left-4 right-4 sm:right-auto sm:w-96 z-50 bg-white dark:bg-[#131417] border ${toastBorderClass} rounded-2xl shadow-2xl dark:shadow-none p-3.5 flex items-start gap-3 animate-in slide-in-from-bottom-4 duration-200`}
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${toastIconBoxClass}`}
            >
              {toastKind === 'urgent_issue' || toastKind === 'issue_reported' ? (
                <AlertTriangle className="w-4 h-4" />
              ) : (
                <BellRing className="w-4 h-4" />
              )}
            </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <h4 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                {liveToast.title}
              </h4>
              <button
                onClick={() => setLiveToast(null)}
                className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded cursor-pointer shrink-0"
                aria-label="إغلاق التنبيه"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2 leading-relaxed">
              {liveToast.message}
            </p>
            <div className="flex items-center justify-between gap-2 mt-2">
              <span className="text-[10px] text-slate-400">
                {liveToast.senderName ? `من: ${liveToast.senderName}` : 'إشعار فوري'}
              </span>
              <button
                onClick={() => {
                  dataService.markNotificationAsRead(liveToast.id);
                  if (liveToast.linkTab) {
                    handleNavigateGlobalTab(liveToast.linkTab);
                  } else {
                    setIsNotificationsOpen(true);
                  }
                  setLiveToast(null);
                }}
                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>عرض</span>
                <ArrowUpLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          </div>
        );
      })()}
    </div>
  );
}
