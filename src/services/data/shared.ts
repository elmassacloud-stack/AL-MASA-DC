import { AppTabId, UserProfile, UserRole, UserAccessMode } from '../../types';
import { isSuperAdminEmail } from '../../config';
import { stripUndefined } from '../firebase';
import { normalizeNotificationPreferences } from '../../utils/notificationPreferences';
import { normalizeAllowedTabs } from '../../utils/accessControl';

export { stripUndefined };

const memoryStorageFallback = new Map<string, string>();
const memoryJsonCache = new Map<string, unknown>();
const lastPersistedSerialized = new Map<string, string>();
const pendingStorageTimers = new Map<string, ReturnType<typeof setTimeout>>();
const keyVersions = new Map<string, number>();
const STORAGE_DEBOUNCE_MS = 300;

function bumpKeyVersion(key: string): void {
  keyVersions.set(key, (keyVersions.get(key) ?? 0) + 1);
}

function isQuotaExceededError(err: unknown): boolean {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    return (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014
    );
  }
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      ((err as { name?: string }).name === 'QuotaExceededError' ||
        (err as { name?: string }).name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

function flushStorageKey(key: string): void {
  const timer = pendingStorageTimers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingStorageTimers.delete(key);
  }

  let serialized: string | undefined;
  if (memoryJsonCache.has(key)) {
    try {
      serialized = JSON.stringify(memoryJsonCache.get(key));
      memoryStorageFallback.set(key, serialized);
    } catch {
      return;
    }
  } else {
    serialized = memoryStorageFallback.get(key);
  }

  if (serialized === undefined) return;
  if (lastPersistedSerialized.get(key) === serialized) return;

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, serialized);
      lastPersistedSerialized.set(key, serialized);
    }
  } catch (err) {
    if (isQuotaExceededError(err)) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // ignore cleanup error
      }
      lastPersistedSerialized.delete(key);
    }
  }
}

function scheduleStorageFlush(key: string): void {
  const existingTimer = pendingStorageTimers.get(key);
  if (existingTimer !== undefined) {
    clearTimeout(existingTimer);
  }
  const timer = setTimeout(() => {
    pendingStorageTimers.delete(key);
    flushStorageKey(key);
  }, STORAGE_DEBOUNCE_MS);
  pendingStorageTimers.set(key, timer);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const key of Array.from(pendingStorageTimers.keys())) {
      flushStorageKey(key);
    }
  });
}

export const safeStorage = {
  getVersion(key: string): number {
    return keyVersions.get(key) ?? 0;
  },
  getJson<T>(key: string, fallback: T): T {
    if (memoryJsonCache.has(key)) {
      const cached = memoryJsonCache.get(key);
      return (cached === undefined ? fallback : cached) as T;
    }
    const raw = this.getItem(key);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as T;
      memoryJsonCache.set(key, parsed);
      return parsed;
    } catch {
      return fallback;
    }
  },
  getItem(key: string): string | null {
    if (memoryStorageFallback.has(key)) {
      return memoryStorageFallback.get(key) ?? null;
    }
    if (memoryJsonCache.has(key)) {
      try {
        const serialized = JSON.stringify(memoryJsonCache.get(key));
        memoryStorageFallback.set(key, serialized);
        return serialized;
      } catch {
        return null;
      }
    }
    try {
      const stored =
        typeof window !== 'undefined' && window.localStorage
          ? window.localStorage.getItem(key)
          : null;
      if (stored !== null) {
        memoryStorageFallback.set(key, stored);
        lastPersistedSerialized.set(key, stored);
      }
      return stored;
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    const prevMem = memoryStorageFallback.get(key);
    if (!memoryJsonCache.has(key) && prevMem === value && lastPersistedSerialized.get(key) === value) {
      return;
    }
    memoryJsonCache.delete(key);
    memoryStorageFallback.set(key, value);
    bumpKeyVersion(key);
    if (lastPersistedSerialized.get(key) === value) {
      return;
    }
    scheduleStorageFlush(key);
  },
  setJson(key: string, value: unknown): void {
    const prev = memoryJsonCache.get(key);
    let nextValue = value;
    // Ensure a fresh top-level reference if a caller mutated the cached array/object in place
    if (prev === value) {
      if (Array.isArray(value)) {
        nextValue = [...value];
      } else if (value && typeof value === 'object') {
        nextValue = { ...(value as Record<string, unknown>) };
      }
    }
    memoryJsonCache.set(key, nextValue);
    memoryStorageFallback.delete(key);
    bumpKeyVersion(key);
    scheduleStorageFlush(key);
  },
  removeItem(key: string): void {
    const existingTimer = pendingStorageTimers.get(key);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      pendingStorageTimers.delete(key);
    }
    memoryJsonCache.delete(key);
    memoryStorageFallback.delete(key);
    lastPersistedSerialized.delete(key);
    bumpKeyVersion(key);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors
    }
  }
};

