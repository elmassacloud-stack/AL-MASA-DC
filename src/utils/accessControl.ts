import { AppTabId, Project, UserProfile, UserAccessMode, UserRole } from '../types';
import { isSuperAdminEmail } from '../config';

export interface TabPermissionOption {
  id: AppTabId;
  label: string;
  group: 'project' | 'general';
  editOnly?: boolean;
}

export const ALL_VALID_APP_TAB_IDS: readonly AppTabId[] = [
  'daily-report',
  'reports',
  'executed-works',
  'site-deliverables',
  'submittal-tracker',
  'my-submissions',
  'excel-logs',
  'excel-logs-dashboard',
  'excel-logs-upload-center',
  'project-reviews',
  'dashboard',
  'issues',
  'report-issue',
  'tasks',
  'my-tasks',
  'personal-notes',
  'my-expenses',
  'export-center',
  'education',
  'projects',
  'users'
] as const;

export const PROJECT_SCOPED_TAB_IDS: readonly AppTabId[] = [
  'daily-report',
  'reports',
  'executed-works',
  'site-deliverables',
  'submittal-tracker',
  'my-submissions',
  'excel-logs',
  'project-archive'
] as const;

export const ADMIN_TAB_OPTIONS: readonly TabPermissionOption[] = [
  // Project sub-tabs
  { id: 'reports', label: 'التقارير', group: 'project' },
  { id: 'site-deliverables', label: 'استلامات الموقع', group: 'project' },
  { id: 'executed-works', label: 'الأعمال المنفذة', group: 'project' },
  { id: 'submittal-tracker', label: 'تتبع التقديمات', group: 'project' },
  { id: 'excel-logs', label: 'شيت اللوج', group: 'project' },
  // General tabs
  { id: 'dashboard', label: 'المؤشرات', group: 'general' },
  { id: 'excel-logs-dashboard', label: 'لوحة تحليل اللوجات', group: 'general' },
  { id: 'excel-logs-upload-center', label: 'مركز رفع اللوجات', group: 'general' },
  { id: 'project-reviews', label: 'المراجعة والتقارير', group: 'general' },
  { id: 'issues', label: 'المشكلات', group: 'general' },
  { id: 'tasks', label: 'المهام', group: 'general' },
  { id: 'personal-notes', label: 'مهامي الشخصية', group: 'general' },
  { id: 'my-expenses', label: 'مصاريفي', group: 'general' },
  { id: 'export-center', label: 'مركز التصدير', group: 'general' },
  { id: 'projects', label: 'إدارة المشاريع', group: 'general' },
  { id: 'users', label: 'إدارة المستخدمين', group: 'general' }
] as const;

export const SITE_TAB_OPTIONS: readonly TabPermissionOption[] = [
  // Project sub-tabs
  { id: 'daily-report', label: 'التقرير اليومي', group: 'project', editOnly: true },
  { id: 'reports', label: 'التقارير', group: 'project' },
  { id: 'executed-works', label: 'الأعمال المنفذة', group: 'project' },
  { id: 'site-deliverables', label: 'استلامات الموقع', group: 'project' },
  { id: 'my-submissions', label: 'تقديماتي', group: 'project' },
  { id: 'submittal-tracker', label: 'تتبع التقديمات', group: 'project' },
  { id: 'excel-logs', label: 'شيت اللوج', group: 'project' },
  // General tabs
  { id: 'excel-logs-dashboard', label: 'لوحة تحليل اللوجات', group: 'general' },
  { id: 'excel-logs-upload-center', label: 'مركز رفع اللوجات', group: 'general' },
  { id: 'project-reviews', label: 'المراجعة والتقارير', group: 'general' },
  { id: 'report-issue', label: 'إبلاغ عن عائق', group: 'general', editOnly: true },
  { id: 'my-tasks', label: 'المهام', group: 'general' },
  { id: 'personal-notes', label: 'مهامي الشخصية', group: 'general' },
  { id: 'my-expenses', label: 'مصاريفي', group: 'general' }
] as const;

