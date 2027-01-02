import React, { useState, useEffect } from 'react';
import {
  Users,
  UserPlus,
  Mail,
  Phone,
  CheckCircle2,
  XCircle,
  Edit2,
  Lock,
  Unlock,
  X,
  Trash2,
  Briefcase,
  KeyRound,
  Eye,
  EyeOff,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Search,
  Hammer,
  FileUp,
  SlidersHorizontal,
  FolderKanban,
  LayoutGrid,
  Pencil
} from 'lucide-react';
import { AppTabId, UserProfile, Project, UserRole, UserAccessMode } from '../../types';
import { dataService, formatFirestoreError } from '../../services/dataService';
import { translateFirebaseAuthError } from '../../services/firebase';
import { isSuperAdminEmail } from '../../config';
import {
  canUserEdit,
  canUserEditDailyReports,
  getUserAccessMode,
  getTabOptionsForRole,
  getTabLabel
} from '../../utils/accessControl';
import { GlassKpiStage, GlassKpiCard } from '../common/GlassKpiCards';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

interface TabPermissionsPickerProps {
  role: UserRole;
  accessMode: UserAccessMode;
  isCustomTabs: boolean;
  selectedTabs: AppTabId[];
  onToggleCustomMode: (custom: boolean) => void;
  onChangeTabs: (tabs: AppTabId[]) => void;
}

