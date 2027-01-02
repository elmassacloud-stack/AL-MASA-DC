import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  arrayUnion,
  deleteField,
  runTransaction,
  writeBatch,
  Query,
  QueryConstraint,
  QuerySnapshot,
  DocumentData,
  Unsubscribe
} from 'firebase/firestore';
import { User as FirebaseUser } from 'firebase/auth';
import {
  Project,
  DailyReport,
  ReportAttachment,
  ReportAttachmentChunk,
  IssueReport,
  ProjectTask,
  TaskAttachment,
  Announcement,
  UserProfile,
  UserRole,
  NotificationPreferences,
  AppNotification,
  ExecutedWork,
  BoqWorkItem,
  BoqChangeEntry,
  BoqChangeType,
  ExecutionIrRecord,
  SubmittalStatusCode,
  WorkDiscipline,
  SiteDeliverable,
  SiteDeliverableStatus,
  PersonalNote,
  PersonalExpense,
  PersonalExpenseStatus,
  AppBrandingSettings,
  ActivityLogEntry,
  ActivityEntityType,
  ActivityActionType,
  SharedExcelLogFile,
  SeenReceipt
} from '../types';
import {
  SEED_PROJECTS,
  SEED_REPORTS,
  SEED_ISSUES,
  SEED_TASKS,
  SEED_ANNOUNCEMENTS,
  SEED_USERS,
  SEED_EXECUTED_WORKS,
  getTodayDateStr
} from '../seedData';
import {
  DEFAULT_DAILY_REPORT_CUTOFF_HOUR,
  MAX_REPORT_ATTACHMENT_SIZE_BYTES,
  MAX_REPORT_ATTACHMENTS,
  TASK_ATTACHMENT_RETENTION_MS,
  MAX_TASK_ATTACHMENT_SIZE_BYTES,
  MAX_TASK_ATTACHMENTS,
  isSuperAdminEmail,
  SUPER_ADMIN_EMAIL
} from '../config';
import {
  auth,
  db,
  OperationType,
  handleFirestoreError,
  getFirestoreErrorCode,
  isFirestoreQuotaExhausted,
  markFirestoreQuotaExhausted,
  assertFirestoreWriteAvailable,
  formatFirestoreError,
  FIRESTORE_QUOTA_EXHAUSTED_MESSAGE,
  stripUndefined,
  updateCurrentAuthDisplayName,
  deleteTaskAttachmentChunksFromFirebase,
  deleteAllTaskChunksFromFirebase,
  cachePdfBlobUrl,
  getCachedPdfBlobUrl,
  revokePdfBlobUrl,
  revokeAllPdfBlobUrls
} from './firebase';

export {
  formatFirestoreError,
  assertFirestoreWriteAvailable,
  isFirestoreQuotaExhausted,
  markFirestoreQuotaExhausted,
  FIRESTORE_QUOTA_EXHAUSTED_MESSAGE
};
import {
  hasAllProjectsAccess,
  canAccessTab,
  canAccessExecutedWorksTab,
  canAccessSiteDeliverablesTab,
  canUserEdit
} from '../utils/accessControl';
import {
  base64ToBlob,
  isExcelFileName,
  getExcelMimeType,
  PreparedReportAttachment,
  PreparedTaskAttachment
} from '../utils/pdfUtils';
import {
  normalizeNotificationPreferences,
  isNotificationAllowedForUser
} from '../utils/notificationPreferences';
import {
  DEFAULT_BRAND_COLOR,
  isValidHexColor,
  normalizeHexColor
} from '../utils/brandTheme';
import {
  safeStorage,
  STORAGE_KEYS,
  normalizeEmail,
  chunkArray,
  normalizeAssignedProjectsList,
  normalizeUserProfile,
  type CreateUserPayload,
  type DeliverableUploadProgress,
  type ReportUploadProgress,
  type TaskUploadProgress,
  type HistoricalSyncSummary,
  type CreateSiteDeliverablePayload
} from './data/shared';
import * as reportsDomain from './data/reports';
import * as tasksDomain from './data/tasks';
import * as issuesDomain from './data/issues';
import * as usersDomain from './data/users';
import * as notificationsDomain from './data/notifications';
import * as deliverablesDomain from './data/deliverables';
import * as excelLogsDomain from './data/excelLogs';
import * as expensesDomain from './data/expenses';
import {
  clearFreshDeviceLogin,
  clearLocalDeviceSessionNonce,
  consumeFreshDeviceLoginIfMatching,
  generateSessionNonce,
  getLocalDeviceSessionNonce,
  setLocalDeviceSessionNonce
} from '../utils/deviceSession';
import {
  deleteCachedAttachmentBlob,
  deleteCachedAttachmentBlobsByPrefix,
  getCachedAttachmentBlob,
  putCachedAttachmentBlob
} from '../utils/attachmentBlobCache';
import { deleteR2Object, fetchR2FileBlob, uploadBlobToR2, R2UploadProgressMeta } from './r2Storage';

export type {
  CreateUserPayload,
  DeliverableUploadProgress,
  ReportUploadProgress,
  TaskUploadProgress,
  HistoricalSyncSummary,
  CreateSiteDeliverablePayload
};
export {
  reportsDomain,
  tasksDomain,
  issuesDomain,
  usersDomain,
  notificationsDomain,
  deliverablesDomain,
  excelLogsDomain
};

const localStorage = safeStorage;


class DataService {
  private listeners: Set<() => void> = new Set();
  private liveNotificationListeners: Set<(notif: AppNotification) => void> = new Set();
  private seenNotificationIds: Set<string> = new Set();
  private notificationsInitialized = false;
  private syncGroupUnsubs: Map<'core' | 'projectScoped' | 'executedWorks' | 'deliverables' | 'excelLogs', Unsubscribe[]> = new Map();
  private syncGroupSignatures: Map<'core' | 'projectScoped' | 'executedWorks' | 'deliverables' | 'excelLogs', string> = new Map();
  private currentSyncSignature: string | null = null;
  private autoIdentitySyncRunning = false;
  private autoIdentitySyncTimer: ReturnType<typeof setTimeout> | null = null;
  private attemptedAutoSyncKeys: Set<string> = new Set();
  private seenWriteInFlight: Set<string> = new Set();
  private seenAttemptedSession: Set<string> = new Set();
  private olderLoadedByCollection: Map<string, Map<string, unknown>> = new Map();
  private syncWindowCutoffIso: string | null = null;
  private collectionCutoffIsoMap: Partial<
    Record<'reports' | 'issues' | 'tasks' | 'executedWorks' | 'siteDeliverables', string>
  > = {};
  private lastSessionRevocationReason:
    | 'manual'
    | 'disabled_or_deleted'
    | 'signed_out_elsewhere'
    | null = null;

  constructor() {
    this.ensureInitialized();
  }

