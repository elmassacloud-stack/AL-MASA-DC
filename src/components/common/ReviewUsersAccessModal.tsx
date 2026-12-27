import React, { useMemo, useState, useEffect } from 'react';
import {
  X,
  Users,
  Search,
  CheckCircle2,
  Building2,
  ClipboardCheck,
  Loader2,
  AlertCircle,
  Check,
  FolderKanban,
  UserCheck,
  ShieldCheck
} from 'lucide-react';
import { AppTabId, UserProfile } from '../../types';
import { dataService, formatFirestoreError } from '../../services/dataService';
import { canAccessTab, getTabOptionsForRole } from '../../utils/accessControl';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

export interface ReviewAccessProjectSummary {
  id: string;
  name: string;
  code: string;
  status: 'active' | 'completed';
  isReviewOnly: boolean;
}

interface ReviewUsersAccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  users: UserProfile[];
  projects: ReviewAccessProjectSummary[];
  initialMode?: 'by_user' | 'by_project';
  initialProjectId?: string | null;
  onSaved?: (message: string) => void;
}

interface DraftUserReviewPermission {
  tabEnabled: boolean;
  reviewAllProjects: boolean;
  reviewAssignedProjects: string[];
}

function buildInitialDraft(user: UserProfile): DraftUserReviewPermission {
  return {
    tabEnabled: canAccessTab(user, 'project-reviews'),
    reviewAllProjects: user.reviewAllProjects === true,
    reviewAssignedProjects: Array.isArray(user.reviewAssignedProjects)
      ? Array.from(new Set(user.reviewAssignedProjects))
      : []
  };
}

function isDraftEqual(a: DraftUserReviewPermission, b: DraftUserReviewPermission): boolean {
  if (a.tabEnabled !== b.tabEnabled) return false;
  if (a.reviewAllProjects !== b.reviewAllProjects) return false;
  if (a.reviewAllProjects) return true;
  if (a.reviewAssignedProjects.length !== b.reviewAssignedProjects.length) return false;
  const sortedA = [...a.reviewAssignedProjects].sort();
  const sortedB = [...b.reviewAssignedProjects].sort();
  return sortedA.every((val, idx) => val === sortedB[idx]);
}