export function getTabOptionsForRole(role: UserRole): readonly TabPermissionOption[] {
  return role === 'admin' ? ADMIN_TAB_OPTIONS : SITE_TAB_OPTIONS;
}

export function getTabLabel(tabId: AppTabId): string {
  if (tabId === 'education') return 'تعليمي';
  const found =
    ADMIN_TAB_OPTIONS.find((t) => t.id === tabId) ||
    SITE_TAB_OPTIONS.find((t) => t.id === tabId);
  return found ? found.label : tabId;
}

export function isProjectScopedTab(tabId: string): boolean {
  return (PROJECT_SCOPED_TAB_IDS as readonly string[]).includes(tabId);
}

/**
 * Matches the "درة الكرز" project (e.g. درة الكرز المرحلة الثانية) so that
 * Dorrat Al-Karaz-specific sub-tabs like "المراجعة والتقارير" appear exclusively under it.
 */
export function isDorratAlKarazProject(project?: Pick<Project, 'name' | 'code'> | null): boolean {
  if (!project) return false;
  const normalizedName = (project.name || '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return (
    normalizedName.includes('دره الكرز') ||
    normalizedName.includes('درة الكرز') ||
    normalizedName.includes('dorrat al-karaz') ||
    normalizedName.includes('dorrat alkaraz')
  );
}

/**
 * Matches ONLY the pilot project "تجربة" (by exact normalized Arabic name or dedicated pilot code)
 * so the Admin-only "أرشيف المشروع" tab is strictly scoped to this project.
 */
export function isArchivePilotProject(project?: Pick<Project, 'name' | 'code'> | null): boolean {
  if (!project) return false;
  const normalizeArabic = (value: string) =>
    value
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  const normalizedName = normalizeArabic(project.name || '');
  const normalizedCode = normalizeArabic(project.code || '');

  return (
    normalizedName === 'تجربه' ||
    normalizedCode === 'تجربه' ||
    normalizedCode === 'tajriba' ||
    normalizedCode === 'trial'
  );
}

/**
 * Resolves a clean, R2-safe project code segment for `dc/projects/{projectCode}/...`.
 */
export function resolveArchiveProjectCode(project: Pick<Project, 'id' | 'code'>): string {
  const rawCode = (project.code || '').trim();
  if (/^[a-zA-Z0-9._-]{1,64}$/.test(rawCode)) {
    return rawCode;
  }
  const asciiSanitized = rawCode
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (asciiSanitized) {
    return asciiSanitized;
  }
  return project.id.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 64) || 'project';
}

/**
 * Checks whether the current user can open the "أرشيف المشروع" tab for a given project.
 * Strictly requires BOTH an active Admin account AND the pilot project "تجربة".
 */
export function canAccessProjectArchive(
  user: UserProfile | null | undefined,
  project?: Pick<Project, 'name' | 'code'> | null
): boolean {
  if (!user || user.status === 'disabled') return false;
  const isAdminAccount = user.role === 'admin' || isSuperAdminEmail(user.email);
  if (!isAdminAccount) return false;
  return isArchivePilotProject(project);
}

/**
 * Returns a deduplicated list of valid AppTabId values, or undefined if not restricted.
 */
export function normalizeAllowedTabs(raw?: unknown): AppTabId[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const validSet = new Set<string>(ALL_VALID_APP_TAB_IDS);
  const cleaned = Array.from(
    new Set(
      raw.filter((id): id is AppTabId => typeof id === 'string' && validSet.has(id))
    )
  ).slice(0, 30);
  return cleaned;
}

/**
 * Resolves the effective access mode ('edit' or 'view') for a user.
 * Super Admin and legacy profiles without accessMode always default to 'edit'.
 */
export function getUserAccessMode(user?: UserProfile | null): UserAccessMode {
  if (!user) return 'view';
  if (isSuperAdminEmail(user.email)) return 'edit';
  return user.accessMode === 'view' ? 'view' : 'edit';
}

