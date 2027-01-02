import { AppNotification } from '../types';

export type NotificationSoundKind =
  | 'urgent_issue'
  | 'issue_reported'
  | 'report_submitted'
  | 'default';

export interface NotificationSoundSettings {
  enabled: boolean;
  urgentIssueSound: boolean;
  issueSound: boolean;
  reportSound: boolean;
  otherSound: boolean;
  volume: number; // 0.15 to 1.0
}

export const DEFAULT_NOTIFICATION_SOUND_SETTINGS: NotificationSoundSettings = {
  enabled: true,
  urgentIssueSound: true,
  issueSound: true,
  reportSound: true,
  otherSound: true,
  volume: 0.85
};

const SOUND_SETTINGS_STORAGE_KEY = 'tiemas_notification_sound_settings_v1';

let sharedAudioContext: AudioContext | null = null;
let lastSoundPlayedAt = 0;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function getOrCreateAudioContext(): AudioContext | null {
  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return null;
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }
  return sharedAudioContext;
}

function clampVolume(value: unknown): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 0.85;
  return Math.min(1, Math.max(0.15, Math.round(num * 100) / 100));
}

export function getNotificationSoundSettings(): NotificationSoundSettings {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_NOTIFICATION_SOUND_SETTINGS };
  }
  try {
    const raw = window.localStorage.getItem(SOUND_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_NOTIFICATION_SOUND_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<NotificationSoundSettings>;
    return {
      enabled:
        typeof parsed.enabled === 'boolean'
          ? parsed.enabled
          : DEFAULT_NOTIFICATION_SOUND_SETTINGS.enabled,
      urgentIssueSound:
        typeof parsed.urgentIssueSound === 'boolean'
          ? parsed.urgentIssueSound
          : DEFAULT_NOTIFICATION_SOUND_SETTINGS.urgentIssueSound,
      issueSound:
        typeof parsed.issueSound === 'boolean'
          ? parsed.issueSound
          : DEFAULT_NOTIFICATION_SOUND_SETTINGS.issueSound,
      reportSound:
        typeof parsed.reportSound === 'boolean'
          ? parsed.reportSound
          : DEFAULT_NOTIFICATION_SOUND_SETTINGS.reportSound,
      otherSound:
        typeof parsed.otherSound === 'boolean'
          ? parsed.otherSound
          : DEFAULT_NOTIFICATION_SOUND_SETTINGS.otherSound,
      volume: clampVolume(parsed.volume)
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_SOUND_SETTINGS };
  }
}

export function saveNotificationSoundSettings(
  next: Partial<NotificationSoundSettings>
): NotificationSoundSettings {
  const merged: NotificationSoundSettings = {
    ...getNotificationSoundSettings(),
    ...next,
    volume: clampVolume(next.volume ?? getNotificationSoundSettings().volume)
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SOUND_SETTINGS_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  return merged;
}

/**
 * Unlocks the shared Web Audio context on the first user gesture so live
 * Firestore notifications can play instant audio reliably without autoplay blocks.
 */
export function initNotificationAudioUnlock(): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];

  const unlock = () => {
    try {
      const ctx = getOrCreateAudioContext();
      if (!ctx) return;

      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }

      // Play a silent 1-sample buffer to satisfy strict Safari/iOS unlock rules
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);

      if (ctx.state === 'running') {
        events.forEach((evt) => window.removeEventListener(evt, unlock));
      }
    } catch {
      // Ignore audio unlock errors
    }
  };

  events.forEach((evt) => window.addEventListener(evt, unlock, { passive: true }));

  return () => {
    events.forEach((evt) => window.removeEventListener(evt, unlock));
  };
}

export function resolveNotificationSoundKind(
  notif: Pick<AppNotification, 'type' | 'priority'>
): NotificationSoundKind {
  if (
    notif.type === 'urgent_issue' ||
    (notif.type === 'issue_reported' && notif.priority === 'urgent')
  ) {
    return 'urgent_issue';
  }
  if (notif.type === 'issue_reported') {
    return 'issue_reported';
  }
  if (notif.type === 'report_submitted') {
    return 'report_submitted';
  }
  return 'default';
}

function isSoundEnabledForKind(
  kind: NotificationSoundKind,
  settings: NotificationSoundSettings
): boolean {
  if (!settings.enabled) return false;
  switch (kind) {
    case 'urgent_issue':
      return settings.urgentIssueSound;
    case 'issue_reported':
      return settings.issueSound;
    case 'report_submitted':
      return settings.reportSound;
    default:
      return settings.otherSound;
  }
}

function scheduleTone(
  ctx: AudioContext,
  destination: AudioNode,
  options: {
    type: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startTime: number;
    duration: number;
    peakGain: number;
  }
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const { type, startFreq, endFreq, startTime, duration, peakGain } = options;

  osc.type = type;
  osc.frequency.setValueAtTime(startFreq, startTime);
  if (endFreq && endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + duration * 0.72);
  }

  const attack = Math.min(0.014, duration * 0.2);
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), startTime + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(destination);

  osc.start(startTime);
  osc.stop(startTime + duration + 0.02);
}

function triggerHapticPattern(kind: NotificationSoundKind): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    switch (kind) {
      case 'urgent_issue':
        navigator.vibrate([160, 70, 160, 70, 220]);
        break;
      case 'issue_reported':
        navigator.vibrate([110, 60, 110]);
        break;
      case 'report_submitted':
        navigator.vibrate([80, 45, 80]);
        break;
      default:
        break;
    }
  } catch {
    // Ignore vibration permission restrictions
  }
}