export const ReviewUsersAccessModal: React.FC<ReviewUsersAccessModalProps> = ({
  isOpen,
  onClose,
  users,
  projects,
  initialMode = 'by_user',
  initialProjectId = null,
  onSaved
}) => {
  // Only site engineers are scoped; Admin accounts always see all projects automatically
  const siteUsers = useMemo(
    () =>
      users
        .filter((u) => u.role === 'site')
        .sort((a, b) => {
          if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
          return (a.displayName || '').localeCompare(b.displayName || '', 'ar');
        }),
    [users]
  );

  const [viewTab, setViewTab] = useState<'by_user' | 'by_project'>(initialMode);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    initialProjectId || projects[0]?.id || ''
  );
  const [selectedUserId, setSelectedUserId] = useState<string>(siteUsers[0]?.id || '');
  const [userSearch, setUserSearch] = useState('');
  const [projectSearch, setProjectSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');

  const [drafts, setDrafts] = useState<Record<string, DraftUserReviewPermission>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync initial drafts whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    const initialMap: Record<string, DraftUserReviewPermission> = {};
    for (const u of siteUsers) {
      initialMap[u.id] = buildInitialDraft(u);
    }
    setDrafts(initialMap);
    setViewTab(initialMode);
    setSelectedProjectId(
      initialProjectId && projects.some((p) => p.id === initialProjectId)
        ? initialProjectId
        : projects[0]?.id || ''
    );
    setSelectedUserId((prev) =>
      prev && siteUsers.some((u) => u.id === prev) ? prev : siteUsers[0]?.id || ''
    );
    setUserSearch('');
    setProjectSearch('');
    setUserFilter('all');
    setError(null);
  }, [isOpen, initialMode, initialProjectId, siteUsers, projects]);

  const modifiedUserIds = useMemo(() => {
    const changed: string[] = [];
    for (const u of siteUsers) {
      const draft = drafts[u.id];
      if (!draft) continue;
      const original = buildInitialDraft(u);
      if (!isDraftEqual(original, draft)) {
        changed.push(u.id);
      }
    }
    return changed;
  }, [siteUsers, drafts]);

  const preparedUserQuery = useMemo(
    () => prepareSmartSearchQuery(userSearch),
    [userSearch]
  );

  const filteredSiteUsers = useMemo(() => {
    return siteUsers.filter((u) => {
      const d = drafts[u.id] || buildInitialDraft(u);
      const hasAnyAccess =
        d.tabEnabled && (d.reviewAllProjects || d.reviewAssignedProjects.length > 0);
      if (userFilter === 'assigned' && !hasAnyAccess) return false;
      if (userFilter === 'unassigned' && hasAnyAccess) return false;
      if (!preparedUserQuery.norm) return true;
      return matchesSmartSearch(preparedUserQuery, [
        u.displayName,
        u.email,
        u.jobTitle
      ]);
    });
  }, [siteUsers, drafts, preparedUserQuery, userFilter]);

  const filteredProjects = useMemo(() => {
    const pq = prepareSmartSearchQuery(projectSearch);
    if (!pq.norm) return projects;
    return projects.filter((p) => matchesSmartSearch(pq, [p.name, p.code]));
  }, [projects, projectSearch]);

  if (!isOpen) return null;

  const updateDraft = (
    userId: string,
    updater: (prev: DraftUserReviewPermission) => DraftUserReviewPermission
  ) => {
    const user = siteUsers.find((u) => u.id === userId);
    if (!user) return;
    setDrafts((prev) => {
      const current = prev[userId] || buildInitialDraft(user);
      return {
        ...prev,
        [userId]: updater(current)
      };
    });
  };

  const toggleProjectForUser = (userId: string, projectId: string) => {
    updateDraft(userId, (curr) => {
      // If user previously had "all projects", switching off a single project converts to explicit list minus this one
      if (curr.reviewAllProjects) {
        const nextList = projects.map((p) => p.id).filter((id) => id !== projectId);
        return {
          tabEnabled: true,
          reviewAllProjects: false,
          reviewAssignedProjects: nextList
        };
      }
      const exists = curr.reviewAssignedProjects.includes(projectId);
      const nextList = exists
        ? curr.reviewAssignedProjects.filter((id) => id !== projectId)
        : [...curr.reviewAssignedProjects, projectId];
      return {
        ...curr,
        // Automatically enable the tab when assigning a project so the user sees it immediately
        tabEnabled: exists ? curr.tabEnabled : true,
        reviewAssignedProjects: nextList
      };
    });
  };

  const toggleAllProjectsForUser = (userId: string, enabled: boolean) => {
    updateDraft(userId, (curr) => ({
      ...curr,
      tabEnabled: enabled ? true : curr.tabEnabled,
      reviewAllProjects: enabled,
      reviewAssignedProjects: enabled ? [] : curr.reviewAssignedProjects
    }));
  };

  const toggleTabEnabledForUser = (userId: string, enabled: boolean) => {
    updateDraft(userId, (curr) => ({
      ...curr,
      tabEnabled: enabled
    }));
  };

  const selectAllProjectsExplicitForUser = (userId: string) => {
    updateDraft(userId, (curr) => ({
      ...curr,
      tabEnabled: true,
      reviewAllProjects: false,
      reviewAssignedProjects: projects.map((p) => p.id)
    }));
  };

  const clearAllProjectsForUser = (userId: string) => {
    updateDraft(userId, (curr) => ({
      ...curr,
      reviewAllProjects: false,
      reviewAssignedProjects: []
    }));
  };

  const grantProjectToAllActiveEngineers = (projectId: string) => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const u of siteUsers) {
        if (u.status === 'disabled') continue;
        const curr = next[u.id] || buildInitialDraft(u);
        if (curr.reviewAllProjects) {
          next[u.id] = { ...curr, tabEnabled: true };
        } else if (!curr.reviewAssignedProjects.includes(projectId)) {
          next[u.id] = {
            ...curr,
            tabEnabled: true,
            reviewAssignedProjects: [...curr.reviewAssignedProjects, projectId]
          };
        } else {
          next[u.id] = { ...curr, tabEnabled: true };
        }
      }
      return next;
    });
  };

  const revokeProjectFromAllEngineers = (projectId: string) => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const u of siteUsers) {
        const curr = next[u.id] || buildInitialDraft(u);
        if (curr.reviewAllProjects) {
          next[u.id] = {
            ...curr,
            reviewAllProjects: false,
            reviewAssignedProjects: projects.map((p) => p.id).filter((id) => id !== projectId)
          };
        } else if (curr.reviewAssignedProjects.includes(projectId)) {
          next[u.id] = {
            ...curr,
            reviewAssignedProjects: curr.reviewAssignedProjects.filter((id) => id !== projectId)
          };
        }
      }
      return next;
    });
  };

  const countUsersForProject = (projectId: string): number => {
    let count = 0;
    for (const u of siteUsers) {
      if (u.status === 'disabled') continue;
      const d = drafts[u.id] || buildInitialDraft(u);
      if (!d.tabEnabled) continue;
      if (d.reviewAllProjects || d.reviewAssignedProjects.includes(projectId)) {
        count += 1;
      }
    }
    return count;
  };

  const handleSave = async () => {
    if (modifiedUserIds.length === 0) {
      onClose();
      return;
    }

    setError(null);
    setSaving(true);
    try {
      for (const uid of modifiedUserIds) {
        const user = siteUsers.find((u) => u.id === uid);
        const draft = drafts[uid];
        if (!user || !draft) continue;

        const updates: Partial<UserProfile> = {
          reviewAllProjects: draft.reviewAllProjects,
          reviewAssignedProjects: draft.reviewAllProjects ? [] : draft.reviewAssignedProjects
        };

        // Sync tab visibility ('project-reviews') cleanly if changed
        const wasTabEnabled = canAccessTab(user, 'project-reviews');
        if (draft.tabEnabled !== wasTabEnabled) {
          if (Array.isArray(user.allowedTabs)) {
            if (draft.tabEnabled) {
              updates.allowedTabs = Array.from(
                new Set<AppTabId>([...user.allowedTabs, 'project-reviews'])
              );
            } else {
              updates.allowedTabs = user.allowedTabs.filter((t) => t !== 'project-reviews');
            }
          } else if (!draft.tabEnabled) {
            // User previously had unrestricted tabs; materialize allowedTabs without 'project-reviews'
            const defaults = getTabOptionsForRole('site')
              .filter((opt) => {
                if (opt.id === 'project-reviews') return false;
                if (opt.id === 'submittal-tracker') return false;
                if (opt.id === 'executed-works' && user.canAccessExecutedWorks === false) {
                  return false;
                }
                return true;
              })
              .map((opt) => opt.id);
            updates.allowedTabs = defaults;
          }
        }

        await dataService.updateUser(uid, updates);
      }

      const count = modifiedUserIds.length;
      onSaved?.(
        count === 1
          ? 'تم حفظ صلاحيات مشاريع المراجعة لمستخدم واحد بنجاح.'
          : `تم حفظ صلاحيات مشاريع المراجعة لـ ${count} مستخدمين بنجاح.`
      );
      onClose();
    } catch (err) {
      setError(formatFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  const activeUser = siteUsers.find((u) => u.id === selectedUserId) || filteredSiteUsers[0] || null;
  const activeUserDraft = activeUser ? drafts[activeUser.id] || buildInitialDraft(activeUser) : null;
  const activeProject =
    projects.find((p) => p.id === selectedProjectId) || filteredProjects[0] || null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-5 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white dark:bg-slate-900 w-full max-w-4xl rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh] pb-safe">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-gradient-to-l from-slate-50 to-white dark:from-slate-900 dark:to-slate-900 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>إدارة صلاحيات المستخدمين — المراجعة والتقارير</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              حدّد المشاريع التي تظهر لكل مهندس موقع داخل تبويب «المراجعة والتقارير» (تعديل ورفع تقارير).
              <span className="text-slate-700 dark:text-slate-300 font-semibold">
                {' '}مديرو النظام (Admin) يرون جميع المشاريع تلقائياً.
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher Bar */}
        <div className="px-5 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="inline-flex p-1 rounded-xl bg-slate-200/75 dark:bg-slate-800 text-xs font-bold">
            <button
              type="button"
              onClick={() => setViewTab('by_user')}
              className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                viewTab === 'by_user'
                  ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>تخصيص حسب المهندس</span>
              <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                {siteUsers.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab('by_project')}
              className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                viewTab === 'by_project'
                  ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FolderKanban className="w-3.5 h-3.5" />
              <span>تخصيص حسب المشروع</span>
              <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                {projects.length}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>قائمة مستقلة عن مشاريع التقرير اليومي</span>
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-3 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Modal Body */}
        {siteUsers.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Users className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <h4 className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
              لا يوجد مهندسو موقع مسجلون حالياً
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              يمكنك إضافة حسابات مهندسي الموقع من تبويب «إدارة المستخدمين» ثم تخصيص مشاريع المراجعة لهم من هنا.
            </p>
          </div>
        ) : viewTab === 'by_user' ? (
          /* ================= VIEW 1: BY SITE ENGINEER ================= */
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-slate-200 dark:divide-slate-800 overflow-hidden">
            {/* Right Pane (RTL): Site Engineers List */}
            <div className="md:col-span-5 flex flex-col min-h-0 bg-slate-50/40 dark:bg-slate-900/40">
              <div className="p-3 border-b border-slate-200/80 dark:border-slate-800 space-y-2 shrink-0">
                <div className="relative">
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="بحث باسم المهندس أو البريد..."
                    className="w-full h-9 pr-8 pl-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
                </div>
                <div className="flex items-center gap-1 text-[11px] font-bold">
                  {(
                    [
                      { id: 'all', label: 'الكل' },
                      { id: 'assigned', label: 'لديهم مشاريع' },
                      { id: 'unassigned', label: 'بدون مشاريع' }
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setUserFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                        userFilter === f.id
                          ? 'bg-blue-600 text-white'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
                {filteredSiteUsers.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400 font-semibold">
                    لا يوجد مستخدمون مطابقون للبحث
                  </div>
                ) : (
                  filteredSiteUsers.map((u) => {
                    const d = drafts[u.id] || buildInitialDraft(u);
                    const isSelected = activeUser?.id === u.id;
                    const isDirty = modifiedUserIds.includes(u.id);
                    const validAssignedCount = d.reviewAssignedProjects.filter((id) =>
                      projects.some((p) => p.id === id)
                    ).length;

                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => setSelectedUserId(u.id)}
                        className={`w-full text-right p-3 rounded-xl border transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 ring-1 ring-blue-500/20'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-extrabold text-xs text-slate-900 dark:text-white truncate">
                                {u.displayName}
                              </span>
                              {isDirty && (
                                <span
                                  className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                                  title="تغييرات غير محفوظة"
                                />
                              )}
                              {u.status === 'disabled' && (
                                <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 font-bold">
                                  معطل
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {u.jobTitle || u.email}
                            </div>
                          </div>

                          <div className="shrink-0">
                            {!d.tabEnabled ? (
                              <span className="text-[10px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold">
                                التبويب مخفي
                              </span>
                            ) : d.reviewAllProjects ? (
                              <span className="text-[10px] px-2 py-0.5 rounded-md bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300 font-bold">
                                كل المشاريع
                              </span>
                            ) : validAssignedCount > 0 ? (
                              <span className="text-[10px] px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 font-mono font-extrabold tabular-nums">
                                {validAssignedCount} مشروع
                              </span>
                            ) : (
                              <span className="text-[10px] px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 font-bold">
                                بدون مشاريع
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Left Pane (RTL): Selected User's Review Projects Checklist */}
            <div className="md:col-span-7 flex flex-col min-h-0">
              {activeUser && activeUserDraft ? (
                <>
                  <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3 shrink-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                          {activeUser.displayName}
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate" dir="ltr">
                          {activeUser.email}
                        </p>
                      </div>

                      {/* Tab Visibility Toggle */}
                      <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={activeUserDraft.tabEnabled}
                          onChange={(e) =>
                            toggleTabEnabledForUser(activeUser.id, e.target.checked)
                          }
                          className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-blue-500"
                        />
                        <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                          إظهار التبويب
                        </span>
                      </label>
                    </div>

                    {/* All Projects Toggle */}
                    <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800/80 cursor-pointer">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={activeUserDraft.reviewAllProjects}
                          onChange={(e) =>
                            toggleAllProjectsForUser(activeUser.id, e.target.checked)
                          }
                          className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 shrink-0"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-extrabold text-teal-900 dark:text-teal-200 block">
                            فتح جميع المشاريع الحالية والمستقبلية
                          </span>
                          <span className="text-[11px] text-teal-700 dark:text-teal-400">
                            يرى كل مشاريع التطبيق وكل المشاريع الخاصة بالمراجعة تلقائياً
                          </span>
                        </div>
                      </div>
                      <ClipboardCheck className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                    </label>

                    {!activeUserDraft.reviewAllProjects && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="relative flex-1 min-w-0 sm:min-w-[170px]">
                          <input
                            type="text"
                            value={projectSearch}
                            onChange={(e) => setProjectSearch(e.target.value)}
                            placeholder="بحث في المشاريع..."
                            className="w-full h-8 pr-7 pl-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-2 pointer-events-none" />
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] font-bold">
                          <button
                            type="button"
                            onClick={() => selectAllProjectsExplicitForUser(activeUser.id)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            تحديد الكل
                          </button>
                          <button
                            type="button"
                            onClick={() => clearAllProjectsForUser(activeUser.id)}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 cursor-pointer"
                          >
                            مسح الكل
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Projects Checklist */}
                  <div className="flex-1 overflow-y-auto p-4 space-y-2">
                    {activeUserDraft.reviewAllProjects ? (
                      <div className="rounded-xl border border-teal-200/80 dark:border-teal-800/70 bg-teal-50/40 dark:bg-teal-950/20 p-6 text-center space-y-1.5">
                        <CheckCircle2 className="w-8 h-8 text-teal-600 dark:text-teal-400 mx-auto" />
                        <p className="text-xs font-extrabold text-teal-900 dark:text-teal-200">
                          هذا المهندس لديه صلاحية رؤية جميع المشاريع ({projects.length} مشروع)
                        </p>
                        <p className="text-[11px] text-teal-700 dark:text-teal-400">
                          ألغِ تفعيل «فتح جميع المشاريع» أعلاه إذا أردت تخصيص مشاريع محددة له فقط.
                        </p>
                      </div>
                    ) : filteredProjects.length === 0 ? (
                      <div className="py-8 text-center text-xs text-slate-400 font-semibold">
                        لا توجد مشاريع مطابقة للبحث
                      </div>
                    ) : (
                      filteredProjects.map((proj) => {
                        const checked = activeUserDraft.reviewAssignedProjects.includes(proj.id);
                        return (
                          <label
                            key={proj.id}
                            className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
                              checked
                                ? 'bg-blue-50/70 dark:bg-blue-950/40 border-blue-400 dark:border-blue-700'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleProjectForUser(activeUser.id, proj.id)}
                                className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 shrink-0"
                              />
                              <div className="min-w-0">
                                <span className="font-extrabold text-xs text-slate-900 dark:text-white block truncate">
                                  {proj.name}
                                </span>
                                <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                                  {proj.code}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {proj.isReviewOnly ? (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800">
                                  خاص بالمراجعة
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                                  مشروع بالتطبيق
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>
                </>
              ) : (
                <div className="p-8 text-center text-xs text-slate-400">
                  اختر مهندساً من القائمة لعرض وتعديل مشاريعه.
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ================= VIEW 2: BY PROJECT ================= */
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-slate-200 dark:divide-slate-800 overflow-hidden">
            {/* Right Pane (RTL): Projects List */}
            <div className="md:col-span-5 flex flex-col min-h-0 bg-slate-50/40 dark:bg-slate-900/40">
              <div className="p-3 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
                <div className="relative">
                  <input
                    type="text"
                    value={projectSearch}
                    onChange={(e) => setProjectSearch(e.target.value)}
                    placeholder="بحث باسم المشروع أو الكود..."
                    className="w-full h-9 pr-8 pl-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
                {filteredProjects.map((proj) => {
                  const isSelected = activeProject?.id === proj.id;
                  const usersCount = countUsersForProject(proj.id);

                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => setSelectedProjectId(proj.id)}
                      className={`w-full text-right p-3 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 ring-1 ring-blue-500/20'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-extrabold text-xs text-slate-900 dark:text-white truncate">
                            {proj.name}
                          </div>
                          <div className="flex items-center gap-1.5 mt-1">
                            <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                              {proj.code}
                            </span>
                            {proj.isReviewOnly && (
                              <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300 font-bold">
                                مراجعة فقط
                              </span>
                            )}
                          </div>
                        </div>

                        <span
                          className={`text-[10.5px] px-2 py-0.5 rounded-md font-mono font-extrabold shrink-0 tabular-nums ${
                            usersCount > 0
                              ? 'bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                          }`}
                        >
                          {usersCount} مهندس
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Left Pane (RTL): Engineers Assigned to Selected Project */}
            <div className="md:col-span-7 flex flex-col min-h-0">
              {activeProject ? (
                <>
                  <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-2.5 shrink-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                          <h4 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                            {activeProject.name}
                          </h4>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          اختر مهندسي الموقع المصرح لهم برؤية وتحديث هذا المشروع داخل «المراجعة والتقارير»
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 text-[11px] font-bold shrink-0">
                        <button
                          type="button"
                          onClick={() => grantProjectToAllActiveEngineers(activeProject.id)}
                          className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 cursor-pointer"
                        >
                          تحديد الكل
                        </button>
                        <button
                          type="button"
                          onClick={() => revokeProjectFromAllEngineers(activeProject.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 cursor-pointer"
                        >
                          إلغاء الكل
                        </button>
                      </div>
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="بحث باسم المهندس..."
                        className="w-full h-8 pr-7 pl-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-2 pointer-events-none" />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-2">
                    {siteUsers
                      .filter((u) => {
                        if (!preparedUserQuery.norm) return true;
                        return matchesSmartSearch(preparedUserQuery, [
                          u.displayName,
                          u.email,
                          u.jobTitle
                        ]);
                      })
                      .map((u) => {
                        const d = drafts[u.id] || buildInitialDraft(u);
                        const hasAccess =
                          d.tabEnabled &&
                          (d.reviewAllProjects ||
                            d.reviewAssignedProjects.includes(activeProject.id));

                        return (
                          <label
                            key={u.id}
                            className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
                              hasAccess
                                ? 'bg-blue-50/70 dark:bg-blue-950/40 border-blue-400 dark:border-blue-700'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type="checkbox"
                                checked={hasAccess}
                                onChange={() => toggleProjectForUser(u.id, activeProject.id)}
                                className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-extrabold text-xs text-slate-900 dark:text-white truncate">
                                    {u.displayName}
                                  </span>
                                  {u.status === 'disabled' && (
                                    <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 font-bold">
                                      معطل
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10.5px] text-slate-500 dark:text-slate-400 block truncate">
                                  {u.jobTitle || u.email}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {d.reviewAllProjects && d.tabEnabled && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300">
                                  كل المشاريع
                                </span>
                              )}
                              {hasAccess && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 dark:text-blue-300">
                                  <Check className="w-3.5 h-3.5" />
                                  <span>مصرح له</span>
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })}
                  </div>
                </>
              ) : (
                <div className="p-8 text-center text-xs text-slate-400">
                  اختر مشروعاً من القائمة لتخصيص المهندسين المصرح لهم به.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Modal Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
            {modifiedUserIds.length > 0 ? (
              <span className="text-amber-700 dark:text-amber-400">
                توجد تعديلات غير محفوظة لـ {modifiedUserIds.length}{' '}
                {modifiedUserIds.length === 1 ? 'مستخدم' : 'مستخدمين'}
              </span>
            ) : (
              <span className="text-slate-400 dark:text-slate-500">
                جميع الصلاحيات محدّثة
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              إغلاق
            </button>
            <button
              type="button"
              disabled={saving || modifiedUserIds.length === 0}
              onClick={handleSave}
              className="px-5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-bold inline-flex items-center gap-2 shadow-xs disabled:opacity-45 cursor-pointer transition-colors"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>حفظ الصلاحيات</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