/**
 * Returns true if the user is allowed to create, modify, upload, or delete records (EDIT mode).
 */
export function canUserEdit(user?: UserProfile | null): boolean {
  if (!user || user.status === 'disabled') return false;
  return getUserAccessMode(user) === 'edit';
}

/**
 * Returns true if the user is strictly in read-only mode (VIEW mode).
 */
export function isViewOnlyUser(user?: UserProfile | null): boolean {
  if (!user) return true;
  return getUserAccessMode(user) === 'view';
}

/**
 * Returns true if the user is allowed to edit submitted daily reports.
 * Active EDIT users default to true unless explicitly revoked via `canEditDailyReports: false`.
 */
export function canUserEditDailyReports(user?: UserProfile | null): boolean {
  if (!user || user.status === 'disabled') return false;
  if (!canUserEdit(user)) return false;
  if (user.role === 'admin' || isSuperAdminEmail(user.email)) return true;
  return user.canEditDailyReports !== false;
}

/**
 * Checks whether the user can edit a specific daily report document.
 * Matches Firestore security rules (`userDataCanUpdateReport`).
 */
export function canUserEditReport(
  user: UserProfile | null | undefined,
  report: {
    projectId: string;
    senderId?: string;
    senderEmail?: string;
    originalSenderEmail?: string;
  }
): boolean {
  if (!canUserEditDailyReports(user) || !user) return false;
  if (user.role === 'admin' || isSuperAdminEmail(user.email)) return true;
  const normalizedEmail = (user.email || '').trim().toLowerCase();
  const isOwner =
    report.senderId === user.id ||
    (!!normalizedEmail &&
      ((report.senderEmail || '').trim().toLowerCase() === normalizedEmail ||
        (report.originalSenderEmail || '').trim().toLowerCase() === normalizedEmail));
  return isOwner || canAccessProject(user, report.projectId);
}

/**
 * Checks if a user has unrestricted access to all projects.
 */
export function hasAllProjectsAccess(user?: UserProfile | null): boolean {
  if (!user) return false;
  return (
    user.role === 'admin' ||
    isSuperAdminEmail(user.email) ||
    user.allProjects === true
  );
}

/**
 * Returns ONLY the projects the user is permitted to view and submit against.
 */
export function getAccessibleProjects(
  user: UserProfile | null | undefined,
  projects: Project[]
): Project[] {
  if (!user) return [];
  if (hasAllProjectsAccess(user)) {
    return projects;
  }
  const assigned = Array.isArray(user.assignedProjects) ? user.assignedProjects : [];
  return projects.filter((p) => assigned.includes(p.id));
}

/**
 * Checks whether a user is allowed to access a specific project ID.
 */
export function canAccessProject(
  user: UserProfile | null | undefined,
  projectId?: string | null
): boolean {
  if (!user || !projectId) return false;
  if (hasAllProjectsAccess(user)) return true;
  const assigned = Array.isArray(user.assignedProjects) ? user.assignedProjects : [];
  return assigned.includes(projectId);
}

/**
 * Checks if a user has unrestricted access to ALL projects (regular + review-only)
 * inside the independent "المراجعة والتقارير" tab.
 */
export function hasAllReviewProjectsAccess(user?: UserProfile | null): boolean {
  if (!user || user.status === 'disabled') return false;
  return (
    user.role === 'admin' ||
    isSuperAdminEmail(user.email) ||
    user.reviewAllProjects === true
  );
}

/**
 * Checks whether a user is allowed to access a specific project ID inside the
 * independent "المراجعة والتقارير" tab.
 */
export function canAccessReviewProject(
  user: UserProfile | null | undefined,
  projectId?: string | null
): boolean {
  if (!user || user.status === 'disabled' || !projectId) return false;
  if (hasAllReviewProjectsAccess(user)) return true;
  const assigned = Array.isArray(user.reviewAssignedProjects) ? user.reviewAssignedProjects : [];
  return assigned.includes(projectId);
}