function synthesizeSound(ctx: AudioContext, kind: NotificationSoundKind, volume: number): void {
  const master = ctx.createGain();
  master.gain.setValueAtTime(clampVolume(volume), ctx.currentTime);
  master.connect(ctx.destination);

  const now = ctx.currentTime + 0.01;

  if (kind === 'urgent_issue') {
    // Critical / urgent site issue: 3 crisp high-contrast dual-tone alarm pulses
    const pulses = [
      { offset: 0.0, f1: 987.77, f2: 1318.51, dur: 0.17 },
      { offset: 0.23, f1: 987.77, f2: 1318.51, dur: 0.17 },
      { offset: 0.46, f1: 1174.66, f2: 1567.98, dur: 0.28 }
    ];
    pulses.forEach((p) => {
      scheduleTone(ctx, master, {
        type: 'triangle',
        startFreq: p.f1,
        endFreq: p.f2,
        startTime: now + p.offset,
        duration: p.dur,
        peakGain: 0.24
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: p.f2,
        endFreq: p.f2 * 1.02,
        startTime: now + p.offset + 0.03,
        duration: p.dur * 0.85,
        peakGain: 0.14
      });
    });
    return;
  }

  if (kind === 'issue_reported') {
    // New site issue / blocker: unmistakable 3-step alert cadence (G5 -> Eb5 -> Bb5)
    scheduleTone(ctx, master, {
      type: 'triangle',
      startFreq: 783.99,
      startTime: now,
      duration: 0.14,
      peakGain: 0.2
    });
    scheduleTone(ctx, master, {
      type: 'triangle',
      startFreq: 622.25,
      startTime: now + 0.14,
      duration: 0.14,
      peakGain: 0.18
    });
    scheduleTone(ctx, master, {
      type: 'sine',
      startFreq: 932.33,
      startTime: now + 0.28,
      duration: 0.25,
      peakGain: 0.22
    });
    scheduleTone(ctx, master, {
      type: 'triangle',
      startFreq: 466.16,
      startTime: now + 0.28,
      duration: 0.22,
      peakGain: 0.1
    });
    return;
  }

  if (kind === 'report_submitted') {
    // Submitted / updated daily report: bright ascending 3-note major bell (A5 -> C#6 -> E6)
    const notes = [
      { offset: 0.0, freq: 880.0, dur: 0.14, gain: 0.17 },
      { offset: 0.11, freq: 1108.73, dur: 0.15, gain: 0.18 },
      { offset: 0.22, freq: 1318.51, dur: 0.3, gain: 0.21 }
    ];
    notes.forEach((n) => {
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: n.freq,
        startTime: now + n.offset,
        duration: n.dur,
        peakGain: n.gain
      });
      scheduleTone(ctx, master, {
        type: 'triangle',
        startFreq: n.freq * 2,
        startTime: now + n.offset,
        duration: n.dur * 0.65,
        peakGain: n.gain * 0.22
      });
    });
    return;
  }

  // Default subtle notification chime
  scheduleTone(ctx, master, {
    type: 'sine',
    startFreq: 880,
    endFreq: 660,
    startTime: now,
    duration: 0.24,
    peakGain: 0.14
  });
}

export function playNotificationSound(
  kind: NotificationSoundKind,
  options?: { force?: boolean; volumeOverride?: number }
): boolean {
  try {
    const settings = getNotificationSoundSettings();
    if (!options?.force && !isSoundEnabledForKind(kind, settings)) {
      return false;
    }

    // Brief debounce for rapid bursts unless previewing manually
    const nowMs = Date.now();
    if (!options?.force && nowMs - lastSoundPlayedAt < 350) {
      return false;
    }
    lastSoundPlayedAt = nowMs;

    const ctx = getOrCreateAudioContext();
    if (!ctx) return false;

    const volume = clampVolume(options?.volumeOverride ?? settings.volume);

    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          synthesizeSound(ctx, kind, volume);
        })
        .catch(() => undefined);
    } else {
      synthesizeSound(ctx, kind, volume);
    }

    if (!options?.force) {
      triggerHapticPattern(kind);
    }

    return true;
  } catch {
    return false;
  }
}

export function playNotificationSoundForEvent(
  notif: Pick<AppNotification, 'type' | 'priority'>
): NotificationSoundKind {
  const kind = resolveNotificationSoundKind(notif);
  playNotificationSound(kind);
  return kind;
}

export function playSubtleNotificationChime(): void {
  playNotificationSound('default');
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showBrowserNotification(
  title: string,
  body: string,
  onClick?: () => void,
  options?: { requireInteraction?: boolean }
): void {
  if (!isBrowserNotificationSupported()) return;
  if (Notification.permission !== 'granted') return;

  try {
    const notif = new Notification(title, {
      body,
      tag: `dc-notif-${Date.now()}`,
      dir: 'rtl',
      lang: 'ar',
      requireInteraction: Boolean(options?.requireInteraction)
    });
    if (onClick) {
      notif.onclick = () => {
        try {
          window.focus();
        } catch {
          // ignore focus restrictions in iframe
        }
        onClick();
        notif.close();
      };
    }
  } catch {
    // Ignore iframe/browser Notification constructor restrictions
  }
}
