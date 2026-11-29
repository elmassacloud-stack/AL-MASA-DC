/**
 * Synchronous per-device session nonce & fresh-login helpers.
 * Used to support "Sign out from all other devices" cleanly across tabs,
 * page reloads, and offline/reconnecting devices without clock-skew issues.
 */

const DEVICE_NONCE_KEY_PREFIX = 'dc_device_session_nonce_v1_';
const FRESH_LOGIN_SESSION_KEY = 'dc_fresh_device_login_v1';
const FRESH_LOGIN_TTL_MS = 45_000;

interface FreshLoginMarker {
  uid?: string;
  email?: string;
  at: number;
}

const memoryDeviceNonces = new Map<string, string>();
let memoryFreshLogin: FreshLoginMarker | null = null;

function normalizeEmailKey(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function generateSessionNonce(): string {
  const randA = Math.random().toString(36).slice(2, 10);
  const randB = Math.random().toString(36).slice(2, 10);
  return `sess_${Date.now().toString(36)}_${randA}${randB}`.slice(0, 80);
}

export function getLocalDeviceSessionNonce(uid: string): string | null {
  if (!uid) return null;
  if (memoryDeviceNonces.has(uid)) {
    return memoryDeviceNonces.get(uid) || null;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem(`${DEVICE_NONCE_KEY_PREFIX}${uid}`);
      if (stored && stored.trim()) {
        memoryDeviceNonces.set(uid, stored.trim());
        return stored.trim();
      }
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function setLocalDeviceSessionNonce(uid: string, nonce: string): void {
  if (!uid || !nonce) return;
  const clean = nonce.trim().slice(0, 80);
  memoryDeviceNonces.set(uid, clean);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(`${DEVICE_NONCE_KEY_PREFIX}${uid}`, clean);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearLocalDeviceSessionNonce(uid?: string | null): void {
  if (!uid) return;
  memoryDeviceNonces.delete(uid);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(`${DEVICE_NONCE_KEY_PREFIX}${uid}`);
    }
  } catch {
    // ignore storage errors
  }
}

function writeFreshLoginMarker(marker: FreshLoginMarker | null): void {
  memoryFreshLogin = marker;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (marker) {
        window.sessionStorage.setItem(FRESH_LOGIN_SESSION_KEY, JSON.stringify(marker));
      } else {
        window.sessionStorage.removeItem(FRESH_LOGIN_SESSION_KEY);
      }
    }
  } catch {
    // ignore storage errors
  }
}

function readFreshLoginMarker(): FreshLoginMarker | null {
  if (memoryFreshLogin) return memoryFreshLogin;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(FRESH_LOGIN_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as FreshLoginMarker;
        if (parsed && typeof parsed.at === 'number') {
          memoryFreshLogin = parsed;
          return parsed;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function markPendingFreshLogin(email: string): void {
  const cleanEmail = normalizeEmailKey(email);
  if (!cleanEmail) return;
  writeFreshLoginMarker({ email: cleanEmail, at: Date.now() });
}

export function markFreshDeviceLogin(uid: string, email?: string | null): void {
  if (!uid) return;
  writeFreshLoginMarker({
    uid,
    email: normalizeEmailKey(email) || undefined,
    at: Date.now()
  });
}

export function clearFreshDeviceLogin(): void {
  writeFreshLoginMarker(null);
}

/**
 * Checks whether this browser just completed an interactive login for the given
 * user within FRESH_LOGIN_TTL_MS. If matched, consumes (clears) the marker so
 * subsequent remote revocations take effect immediately.
 */
export function consumeFreshDeviceLoginIfMatching(
  uid: string,
  email?: string | null
): boolean {
  const marker = readFreshLoginMarker();
  if (!marker) return false;

  if (Date.now() - marker.at > FRESH_LOGIN_TTL_MS) {
    clearFreshDeviceLogin();
    return false;
  }

  const normalizedEmail = normalizeEmailKey(email);
  const uidMatches = Boolean(marker.uid && marker.uid === uid);
  const emailMatches = Boolean(marker.email && normalizedEmail && marker.email === normalizedEmail);

  if (uidMatches || emailMatches) {
    clearFreshDeviceLogin();
    return true;
  }

  return false;
}