export const STORAGE_KEYS = {
  PROJECTS: 'dc_projects_v2',
  REPORTS: 'dc_reports_v2',
  ISSUES: 'dc_issues_v2',
  TASKS: 'dc_tasks_v2',
  ANNOUNCEMENTS: 'dc_announcements_v2',
  EXECUTED_WORKS: 'dc_executed_works_v2',
  BOQ_ITEMS: 'dc_boq_items_v1',
  EXECUTION_IR_RECORDS: 'dc_execution_ir_records_v1',
  SITE_DELIVERABLES: 'dc_site_deliverables_v2',
  USERS: 'dc_users_v2',
  NOTIFICATIONS: 'dc_notifications_v2',
  PERSONAL_NOTES: 'dc_personal_notes_v2',
  PERSONAL_EXPENSES: 'dc_personal_expenses_v1',
  ACTIVITY_LOGS: 'dc_activity_logs_v2',
  EXCEL_LOGS: 'dc_shared_excel_logs_v2',
  CURRENT_USER: 'dc_active_user_v2',
  REPORT_DRAFT_PREFIX: 'dc_report_draft_',
  STALLED_DAYS_LIMIT: 'dc_stalled_days_limit',
  CUTOFF_HOUR: 'dc_cutoff_hour',
  BRAND_COLOR: 'dc_brand_color_v1'
};

export function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function normalizeAssignedProjectsList(projects?: unknown): string[] {
  if (!Array.isArray(projects)) return [];
  return Array.from(
    new Set(projects.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  ).sort();
}

export function normalizeUserProfile(
  raw: Partial<UserProfile>,
  docId: string,
  fallbackEmail?: string
): UserProfile {
  const email = normalizeEmail(raw.email || fallbackEmail);
  const role: UserRole = raw.role === 'admin' || isSuperAdminEmail(email) ? 'admin' : 'site';
  const accessMode: UserAccessMode = isSuperAdminEmail(email)
    ? 'edit'
    : raw.accessMode === 'view'
      ? 'view'
      : 'edit';
  const normalizedTabs = isSuperAdminEmail(email)
    ? undefined
    : normalizeAllowedTabs(raw.allowedTabs);
  const resolvedExecutedWorks =
    role === 'admin'
      ? normalizedTabs
        ? normalizedTabs.includes('executed-works')
        : true
      : normalizedTabs
        ? normalizedTabs.includes('executed-works')
        : raw.canAccessExecutedWorks !== false;
  const now = new Date().toISOString();
  return stripUndefined({
    id: docId,
    email,
    displayName: (raw.displayName || email || 'مستخدم').trim().slice(0, 150),
    jobTitle: raw.jobTitle !== undefined ? String(raw.jobTitle).trim().slice(0, 150) : undefined,
    role,
    accessMode,
    allProjects: role === 'admin' ? true : raw.allProjects === true,
    canAccessExecutedWorks: resolvedExecutedWorks,
    canAccessSiteDeliverables: true,
    canEditDailyReports: role === 'admin' ? true : raw.canEditDailyReports !== false,
    allowedTabs: normalizedTabs,
    assignedProjects: normalizeAssignedProjectsList(raw.assignedProjects),
    status: raw.status === 'disabled' ? 'disabled' : 'active',
    phone: raw.phone ? String(raw.phone).trim().slice(0, 40) : undefined,
    photoUrl:
      typeof raw.photoUrl === 'string' && raw.photoUrl.trim().length > 0
        ? raw.photoUrl.trim().slice(0, 350000)
        : undefined,
    notificationPreferences: raw.notificationPreferences
      ? normalizeNotificationPreferences(raw.notificationPreferences)
      : undefined,
    sessionNonce:
      typeof raw.sessionNonce === 'string' && raw.sessionNonce.trim().length > 0
        ? raw.sessionNonce.trim().slice(0, 80)
        : undefined,
    sessionsRevokedAt:
      typeof raw.sessionsRevokedAt === 'string' && raw.sessionsRevokedAt.trim().length > 0
        ? raw.sessionsRevokedAt.trim().slice(0, 64)
        : undefined,
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now
  });
}

export interface CreateUserPayload {
  displayName: string;
  jobTitle: string;
  email: string;
  password: string;
  role: UserRole;
  accessMode?: UserAccessMode;
  allProjects: boolean;
  canAccessExecutedWorks: boolean;
  canAccessSiteDeliverables: boolean;
  canEditDailyReports?: boolean;
  allowedTabs?: AppTabId[];
  assignedProjects: string[];
  phone?: string;
}

export interface DeliverableUploadProgress {
  percent: number;
  uploadedChunks: number;
  totalChunks: number;
  uploadedBytes: number;
  totalBytes: number;
  bytesPerSecond?: number;
  etaSeconds?: number;
  stage: 'metadata' | 'uploading' | 'finalizing';
}

export interface ReportUploadProgress {
  percent: number;
  currentFileIndex: number;
  totalFiles: number;
  currentFileName: string;
  uploadedChunks: number;
  totalChunks: number;
  uploadedBytes: number;
  totalBytes: number;
  bytesPerSecond?: number;
  etaSeconds?: number;
  stage: 'metadata' | 'uploading' | 'finalizing';
}

export type TaskUploadProgress = ReportUploadProgress;

export interface HistoricalSyncSummary {
  totalUpdated: number;
  reportsUpdated: number;
  executedWorksUpdated: number;
  deliverablesUpdated: number;
  issuesUpdated: number;
  announcementsUpdated: number;
}

export interface CreateSiteDeliverablePayload {
  projectId: string;
  projectName: string;
  title: string;
  deliverableType: import('../../types').SiteDeliverableType;
  submittalNumber?: string;
  rev?: number;
  notes?: string;
  fileName: string;
  fileFormat?: 'pdf' | 'excel' | 'image' | 'other';
  mimeType?: string;
  fileSizeBytes: number;
  pageCount?: number;
  senderId: string;
  senderName: string;
  senderEmail: string;
}
