/**
 * Persistent IndexedDB Blob cache for Firestore-chunked attachments
 * (PDF, Excel, images, site deliverables, task files, and Excel logs).
 *
 * Eliminates repeated multi-chunk Firestore reads when users reopen attachments
 * after page reloads or across tabs, while enforcing an LRU size & entry cap
 * and honoring 48-hour expiration timestamps.
 */

const DB_NAME = 'dc_attachment_blob_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';
const MAX_CACHE_BYTES = 150 * 1024 * 1024; // 150 MB
const MAX_CACHE_ENTRIES = 80;

interface CachedBlobRecord {
  key: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  cachedAtMs: number;
  lastAccessedAtMs: number;
  expiresAtMs?: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function getCachedAttachmentBlob(key: string): Promise<Blob | null> {
  if (!key) return null;
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const record = req.result as CachedBlobRecord | undefined;
        if (!record || !(record.blob instanceof Blob)) {
          resolve(null);
          return;
        }
        const nowMs = Date.now();
        if (typeof record.expiresAtMs === 'number' && nowMs >= record.expiresAtMs) {
          void deleteCachedAttachmentBlob(key);
          resolve(null);
          return;
        }
        // Touch lastAccessedAtMs asynchronously for LRU eviction
        void touchCachedAttachmentBlob(record, nowMs);
        resolve(record.blob);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function touchCachedAttachmentBlob(record: CachedBlobRecord, nowMs: number): Promise<void> {
  // Only refresh timestamp if last access was > 1 minute ago to minimize IDB writes
  if (nowMs - record.lastAccessedAtMs < 60_000) return;
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({
      ...record,
      lastAccessedAtMs: nowMs
    });
  } catch {
    // ignore background touch errors
  }
}

export async function putCachedAttachmentBlob(
  key: string,
  blob: Blob,
  expiresAtMs?: number
): Promise<void> {
  if (!key || !(blob instanceof Blob) || blob.size <= 0) return;
  // Do not attempt to cache a single file larger than half the cache budget
  if (blob.size > MAX_CACHE_BYTES / 2) return;

  const db = await openCacheDb();
  if (!db) return;

  const nowMs = Date.now();
  const record: CachedBlobRecord = {
    key,
    blob,
    mimeType: blob.type || 'application/octet-stream',
    sizeBytes: blob.size,
    cachedAtMs: nowMs,
    lastAccessedAtMs: nowMs,
    expiresAtMs: typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs) ? expiresAtMs : undefined
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  void enforceAttachmentBlobCacheLimits(db);
}

async function enforceAttachmentBlobCacheLimits(db: IDBDatabase): Promise<void> {
  try {
    const entries = await new Promise<
      Array<{ key: string; sizeBytes: number; lastAccessedAtMs: number; expiresAtMs?: number }>
    >((resolve) => {
      const result: Array<{
        key: string;
        sizeBytes: number;
        lastAccessedAtMs: number;
        expiresAtMs?: number;
      }> = [];
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(result);
          return;
        }
        const val = cursor.value as CachedBlobRecord;
        result.push({
          key: val.key,
          sizeBytes: val.sizeBytes || val.blob?.size || 0,
          lastAccessedAtMs: val.lastAccessedAtMs || val.cachedAtMs || 0,
          expiresAtMs: val.expiresAtMs
        });
        cursor.continue();
      };
      req.onerror = () => resolve([]);
    });

    const nowMs = Date.now();
    const keysToDelete: string[] = [];
    const activeEntries: typeof entries = [];

    for (const entry of entries) {
      if (typeof entry.expiresAtMs === 'number' && nowMs >= entry.expiresAtMs) {
        keysToDelete.push(entry.key);
      } else {
        activeEntries.push(entry);
      }
    }

    let totalBytes = activeEntries.reduce((sum, e) => sum + e.sizeBytes, 0);
    if (activeEntries.length > MAX_CACHE_ENTRIES || totalBytes > MAX_CACHE_BYTES) {
      // Evict least-recently-used entries first
      activeEntries.sort((a, b) => a.lastAccessedAtMs - b.lastAccessedAtMs);
      let remainingCount = activeEntries.length;
      for (const entry of activeEntries) {
        if (remainingCount <= MAX_CACHE_ENTRIES && totalBytes <= MAX_CACHE_BYTES) {
          break;
        }
        keysToDelete.push(entry.key);
        totalBytes -= entry.sizeBytes;
        remainingCount -= 1;
      }
    }

    if (keysToDelete.length > 0) {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      keysToDelete.forEach((k) => store.delete(k));
    }
  } catch {
    // ignore background eviction errors
  }
}

export async function deleteCachedAttachmentBlob(key: string): Promise<void> {
  if (!key) return;
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteCachedAttachmentBlobsByPrefix(prefix: string): Promise<void> {
  if (!prefix) return;
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const key = String(cursor.key || '');
        if (key.startsWith(prefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
