import { Project, UserProfile, UserAccessMode } from '../types';
import { isSuperAdminEmail } from '../config';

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
export function getAccessibleProjects(user: UserProfile | null | undefined, projects: Project[]): Project[] {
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
export function canAccessProject(user: UserProfile | null | undefined, projectId?: string | null): boolean {
  if (!user || !projectId) return false;
  if (hasAllProjectsAccess(user)) return true;
  const assigned = Array.isArray(user.assignedProjects) ? user.assignedProjects : [];
  return assigned.includes(projectId);
}

/**
 * Checks whether a user is allowed to access the "الأعمال المنفذة بالموقع" tab.
 */
export function canAccessExecutedWorksTab(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'admin' || isSuperAdminEmail(user.email)) return true;
  return user.canAccessExecutedWorks !== false;
}

/**
 * Checks whether a user is allowed to access the "تسليمات الموقع" tab.
 * Enabled for all active authenticated user emails.
 */
export function canAccessSiteDeliverablesTab(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  return user.status !== 'disabled';
}