const TabPermissionsPicker: React.FC<TabPermissionsPickerProps> = ({
  role,
  accessMode,
  isCustomTabs,
  selectedTabs,
  onToggleCustomMode,
  onChangeTabs
}) => {
  const options = getTabOptionsForRole(role);
  const projectTabs = options.filter((o) => o.group === 'project');
  const generalTabs = options.filter((o) => o.group === 'general');
  const isViewOnly = accessMode === 'view';

  const effectiveAllowedCount = selectedTabs.filter((id) => {
    const opt = options.find((o) => o.id === id);
    if (!opt) return false;
    if (isViewOnly && opt.editOnly) return false;
    return true;
  }).length;

  const toggleTab = (tabId: AppTabId) => {
    if (selectedTabs.includes(tabId)) {
      onChangeTabs(selectedTabs.filter((t) => t !== tabId));
    } else {
      onChangeTabs([...selectedTabs, tabId]);
    }
  };

  const availableTabIds = options
    .filter((o) => !(isViewOnly && o.editOnly))
    .map((o) => o.id);
  const allAvailableSelected =
    availableTabIds.length > 0 && availableTabIds.every((id) => selectedTabs.includes(id));

  const toggleSelectAllAvailable = () => {
    onChangeTabs(allAvailableSelected ? [] : availableTabIds);
  };

  const selectProjectTabsOnly = () => {
    onChangeTabs(
      projectTabs
        .filter((o) => !(isViewOnly && o.editOnly))
        .map((o) => o.id)
    );
  };

  return (
    <div className="p-3.5 rounded-xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          <span>صلاحيات التبويبات (العامة والفرعية)</span>
        </span>
        <div className="inline-flex rounded-lg bg-slate-200/80 dark:bg-slate-900 p-0.5 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => onToggleCustomMode(false)}
            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
              !isCustomTabs
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            كافة التبويبات
          </button>
          <button
            type="button"
            onClick={() => onToggleCustomMode(true)}
            className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
              isCustomTabs
                ? 'bg-indigo-600 text-white shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            تخصيص تبويبات محددة
          </button>
        </div>
      </div>

      {!isCustomTabs ? (
        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
          المستخدم يرى جميع التبويبات العامة والفرعية المتاحة لدوره ({role === 'admin' ? 'مدير النظام' : 'مهندس موقع'})
          {isViewOnly ? ' مع إخفاء تبويبات الإدخال تلقائياً في وضع القراءة فقط (VIEW).' : '.'}
        </p>
      ) : (
        <div className="space-y-3">
          {/* Quick Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              اختيار سريع:
            </span>
            <button
              type="button"
              onClick={() => onChangeTabs(['excel-logs'])}
              className="px-2 py-1 rounded-md text-[11px] font-bold bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 cursor-pointer"
            >
              شيت اللوج فقط
            </button>
            <button
              type="button"
              onClick={selectProjectTabsOnly}
              className="px-2 py-1 rounded-md text-[11px] font-bold bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/70 dark:hover:bg-blue-900/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 cursor-pointer"
            >
              تبويبات المشاريع فقط
            </button>
            <button
              type="button"
              onClick={toggleSelectAllAvailable}
              className={`px-2 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                allAvailableSelected
                  ? 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                  : 'bg-slate-200/80 hover:bg-slate-300/80 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 border-transparent'
              }`}
            >
              {allAvailableSelected ? 'إلغاء الكل' : 'تحديد الكل'}
            </button>
          </div>

          {/* Group 1: Project Sub-Tabs */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <FolderKanban className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>التبويبات الفرعية داخل المشاريع</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {projectTabs.map((opt) => {
                const disabledByView = isViewOnly && Boolean(opt.editOnly);
                const checked = !disabledByView && selectedTabs.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs transition-colors ${
                      disabledByView
                        ? 'opacity-50 cursor-not-allowed bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                        : checked
                          ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-400 dark:border-blue-700 text-blue-900 dark:text-blue-100 cursor-pointer'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-300 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={disabledByView}
                      checked={checked}
                      onChange={() => toggleTab(opt.id)}
                      className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-[#F5B301]/60"
                    />
                    <span className="font-bold truncate">{opt.label}</span>
                    {disabledByView && (
                      <span className="text-[9px] font-mono text-violet-700 dark:text-violet-400 mr-auto">
                        EDIT
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          {/* Group 2: General Tabs */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <LayoutGrid className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>التبويبات العامة (القائمة الجانبية)</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {generalTabs.map((opt) => {
                const disabledByView = isViewOnly && Boolean(opt.editOnly);
                const checked = !disabledByView && selectedTabs.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs transition-colors ${
                      disabledByView
                        ? 'opacity-50 cursor-not-allowed bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                        : checked
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 dark:border-indigo-700 text-indigo-900 dark:text-indigo-100 cursor-pointer'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-indigo-300 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={disabledByView}
                      checked={checked}
                      onChange={() => toggleTab(opt.id)}
                      className="w-3.5 h-3.5 rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="font-bold truncate">{opt.label}</span>
                    {disabledByView && (
                      <span className="text-[9px] font-mono text-violet-700 dark:text-violet-400 mr-auto">
                        EDIT
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200 dark:border-slate-700">
            <span className="text-slate-600 dark:text-slate-400">
              التبويبات المفعّلة حالياً:{' '}
              <strong className="font-mono text-slate-900 dark:text-white">
                {effectiveAllowedCount}
              </strong>
              {' '}من {options.length} (مع بقاء «ملفي الشخصي» متاحاً دائماً)
            </span>
            {effectiveAllowedCount === 0 && (
              <span className="text-rose-600 dark:text-rose-400 font-bold">
                اختر تبويباً واحداً على الأقل
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface Props {
  users: UserProfile[];
  projects: Project[];
  currentUser: UserProfile;
  initialSearchQuery?: string;
  searchQueryTick?: number;
}

export const AdminUsersView: React.FC<Props> = ({
  users,
  projects,
  currentUser,
  initialSearchQuery,
  searchQueryTick
}) => {
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery || '');

  useEffect(() => {
    if (searchQueryTick && initialSearchQuery !== undefined) {
      setSearchQuery(initialSearchQuery);
    }
  }, [initialSearchQuery, searchQueryTick]);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const canEditUsers = canUserEdit(currentUser);

  // New user form state
  const [displayName, setDisplayName] = useState<string>('');
  const [jobTitle, setJobTitle] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [role, setRole] = useState<UserRole>('site');
  const [accessMode, setAccessMode] = useState<UserAccessMode>('edit');
  const [allProjects, setAllProjects] = useState<boolean>(false);
  const [canAccessExecutedWorks, setCanAccessExecutedWorks] = useState<boolean>(true);
  const [canEditDailyReports, setCanEditDailyReports] = useState<boolean>(true);
  const [isApplyingBulkReportEdit, setIsApplyingBulkReportEdit] = useState<boolean>(false);
  const [restrictCreateTabs, setRestrictCreateTabs] = useState<boolean>(false);
  const [createAllowedTabs, setCreateAllowedTabs] = useState<AppTabId[]>([]);
  const [assignedProjects, setAssignedProjects] = useState<string[]>(
    projects[0]?.id ? [projects[0].id] : []
  );
  const [phone, setPhone] = useState<string>('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSubmittingCreate, setIsSubmittingCreate] = useState<boolean>(false);

  // Edit user state
  const [editError, setEditError] = useState<string | null>(null);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState<boolean>(false);

  const showToast = (msg: string) => {
    setActionFeedback(msg);
    setTimeout(() => setActionFeedback(null), 3500);
  };

  const resetCreateForm = () => {
    setDisplayName('');
    setJobTitle('');
    setEmail('');
    setPassword('');
    setShowPassword(false);
    setRole('site');
    setAccessMode('edit');
    setAllProjects(false);
    setCanAccessExecutedWorks(true);
    setCanEditDailyReports(true);
    setRestrictCreateTabs(false);
    setCreateAllowedTabs([]);
    setAssignedProjects(projects[0]?.id ? [projects[0].id] : []);
    setPhone('');
    setCreateError(null);
  };

  const handleOpenCreateModal = () => {
    if (!canEditUsers) return;
    resetCreateForm();
    setIsCreating(true);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditUsers) return;
    setCreateError(null);

    if (!displayName.trim() || !jobTitle.trim() || !email.trim() || !password) {
      setCreateError('يرجى تعبئة جميع الحقول الإلزامية (الاسم، المسمى الوظيفي، البريد، كلمة المرور).');
      return;
    }

    if (password.length < 6) {
      setCreateError('كلمة المرور يجب أن تتكون من 6 أحرف على الأقل.');
      return;
    }

    if (role === 'site' && !allProjects && assignedProjects.length === 0) {
      setCreateError('يرجى تحديد مشروع واحد على الأقل أو تفعيل خيار "جميع المشاريع".');
      return;
    }

    let resolvedAllowedTabs: AppTabId[] | undefined = undefined;
    if (restrictCreateTabs) {
      const roleOpts = getTabOptionsForRole(role);
      const filteredTabs = createAllowedTabs.filter((id) => {
        const opt = roleOpts.find((o) => o.id === id);
        if (!opt) return false;
        if (accessMode === 'view' && opt.editOnly) return false;
        return true;
      });
      if (filteredTabs.length === 0) {
        setCreateError('يرجى اختيار تبويب واحد على الأقل عند تفعيل تخصيص التبويبات.');
        return;
      }
      resolvedAllowedTabs = filteredTabs;
    }

    setIsSubmittingCreate(true);
    try {
      await dataService.createUserWithAuth({
        displayName: displayName.trim(),
        jobTitle: jobTitle.trim(),
        email: email.trim().toLowerCase(),
        password,
        role,
        accessMode,
        allProjects: role === 'admin' ? true : allProjects,
        canAccessExecutedWorks: resolvedAllowedTabs
          ? resolvedAllowedTabs.includes('executed-works')
          : role === 'admin'
            ? true
            : canAccessExecutedWorks,
        canAccessSiteDeliverables: true,
        canEditDailyReports: role === 'admin' ? true : canEditDailyReports,
        allowedTabs: resolvedAllowedTabs,
        assignedProjects: role === 'admin' || allProjects ? projects.map((p) => p.id) : assignedProjects,
        phone: phone.trim()
      });

      setIsCreating(false);
      resetCreateForm();
      showToast('تم إنشاء حساب المستخدم وإضافته بنجاح.');
    } catch (err) {
      const authCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      setCreateError(
        authCode.startsWith('auth/')
          ? translateFirebaseAuthError(err)
          : formatFirestoreError(err)
      );
    } finally {
      setIsSubmittingCreate(false);
    }
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || !canEditUsers) return;
    setEditError(null);

    if (!editingUser.displayName.trim()) {
      setEditError('يرجى إدخال الاسم الكامل للمستخدم.');
      return;
    }

    const isAll = editingUser.role === 'admin' || Boolean(editingUser.allProjects);
    if (!isAll && (!editingUser.assignedProjects || editingUser.assignedProjects.length === 0)) {
      setEditError('يرجى تحديد مشروع واحد على الأقل أو تفعيل خيار "جميع المشاريع".');
      return;
    }

    const isSuperTarget = isSuperAdminEmail(editingUser.email);
    const isSelfTarget = editingUser.id === currentUser.id;
    const resolvedAccessMode: UserAccessMode =
      isSuperTarget || isSelfTarget ? 'edit' : getUserAccessMode(editingUser);

    let resolvedAllowedTabs: AppTabId[] | undefined = undefined;
    if (!isSuperTarget && !isSelfTarget && Array.isArray(editingUser.allowedTabs)) {
      const roleOpts = getTabOptionsForRole(editingUser.role);
      const filteredTabs = editingUser.allowedTabs.filter((id) => {
        const opt = roleOpts.find((o) => o.id === id);
        if (!opt) return false;
        if (resolvedAccessMode === 'view' && opt.editOnly) return false;
        return true;
      });
      if (filteredTabs.length === 0) {
        setEditError('يرجى اختيار تبويب واحد على الأقل أو اختيار "كافة التبويبات".');
        return;
      }
      resolvedAllowedTabs = filteredTabs;
    }

    setIsSubmittingEdit(true);
    try {
      await dataService.updateUser(editingUser.id, {
        displayName: editingUser.displayName.trim(),
        jobTitle: (editingUser.jobTitle || '').trim(),
        role: editingUser.role,
        accessMode: resolvedAccessMode,
        allProjects: isAll,
        canAccessExecutedWorks: resolvedAllowedTabs
          ? resolvedAllowedTabs.includes('executed-works')
          : editingUser.role === 'admin'
            ? true
            : editingUser.canAccessExecutedWorks !== false,
        canAccessSiteDeliverables: true,
        canEditDailyReports:
          editingUser.role === 'admin' || isSuperTarget
            ? true
            : editingUser.canEditDailyReports !== false,
        allowedTabs: resolvedAllowedTabs,
        assignedProjects: isAll ? projects.map((p) => p.id) : editingUser.assignedProjects,
        phone: (editingUser.phone || '').trim() || undefined
      });
      setEditingUser(null);
      showToast('تم تحديث بيانات المستخدم وصلاحياته بنجاح.');
    } catch (err) {
      setEditError(formatFirestoreError(err));
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  const toggleAccessMode = async (user: UserProfile) => {
    if (!canEditUsers || isSuperAdminEmail(user.email) || user.id === currentUser.id) return;
    const nextMode: UserAccessMode = getUserAccessMode(user) === 'edit' ? 'view' : 'edit';
    try {
      await dataService.updateUser(user.id, { accessMode: nextMode });
      showToast(
        nextMode === 'edit'
          ? `تم تحويل صلاحية ${user.displayName} إلى معدل (EDIT).`
          : `تم تحويل صلاحية ${user.displayName} إلى قارئ فقط (VIEW).`
      );
    } catch (err) {
      showToast(formatFirestoreError(err));
    }
  };

  const toggleEditDailyReports = async (user: UserProfile) => {
    if (!canEditUsers || isSuperAdminEmail(user.email) || user.role === 'admin') return;
    const nextVal = user.canEditDailyReports === false;
    try {
      await dataService.updateUser(user.id, { canEditDailyReports: nextVal });
      showToast(
        nextVal
          ? `تم تفعيل صلاحية تعديل التقرير اليومي للمستخدم ${user.displayName}.`
          : `تم إيقاف صلاحية تعديل التقرير اليومي للمستخدم ${user.displayName}.`
      );
    } catch (err) {
      showToast(formatFirestoreError(err));
    }
  };

  const siteEditUsersWithoutReportEdit = users.filter(
    (u) =>
      u.role === 'site' &&
      u.status === 'active' &&
      getUserAccessMode(u) === 'edit' &&
      u.canEditDailyReports === false
  );

  const handleEnableEditReportsForAllUsers = async () => {
    if (!canEditUsers || isApplyingBulkReportEdit || siteEditUsersWithoutReportEdit.length === 0) return;
    setIsApplyingBulkReportEdit(true);
    try {
      await Promise.all(
        siteEditUsersWithoutReportEdit.map((u) =>
          dataService.updateUser(u.id, { canEditDailyReports: true })
        )
      );
      showToast(
        `تم تفعيل صلاحية تعديل التقرير اليومي لعدد ${siteEditUsersWithoutReportEdit.length} مستخدم بنجاح.`
      );
    } catch (err) {
      showToast(formatFirestoreError(err));
    } finally {
      setIsApplyingBulkReportEdit(false);
    }
  };

  const toggleStatus = async (user: UserProfile) => {
    if (!canEditUsers || isSuperAdminEmail(user.email) || user.id === currentUser.id) return;
    const nextStatus = user.status === 'active' ? 'disabled' : 'active';
    try {
      await dataService.updateUser(user.id, { status: nextStatus });
      showToast(
        nextStatus === 'active'
          ? `تم تفعيل حساب ${user.displayName}.`
          : `تم تعطيل حساب ${user.displayName}.`
      );
    } catch (err) {
      showToast(formatFirestoreError(err));
    }
  };

  const handleDeleteUser = async (user: UserProfile) => {
    if (!canEditUsers || isSuperAdminEmail(user.email) || user.id === currentUser.id) return;
    try {
      const ok = await dataService.deleteUser(user.id);
      setConfirmDeleteId(null);
      if (ok) {
        showToast(`تم حذف حساب ${user.displayName} من النظام.`);
      }
    } catch (err) {
      setConfirmDeleteId(null);
      showToast(formatFirestoreError(err));
    }
  };

  const toggleProjectInAssign = (projId: string) => {
    setAssignedProjects((prev) =>
      prev.includes(projId) ? prev.filter((id) => id !== projId) : [...prev, projId]
    );
  };

  const toggleProjectInEdit = (projId: string) => {
    if (!editingUser) return;
    const current = editingUser.assignedProjects || [];
    const updated = current.includes(projId)
      ? current.filter((id) => id !== projId)
      : [...current, projId];
    setEditingUser({ ...editingUser, assignedProjects: updated });
  };

  const preparedUserSearch = prepareSmartSearchQuery(searchQuery);
  const filteredUsers = users.filter((u) => {
    if (!preparedUserSearch.norm) return true;
    return matchesSmartSearch(preparedUserSearch, [
      u.displayName,
      u.email,
      u.jobTitle,
      u.phone
    ]);
  });

  const activeCount = users.filter((u) => u.status === 'active').length;
  const disabledCount = users.filter((u) => u.status === 'disabled').length;
  const editModeCount = users.filter((u) => getUserAccessMode(u) === 'edit').length;
  const viewModeCount = users.filter((u) => getUserAccessMode(u) === 'view').length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-600" />
            <span>إدارة المستخدمين والصلاحيات</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 font-medium mt-0.5">
            إضافة المستخدمين، تحديد وضع الصلاحية (معدل EDIT / قارئ فقط VIEW)، وتخصيص المواقع والمشاريع المصرح بها
          </p>
        </div>

        {canEditUsers && (
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            {siteEditUsersWithoutReportEdit.length > 0 && (
              <button
                type="button"
                disabled={isApplyingBulkReportEdit}
                onClick={() => void handleEnableEditReportsForAllUsers()}
                className="px-3.5 py-2.5 bg-violet-50 hover:bg-violet-100 dark:bg-violet-950/70 dark:hover:bg-violet-900/60 text-violet-800 dark:text-violet-300 border border-violet-200 dark:border-violet-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap disabled:opacity-60"
              >
                {isApplyingBulkReportEdit ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Pencil className="w-3.5 h-3.5" />
                )}
                <span>تفعيل تعديل التقرير للجميع ({siteEditUsersWithoutReportEdit.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenCreateModal}
              className="px-4 py-2.5 bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              <span>إضافة مستخدم جديد</span>
            </button>
          </div>
        )}
      </div>

      {actionFeedback && (
        <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-800 rounded-xl text-emerald-800 dark:text-emerald-300 text-xs sm:text-sm font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{actionFeedback}</span>
        </div>
      )}

      {/* Users Summary KPI Strip */}
      <GlassKpiStage columns={5} ariaLabel="ملخص المستخدمين">
        <GlassKpiCard
          title="إجمالي المستخدمين"
          value={users.length}
          unit="حساب"
          note="الحسابات المسجلة بالنظام"
          icon={<Users className="w-[18px] h-[18px]" />}
          tint="blue"
          calmGrayNote
        />
        <GlassKpiCard
          title="حسابات نشطة"
          value={activeCount}
          unit={`/ ${users.length}`}
          isFraction
          note="مصرح لهم بالدخول"
          icon={<CheckCircle2 className="w-[18px] h-[18px]" />}
          tint="emerald"
        />
        <GlassKpiCard
          title="حسابات معطلة"
          value={disabledCount}
          unit="حساب"
          note={disabledCount > 0 ? 'موقوفة مؤقتاً' : 'لا توجد حسابات معطلة'}
          icon={<XCircle className="w-[18px] h-[18px]" />}
          tint="red"
          tintedNumber={disabledCount > 0}
        />
        <GlassKpiCard
          title="وضع معدل (EDIT)"
          value={editModeCount}
          unit="مستخدم"
          note="صلاحية إضافة وتعديل"
          icon={<Edit2 className="w-[18px] h-[18px]" />}
          tint="indigo"
        />
        <GlassKpiCard
          title="قارئ فقط (VIEW)"
          value={viewModeCount}
          unit="مستخدم"
          note="صلاحية عرض وتصدير فقط"
          icon={<Eye className="w-[18px] h-[18px]" />}
          tint="amber"
          spanTwoTablet
        />
      </GlassKpiStage>

      {/* Search Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالاسم، المسمى الوظيفي، أو البريد الإلكتروني..."
            className="w-full h-10 pr-9 pl-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
          />
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-3 pointer-events-none" />
        </div>
        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
          عرض {filteredUsers.length} من أصل {users.length} مستخدم
        </div>
      </div>

      {/* Users Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredUsers.map((user, index) => {
          const isMe = user.id === currentUser.id;
          const isSuper = isSuperAdminEmail(user.email);
          const userAccessMode = getUserAccessMode(user);
          const hasAll = user.role === 'admin' || user.allProjects === true || isSuper;
          const userProjs = projects.filter((p) => (user.assignedProjects || []).includes(p.id));
          const isConfirmingDelete = confirmDeleteId === user.id;

          return (
            <div
              key={user.id}
              className={`bg-white dark:bg-slate-900 rounded-2xl p-5 border transition-all shadow-xs flex flex-col justify-between ${
                user.status === 'disabled'
                  ? 'border-rose-200 dark:border-rose-900/60 opacity-75'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="space-y-3">
                {/* User Header */}
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {user.photoUrl && (
                      <img
                        src={user.photoUrl}
                        alt={user.displayName}
                        className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0 mt-0.5"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="font-bold text-base text-slate-900 dark:text-white truncate">
                          {!searchQuery.trim() && index === 2 ? 'DC MANGER' : user.displayName}
                        </h3>
                        {isMe && (
                          <span className="text-[10px] bg-[#F5B301] text-[#0B0D11] px-2 py-0.5 rounded-full font-bold">
                            أنت
                          </span>
                        )}
                        {isSuper && (
                          <span className="text-[10px] bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300 border border-violet-300 dark:border-violet-800 px-2 py-0.5 rounded-full font-bold inline-flex items-center gap-1">
                            <ShieldCheck className="w-3 h-3" />
                            <span>المسؤول الرئيسي</span>
                          </span>
                        )}
                      </div>

                    {user.jobTitle && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 mt-1 font-semibold">
                        <Briefcase className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                        <span className="truncate">{user.jobTitle}</span>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 mt-1 font-mono">
                      <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate" dir="ltr">{user.email}</span>
                    </div>

                    {user.phone && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 mt-0.5 font-mono">
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span dir="ltr">{user.phone}</span>
                      </div>
                    )}
                    </div>
                  </div>

                  {/* Role Badge */}
                  <span
                    className={`text-xs px-2.5 py-1 rounded-full font-bold shrink-0 ${
                      user.role === 'admin' || isSuper
                        ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                        : 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                    }`}
                  >
                    {user.role === 'admin' || isSuper ? 'مسؤول نظام (Admin)' : 'مستخدم موقع'}
                  </span>
                </div>

                {/* Status & Access Mode Indicators */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400 font-medium">حالة الحساب:</span>
                    {user.status === 'active' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>نشط ومفعل</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-bold">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>معطل</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400 font-medium">مستوى التحكم:</span>
                    {userAccessMode === 'edit' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                        <Edit2 className="w-3 h-3" />
                        <span>معدل (EDIT)</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold bg-violet-50 dark:bg-violet-950/70 text-violet-800 dark:text-violet-300 border border-violet-200 dark:border-violet-800">
                        <Eye className="w-3 h-3" />
                        <span>قارئ فقط (VIEW)</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Assigned Projects */}
                <div>
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                    المشاريع والمواقع المصرح بها:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {hasAll ? (
                      <span className="text-[11px] px-2.5 py-1 rounded-md font-bold bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        جميع المشاريع (صلاحية كاملة)
                      </span>
                    ) : userProjs.length === 0 ? (
                      <span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold">
                        لا توجد مشاريع مسندة
                      </span>
                    ) : (
                      userProjs.map((p) => (
                        <span
                          key={p.id}
                          className="text-[11px] px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900 font-semibold"
                        >
                          {p.name}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                {/* Tab Permissions Indicator */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400 font-medium flex items-center gap-1">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>التبويبات المصرح بها:</span>
                    </span>
                    {!isSuper && Array.isArray(user.allowedTabs) ? (
                      <span className="text-[11px] px-2 py-0.5 rounded-md font-bold bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                        مخصص ({user.allowedTabs.length} تبويب)
                      </span>
                    ) : (
                      <span className="text-[11px] px-2 py-0.5 rounded-md font-bold bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        كافة التبويبات
                      </span>
                    )}
                  </div>

                  {!isSuper && Array.isArray(user.allowedTabs) ? (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {user.allowedTabs.map((tabId) => (
                        <span
                          key={tabId}
                          className="text-[10.5px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold"
                        >
                          {getTabLabel(tabId)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    user.role === 'site' &&
                    !isSuper &&
                    user.canAccessExecutedWorks === false && (
                      <div className="flex items-center justify-between text-[11px] text-rose-600 dark:text-rose-400">
                        <span className="flex items-center gap-1">
                          <Hammer className="w-3 h-3" />
                          <span>الأعمال المنفذة محجوبة</span>
                        </span>
                      </div>
                    )
                  )}
                </div>

                {/* Daily Report Editing Permission Indicator & Quick Toggle */}
                {user.role === 'site' && !isSuper && (
                  <div className="flex items-center justify-between gap-2 text-xs pt-1 border-t border-slate-100 dark:border-slate-800/80">
                    <span className="text-slate-600 dark:text-slate-400 font-medium flex items-center gap-1">
                      <Pencil className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                      <span>تعديل التقرير اليومي:</span>
                    </span>
                    {userAccessMode === 'view' ? (
                      <span className="text-[11px] px-2 py-0.5 rounded-md font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                        غير متاح (VIEW)
                      </span>
                    ) : canEditUsers ? (
                      <button
                        type="button"
                        onClick={() => void toggleEditDailyReports(user)}
                        className={`text-[11px] px-2 py-0.5 rounded-md font-bold border transition-colors cursor-pointer ${
                          canUserEditDailyReports(user)
                            ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                            : 'bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-100'
                        }`}
                        title={
                          canUserEditDailyReports(user)
                            ? 'اضغط لإيقاف صلاحية تعديل التقرير اليومي'
                            : 'اضغط لتفعيل صلاحية تعديل التقرير اليومي'
                        }
                      >
                        {canUserEditDailyReports(user) ? 'مفعّل ✓' : 'معطّل'}
                      </button>
                    ) : (
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-md font-bold border ${
                          canUserEditDailyReports(user)
                            ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : 'bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                        }`}
                      >
                        {canUserEditDailyReports(user) ? 'مفعّل' : 'معطّل'}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              {canEditUsers && (
                <div className="pt-3 mt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                  {isConfirmingDelete ? (
                    <div className="flex items-center justify-between gap-2 bg-rose-50 dark:bg-rose-950/50 p-2 rounded-xl border border-rose-200 dark:border-rose-800">
                      <span className="font-bold text-rose-800 dark:text-rose-200">تأكيد حذف المستخدم؟</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDeleteUser(user)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                        >
                          حذف نهائي
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 cursor-pointer"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditError(null);
                          setEditingUser({ ...user, accessMode: userAccessMode });
                        }}
                        className="px-3 py-1.5 rounded-lg font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950 dark:hover:text-blue-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                        title="تعديل بيانات ومشاريع وصلاحية المستخدم"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>تعديل الصلاحيات</span>
                      </button>

                      {!isSuper && !isMe && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => toggleAccessMode(user)}
                            className={`px-2 py-1.5 rounded-lg border font-bold text-[11px] flex items-center gap-1 transition-colors cursor-pointer ${
                              userAccessMode === 'edit'
                                ? 'border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950'
                                : 'border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950'
                            }`}
                            title={
                              userAccessMode === 'edit'
                                ? 'تحويل إلى قارئ فقط (VIEW)'
                                : 'تحويل إلى معدل (EDIT)'
                            }
                          >
                            {userAccessMode === 'edit' ? (
                              <>
                                <Eye className="w-3.5 h-3.5" />
                                <span>VIEW</span>
                              </>
                            ) : (
                              <>
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>EDIT</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleStatus(user)}
                            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                              user.status === 'active'
                                ? 'border-slate-200 dark:border-slate-700 text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-950'
                                : 'border-emerald-200 dark:border-emerald-800 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950'
                            }`}
                            title={user.status === 'active' ? 'تعطيل الحساب' : 'تفعيل الحساب'}
                          >
                            {user.status === 'active' ? (
                              <Lock className="w-4 h-4" />
                            ) : (
                              <Unlock className="w-4 h-4" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(user.id)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950 transition-colors cursor-pointer"
                            title="حذف المستخدم"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Edit User & Assigned Projects Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl p-4 sm:p-6 pb-safe shadow-xl border-t sm:border border-slate-200 dark:border-slate-800 space-y-4 sm:my-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 dark:text-white text-base">
                  تعديل بيانات المستخدم والمشاريع
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 font-mono mt-0.5" dir="ltr">
                  {editingUser.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/80 border border-red-300 dark:border-red-800 rounded-xl text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEditUser} className="space-y-4 text-xs sm:text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الاسم الكامل
                  </label>
                  <input
                    type="text"
                    required
                    value={editingUser.displayName}
                    onChange={(e) =>
                      setEditingUser({ ...editingUser, displayName: e.target.value })
                    }
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    المسمى الوظيفي
                  </label>
                  <input
                    type="text"
                    value={editingUser.jobTitle || ''}
                    onChange={(e) =>
                      setEditingUser({ ...editingUser, jobTitle: e.target.value })
                    }
                    placeholder="مهندس موقع / مراقب وثائق"
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                  />
                </div>
              </div>

              {!isSuperAdminEmail(editingUser.email) && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        الدور والصلاحية
                      </label>
                      <select
                        value={editingUser.role}
                        onChange={(e) => {
                          const nextRole = e.target.value as UserRole;
                          let nextAllowedTabs = editingUser.allowedTabs;
                          if (Array.isArray(nextAllowedTabs)) {
                            const validIds = new Set(getTabOptionsForRole(nextRole).map((o) => o.id));
                            const kept = nextAllowedTabs.filter((t) => validIds.has(t));
                            nextAllowedTabs =
                              kept.length > 0
                                ? kept
                                : getTabOptionsForRole(nextRole)
                                    .filter((o) => !(getUserAccessMode(editingUser) === 'view' && o.editOnly))
                                    .map((o) => o.id);
                          }
                          setEditingUser({
                            ...editingUser,
                            role: nextRole,
                            allProjects: nextRole === 'admin' ? true : editingUser.allProjects,
                            allowedTabs: nextAllowedTabs
                          });
                        }}
                        className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white font-bold"
                      >
                        <option value="site">مهندس / مراقب موقع (Site)</option>
                        <option value="admin">مسؤول النظام / مدير DC (Admin)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        رقم الجوال (اختياري)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={editingUser.phone || ''}
                        onChange={(e) =>
                          setEditingUser({ ...editingUser, phone: e.target.value })
                        }
                        className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white font-mono text-left"
                      />
                    </div>
                  </div>

                  {/* Access Mode Selector (EDIT / VIEW) */}
                  {editingUser.id !== currentUser.id && (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                        مستوى التحكم في النظام (EDIT / VIEW)
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setEditingUser({ ...editingUser, accessMode: 'edit' })
                          }
                          className={`p-3 rounded-xl border text-right transition-all cursor-pointer ${
                            getUserAccessMode(editingUser) === 'edit'
                              ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 ring-2 ring-blue-500/20'
                              : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                              <Edit2 className="w-3.5 h-3.5 text-blue-600" />
                              <span>معدل</span>
                            </span>
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-200">
                              EDIT
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                            صلاحية الإضافة والتعديل والرفع والحذف
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setEditingUser({ ...editingUser, accessMode: 'view' })
                          }
                          className={`p-3 rounded-xl border text-right transition-all cursor-pointer ${
                            getUserAccessMode(editingUser) === 'view'
                              ? 'bg-violet-50 dark:bg-violet-950/60 border-violet-500 ring-2 ring-violet-500/20'
                              : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                              <Eye className="w-3.5 h-3.5 text-violet-600" />
                              <span>قارئ فقط</span>
                            </span>
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900 text-violet-800 dark:text-violet-200">
                              VIEW
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                            عرض وتصفية وتصدير فقط بدون تعديل
                          </p>
                        </button>
                      </div>
                    </div>
                  )}
                  {/* Granular Tab Access Control (All General & Project Sub-Tabs) */}
                  {editingUser.id !== currentUser.id && (
                    <TabPermissionsPicker
                      role={editingUser.role}
                      accessMode={getUserAccessMode(editingUser)}
                      isCustomTabs={Array.isArray(editingUser.allowedTabs)}
                      selectedTabs={editingUser.allowedTabs || []}
                      onToggleCustomMode={(custom) => {
                        if (!custom) {
                          setEditingUser({ ...editingUser, allowedTabs: undefined });
                        } else {
                          const mode = getUserAccessMode(editingUser);
                          const defaults = getTabOptionsForRole(editingUser.role)
                            .filter((o) => {
                              if (mode === 'view' && o.editOnly) return false;
                              if (
                                editingUser.role === 'site' &&
                                (o.id === 'submittal-tracker' || o.id === 'excel-logs-upload-center')
                              ) {
                                return false;
                              }
                              if (
                                editingUser.role === 'site' &&
                                o.id === 'executed-works' &&
                                editingUser.canAccessExecutedWorks === false
                              ) {
                                return false;
                              }
                              return true;
                            })
                            .map((o) => o.id);
                          setEditingUser({ ...editingUser, allowedTabs: defaults });
                        }
                      }}
                      onChangeTabs={(nextTabs) =>
                        setEditingUser({ ...editingUser, allowedTabs: nextTabs })
                      }
                    />
                  )}
                </>
              )}

              {/* Projects Access Permissions */}
              {editingUser.role === 'site' && (
                <div className="space-y-2.5">
                  {getUserAccessMode(editingUser) === 'edit' && (
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingUser.canEditDailyReports !== false}
                        onChange={(e) =>
                          setEditingUser({
                            ...editingUser,
                            canEditDailyReports: e.target.checked
                          })
                        }
                        className="w-4 h-4 rounded text-blue-600 focus:ring-[#F5B301]/60"
                      />
                      <div>
                        <span className="font-bold text-blue-900 dark:text-blue-200 text-xs flex items-center gap-1.5">
                          <Pencil className="w-3.5 h-3.5" />
                          <span>السماح بتعديل التقرير اليومي بعد الإرسال</span>
                        </span>
                        <span className="text-[11px] text-blue-700 dark:text-blue-400">
                          يتيح للمستخدم تعديل التقارير اليومية المرسلة لمشاريعه من «التقرير اليومي» و«التقارير» و«تقديماتي»
                        </span>
                      </div>
                    </label>
                  )}

                  {!Array.isArray(editingUser.allowedTabs) && (
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-violet-50/70 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingUser.canAccessExecutedWorks !== false}
                        onChange={(e) =>
                          setEditingUser({
                            ...editingUser,
                            canAccessExecutedWorks: e.target.checked
                          })
                        }
                        className="w-4 h-4 rounded text-violet-600 focus:ring-violet-500"
                      />
                      <div>
                        <span className="font-bold text-violet-900 dark:text-violet-200 text-xs flex items-center gap-1.5">
                          <Hammer className="w-3.5 h-3.5" />
                          <span>صلاحية الوصول إلى تبويب «الأعمال المنفذة بالموقع»</span>
                        </span>
                        <span className="text-[11px] text-violet-700 dark:text-violet-400">
                          يتيح للمستخدم عرض وتسجيل بنود الأعمال المنفذة للمشاريع المسندة إليه
                        </span>
                      </div>
                    </label>
                  )}

                  <label className="flex items-center gap-2.5 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editingUser.allProjects)}
                      onChange={(e) =>
                        setEditingUser({ ...editingUser, allProjects: e.target.checked })
                      }
                      className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
                    />
                    <div>
                      <span className="font-bold text-emerald-900 dark:text-emerald-200 text-xs block">
                        منح صلاحية الوصول إلى "جميع المشاريع"
                      </span>
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                        يتيح للمستخدم عرض وتقديم التقارير لجميع المشاريع الحالية والمستقبلية
                      </span>
                    </div>
                  </label>

                  {!editingUser.allProjects && (
                    <div className="space-y-2 max-h-52 overflow-y-auto p-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                          أو اختر المشاريع / المواقع المحددة:
                        </span>
                        {projects.length > 0 && (() => {
                          const selectedCount = (editingUser.assignedProjects || []).length;
                          const allChecked = selectedCount === projects.length;
                          return (
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-blue-600 dark:text-blue-400 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={allChecked}
                                ref={(el) => {
                                  if (el) el.indeterminate = selectedCount > 0 && !allChecked;
                                }}
                                onChange={() =>
                                  setEditingUser({
                                    ...editingUser,
                                    assignedProjects: allChecked ? [] : projects.map((p) => p.id)
                                  })
                                }
                                className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-[#F5B301]/60"
                              />
                              <span>{allChecked ? 'إلغاء الكل' : 'تحديد الكل'}</span>
                            </label>
                          );
                        })()}
                      </div>
                      {projects.map((p) => {
                        const isChecked = (editingUser.assignedProjects || []).includes(p.id);
                        return (
                          <label
                            key={p.id}
                            className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleProjectInEdit(p.id)}
                              className="w-4 h-4 rounded-md text-blue-600 focus:ring-[#F5B301]/60"
                            />
                            <div>
                              <span className="font-bold text-slate-800 dark:text-slate-200 block text-xs">
                                {p.name}
                              </span>
                              <span dir="ltr" className="text-[11px] text-slate-500 font-mono inline-block">{p.code}</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEdit}
                  className="px-5 py-2 bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] font-bold rounded-xl cursor-pointer shadow-xs flex items-center gap-2 disabled:opacity-50"
                >
                  {isSubmittingEdit && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>حفظ التعديلات</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create New User Modal */}
      {isCreating && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl p-4 sm:p-6 pb-safe shadow-xl border-t sm:border border-slate-200 dark:border-slate-800 space-y-4 sm:my-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 dark:text-white text-base">
                  إضافة مستخدم جديد للنظام
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  يُنشأ الحساب فوراً في Firebase Authentication مع تعيين المشاريع المصرح بها
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {createError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/80 border border-red-300 dark:border-red-800 rounded-xl text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{createError}</span>
              </div>
            )}

            <form onSubmit={handleCreateUser} className="space-y-4 text-xs sm:text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الاسم الكامل <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="مثال: م/ عبد الله الشمري"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    المسمى الوظيفي <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="مثال: مهندس موقع / مراقب وثائق"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    البريد الإلكتروني <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type="email"
                      required
                      dir="ltr"
                      placeholder="engineer@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full h-11 pr-9 pl-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white font-mono text-left"
                    />
                    <Mail className="w-4 h-4 text-slate-400 absolute right-3 top-3.5 pointer-events-none" />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    كلمة المرور <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      dir="ltr"
                      placeholder="6 أحرف على الأقل"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full h-11 pr-9 pl-9 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white font-mono text-left"
                    />
                    <KeyRound className="w-4 h-4 text-slate-400 absolute right-3 top-3.5 pointer-events-none" />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute left-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الدور والصلاحية
                  </label>
                  <select
                    value={role}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setRole(nextRole);
                      if (restrictCreateTabs) {
                        const validIds = new Set(getTabOptionsForRole(nextRole).map((o) => o.id));
                        const kept = createAllowedTabs.filter((t) => validIds.has(t));
                        setCreateAllowedTabs(
                          kept.length > 0
                            ? kept
                            : getTabOptionsForRole(nextRole)
                                .filter((o) => !(accessMode === 'view' && o.editOnly))
                                .map((o) => o.id)
                        );
                      }
                    }}
                    className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white font-bold"
                  >
                    <option value="site">مهندس / مراقب موقع (مقيد بمشاريع)</option>
                    <option value="admin">مسؤول النظام / مدير DC (كامل الصلاحيات)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    رقم الجوال (اختياري)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    placeholder="+966 50 000 0000"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full h-11 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-[#F5B301]/60 focus:outline-none dark:text-white font-mono text-left"
                  />
                </div>
              </div>

              {/* Access Mode Selector (EDIT / VIEW) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  مستوى التحكم في النظام (EDIT / VIEW)
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setAccessMode('edit')}
                    className={`p-3 rounded-xl border text-right transition-all cursor-pointer ${
                      accessMode === 'edit'
                        ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 ring-2 ring-blue-500/20'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Edit2 className="w-3.5 h-3.5 text-blue-600" />
                        <span>معدل</span>
                      </span>
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-200">
                        EDIT
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                      صلاحية الإضافة والتعديل والرفع والحذف
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAccessMode('view')}
                    className={`p-3 rounded-xl border text-right transition-all cursor-pointer ${
                      accessMode === 'view'
                        ? 'bg-violet-50 dark:bg-violet-950/60 border-violet-500 ring-2 ring-violet-500/20'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5 text-violet-600" />
                        <span>قارئ فقط</span>
                      </span>
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900 text-violet-800 dark:text-violet-200">
                        VIEW
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                      عرض وتصفية وتصدير فقط بدون تعديل
                    </p>
                  </button>
                </div>
              </div>

              {/* Granular Tab Access Control (All General & Project Sub-Tabs) */}
              <TabPermissionsPicker
                role={role}
                accessMode={accessMode}
                isCustomTabs={restrictCreateTabs}
                selectedTabs={createAllowedTabs}
                onToggleCustomMode={(custom) => {
                  setRestrictCreateTabs(custom);
                  if (custom && createAllowedTabs.length === 0) {
                    const defaults = getTabOptionsForRole(role)
                      .filter((o) => {
                        if (accessMode === 'view' && o.editOnly) return false;
                        if (
                          role === 'site' &&
                          (o.id === 'submittal-tracker' || o.id === 'excel-logs-upload-center')
                        ) {
                          return false;
                        }
                        return true;
                      })
                      .map((o) => o.id);
                    setCreateAllowedTabs(defaults);
                  }
                }}
                onChangeTabs={setCreateAllowedTabs}
              />

              {/* Projects Assignment (if site role) */}
              {role === 'site' && (
                <div className="space-y-2.5">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    المشاريع والمواقع المصرح بها:
                  </label>

                  {accessMode === 'edit' && (
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={canEditDailyReports}
                        onChange={(e) => setCanEditDailyReports(e.target.checked)}
                        className="w-4 h-4 rounded text-blue-600 focus:ring-[#F5B301]/60"
                      />
                      <span className="font-bold text-blue-900 dark:text-blue-200 text-xs flex items-center gap-1.5">
                        <Pencil className="w-3.5 h-3.5" />
                        <span>السماح بتعديل التقرير اليومي بعد الإرسال</span>
                      </span>
                    </label>
                  )}

                  {!restrictCreateTabs && (
                    <label className="flex items-center gap-2.5 p-3 rounded-xl bg-violet-50/70 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={canAccessExecutedWorks}
                        onChange={(e) => setCanAccessExecutedWorks(e.target.checked)}
                        className="w-4 h-4 rounded text-violet-600 focus:ring-violet-500"
                      />
                      <span className="font-bold text-violet-900 dark:text-violet-200 text-xs flex items-center gap-1.5">
                        <Hammer className="w-3.5 h-3.5" />
                        <span>السماح بالوصول إلى تبويب «الأعمال المنفذة بالموقع»</span>
                      </span>
                    </label>
                  )}

                  <label className="flex items-center gap-2.5 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allProjects}
                      onChange={(e) => setAllProjects(e.target.checked)}
                      className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="font-bold text-emerald-900 dark:text-emerald-200 text-xs">
                      جميع المشاريع (منح صلاحية الوصول لكافة المواقع)
                    </span>
                  </label>

                  {!allProjects && (
                    <div className="space-y-1.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 max-h-40 overflow-y-auto">
                      {projects.length === 0 ? (
                        <p className="text-xs text-slate-500">لا توجد مشاريع مضافة حالياً.</p>
                      ) : (
                        <>
                          {(() => {
                            const allChecked = assignedProjects.length === projects.length;
                            return (
                              <label className="flex items-center justify-between gap-2 cursor-pointer text-xs py-1 pb-2 mb-1 border-b border-slate-200 dark:border-slate-700 font-bold">
                                <span className="inline-flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={allChecked}
                                    ref={(el) => {
                                      if (el) {
                                        el.indeterminate =
                                          assignedProjects.length > 0 && !allChecked;
                                      }
                                    }}
                                    onChange={() =>
                                      setAssignedProjects(
                                        allChecked ? [] : projects.map((p) => p.id)
                                      )
                                    }
                                    className="w-4 h-4 rounded-md text-blue-600 focus:ring-[#F5B301]/60"
                                  />
                                  <span className="text-slate-900 dark:text-white">
                                    {allChecked ? 'إلغاء الكل' : 'تحديد الكل'}
                                  </span>
                                </span>
                                <span className="font-mono text-[11px] text-slate-500">
                                  {assignedProjects.length}/{projects.length}
                                </span>
                              </label>
                            );
                          })()}
                          {projects.map((p) => {
                          const isChecked = assignedProjects.includes(p.id);
                          return (
                            <label key={p.id} className="flex items-center gap-2 cursor-pointer text-xs py-1">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleProjectInAssign(p.id)}
                                className="w-4 h-4 rounded-md text-blue-600 focus:ring-[#F5B301]/60"
                              />
                              <span className="text-slate-800 dark:text-slate-200 font-semibold">
                                {p.name} ({p.code})
                              </span>
                            </label>
                          );
                        })}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsCreating(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingCreate}
                  className="px-5 py-2 bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] font-bold rounded-xl cursor-pointer shadow-xs flex items-center gap-2 disabled:opacity-50"
                >
                  {isSubmittingCreate && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>إنشاء المستخدم</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