/**
 * Filters a combined list of regular & review-only projects down to those
 * permitted for the user inside "المراجعة والتقارير".
 */
export function getAccessibleReviewProjects<T extends { id: string }>(
  user: UserProfile | null | undefined,
  candidates: T[]
): T[] {
  if (!user || user.status === 'disabled') return [];
  if (hasAllReviewProjectsAccess(user)) return candidates;
  const assigned = Array.isArray(user.reviewAssignedProjects) ? user.reviewAssignedProjects : [];
  return candidates.filter((p) => assigned.includes(p.id));
}

/**
 * Checks whether a user is allowed to view/navigate to a specific general or project sub-tab.
 * - `profile` is always allowed for active users.
 * - Super Admin always has full access to all tabs.
 * - When `user.allowedTabs` is defined (array), ONLY tabs in that list are permitted.
 * - Write-only tabs (`daily-report`, `report-issue`) are always blocked for VIEW-only users.
 */
export function canAccessTab(
  user: UserProfile | null | undefined,
  tabId: string
): boolean {
  if (!user || user.status === 'disabled') return false;
  if (tabId === 'dashboard' && user.role !== 'admin') return false;
  if (tabId === 'project-archive') {
    return user.role === 'admin' || isSuperAdminEmail(user.email);
  }
  if (tabId === 'profile' || tabId === 'education') return true;
  if (isSuperAdminEmail(user.email)) return true;

  const isViewOnly = isViewOnlyUser(user);
  if (isViewOnly && (tabId === 'daily-report' || tabId === 'report-issue')) {
    return false;
  }

  const roleOptions = getTabOptionsForRole(user.role);
  if (!roleOptions.some((opt) => opt.id === tabId)) {
    return false;
  }

  if (Array.isArray(user.allowedTabs)) {
    return user.allowedTabs.includes(tabId as AppTabId);
  }

  // Unrestricted legacy default behavior by role
  if (user.role === 'admin') return true;

  if (tabId === 'submittal-tracker') return false;
  if (tabId === 'excel-logs-upload-center') return false;
  if (tabId === 'executed-works') return user.canAccessExecutedWorks !== false;
  if (tabId === 'site-deliverables') return true;
  return true;
}

/**
 * Checks whether a user is allowed to access the "الأعمال المنفذة بالموقع" tab.
 */
export function canAccessExecutedWorksTab(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  return canAccessTab(user, 'executed-works');
}

/**
 * Checks whether a user is allowed to access the "تسليمات الموقع" tab.
 */
export function canAccessSiteDeliverablesTab(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  return canAccessTab(user, 'site-deliverables');
}

/**
 * Picks the best default landing tab for a user based on their role, accessMode, and allowedTabs.
 */
export function getDefaultLandingTab(user: UserProfile | null | undefined): string {
  if (!user) return 'profile';
  const priorityOrder: AppTabId[] =
    user.role === 'admin'
      ? [
          'dashboard',
          'excel-logs-dashboard',
          'excel-logs-upload-center',
          'project-reviews',
          'reports',
          'excel-logs',
          'submittal-tracker',
          'site-deliverables',
          'executed-works',
          'issues',
          'tasks',
          'export-center',
          'personal-notes',
          'my-expenses',
          'education',
          'projects',
          'users'
        ]
      : [
          'daily-report',
          'reports',
          'excel-logs-dashboard',
          'excel-logs-upload-center',
          'project-reviews',
          'excel-logs',
          'executed-works',
          'site-deliverables',
          'my-submissions',
          'submittal-tracker',
          'my-tasks',
          'report-issue',
          'personal-notes',
          'my-expenses',
          'education'
        ];

  for (const tabId of priorityOrder) {
    if (canAccessTab(user, tabId)) {
      return tabId;
    }
  }
  return 'profile';
}