  private ensureInitialized() {
    if (!localStorage.getItem(STORAGE_KEYS.PROJECTS)) {
      localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(SEED_PROJECTS));
    }
    if (!localStorage.getItem(STORAGE_KEYS.REPORTS)) {
      localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(SEED_REPORTS));
    }
    if (!localStorage.getItem(STORAGE_KEYS.ISSUES)) {
      localStorage.setItem(STORAGE_KEYS.ISSUES, JSON.stringify(SEED_ISSUES));
    }
    if (!localStorage.getItem(STORAGE_KEYS.TASKS)) {
      localStorage.setItem(STORAGE_KEYS.TASKS, JSON.stringify(SEED_TASKS));
    }
    if (!localStorage.getItem(STORAGE_KEYS.ANNOUNCEMENTS)) {
      localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(SEED_ANNOUNCEMENTS));
    }
    if (!localStorage.getItem(STORAGE_KEYS.EXECUTED_WORKS)) {
      localStorage.setItem(STORAGE_KEYS.EXECUTED_WORKS, JSON.stringify(SEED_EXECUTED_WORKS));
    }
    if (!localStorage.getItem(STORAGE_KEYS.USERS)) {
      localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(SEED_USERS));
    }
  }

  public subscribe(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  public subscribeToLiveNotifications(callback: (notif: AppNotification) => void): () => void {
    this.liveNotificationListeners.add(callback);
    return () => this.liveNotificationListeners.delete(callback);
  }

  private emitLiveNotification(notif: AppNotification) {
    this.liveNotificationListeners.forEach((cb) => {
      try {
        cb(notif);
      } catch (err) {
        console.error('Live notification callback error:', err);
      }
    });
  }

  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private cachedPersonalNotesKey = '';
  private cachedPersonalNotesResult: PersonalNote[] = [];
  private cachedPersonalExpensesKey = '';
  private cachedPersonalExpensesResult: PersonalExpense[] = [];

  private flushNotify() {
    this.notifyTimer = null;
    this.listeners.forEach((cb) => {
      try {
        cb();
      } catch (err) {
        console.error('Subscriber callback error:', err);
      }
    });
  }

  private notify() {
    if (this.notifyTimer !== null) return;
    this.notifyTimer = setTimeout(() => {
      this.flushNotify();
    }, 16);
  }

  // --- Session & Auth Profile Resolution ---
  public getCurrentUser(): UserProfile | null {
    return safeStorage.getJson<UserProfile | null>(STORAGE_KEYS.CURRENT_USER, null);
  }

  public setCurrentUser(user: UserProfile | null) {
    if (!user) {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    } else {
      safeStorage.setJson(STORAGE_KEYS.CURRENT_USER, user);
    }
    this.notify();
  }

  public consumeSessionRevocationReason():
    | 'manual'
    | 'disabled_or_deleted'
    | 'signed_out_elsewhere'
    | null {
    const reason = this.lastSessionRevocationReason;
    this.lastSessionRevocationReason = null;
    return reason;
  }

  private verifyOrAdoptDeviceSession(profile: UserProfile): boolean {
    const remoteNonce = profile.sessionNonce?.trim();
    if (!remoteNonce) {
      // No cross-device revocation has been triggered for this account yet
      consumeFreshDeviceLoginIfMatching(profile.id, profile.email);
      return true;
    }

    const localNonce = getLocalDeviceSessionNonce(profile.id);
    if (localNonce === remoteNonce) {
      consumeFreshDeviceLoginIfMatching(profile.id, profile.email);
      return true;
    }

    // Allow and bind fresh interactive logins completed on this browser
    if (consumeFreshDeviceLoginIfMatching(profile.id, profile.email)) {
      setLocalDeviceSessionNonce(profile.id, remoteNonce);
      return true;
    }

    return false;
  }

  public clearSession(
    reason: 'manual' | 'disabled_or_deleted' | 'signed_out_elsewhere' = 'manual'
  ) {
    const activeUid = this.getCurrentUser()?.id;
    this.lastSessionRevocationReason = reason;
    this.stopRealtimeSync();
    clearLocalDeviceSessionNonce(activeUid);
    clearFreshDeviceLogin();
    localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    localStorage.removeItem(STORAGE_KEYS.PROJECTS);
    localStorage.removeItem(STORAGE_KEYS.REPORTS);
    localStorage.removeItem(STORAGE_KEYS.ISSUES);
    localStorage.removeItem(STORAGE_KEYS.TASKS);
    localStorage.removeItem(STORAGE_KEYS.ANNOUNCEMENTS);
    localStorage.removeItem(STORAGE_KEYS.EXECUTED_WORKS);
    localStorage.removeItem(STORAGE_KEYS.BOQ_ITEMS);
    localStorage.removeItem(STORAGE_KEYS.EXECUTION_IR_RECORDS);
    localStorage.removeItem(STORAGE_KEYS.SITE_DELIVERABLES);
    localStorage.removeItem(STORAGE_KEYS.USERS);
    localStorage.removeItem(STORAGE_KEYS.NOTIFICATIONS);
    localStorage.removeItem(STORAGE_KEYS.PERSONAL_NOTES);
    safeStorage.removeItem(STORAGE_KEYS.PERSONAL_EXPENSES);
    localStorage.removeItem(STORAGE_KEYS.ACTIVITY_LOGS);
    localStorage.removeItem(STORAGE_KEYS.EXCEL_LOGS);
    this.notify();
  }

  /**
   * Resolves the authenticated Firebase User against Firestore `/users/{uid}`
   * and enforces active status & Super Admin bootstrapping.
   */
  public async resolveAuthenticatedProfile(firebaseUser: FirebaseUser): Promise<UserProfile> {
    const email = normalizeEmail(firebaseUser.email);
    const uid = firebaseUser.uid;
    const isSuper = isSuperAdminEmail(email);
    const userDocRef = doc(db, 'users', uid);

    if (isSuper) {
      const now = new Date().toISOString();
      const cachedProfile = this.getUsers().find((u) => u.id === uid) || null;
      const allProjectIds = this.getProjects().map((p) => p.id);
      const superProfile: UserProfile = {
        id: uid,
        email: SUPER_ADMIN_EMAIL,
        displayName:
          cachedProfile?.displayName || firebaseUser.displayName || 'مدير النظام العام (DC)',
        jobTitle: cachedProfile?.jobTitle || 'المدير العام — إدارة مراقبة الوثائق',
        role: 'admin',
        allProjects: true,
        canAccessExecutedWorks: true,
        canAccessSiteDeliverables: true,
        assignedProjects: cachedProfile?.assignedProjects?.length
          ? cachedProfile.assignedProjects
          : allProjectIds,
        status: 'active',
        phone: cachedProfile?.phone || '',
        photoUrl: cachedProfile?.photoUrl || firebaseUser.photoURL || undefined,
        notificationPreferences: cachedProfile?.notificationPreferences,
        sessionNonce: cachedProfile?.sessionNonce,
        sessionsRevokedAt: cachedProfile?.sessionsRevokedAt,
        createdAt: cachedProfile?.createdAt || now,
        updatedAt: cachedProfile?.updatedAt || now
      };

      if (!isFirestoreQuotaExhausted()) {
        void getDoc(userDocRef)
          .then((snap) => {
            const remoteProfile = snap.exists()
              ? normalizeUserProfile(snap.data() as Partial<UserProfile>, uid, email)
              : null;

            if (remoteProfile && !this.verifyOrAdoptDeviceSession(remoteProfile)) {
              this.clearSession('signed_out_elsewhere');
              return undefined;
            }

            const mergedProfile: UserProfile = {
              id: uid,
              email: SUPER_ADMIN_EMAIL,
              displayName:
                remoteProfile?.displayName || superProfile.displayName,
              jobTitle: remoteProfile?.jobTitle || superProfile.jobTitle,
              role: 'admin',
              allProjects: true,
              canAccessExecutedWorks: true,
              canAccessSiteDeliverables: true,
              assignedProjects: remoteProfile?.assignedProjects?.length
                ? remoteProfile.assignedProjects
                : superProfile.assignedProjects,
              status: 'active',
              phone: remoteProfile?.phone ?? superProfile.phone,
              photoUrl: remoteProfile?.photoUrl ?? superProfile.photoUrl,
              notificationPreferences:
                remoteProfile?.notificationPreferences ?? superProfile.notificationPreferences,
              sessionNonce: remoteProfile?.sessionNonce ?? superProfile.sessionNonce,
              sessionsRevokedAt: remoteProfile?.sessionsRevokedAt ?? superProfile.sessionsRevokedAt,
              createdAt: remoteProfile?.createdAt || superProfile.createdAt,
              updatedAt: remoteProfile?.updatedAt || superProfile.updatedAt
            };

            const activeUser = this.getCurrentUser();
            if (
              remoteProfile &&
              activeUser?.id === uid &&
              JSON.stringify(mergedProfile) !== JSON.stringify(activeUser)
            ) {
              this.upsertLocalUser(mergedProfile);
              this.setCurrentUser(mergedProfile);
            }

            const needsRemoteSync =
              !remoteProfile ||
              normalizeEmail(remoteProfile.email) !== SUPER_ADMIN_EMAIL ||
              remoteProfile.role !== 'admin' ||
              remoteProfile.status !== 'active' ||
              remoteProfile.allProjects !== true ||
              remoteProfile.canAccessExecutedWorks !== true ||
              remoteProfile.canAccessSiteDeliverables !== true;

            if (needsRemoteSync && !isFirestoreQuotaExhausted()) {
              const syncPayload: UserProfile = {
                ...mergedProfile,
                updatedAt: new Date().toISOString()
              };
              return setDoc(userDocRef, stripUndefined(syncPayload));
            }
            return undefined;
          })
          .catch((error) => {
            if (getFirestoreErrorCode(error) === 'resource-exhausted') {
              markFirestoreQuotaExhausted();
            }
          });
      }

      void this.seedFirestoreIfEmpty().catch(() => undefined);
      this.upsertLocalUser(superProfile);
      this.setCurrentUser(superProfile);
      this.startRealtimeSync(superProfile);
      return superProfile;
    }

    let profile: UserProfile | null = null;
    try {
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        profile = normalizeUserProfile(snap.data() as Partial<UserProfile>, uid, email);
      }
    } catch (error) {
      if (getFirestoreErrorCode(error) === 'resource-exhausted') {
        markFirestoreQuotaExhausted();
      }
      handleFirestoreError(error, OperationType.GET, `users/${uid}`);
    }

    // Non-Super-Admin users must have an active profile in Firestore `/users/{uid}`
    if (!profile) {
      throw new Error('ACCOUNT_NOT_AUTHORIZED');
    }

    if (profile.status === 'disabled') {
      throw new Error('ACCOUNT_DISABLED');
    }

    if (!this.verifyOrAdoptDeviceSession(profile)) {
      throw new Error('SESSION_REVOKED_REMOTE');
    }

    // Sync Firestore email for admins only (non-admin email changes are restricted to admins in firestore.rules)
    if (profile.role === 'admin' && email && normalizeEmail(profile.email) !== email) {
      const syncedAt = new Date().toISOString();
      profile = { ...profile, email, updatedAt: syncedAt };
      try {
        await updateDoc(userDocRef, { email, updatedAt: syncedAt });
      } catch {
        // Keep local resolved profile even if transient network/rules sync fails
      }
    }

    this.upsertLocalUser(profile);
    this.setCurrentUser(profile);
    this.startRealtimeSync(profile);
    return profile;
  }

  private async seedFirestoreIfEmpty() {
    if (isFirestoreQuotaExhausted()) return;
    const SEED_FLAG_KEY = 'dc_firestore_seed_checked_v1';
    if (localStorage.getItem(SEED_FLAG_KEY) === '1') {
      return;
    }
    try {
      const [projSnap, reportsSnap, usersSnap] = await Promise.all([
        getDocs(query(collection(db, 'projects'), limit(1))),
        getDocs(query(collection(db, 'reports'), limit(1))),
        getDocs(query(collection(db, 'users'), limit(2)))
      ]);
      if (projSnap.empty && reportsSnap.empty && usersSnap.size <= 1) {
        for (const p of SEED_PROJECTS) {
          await setDoc(doc(db, 'projects', p.id), stripUndefined(p));
        }
        for (const r of SEED_REPORTS) {
          await setDoc(doc(db, 'reports', r.id), stripUndefined(r));
        }
        for (const i of SEED_ISSUES) {
          await setDoc(doc(db, 'issues', i.id), stripUndefined(i));
        }
        for (const t of SEED_TASKS) {
          await setDoc(doc(db, 'tasks', t.id), stripUndefined(t));
        }
        for (const a of SEED_ANNOUNCEMENTS) {
          await setDoc(doc(db, 'announcements', a.id), stripUndefined(a));
        }
        for (const w of SEED_EXECUTED_WORKS) {
          await setDoc(doc(db, 'executedWorks', w.id), stripUndefined(w));
        }
      }
      localStorage.setItem(SEED_FLAG_KEY, '1');
    } catch (error) {
      console.warn('Firestore initial seed check skipped/failed:', error);
    }
  }

  private resolveRecipientUserId(userId?: string, email?: string): string | undefined {
    return notificationsDomain.resolveRecipientUserId(this.getUsers(), userId, email);
  }

  private isNotificationTargetingUser(notif: AppNotification, user: UserProfile): boolean {
    return notificationsDomain.isNotificationTargetingUser(notif, user);
  }

  private mergeWithOlderItems<T>(collectionName: string, liveItems: T[]): T[] {
    const olderMap = this.olderLoadedByCollection.get(collectionName);
    if (!olderMap || olderMap.size === 0) return liveItems;
    const mergedMap = new Map<string, T>();
    olderMap.forEach((item, id) => {
      mergedMap.set(id, item as T);
    });
    liveItems.forEach((item) => {
      const itemId = (item as unknown as { id?: string }).id;
      if (itemId) mergedMap.set(itemId, item);
    });
    return Array.from(mergedMap.values());
  }

  private handleSnapshotError(error: unknown, operationType: OperationType, path: string): void {
    const code = getFirestoreErrorCode(error);
    if (code === 'resource-exhausted') {
      markFirestoreQuotaExhausted();
    }
    console.warn(`Firestore listener (${operationType} ${path}): ${code}`);
  }

  private registerGroupUnsub(
    group: 'core' | 'projectScoped' | 'executedWorks' | 'deliverables' | 'excelLogs',
    unsub: Unsubscribe
  ): void {
    let list = this.syncGroupUnsubs.get(group);
    if (!list) {
      list = [];
      this.syncGroupUnsubs.set(group, list);
    }
    list.push(unsub);
  }

  private disposeSyncGroup(
    group: 'core' | 'projectScoped' | 'executedWorks' | 'deliverables' | 'excelLogs'
  ): void {
    const list = this.syncGroupUnsubs.get(group);
    if (list) {
      list.forEach((unsub) => {
        try {
          unsub();
        } catch {
          // ignore unsubscribe errors
        }
      });
    }
    this.syncGroupUnsubs.delete(group);
    this.syncGroupSignatures.delete(group);
  }

  private subscribeSnapshotWithFallback(
    primaryQuery: Query<DocumentData>,
    fallbackQuery: Query<DocumentData> | null,
    onNext: (snap: QuerySnapshot<DocumentData>) => void,
    path: string,
    group: 'core' | 'projectScoped' | 'executedWorks' | 'deliverables' | 'excelLogs' = 'core'
  ): void {
    let activeUnsub: Unsubscribe | null = null;
    let disposed = false;

    const registerUnsub: Unsubscribe = () => {
      disposed = true;
      if (activeUnsub) {
        activeUnsub();
        activeUnsub = null;
      }
    };
    this.registerGroupUnsub(group, registerUnsub);

    activeUnsub = onSnapshot(
      primaryQuery,
      onNext,
      (error) => {
        const code = getFirestoreErrorCode(error);
        if (code === 'failed-precondition' && fallbackQuery && !disposed) {
          if (activeUnsub) {
            activeUnsub();
            activeUnsub = null;
          }
          console.warn(
            `Firestore composite index missing for "${path}"; using bounded fallback query until firestore.indexes.json is deployed.`
          );
          activeUnsub = onSnapshot(fallbackQuery, onNext, (fallbackErr) =>
            this.handleSnapshotError(fallbackErr, OperationType.LIST, path)
          );
          return;
        }
        this.handleSnapshotError(error, OperationType.LIST, path);
      }
    );
  }

  private subscribeToScopedCollection<T>(
    collectionName: string,
    fieldName: 'id' | 'projectId',
    allProjAccess: boolean,
    assigned: string[],
    storageKey: string,
    onItems: (docs: T[]) => void,
    sortFn?: (a: T, b: T) => number,
    options?: {
      cutoffIso?: string;
      orderByField?: string;
      maxDocs?: number;
      group?: 'core' | 'projectScoped' | 'executedWorks' | 'deliverables' | 'excelLogs';
    }
  ) {
    const group = options?.group ?? 'projectScoped';
    const baseConstraints: QueryConstraint[] = [];
    if (options?.orderByField) {
      if (options.cutoffIso) {
        baseConstraints.push(where(options.orderByField, '>=', options.cutoffIso));
      }
      baseConstraints.push(orderBy(options.orderByField, 'desc'));
    }
    if (options?.maxDocs && options.maxDocs > 0) {
      baseConstraints.push(limit(options.maxDocs));
    }

    const fallbackConstraints: QueryConstraint[] = [];
    if (options?.maxDocs && options.maxDocs > 0) {
      fallbackConstraints.push(limit(options.maxDocs));
    }

    if (allProjAccess) {
      const primaryQuery =
        baseConstraints.length > 0
          ? query(collection(db, collectionName), ...baseConstraints)
          : collection(db, collectionName);
      const fallbackQuery =
        options?.orderByField
          ? query(collection(db, collectionName), ...fallbackConstraints)
          : null;

      this.subscribeSnapshotWithFallback(
        primaryQuery,
        fallbackQuery,
        (snap) => {
          const liveList = snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
          const list = this.mergeWithOlderItems<T>(collectionName, liveList);
          if (sortFn) list.sort(sortFn);
          onItems(list);
        },
        collectionName,
        group
      );
      return;
    }

    if (assigned.length === 0) {
      safeStorage.setJson(storageKey, []);
      this.notify();
      return;
    }

    const batches = chunkArray(assigned, 30);
    const batchResults: T[][] = batches.map(() => []);

    batches.forEach((batchIds, batchIndex) => {
      const primaryQuery = query(
        collection(db, collectionName),
        where(fieldName, 'in', batchIds),
        ...baseConstraints
      );
      const fallbackQuery = options?.orderByField
        ? query(collection(db, collectionName), where(fieldName, 'in', batchIds), ...fallbackConstraints)
        : null;

      this.subscribeSnapshotWithFallback(
        primaryQuery,
        fallbackQuery,
        (snap) => {
          batchResults[batchIndex] = snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
          const mergedMap = new Map<string, T>();
          batchResults.forEach((items) => {
            items.forEach((item) => {
              const itemId = (item as unknown as { id?: string }).id;
              if (itemId) mergedMap.set(itemId, item);
            });
          });
          const merged = this.mergeWithOlderItems<T>(
            collectionName,
            Array.from(mergedMap.values())
          );
          if (sortFn) merged.sort(sortFn);
          onItems(merged);
        },
        collectionName,
        group
      );
    });
  }

  private getDayStartCutoffIso(daysAgo: number): string {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - daysAgo);
    return d.toISOString();
  }

  private buildSyncSignature(user: UserProfile): string {
    const canExecWorks = canAccessExecutedWorksTab(user) || canAccessTab(user, 'execution');
    const canDeliverables = canAccessSiteDeliverablesTab(user);
    const canExcelLogs = canAccessTab(user, 'excel-logs');
    const assigned = normalizeAssignedProjectsList(user.assignedProjects);
    const allProjAccess = hasAllProjectsAccess(user);
    return `${user.id}:${user.role}:${allProjAccess ? 'all' : assigned.join(',')}:${canExecWorks ? '1' : '0'}:${canDeliverables ? '1' : '0'}:${canExcelLogs ? '1' : '0'}`;
  }

  public startRealtimeSync(user: UserProfile) {
    const isAdmin = user.role === 'admin' || isSuperAdminEmail(user.email);
    const allProjAccess = hasAllProjectsAccess(user);
    const canExecWorks = canAccessExecutedWorksTab(user) || canAccessTab(user, 'execution');
    const canDeliverables = canAccessSiteDeliverablesTab(user);
    const canExcelLogs = canAccessTab(user, 'excel-logs') || isAdmin;
    const assigned = normalizeAssignedProjectsList(user.assignedProjects);
    const signature = this.buildSyncSignature(user);

    const hasActiveListeners = Array.from(this.syncGroupUnsubs.values()).some(
      (list) => list.length > 0
    );
    if (this.currentSyncSignature === signature && hasActiveListeners) {
      return;
    }

    const coreSig = `${user.id}:${isAdmin ? 'admin' : 'site'}`;
    const projectScopeKey = allProjAccess ? 'all' : assigned.join(',');
    const projectScopedSig = `${user.id}:${projectScopeKey}`;
    const executedWorksSig = `${user.id}:${canExecWorks ? projectScopeKey : 'off'}`;
    const deliverablesSig = `${user.id}:${canDeliverables ? projectScopeKey : 'off'}`;
    const excelLogsSig = `${user.id}:${canExcelLogs ? projectScopeKey : 'off'}`;

    const prevCoreSig = this.syncGroupSignatures.get('core');
    const prevUserId = prevCoreSig ? prevCoreSig.split(':')[0] : null;
    if (prevUserId && prevUserId !== user.id) {
      // Full reset ONLY when switching to a different authenticated user
      this.stopRealtimeSync();
    }

    this.currentSyncSignature = signature;

    // Day-snapped cutoffs keep query signatures identical throughout the day
    // so Firestore persistentLocalCache serves refreshes from IndexedDB with minimal reads.
    const cutoffIso30d = this.getDayStartCutoffIso(30);
    const cutoffIso45d = this.getDayStartCutoffIso(45);
    const cutoffIso7d = this.getDayStartCutoffIso(7);
    this.syncWindowCutoffIso = cutoffIso30d;
    this.collectionCutoffIsoMap = {
      reports: cutoffIso30d,
      executedWorks: cutoffIso30d,
      issues: cutoffIso45d,
      tasks: cutoffIso45d,
      siteDeliverables: cutoffIso7d
    };

    // =========================================================================
    // GROUP 1: CORE (User profile/users, Projects, Branding, Notifications, Personal Notes)
    // Only subscribed once per (uid, role) — NOT torn down on project/permission edits.
    // =========================================================================
    if (this.syncGroupSignatures.get('core') !== coreSig) {
      this.disposeSyncGroup('core');
      this.syncGroupSignatures.set('core', coreSig);

      // 1. User profile / Users list sync (bounded)
      if (isAdmin) {
        const unsubUsers = onSnapshot(
          query(collection(db, 'users'), limit(200)),
          (snap) => {
            const list = snap.docs.map((d) =>
              normalizeUserProfile(d.data() as Partial<UserProfile>, d.id)
            );
            if (list.length > 0) {
              safeStorage.setJson(STORAGE_KEYS.USERS, list);
              const active = this.getCurrentUser();
              const refreshedSelf = list.find((u) => u.id === user.id);
              if (active && refreshedSelf && refreshedSelf.id === active.id) {
                if (!isSuperAdminEmail(refreshedSelf.email) && refreshedSelf.status === 'disabled') {
                  this.clearSession('disabled_or_deleted');
                  return;
                }
                if (!this.verifyOrAdoptDeviceSession(refreshedSelf)) {
                  this.clearSession('signed_out_elsewhere');
                  return;
                }
                safeStorage.setJson(STORAGE_KEYS.CURRENT_USER, refreshedSelf);
                if (this.buildSyncSignature(refreshedSelf) !== this.currentSyncSignature) {
                  this.startRealtimeSync(refreshedSelf);
                  return;
                }
              }
              this.notify();
              this.scheduleAutoIdentitySync();
            }
          },
          (error) => this.handleSnapshotError(error, OperationType.LIST, 'users')
        );
        this.registerGroupUnsub('core', unsubUsers);
      } else {
        const unsubSelf = onSnapshot(
          doc(db, 'users', user.id),
          (snap) => {
            if (!snap.exists()) {
              // User deleted by admin
              this.clearSession('disabled_or_deleted');
              return;
            }
            const updatedProfile = normalizeUserProfile(
              snap.data() as Partial<UserProfile>,
              user.id,
              user.email
            );
            if (updatedProfile.status === 'disabled') {
              this.clearSession('disabled_or_deleted');
              return;
            }
            if (!this.verifyOrAdoptDeviceSession(updatedProfile)) {
              this.clearSession('signed_out_elsewhere');
              return;
            }
            this.upsertLocalUser(updatedProfile);
            safeStorage.setJson(STORAGE_KEYS.CURRENT_USER, updatedProfile);
            const nextSig = this.buildSyncSignature(updatedProfile);
            if (nextSig !== this.currentSyncSignature) {
              // Granularly updates ONLY the affected listener groups (core stays alive)
              this.startRealtimeSync(updatedProfile);
            } else {
              this.notify();
              this.scheduleAutoIdentitySync();
            }
          },
          (error) => this.handleSnapshotError(error, OperationType.GET, `users/${user.id}`)
        );
        this.registerGroupUnsub('core', unsubSelf);
      }

      // 2. Projects sync (bounded, available to all active users)
      this.subscribeToScopedCollection<Project>(
        'projects',
        'id',
        true,
        assigned,
        STORAGE_KEYS.PROJECTS,
        (list) => {
          safeStorage.setJson(STORAGE_KEYS.PROJECTS, list);
          this.notify();
        },
        undefined,
        { maxDocs: 100, group: 'core' }
      );

      // 2b. Global App Branding Settings sync (Custom Brand Color managed by Admins)
      this.registerGroupUnsub(
        'core',
        onSnapshot(
          doc(db, 'appSettings', 'branding'),
          (snap) => {
            if (!snap.exists()) return;
            const data = snap.data() as Partial<AppBrandingSettings>;
            if (typeof data.brandColor === 'string' && isValidHexColor(data.brandColor)) {
              const normalized = normalizeHexColor(data.brandColor);
              if (localStorage.getItem(STORAGE_KEYS.BRAND_COLOR) !== normalized) {
                localStorage.setItem(STORAGE_KEYS.BRAND_COLOR, normalized);
                this.notify();
              }
            }
          },
          (error) => this.handleSnapshotError(error, OperationType.GET, 'appSettings/branding')
        )
      );

      // 9. Real-time Notifications sync across devices (orderBy createdAt desc, limit 40)
      this.seenNotificationIds.clear();
      this.notificationsInitialized = false;

      const processNotificationsList = (incomingList: AppNotification[]) => {
        const normalized = incomingList
          .map((n) => ({
            ...n,
            isRead: n.isRead || (Array.isArray(n.readBy) && n.readBy.includes(user.id))
          }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 50);

        if (!this.notificationsInitialized) {
          normalized.forEach((n) => this.seenNotificationIds.add(n.id));
          this.notificationsInitialized = true;
        } else {
          normalized.forEach((n) => {
            if (!this.seenNotificationIds.has(n.id)) {
              this.seenNotificationIds.add(n.id);
              const latestUser = this.getCurrentUser() || user;
              const latestIsAdmin =
                latestUser.role === 'admin' || isSuperAdminEmail(latestUser.email);
              const isFromSelf = Boolean(n.senderId && n.senderId === latestUser.id);
              const targetMatchesUser = this.isNotificationTargetingUser(n, latestUser);
              const roleMatchesUser = latestIsAdmin
                ? !n.targetRole || n.targetRole === 'admin' || n.targetRole === 'all'
                : n.targetRole === 'site' || n.targetRole === 'all' || (!n.targetRole && Boolean(n.targetUserId));
              const visibleToUser = n.targetUserId
                ? targetMatchesUser
                : roleMatchesUser;
              const projectAllowed =
                latestIsAdmin ||
                !n.projectId ||
                hasAllProjectsAccess(latestUser) ||
                normalizeAssignedProjectsList(latestUser.assignedProjects).includes(n.projectId);
              const allowedByPrefs = isNotificationAllowedForUser(
                n,
                latestUser.notificationPreferences
              );
              if (!n.isRead && !isFromSelf && visibleToUser && projectAllowed && allowedByPrefs) {
                this.emitLiveNotification(n);
              }
            }
          });
        }

        safeStorage.setJson(STORAGE_KEYS.NOTIFICATIONS, normalized);
        this.notify();
      };

      if (isAdmin) {
        this.subscribeSnapshotWithFallback(
          query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(40)),
          query(collection(db, 'notifications'), limit(40)),
          (snap) => {
            processNotificationsList(snap.docs.map((d) => ({ ...(d.data() as AppNotification), id: d.id })));
          },
          'notifications',
          'core'
        );
      } else {
        let directItems: AppNotification[] = [];
        let broadcastItems: AppNotification[] = [];
        const mergeAndProcess = () => {
          const mergedMap = new Map<string, AppNotification>();
          [...directItems, ...broadcastItems].forEach((n) => mergedMap.set(n.id, n));
          processNotificationsList(Array.from(mergedMap.values()));
        };

        this.subscribeSnapshotWithFallback(
          query(
            collection(db, 'notifications'),
            where('targetUserId', '==', user.id),
            orderBy('createdAt', 'desc'),
            limit(40)
          ),
          query(
            collection(db, 'notifications'),
            where('targetUserId', '==', user.id),
            limit(40)
          ),
          (snap) => {
            directItems = snap.docs.map((d) => ({ ...(d.data() as AppNotification), id: d.id }));
            mergeAndProcess();
          },
          'notifications',
          'core'
        );

        this.subscribeSnapshotWithFallback(
          query(
            collection(db, 'notifications'),
            where('targetRole', 'in', ['site', 'all']),
            orderBy('createdAt', 'desc'),
            limit(40)
          ),
          query(
            collection(db, 'notifications'),
            where('targetRole', 'in', ['site', 'all']),
            limit(40)
          ),
          (snap) => {
            broadcastItems = snap.docs.map((d) => ({ ...(d.data() as AppNotification), id: d.id }));
            mergeAndProcess();
          },
          'notifications',
          'core'
        );
      }

      // 10. Strictly Private Personal Notes sync (owner-only, ordered desc, limit 50)
      this.subscribeSnapshotWithFallback(
        query(
          collection(db, 'users', user.id, 'personalNotes'),
          where('userId', '==', user.id),
          orderBy('createdAt', 'desc'),
          limit(50)
        ),
        query(
          collection(db, 'users', user.id, 'personalNotes'),
          where('userId', '==', user.id),
          limit(50)
        ),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ ...(d.data() as PersonalNote), id: d.id }))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          safeStorage.setJson(STORAGE_KEYS.PERSONAL_NOTES, list);
          this.notify();
        },
        `users/${user.id}/personalNotes`,
        'core'
      );

      // 11. Personal Expenses sync (owner sees own expenses; admin sees all, bounded to 200)
      if (isAdmin) {
        this.subscribeSnapshotWithFallback(
          query(collection(db, 'expenses'), orderBy('expenseDate', 'desc'), limit(200)),
          query(collection(db, 'expenses'), limit(200)),
          (snap) => {
            const list = snap.docs
              .map((d) => ({ ...(d.data() as PersonalExpense), id: d.id }))
              .sort((a, b) => {
                const dateCmp = (b.expenseDate || '').localeCompare(a.expenseDate || '');
                return dateCmp !== 0 ? dateCmp : (b.createdAt || '').localeCompare(a.createdAt || '');
              });
            safeStorage.setJson(STORAGE_KEYS.PERSONAL_EXPENSES, list);
            this.notify();
          },
          'expenses',
          'core'
        );
      } else {
        this.subscribeSnapshotWithFallback(
          query(
            collection(db, 'expenses'),
            where('userId', '==', user.id),
            orderBy('expenseDate', 'desc'),
            limit(200)
          ),
          query(
            collection(db, 'expenses'),
            where('userId', '==', user.id),
            limit(200)
          ),
          (snap) => {
            const list = snap.docs
              .map((d) => ({ ...(d.data() as PersonalExpense), id: d.id }))
              .sort((a, b) => {
                const dateCmp = (b.expenseDate || '').localeCompare(a.expenseDate || '');
                return dateCmp !== 0 ? dateCmp : (b.createdAt || '').localeCompare(a.createdAt || '');
              });
            safeStorage.setJson(STORAGE_KEYS.PERSONAL_EXPENSES, list);
            this.notify();
          },
          'expenses',
          'core'
        );
      }

    }

    // =========================================================================
    // GROUP 2: PROJECT-SCOPED COLLECTIONS (Reports, Issues, Tasks)
    // Only restarted when assignedProjects or allProjects actually changes.
    // =========================================================================
    if (this.syncGroupSignatures.get('projectScoped') !== projectScopedSig) {
      this.disposeSyncGroup('projectScoped');
      this.syncGroupSignatures.set('projectScoped', projectScopedSig);
      this.olderLoadedByCollection.delete('reports');
      this.olderLoadedByCollection.delete('issues');
      this.olderLoadedByCollection.delete('tasks');

      // 3. Reports sync (most recent 30 days, ordered desc, limit 50 + loadOlder pagination)
      this.subscribeToScopedCollection<DailyReport>(
        'reports',
        'projectId',
        allProjAccess,
        assigned,
        STORAGE_KEYS.REPORTS,
        (list) => {
          safeStorage.setJson(STORAGE_KEYS.REPORTS, list);
          this.notify();
          this.scheduleAutoIdentitySync();
        },
        (a, b) => b.createdAt.localeCompare(a.createdAt),
        { cutoffIso: cutoffIso30d, orderByField: 'createdAt', maxDocs: 50, group: 'projectScoped' }
      );

      // 4. Issues sync (most recent 45 days, ordered desc, limit 50 + loadOlder pagination)
      this.subscribeToScopedCollection<IssueReport>(
        'issues',
        'projectId',
        allProjAccess,
        assigned,
        STORAGE_KEYS.ISSUES,
        (list) => {
          safeStorage.setJson(STORAGE_KEYS.ISSUES, list);
          this.notify();
          this.scheduleAutoIdentitySync();
        },
        (a, b) => b.createdAt.localeCompare(a.createdAt),
        { cutoffIso: cutoffIso45d, orderByField: 'createdAt', maxDocs: 50, group: 'projectScoped' }
      );

      // 5. Tasks sync (most recent 45 days, ordered desc, limit 50)
      this.subscribeToScopedCollection<ProjectTask>(
        'tasks',
        'projectId',
        allProjAccess,
        assigned,
        STORAGE_KEYS.TASKS,
        (list) => {
          safeStorage.setJson(STORAGE_KEYS.TASKS, list);
          this.notify();
        },
        (a, b) => b.createdAt.localeCompare(a.createdAt),
        { cutoffIso: cutoffIso45d, orderByField: 'createdAt', maxDocs: 50, group: 'projectScoped' }
      );
    }

    // =========================================================================
    // GROUP 3: EXECUTED WORKS (Independent — toggling tab access only touches this group)
    // =========================================================================
    if (this.syncGroupSignatures.get('executedWorks') !== executedWorksSig) {
      this.disposeSyncGroup('executedWorks');
      this.syncGroupSignatures.set('executedWorks', executedWorksSig);
      this.olderLoadedByCollection.delete('executedWorks');

      if (!canExecWorks) {
        safeStorage.setJson(STORAGE_KEYS.EXECUTED_WORKS, []);
        safeStorage.setJson(STORAGE_KEYS.BOQ_ITEMS, []);
        safeStorage.setJson(STORAGE_KEYS.EXECUTION_IR_RECORDS, []);
        this.notify();
      } else {
        this.subscribeToScopedCollection<ExecutedWork>(
          'executedWorks',
          'projectId',
          allProjAccess,
          assigned,
          STORAGE_KEYS.EXECUTED_WORKS,
          (list) => {
            safeStorage.setJson(STORAGE_KEYS.EXECUTED_WORKS, list);
            this.notify();
            this.scheduleAutoIdentitySync();
          },
          (a, b) => b.createdAt.localeCompare(a.createdAt),
          { cutoffIso: cutoffIso30d, orderByField: 'createdAt', maxDocs: 50, group: 'executedWorks' }
        );
        this.subscribeToScopedCollection<BoqWorkItem>(
          'boqItems',
          'projectId',
          allProjAccess,
          assigned,
          STORAGE_KEYS.BOQ_ITEMS,
          (list) => {
            safeStorage.setJson(STORAGE_KEYS.BOQ_ITEMS, list);
            this.notify();
          },
          (a, b) => {
            const ordA = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
            const ordB = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
            if (ordA !== ordB) return ordA - ordB;
            return a.createdAt.localeCompare(b.createdAt);
          },
          { maxDocs: 200, group: 'executedWorks' }
        );
        this.subscribeToScopedCollection<ExecutionIrRecord>(
          'executionIrRecords',
          'projectId',
          allProjAccess,
          assigned,
          STORAGE_KEYS.EXECUTION_IR_RECORDS,
          (list) => {
            safeStorage.setJson(STORAGE_KEYS.EXECUTION_IR_RECORDS, list);
            this.notify();
          },
          (a, b) => (b.submittedDate || b.createdAt).localeCompare(a.submittedDate || a.createdAt),
          { maxDocs: 250, group: 'executedWorks' }
        );
      }
    }

    // =========================================================================
    // GROUP 4: SITE DELIVERABLES (Independent — most recent 7 days, limit 50)
    // =========================================================================
    if (this.syncGroupSignatures.get('deliverables') !== deliverablesSig) {
      this.disposeSyncGroup('deliverables');
      this.syncGroupSignatures.set('deliverables', deliverablesSig);
      this.olderLoadedByCollection.delete('siteDeliverables');

      const processDeliverablesSnapshot = (rawList: SiteDeliverable[]) => {
        const sortedList = [...rawList].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        safeStorage.setJson(STORAGE_KEYS.SITE_DELIVERABLES, sortedList);
        this.notify();
        this.scheduleAutoIdentitySync();
      };

      if (!canDeliverables) {
        safeStorage.setJson(STORAGE_KEYS.SITE_DELIVERABLES, []);
        this.notify();
      } else if (allProjAccess) {
        this.subscribeToScopedCollection<SiteDeliverable>(
          'siteDeliverables',
          'projectId',
          true,
          assigned,
          STORAGE_KEYS.SITE_DELIVERABLES,
          processDeliverablesSnapshot,
          undefined,
          { cutoffIso: cutoffIso7d, orderByField: 'createdAt', maxDocs: 50, group: 'deliverables' }
        );
      } else {
        let ownDeliverables: SiteDeliverable[] = [];
        let projectDeliverables: SiteDeliverable[] = [];
        const mergeAndProcessDeliverables = () => {
          const mergedMap = new Map<string, SiteDeliverable>();
          [...projectDeliverables, ...ownDeliverables].forEach((item) => {
            if (item.id) mergedMap.set(item.id, item);
          });
          processDeliverablesSnapshot(
            this.mergeWithOlderItems<SiteDeliverable>(
              'siteDeliverables',
              Array.from(mergedMap.values())
            )
          );
        };

        this.subscribeSnapshotWithFallback(
          query(
            collection(db, 'siteDeliverables'),
            where('senderId', '==', user.id),
            where('createdAt', '>=', cutoffIso7d),
            orderBy('createdAt', 'desc'),
            limit(50)
          ),
          query(
            collection(db, 'siteDeliverables'),
            where('senderId', '==', user.id),
            limit(50)
          ),
          (snap) => {
            ownDeliverables = snap.docs.map((d) => ({ ...(d.data() as SiteDeliverable), id: d.id }));
            mergeAndProcessDeliverables();
          },
          'siteDeliverables',
          'deliverables'
        );

        if (assigned.length > 0) {
          this.subscribeToScopedCollection<SiteDeliverable>(
            'siteDeliverables',
            'projectId',
            false,
            assigned,
            STORAGE_KEYS.SITE_DELIVERABLES,
            (list) => {
              projectDeliverables = list;
              mergeAndProcessDeliverables();
            },
            undefined,
            { cutoffIso: cutoffIso7d, orderByField: 'createdAt', maxDocs: 50, group: 'deliverables' }
          );
        }
      }
    }

    // =========================================================================
    // GROUP 5: CLOUD-SYNCED PROJECT EXCEL LOGS (Permanent R2 + Firestore sync)
    // =========================================================================
    if (this.syncGroupSignatures.get('excelLogs') !== excelLogsSig) {
      this.disposeSyncGroup('excelLogs');
      this.syncGroupSignatures.set('excelLogs', excelLogsSig);

      if (!canExcelLogs) {
        safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, []);
        this.notify();
      } else {
        this.subscribeToScopedCollection<SharedExcelLogFile>(
          'excelLogs',
          'projectId',
          allProjAccess,
          assigned,
          STORAGE_KEYS.EXCEL_LOGS,
          (list) => {
            safeStorage.setJson(STORAGE_KEYS.EXCEL_LOGS, list);
            this.notify();
          },
          (a, b) =>
            (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''),
          { maxDocs: 200, group: 'excelLogs' }
        );
      }
    }
  }

  public async loadOlderCollectionItems(
    collectionName: 'reports' | 'issues' | 'tasks' | 'executedWorks' | 'siteDeliverables',
    pageSize = 50
  ): Promise<number> {
    const user = this.getCurrentUser();
    if (!user || isFirestoreQuotaExhausted()) return 0;

    const storageKeyMap: Record<typeof collectionName, string> = {
      reports: STORAGE_KEYS.REPORTS,
      issues: STORAGE_KEYS.ISSUES,
      tasks: STORAGE_KEYS.TASKS,
      executedWorks: STORAGE_KEYS.EXECUTED_WORKS,
      siteDeliverables: STORAGE_KEYS.SITE_DELIVERABLES
    };
    const storageKey = storageKeyMap[collectionName];

    let existingItems: Array<{ id: string; createdAt?: string }> = [];
    try {
      const raw = localStorage.getItem(storageKey);
      existingItems = raw ? JSON.parse(raw) : [];
    } catch {
      existingItems = [];
    }

    // Anchor cursor to the oldest currently loaded item so we never skip records
    // when the initial limit(50) cap was reached inside the recent date window.
    let oldestExistingIso: string | null = null;
    for (const item of existingItems) {
      if (item.createdAt && (!oldestExistingIso || item.createdAt < oldestExistingIso)) {
        oldestExistingIso = item.createdAt;
      }
    }
    const cursorIso =
      oldestExistingIso ||
      this.collectionCutoffIsoMap[collectionName] ||
      this.syncWindowCutoffIso ||
      this.getDayStartCutoffIso(30);

    const allProjAccess = hasAllProjectsAccess(user);
    const assigned = normalizeAssignedProjectsList(user.assignedProjects);
    const fetchedDocs: Array<{ id: string; createdAt?: string }> = [];

    try {
      if (allProjAccess) {
        const snap = await getDocs(
          query(
            collection(db, collectionName),
            where('createdAt', '<', cursorIso),
            orderBy('createdAt', 'desc'),
            limit(pageSize)
          )
        );
        snap.docs.forEach((d) => {
          fetchedDocs.push({ ...(d.data() as { createdAt?: string }), id: d.id });
        });
      } else {
        const batches = chunkArray(assigned, 30);
        for (const batchIds of batches) {
          const snap = await getDocs(
            query(
              collection(db, collectionName),
              where('projectId', 'in', batchIds),
              where('createdAt', '<', cursorIso),
              orderBy('createdAt', 'desc'),
              limit(pageSize)
            )
          );
          snap.docs.forEach((d) => {
            fetchedDocs.push({ ...(d.data() as { createdAt?: string }), id: d.id });
          });
        }
        if (collectionName === 'siteDeliverables') {
          const ownSnap = await getDocs(
            query(
              collection(db, 'siteDeliverables'),
              where('senderId', '==', user.id),
              where('createdAt', '<', cursorIso),
              orderBy('createdAt', 'desc'),
              limit(pageSize)
            )
          );
          ownSnap.docs.forEach((d) => {
            fetchedDocs.push({ ...(d.data() as { createdAt?: string }), id: d.id });
          });
        }
      }
    } catch (error) {
      const code = getFirestoreErrorCode(error);
      if (code === 'failed-precondition' || code === 'resource-exhausted') {
        if (code === 'resource-exhausted') markFirestoreQuotaExhausted();
        return 0;
      }
      handleFirestoreError(error, OperationType.LIST, collectionName);
    }

    if (fetchedDocs.length === 0) return 0;

    let olderMap = this.olderLoadedByCollection.get(collectionName);
    if (!olderMap) {
      olderMap = new Map<string, unknown>();
      this.olderLoadedByCollection.set(collectionName, olderMap);
    }

    const existingIds = new Set(existingItems.map((i) => i.id));
    let addedCount = 0;
    fetchedDocs.forEach((item) => {
      if (!item.id) return;
      olderMap!.set(item.id, item);
      if (!existingIds.has(item.id)) {
        existingItems.push(item);
        existingIds.add(item.id);
        addedCount += 1;
      }
    });

    if (addedCount > 0) {
      existingItems.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      safeStorage.setJson(storageKey, existingItems);
      this.notify();
    }

    return addedCount;
  }

  /**
   * Loads latest and all older daily reports from Firestore so the Submittal Tracker
   * has complete cross-report visibility of every submitted and received status code.
   */
  public async syncAllReportsForTracker(options?: {
    forceRefreshLatest?: boolean;
    maxPages?: number;
  }): Promise<{ loadedNew: number; totalReports: number; quotaLimited: boolean }> {
    const user = this.getCurrentUser();
    if (!user) {
      return { loadedNew: 0, totalReports: this.getReports().length, quotaLimited: false };
    }
    if (isFirestoreQuotaExhausted()) {
      return { loadedNew: 0, totalReports: this.getReports().length, quotaLimited: true };
    }

    let loadedNew = 0;
    const maxPages = Math.max(1, Math.min(20, options?.maxPages ?? 10));

    if (options?.forceRefreshLatest) {
      const allProjAccess = hasAllProjectsAccess(user);
      const assigned = normalizeAssignedProjectsList(user.assignedProjects);
      const latestDocs: Array<{ id: string; createdAt?: string }> = [];

      try {
        if (allProjAccess) {
          const snap = await getDocs(
            query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(60))
          );
          snap.docs.forEach((d) => {
            latestDocs.push({ ...(d.data() as { createdAt?: string }), id: d.id });
          });
        } else if (assigned.length > 0) {
          const batches = chunkArray(assigned, 30);
          for (const batchIds of batches) {
            const snap = await getDocs(
              query(
                collection(db, 'reports'),
                where('projectId', 'in', batchIds),
                orderBy('createdAt', 'desc'),
                limit(60)
              )
            );
            snap.docs.forEach((d) => {
              latestDocs.push({ ...(d.data() as { createdAt?: string }), id: d.id });
            });
          }
        }
      } catch (error) {
        const code = getFirestoreErrorCode(error);
        if (code === 'resource-exhausted') {
          markFirestoreQuotaExhausted();
          return { loadedNew: 0, totalReports: this.getReports().length, quotaLimited: true };
        }
      }

      if (latestDocs.length > 0) {
        let existingItems: Array<{ id: string; createdAt?: string }> = [];
        try {
          const raw = localStorage.getItem(STORAGE_KEYS.REPORTS);
          existingItems = raw ? JSON.parse(raw) : [];
        } catch {
          existingItems = [];
        }

        const byId = new Map<string, { id: string; createdAt?: string }>();
        existingItems.forEach((item) => {
          if (item?.id) byId.set(item.id, item);
        });

        let olderMap = this.olderLoadedByCollection.get('reports');
        if (!olderMap) {
          olderMap = new Map<string, unknown>();
          this.olderLoadedByCollection.set('reports', olderMap);
        }

        latestDocs.forEach((docItem) => {
          if (!docItem.id) return;
          if (!byId.has(docItem.id)) {
            loadedNew += 1;
          }
          byId.set(docItem.id, docItem);
          if (olderMap!.has(docItem.id)) {
            olderMap!.set(docItem.id, docItem);
          }
        });

        const merged = Array.from(byId.values()).sort((a, b) =>
          (b.createdAt || '').localeCompare(a.createdAt || '')
        );
        safeStorage.setJson(STORAGE_KEYS.REPORTS, merged);
        this.notify();
      }
    }

    for (let page = 0; page < maxPages; page += 1) {
      if (isFirestoreQuotaExhausted()) {
        return { loadedNew, totalReports: this.getReports().length, quotaLimited: true };
      }
      const added = await this.loadOlderCollectionItems('reports', 50);
      loadedNew += added;
      if (added === 0) break;
    }

    return {
      loadedNew,
      totalReports: this.getReports().length,
      quotaLimited: isFirestoreQuotaExhausted()
    };
  }

  public stopRealtimeSync() {
    this.disposeSyncGroup('core');
    this.disposeSyncGroup('projectScoped');
    this.disposeSyncGroup('executedWorks');
    this.disposeSyncGroup('deliverables');
    this.disposeSyncGroup('excelLogs');
    this.syncGroupUnsubs.clear();
    this.syncGroupSignatures.clear();
    this.currentSyncSignature = null;
    this.syncWindowCutoffIso = null;
    this.collectionCutoffIsoMap = {};
    this.olderLoadedByCollection.clear();
    this.seenNotificationIds.clear();
    this.notificationsInitialized = false;
    if (this.autoIdentitySyncTimer !== null) {
      clearTimeout(this.autoIdentitySyncTimer);
      this.autoIdentitySyncTimer = null;
    }
    this.attemptedAutoSyncKeys.clear();
    revokeAllPdfBlobUrls();
  }

  private upsertLocalUser(user: UserProfile) {
    usersDomain.upsertLocalUser(user);
  }

  // --- Projects ---
  private readonly emptyProjects: Project[] = [];
  private readonly emptyExecutedWorks: ExecutedWork[] = [];
  private readonly emptyBoqItems: BoqWorkItem[] = [];
  private readonly emptyExecutionIrRecords: ExecutionIrRecord[] = [];
  private readonly emptyAnnouncements: Announcement[] = [];
  private readonly emptyPersonalNotes: PersonalNote[] = [];
  private readonly emptyPersonalExpenses: PersonalExpense[] = [];

  public getProjects(): Project[] {
    const parsed = safeStorage.getJson<Project[]>(STORAGE_KEYS.PROJECTS, this.emptyProjects);
    return Array.isArray(parsed) ? parsed : this.emptyProjects;
  }

  public async addProject(
    project: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<Project> {
    assertFirestoreWriteAvailable();
    const projects = this.getProjects();
    const now = new Date().toISOString();
    const validDisciplines: WorkDiscipline[] = [
      'civil_structural',
      'architectural',
      'electrical',
      'mechanical',
      'finishing',
      'infrastructure',
      'other'
    ];
    const cleanedDescription = project.description?.trim().slice(0, 1000);
    const cleanedWorkScope = project.workScope?.trim().slice(0, 2000);
    const cleanedLocation = project.location?.trim().slice(0, 200);
    const cleanedClientName = project.clientName?.trim().slice(0, 200);
    const cleanedDisciplines = Array.isArray(project.scopeDisciplines)
      ? Array.from(
          new Set(project.scopeDisciplines.filter((d) => validDisciplines.includes(d)))
        ).slice(0, 10)
      : [];

    const cleanedPlannedWorks =
      typeof project.plannedWorksCount === 'number' && Number.isFinite(project.plannedWorksCount)
        ? Math.max(0, Math.min(100000, Math.round(project.plannedWorksCount)))
        : undefined;

    const newProj: Project = stripUndefined({
      id: 'proj-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 5),
      name: project.name.trim().slice(0, 200),
      code: project.code.trim().toUpperCase().slice(0, 80),
      description: cleanedDescription ? cleanedDescription : undefined,
      workScope: cleanedWorkScope ? cleanedWorkScope : undefined,
      scopeDisciplines: cleanedDisciplines.length > 0 ? cleanedDisciplines : undefined,
      plannedWorksCount:
        cleanedPlannedWorks !== undefined && cleanedPlannedWorks > 0
          ? cleanedPlannedWorks
          : undefined,
      location: cleanedLocation ? cleanedLocation : undefined,
      clientName: cleanedClientName ? cleanedClientName : undefined,
      status: project.status === 'completed' ? 'completed' : 'active',
      createdAt: now,
      updatedAt: now
    });
    projects.push(newProj);
    localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(projects));
    try {
      await setDoc(doc(db, 'projects', newProj.id), stripUndefined(newProj));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `projects/${newProj.id}`);
    }
    this.notify();
    return newProj;
  }

  public async updateProject(
    projectId: string,
    updates: Partial<
      Pick<
        Project,
        | 'name'
        | 'code'
        | 'description'
        | 'workScope'
        | 'scopeDisciplines'
        | 'plannedWorksCount'
        | 'location'
        | 'clientName'
        | 'status'
      >
    >
  ): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const projects = this.getProjects();
    const idx = projects.findIndex((p) => p.id === projectId);
    if (idx === -1) return false;

    const validDisciplines: WorkDiscipline[] = [
      'civil_structural',
      'architectural',
      'electrical',
      'mechanical',
      'finishing',
      'infrastructure',
      'other'
    ];
    const sanitizedDisciplines =
      updates.scopeDisciplines !== undefined
        ? Array.from(
            new Set(updates.scopeDisciplines.filter((d) => validDisciplines.includes(d)))
          ).slice(0, 10)
        : undefined;
    const sanitizedPlannedWorks =
      updates.plannedWorksCount !== undefined
        ? Number.isFinite(updates.plannedWorksCount)
          ? Math.max(0, Math.min(100000, Math.round(updates.plannedWorksCount)))
          : 0
        : undefined;

    const updatedAt = new Date().toISOString();
    const nextProject: Project = stripUndefined({
      ...projects[idx],
      ...(updates.name !== undefined ? { name: updates.name.trim().slice(0, 200) } : {}),
      ...(updates.code !== undefined ? { code: updates.code.trim().toUpperCase().slice(0, 80) } : {}),
      ...(updates.description !== undefined
        ? { description: updates.description.trim().slice(0, 1000) }
        : {}),
      ...(updates.workScope !== undefined
        ? { workScope: updates.workScope.trim().slice(0, 2000) }
        : {}),
      ...(sanitizedDisciplines !== undefined ? { scopeDisciplines: sanitizedDisciplines } : {}),
      ...(sanitizedPlannedWorks !== undefined ? { plannedWorksCount: sanitizedPlannedWorks } : {}),
      ...(updates.location !== undefined
        ? { location: updates.location.trim().slice(0, 200) }
        : {}),
      ...(updates.clientName !== undefined
        ? { clientName: updates.clientName.trim().slice(0, 200) }
        : {}),
      ...(updates.status !== undefined ? { status: updates.status } : {}),
      updatedAt
    });

    projects[idx] = nextProject;
    localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(projects));

    const patch = stripUndefined({
      ...(updates.name !== undefined ? { name: nextProject.name } : {}),
      ...(updates.code !== undefined ? { code: nextProject.code } : {}),
      ...(updates.description !== undefined ? { description: nextProject.description } : {}),
      ...(updates.workScope !== undefined ? { workScope: nextProject.workScope } : {}),
      ...(sanitizedDisciplines !== undefined ? { scopeDisciplines: sanitizedDisciplines } : {}),
      ...(sanitizedPlannedWorks !== undefined ? { plannedWorksCount: sanitizedPlannedWorks } : {}),
      ...(updates.location !== undefined ? { location: nextProject.location } : {}),
      ...(updates.clientName !== undefined ? { clientName: nextProject.clientName } : {}),
      ...(updates.status !== undefined ? { status: nextProject.status } : {}),
      updatedAt
    });

    try {
      await updateDoc(doc(db, 'projects', projectId), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `projects/${projectId}`);
    }

    this.notify();
    return true;
  }

  public async deleteProject(projectId: string): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const projects = this.getProjects();
    if (!projects.some((p) => p.id === projectId)) return false;

    const remainingProjects = projects.filter((p) => p.id !== projectId);
    localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(remainingProjects));

    try {
      await deleteDoc(doc(db, 'projects', projectId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}`);
    }

    // Remove deleted projectId from any user's assignedProjects list
    const users = this.getUsers();
    const now = new Date().toISOString();
    const updatedUsers = users.map((u) => {
      if (u.assignedProjects?.includes(projectId)) {
        const nextAssigned = u.assignedProjects.filter((id) => id !== projectId);
        updateDoc(doc(db, 'users', u.id), stripUndefined({
          assignedProjects: nextAssigned,
          updatedAt: now
        })).catch(() => undefined);
        return {
          ...u,
          assignedProjects: nextAssigned,
          updatedAt: now
        };
      }
      return u;
    });
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(updatedUsers));

    this.notify();
    return true;
  }

  // --- Executed Works (الأعمال المنفذة بالموقع) ---
  public getExecutedWorks(): ExecutedWork[] {
    const parsed = safeStorage.getJson<ExecutedWork[]>(
      STORAGE_KEYS.EXECUTED_WORKS,
      this.emptyExecutedWorks
    );
    return Array.isArray(parsed) ? parsed : this.emptyExecutedWorks;
  }

  // --- BOQ Progress Items (جدول الحصر والإنجاز) ---
  public getBoqItems(): BoqWorkItem[] {
    const parsed = safeStorage.getJson<BoqWorkItem[]>(STORAGE_KEYS.BOQ_ITEMS, this.emptyBoqItems);
    return Array.isArray(parsed) ? parsed : this.emptyBoqItems;
  }

  public async addBoqItem(
    item: Omit<BoqWorkItem, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<BoqWorkItem> {
    assertFirestoreWriteAvailable();
    const list = this.getBoqItems();
    const now = new Date().toISOString();
    const totalQty =
      typeof item.totalQuantity === 'number' && Number.isFinite(item.totalQuantity) && item.totalQuantity > 0
        ? Math.min(1000000000, Math.round(item.totalQuantity * 1000) / 1000)
        : 0;
    if (totalQty <= 0) {
      throw new Error('يجب أن تكون كمية الحصر الكلي للبند أكبر من صفر.');
    }

    const openingQty =
      typeof item.openingExecutedQuantity === 'number' &&
      Number.isFinite(item.openingExecutedQuantity) &&
      item.openingExecutedQuantity >= 0
        ? Math.min(1000000000, Math.round(item.openingExecutedQuantity * 1000) / 1000)
        : undefined;

    const weeklyTarget =
      typeof item.weeklyTarget === 'number' &&
      Number.isFinite(item.weeklyTarget) &&
      item.weeklyTarget >= 0
        ? Math.min(1000000000, Math.round(item.weeklyTarget * 1000) / 1000)
        : undefined;

    const cleanedLinkedIrCodes = Array.isArray(item.linkedIrCodes)
      ? Array.from(
          new Set(
            item.linkedIrCodes
              .map((c) => (typeof c === 'string' ? c.trim().slice(0, 120) : ''))
              .filter(Boolean)
          )
        ).slice(0, 30)
      : undefined;
    const manualApprovedQty =
      typeof item.manualApprovedQuantity === 'number' &&
      Number.isFinite(item.manualApprovedQuantity) &&
      item.manualApprovedQuantity >= 0
        ? Math.min(1000000000, Math.round(item.manualApprovedQuantity * 1000) / 1000)
        : undefined;
    const validStatusCodes: SubmittalStatusCode[] = ['A', 'B', 'W', 'C', 'D', 'H'];
    const manualStatus =
      item.manualApprovalStatus && validStatusCodes.includes(item.manualApprovalStatus)
        ? item.manualApprovalStatus
        : undefined;

    const existingProjectCount = list.filter((b) => b.projectId === item.projectId).length;
    const newItem: BoqWorkItem = stripUndefined({
      id: 'boq-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 6),
      projectId: item.projectId,
      projectName: item.projectName.trim().slice(0, 200),
      itemName: item.itemName.trim().slice(0, 300),
      discipline: item.discipline,
      unit: item.unit.trim().slice(0, 40) || 'م³',
      totalQuantity: totalQty,
      openingExecutedQuantity: openingQty !== undefined && openingQty > 0 ? openingQty : undefined,
      weeklyTarget: weeklyTarget !== undefined && weeklyTarget > 0 ? weeklyTarget : undefined,
      obstacles: item.obstacles?.trim().slice(0, 2000) || undefined,
      sortOrder: typeof item.sortOrder === 'number' ? item.sortOrder : existingProjectCount + 1,
      linkedIrCodes: cleanedLinkedIrCodes && cleanedLinkedIrCodes.length > 0 ? cleanedLinkedIrCodes : undefined,
      approvalCategoryTag: item.approvalCategoryTag?.trim().slice(0, 80) || undefined,
      approvalMode: item.approvalMode === 'manual' ? 'manual' : item.approvalMode === 'auto' ? 'auto' : undefined,
      manualApprovedQuantity: manualApprovedQty,
      manualApprovalStatus: manualStatus,
      approvalNotes: item.approvalNotes?.trim().slice(0, 1000) || undefined,
      createdBy: auth.currentUser?.uid || item.createdBy,
      createdByName: item.createdByName.trim().slice(0, 150) || 'مستخدم',
      createdAt: now,
      updatedAt: now
    });

    try {
      await setDoc(doc(db, 'boqItems', newItem.id), stripUndefined(newItem));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `boqItems/${newItem.id}`);
    }

    list.push(newItem);
    safeStorage.setJson(STORAGE_KEYS.BOQ_ITEMS, list);
    this.notify();
    return newItem;
  }

  public async addBoqItemsBatch(
    items: Array<Omit<BoqWorkItem, 'id' | 'createdAt' | 'updatedAt'>>
  ): Promise<BoqWorkItem[]> {
    assertFirestoreWriteAvailable();
    if (items.length === 0) return [];
    const list = this.getBoqItems();
    const nowBase = Date.now();
    const created: BoqWorkItem[] = [];

    const existingByProject = new Map<string, number>();
    list.forEach((b) => {
      existingByProject.set(b.projectId, (existingByProject.get(b.projectId) || 0) + 1);
    });

    items.forEach((item, idx) => {
      const totalQty =
        typeof item.totalQuantity === 'number' && Number.isFinite(item.totalQuantity) && item.totalQuantity > 0
          ? Math.min(1000000000, Math.round(item.totalQuantity * 1000) / 1000)
          : 0;
      const trimmedName = item.itemName.trim().slice(0, 300);
      if (!trimmedName || totalQty <= 0) return;

      const openingQty =
        typeof item.openingExecutedQuantity === 'number' &&
        Number.isFinite(item.openingExecutedQuantity) &&
        item.openingExecutedQuantity > 0
          ? Math.min(1000000000, Math.round(item.openingExecutedQuantity * 1000) / 1000)
          : undefined;
      const weeklyTarget =
        typeof item.weeklyTarget === 'number' &&
        Number.isFinite(item.weeklyTarget) &&
        item.weeklyTarget > 0
          ? Math.min(1000000000, Math.round(item.weeklyTarget * 1000) / 1000)
          : undefined;

      const nextOrd = (existingByProject.get(item.projectId) || 0) + 1;
      existingByProject.set(item.projectId, nextOrd);
      const nowIso = new Date(nowBase + idx).toISOString();

      created.push(
        stripUndefined({
          id: `boq-${nowBase.toString(36)}-${idx}-${Math.random().toString(36).substring(2, 5)}`,
          projectId: item.projectId,
          projectName: item.projectName.trim().slice(0, 200),
          itemName: trimmedName,
          discipline: item.discipline,
          unit: item.unit.trim().slice(0, 40) || 'م³',
          totalQuantity: totalQty,
          openingExecutedQuantity: openingQty,
          weeklyTarget,
          obstacles: item.obstacles?.trim().slice(0, 2000) || undefined,
          sortOrder: nextOrd,
          createdBy: auth.currentUser?.uid || item.createdBy,
          createdByName: item.createdByName.trim().slice(0, 150) || 'مستخدم',
          createdAt: nowIso,
          updatedAt: nowIso
        })
      );
    });

    if (created.length === 0) return [];

    try {
      for (let i = 0; i < created.length; i += 400) {
        const batch = writeBatch(db);
        created.slice(i, i + 400).forEach((entry) => {
          batch.set(doc(db, 'boqItems', entry.id), stripUndefined(entry));
        });
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'boqItems/batch');
    }

    safeStorage.setJson(STORAGE_KEYS.BOQ_ITEMS, [...list, ...created]);
    this.notify();
    return created;
  }

  public async updateBoqItem(
    itemId: string,
    updates: Partial<
      Pick<
        BoqWorkItem,
        | 'itemName'
        | 'discipline'
        | 'unit'
        | 'totalQuantity'
        | 'openingExecutedQuantity'
        | 'weeklyTarget'
        | 'obstacles'
        | 'sortOrder'
        | 'linkedIrCodes'
        | 'approvalCategoryTag'
        | 'approvalMode'
        | 'manualApprovedQuantity'
        | 'manualApprovalStatus'
        | 'approvalNotes'
      >
    >,
    changeMeta?: {
      actorId?: string;
      actorName?: string;
      changeDate?: string; // YYYY-MM-DD
    }
  ): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const list = this.getBoqItems();
    const idx = list.findIndex((b) => b.id === itemId);
    if (idx === -1) return false;
    const existing = list[idx];
    const updatedAt = new Date().toISOString();

    const nextTotal =
      updates.totalQuantity !== undefined
        ? Math.min(1000000000, Math.round(updates.totalQuantity * 1000) / 1000)
        : existing.totalQuantity;
    if (!Number.isFinite(nextTotal) || nextTotal <= 0) {
      throw new Error('يجب أن تكون كمية الحصر الكلي للبند أكبر من صفر.');
    }

    const patch: Record<string, unknown> = { updatedAt };
    const nextItem: BoqWorkItem = { ...existing, updatedAt };

    if (updates.itemName !== undefined) {
      const trimmed = updates.itemName.trim().slice(0, 300);
      nextItem.itemName = trimmed;
      patch.itemName = trimmed;
    }
    if (updates.discipline !== undefined) {
      nextItem.discipline = updates.discipline;
      patch.discipline = updates.discipline;
    }
    if (updates.unit !== undefined) {
      const trimmedUnit = updates.unit.trim().slice(0, 40) || 'م³';
      nextItem.unit = trimmedUnit;
      patch.unit = trimmedUnit;
    }
    if (updates.totalQuantity !== undefined) {
      nextItem.totalQuantity = nextTotal;
      patch.totalQuantity = nextTotal;
    }
    if (updates.openingExecutedQuantity !== undefined) {
      if (
        typeof updates.openingExecutedQuantity === 'number' &&
        Number.isFinite(updates.openingExecutedQuantity) &&
        updates.openingExecutedQuantity > 0
      ) {
        const val = Math.min(1000000000, Math.round(updates.openingExecutedQuantity * 1000) / 1000);
        nextItem.openingExecutedQuantity = val;
        patch.openingExecutedQuantity = val;
      } else {
        delete nextItem.openingExecutedQuantity;
        patch.openingExecutedQuantity = deleteField();
      }
    }
    if (updates.weeklyTarget !== undefined) {
      if (
        typeof updates.weeklyTarget === 'number' &&
        Number.isFinite(updates.weeklyTarget) &&
        updates.weeklyTarget > 0
      ) {
        const val = Math.min(1000000000, Math.round(updates.weeklyTarget * 1000) / 1000);
        nextItem.weeklyTarget = val;
        patch.weeklyTarget = val;
      } else {
        delete nextItem.weeklyTarget;
        patch.weeklyTarget = deleteField();
      }
    }
    if (updates.obstacles !== undefined) {
      const trimmedObs = updates.obstacles.trim().slice(0, 2000);
      if (trimmedObs) {
        nextItem.obstacles = trimmedObs;
        patch.obstacles = trimmedObs;
      } else {
        delete nextItem.obstacles;
        patch.obstacles = deleteField();
      }
    }
    if (updates.sortOrder !== undefined && Number.isFinite(updates.sortOrder)) {
      nextItem.sortOrder = Math.max(0, Math.min(1000000, Math.round(updates.sortOrder)));
      patch.sortOrder = nextItem.sortOrder;
    }
    if ('linkedIrCodes' in updates) {
      const cleaned = Array.isArray(updates.linkedIrCodes)
        ? Array.from(
            new Set(
              updates.linkedIrCodes
                .map((c) => (typeof c === 'string' ? c.trim().slice(0, 120) : ''))
                .filter(Boolean)
            )
          ).slice(0, 30)
        : [];
      if (cleaned.length > 0) {
        nextItem.linkedIrCodes = cleaned;
        patch.linkedIrCodes = cleaned;
      } else {
        delete nextItem.linkedIrCodes;
        patch.linkedIrCodes = deleteField();
      }
    }
    if ('approvalCategoryTag' in updates) {
      const trimmedTag = (updates.approvalCategoryTag || '').trim().slice(0, 80);
      if (trimmedTag) {
        nextItem.approvalCategoryTag = trimmedTag;
        patch.approvalCategoryTag = trimmedTag;
      } else {
        delete nextItem.approvalCategoryTag;
        patch.approvalCategoryTag = deleteField();
      }
    }
    if ('approvalMode' in updates) {
      if (updates.approvalMode === 'manual' || updates.approvalMode === 'auto') {
        nextItem.approvalMode = updates.approvalMode;
        patch.approvalMode = updates.approvalMode;
      } else {
        delete nextItem.approvalMode;
        patch.approvalMode = deleteField();
      }
    }
    if ('manualApprovedQuantity' in updates) {
      if (
        typeof updates.manualApprovedQuantity === 'number' &&
        Number.isFinite(updates.manualApprovedQuantity) &&
        updates.manualApprovedQuantity >= 0
      ) {
        const val = Math.min(1000000000, Math.round(updates.manualApprovedQuantity * 1000) / 1000);
        nextItem.manualApprovedQuantity = val;
        patch.manualApprovedQuantity = val;
      } else {
        delete nextItem.manualApprovedQuantity;
        patch.manualApprovedQuantity = deleteField();
      }
    }
    if ('manualApprovalStatus' in updates) {
      const validCodes: SubmittalStatusCode[] = ['A', 'B', 'W', 'C', 'D', 'H'];
      if (updates.manualApprovalStatus && validCodes.includes(updates.manualApprovalStatus)) {
        nextItem.manualApprovalStatus = updates.manualApprovalStatus;
        patch.manualApprovalStatus = updates.manualApprovalStatus;
      } else {
        delete nextItem.manualApprovalStatus;
        patch.manualApprovalStatus = deleteField();
      }
    }
    if ('approvalNotes' in updates) {
      const trimmedNotes = (updates.approvalNotes || '').trim().slice(0, 1000);
      if (trimmedNotes) {
        nextItem.approvalNotes = trimmedNotes;
        patch.approvalNotes = trimmedNotes;
      } else {
        delete nextItem.approvalNotes;
        patch.approvalNotes = deleteField();
      }
    }

    // Build automatic change log entry for period progress & modification tracking
    const prevOpening = existing.openingExecutedQuantity || 0;
    const nextOpening = nextItem.openingExecutedQuantity || 0;
    const quantityDelta = Math.round((nextOpening - prevOpening) * 1000) / 1000;
    const totalChanged = nextItem.totalQuantity !== existing.totalQuantity;
    const targetChanged = (nextItem.weeklyTarget || 0) !== (existing.weeklyTarget || 0);
    const obstaclesChanged = (nextItem.obstacles || '') !== (existing.obstacles || '');
    const approvalChanged =
      (nextItem.approvalMode || 'auto') !== (existing.approvalMode || 'auto') ||
      (nextItem.manualApprovedQuantity ?? -1) !== (existing.manualApprovedQuantity ?? -1) ||
      (nextItem.manualApprovalStatus || '') !== (existing.manualApprovalStatus || '') ||
      (nextItem.approvalCategoryTag || '') !== (existing.approvalCategoryTag || '') ||
      JSON.stringify(nextItem.linkedIrCodes || []) !== JSON.stringify(existing.linkedIrCodes || []);
    const metaChanged =
      nextItem.itemName !== existing.itemName ||
      nextItem.unit !== existing.unit ||
      nextItem.discipline !== existing.discipline;

    if (quantityDelta !== 0 || totalChanged || targetChanged || obstaclesChanged || approvalChanged || metaChanged) {
      const summaryParts: string[] = [];
      const unitLabel = nextItem.unit || existing.unit || '';
      if (quantityDelta !== 0) {
        const sign = quantityDelta > 0 ? '+' : '';
        const actionWord = quantityDelta > 0 ? 'زيادة المنفذ اليدوي' : 'تخفيض المنفذ اليدوي';
        summaryParts.push(
          `${actionWord} (${sign}${quantityDelta} ${unitLabel}): من ${prevOpening} إلى ${nextOpening}`
        );
      }
      if (totalChanged) {
        summaryParts.push(
          `تعديل الحصر الكلي: من ${existing.totalQuantity} إلى ${nextItem.totalQuantity} ${unitLabel}`
        );
      }
      if (targetChanged) {
        summaryParts.push(
          `تحديث المستهدف الأسبوعي: من ${existing.weeklyTarget || 0} إلى ${nextItem.weeklyTarget || 0} ${unitLabel}`
        );
      }
      if (obstaclesChanged) {
        summaryParts.push(
          nextItem.obstacles
            ? `تحديث المعوقات: ${nextItem.obstacles.slice(0, 120)}`
            : 'إزالة المعوقات'
        );
      }
      if (approvalChanged) {
        summaryParts.push(
          nextItem.approvalMode === 'manual'
            ? `تحديث موقف الاعتماد يدوياً (${nextItem.manualApprovalStatus || '—'}${
                typeof nextItem.manualApprovedQuantity === 'number'
                  ? ` • ${nextItem.manualApprovedQuantity} ${unitLabel}`
                  : ''
              })`
            : 'تحديث ربط طلبات الاعتماد التلقائي (IR)'
        );
      }
      if (metaChanged && summaryParts.length === 0) {
        summaryParts.push('تحديث بيانات البند');
      }

      const changeType: BoqChangeType =
        quantityDelta !== 0
          ? 'executed_adjusted'
          : totalChanged
            ? 'total_adjusted'
            : targetChanged
              ? 'target_updated'
              : obstaclesChanged
                ? 'obstacles_updated'
                : approvalChanged
                  ? 'approval_updated'
                  : 'edited';

      const activeUser = this.getCurrentUser();
      const actorId = (changeMeta?.actorId || activeUser?.id || existing.createdBy || 'system').slice(0, 128);
      const actorName = (
        changeMeta?.actorName ||
        activeUser?.displayName ||
        existing.createdByName ||
        'مهندس الموقع'
      ).slice(0, 150);
      const rawDate = changeMeta?.changeDate?.trim();
      const changeDate =
        rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getTodayDateStr();

      const changeEntry: BoqChangeEntry = stripUndefined({
        id: 'boqchg-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 6),
        date: changeDate,
        timestamp: updatedAt,
        actorId,
        actorName,
        type: changeType,
        quantityDelta,
        previousExecuted: quantityDelta !== 0 ? prevOpening : undefined,
        newExecuted: quantityDelta !== 0 ? nextOpening : undefined,
        previousTotal: totalChanged ? existing.totalQuantity : undefined,
        newTotal: totalChanged ? nextItem.totalQuantity : undefined,
        summary: summaryParts.join(' • ').slice(0, 500)
      });

      const prevHistory = Array.isArray(existing.changeHistory) ? existing.changeHistory : [];
      const nextHistory = [changeEntry, ...prevHistory].slice(0, 100);
      nextItem.changeHistory = nextHistory;
      patch.changeHistory = nextHistory;
    }

    try {
      await updateDoc(doc(db, 'boqItems', itemId), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `boqItems/${itemId}`);
    }

    list[idx] = nextItem;
    safeStorage.setJson(STORAGE_KEYS.BOQ_ITEMS, list);
    this.notify();
    return true;
  }

  public async deleteBoqItem(itemId: string): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const list = this.getBoqItems();
    const target = list.find((b) => b.id === itemId);
    if (!target) return false;

    try {
      await deleteDoc(doc(db, 'boqItems', itemId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `boqItems/${itemId}`);
    }

    safeStorage.setJson(
      STORAGE_KEYS.BOQ_ITEMS,
      list.filter((b) => b.id !== itemId)
    );
    this.notify();
    return true;
  }

  // --- Execution IR Records (طلبات الاعتماد المرتبطة بالتنفيذ) ---
  public getExecutionIrRecords(): ExecutionIrRecord[] {
    const parsed = safeStorage.getJson<ExecutionIrRecord[]>(
      STORAGE_KEYS.EXECUTION_IR_RECORDS,
      this.emptyExecutionIrRecords
    );
    return Array.isArray(parsed) ? parsed : this.emptyExecutionIrRecords;
  }

  public async addExecutionIrRecord(
    record: Omit<ExecutionIrRecord, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<ExecutionIrRecord> {
    assertFirestoreWriteAvailable();
    const list = this.getExecutionIrRecords();
    const now = new Date().toISOString();
    const irNumber = record.irNumber.trim().slice(0, 120);
    if (!irNumber) {
      throw new Error('يرجى إدخال رقم طلب الاعتماد (IR Number).');
    }
    const description = record.description.trim().slice(0, 1000);
    if (!description) {
      throw new Error('يرجى إدخال توصيف طلب الاعتماد.');
    }

    const completionPercent = Math.max(
      0,
      Math.min(100, Math.round((Number(record.completionPercent) || 0) * 10) / 10)
    );
    const approvedQty =
      typeof record.approvedQuantity === 'number' &&
      Number.isFinite(record.approvedQuantity) &&
      record.approvedQuantity >= 0
        ? Math.min(1000000000, Math.round(record.approvedQuantity * 1000) / 1000)
        : undefined;
    const revNum =
      typeof record.rev === 'number' && Number.isFinite(record.rev) && record.rev >= 0
        ? Math.min(999, Math.round(record.rev))
        : undefined;

    const newRecord: ExecutionIrRecord = stripUndefined({
      id: 'exir-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 6),
      projectId: record.projectId,
      projectName: record.projectName.trim().slice(0, 200),
      boqItemId: record.boqItemId?.trim() || undefined,
      boqItemName: record.boqItemName?.trim().slice(0, 300) || undefined,
      irNumber,
      rev: revNum,
      floorZone: record.floorZone?.trim().slice(0, 160) || undefined,
      discipline: record.discipline,
      completionPercent,
      approvedQuantity: approvedQty,
      statusCode: record.statusCode,
      description,
      notes: record.notes?.trim().slice(0, 2000) || undefined,
      submittedDate: record.submittedDate?.trim().slice(0, 20) || getTodayDateStr(),
      sourceType: record.sourceType || 'manual',
      createdBy: auth.currentUser?.uid || record.createdBy,
      createdByName: record.createdByName.trim().slice(0, 150) || 'مستخدم',
      createdAt: now,
      updatedAt: now
    });

    try {
      await setDoc(doc(db, 'executionIrRecords', newRecord.id), stripUndefined(newRecord));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `executionIrRecords/${newRecord.id}`);
    }

    safeStorage.setJson(STORAGE_KEYS.EXECUTION_IR_RECORDS, [newRecord, ...list]);
    this.notify();
    return newRecord;
  }

  public async updateExecutionIrRecord(
    recordId: string,
    updates: Partial<
      Pick<
        ExecutionIrRecord,
        | 'boqItemId'
        | 'boqItemName'
        | 'irNumber'
        | 'rev'
        | 'floorZone'
        | 'discipline'
        | 'completionPercent'
        | 'approvedQuantity'
        | 'statusCode'
        | 'description'
        | 'notes'
        | 'submittedDate'
      >
    >
  ): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const list = this.getExecutionIrRecords();
    const idx = list.findIndex((r) => r.id === recordId);
    if (idx === -1) return false;
    const existing = list[idx];
    const updatedAt = new Date().toISOString();
    const patch: Record<string, unknown> = { updatedAt };
    const nextRecord: ExecutionIrRecord = { ...existing, updatedAt };

    if ('boqItemId' in updates) {
      const cleaned = updates.boqItemId?.trim();
      if (cleaned) {
        nextRecord.boqItemId = cleaned;
        patch.boqItemId = cleaned;
      } else {
        delete nextRecord.boqItemId;
        patch.boqItemId = deleteField();
      }
    }
    if ('boqItemName' in updates) {
      const cleaned = updates.boqItemName?.trim().slice(0, 300);
      if (cleaned) {
        nextRecord.boqItemName = cleaned;
        patch.boqItemName = cleaned;
      } else {
        delete nextRecord.boqItemName;
        patch.boqItemName = deleteField();
      }
    }
    if (updates.irNumber !== undefined) {
      const cleaned = updates.irNumber.trim().slice(0, 120);
      if (!cleaned) throw new Error('يرجى إدخال رقم طلب الاعتماد (IR Number).');
      nextRecord.irNumber = cleaned;
      patch.irNumber = cleaned;
    }
    if ('rev' in updates) {
      if (typeof updates.rev === 'number' && Number.isFinite(updates.rev) && updates.rev >= 0) {
        const val = Math.min(999, Math.round(updates.rev));
        nextRecord.rev = val;
        patch.rev = val;
      } else {
        delete nextRecord.rev;
        patch.rev = deleteField();
      }
    }
    if ('floorZone' in updates) {
      const cleaned = updates.floorZone?.trim().slice(0, 160);
      if (cleaned) {
        nextRecord.floorZone = cleaned;
        patch.floorZone = cleaned;
      } else {
        delete nextRecord.floorZone;
        patch.floorZone = deleteField();
      }
    }
    if (updates.discipline !== undefined) {
      nextRecord.discipline = updates.discipline;
      patch.discipline = updates.discipline;
    }
    if (updates.completionPercent !== undefined) {
      const val = Math.max(0, Math.min(100, Math.round((Number(updates.completionPercent) || 0) * 10) / 10));
      nextRecord.completionPercent = val;
      patch.completionPercent = val;
    }
    if ('approvedQuantity' in updates) {
      if (
        typeof updates.approvedQuantity === 'number' &&
        Number.isFinite(updates.approvedQuantity) &&
        updates.approvedQuantity >= 0
      ) {
        const val = Math.min(1000000000, Math.round(updates.approvedQuantity * 1000) / 1000);
        nextRecord.approvedQuantity = val;
        patch.approvedQuantity = val;
      } else {
        delete nextRecord.approvedQuantity;
        patch.approvedQuantity = deleteField();
      }
    }
    if (updates.statusCode !== undefined) {
      nextRecord.statusCode = updates.statusCode;
      patch.statusCode = updates.statusCode;
    }
    if (updates.description !== undefined) {
      const cleaned = updates.description.trim().slice(0, 1000);
      if (!cleaned) throw new Error('يرجى إدخال توصيف طلب الاعتماد.');
      nextRecord.description = cleaned;
      patch.description = cleaned;
    }
    if ('notes' in updates) {
      const cleaned = updates.notes?.trim().slice(0, 2000);
      if (cleaned) {
        nextRecord.notes = cleaned;
        patch.notes = cleaned;
      } else {
        delete nextRecord.notes;
        patch.notes = deleteField();
      }
    }
    if ('submittedDate' in updates) {
      const cleaned = updates.submittedDate?.trim().slice(0, 20);
      if (cleaned) {
        nextRecord.submittedDate = cleaned;
        patch.submittedDate = cleaned;
      } else {
        delete nextRecord.submittedDate;
        patch.submittedDate = deleteField();
      }
    }

    try {
      await updateDoc(doc(db, 'executionIrRecords', recordId), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `executionIrRecords/${recordId}`);
    }

    list[idx] = nextRecord;
    safeStorage.setJson(STORAGE_KEYS.EXECUTION_IR_RECORDS, list);
    this.notify();
    return true;
  }

  public async deleteExecutionIrRecord(recordId: string): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const list = this.getExecutionIrRecords();
    const target = list.find((r) => r.id === recordId);
    if (!target) return false;

    try {
      await deleteDoc(doc(db, 'executionIrRecords', recordId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `executionIrRecords/${recordId}`);
    }

    safeStorage.setJson(
      STORAGE_KEYS.EXECUTION_IR_RECORDS,
      list.filter((r) => r.id !== recordId)
    );
    this.notify();
    return true;
  }

  private async uploadExecutedWorkAttachmentsToR2(
    workId: string,
    preparedFiles: PreparedReportAttachment[],
    onProgress?: (progress: ReportUploadProgress) => void,
    signal?: AbortSignal
  ): Promise<{
    uploaded: Array<{ item: PreparedReportAttachment; r2Key: string; contentType: string }>;
    uploadedKeys: string[];
  }> {
    const uploaded: Array<{ item: PreparedReportAttachment; r2Key: string; contentType: string }> = [];
    const uploadedKeys: string[] = [];
    const totalFiles = preparedFiles.length;
    const totalBytes = Math.max(
      1,
      preparedFiles.reduce((sum, item) => sum + item.size, 0)
    );
    let completedBytes = 0;

    try {
      for (let fileIdx = 0; fileIdx < preparedFiles.length; fileIdx++) {
        const item = preparedFiles[fileIdx];
        const blob = item.blob;

        const uploadRes = await uploadBlobToR2({
          category: 'executed-works',
          scopeId: workId,
          fileId: item.attachmentId,
          fileName: item.name,
          contentType: item.type || 'application/octet-stream',
          data: blob,
          signal,
          onProgress: (loadedBytes, _total, _pct, meta) => {
            const aggregateLoaded = Math.min(totalBytes, completedBytes + loadedBytes);
            const percent = Math.min(
              95,
              Math.max(6, Math.round(6 + (aggregateLoaded / totalBytes) * 88))
            );
            const remainingBytes = Math.max(0, totalBytes - aggregateLoaded);
            const bps = meta?.bytesPerSecond;
            const etaSeconds =
              bps && bps > 0 ? remainingBytes / bps : meta?.etaSeconds;
            onProgress?.({
              percent,
              currentFileIndex: fileIdx + 1,
              totalFiles,
              currentFileName: item.name,
              uploadedChunks: fileIdx,
              totalChunks: totalFiles,
              uploadedBytes: aggregateLoaded,
              totalBytes,
              bytesPerSecond: bps,
              etaSeconds,
              stage: 'uploading'
            });
          }
        });

        completedBytes += item.size;
        uploadedKeys.push(uploadRes.key);
        uploaded.push({
          item,
          r2Key: uploadRes.key,
          contentType: uploadRes.contentType
        });

        void putCachedAttachmentBlob(`exec-${workId}-${item.attachmentId}`, blob);
      }

      return { uploaded, uploadedKeys };
    } catch (error) {
      if (uploadedKeys.length > 0) {
        await Promise.allSettled(uploadedKeys.map((key) => deleteR2Object(key)));
      }
      throw error;
    }
  }

  private async deleteExecutedWorkAttachmentChunks(
    workId: string,
    attachmentId: string,
    knownChunkCount?: number,
    r2Key?: string
  ) {
    if (!attachmentId && !r2Key) return;
    try {
      if (r2Key) {
        await deleteR2Object(r2Key).catch(() => false);
      }

      let chunkIds: string[] = [];
      if (knownChunkCount === 0 || !attachmentId) {
        chunkIds = [];
      } else if (
        typeof knownChunkCount === 'number' &&
        Number.isInteger(knownChunkCount) &&
        knownChunkCount > 0 &&
        knownChunkCount <= 200
      ) {
        for (let idx = 0; idx < knownChunkCount; idx++) {
          chunkIds.push(`${attachmentId}_${idx}`);
        }
      } else {
        const snap = await getDocs(
          query(
            collection(db, 'executedWorks', workId, 'chunks'),
            where('attachmentId', '==', attachmentId)
          )
        );
        chunkIds = snap.docs.map((d) => d.id);
      }

      if (chunkIds.length > 0) {
        for (let i = 0; i < chunkIds.length; i += 400) {
          const batch = writeBatch(db);
          chunkIds.slice(i, i + 400).forEach((chunkId) => {
            batch.delete(doc(db, 'executedWorks', workId, 'chunks', chunkId));
          });
          await batch.commit();
        }
      }

      if (attachmentId) {
        const cacheKey = `exec-${workId}-${attachmentId}`;
        revokePdfBlobUrl(cacheKey);
        void deleteCachedAttachmentBlob(cacheKey);
      }
    } catch {
      // Ignore background cleanup errors
    }
  }

  public async addExecutedWork(
    work: Omit<ExecutedWork, 'id' | 'createdAt' | 'updatedAt'>,
    pendingAttachments: PreparedReportAttachment[] = [],
    onProgress?: (progress: ReportUploadProgress) => void,
    signal?: AbortSignal
  ): Promise<ExecutedWork> {
    assertFirestoreWriteAvailable();
    const existingStaticAttachments = (work.attachments || []).filter(
      (att) =>
        att.storageMode !== 'firestore_chunks' &&
        att.storageMode !== 'r2' &&
        att.url &&
        !att.url.startsWith('blob:')
    );
    if (existingStaticAttachments.length + pendingAttachments.length > MAX_REPORT_ATTACHMENTS) {
      throw new Error(`الحد الأقصى للمرفقات هو ${MAX_REPORT_ATTACHMENTS} ملفات.`);
    }

    for (const item of pendingAttachments) {
      if (item.size <= 0 || item.size > MAX_REPORT_ATTACHMENT_SIZE_BYTES) {
        throw new Error(`حجم المرفق «${item.name}» يتجاوز الحد الأقصى المسموح (50 ميجابايت).`);
      }
    }

    const list = this.getExecutedWorks();
    const now = new Date().toISOString();
    const workId = 'exec-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 5);
    const totalBytes = pendingAttachments.reduce((sum, item) => sum + item.size, 0);

    let uploadedMeta: ReportAttachment[] = [];
    let uploadedR2Keys: string[] = [];

    if (pendingAttachments.length > 0) {
      onProgress?.({
        percent: 8,
        currentFileIndex: 1,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[0].name,
        uploadedChunks: 0,
        totalChunks: pendingAttachments.length,
        uploadedBytes: 0,
        totalBytes,
        stage: 'uploading'
      });

      const uploadResult = await this.uploadExecutedWorkAttachmentsToR2(
        workId,
        pendingAttachments,
        onProgress,
        signal
      );
      uploadedR2Keys = uploadResult.uploadedKeys;
      uploadedMeta = uploadResult.uploaded.map(({ item, r2Key, contentType }) => ({
        id: item.attachmentId,
        name: item.name,
        url: 'r2://object',
        size: item.size,
        type: contentType || item.type,
        chunkCount: 0,
        storageMode: 'r2',
        r2Key,
        uploadedAt: now
      }));

      onProgress?.({
        percent: 96,
        currentFileIndex: pendingAttachments.length,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[pendingAttachments.length - 1].name,
        uploadedChunks: pendingAttachments.length,
        totalChunks: pendingAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'metadata'
      });
    }

    const finalAttachments = [...existingStaticAttachments, ...uploadedMeta].slice(
      0,
      MAX_REPORT_ATTACHMENTS
    );

    const newWork: ExecutedWork = stripUndefined({
      id: workId,
      projectId: work.projectId,
      projectName: work.projectName.trim().slice(0, 200),
      workDate: work.workDate.trim().slice(0, 20),
      workDescription: work.workDescription.trim().slice(0, 1000),
      discipline: work.discipline,
      locationArea: work.locationArea?.trim().slice(0, 200) || undefined,
      boqItemId: work.boqItemId?.trim().slice(0, 128) || undefined,
      boqItemName: work.boqItemName?.trim().slice(0, 300) || undefined,
      quantity:
        typeof work.quantity === 'number' && Number.isFinite(work.quantity) && work.quantity >= 0
          ? work.quantity
          : undefined,
      unit: work.unit?.trim().slice(0, 40) || undefined,
      completionPercent: Math.max(0, Math.min(100, Math.round(work.completionPercent))),
      relatedSubmittalNumber: work.relatedSubmittalNumber?.trim().slice(0, 120) || undefined,
      notes: work.notes?.trim().slice(0, 2000) || undefined,
      attachments: finalAttachments.length > 0 ? finalAttachments : undefined,
      authorId: auth.currentUser?.uid || work.authorId,
      authorName: work.authorName.trim().slice(0, 150),
      reviewStatus: work.reviewStatus,
      adminNote: work.adminNote?.trim().slice(0, 1000) || undefined,
      createdAt: now,
      updatedAt: now
    });

    try {
      await setDoc(doc(db, 'executedWorks', newWork.id), stripUndefined(newWork));
    } catch (error) {
      if (uploadedR2Keys.length > 0) {
        await Promise.allSettled(uploadedR2Keys.map((key) => deleteR2Object(key)));
      }
      handleFirestoreError(error, OperationType.CREATE, `executedWorks/${newWork.id}`);
    }

    if (pendingAttachments.length > 0) {
      onProgress?.({
        percent: 100,
        currentFileIndex: pendingAttachments.length,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[pendingAttachments.length - 1].name,
        uploadedChunks: pendingAttachments.length,
        totalChunks: pendingAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'finalizing'
      });
    }

    list.unshift(newWork);
    localStorage.setItem(STORAGE_KEYS.EXECUTED_WORKS, JSON.stringify(list));

    this.addNotification({
      title: `عمل منفذ جديد: ${newWork.projectName}`,
      message: `سجّل ${newWork.authorName}: ${newWork.workDescription.slice(0, 80)} (${newWork.completionPercent}%)${finalAttachments.length > 0 ? ` — ${finalAttachments.length} مرفق` : ''}`,
      type: 'work_logged',
      targetRole: 'admin',
      projectId: newWork.projectId,
      senderId: newWork.authorId,
      senderName: newWork.authorName,
      linkTab: 'executed-works'
    });

    this.notify();
    return newWork;
  }

  public async updateExecutedWork(
    workId: string,
    updates: Partial<
      Pick<
        ExecutedWork,
        | 'workDate'
        | 'workDescription'
        | 'discipline'
        | 'locationArea'
        | 'boqItemId'
        | 'boqItemName'
        | 'quantity'
        | 'unit'
        | 'completionPercent'
        | 'relatedSubmittalNumber'
        | 'notes'
        | 'attachments'
        | 'reviewStatus'
        | 'adminNote'
      >
    >,
    pendingAttachments: PreparedReportAttachment[] = [],
    onProgress?: (progress: ReportUploadProgress) => void,
    signal?: AbortSignal
  ): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const list = this.getExecutedWorks();
    const idx = list.findIndex((w) => w.id === workId);
    if (idx === -1) return false;

    const existing = list[idx];
    const updatedAt = new Date().toISOString();
    const shouldTouchAttachments =
      updates.attachments !== undefined || pendingAttachments.length > 0;

    let nextAttachments: ReportAttachment[] | undefined = existing.attachments;
    let uploadedR2Keys: string[] = [];

    if (shouldTouchAttachments) {
      const keptAttachments = (updates.attachments ?? existing.attachments ?? []).filter(
        (att) => att && att.name && att.url && !att.url.startsWith('blob:')
      );
      if (keptAttachments.length + pendingAttachments.length > MAX_REPORT_ATTACHMENTS) {
        throw new Error(`الحد الأقصى للمرفقات هو ${MAX_REPORT_ATTACHMENTS} ملفات.`);
      }

      for (const item of pendingAttachments) {
        if (item.size <= 0 || item.size > MAX_REPORT_ATTACHMENT_SIZE_BYTES) {
          throw new Error(`حجم المرفق «${item.name}» يتجاوز الحد الأقصى المسموح (50 ميجابايت).`);
        }
      }

      let newlyUploadedMeta: ReportAttachment[] = [];
      if (pendingAttachments.length > 0) {
        const totalBytes = pendingAttachments.reduce((sum, item) => sum + item.size, 0);
        onProgress?.({
          percent: 10,
          currentFileIndex: 1,
          totalFiles: pendingAttachments.length,
          currentFileName: pendingAttachments[0].name,
          uploadedChunks: 0,
          totalChunks: pendingAttachments.length,
          uploadedBytes: 0,
          totalBytes,
          stage: 'uploading'
        });

        const uploadResult = await this.uploadExecutedWorkAttachmentsToR2(
          workId,
          pendingAttachments,
          onProgress,
          signal
        );
        uploadedR2Keys = uploadResult.uploadedKeys;
        newlyUploadedMeta = uploadResult.uploaded.map(({ item, r2Key, contentType }) => ({
          id: item.attachmentId,
          name: item.name,
          url: 'r2://object',
          size: item.size,
          type: contentType || item.type,
          chunkCount: 0,
          storageMode: 'r2',
          r2Key,
          uploadedAt: updatedAt
        }));
      }

      nextAttachments = [...keptAttachments, ...newlyUploadedMeta].slice(0, MAX_REPORT_ATTACHMENTS);
    }

    const merged: ExecutedWork = stripUndefined({
      ...existing,
      ...(updates.workDate !== undefined ? { workDate: updates.workDate.trim().slice(0, 20) } : {}),
      ...(updates.workDescription !== undefined
        ? { workDescription: updates.workDescription.trim().slice(0, 1000) }
        : {}),
      ...(updates.discipline !== undefined ? { discipline: updates.discipline } : {}),
      ...(updates.locationArea !== undefined
        ? { locationArea: updates.locationArea.trim().slice(0, 200) }
        : {}),
      ...(updates.boqItemId !== undefined
        ? updates.boqItemId.trim()
          ? { boqItemId: updates.boqItemId.trim().slice(0, 128) }
          : { boqItemId: undefined }
        : {}),
      ...(updates.boqItemName !== undefined
        ? updates.boqItemName.trim()
          ? { boqItemName: updates.boqItemName.trim().slice(0, 300) }
          : { boqItemName: undefined }
        : {}),
      ...(updates.quantity !== undefined ? { quantity: updates.quantity } : {}),
      ...(updates.unit !== undefined ? { unit: updates.unit.trim().slice(0, 40) } : {}),
      ...(updates.completionPercent !== undefined
        ? { completionPercent: Math.max(0, Math.min(100, Math.round(updates.completionPercent))) }
        : {}),
      ...(updates.relatedSubmittalNumber !== undefined
        ? { relatedSubmittalNumber: updates.relatedSubmittalNumber.trim().slice(0, 120) }
        : {}),
      ...(updates.notes !== undefined ? { notes: updates.notes.trim().slice(0, 2000) } : {}),
      ...(shouldTouchAttachments ? { attachments: nextAttachments ?? [] } : {}),
      ...(updates.reviewStatus !== undefined ? { reviewStatus: updates.reviewStatus } : {}),
      ...(updates.adminNote !== undefined
        ? { adminNote: updates.adminNote.trim().slice(0, 1000) }
        : {}),
      updatedAt
    });

    const patch: Record<string, unknown> = stripUndefined({
      ...(updates.workDate !== undefined ? { workDate: merged.workDate } : {}),
      ...(updates.workDescription !== undefined ? { workDescription: merged.workDescription } : {}),
      ...(updates.discipline !== undefined ? { discipline: merged.discipline } : {}),
      ...(updates.locationArea !== undefined ? { locationArea: merged.locationArea } : {}),
      ...(updates.quantity !== undefined ? { quantity: merged.quantity } : {}),
      ...(updates.unit !== undefined ? { unit: merged.unit } : {}),
      ...(updates.completionPercent !== undefined ? { completionPercent: merged.completionPercent } : {}),
      ...(updates.relatedSubmittalNumber !== undefined
        ? { relatedSubmittalNumber: merged.relatedSubmittalNumber }
        : {}),
      ...(updates.notes !== undefined ? { notes: merged.notes } : {}),
      ...(shouldTouchAttachments ? { attachments: nextAttachments ?? [] } : {}),
      ...(updates.reviewStatus !== undefined ? { reviewStatus: merged.reviewStatus } : {}),
      ...(updates.adminNote !== undefined ? { adminNote: merged.adminNote } : {}),
      updatedAt
    });
    if (updates.boqItemId !== undefined) {
      patch.boqItemId = merged.boqItemId ? merged.boqItemId : deleteField();
    }
    if (updates.boqItemName !== undefined) {
      patch.boqItemName = merged.boqItemName ? merged.boqItemName : deleteField();
    }

    try {
      await updateDoc(doc(db, 'executedWorks', workId), patch);
    } catch (error) {
      if (uploadedR2Keys.length > 0) {
        await Promise.allSettled(uploadedR2Keys.map((key) => deleteR2Object(key)));
      }
      handleFirestoreError(error, OperationType.UPDATE, `executedWorks/${workId}`);
    }

    // Delete orphaned R2 objects or legacy Firestore chunks for any removed attachment
    if (shouldTouchAttachments) {
      const keptIds = new Set((nextAttachments || []).map((a) => a.id).filter(Boolean));
      const removedAtts = (existing.attachments || []).filter(
        (a) =>
          (a.storageMode === 'r2' || a.storageMode === 'firestore_chunks') &&
          a.id &&
          !keptIds.has(a.id)
      );
      if (removedAtts.length > 0) {
        Promise.allSettled(
          removedAtts.map((att) =>
            this.deleteExecutedWorkAttachmentChunks(workId, att.id!, att.chunkCount, att.r2Key)
          )
        ).catch(() => undefined);
      }
    }

    if (pendingAttachments.length > 0) {
      const totalBytes = pendingAttachments.reduce((sum, item) => sum + item.size, 0);
      onProgress?.({
        percent: 100,
        currentFileIndex: pendingAttachments.length,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[pendingAttachments.length - 1].name,
        uploadedChunks: pendingAttachments.length,
        totalChunks: pendingAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'finalizing'
      });
    }

    list[idx] = merged;
    localStorage.setItem(STORAGE_KEYS.EXECUTED_WORKS, JSON.stringify(list));

    this.notify();
    return true;
  }

  public async deleteExecutedWork(workId: string): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const list = this.getExecutedWorks();
    const target = list.find((w) => w.id === workId);
    if (!target) return false;

    // Delete R2 objects and any legacy Firestore chunked attachments first
    try {
      const r2Keys = (target.attachments || [])
        .map((att) => att.r2Key)
        .filter((k): k is string => Boolean(k));
      if (r2Keys.length > 0) {
        await Promise.allSettled(r2Keys.map((key) => deleteR2Object(key)));
      }

      const legacyChunkedAtts = (target.attachments || []).filter(
        (att) =>
          att.storageMode !== 'r2' &&
          (att.storageMode === 'firestore_chunks' ||
            (Boolean(att.id) && typeof att.chunkCount === 'number' && att.chunkCount > 0))
      );
      if (legacyChunkedAtts.length > 0) {
        const hasDeterministicMetadata = legacyChunkedAtts.every(
          (att) =>
            Boolean(att.id) &&
            typeof att.chunkCount === 'number' &&
            Number.isInteger(att.chunkCount) &&
            att.chunkCount > 0 &&
            att.chunkCount <= 200
        );
        let chunkIds: string[] = [];
        if (hasDeterministicMetadata) {
          for (const att of legacyChunkedAtts) {
            for (let idx = 0; idx < att.chunkCount!; idx++) {
              chunkIds.push(`${att.id}_${idx}`);
            }
          }
        } else {
          const chunkSnap = await getDocs(collection(db, 'executedWorks', workId, 'chunks'));
          chunkIds = chunkSnap.docs.map((d) => d.id);
        }
        if (chunkIds.length > 0) {
          for (let i = 0; i < chunkIds.length; i += 400) {
            const batch = writeBatch(db);
            chunkIds.slice(i, i + 400).forEach((chunkId) => {
              batch.delete(doc(db, 'executedWorks', workId, 'chunks', chunkId));
            });
            await batch.commit();
          }
        }
      }
      for (const att of target.attachments || []) {
        if (att.id) {
          revokePdfBlobUrl(`exec-${workId}-${att.id}`);
        }
      }
      void deleteCachedAttachmentBlobsByPrefix(`exec-${workId}-`);
    } catch {
      // Ignore cleanup errors if no chunks exist
    }

    try {
      await deleteDoc(doc(db, 'executedWorks', workId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `executedWorks/${workId}`);
    }

    const remaining = list.filter((w) => w.id !== workId);
    localStorage.setItem(STORAGE_KEYS.EXECUTED_WORKS, JSON.stringify(remaining));

    this.notify();
    return true;
  }

  public async fetchExecutedWorkAttachmentUrl(
    workId: string,
    attachment: ReportAttachment
  ): Promise<string> {
    const resolvedMime =
      attachment.type ||
      (isExcelFileName(attachment.name)
        ? getExcelMimeType(attachment.name)
        : attachment.name.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : 'application/octet-stream');

    // Cloudflare R2 storage path
    if (attachment.storageMode === 'r2' && attachment.r2Key) {
      const cacheKey = `exec-${workId}-${attachment.id || attachment.r2Key}`;
      const cached = getCachedPdfBlobUrl(cacheKey);
      if (cached) return cached;

      const persistedBlob = await getCachedAttachmentBlob(cacheKey);
      if (persistedBlob) {
        const url = URL.createObjectURL(persistedBlob);
        cachePdfBlobUrl(cacheKey, url);
        return url;
      }

      const blob = await fetchR2FileBlob(attachment.r2Key, {
        fileName: attachment.name,
        fallbackMimeType: resolvedMime
      });
      void putCachedAttachmentBlob(cacheKey, blob);
      const url = URL.createObjectURL(blob);
      cachePdfBlobUrl(cacheKey, url);
      return url;
    }

    // Legacy Firestore chunks fallback
    if (
      attachment.storageMode === 'firestore_chunks' ||
      (attachment.id && attachment.chunkCount && attachment.chunkCount > 0)
    ) {
      const cacheKey = `exec-${workId}-${attachment.id}`;
      const cached = getCachedPdfBlobUrl(cacheKey);
      if (cached) return cached;

      const persistedBlob = await getCachedAttachmentBlob(cacheKey);
      if (persistedBlob) {
        const url = URL.createObjectURL(persistedBlob);
        cachePdfBlobUrl(cacheKey, url);
        return url;
      }

      let chunkDocs: ReportAttachmentChunk[] = [];
      try {
        const snap = await getDocs(
          query(
            collection(db, 'executedWorks', workId, 'chunks'),
            where('attachmentId', '==', attachment.id)
          )
        );
        chunkDocs = snap.docs.map((d) => d.data() as ReportAttachmentChunk);
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, `executedWorks/${workId}/chunks`);
      }

      if (chunkDocs.length === 0) {
        throw new Error('تعذر العثور على بيانات المرفق في قاعدة البيانات.');
      }

      chunkDocs.sort((a, b) => a.index - b.index);
      const fullBase64 = chunkDocs.map((c) => c.data).join('');
      const blob = base64ToBlob(fullBase64, resolvedMime);
      void putCachedAttachmentBlob(cacheKey, blob);
      const url = URL.createObjectURL(blob);
      cachePdfBlobUrl(cacheKey, url);
      return url;
    }

    if (
      attachment.url &&
      (attachment.url.startsWith('http://') ||
        attachment.url.startsWith('https://') ||
        attachment.url.startsWith('data:'))
    ) {
      return attachment.url;
    }

    throw new Error('تعذر فتح هذا المرفق. يرجى إعادة رفعه من جديد.');
  }

  // --- Site Deliverables (تسليمات الموقع - حذف يدوي فقط) ---
  private getDeliverablesContext(): deliverablesDomain.DeliverablesDomainContext {
    return {
      getCurrentUser: () => this.getCurrentUser(),
      resolveRecipientUserId: (userId, email) => this.resolveRecipientUserId(userId, email),
      addNotification: (notif) => this.addNotification(notif),
      notify: () => this.notify()
    };
  }

  public getSiteDeliverables(): SiteDeliverable[] {
    return deliverablesDomain.getSiteDeliverables();
  }

  public async createSiteDeliverable(
    payload: CreateSiteDeliverablePayload,
    fileData: Blob | string,
    onProgress?: (percent: number, info?: DeliverableUploadProgress) => void,
    signal?: AbortSignal
  ): Promise<SiteDeliverable> {
    return deliverablesDomain.createSiteDeliverable(
      payload,
      fileData,
      this.getDeliverablesContext(),
      onProgress,
      signal
    );
  }

  public async fetchSiteDeliverablePdfUrl(deliverable: SiteDeliverable): Promise<string> {
    return deliverablesDomain.fetchSiteDeliverablePdfUrl(deliverable);
  }

  public async updateSiteDeliverableStatus(
    deliverableId: string,
    status: SiteDeliverableStatus,
    adminNote?: string
  ): Promise<boolean> {
    return deliverablesDomain.updateSiteDeliverableStatus(
      deliverableId,
      status,
      adminNote,
      this.getDeliverablesContext()
    );
  }

  public async deleteSiteDeliverable(deliverableId: string): Promise<boolean> {
    return deliverablesDomain.deleteSiteDeliverable(deliverableId, () => this.notify());
  }

  // --- Daily Reports ---
  public getReports(): DailyReport[] {
    return reportsDomain.getReports();
  }

  public getReportById(id: string): DailyReport | undefined {
    return reportsDomain.getReportById(id);
  }

  public getReportForProjectDate(projectId: string, reportDate: string): DailyReport | undefined {
    return reportsDomain.getReportForProjectDate(projectId, reportDate);
  }

  private async deleteReportAttachmentChunks(
    reportId: string,
    attachmentId: string,
    knownChunkCount?: number,
    r2Key?: string
  ) {
    return reportsDomain.deleteReportAttachmentChunks(reportId, attachmentId, knownChunkCount, r2Key);
  }

  public async saveReport(
    reportData: Omit<DailyReport, 'id' | 'createdAt' | 'updatedAt'>,
    pendingAttachments: PreparedReportAttachment[] = [],
    onProgress?: (progress: ReportUploadProgress) => void,
    signal?: AbortSignal
  ): Promise<DailyReport> {
    assertFirestoreWriteAvailable();
    const reports = this.getReports();

    const existingStaticAttachments = (reportData.attachments || []).filter(
      (att) =>
        att.storageMode !== 'firestore_chunks' &&
        att.storageMode !== 'r2' &&
        att.url &&
        !att.url.startsWith('blob:')
    );
    if (existingStaticAttachments.length + pendingAttachments.length > MAX_REPORT_ATTACHMENTS) {
      throw new Error(`الحد الأقصى للمرفقات في التقرير الواحد هو ${MAX_REPORT_ATTACHMENTS} ملفات.`);
    }

    const now = new Date().toISOString();
    for (const item of pendingAttachments) {
      if (item.size <= 0 || item.size > MAX_REPORT_ATTACHMENT_SIZE_BYTES) {
        throw new Error(`حجم المرفق «${item.name}» يتجاوز الحد الأقصى المسموح (50 ميجابايت).`);
      }
    }

    const sanitizeRows = (rows: DailyReport['submittedWorks']) =>
      (Array.isArray(rows) ? rows : []).slice(0, 200).map((item, rIdx) =>
        stripUndefined({
          id: (item.id || `row-${rIdx + 1}`).slice(0, 128),
          rowNumber: rIdx + 1,
          itemDescription: (item.itemDescription || '').trim().slice(0, 1000),
          submittalNumber: (item.submittalNumber || '').trim().slice(0, 120),
          rev: Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0,
          status: item.status
        })
      );

    const candidateId = `rep-${reportData.projectId}-${reportData.reportDate}`;
    const reportId =
      candidateId.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(candidateId)
        ? candidateId
        : 'rep-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 6);

    const totalBytes = pendingAttachments.reduce((sum, item) => sum + item.size, 0);
    let uploadedMeta: ReportAttachment[] = [];
    let uploadedR2Keys: string[] = [];

    if (pendingAttachments.length > 0) {
      onProgress?.({
        percent: 8,
        currentFileIndex: 1,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[0].name,
        uploadedChunks: 0,
        totalChunks: pendingAttachments.length,
        uploadedBytes: 0,
        totalBytes,
        stage: 'uploading'
      });

      const uploadResult = await reportsDomain.uploadReportAttachmentsToR2(
        reportId,
        pendingAttachments,
        onProgress,
        signal
      );
      uploadedR2Keys = uploadResult.uploadedKeys;
      uploadedMeta = uploadResult.uploaded.map(({ item, r2Key, contentType }) => ({
        id: item.attachmentId,
        name: item.name,
        url: 'r2://object',
        size: item.size,
        type: contentType || item.type,
        chunkCount: 0,
        storageMode: 'r2',
        r2Key,
        uploadedAt: now
      }));

      onProgress?.({
        percent: 96,
        currentFileIndex: pendingAttachments.length,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[pendingAttachments.length - 1].name,
        uploadedChunks: pendingAttachments.length,
        totalChunks: pendingAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'metadata'
      });
    }

    const finalAttachments = [...existingStaticAttachments, ...uploadedMeta].slice(
      0,
      MAX_REPORT_ATTACHMENTS
    );

    const sanitizedNotes =
      reportData.notes !== undefined ? String(reportData.notes).trim().slice(0, 4000) : undefined;
    const sanitizedFeedback =
      reportData.adminFeedback !== undefined
        ? String(reportData.adminFeedback).trim().slice(0, 2000)
        : undefined;

    const normalizedSenderEmail = normalizeEmail(
      reportData.senderEmail || auth.currentUser?.email
    ).slice(0, 200);
    const normalizedSenderName = (reportData.senderName || auth.currentUser?.displayName || 'مستخدم')
      .trim()
      .slice(0, 150);

    const activeSubmitter = this.getCurrentUser();
    const newReport: DailyReport = stripUndefined({
      ...reportData,
      projectName: (reportData.projectName || '').trim().slice(0, 200),
      reportDate: (reportData.reportDate || '').trim().slice(0, 20),
      senderId: (auth.currentUser?.uid || reportData.senderId || '').trim().slice(0, 128),
      senderEmail: normalizedSenderEmail,
      senderName: normalizedSenderName,
      senderRole: reportData.senderRole || activeSubmitter?.role || 'site',
      originalSenderName: normalizedSenderName,
      originalSenderEmail: normalizedSenderEmail,
      submittedWorks: sanitizeRows(reportData.submittedWorks),
      receivedWorks: sanitizeRows(reportData.receivedWorks),
      notes: sanitizedNotes,
      adminFeedback: sanitizedFeedback,
      id: reportId,
      attachments: finalAttachments,
      createdAt: now,
      updatedAt: now
    });

    const reportDocRef = doc(db, 'reports', newReport.id);
    const OTHER_SENDER_CONFLICT_MSG = 'يوجد تقرير لهذا المشروع في هذا التاريخ من مستخدم آخر';
    let savedReport: DailyReport = newReport;
    let wasUpdate = false;

    try {
      const txResult = await runTransaction(db, async (tx) => {
        const existingSnap = await tx.get(reportDocRef);
        if (existingSnap.exists()) {
          const existingData = {
            ...(existingSnap.data() as DailyReport),
            id: existingSnap.id
          };
          if (existingData.senderId && existingData.senderId !== newReport.senderId) {
            throw new Error(OTHER_SENDER_CONFLICT_MSG);
          }
          const mergedAttachments =
            finalAttachments.length > 0
              ? [...(existingData.attachments || []), ...finalAttachments].slice(
                  0,
                  MAX_REPORT_ATTACHMENTS
                )
              : existingData.attachments || [];
          const updatePayload = stripUndefined({
            projectId: newReport.projectId,
            projectName: newReport.projectName,
            reportDate: newReport.reportDate,
            submittedWorks: newReport.submittedWorks,
            receivedWorks: newReport.receivedWorks,
            notes: newReport.notes,
            attachments: mergedAttachments,
            status: 'submitted' as const,
            deliveredBy: {},
            seenBy: {},
            updatedAt: now
          });
          tx.update(reportDocRef, updatePayload);
          return {
            wasUpdate: true,
            report: {
              ...existingData,
              ...updatePayload
            } as DailyReport
          };
        }

        tx.set(reportDocRef, stripUndefined(newReport));
        return {
          wasUpdate: false,
          report: newReport
        };
      });
      savedReport = txResult.report;
      wasUpdate = txResult.wasUpdate;
    } catch (error) {
      if (uploadedR2Keys.length > 0) {
        await Promise.allSettled(uploadedR2Keys.map((key) => deleteR2Object(key)));
      }
      if (error instanceof Error && error.message === OTHER_SENDER_CONFLICT_MSG) {
        throw error;
      }
      handleFirestoreError(
        error,
        wasUpdate ? OperationType.UPDATE : OperationType.CREATE,
        `reports/${newReport.id}`
      );
    }

    if (pendingAttachments.length > 0) {
      onProgress?.({
        percent: 100,
        currentFileIndex: pendingAttachments.length,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[pendingAttachments.length - 1].name,
        uploadedChunks: pendingAttachments.length,
        totalChunks: pendingAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'finalizing'
      });
    }

    const updatedReports = [savedReport, ...reports.filter((r) => r.id !== savedReport.id)];
    safeStorage.setJson(STORAGE_KEYS.REPORTS, updatedReports);

    this.clearReportDraft(reportData.projectId);

    this.addNotification({
      title: wasUpdate
        ? `تحديث تقرير يومي: ${savedReport.projectName}`
        : `تقرير يومي جديد: ${savedReport.projectName}`,
      message: `قام ${savedReport.senderName} ${wasUpdate ? 'بتحديث' : 'بتقديم'} تقرير أعمال اليوم (${savedReport.reportDate}) مع ${savedReport.submittedWorks.length} تقديمات و ${savedReport.receivedWorks.length} استلامات.`,
      type: 'report_submitted',
      targetRole: 'admin',
      projectId: savedReport.projectId,
      senderId: savedReport.senderId,
      senderName: savedReport.senderName,
      linkTab: 'reports'
    });

    this.recordActivityLog({
      entityType: 'report',
      action: wasUpdate ? 'report_updated' : 'report_created',
      entityId: savedReport.id,
      entityTitle: `تقرير يومي (${savedReport.reportDate})`,
      projectId: savedReport.projectId,
      projectName: savedReport.projectName,
      summary: wasUpdate
        ? `تم تحديث التقرير اليومي بعدد ${savedReport.submittedWorks.length} تقديمات و${savedReport.receivedWorks.length} استلامات.`
        : `تم تقديم تقرير يومي جديد بعدد ${savedReport.submittedWorks.length} تقديمات و${savedReport.receivedWorks.length} استلامات.`,
      details: savedReport.notes ? `ملاحظات التقرير: ${savedReport.notes}` : undefined
    });

    this.notify();
    return savedReport;
  }

  public async updateDailyReport(
    reportId: string,
    updates: Partial<
      Pick<
        DailyReport,
        | 'projectId'
        | 'projectName'
        | 'reportDate'
        | 'submittedWorks'
        | 'receivedWorks'
        | 'notes'
        | 'attachments'
      >
    >,
    pendingNewAttachments: PreparedReportAttachment[] = [],
    onProgress?: (progress: ReportUploadProgress) => void,
    signal?: AbortSignal
  ): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const reports = this.getReports();
    const idx = reports.findIndex((r) => r.id === reportId);
    if (idx === -1) return false;

    const existing = reports[idx];
    const updatedAt = new Date().toISOString();
    const nextProjectId = updates.projectId ?? existing.projectId;
    const nextProjectName = (updates.projectName ?? existing.projectName).trim().slice(0, 200);
    const nextReportDate = (updates.reportDate ?? existing.reportDate).trim().slice(0, 20);

    const conflictingReport = reports.find(
      (r) => r.id !== reportId && r.projectId === nextProjectId && r.reportDate === nextReportDate
    );
    if (conflictingReport) {
      throw new Error('DAILY_REPORT_ALREADY_EXISTS');
    }

    const baseKeptAttachments = (updates.attachments ?? existing.attachments ?? []).map((att) => {
      const normalizedType =
        typeof att.type === 'string' && att.type.trim().length > 0
          ? att.type.trim().toLowerCase() === 'image/jpg'
            ? 'image/jpeg'
            : att.type.trim()
          : undefined;
      const normalizedR2Key =
        typeof att.r2Key === 'string' && att.r2Key.trim().length > 0 ? att.r2Key.trim() : undefined;
      return stripUndefined({
        id: att.id,
        name: att.name,
        url: att.url,
        size: att.size,
        type: normalizedType,
        chunkCount: att.chunkCount,
        storageMode: att.storageMode,
        r2Key: normalizedR2Key,
        uploadedAt: att.uploadedAt
      });
    });

    if (baseKeptAttachments.length + pendingNewAttachments.length > MAX_REPORT_ATTACHMENTS) {
      throw new Error(`الحد الأقصى للمرفقات في التقرير الواحد هو ${MAX_REPORT_ATTACHMENTS} ملفات.`);
    }

    for (const item of pendingNewAttachments) {
      if (item.size <= 0 || item.size > MAX_REPORT_ATTACHMENT_SIZE_BYTES) {
        throw new Error(`حجم المرفق «${item.name}» يتجاوز الحد الأقصى المسموح (50 ميجابايت).`);
      }
    }

    let uploadedR2Keys: string[] = [];
    let newlyUploadedMeta: ReportAttachment[] = [];

    if (pendingNewAttachments.length > 0) {
      const totalBytes = pendingNewAttachments.reduce((sum, item) => sum + item.size, 0);
      onProgress?.({
        percent: 10,
        currentFileIndex: 1,
        totalFiles: pendingNewAttachments.length,
        currentFileName: pendingNewAttachments[0].name,
        uploadedChunks: 0,
        totalChunks: pendingNewAttachments.length,
        uploadedBytes: 0,
        totalBytes,
        stage: 'uploading'
      });

      const uploadResult = await reportsDomain.uploadReportAttachmentsToR2(
        reportId,
        pendingNewAttachments,
        onProgress,
        signal
      );
      uploadedR2Keys = uploadResult.uploadedKeys;
      newlyUploadedMeta = uploadResult.uploaded.map(({ item, r2Key, contentType }) => ({
        id: item.attachmentId,
        name: item.name,
        url: 'r2://object',
        size: item.size,
        type: contentType || item.type,
        chunkCount: 0,
        storageMode: 'r2',
        r2Key,
        uploadedAt: updatedAt
      }));
    }

    const sanitizeRows = (rows: DailyReport['submittedWorks']) =>
      (Array.isArray(rows) ? rows : []).slice(0, 200).map((item, rIdx) =>
        stripUndefined({
          id: (item.id || `row-${rIdx + 1}`).slice(0, 128),
          rowNumber: rIdx + 1,
          itemDescription: (item.itemDescription || '').trim().slice(0, 1000),
          submittalNumber: (item.submittalNumber || '').trim().slice(0, 120),
          rev: Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0,
          status: item.status
        })
      );

    const nextSubmittedWorks = sanitizeRows(updates.submittedWorks ?? existing.submittedWorks);
    const nextReceivedWorks = sanitizeRows(updates.receivedWorks ?? existing.receivedWorks);
    const nextNotes = (updates.notes !== undefined ? updates.notes : existing.notes || '')
      .trim()
      .slice(0, 4000);
    const nextAttachments = [...baseKeptAttachments, ...newlyUploadedMeta].slice(
      0,
      MAX_REPORT_ATTACHMENTS
    );

    const updatedReport: DailyReport = stripUndefined({
      ...existing,
      projectId: nextProjectId,
      projectName: nextProjectName,
      reportDate: nextReportDate,
      submittedWorks: nextSubmittedWorks,
      receivedWorks: nextReceivedWorks,
      notes: nextNotes || undefined,
      attachments: nextAttachments,
      status: 'submitted',
      deliveredBy: {},
      seenBy: {},
      updatedAt
    });

    const reportRef = doc(db, 'reports', reportId);
    const updatePayload = stripUndefined({
      projectId: nextProjectId,
      projectName: nextProjectName,
      reportDate: nextReportDate,
      submittedWorks: nextSubmittedWorks,
      receivedWorks: nextReceivedWorks,
      notes: nextNotes,
      attachments: nextAttachments,
      status: 'submitted' as const,
      deliveredBy: {},
      seenBy: {},
      updatedAt
    });

    let savedReportId = reportId;
    try {
      await updateDoc(reportRef, updatePayload);
    } catch (error) {
      const errCode = getFirestoreErrorCode(error);
      const errMsg = error instanceof Error ? error.message : String(error);
      if (errCode === 'not-found' || errMsg.includes('No document to update')) {
        const currentUser = this.getCurrentUser();
        const fallbackSenderId = (auth.currentUser?.uid || existing.senderId || currentUser?.id || '').slice(0, 128);
        const fallbackSenderEmail = normalizeEmail(
          existing.senderEmail || currentUser?.email || auth.currentUser?.email
        ).slice(0, 200);
        const fallbackSenderName = (
          existing.senderName ||
          currentUser?.displayName ||
          auth.currentUser?.displayName ||
          'مستخدم'
        )
          .trim()
          .slice(0, 150);

        const canonicalCandidate = `rep-${nextProjectId}-${nextReportDate}`;
        const targetId =
          canonicalCandidate.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(canonicalCandidate)
            ? canonicalCandidate
            : reportId;
        savedReportId = targetId;

        try {
          const sanitizedAdminFeedback =
            typeof existing.adminFeedback === 'string' && existing.adminFeedback.trim()
              ? existing.adminFeedback.trim().slice(0, 2000)
              : undefined;
          await setDoc(
            doc(db, 'reports', targetId),
            stripUndefined({
              id: targetId,
              projectId: nextProjectId,
              projectName: nextProjectName,
              reportDate: nextReportDate,
              senderId: fallbackSenderId,
              senderName: fallbackSenderName,
              senderEmail: fallbackSenderEmail,
              originalSenderName: existing.originalSenderName || fallbackSenderName,
              originalSenderEmail: existing.originalSenderEmail || fallbackSenderEmail,
              submittedWorks: nextSubmittedWorks,
              receivedWorks: nextReceivedWorks,
              notes: nextNotes || undefined,
              attachments: nextAttachments,
              status: 'submitted' as const,
              adminFeedback: sanitizedAdminFeedback,
              deliveredBy: {},
              seenBy: {},
              createdAt: existing.createdAt || updatedAt,
              updatedAt
            })
          );
        } catch (createError) {
          if (uploadedR2Keys.length > 0) {
            await Promise.allSettled(uploadedR2Keys.map((key) => deleteR2Object(key)));
          }
          handleFirestoreError(createError, OperationType.CREATE, `reports/${targetId}`);
        }
      } else {
        if (uploadedR2Keys.length > 0) {
          await Promise.allSettled(uploadedR2Keys.map((key) => deleteR2Object(key)));
        }
        if (errCode === 'permission-denied' && auth.currentUser?.uid) {
          let diagnosticMessage: string | null = null;
          try {
            const uid = auth.currentUser.uid;
            const [liveUserSnap, liveReportSnap] = await Promise.all([
              getDoc(doc(db, 'users', uid)),
              getDoc(reportRef).catch(() => null)
            ]);
            if (!liveUserSnap.exists()) {
              diagnosticMessage =
                'تعذر التحقق من ملف صلاحيات حسابك في قاعدة البيانات. يرجى التواصل مع مدير النظام لإعادة ربط الحساب.';
            } else {
              const liveUser = normalizeUserProfile(
                liveUserSnap.data() as Partial<UserProfile>,
                uid,
                auth.currentUser.email || undefined
              );
              this.upsertLocalUser(liveUser);
              if (this.getCurrentUser()?.id === uid) {
                this.setCurrentUser(liveUser);
                this.notify();
              }

              if (liveUser.status === 'disabled') {
                diagnosticMessage = 'حسابك معطّل حالياً. يرجى التواصل مع مدير النظام.';
              } else if (liveUser.accessMode === 'view') {
                diagnosticMessage =
                  'حسابك مضبوط على وضع «عرض فقط» (VIEW) ولا يسمح بحفظ التعديلات. اطلب من المدير تحويله إلى «معدل» (EDIT).';
              } else if (liveUser.role !== 'admin' && liveUser.canEditDailyReports === false) {
                diagnosticMessage =
                  'صلاحية تعديل التقارير اليومية غير مفعّلة لحسابك حالياً. يمكن للمدير تفعيلها من «إدارة المستخدمين».';
              } else if (liveReportSnap && !liveReportSnap.exists()) {
                diagnosticMessage =
                  'لم يتم العثور على هذا التقرير في قاعدة البيانات (ربما تم حذفه أو تعديل معرفه). يرجى تحديث الصفحة.';
              } else if (liveUser.role !== 'admin') {
                const liveReport = liveReportSnap?.exists()
                  ? (liveReportSnap.data() as Partial<DailyReport>)
                  : existing;
                const userEmail = normalizeEmail(liveUser.email || auth.currentUser.email);
                const isLiveOwner =
                  liveReport.senderId === uid ||
                  (!!userEmail &&
                    (normalizeEmail(liveReport.senderEmail) === userEmail ||
                      normalizeEmail(liveReport.originalSenderEmail) === userEmail));
                const assigned = Array.isArray(liveUser.assignedProjects)
                  ? liveUser.assignedProjects
                  : [];
                const hasExistingProj =
                  liveUser.allProjects === true ||
                  (!!liveReport.projectId && assigned.includes(liveReport.projectId));
                const hasNextProj =
                  liveUser.allProjects === true || assigned.includes(nextProjectId);

                if (!isLiveOwner && (!hasExistingProj || !hasNextProj)) {
                  diagnosticMessage =
                    'حسابك غير مخصص لهذا المشروع حالياً ولا يملك صلاحية تعديل هذا التقرير. يرجى مراجعة المشاريع المخصصة للحساب في «إدارة المستخدمين».';
                } else if (
                  isLiveOwner &&
                  liveReport.projectId &&
                  nextProjectId !== liveReport.projectId &&
                  (!hasExistingProj || !hasNextProj)
                ) {
                  diagnosticMessage =
                    'لا تملك صلاحية نقل التقرير إلى مشروع آخر غير مخصص لحسابك.';
                }
              }
            }
          } catch {
            // Fall through to generic Firestore error handler
          }
          if (diagnosticMessage) {
            throw new Error(diagnosticMessage);
          }
        }
        handleFirestoreError(error, OperationType.UPDATE, `reports/${reportId}`);
      }
    }

    // Delete orphaned R2 objects or legacy Firestore chunks for any attachment removed by the user
    const keptIds = new Set(nextAttachments.map((a) => a.id).filter(Boolean));
    const removedAtts = (existing.attachments || []).filter(
      (a) =>
        (a.storageMode === 'r2' || a.storageMode === 'firestore_chunks') &&
        a.id &&
        !keptIds.has(a.id)
    );
    if (removedAtts.length > 0) {
      Promise.allSettled(
        removedAtts.map((att) =>
          this.deleteReportAttachmentChunks(reportId, att.id!, att.chunkCount, att.r2Key)
        )
      ).catch(() => undefined);
    }

    if (pendingNewAttachments.length > 0) {
      const totalBytes = pendingNewAttachments.reduce((sum, item) => sum + item.size, 0);
      onProgress?.({
        percent: 100,
        currentFileIndex: pendingNewAttachments.length,
        totalFiles: pendingNewAttachments.length,
        currentFileName: pendingNewAttachments[pendingNewAttachments.length - 1].name,
        uploadedChunks: pendingNewAttachments.length,
        totalChunks: pendingNewAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'finalizing'
      });
    }

    const finalUpdatedReport: DailyReport = { ...updatedReport, id: savedReportId };
    reports[idx] = finalUpdatedReport;
    localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(reports));

    const olderReportsMap = this.olderLoadedByCollection.get('reports');
    if (olderReportsMap && (olderReportsMap.has(reportId) || olderReportsMap.has(savedReportId))) {
      if (savedReportId !== reportId) {
        olderReportsMap.delete(reportId);
      }
      olderReportsMap.set(savedReportId, finalUpdatedReport);
    }

    const activeUser = this.getCurrentUser();
    this.addNotification({
      title: `تعديل تقرير يومي: ${updatedReport.projectName}`,
      message: `قام ${activeUser?.displayName || updatedReport.senderName} بتعديل التقرير اليومي (${updatedReport.reportDate}) — ${updatedReport.submittedWorks.length} تقديمات و ${updatedReport.receivedWorks.length} استلامات.`,
      type: 'report_submitted',
      targetRole: 'admin',
      projectId: updatedReport.projectId,
      senderId: activeUser?.id || updatedReport.senderId,
      senderName: activeUser?.displayName || updatedReport.senderName,
      linkTab: 'reports'
    });

    const reportChanges: string[] = [];
    if (existing.reportDate !== updatedReport.reportDate) {
      reportChanges.push(`تاريخ التقرير: ${existing.reportDate} ← ${updatedReport.reportDate}`);
    }
    if (existing.submittedWorks.length !== updatedReport.submittedWorks.length) {
      reportChanges.push(
        `التقديمات: ${existing.submittedWorks.length} ← ${updatedReport.submittedWorks.length}`
      );
    }
    if (existing.receivedWorks.length !== updatedReport.receivedWorks.length) {
      reportChanges.push(
        `الاستلامات: ${existing.receivedWorks.length} ← ${updatedReport.receivedWorks.length}`
      );
    }
    if ((existing.notes || '') !== (updatedReport.notes || '')) {
      reportChanges.push('تم تحديث الملاحظات');
    }
    if ((existing.attachments?.length || 0) !== (updatedReport.attachments?.length || 0)) {
      reportChanges.push(
        `المرفقات: ${existing.attachments?.length || 0} ← ${updatedReport.attachments?.length || 0}`
      );
    }

    this.recordActivityLog({
      entityType: 'report',
      action: 'report_updated',
      entityId: savedReportId,
      entityTitle: `تقرير يومي (${updatedReport.reportDate})`,
      projectId: updatedReport.projectId,
      projectName: updatedReport.projectName,
      summary: `تم تعديل التقرير اليومي (${updatedReport.submittedWorks.length} تقديمات و${updatedReport.receivedWorks.length} استلامات).`,
      details: reportChanges.length > 0 ? reportChanges.join(' | ') : undefined
    });

    this.notify();
    return true;
  }

  public async fetchReportAttachmentUrl(
    reportId: string,
    attachment: ReportAttachment
  ): Promise<string> {
    return reportsDomain.fetchReportAttachmentUrl(reportId, attachment);
  }

  public async updateReportStatus(
    reportId: string,
    status: DailyReport['status'],
    adminFeedback?: string
  ): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const reports = this.getReports();
    const index = reports.findIndex((r) => r.id === reportId);
    if (index === -1) return false;

    const updatedAt = new Date().toISOString();
    const rawFeedback = adminFeedback !== undefined ? adminFeedback : reports[index].adminFeedback;
    const nextFeedback =
      rawFeedback !== undefined ? String(rawFeedback).trim().slice(0, 2000) : undefined;

    try {
      await updateDoc(
        doc(db, 'reports', reportId),
        stripUndefined({
          status,
          adminFeedback: nextFeedback,
          updatedAt
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `reports/${reportId}`);
    }

    const statusArMap: Record<DailyReport['status'], string> = {
      submitted: 'قيد المراجعة',
      reviewed: 'تمت المراجعة والاعتماد',
      needs_revision: 'مطلوب تعديل'
    };
    const prevStatusAr = statusArMap[reports[index].status] || reports[index].status;
    const nextStatusAr = statusArMap[status] || status;

    reports[index] = stripUndefined({
      ...reports[index],
      status,
      adminFeedback: nextFeedback,
      updatedAt
    });
    localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(reports));

    const adminUser = this.getCurrentUser();
    const recipientUserId = this.resolveRecipientUserId(
      reports[index].senderId,
      reports[index].senderEmail
    );
    this.addNotification({
      title: `مراجعة تقرير: ${reports[index].projectName}`,
      message: `تم تحديث حالة التقرير (${reports[index].reportDate}) إلى "${nextStatusAr}"${nextFeedback ? ` مع ملاحظات: ${nextFeedback}` : ''}`,
      type: 'report_reviewed',
      targetRole: 'site',
      targetUserId: recipientUserId,
      projectId: reports[index].projectId,
      senderId: adminUser?.id,
      senderName: adminUser?.displayName,
      linkTab: 'my-submissions'
    });

    if (adminUser?.role === 'admin') {
      void this.markReportAsSeen(reportId, adminUser);
    }

    this.recordActivityLog({
      entityType: 'report',
      action: 'report_reviewed',
      entityId: reports[index].id,
      entityTitle: `تقرير يومي (${reports[index].reportDate})`,
      projectId: reports[index].projectId,
      projectName: reports[index].projectName,
      summary: `تم تحديث حالة مراجعة التقرير من «${prevStatusAr}» إلى «${nextStatusAr}».`,
      details: nextFeedback ? `ملاحظات المسؤول: ${nextFeedback}` : undefined
    });

    this.notify();
    return true;
  }

  public async deleteDailyReport(reportId: string): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    const isAdminUser =
      activeUser?.role === 'admin' ||
      isSuperAdminEmail(auth.currentUser?.email || activeUser?.email);

    if (!isAdminUser) {
      throw new Error('صلاحية حذف التقارير اليومية متاحة لمسؤول النظام (الأدمن) فقط.');
    }

    const reports = this.getReports();
    const targetReport = reports.find((r) => r.id === reportId);
    if (!targetReport) return false;

    // Clean up any R2 objects and legacy Firestore chunks for this report's attachments
    const r2Keys = (targetReport.attachments || [])
      .map((att) => att.r2Key)
      .filter((k): k is string => Boolean(k));
    if (r2Keys.length > 0) {
      await Promise.allSettled(r2Keys.map((key) => deleteR2Object(key)));
    }

    try {
      const chunkedAtts = (targetReport.attachments || []).filter(
        (att) =>
          att.storageMode !== 'r2' &&
          (att.storageMode === 'firestore_chunks' ||
            (Boolean(att.id) && typeof att.chunkCount === 'number' && att.chunkCount > 0))
      );
      if (chunkedAtts.length > 0) {
        const hasDeterministicMetadata = chunkedAtts.every(
          (att) =>
            Boolean(att.id) &&
            typeof att.chunkCount === 'number' &&
            Number.isInteger(att.chunkCount) &&
            att.chunkCount > 0 &&
            att.chunkCount <= 200
        );
        let chunkIds: string[] = [];
        if (hasDeterministicMetadata) {
          for (const att of chunkedAtts) {
            for (let idx = 0; idx < att.chunkCount!; idx++) {
              chunkIds.push(`${att.id}_${idx}`);
            }
          }
        } else {
          const chunksRef = collection(db, 'reports', reportId, 'chunks');
          const chunkSnap = await getDocs(chunksRef);
          chunkIds = chunkSnap.docs.map((d) => d.id);
        }
        if (chunkIds.length > 0) {
          for (let i = 0; i < chunkIds.length; i += 400) {
            const batch = writeBatch(db);
            chunkIds.slice(i, i + 400).forEach((chunkId) => {
              batch.delete(doc(db, 'reports', reportId, 'chunks', chunkId));
            });
            await batch.commit();
          }
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `reports/${reportId}/chunks`);
    }

    // Revoke any cached blob URLs and evict IndexedDB cache for this report's attachments
    (targetReport.attachments || []).forEach((att) => {
      if (att.id) {
        revokePdfBlobUrl(`rep-${reportId}-${att.id}`);
      }
    });
    void deleteCachedAttachmentBlobsByPrefix(`rep-${reportId}-`);

    try {
      await deleteDoc(doc(db, 'reports', reportId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `reports/${reportId}`);
    }

    const remaining = reports.filter((r) => r.id !== reportId);
    localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(remaining));

    this.recordActivityLog({
      entityType: 'report',
      action: 'report_deleted',
      entityId: targetReport.id,
      entityTitle: `تقرير يومي (${targetReport.reportDate})`,
      projectId: targetReport.projectId,
      projectName: targetReport.projectName,
      summary: `تم حذف التقرير اليومي لمشروع ${targetReport.projectName} بتاريخ ${targetReport.reportDate}.`,
      details: `المرسل: ${targetReport.senderName} | التقديمات: ${targetReport.submittedWorks.length} | الاستلامات: ${targetReport.receivedWorks.length}`
    });

    this.notify();
    return true;
  }

  // Local Autosave Draft
  public saveReportDraft(projectId: string, draftData: Partial<DailyReport>) {
    reportsDomain.saveReportDraft(projectId, draftData);
  }

  public getReportDraft(projectId: string): { data: Partial<DailyReport>; savedAt: string } | null {
    return reportsDomain.getReportDraft(projectId);
  }

  public clearReportDraft(projectId: string) {
    reportsDomain.clearReportDraft(projectId);
  }

  // --- Issues ---
  public getIssues(): IssueReport[] {
    return issuesDomain.getIssues();
  }

  public async addIssue(
    issue: Omit<IssueReport, 'id' | 'issueNumber' | 'createdAt' | 'updatedAt' | 'status'>
  ): Promise<IssueReport> {
    return issuesDomain.addIssue(issue, {
      addNotification: (notif) => this.addNotification(notif),
      notify: () => this.notify()
    });
  }

  public async updateIssue(
    issueId: string,
    updates: Partial<Pick<IssueReport, 'status' | 'adminComment' | 'resolvedAt'>>
  ): Promise<boolean> {
    const ok = await issuesDomain.updateIssue(issueId, updates, () => this.notify());
    if (ok) {
      const activeUser = this.getCurrentUser();
      if (activeUser?.role === 'admin') {
        void this.markIssueAsSeen(issueId, activeUser);
      }
    }
    return ok;
  }

  private async markEntityAsSeen<T extends { id: string; seenBy?: Record<string, SeenReceipt> }>(
    collectionName: 'reports' | 'issues' | 'tasks',
    storageKey: string,
    entityId: string,
    expectedRole: UserRole,
    viewer?: UserProfile | null
  ): Promise<boolean> {
    if (!entityId || isFirestoreQuotaExhausted()) return false;
    const activeUser = viewer || this.getCurrentUser();
    const authUid = auth.currentUser?.uid;
    if (!activeUser || !authUid || activeUser.role !== expectedRole) return false;

    const flightKey = `${collectionName}:${entityId}:${authUid}`;
    if (this.seenWriteInFlight.has(flightKey)) return false;

    let list: T[] = [];
    try {
      const raw = localStorage.getItem(storageKey);
      list = raw ? (JSON.parse(raw) as T[]) : [];
    } catch {
      return false;
    }

    const idx = list.findIndex((item) => item.id === entityId);
    if (idx === -1) return false;

    const existingSeenBy = list[idx].seenBy || {};
    if (existingSeenBy[authUid]) return false;
    if (Object.keys(existingSeenBy).length >= 50) return false;

    const receipt: SeenReceipt = {
      userId: authUid,
      userName: (activeUser.displayName || activeUser.email || (expectedRole === 'admin' ? 'مدير النظام' : 'مهندس الموقع'))
        .trim()
        .slice(0, 150),
      role: expectedRole,
      seenAt: new Date().toISOString()
    };

    const previousSeenBy = list[idx].seenBy;
    list[idx] = {
      ...list[idx],
      seenBy: {
        ...existingSeenBy,
        [authUid]: receipt
      }
    };
    localStorage.setItem(storageKey, JSON.stringify(list));
    this.notify();

    this.seenWriteInFlight.add(flightKey);
    try {
      await updateDoc(doc(db, collectionName, entityId), {
        [`seenBy.${authUid}`]: receipt
      });
      return true;
    } catch (error) {
      // Revert optimistic local update silently so opening a card never breaks UX
      try {
        const currentRaw = localStorage.getItem(storageKey);
        const currentList = currentRaw ? (JSON.parse(currentRaw) as T[]) : [];
        const currentIdx = currentList.findIndex((item) => item.id === entityId);
        if (currentIdx !== -1) {
          currentList[currentIdx] = {
            ...currentList[currentIdx],
            seenBy: previousSeenBy
          };
          localStorage.setItem(storageKey, JSON.stringify(currentList));
          this.notify();
        }
      } catch {
        // Ignore cache revert error
      }
      console.warn(`Failed recording seen receipt on ${collectionName}/${entityId}:`, error);
      return false;
    } finally {
      this.seenWriteInFlight.delete(flightKey);
    }
  }

  private async markEntitiesReceiptBatch<
    T extends {
      id: string;
      seenBy?: Record<string, SeenReceipt>;
      deliveredBy?: Record<string, SeenReceipt>;
      updatedAt?: string;
    }
  >(
    collectionName: 'reports' | 'issues' | 'tasks' | 'announcements',
    storageKey: string,
    entityIds: string[],
    fieldName: 'seenBy' | 'deliveredBy',
    expectedRole: UserRole,
    viewer?: UserProfile | null
  ): Promise<number> {
    if (!entityIds.length || isFirestoreQuotaExhausted()) return 0;
    const activeUser = viewer || this.getCurrentUser();
    const authUid = auth.currentUser?.uid;
    if (!activeUser || !authUid || activeUser.role !== expectedRole) return 0;

    let list: T[] = [];
    try {
      const raw = localStorage.getItem(storageKey);
      list = raw ? (JSON.parse(raw) as T[]) : [];
    } catch {
      return 0;
    }

    const indexById = new Map<string, number>();
    list.forEach((item, index) => indexById.set(item.id, index));

    const uniqueIds = Array.from(new Set(entityIds.filter(Boolean)));
    const targets: {
      id: string;
      index: number;
      flightKey: string;
      attemptKey: string;
      previousMap?: Record<string, SeenReceipt>;
    }[] = [];

    for (const id of uniqueIds) {
      const idx = indexById.get(id);
      if (idx === undefined) continue;
      const item = list[idx];
      // Skip delivery write if user has already seen the item
      if (fieldName === 'deliveredBy' && item.seenBy?.[authUid]) continue;
      const existingMap = (item[fieldName] || {}) as Record<string, SeenReceipt>;
      if (existingMap[authUid]) continue;
      if (Object.keys(existingMap).length >= 50) continue;

      const flightKey = `${collectionName}:${fieldName}:${id}:${authUid}`;
      const attemptKey = `${flightKey}:${item.updatedAt || ''}`;
      if (this.seenWriteInFlight.has(flightKey) || this.seenAttemptedSession.has(attemptKey)) {
        continue;
      }
      targets.push({ id, index: idx, flightKey, attemptKey, previousMap: item[fieldName] });
    }

    if (targets.length === 0) return 0;

    const receipt: SeenReceipt = {
      userId: authUid,
      userName: (activeUser.displayName || activeUser.email || (expectedRole === 'admin' ? 'مدير النظام' : 'مهندس الموقع'))
        .trim()
        .slice(0, 150),
      role: expectedRole,
      seenAt: new Date().toISOString()
    };

    for (const target of targets) {
      this.seenWriteInFlight.add(target.flightKey);
      this.seenAttemptedSession.add(target.attemptKey);
      const existingMap = (list[target.index][fieldName] || {}) as Record<string, SeenReceipt>;
      list[target.index] = {
        ...list[target.index],
        [fieldName]: {
          ...existingMap,
          [authUid]: receipt
        }
      };
    }

    localStorage.setItem(storageKey, JSON.stringify(list));
    this.notify();

    const failedTargets: { id: string; previousMap?: Record<string, SeenReceipt> }[] = [];
    let succeeded = 0;
    const CHUNK_SIZE = 6;

    try {
      for (let i = 0; i < targets.length; i += CHUNK_SIZE) {
        if (isFirestoreQuotaExhausted()) {
          failedTargets.push(...targets.slice(i));
          break;
        }
        const chunk = targets.slice(i, i + CHUNK_SIZE);
        const results = await Promise.allSettled(
          chunk.map((target) =>
            updateDoc(doc(db, collectionName, target.id), {
              [`${fieldName}.${authUid}`]: receipt
            })
          )
        );
        results.forEach((res, idx) => {
          if (res.status === 'fulfilled') {
            succeeded += 1;
          } else {
            failedTargets.push(chunk[idx]);
            console.warn(
              `Failed recording ${fieldName} receipt on ${collectionName}/${chunk[idx].id}:`,
              res.reason
            );
          }
        });
      }
    } finally {
      for (const target of targets) {
        this.seenWriteInFlight.delete(target.flightKey);
      }
    }

    if (failedTargets.length > 0) {
      try {
        const currentRaw = localStorage.getItem(storageKey);
        const currentList = currentRaw ? (JSON.parse(currentRaw) as T[]) : [];
        const failedMap = new Map(failedTargets.map((f) => [f.id, f.previousMap]));
        let mutated = false;
        for (let i = 0; i < currentList.length; i += 1) {
          if (failedMap.has(currentList[i].id)) {
            currentList[i] = {
              ...currentList[i],
              [fieldName]: failedMap.get(currentList[i].id)
            };
            mutated = true;
          }
        }
        if (mutated) {
          localStorage.setItem(storageKey, JSON.stringify(currentList));
          this.notify();
        }
      } catch {
        // Ignore cache revert error
      }
    }

    return succeeded;
  }

  public async markReportAsSeen(reportId: string, viewer?: UserProfile | null): Promise<boolean> {
    return this.markEntityAsSeen<DailyReport>('reports', STORAGE_KEYS.REPORTS, reportId, 'admin', viewer);
  }

  public async markReportsAsSeen(reportIds: string[], viewer?: UserProfile | null): Promise<number> {
    return this.markEntitiesReceiptBatch<DailyReport>(
      'reports',
      STORAGE_KEYS.REPORTS,
      reportIds,
      'seenBy',
      'admin',
      viewer
    );
  }

  public async markAdminReportsAsSeenBySite(
    reportIds: string[],
    viewer?: UserProfile | null
  ): Promise<number> {
    return this.markEntitiesReceiptBatch<DailyReport>(
      'reports',
      STORAGE_KEYS.REPORTS,
      reportIds,
      'seenBy',
      'site',
      viewer
    );
  }

  public async markReportsAsDelivered(
    reportIds: string[],
    viewer?: UserProfile | null
  ): Promise<number> {
    return this.markEntitiesReceiptBatch<DailyReport>(
      'reports',
      STORAGE_KEYS.REPORTS,
      reportIds,
      'deliveredBy',
      'site',
      viewer
    );
  }

  public async markIssueAsSeen(issueId: string, viewer?: UserProfile | null): Promise<boolean> {
    return this.markEntityAsSeen<IssueReport>('issues', STORAGE_KEYS.ISSUES, issueId, 'admin', viewer);
  }

  public async markIssuesAsSeen(issueIds: string[], viewer?: UserProfile | null): Promise<number> {
    return this.markEntitiesReceiptBatch<IssueReport>(
      'issues',
      STORAGE_KEYS.ISSUES,
      issueIds,
      'seenBy',
      'admin',
      viewer
    );
  }

  public async markTaskAsSeen(taskId: string, viewer?: UserProfile | null): Promise<boolean> {
    return this.markEntityAsSeen<ProjectTask>('tasks', STORAGE_KEYS.TASKS, taskId, 'site', viewer);
  }

  public async markTasksAsSeen(taskIds: string[], viewer?: UserProfile | null): Promise<number> {
    return this.markEntitiesReceiptBatch<ProjectTask>(
      'tasks',
      STORAGE_KEYS.TASKS,
      taskIds,
      'seenBy',
      'site',
      viewer
    );
  }

  public async markTasksAsDelivered(
    taskIds: string[],
    viewer?: UserProfile | null
  ): Promise<number> {
    return this.markEntitiesReceiptBatch<ProjectTask>(
      'tasks',
      STORAGE_KEYS.TASKS,
      taskIds,
      'deliveredBy',
      'site',
      viewer
    );
  }

  public async markAnnouncementsAsDelivered(
    announcementIds: string[],
    viewer?: UserProfile | null
  ): Promise<number> {
    return this.markEntitiesReceiptBatch<Announcement>(
      'announcements',
      STORAGE_KEYS.ANNOUNCEMENTS,
      announcementIds,
      'deliveredBy',
      'site',
      viewer
    );
  }

  public async markAnnouncementsAsSeen(
    announcementIds: string[],
    viewer?: UserProfile | null
  ): Promise<number> {
    return this.markEntitiesReceiptBatch<Announcement>(
      'announcements',
      STORAGE_KEYS.ANNOUNCEMENTS,
      announcementIds,
      'seenBy',
      'site',
      viewer
    );
  }

  // --- Tasks ---
  private getTasksRaw(): ProjectTask[] {
    return tasksDomain.getTasksRaw();
  }

  public getTasks(): ProjectTask[] {
    return tasksDomain.getTasks();
  }

  public async addTask(
    task: Omit<ProjectTask, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'attachments'>,
    pendingAttachments: PreparedTaskAttachment[] = [],
    onProgress?: (progress: TaskUploadProgress) => void,
    signal?: AbortSignal
  ): Promise<ProjectTask> {
    assertFirestoreWriteAvailable();
    if (pendingAttachments.length > MAX_TASK_ATTACHMENTS) {
      throw new Error(`الحد الأقصى للمرفقات في المهمة الواحدة هو ${MAX_TASK_ATTACHMENTS} ملفات.`);
    }

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const expiresAtMs = nowMs + TASK_ATTACHMENT_RETENTION_MS;
    const expiresAt = new Date(expiresAtMs).toISOString();
    const uploaderId = auth.currentUser?.uid || task.createdBy;
    const taskId = 'task-' + nowMs.toString(36) + '-' + Math.random().toString(36).substring(2, 5);

    for (const item of pendingAttachments) {
      if (item.fileSizeBytes <= 0 || item.fileSizeBytes > MAX_TASK_ATTACHMENT_SIZE_BYTES) {
        throw new Error(`حجم الملف «${item.name}» يتجاوز الحد الأقصى المسموح (50 ميجابايت).`);
      }
    }

    const totalBytes = pendingAttachments.reduce((sum, item) => sum + item.fileSizeBytes, 0);
    let attachmentsMeta: TaskAttachment[] = [];
    let uploadedR2Keys: string[] = [];

    if (pendingAttachments.length > 0) {
      onProgress?.({
        percent: 8,
        currentFileIndex: 1,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[0].name,
        uploadedChunks: 0,
        totalChunks: pendingAttachments.length,
        uploadedBytes: 0,
        totalBytes,
        stage: 'uploading'
      });

      const uploadResult = await tasksDomain.uploadTaskAttachmentsToR2(
        taskId,
        pendingAttachments.map((item) => ({ item, expiresAtMs })),
        onProgress,
        signal
      );
      uploadedR2Keys = uploadResult.uploadedKeys;
      attachmentsMeta = uploadResult.uploaded.map(({ item, r2Key, contentType }) =>
        stripUndefined({
          id: item.attachmentId,
          name: item.name,
          fileFormat: item.fileFormat,
          mimeType: contentType || item.mimeType,
          fileSizeBytes: item.fileSizeBytes,
          chunkCount: 0,
          storageMode: 'r2' as const,
          r2Key,
          pageCount: item.pageCount,
          uploadedBy: uploaderId,
          createdAt: now,
          expiresAt,
          expiresAtMs
        })
      );

      onProgress?.({
        percent: 96,
        currentFileIndex: pendingAttachments.length,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[pendingAttachments.length - 1].name,
        uploadedChunks: pendingAttachments.length,
        totalChunks: pendingAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'metadata'
      });
    }

    const cleanAssignedUserId =
      typeof task.assignedToUserId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(task.assignedToUserId.trim())
        ? task.assignedToUserId.trim()
        : undefined;
    const cleanAssignedUserName =
      cleanAssignedUserId && typeof task.assignedToUserName === 'string' && task.assignedToUserName.trim()
        ? task.assignedToUserName.trim().slice(0, 150)
        : undefined;

    const newTask: ProjectTask = stripUndefined({
      ...task,
      assignedToUserId: cleanAssignedUserId,
      assignedToUserName: cleanAssignedUserName,
      createdBy: uploaderId,
      id: taskId,
      status: 'pending',
      ...(attachmentsMeta.length > 0 ? { attachments: attachmentsMeta } : {}),
      createdAt: now,
      updatedAt: now
    });

    try {
      await setDoc(doc(db, 'tasks', newTask.id), stripUndefined(newTask));
    } catch (error) {
      if (uploadedR2Keys.length > 0) {
        await Promise.allSettled(uploadedR2Keys.map((key) => deleteR2Object(key)));
      }
      handleFirestoreError(error, OperationType.CREATE, `tasks/${newTask.id}`);
    }

    if (pendingAttachments.length > 0) {
      onProgress?.({
        percent: 100,
        currentFileIndex: pendingAttachments.length,
        totalFiles: pendingAttachments.length,
        currentFileName: pendingAttachments[pendingAttachments.length - 1].name,
        uploadedChunks: pendingAttachments.length,
        totalChunks: pendingAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'finalizing'
      });
    }

    const tasks = this.getTasksRaw();
    tasks.unshift(newTask);
    localStorage.setItem(STORAGE_KEYS.TASKS, JSON.stringify(tasks));

    const adminUser = this.getCurrentUser();
    const attachNote =
      attachmentsMeta.length > 0
        ? ` مع ${attachmentsMeta.length} مرفق${attachmentsMeta.length > 1 ? 'ات' : ''}`
        : '';
    const assigneeNote = newTask.assignedToUserName
      ? ` (المكلف: ${newTask.assignedToUserName})`
      : '';
    this.addNotification({
      title:
        newTask.priority === 'urgent'
          ? `مهمة عاجلة: ${newTask.title}`
          : `مهمة جديدة: ${newTask.title}`,
      message: `تم إسناد مهمة ${newTask.priority === 'urgent' ? 'عاجلة ' : 'جديدة '}لمشروع ${newTask.projectName}${assigneeNote}${attachNote}، موعد التسليم: ${newTask.deadline}`,
      type: 'task_assigned',
      priority: newTask.priority,
      targetRole: 'site',
      targetUserId: newTask.assignedToUserId,
      projectId: newTask.projectId,
      senderId: adminUser?.id || newTask.createdBy,
      senderName: adminUser?.displayName,
      linkTab: 'my-tasks'
    });

    this.recordActivityLog({
      entityType: 'task',
      action: 'task_created',
      entityId: newTask.id,
      entityTitle: newTask.title,
      projectId: newTask.projectId,
      projectName: newTask.projectName,
      summary: `تم إنشاء مهمة ${newTask.priority === 'urgent' ? 'عاجلة' : 'جديدة'}${assigneeNote} بموعد تسليم ${newTask.deadline}.`,
      details: newTask.description ? newTask.description : undefined
    });

    this.notify();
    return newTask;
  }

  public async updateTask(
    taskId: string,
    updates: Partial<
      Pick<
        ProjectTask,
        | 'projectId'
        | 'projectName'
        | 'assignedToUserId'
        | 'assignedToUserName'
        | 'title'
        | 'description'
        | 'deadline'
        | 'priority'
        | 'status'
        | 'attachments'
      >
    >,
    pendingNewAttachments: PreparedTaskAttachment[] = [],
    onProgress?: (progress: TaskUploadProgress) => void,
    signal?: AbortSignal
  ): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const tasks = this.getTasksRaw();
    const idx = tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return false;

    const existing = tasks[idx];
    const nowMs = Date.now();
    const updatedAt = new Date(nowMs).toISOString();
    const expiresAtMs = nowMs + TASK_ATTACHMENT_RETENTION_MS;
    const expiresAt = new Date(expiresAtMs).toISOString();

    const nextProjectId = updates.projectId ?? existing.projectId;
    const nextProjectName = (updates.projectName ?? existing.projectName).trim().slice(0, 200);
    const hasAssigneeUpdate = updates.assignedToUserId !== undefined;
    const rawAssignedId = hasAssigneeUpdate
      ? (updates.assignedToUserId || '').trim()
      : (existing.assignedToUserId || '').trim();
    const nextAssignedUserId =
      rawAssignedId && /^[a-zA-Z0-9_-]{1,128}$/.test(rawAssignedId)
        ? rawAssignedId
        : undefined;
    const rawAssignedName = hasAssigneeUpdate
      ? (updates.assignedToUserName || '').trim()
      : (existing.assignedToUserName || '').trim();
    const nextAssignedUserName =
      nextAssignedUserId && rawAssignedName ? rawAssignedName.slice(0, 150) : undefined;
    const nextTitle = (updates.title ?? existing.title).trim().slice(0, 300);
    const nextDescription = (updates.description ?? existing.description).trim().slice(0, 4000);
    const nextDeadline = (updates.deadline ?? existing.deadline).trim().slice(0, 20);
    const nextPriority = updates.priority ?? existing.priority;
    const nextStatus = updates.status ?? existing.status;

    if (!nextTitle) return false;

    const keptAttachments = updates.attachments ?? existing.attachments ?? [];

    if (keptAttachments.length + pendingNewAttachments.length > MAX_TASK_ATTACHMENTS) {
      throw new Error(`الحد الأقصى للمرفقات في المهمة الواحدة هو ${MAX_TASK_ATTACHMENTS} ملفات.`);
    }

    for (const item of pendingNewAttachments) {
      if (item.fileSizeBytes <= 0 || item.fileSizeBytes > MAX_TASK_ATTACHMENT_SIZE_BYTES) {
        throw new Error(`حجم الملف «${item.name}» يتجاوز الحد الأقصى المسموح (50 ميجابايت).`);
      }
    }

    const uploaderId = auth.currentUser?.uid || existing.createdBy;
    let uploadedR2Keys: string[] = [];
    let newlyUploadedMeta: TaskAttachment[] = [];

    if (pendingNewAttachments.length > 0) {
      const totalBytes = pendingNewAttachments.reduce((sum, item) => sum + item.fileSizeBytes, 0);
      onProgress?.({
        percent: 10,
        currentFileIndex: 1,
        totalFiles: pendingNewAttachments.length,
        currentFileName: pendingNewAttachments[0].name,
        uploadedChunks: 0,
        totalChunks: pendingNewAttachments.length,
        uploadedBytes: 0,
        totalBytes,
        stage: 'uploading'
      });

      const uploadResult = await tasksDomain.uploadTaskAttachmentsToR2(
        taskId,
        pendingNewAttachments.map((item) => ({ item, expiresAtMs })),
        onProgress,
        signal
      );
      uploadedR2Keys = uploadResult.uploadedKeys;
      newlyUploadedMeta = uploadResult.uploaded.map(({ item, r2Key, contentType }) =>
        stripUndefined({
          id: item.attachmentId,
          name: item.name,
          fileFormat: item.fileFormat,
          mimeType: contentType || item.mimeType,
          fileSizeBytes: item.fileSizeBytes,
          chunkCount: 0,
          storageMode: 'r2' as const,
          r2Key,
          pageCount: item.pageCount,
          uploadedBy: uploaderId,
          createdAt: updatedAt,
          expiresAt,
          expiresAtMs
        })
      );
    }

    const nextAttachments = [...keptAttachments, ...newlyUploadedMeta].slice(
      0,
      MAX_TASK_ATTACHMENTS
    );

    const updatedTask: ProjectTask = stripUndefined({
      ...existing,
      projectId: nextProjectId,
      projectName: nextProjectName,
      assignedToUserId: nextAssignedUserId,
      assignedToUserName: nextAssignedUserName,
      title: nextTitle,
      description: nextDescription,
      deadline: nextDeadline,
      priority: nextPriority,
      status: nextStatus,
      attachments: nextAttachments,
      updatedAt
    });

    const firestoreTaskPatch: Record<string, unknown> = {
      projectId: nextProjectId,
      projectName: nextProjectName,
      title: nextTitle,
      description: nextDescription,
      deadline: nextDeadline,
      priority: nextPriority,
      status: nextStatus,
      attachments: nextAttachments,
      updatedAt
    };

    if (hasAssigneeUpdate) {
      if (nextAssignedUserId) {
        firestoreTaskPatch.assignedToUserId = nextAssignedUserId;
        firestoreTaskPatch.assignedToUserName = nextAssignedUserName || deleteField();
      } else {
        firestoreTaskPatch.assignedToUserId = deleteField();
        firestoreTaskPatch.assignedToUserName = deleteField();
      }
    }

    try {
      await updateDoc(doc(db, 'tasks', taskId), firestoreTaskPatch);
    } catch (error) {
      if (uploadedR2Keys.length > 0) {
        await Promise.allSettled(uploadedR2Keys.map((key) => deleteR2Object(key)));
      }
      handleFirestoreError(error, OperationType.UPDATE, `tasks/${taskId}`);
    }

    // Delete orphaned R2 objects / legacy chunks for any attachment removed by admin
    const keptIds = new Set(nextAttachments.map((a) => a.id));
    const removedAttachments = (existing.attachments || []).filter((a) => !keptIds.has(a.id));
    if (removedAttachments.length > 0) {
      Promise.allSettled(
        removedAttachments.map((att) =>
          deleteTaskAttachmentChunksFromFirebase(taskId, att.id, att.chunkCount, att.r2Key)
        )
      ).catch(() => undefined);
    }

    if (pendingNewAttachments.length > 0) {
      const totalBytes = pendingNewAttachments.reduce((sum, item) => sum + item.fileSizeBytes, 0);
      onProgress?.({
        percent: 100,
        currentFileIndex: pendingNewAttachments.length,
        totalFiles: pendingNewAttachments.length,
        currentFileName: pendingNewAttachments[pendingNewAttachments.length - 1].name,
        uploadedChunks: pendingNewAttachments.length,
        totalChunks: pendingNewAttachments.length,
        uploadedBytes: totalBytes,
        totalBytes,
        stage: 'finalizing'
      });
    }

    tasks[idx] = updatedTask;
    localStorage.setItem(STORAGE_KEYS.TASKS, JSON.stringify(tasks));

    const adminUser = this.getCurrentUser();
    const assigneeUpdateNote = nextAssignedUserName ? ` (المكلف: ${nextAssignedUserName})` : '';
    this.addNotification({
      title:
        nextPriority === 'urgent'
          ? `تحديث مهمة عاجلة: ${nextTitle}`
          : `تحديث مهمة: ${nextTitle}`,
      message: `قام ${adminUser?.displayName || 'مسؤول النظام'} بتحديث تفاصيل المهمة لمشروع ${nextProjectName}${assigneeUpdateNote} (موعد التسليم: ${nextDeadline}).`,
      type: 'task_assigned',
      priority: nextPriority,
      targetRole: 'site',
      targetUserId: nextAssignedUserId,
      projectId: nextProjectId,
      senderId: adminUser?.id || existing.createdBy,
      senderName: adminUser?.displayName,
      linkTab: 'my-tasks'
    });

    const taskStatusAr: Record<ProjectTask['status'], string> = {
      pending: 'معلقة',
      in_progress: 'قيد التنفيذ',
      done: 'مكتملة'
    };
    const taskDiffs: string[] = [];
    if (existing.status !== nextStatus) {
      taskDiffs.push(`الحالة: ${taskStatusAr[existing.status]} ← ${taskStatusAr[nextStatus]}`);
    }
    if ((existing.assignedToUserId || '') !== (nextAssignedUserId || '')) {
      taskDiffs.push(
        `المكلف: ${existing.assignedToUserName || 'كافة مهندسي المشروع'} ← ${nextAssignedUserName || 'كافة مهندسي المشروع'}`
      );
    }
    if (existing.deadline !== nextDeadline) {
      taskDiffs.push(`موعد التسليم: ${existing.deadline} ← ${nextDeadline}`);
    }
    if (existing.priority !== nextPriority) {
      taskDiffs.push(
        `الأولوية: ${existing.priority === 'urgent' ? 'عاجلة' : 'عادية'} ← ${nextPriority === 'urgent' ? 'عاجلة' : 'عادية'}`
      );
    }
    if (existing.title !== nextTitle) {
      taskDiffs.push(`العنوان: ${existing.title} ← ${nextTitle}`);
    }
    if (existing.description !== nextDescription) {
      taskDiffs.push('تم تحديث الوصف');
    }
    if (pendingNewAttachments.length > 0) {
      taskDiffs.push(`إضافة ${pendingNewAttachments.length} مرفق`);
    }

    this.recordActivityLog({
      entityType: 'task',
      action: 'task_updated',
      entityId: taskId,
      entityTitle: nextTitle,
      projectId: nextProjectId,
      projectName: nextProjectName,
      summary:
        taskDiffs.length > 0
          ? `تم تعديل المهمة (${taskDiffs.slice(0, 2).join('، ')}).`
          : `تم تحديث بيانات المهمة (موعد التسليم: ${nextDeadline}).`,
      details: taskDiffs.length > 0 ? taskDiffs.join(' | ') : undefined
    });

    this.notify();
    return true;
  }

  public async fetchTaskAttachmentUrl(
    taskId: string,
    attachment: TaskAttachment
  ): Promise<string> {
    return tasksDomain.fetchTaskAttachmentUrl(taskId, attachment);
  }

  public async deleteTask(taskId: string): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const tasks = this.getTasksRaw();
    const targetTask = tasks.find((t) => t.id === taskId);
    if (!targetTask) return false;

    await deleteAllTaskChunksFromFirebase(taskId, targetTask.attachments || []);

    try {
      await deleteDoc(doc(db, 'tasks', taskId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `tasks/${taskId}`);
    }

    const remaining = tasks.filter((t) => t.id !== taskId);
    localStorage.setItem(STORAGE_KEYS.TASKS, JSON.stringify(remaining));

    this.recordActivityLog({
      entityType: 'task',
      action: 'task_deleted',
      entityId: targetTask.id,
      entityTitle: targetTask.title,
      projectId: targetTask.projectId,
      projectName: targetTask.projectName,
      summary: `تم حذف المهمة من مشروع ${targetTask.projectName}.`,
      details: `موعد التسليم السابق: ${targetTask.deadline}`
    });

    this.notify();
    return true;
  }

  public async completeTask(
    taskId: string,
    userId: string,
    proofNote: string,
    proofAttachment?: string
  ): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const tasks = this.getTasks();
    const idx = tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return false;

    const now = new Date().toISOString();
    const patch = stripUndefined({
      status: 'done' as const,
      completedBy: userId,
      completedAt: now,
      proofNote,
      proofAttachment,
      updatedAt: now
    });

    try {
      await updateDoc(doc(db, 'tasks', taskId), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `tasks/${taskId}`);
    }

    tasks[idx] = {
      ...tasks[idx],
      ...patch
    };
    localStorage.setItem(STORAGE_KEYS.TASKS, JSON.stringify(tasks));

    const activeUser = this.getCurrentUser();
    this.addNotification({
      title: `تم إنجاز مهمة: ${tasks[idx].title}`,
      message: `أنهى ${activeUser?.displayName || 'مهندس الموقع'} المهمة في مشروع ${tasks[idx].projectName}.`,
      type: 'task_done',
      priority: tasks[idx].priority,
      targetRole: 'admin',
      projectId: tasks[idx].projectId,
      senderId: userId,
      senderName: activeUser?.displayName,
      linkTab: 'tasks'
    });

    this.recordActivityLog({
      entityType: 'task',
      action: 'task_completed',
      entityId: tasks[idx].id,
      entityTitle: tasks[idx].title,
      projectId: tasks[idx].projectId,
      projectName: tasks[idx].projectName,
      summary: `تم إتمام المهمة وتحديث حالتها إلى «مكتملة».`,
      details: proofNote ? `ملاحظة الإنجاز: ${proofNote}` : undefined
    });

    if (activeUser?.role === 'site') {
      void this.markTaskAsSeen(taskId, activeUser);
    }

    this.notify();
    return true;
  }

  // --- Announcements ---
  public getAnnouncements(): Announcement[] {
    const parsed = safeStorage.getJson<Announcement[]>(
      STORAGE_KEYS.ANNOUNCEMENTS,
      this.emptyAnnouncements
    );
    return Array.isArray(parsed) ? parsed : this.emptyAnnouncements;
  }

  public async addAnnouncement(
    ann: Omit<Announcement, 'id' | 'createdAt' | 'readBy'>
  ): Promise<Announcement> {
    assertFirestoreWriteAvailable();
    const items = this.getAnnouncements();
    const newAnn: Announcement = stripUndefined({
      ...ann,
      id: 'ann-' + Date.now().toString(36),
      readBy: [],
      createdAt: new Date().toISOString()
    });

    try {
      await setDoc(doc(db, 'announcements', newAnn.id), stripUndefined(newAnn));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `announcements/${newAnn.id}`);
    }

    items.unshift(newAnn);
    localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(items));

    this.addNotification({
      title: newAnn.isUrgent
        ? `تعميم إداري عاجل: ${newAnn.title}`
        : `تعميم إداري: ${newAnn.title}`,
      message: newAnn.content.slice(0, 90) + '...',
      type: 'announcement',
      priority: newAnn.isUrgent ? 'urgent' : 'normal',
      targetRole: 'all',
      projectId: newAnn.targetProjects.length === 1 ? newAnn.targetProjects[0] : undefined,
      senderId: newAnn.createdBy,
      senderName: newAnn.authorName,
      linkTab: 'announcements'
    });

    this.notify();
    return newAnn;
  }

  public markAnnouncementRead(announcementId: string, userId: string): boolean {
    const items = this.getAnnouncements();
    const idx = items.findIndex((a) => a.id === announcementId);
    if (idx === -1) return false;

    const activeUser = this.getCurrentUser();
    const authUid = auth.currentUser?.uid;
    const shouldWriteSeen =
      Boolean(activeUser && authUid && activeUser.role === 'site' && !items[idx].seenBy?.[authUid]);
    const shouldWriteReadBy = !items[idx].readBy.includes(userId);

    if (shouldWriteReadBy || shouldWriteSeen) {
      const payload: Record<string, unknown> = {};
      if (shouldWriteReadBy) {
        items[idx].readBy = [...items[idx].readBy, userId];
        payload.readBy = arrayUnion(userId);
      }
      if (shouldWriteSeen && authUid && activeUser) {
        const receipt: SeenReceipt = {
          userId: authUid,
          userName: (activeUser.displayName || activeUser.email || 'مهندس الموقع')
            .trim()
            .slice(0, 150),
          role: 'site',
          seenAt: new Date().toISOString()
        };
        items[idx].seenBy = {
          ...(items[idx].seenBy || {}),
          [authUid]: receipt
        };
        payload[`seenBy.${authUid}`] = receipt;
      }

      safeStorage.setJson(STORAGE_KEYS.ANNOUNCEMENTS, items);

      if (!isFirestoreQuotaExhausted() && Object.keys(payload).length > 0) {
        updateDoc(doc(db, 'announcements', announcementId), payload).catch((error) => {
          if (getFirestoreErrorCode(error) === 'resource-exhausted') {
            markFirestoreQuotaExhausted();
          }
        });
      }

      this.notify();
    }
    return true;
  }

  // --- Users Management (Firebase Auth + Firestore) ---
  private getUsersContext(): usersDomain.UsersDomainContext {
    return {
      getCurrentUser: () => this.getCurrentUser(),
      setCurrentUser: (user) => this.setCurrentUser(user),
      getProjects: () => this.getProjects(),
      notify: () => this.notify()
    };
  }

  public getUsers(): UserProfile[] {
    return usersDomain.getUsers();
  }

  public async createUserWithAuth(payload: CreateUserPayload): Promise<UserProfile> {
    return usersDomain.createUserWithAuth(payload, this.getUsersContext());
  }

  public async updateUser(userId: string, updates: Partial<UserProfile>): Promise<boolean> {
    assertFirestoreWriteAvailable();
    const users = this.getUsers();
    const idx = users.findIndex((u) => u.id === userId);
    if (idx === -1) return false;

    const target = users[idx];
    // Protect Super Admin from role downgrade or disablement & keep site deliverables upload enabled for all users
    const sanitizedUpdates = {
      ...updates,
      canAccessSiteDeliverables: true
    };
    if (isSuperAdminEmail(target.email)) {
      sanitizedUpdates.role = 'admin';
      sanitizedUpdates.accessMode = 'edit';
      sanitizedUpdates.status = 'active';
      sanitizedUpdates.allProjects = true;
      sanitizedUpdates.canAccessExecutedWorks = true;
      sanitizedUpdates.canAccessSiteDeliverables = true;
      sanitizedUpdates.canEditDailyReports = true;
      sanitizedUpdates.allowedTabs = undefined;
    }

    const normalizedBefore = normalizeUserProfile(target, userId, target.email);
    const updatedUser: UserProfile = normalizeUserProfile(
      {
        ...target,
        ...sanitizedUpdates,
        updatedAt: new Date().toISOString()
      },
      userId,
      target.email
    );

    // Skip unnecessary Firestore write if no effective field actually changed
    const comparableBefore = { ...normalizedBefore, updatedAt: '' };
    const comparableAfter = { ...updatedUser, updatedAt: '' };
    if (JSON.stringify(comparableBefore) === JSON.stringify(comparableAfter)) {
      return true;
    }

    users[idx] = updatedUser;
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(users));

    try {
      await setDoc(doc(db, 'users', userId), stripUndefined(updatedUser));
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
    }

    const currentUser = this.getCurrentUser();
    if (currentUser && currentUser.id === userId) {
      this.setCurrentUser(updatedUser);
    }

    // Propagate user displayName/email to any historical reports & records that still carry an older value
    if (
      (updates.displayName !== undefined && updatedUser.displayName !== normalizedBefore.displayName) ||
      (updates.email !== undefined && updatedUser.email !== normalizedBefore.email)
    ) {
      await this.propagateUserIdentityToHistoricalRecords({
        userId: updatedUser.id,
        previousEmail: target.email,
        displayName: updatedUser.displayName,
        email: updatedUser.email,
        includeAnnouncements: updatedUser.role === 'admin'
      });
    }

    this.notify();
    return true;
  }

  public async deleteUser(userId: string): Promise<boolean> {
    return usersDomain.deleteUser(userId, this.getUsersContext());
  }

  public async updateMyNotificationPreferences(
    prefs: NotificationPreferences
  ): Promise<boolean> {
    return usersDomain.updateMyNotificationPreferences(prefs, this.getUsersContext());
  }

  public async updateMyProfile(updates: {
    displayName?: string;
    jobTitle?: string;
    phone?: string;
    photoUrl?: string | null;
    email?: string;
  }): Promise<UserProfile | null> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    if (!activeUser) return null;

    const updatedAt = new Date().toISOString();
    const firestorePatch: Record<string, string> = {};
    const nextUserDraft: Partial<UserProfile> = {
      ...activeUser
    };

    if (updates.displayName !== undefined) {
      const cleanName = updates.displayName.trim().slice(0, 150);
      if (cleanName.length === 0) {
        throw new Error('يرجى إدخال الاسم الكامل.');
      }
      if (cleanName !== (activeUser.displayName || '').trim()) {
        firestorePatch.displayName = cleanName;
        nextUserDraft.displayName = cleanName;
      }
    }

    if (updates.jobTitle !== undefined) {
      const cleanJob = updates.jobTitle.trim().slice(0, 150);
      if (cleanJob !== (activeUser.jobTitle || '').trim()) {
        firestorePatch.jobTitle = cleanJob;
        nextUserDraft.jobTitle = cleanJob || undefined;
      }
    }

    if (updates.phone !== undefined) {
      const cleanPhone = updates.phone.trim().slice(0, 40);
      if (cleanPhone !== (activeUser.phone || '').trim()) {
        firestorePatch.phone = cleanPhone;
        nextUserDraft.phone = cleanPhone || undefined;
      }
    }

    if (updates.photoUrl !== undefined) {
      const cleanPhoto =
        updates.photoUrl === null ? '' : updates.photoUrl.trim().slice(0, 350000);
      if (cleanPhoto !== (activeUser.photoUrl || '').trim()) {
        firestorePatch.photoUrl = cleanPhoto;
        nextUserDraft.photoUrl = cleanPhoto || undefined;
      }
    }

    if (updates.email !== undefined) {
      const isAdminActor = activeUser.role === 'admin' || isSuperAdminEmail(activeUser.email);
      if (!isAdminActor) {
        throw new Error('تعديل البريد الإلكتروني متاح لمسؤول النظام فقط.');
      }
      const cleanEmail = normalizeEmail(updates.email);
      if (cleanEmail.length >= 3 && cleanEmail.length <= 200) {
        if (!isSuperAdminEmail(activeUser.email) && isSuperAdminEmail(cleanEmail)) {
          throw new Error('لا يمكن استخدام هذا البريد الإلكتروني.');
        }
        if (cleanEmail !== normalizeEmail(activeUser.email)) {
          firestorePatch.email = cleanEmail;
          nextUserDraft.email = cleanEmail;
        }
      }
    }

    // Avoid writing to `/users/{uid}` when no profile field actually changed
    if (Object.keys(firestorePatch).length === 0) {
      return activeUser;
    }

    firestorePatch.updatedAt = updatedAt;
    nextUserDraft.updatedAt = updatedAt;

    try {
      await updateDoc(doc(db, 'users', activeUser.id), firestorePatch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${activeUser.id}`);
    }

    if (firestorePatch.displayName && firestorePatch.displayName !== activeUser.displayName) {
      await updateCurrentAuthDisplayName(firestorePatch.displayName).catch(() => undefined);
    }

    const updatedUser = normalizeUserProfile(
      nextUserDraft,
      activeUser.id,
      nextUserDraft.email || activeUser.email
    );
    this.upsertLocalUser(updatedUser);
    this.setCurrentUser(updatedUser);

    // Propagate displayName / email to any previous reports & submissions by this user that still carry an older name/email
    if (firestorePatch.displayName !== undefined || firestorePatch.email !== undefined) {
      await this.propagateUserIdentityToHistoricalRecords({
        userId: updatedUser.id,
        previousEmail: activeUser.email,
        displayName: updatedUser.displayName,
        email: updatedUser.email,
        includeAnnouncements: updatedUser.role === 'admin'
      });
    }

    this.notify();
    return updatedUser;
  }

  /**
   * Signs out all other devices/browsers for the currently logged-in user
   * while keeping this device signed in.
   */
  public async signOutOtherDevices(): Promise<{ sessionsRevokedAt: string }> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    if (!activeUser) {
      throw new Error('يرجى تسجيل الدخول أولاً.');
    }

    const sessionNonce = generateSessionNonce();
    const sessionsRevokedAt = new Date().toISOString();
    const previousNonce = getLocalDeviceSessionNonce(activeUser.id);
    const userDocRef = doc(db, 'users', activeUser.id);

    // Save the new nonce synchronously on THIS device BEFORE writing to Firestore
    // so our own real-time onSnapshot listener recognizes this device as authorized.
    setLocalDeviceSessionNonce(activeUser.id, sessionNonce);

    try {
      await updateDoc(userDocRef, {
        sessionNonce,
        sessionsRevokedAt,
        updatedAt: sessionsRevokedAt
      });
    } catch (error) {
      if (
        getFirestoreErrorCode(error) === 'not-found' &&
        isSuperAdminEmail(activeUser.email)
      ) {
        try {
          const fullDoc: UserProfile = stripUndefined({
            ...activeUser,
            sessionNonce,
            sessionsRevokedAt,
            updatedAt: sessionsRevokedAt
          });
          await setDoc(userDocRef, fullDoc);
        } catch (setErr) {
          if (previousNonce) {
            setLocalDeviceSessionNonce(activeUser.id, previousNonce);
          } else {
            clearLocalDeviceSessionNonce(activeUser.id);
          }
          handleFirestoreError(setErr, OperationType.UPDATE, `users/${activeUser.id}`);
        }
      } else {
        if (previousNonce) {
          setLocalDeviceSessionNonce(activeUser.id, previousNonce);
        } else {
          clearLocalDeviceSessionNonce(activeUser.id);
        }
        handleFirestoreError(error, OperationType.UPDATE, `users/${activeUser.id}`);
      }
    }

    const updatedUser = normalizeUserProfile(
      {
        ...activeUser,
        sessionNonce,
        sessionsRevokedAt,
        updatedAt: sessionsRevokedAt
      },
      activeUser.id,
      activeUser.email
    );
    this.upsertLocalUser(updatedUser);
    this.setCurrentUser(updatedUser);
    this.notify();

    return { sessionsRevokedAt };
  }

  /**
   * Synchronizes a user's updated displayName (and email) across all historical
   * Daily Reports, Executed Works, Site Deliverables, Issue Reports, and Announcements
   * owned by that user in Firestore and local caches.
   */
  private getIdentitySyncDayStorageKey(date = new Date()): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `dc_identity_sync_${y}${m}${d}`;
  }

  private loadPersistedAutoSyncKeys(userId: string): Set<string> {
    const todayKey = this.getIdentitySyncDayStorageKey();
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        // Prune older daily identity sync keys
        for (let i = window.localStorage.length - 1; i >= 0; i--) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith('dc_identity_sync_') && k !== todayKey) {
            window.localStorage.removeItem(k);
          }
        }
        const raw = window.localStorage.getItem(todayKey);
        if (!raw) return new Set<string>();
        const parsed = JSON.parse(raw) as Record<string, string[]>;
        const list = parsed && Array.isArray(parsed[userId]) ? parsed[userId] : [];
        return new Set<string>(list);
      }
    } catch {
      // ignore storage errors
    }
    return new Set<string>();
  }

  private savePersistedAutoSyncKeys(userId: string, keys: Set<string>): void {
    const todayKey = this.getIdentitySyncDayStorageKey();
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        let parsed: Record<string, string[]> = {};
        const raw = window.localStorage.getItem(todayKey);
        if (raw) {
          const candidate = JSON.parse(raw);
          if (candidate && typeof candidate === 'object') {
            parsed = candidate as Record<string, string[]>;
          }
        }
        parsed[userId] = Array.from(keys).slice(-200);
        window.localStorage.setItem(todayKey, JSON.stringify(parsed));
      }
    } catch {
      // ignore storage errors
    }
  }

  private async commitIdentityPatchList(
    collectionName: string,
    entries: Array<{ id: string; patch: Record<string, string> }>
  ): Promise<number> {
    if (entries.length === 0 || isFirestoreQuotaExhausted()) return 0;
    let updatedCount = 0;

    for (const chunk of chunkArray(entries, 400)) {
      if (isFirestoreQuotaExhausted()) break;
      try {
        const batch = writeBatch(db);
        chunk.forEach(({ id, patch }) => {
          batch.update(doc(db, collectionName, id), patch);
        });
        await batch.commit();
        updatedCount += chunk.length;
      } catch (error) {
        if (getFirestoreErrorCode(error) === 'resource-exhausted') {
          markFirestoreQuotaExhausted();
          break;
        }
        // Fallback per-document so a single legacy or out-of-scope doc never blocks other updates
        for (const { id, patch } of chunk) {
          if (isFirestoreQuotaExhausted()) break;
          try {
            await updateDoc(doc(db, collectionName, id), patch);
            updatedCount += 1;
          } catch (docError) {
            if (getFirestoreErrorCode(docError) === 'resource-exhausted') {
              markFirestoreQuotaExhausted();
              break;
            }
            // Skip individual doc if not writable under current rules
          }
        }
      }
    }

    return updatedCount;
  }

  private async propagateUserIdentityToHistoricalRecords(params: {
    userId: string;
    previousEmail?: string;
    displayName: string;
    email?: string;
    includeAnnouncements?: boolean;
    maxDocs?: number;
  }): Promise<HistoricalSyncSummary> {
    const { userId, displayName, includeAnnouncements } = params;
    let remainingDocs =
      typeof params.maxDocs === 'number' && Number.isFinite(params.maxDocs)
        ? Math.max(0, Math.floor(params.maxDocs))
        : Number.POSITIVE_INFINITY;
    const prevEmail = normalizeEmail(params.previousEmail);
    const nextEmail = normalizeEmail(params.email);
    const now = new Date().toISOString();

    const summary: HistoricalSyncSummary = {
      totalUpdated: 0,
      reportsUpdated: 0,
      executedWorksUpdated: 0,
      deliverablesUpdated: 0,
      issuesUpdated: 0,
      announcementsUpdated: 0
    };

    const activeActor = this.getCurrentUser();
    const isAdminActor =
      activeActor?.role === 'admin' || isSuperAdminEmail(activeActor?.email || auth.currentUser?.email);

    const isMatchingSender = (
      senderId?: string,
      senderEmail?: string,
      originalSenderEmail?: string
    ) => {
      if (senderId && senderId === userId) return true;
      // Non-admins strictly rely on senderId == uid (matching hardened firestore.rules)
      if (!isAdminActor) return false;
      const clean = normalizeEmail(senderEmail);
      const cleanOrig = normalizeEmail(originalSenderEmail);
      return Boolean(
        (clean && ((prevEmail && clean === prevEmail) || (nextEmail && clean === nextEmail))) ||
          (cleanOrig &&
            ((prevEmail && cleanOrig === prevEmail) || (nextEmail && cleanOrig === nextEmail)))
      );
    };

    // 1. Daily Reports (`reports`) — preserves immutable originalSenderName / originalSenderEmail
    const reports = this.getReports();
    const reportEntries: Array<{ id: string; patch: Record<string, string> }> = [];
    const updatedReports = reports.map((rep) => {
      if (!isMatchingSender(rep.senderId, rep.senderEmail, rep.originalSenderEmail)) return rep;
      const needsName = rep.senderName !== displayName;
      const needsEmail = Boolean(nextEmail && normalizeEmail(rep.senderEmail) !== nextEmail);
      if (!needsName && !needsEmail) return rep;

      const preservedOriginalName = rep.originalSenderName || rep.senderName || displayName;
      const preservedOriginalEmail = rep.originalSenderEmail || rep.senderEmail || nextEmail;

      const patch: Record<string, string> = {
        senderName: displayName,
        identitySyncedAt: now,
        updatedAt: now
      };
      if (!rep.originalSenderName && rep.senderName) {
        patch.originalSenderName = rep.senderName;
      }
      if (!rep.originalSenderEmail && rep.senderEmail) {
        patch.originalSenderEmail = rep.senderEmail;
      }
      if (needsEmail) {
        patch.senderEmail = nextEmail;
      }

      reportEntries.push({ id: rep.id, patch });
      return {
        ...rep,
        senderName: displayName,
        senderEmail: needsEmail ? nextEmail : rep.senderEmail,
        originalSenderName: preservedOriginalName,
        originalSenderEmail: preservedOriginalEmail,
        identitySyncedAt: now,
        updatedAt: now
      };
    });
    if (reportEntries.length > 0 && remainingDocs > 0 && !isFirestoreQuotaExhausted()) {
      const capped = Number.isFinite(remainingDocs)
        ? reportEntries.slice(0, remainingDocs)
        : reportEntries;
      localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(updatedReports));
      summary.reportsUpdated = await this.commitIdentityPatchList('reports', capped);
      summary.totalUpdated += summary.reportsUpdated;
      remainingDocs = Math.max(0, remainingDocs - capped.length);
    }

    if (remainingDocs <= 0 || isFirestoreQuotaExhausted()) return summary;

    // 2. Executed Works (`executedWorks`)
    const executedWorks = this.getExecutedWorks();
    const workEntries: Array<{ id: string; patch: Record<string, string> }> = [];
    const updatedWorks = executedWorks.map((work) => {
      if (work.authorId !== userId || work.authorName === displayName) return work;
      workEntries.push({
        id: work.id,
        patch: { authorName: displayName, updatedAt: now }
      });
      return { ...work, authorName: displayName, updatedAt: now };
    });
    if (workEntries.length > 0 && remainingDocs > 0 && !isFirestoreQuotaExhausted()) {
      const capped = Number.isFinite(remainingDocs)
        ? workEntries.slice(0, remainingDocs)
        : workEntries;
      localStorage.setItem(STORAGE_KEYS.EXECUTED_WORKS, JSON.stringify(updatedWorks));
      summary.executedWorksUpdated = await this.commitIdentityPatchList(
        'executedWorks',
        capped
      );
      summary.totalUpdated += summary.executedWorksUpdated;
      remainingDocs = Math.max(0, remainingDocs - capped.length);
    }

    if (remainingDocs <= 0 || isFirestoreQuotaExhausted()) return summary;

    // 3. Site Deliverables (`siteDeliverables`)
    const deliverables = this.getSiteDeliverables();
    const deliverableEntries: Array<{ id: string; patch: Record<string, string> }> = [];
    const updatedDeliverables = deliverables.map((del) => {
      if (!isMatchingSender(del.senderId, del.senderEmail)) return del;
      const needsName = del.senderName !== displayName;
      const needsEmail = Boolean(nextEmail && normalizeEmail(del.senderEmail) !== nextEmail);
      if (!needsName && !needsEmail) return del;

      const patch: Record<string, string> = {
        senderName: displayName,
        updatedAt: now
      };
      if (needsEmail) {
        patch.senderEmail = nextEmail;
      }
      deliverableEntries.push({ id: del.id, patch });
      return {
        ...del,
        senderName: displayName,
        senderEmail: needsEmail ? nextEmail : del.senderEmail,
        updatedAt: now
      };
    });
    if (deliverableEntries.length > 0 && remainingDocs > 0 && !isFirestoreQuotaExhausted()) {
      const capped = Number.isFinite(remainingDocs)
        ? deliverableEntries.slice(0, remainingDocs)
        : deliverableEntries;
      localStorage.setItem(STORAGE_KEYS.SITE_DELIVERABLES, JSON.stringify(updatedDeliverables));
      summary.deliverablesUpdated = await this.commitIdentityPatchList(
        'siteDeliverables',
        capped
      );
      summary.totalUpdated += summary.deliverablesUpdated;
      remainingDocs = Math.max(0, remainingDocs - capped.length);
    }

    if (remainingDocs <= 0 || isFirestoreQuotaExhausted()) return summary;

    // 4. Issue Reports (`issues`)
    const issues = this.getIssues();
    const issueEntries: Array<{ id: string; patch: Record<string, string> }> = [];
    const updatedIssues = issues.map((issue) => {
      if (issue.authorId !== userId || issue.authorName === displayName) return issue;
      issueEntries.push({
        id: issue.id,
        patch: { authorName: displayName, updatedAt: now }
      });
      return { ...issue, authorName: displayName, updatedAt: now };
    });
    if (issueEntries.length > 0 && remainingDocs > 0 && !isFirestoreQuotaExhausted()) {
      const capped = Number.isFinite(remainingDocs)
        ? issueEntries.slice(0, remainingDocs)
        : issueEntries;
      localStorage.setItem(STORAGE_KEYS.ISSUES, JSON.stringify(updatedIssues));
      summary.issuesUpdated = await this.commitIdentityPatchList('issues', capped);
      summary.totalUpdated += summary.issuesUpdated;
      remainingDocs = Math.max(0, remainingDocs - capped.length);
    }

    if (remainingDocs <= 0 || isFirestoreQuotaExhausted()) return summary;

    // 5. Announcements (`announcements`) — Admin only
    if (includeAnnouncements) {
      const announcements = this.getAnnouncements();
      const annEntries: Array<{ id: string; patch: Record<string, string> }> = [];
      const updatedAnnouncements = announcements.map((ann) => {
        if (ann.createdBy !== userId || ann.authorName === displayName) return ann;
        annEntries.push({
          id: ann.id,
          patch: { authorName: displayName }
        });
        return { ...ann, authorName: displayName };
      });
      if (annEntries.length > 0 && remainingDocs > 0 && !isFirestoreQuotaExhausted()) {
        const capped = Number.isFinite(remainingDocs)
          ? annEntries.slice(0, remainingDocs)
          : annEntries;
        localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(updatedAnnouncements));
        summary.announcementsUpdated = await this.commitIdentityPatchList(
          'announcements',
          capped
        );
        summary.totalUpdated += summary.announcementsUpdated;
      }
    }

    return summary;
  }

  /**
   * Debounced background scheduler that silently syncs any historical reports or submissions
   * whose stored sender/author metadata lags behind the user's current profile.
   */
  private scheduleAutoIdentitySync() {
    if (this.autoIdentitySyncTimer !== null) {
      clearTimeout(this.autoIdentitySyncTimer);
    }
    this.autoIdentitySyncTimer = setTimeout(() => {
      this.autoIdentitySyncTimer = null;
      void this.runSilentAutoIdentitySync();
    }, 300);
  }

  private async runSilentAutoIdentitySync() {
    if (this.autoIdentitySyncRunning || isFirestoreQuotaExhausted()) return;
    const activeUser = this.getCurrentUser();
    if (!activeUser || !canUserEdit(activeUser)) return;

    const MAX_DOCS_PER_RUN = 50;
    let remainingDocBudget = MAX_DOCS_PER_RUN;

    const persistedKeys = this.loadPersistedAutoSyncKeys(activeUser.id);
    persistedKeys.forEach((k) => this.attemptedAutoSyncKeys.add(k));
    let keysDirty = false;

    this.autoIdentitySyncRunning = true;
    try {
      const isAdmin = activeUser.role === 'admin' || isSuperAdminEmail(activeUser.email);
      const targetUsers: UserProfile[] = isAdmin
        ? Array.from(
            new Map<string, UserProfile>([
              ...this.getUsers().map((u) => [u.id, u] as const),
              [activeUser.id, activeUser]
            ]).values()
          )
        : [activeUser];

      const reports = this.getReports();
      const executedWorks = this.getExecutedWorks();
      const deliverables = this.getSiteDeliverables();
      const issues = this.getIssues();
      const announcements = isAdmin ? this.getAnnouncements() : [];

      let anyUpdated = false;

      for (const user of targetUsers) {
        if (remainingDocBudget <= 0 || isFirestoreQuotaExhausted()) break;

        const displayName = (user.displayName || '').trim().slice(0, 150);
        const email = normalizeEmail(user.email).slice(0, 200);
        if (!displayName) continue;

        const staleIds: string[] = [];

        for (const rep of reports) {
          const matches = isAdmin
            ? rep.senderId === user.id ||
              (email && normalizeEmail(rep.senderEmail) === email) ||
              (email && normalizeEmail(rep.originalSenderEmail) === email)
            : rep.senderId === user.id;
          if (!matches) continue;
          const needsName = rep.senderName !== displayName;
          const needsEmail = Boolean(email && normalizeEmail(rep.senderEmail) !== email);
          if (needsName || needsEmail) {
            staleIds.push(`r:${rep.id}`);
          }
        }

        for (const work of executedWorks) {
          if (work.authorId === user.id && work.authorName !== displayName) {
            staleIds.push(`w:${work.id}`);
          }
        }

        for (const del of deliverables) {
          const matches =
            del.senderId === user.id || (email && normalizeEmail(del.senderEmail) === email);
          if (!matches) continue;
          const needsName = del.senderName !== displayName;
          const needsEmail = Boolean(email && normalizeEmail(del.senderEmail) !== email);
          if (needsName || needsEmail) {
            staleIds.push(`d:${del.id}`);
          }
        }

        for (const issue of issues) {
          if (issue.authorId === user.id && issue.authorName !== displayName) {
            staleIds.push(`i:${issue.id}`);
          }
        }

        if (isAdmin && user.role === 'admin') {
          for (const ann of announcements) {
            if (ann.createdBy === user.id && ann.authorName !== displayName) {
              staleIds.push(`a:${ann.id}`);
            }
          }
        }

        if (staleIds.length === 0) continue;

        const attemptKey = `${user.id}|${displayName}|${email}|${staleIds.sort().join(',')}`;
        if (this.attemptedAutoSyncKeys.has(attemptKey)) continue;
        this.attemptedAutoSyncKeys.add(attemptKey);
        keysDirty = true;

        const docsToAttempt = Math.min(remainingDocBudget, staleIds.length);
        const summary = await this.propagateUserIdentityToHistoricalRecords({
          userId: user.id,
          previousEmail: email,
          displayName,
          email,
          includeAnnouncements: isAdmin && user.role === 'admin',
          maxDocs: remainingDocBudget
        });
        remainingDocBudget = Math.max(0, remainingDocBudget - docsToAttempt);
        if (summary.totalUpdated > 0) {
          anyUpdated = true;
        }
        if (isFirestoreQuotaExhausted()) {
          break;
        }
      }

      if (keysDirty) {
        this.savePersistedAutoSyncKeys(activeUser.id, this.attemptedAutoSyncKeys);
      }

      if (anyUpdated) {
        this.notify();
      }
    } catch {
      // Auto-sync is strictly silent and non-blocking
    } finally {
      this.autoIdentitySyncRunning = false;
    }
  }

  /**
   * Explicitly re-syncs all historical reports & submissions owned by the currently signed-in user
   * with their latest displayName and email, while preserving immutable original author metadata.
   */
  public async resyncMyHistoricalRecords(): Promise<HistoricalSyncSummary> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    if (!activeUser) {
      return {
        totalUpdated: 0,
        reportsUpdated: 0,
        executedWorksUpdated: 0,
        deliverablesUpdated: 0,
        issuesUpdated: 0,
        announcementsUpdated: 0
      };
    }

    const summary = await this.propagateUserIdentityToHistoricalRecords({
      userId: activeUser.id,
      previousEmail: activeUser.email,
      displayName: activeUser.displayName,
      email: activeUser.email,
      includeAnnouncements: activeUser.role === 'admin'
    });
    this.notify();
    return summary;
  }

  /**
   * Allows an Admin to explicitly re-sync all historical records for a specific user profile.
   */
  public async resyncUserHistoricalRecordsByAdmin(userId: string): Promise<HistoricalSyncSummary> {
    assertFirestoreWriteAvailable();
    const targetUser = this.getUsers().find((u) => u.id === userId);
    if (!targetUser) {
      return {
        totalUpdated: 0,
        reportsUpdated: 0,
        executedWorksUpdated: 0,
        deliverablesUpdated: 0,
        issuesUpdated: 0,
        announcementsUpdated: 0
      };
    }

    const summary = await this.propagateUserIdentityToHistoricalRecords({
      userId: targetUser.id,
      previousEmail: targetUser.email,
      displayName: targetUser.displayName,
      email: targetUser.email,
      includeAnnouncements: targetUser.role === 'admin'
    });
    this.notify();
    return summary;
  }

  /**
   * Allows an Admin (or report owner) to re-sync a single historical report's sender metadata
   * against the author's latest UserProfile while preserving originalSenderName / originalSenderEmail.
   */
  public async resyncSingleReportIdentity(reportId: string): Promise<DailyReport | null> {
    assertFirestoreWriteAvailable();
    const reports = this.getReports();
    const idx = reports.findIndex((r) => r.id === reportId);
    if (idx === -1) return null;

    const report = reports[idx];
    const users = this.getUsers();
    const activeUser = this.getCurrentUser();
    const isAdminActor =
      activeUser?.role === 'admin' || isSuperAdminEmail(activeUser?.email || auth.currentUser?.email);
    const matchedUser =
      users.find((u) => u.id === report.senderId) ||
      (isAdminActor
        ? users.find((u) => normalizeEmail(u.email) === normalizeEmail(report.senderEmail))
        : undefined) ||
      (activeUser && activeUser.id === report.senderId ? activeUser : undefined);

    if (!matchedUser) return report;

    const nextName = matchedUser.displayName.trim().slice(0, 150);
    const nextEmail = normalizeEmail(matchedUser.email).slice(0, 200);
    const needsName = report.senderName !== nextName;
    const needsEmail = Boolean(nextEmail && normalizeEmail(report.senderEmail) !== nextEmail);
    if (!needsName && !needsEmail) return report;

    const now = new Date().toISOString();
    const preservedOriginalName = report.originalSenderName || report.senderName || nextName;
    const preservedOriginalEmail = report.originalSenderEmail || report.senderEmail || nextEmail;

    const patch: Record<string, string> = {
      senderName: nextName,
      identitySyncedAt: now,
      updatedAt: now
    };
    if (!report.originalSenderName && report.senderName) {
      patch.originalSenderName = report.senderName;
    }
    if (!report.originalSenderEmail && report.senderEmail) {
      patch.originalSenderEmail = report.senderEmail;
    }
    if (needsEmail) {
      patch.senderEmail = nextEmail;
    }

    try {
      await updateDoc(doc(db, 'reports', report.id), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `reports/${report.id}`);
    }

    const updatedReport: DailyReport = {
      ...report,
      senderName: nextName,
      senderEmail: needsEmail ? nextEmail : report.senderEmail,
      originalSenderName: preservedOriginalName,
      originalSenderEmail: preservedOriginalEmail,
      identitySyncedAt: now,
      updatedAt: now
    };

    const nextReports = [...reports];
    nextReports[idx] = updatedReport;
    localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(nextReports));
    this.notify();
    return updatedReport;
  }

  // --- In-App Notifications ---
  private getNotificationsContext(): notificationsDomain.NotificationsDomainContext {
    return {
      getCurrentUser: () => this.getCurrentUser(),
      getUsers: () => this.getUsers(),
      getProjects: () => this.getProjects(),
      getReports: () => this.getReports(),
      getCutoffHour: () => this.getCutoffHour(),
      seenNotificationIds: this.seenNotificationIds,
      notify: () => this.notify()
    };
  }

  public getNotifications(user?: UserProfile | null): AppNotification[] {
    return notificationsDomain.getNotifications(this.getNotificationsContext(), user);
  }

  public addNotification(
    notif: Omit<AppNotification, 'id' | 'isRead' | 'createdAt' | 'readBy'>
  ) {
    notificationsDomain.addNotification(notif, this.getNotificationsContext());
  }

  public markNotificationAsRead(id: string) {
    notificationsDomain.markNotificationAsRead(id, this.getNotificationsContext());
  }

  public markAllNotificationsAsRead() {
    notificationsDomain.markAllNotificationsAsRead(this.getNotificationsContext());
  }

  // --- Personal Daily Notes & Tasks (Strictly Private Per User) ---
  public getPersonalNotes(userId?: string): PersonalNote[] {
    const activeUid = userId || this.getCurrentUser()?.id;
    if (!activeUid) return this.emptyPersonalNotes;
    const key = `${safeStorage.getVersion(STORAGE_KEYS.PERSONAL_NOTES)}|${activeUid}`;
    if (this.cachedPersonalNotesKey === key) {
      return this.cachedPersonalNotesResult;
    }
    const parsed = safeStorage.getJson<PersonalNote[]>(
      STORAGE_KEYS.PERSONAL_NOTES,
      this.emptyPersonalNotes
    );
    const filtered = Array.isArray(parsed)
      ? parsed.filter((n) => n.userId === activeUid)
      : this.emptyPersonalNotes;
    this.cachedPersonalNotesKey = key;
    this.cachedPersonalNotesResult = filtered;
    return filtered;
  }

  public async addPersonalNote(
    text: string,
    noteDate: string,
    isStarred = false,
    reminder?: { date?: string; time?: string }
  ): Promise<PersonalNote | null> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    const uid = auth.currentUser?.uid || activeUser?.id;
    const cleanText = text.trim().slice(0, 500);
    if (!uid || !cleanText) return null;

    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(noteDate) ? noteDate : getTodayDateStr();
    const validReminderDate =
      reminder?.date && /^\d{4}-\d{2}-\d{2}$/.test(reminder.date) ? reminder.date : undefined;
    const validReminderTime =
      validReminderDate && reminder?.time && /^\d{2}:\d{2}$/.test(reminder.time)
        ? reminder.time
        : undefined;
    const now = new Date().toISOString();
    const id = `pn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    const note: PersonalNote = stripUndefined({
      id,
      userId: uid,
      noteDate: validDate,
      text: cleanText,
      isCompleted: false,
      isStarred: Boolean(isStarred),
      reminderDate: validReminderDate,
      reminderTime: validReminderTime,
      reminderDismissed: validReminderDate ? false : undefined,
      createdAt: now,
      updatedAt: now
    });

    const notes = this.getPersonalNotes(uid);
    notes.unshift(note);
    localStorage.setItem(STORAGE_KEYS.PERSONAL_NOTES, JSON.stringify(notes));
    this.notify();

    try {
      await setDoc(doc(db, 'users', uid, 'personalNotes', id), note);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}/personalNotes/${id}`);
    }

    return note;
  }

  public async togglePersonalNote(noteId: string): Promise<void> {
    assertFirestoreWriteAvailable();
    const uid = auth.currentUser?.uid || this.getCurrentUser()?.id;
    if (!uid) return;

    const notes = this.getPersonalNotes(uid);
    const idx = notes.findIndex((n) => n.id === noteId);
    if (idx === -1) return;

    const now = new Date().toISOString();
    const nextCompleted = !notes[idx].isCompleted;
    const nextCompletedAt = nextCompleted ? now : '';

    notes[idx] = {
      ...notes[idx],
      isCompleted: nextCompleted,
      completedAt: nextCompletedAt,
      updatedAt: now
    };
    localStorage.setItem(STORAGE_KEYS.PERSONAL_NOTES, JSON.stringify(notes));
    this.notify();

    try {
      await updateDoc(doc(db, 'users', uid, 'personalNotes', noteId), {
        isCompleted: nextCompleted,
        completedAt: nextCompletedAt,
        updatedAt: now
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/personalNotes/${noteId}`);
    }
  }

  public async togglePersonalNoteStar(noteId: string): Promise<void> {
    assertFirestoreWriteAvailable();
    const uid = auth.currentUser?.uid || this.getCurrentUser()?.id;
    if (!uid) return;

    const notes = this.getPersonalNotes(uid);
    const idx = notes.findIndex((n) => n.id === noteId);
    if (idx === -1) return;

    const now = new Date().toISOString();
    const nextStarred = !notes[idx].isStarred;
    notes[idx] = {
      ...notes[idx],
      isStarred: nextStarred,
      updatedAt: now
    };
    localStorage.setItem(STORAGE_KEYS.PERSONAL_NOTES, JSON.stringify(notes));
    this.notify();

    try {
      await updateDoc(doc(db, 'users', uid, 'personalNotes', noteId), {
        isStarred: nextStarred,
        updatedAt: now
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/personalNotes/${noteId}`);
    }
  }

  public async updatePersonalNoteText(noteId: string, newText: string): Promise<void> {
    assertFirestoreWriteAvailable();
    const uid = auth.currentUser?.uid || this.getCurrentUser()?.id;
    const cleanText = newText.trim().slice(0, 500);
    if (!uid || !cleanText) return;

    const notes = this.getPersonalNotes(uid);
    const idx = notes.findIndex((n) => n.id === noteId);
    if (idx === -1) return;

    const now = new Date().toISOString();
    notes[idx] = {
      ...notes[idx],
      text: cleanText,
      updatedAt: now
    };
    localStorage.setItem(STORAGE_KEYS.PERSONAL_NOTES, JSON.stringify(notes));
    this.notify();

    try {
      await updateDoc(doc(db, 'users', uid, 'personalNotes', noteId), {
        text: cleanText,
        updatedAt: now
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/personalNotes/${noteId}`);
    }
  }

  public async setPersonalNoteReminder(
    noteId: string,
    reminderDate: string,
    reminderTime = ''
  ): Promise<void> {
    assertFirestoreWriteAvailable();
    const uid = auth.currentUser?.uid || this.getCurrentUser()?.id;
    if (!uid) return;

    const notes = this.getPersonalNotes(uid);
    const idx = notes.findIndex((n) => n.id === noteId);
    if (idx === -1) return;

    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(reminderDate) ? reminderDate : '';
    const cleanTime = cleanDate && /^\d{2}:\d{2}$/.test(reminderTime) ? reminderTime : '';
    const now = new Date().toISOString();

    notes[idx] = {
      ...notes[idx],
      reminderDate: cleanDate,
      reminderTime: cleanTime,
      reminderDismissed: false,
      updatedAt: now
    };
    localStorage.setItem(STORAGE_KEYS.PERSONAL_NOTES, JSON.stringify(notes));
    this.notify();

    try {
      await updateDoc(doc(db, 'users', uid, 'personalNotes', noteId), {
        reminderDate: cleanDate,
        reminderTime: cleanTime,
        reminderDismissed: false,
        updatedAt: now
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/personalNotes/${noteId}`);
    }
  }

  public async dismissPersonalNoteReminder(noteId: string): Promise<void> {
    assertFirestoreWriteAvailable();
    const uid = auth.currentUser?.uid || this.getCurrentUser()?.id;
    if (!uid) return;

    const notes = this.getPersonalNotes(uid);
    const idx = notes.findIndex((n) => n.id === noteId);
    if (idx === -1) return;

    const now = new Date().toISOString();
    notes[idx] = {
      ...notes[idx],
      reminderDismissed: true,
      updatedAt: now
    };
    localStorage.setItem(STORAGE_KEYS.PERSONAL_NOTES, JSON.stringify(notes));
    this.notify();

    try {
      await updateDoc(doc(db, 'users', uid, 'personalNotes', noteId), {
        reminderDismissed: true,
        updatedAt: now
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/personalNotes/${noteId}`);
    }
  }

  public async carryOverPersonalNotes(noteIds: string[], targetDate: string): Promise<number> {
    assertFirestoreWriteAvailable();
    const uid = auth.currentUser?.uid || this.getCurrentUser()?.id;
    if (!uid || noteIds.length === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return 0;

    const idSet = new Set(noteIds);
    const notes = this.getPersonalNotes(uid);
    const now = new Date().toISOString();
    const updates: Array<{ id: string; carriedOverFrom: string }> = [];

    const nextNotes = notes.map((n) => {
      if (!idSet.has(n.id) || n.noteDate === targetDate) return n;
      const originDate = n.carriedOverFrom || n.noteDate;
      updates.push({ id: n.id, carriedOverFrom: originDate });
      return {
        ...n,
        noteDate: targetDate,
        isCompleted: false,
        completedAt: '',
        carriedOverFrom: originDate,
        updatedAt: now
      };
    });

    if (updates.length === 0) return 0;

    localStorage.setItem(STORAGE_KEYS.PERSONAL_NOTES, JSON.stringify(nextNotes));
    this.notify();

    await Promise.all(
      updates.map(async (item) => {
        try {
          await updateDoc(doc(db, 'users', uid, 'personalNotes', item.id), {
            noteDate: targetDate,
            isCompleted: false,
            completedAt: '',
            carriedOverFrom: item.carriedOverFrom,
            updatedAt: now
          });
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `users/${uid}/personalNotes/${item.id}`
          );
        }
      })
    );

    return updates.length;
  }

  public async deletePersonalNotes(noteIds: string[]): Promise<number> {
    assertFirestoreWriteAvailable();
    const uid = auth.currentUser?.uid || this.getCurrentUser()?.id;
    if (!uid || noteIds.length === 0) return 0;

    const idSet = new Set(noteIds);
    const notes = this.getPersonalNotes(uid);
    const toDelete = notes.filter((n) => idSet.has(n.id));
    if (toDelete.length === 0) return 0;

    const remaining = notes.filter((n) => !idSet.has(n.id));
    localStorage.setItem(STORAGE_KEYS.PERSONAL_NOTES, JSON.stringify(remaining));
    this.notify();

    await Promise.all(
      toDelete.map(async (item) => {
        try {
          await deleteDoc(doc(db, 'users', uid, 'personalNotes', item.id));
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.DELETE,
            `users/${uid}/personalNotes/${item.id}`
          );
        }
      })
    );

    return toDelete.length;
  }

  // --- Personal Expenses (مصاريفي) ---
  public getPersonalExpenses(user?: UserProfile | null): PersonalExpense[] {
    const active = user ?? this.getCurrentUser();
    if (!active) return this.emptyPersonalExpenses;
    const all = expensesDomain.getPersonalExpenses();
    if (active.role === 'admin' || isSuperAdminEmail(active.email)) {
      return all;
    }
    const key = `${safeStorage.getVersion(STORAGE_KEYS.PERSONAL_EXPENSES)}|${active.id}`;
    if (this.cachedPersonalExpensesKey === key) {
      return this.cachedPersonalExpensesResult;
    }
    const filtered = all.filter((e) => e.userId === active.id);
    this.cachedPersonalExpensesKey = key;
    this.cachedPersonalExpensesResult = filtered;
    return filtered;
  }

  public async addPersonalExpense(
    payload: {
      expenseDate: string;
      description: string;
      amount: number;
      receiptFile?: PreparedReportAttachment | null;
    },
    onProgress?: (percent: number, meta?: R2UploadProgressMeta) => void,
    signal?: AbortSignal
  ): Promise<PersonalExpense> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    const uid = auth.currentUser?.uid || activeUser?.id;
    if (!activeUser || !uid) {
      throw new Error('يرجى تسجيل الدخول أولاً.');
    }
    if (!canUserEdit(activeUser)) {
      throw new Error('حسابك في وضع القراءة فقط (VIEW) ولا يسمح بإضافة مصاريف.');
    }

    const cleanDescription = payload.description.trim().slice(0, 300);
    if (!cleanDescription) {
      throw new Error('يرجى كتابة بيان المصروف.');
    }
    const cleanAmount = Math.round(Number(payload.amount) * 100) / 100;
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || cleanAmount > 10000000) {
      throw new Error('يرجى إدخال مبلغ صحيح أكبر من صفر.');
    }
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(payload.expenseDate)
      ? payload.expenseDate
      : getTodayDateStr();

    const now = new Date().toISOString();
    const id = `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    let receiptMeta: ReportAttachment | undefined;
    let uploadedReceiptKey: string | undefined;

    if (payload.receiptFile) {
      if (
        payload.receiptFile.size <= 0 ||
        payload.receiptFile.size > MAX_REPORT_ATTACHMENT_SIZE_BYTES
      ) {
        throw new Error('حجم ملف الفاتورة يتجاوز الحد المسموح به (50 ميجابايت).');
      }
      onProgress?.(5, {
        loadedBytes: 0,
        totalBytes: payload.receiptFile.size,
        percent: 5
      });
      const uploaded = await expensesDomain.uploadExpenseReceiptToR2(
        id,
        payload.receiptFile,
        onProgress,
        signal
      );
      uploadedReceiptKey = uploaded.r2Key;
      receiptMeta = {
        id: payload.receiptFile.attachmentId,
        name: payload.receiptFile.name.slice(0, 260),
        url: '',
        size: payload.receiptFile.size,
        type: uploaded.contentType || payload.receiptFile.type,
        chunkCount: 0,
        storageMode: 'r2',
        r2Key: uploaded.r2Key,
        uploadedAt: now
      };
    }

    const expense: PersonalExpense = stripUndefined({
      id,
      userId: uid,
      userName: (activeUser.displayName || activeUser.email || 'مستخدم').trim().slice(0, 150),
      expenseDate: validDate,
      description: cleanDescription,
      amount: cleanAmount,
      receipt: receiptMeta,
      reviewStatus: 'pending',
      isSettled: false,
      createdAt: now,
      updatedAt: now
    });

    try {
      await setDoc(doc(db, 'expenses', id), expense);
    } catch (error) {
      if (uploadedReceiptKey) {
        await deleteR2Object(uploadedReceiptKey).catch(() => false);
      }
      handleFirestoreError(error, OperationType.CREATE, `expenses/${id}`);
      throw error;
    }

    onProgress?.(100);

    const list = expensesDomain.getPersonalExpenses().filter((item) => item.id !== expense.id);
    list.unshift(expense);
    list.sort((a, b) => {
      const dateCmp = (b.expenseDate || '').localeCompare(a.expenseDate || '');
      return dateCmp !== 0 ? dateCmp : (b.createdAt || '').localeCompare(a.createdAt || '');
    });
    safeStorage.setJson(STORAGE_KEYS.PERSONAL_EXPENSES, list);
    this.notify();

    return expense;
  }

  public async updatePersonalExpense(
    expenseId: string,
    updates: {
      expenseDate: string;
      description: string;
      amount: number;
      newReceiptFile?: PreparedReportAttachment | null;
      removeReceipt?: boolean;
    },
    onProgress?: (percent: number, meta?: R2UploadProgressMeta) => void,
    signal?: AbortSignal
  ): Promise<void> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    if (!activeUser || !canUserEdit(activeUser)) {
      throw new Error('لا تملك صلاحية تعديل هذا المصروف.');
    }

    const list = expensesDomain.getPersonalExpenses();
    const idx = list.findIndex((e) => e.id === expenseId);
    if (idx === -1) return;
    const existing = list[idx];

    const isAdmin = activeUser.role === 'admin' || isSuperAdminEmail(activeUser.email);
    const isApproved = existing.reviewStatus === 'approved' || (!existing.reviewStatus && existing.isSettled);
    if (!isAdmin && isApproved) {
      throw new Error('تمت الموافقة على هذا المصروف ولا يمكن تعديله.');
    }

    const cleanDescription = updates.description.trim().slice(0, 300);
    if (!cleanDescription) {
      throw new Error('يرجى كتابة بيان المصروف.');
    }
    const cleanAmount = Math.round(Number(updates.amount) * 100) / 100;
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || cleanAmount > 10000000) {
      throw new Error('يرجى إدخال مبلغ صحيح أكبر من صفر.');
    }
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(updates.expenseDate)
      ? updates.expenseDate
      : existing.expenseDate;
    const now = new Date().toISOString();

    let nextReceipt: ReportAttachment | undefined = existing.receipt;
    let uploadedReceiptKey: string | undefined;

    if (updates.newReceiptFile) {
      if (
        updates.newReceiptFile.size <= 0 ||
        updates.newReceiptFile.size > MAX_REPORT_ATTACHMENT_SIZE_BYTES
      ) {
        throw new Error('حجم ملف الفاتورة يتجاوز الحد المسموح به (50 ميجابايت).');
      }
      onProgress?.(5, {
        loadedBytes: 0,
        totalBytes: updates.newReceiptFile.size,
        percent: 5
      });
      const uploaded = await expensesDomain.uploadExpenseReceiptToR2(
        expenseId,
        updates.newReceiptFile,
        onProgress,
        signal
      );
      uploadedReceiptKey = uploaded.r2Key;

      nextReceipt = {
        id: updates.newReceiptFile.attachmentId,
        name: updates.newReceiptFile.name.slice(0, 260),
        url: '',
        size: updates.newReceiptFile.size,
        type: uploaded.contentType || updates.newReceiptFile.type,
        chunkCount: 0,
        storageMode: 'r2',
        r2Key: uploaded.r2Key,
        uploadedAt: now
      };
    } else if (updates.removeReceipt) {
      nextReceipt = undefined;
    }

    const firestorePatch: Record<string, unknown> = {
      expenseDate: validDate,
      description: cleanDescription,
      amount: cleanAmount,
      updatedAt: now
    };
    if (updates.newReceiptFile && nextReceipt) {
      firestorePatch.receipt = nextReceipt;
    } else if (updates.removeReceipt) {
      firestorePatch.receipt = deleteField();
    }

    try {
      await updateDoc(doc(db, 'expenses', expenseId), firestorePatch);
    } catch (error) {
      if (uploadedReceiptKey) {
        await deleteR2Object(uploadedReceiptKey).catch(() => false);
      }
      handleFirestoreError(error, OperationType.UPDATE, `expenses/${expenseId}`);
      throw error;
    }

    if ((updates.newReceiptFile || updates.removeReceipt) && (existing.receipt?.id || existing.receipt?.r2Key)) {
      void expensesDomain.deleteExpenseReceiptChunks(
        expenseId,
        existing.receipt.id,
        existing.receipt.chunkCount,
        existing.receipt.r2Key
      );
    }

    onProgress?.(100);

    list[idx] = stripUndefined({
      ...existing,
      expenseDate: validDate,
      description: cleanDescription,
      amount: cleanAmount,
      receipt: nextReceipt,
      updatedAt: now
    });
    list.sort((a, b) => {
      const dateCmp = (b.expenseDate || '').localeCompare(a.expenseDate || '');
      return dateCmp !== 0 ? dateCmp : (b.createdAt || '').localeCompare(a.createdAt || '');
    });
    safeStorage.setJson(STORAGE_KEYS.PERSONAL_EXPENSES, list);
    this.notify();
  }

  public async reviewPersonalExpense(
    expenseId: string,
    reviewStatus: PersonalExpenseStatus,
    reviewNote?: string
  ): Promise<void> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    const isAdmin =
      activeUser && (activeUser.role === 'admin' || isSuperAdminEmail(activeUser.email));
    if (!isAdmin || !canUserEdit(activeUser)) {
      throw new Error('فقط مسؤول النظام (EDIT) يمكنه الموافقة على المصاريف أو رفضها.');
    }

    const list = expensesDomain.getPersonalExpenses();
    const idx = list.findIndex((e) => e.id === expenseId);
    if (idx === -1) return;

    const now = new Date().toISOString();
    const cleanNote = (reviewNote || '').trim().slice(0, 500);
    const reviewerName = (activeUser.displayName || activeUser.email || 'الإدارة').trim().slice(0, 150);
    const isApproved = reviewStatus === 'approved';
    const isPending = reviewStatus === 'pending';

    const patch: Record<string, unknown> = {
      reviewStatus,
      isSettled: isApproved,
      settledAt: isApproved ? now : deleteField(),
      reviewNote: !isPending && cleanNote ? cleanNote : deleteField(),
      reviewedBy: isPending ? deleteField() : reviewerName,
      reviewedAt: isPending ? deleteField() : now,
      updatedAt: now
    };

    try {
      await updateDoc(doc(db, 'expenses', expenseId), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `expenses/${expenseId}`);
      throw error;
    }

    list[idx] = stripUndefined({
      ...list[idx],
      reviewStatus,
      isSettled: isApproved,
      settledAt: isApproved ? now : undefined,
      reviewNote: !isPending && cleanNote ? cleanNote : undefined,
      reviewedBy: isPending ? undefined : reviewerName,
      reviewedAt: isPending ? undefined : now,
      updatedAt: now
    });
    safeStorage.setJson(STORAGE_KEYS.PERSONAL_EXPENSES, list);
    this.notify();
  }

  public async togglePersonalExpenseSettled(expenseId: string): Promise<void> {
    const list = expensesDomain.getPersonalExpenses();
    const target = list.find((e) => e.id === expenseId);
    if (!target) return;
    const currentlyApproved =
      target.reviewStatus === 'approved' || (!target.reviewStatus && target.isSettled);
    await this.reviewPersonalExpense(expenseId, currentlyApproved ? 'pending' : 'approved');
  }

  public async deletePersonalExpense(expenseId: string): Promise<void> {
    assertFirestoreWriteAvailable();
    const activeUser = this.getCurrentUser();
    if (!activeUser || !canUserEdit(activeUser)) {
      throw new Error('لا تملك صلاحية حذف هذا المصروف.');
    }

    const list = expensesDomain.getPersonalExpenses();
    const target = list.find((e) => e.id === expenseId);
    const isAdmin = activeUser.role === 'admin' || isSuperAdminEmail(activeUser.email);
    const isApproved =
      target && (target.reviewStatus === 'approved' || (!target.reviewStatus && target.isSettled));
    if (target && !isAdmin && isApproved) {
      throw new Error('تمت الموافقة على هذا المصروف ولا يمكن حذفه.');
    }

    // Delete R2 object / legacy receipt chunks FIRST while parent doc still exists
    if (target?.receipt?.id || target?.receipt?.r2Key) {
      await expensesDomain.deleteExpenseReceiptChunks(
        expenseId,
        target.receipt.id,
        target.receipt.chunkCount,
        target.receipt.r2Key
      );
    }

    try {
      await deleteDoc(doc(db, 'expenses', expenseId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `expenses/${expenseId}`);
      throw error;
    }

    const remaining = list.filter((e) => e.id !== expenseId);
    safeStorage.setJson(STORAGE_KEYS.PERSONAL_EXPENSES, remaining);
    this.notify();
  }

  public async fetchExpenseReceiptUrl(
    expenseId: string,
    receipt: ReportAttachment
  ): Promise<string> {
    return expensesDomain.fetchExpenseReceiptUrl(expenseId, receipt);
  }

  // --- Settings (Stalled days, Cutoff) ---
  public getStalledDaysThreshold(): number {
    const val = localStorage.getItem(STORAGE_KEYS.STALLED_DAYS_LIMIT);
    return val ? parseInt(val, 10) : 7;
  }

  public setStalledDaysThreshold(days: number) {
    localStorage.setItem(STORAGE_KEYS.STALLED_DAYS_LIMIT, String(days));
    this.notify();
  }

  public getCutoffHour(): number {
    const val = localStorage.getItem(STORAGE_KEYS.CUTOFF_HOUR);
    return val ? parseInt(val, 10) : DEFAULT_DAILY_REPORT_CUTOFF_HOUR;
  }

  public setCutoffHour(hour: number) {
    localStorage.setItem(STORAGE_KEYS.CUTOFF_HOUR, String(hour));
    this.notify();
  }

  public getBrandColor(): string {
    const val = localStorage.getItem(STORAGE_KEYS.BRAND_COLOR);
    return val && isValidHexColor(val) ? normalizeHexColor(val) : DEFAULT_BRAND_COLOR;
  }

  public async saveBrandColor(hex: string): Promise<boolean> {
    if (!isValidHexColor(hex)) return false;
    const normalized = normalizeHexColor(hex);
    const activeUser = this.getCurrentUser();
    const now = new Date().toISOString();

    localStorage.setItem(STORAGE_KEYS.BRAND_COLOR, normalized);
    this.notify();

    if (!auth.currentUser || !activeUser || activeUser.role !== 'admin' || !canUserEdit(activeUser)) {
      return true;
    }

    assertFirestoreWriteAvailable();

    const payload: AppBrandingSettings = stripUndefined({
      id: 'branding' as const,
      brandColor: normalized,
      updatedBy: activeUser.id.slice(0, 128),
      updatedByName: activeUser.displayName.slice(0, 150),
      updatedAt: now
    });

    try {
      await setDoc(doc(db, 'appSettings', 'branding'), payload);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'appSettings/branding');
      return false;
    }
  }

  // --- System Activity Log (Reports & Tasks Audit Trail) ---
  public getActivityLogs(): ActivityLogEntry[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ACTIVITY_LOGS);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as ActivityLogEntry[]) : [];
    } catch {
      return [];
    }
  }

  private recordActivityLog(input: {
    entityType: ActivityEntityType;
    action: ActivityActionType;
    entityId: string;
    entityTitle: string;
    projectId: string;
    projectName: string;
    summary: string;
    details?: string;
  }) {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) return;

    const activeUser = this.getCurrentUser();
    const isAdminActor =
      activeUser?.role === 'admin' || isSuperAdminEmail(firebaseUser.email || activeUser?.email);
    const actorRole: UserRole = isAdminActor ? 'admin' : 'site';

    const sanitizeId = (val: string) =>
      String(val || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 128);

    const safeEntityId = sanitizeId(input.entityId);
    const safeProjectId = sanitizeId(input.projectId);
    if (!safeEntityId || !safeProjectId) return;

    const now = new Date().toISOString();
    const id = `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    const safeEntityTitle = (input.entityTitle || 'سجل نظام').trim().slice(0, 300) || 'سجل نظام';
    const safeProjectName = (input.projectName || 'مشروع').trim().slice(0, 200) || 'مشروع';
    const safeActorName =
      (activeUser?.displayName || firebaseUser.displayName || firebaseUser.email || 'مستخدم')
        .trim()
        .slice(0, 150) || 'مستخدم';
    const safeActorEmail = (activeUser?.email || firebaseUser.email || '').trim().slice(0, 200);
    const safeSummary = (input.summary || 'تم تنفيذ تحديث').trim().slice(0, 600) || 'تم تنفيذ تحديث';
    const safeDetails = input.details ? input.details.trim().slice(0, 2000) : undefined;

    const entry: ActivityLogEntry = stripUndefined({
      id,
      entityType: input.entityType,
      action: input.action,
      entityId: safeEntityId,
      entityTitle: safeEntityTitle,
      projectId: safeProjectId,
      projectName: safeProjectName,
      actorId: firebaseUser.uid.slice(0, 128),
      actorName: safeActorName,
      actorEmail: safeActorEmail || undefined,
      actorRole,
      summary: safeSummary,
      details: safeDetails || undefined,
      createdAt: now
    });

    if (isAdminActor) {
      const currentLogs = this.getActivityLogs();
      const nextLogs = [entry, ...currentLogs.filter((l) => l.id !== entry.id)].slice(0, 500);
      localStorage.setItem(STORAGE_KEYS.ACTIVITY_LOGS, JSON.stringify(nextLogs));
    }

    if (!isFirestoreQuotaExhausted()) {
      setDoc(doc(db, 'activityLogs', entry.id), entry).catch((error) => {
        if (getFirestoreErrorCode(error) === 'resource-exhausted') {
          markFirestoreQuotaExhausted();
        }
      });
    }
  }

  // --- Cloud-Synced Excel Logs (Shared across Site Engineers & Admins) ---
  private getExcelLogsContext(): excelLogsDomain.ExcelLogsDomainContext {
    return {
      getCurrentUser: () => this.getCurrentUser(),
      notify: () => this.notify()
    };
  }

  public getSharedExcelLogs(): SharedExcelLogFile[] {
    return excelLogsDomain.getSharedExcelLogs();
  }

  public async fetchSharedExcelLogsFromFirestore(): Promise<SharedExcelLogFile[]> {
    return excelLogsDomain.fetchSharedExcelLogsFromFirestore(this.getExcelLogsContext());
  }

  public async uploadSharedExcelLog(payload: {
    id: string;
    projectId: string;
    projectName: string;
    fileName: string;
    buffer: ArrayBuffer;
    file?: File;
    sourceLabel?: string;
    analysisSummaryJson?: string;
    sheetOverridesJson?: string;
    excludedSheetIndices?: number[];
    replaceLogId?: string;
    onProgress?: (progress: import('./r2Storage').R2UploadProgressMeta) => void;
    signal?: AbortSignal;
  }): Promise<SharedExcelLogFile> {
    return excelLogsDomain.uploadSharedExcelLog(payload, this.getExcelLogsContext());
  }

  public async fetchSharedExcelLogBuffer(log: SharedExcelLogFile): Promise<ArrayBuffer> {
    return excelLogsDomain.fetchSharedExcelLogBuffer(log);
  }

  public async downloadSharedExcelLogFile(log: SharedExcelLogFile): Promise<void> {
    return excelLogsDomain.downloadSharedExcelLogFile(log);
  }

  public async updateSharedExcelLogMeta(
    logId: string,
    sheetOverrides: Record<string | number, unknown>,
    excludedSheetIndices: number[],
    analysisSummaryJson?: string
  ): Promise<boolean> {
    return excelLogsDomain.updateSharedExcelLogMeta(
      logId,
      sheetOverrides,
      excludedSheetIndices,
      this.getExcelLogsContext(),
      analysisSummaryJson
    );
  }

  public async updateStandaloneExcelLogProjectInfo(
    logId: string,
    projectName: string,
    sourceLabel?: string
  ): Promise<boolean> {
    return excelLogsDomain.updateStandaloneExcelLogProjectInfo(
      logId,
      projectName,
      sourceLabel,
      this.getExcelLogsContext()
    );
  }

  public async deleteSharedExcelLog(logId: string): Promise<boolean> {
    return excelLogsDomain.deleteSharedExcelLog(logId, this.getExcelLogsContext());
  }

  public async deleteAllSharedExcelLogs(): Promise<number> {
    return excelLogsDomain.deleteAllSharedExcelLogs(this.getExcelLogsContext());
  }

  // Reset sample project/report data
  public async resetToSeed() {
    assertFirestoreWriteAvailable();
    localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(SEED_PROJECTS));
    localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(SEED_REPORTS));
    localStorage.setItem(STORAGE_KEYS.ISSUES, JSON.stringify(SEED_ISSUES));
    localStorage.setItem(STORAGE_KEYS.TASKS, JSON.stringify(SEED_TASKS));
    localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(SEED_ANNOUNCEMENTS));
    localStorage.setItem(STORAGE_KEYS.EXECUTED_WORKS, JSON.stringify(SEED_EXECUTED_WORKS));
    localStorage.removeItem(STORAGE_KEYS.NOTIFICATIONS);

    for (const p of SEED_PROJECTS) {
      await setDoc(doc(db, 'projects', p.id), stripUndefined(p)).catch(() => undefined);
    }
    for (const r of SEED_REPORTS) {
      await setDoc(doc(db, 'reports', r.id), stripUndefined(r)).catch(() => undefined);
    }
    for (const i of SEED_ISSUES) {
      await setDoc(doc(db, 'issues', i.id), stripUndefined(i)).catch(() => undefined);
    }
    for (const t of SEED_TASKS) {
      await setDoc(doc(db, 'tasks', t.id), stripUndefined(t)).catch(() => undefined);
    }
    for (const a of SEED_ANNOUNCEMENTS) {
      await setDoc(doc(db, 'announcements', a.id), stripUndefined(a)).catch(() => undefined);
    }
    for (const w of SEED_EXECUTED_WORKS) {
      await setDoc(doc(db, 'executedWorks', w.id), stripUndefined(w)).catch(() => undefined);
    }

    this.notify();
  }

  // Export full JSON backup of all application data
  public exportFullBackup(): string {
    const backup = {
      appName: 'TieMAS - إدارة مراقبة الوثائق ومتابعة المواقع (DC)',
      version: '2.0.0-firebase',
      exportedAt: new Date().toISOString(),
      projects: this.getProjects(),
      reports: this.getReports(),
      issues: this.getIssues(),
      tasks: this.getTasks(),
      announcements: this.getAnnouncements(),
      executedWorks: this.getExecutedWorks(),
      users: this.getUsers(),
      notifications: this.getNotifications(),
      stalledDays: this.getStalledDaysThreshold(),
      cutoffHour: this.getCutoffHour(),
      brandColor: this.getBrandColor()
    };
    return JSON.stringify(backup, null, 2);
  }

  // Import JSON backup and update reactive state
  public importBackup(jsonString: string): boolean {
    try {
      const data = JSON.parse(jsonString);
      if (Array.isArray(data.projects)) localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(data.projects));
      if (Array.isArray(data.reports)) localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(data.reports));
      if (Array.isArray(data.issues)) localStorage.setItem(STORAGE_KEYS.ISSUES, JSON.stringify(data.issues));
      if (Array.isArray(data.tasks)) localStorage.setItem(STORAGE_KEYS.TASKS, JSON.stringify(data.tasks));
      if (Array.isArray(data.announcements)) localStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(data.announcements));
      if (Array.isArray(data.executedWorks)) localStorage.setItem(STORAGE_KEYS.EXECUTED_WORKS, JSON.stringify(data.executedWorks));
      if (Array.isArray(data.users)) localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(data.users));
      if (Array.isArray(data.notifications)) localStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(data.notifications));
      if (typeof data.stalledDays === 'number') localStorage.setItem(STORAGE_KEYS.STALLED_DAYS_LIMIT, String(data.stalledDays));
      if (typeof data.cutoffHour === 'number') localStorage.setItem(STORAGE_KEYS.CUTOFF_HOUR, String(data.cutoffHour));
      if (typeof data.brandColor === 'string' && isValidHexColor(data.brandColor)) {
        localStorage.setItem(STORAGE_KEYS.BRAND_COLOR, normalizeHexColor(data.brandColor));
      }
      this.notify();
      return true;
    } catch (e) {
      console.error('Import backup failed:', e);
      return false;
    }
  }
}

export const dataService = new DataService();
