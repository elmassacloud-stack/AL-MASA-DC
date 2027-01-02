import React, { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Check, CheckCheck, Clock, ShieldCheck, User, X } from 'lucide-react';
import { SeenByMap, SeenReceipt, UserRole } from '../../types';
import { isSuperAdminEmail } from '../../config';

interface SeenStatusBadgeProps {
  seenBy?: SeenByMap;
  /** Optional app-open delivery receipts (used for 3-stage progression: gray ✓ -> blue ✓ -> blue ✓✓) */
  deliveredBy?: SeenByMap;
  /** Filter receipts to a specific role (e.g., 'admin' for user-sent reports/issues, 'site' for admin-sent items) */
  filterRole?: UserRole;
  /** Optional specific assignee userId (used for targeted tasks) */
  expectedUserId?: string;
  /** Optional specific assignee name for clearer tooltip text */
  expectedUserName?: string;
  /** Text displayed in tooltip when no relevant viewer has seen the item yet */
  unseenLabel?: string;
  /** Optional item label displayed in the viewers modal header */
  entityTitle?: string;
  /** Compact mode */
  compact?: boolean;
  /**
   * When true, ALWAYS renders only a non-interactive single gray checkmark (✓)
   * with a neutral "تم الإرسال" tooltip — never revealing whether the admin saw it.
   */
  forceSingleCheck?: boolean;
  /**
   * When true (admin-sent items on Admin screen), uses 3-stage WhatsApp-style progression:
   * - App closed (not delivered/seen): 1 gray checkmark (✓)
   * - App open (delivered, not seen): 1 blue checkmark (✓) clickable for delivery log
   * - Opened tab (seen): 2 blue checkmarks (✓✓) clickable for viewers & delivery log
   */
  threeStageDelivery?: boolean;
  /** When true, displays the checkmark icon without opening the viewers modal on click */
  disableModal?: boolean;
  className?: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function isAdminAuthoredReport(
  report: { senderRole?: UserRole; senderId?: string; senderEmail?: string },
  users?: { id: string; role: UserRole; email?: string }[]
): boolean {
  if (report.senderRole === 'admin') return true;
  if (report.senderRole === 'site') return false;
  if (report.senderEmail && isSuperAdminEmail(report.senderEmail)) return true;
  if (users && report.senderId) {
    const match = users.find((u) => u.id === report.senderId);
    if (match) return match.role === 'admin';
  }
  return false;
}

export function formatSeenShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  const hours24 = date.getHours();
  const period = hours24 >= 12 ? 'م' : 'ص';
  const hours12 = hours24 % 12 || 12;
  const timeStr = `${hours12}:${pad2(date.getMinutes())} ${period}`;

  if (isSameDay) return `اليوم ${timeStr}`;
  if (isYesterday) return `أمس ${timeStr}`;
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)} · ${timeStr}`;
}

export function formatSeenFullDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const hours24 = date.getHours();
  const period = hours24 >= 12 ? 'م' : 'ص';
  const hours12 = hours24 % 12 || 12;
  const timeStr = `${hours12}:${pad2(date.getMinutes())} ${period}`;
  const dateStr = `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;

  return `${dateStr} · ${timeStr}`;
}

export function getFilteredSeenReceipts(
  seenBy?: SeenByMap,
  filterRole?: UserRole
): SeenReceipt[] {
  if (!seenBy || typeof seenBy !== 'object') return [];
  return Object.values(seenBy)
    .filter((entry): entry is SeenReceipt => {
      if (!entry || typeof entry !== 'object') return false;
      if (!entry.userId || !entry.seenAt) return false;
      if (filterRole && entry.role !== filterRole) return false;
      return true;
    })
    .sort((a, b) => a.seenAt.localeCompare(b.seenAt));
}

const getInitials = (name: string): string => {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '؟';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0]}${parts[1][0]}`;
};

export const SeenStatusBadge: React.FC<SeenStatusBadgeProps> = ({
  seenBy,
  deliveredBy,
  filterRole,
  expectedUserId,
  expectedUserName,
  unseenLabel,
  entityTitle,
  forceSingleCheck = false,
  threeStageDelivery = false,
  disableModal = false,
  className = ''
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const receipts = useMemo(
    () => (forceSingleCheck ? [] : getFilteredSeenReceipts(seenBy, filterRole)),
    [seenBy, filterRole, forceSingleCheck]
  );

  const deliveredReceipts = useMemo(
    () => (forceSingleCheck ? [] : getFilteredSeenReceipts(deliveredBy, filterRole)),
    [deliveredBy, filterRole, forceSingleCheck]
  );

  // Delivered-only list (users who opened the app and received it, but haven't opened the tab yet)
  const deliveredOnlyReceipts = useMemo(() => {
    if (deliveredReceipts.length === 0) return [];
    const seenIds = new Set(receipts.map((r) => r.userId));
    return deliveredReceipts.filter((r) => !seenIds.has(r.userId));
  }, [deliveredReceipts, receipts]);

  // If targeted to a specific user, prioritize showing their receipt if present
  const primaryReceipt = useMemo(() => {
    if (receipts.length === 0) return null;
    if (expectedUserId) {
      const target = receipts.find((r) => r.userId === expectedUserId);
      if (target) return target;
    }
    return receipts[receipts.length - 1];
  }, [receipts, expectedUserId]);

  const primaryDelivered = useMemo(() => {
    if (deliveredReceipts.length === 0) return null;
    if (expectedUserId) {
      const target = deliveredReceipts.find((r) => r.userId === expectedUserId);
      if (target) return target;
    }
    return deliveredReceipts[deliveredReceipts.length - 1];
  }, [deliveredReceipts, expectedUserId]);

  const isTargetSeen = expectedUserId
    ? receipts.some((r) => r.userId === expectedUserId)
    : receipts.length > 0;

  const isTargetDelivered = expectedUserId
    ? isTargetSeen || deliveredReceipts.some((r) => r.userId === expectedUserId)
    : isTargetSeen || deliveredReceipts.length > 0;

  useEffect(() => {
    if (!isModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen]);

  // Site-user privacy mode: always render a single neutral gray checkmark, never double-check or modal
  if (forceSingleCheck) {
    return (
      <span
        className={`inline-flex items-center justify-center text-slate-400 dark:text-slate-500 select-none ${className}`}
        title="تم الإرسال"
        aria-label="تم الإرسال"
      >
        <Check className="w-4 h-4 shrink-0 stroke-[2.25]" />
      </span>
    );
  }

  const isBlueSingleDelivered =
    threeStageDelivery && !isTargetSeen && receipts.length === 0 && isTargetDelivered;

  const resolvedUnseenLabel =
    unseenLabel ||
    (threeStageDelivery
      ? expectedUserName
        ? `تم الإرسال · لم يفتح ${expectedUserName} التطبيق بعد`
        : 'تم الإرسال · لم يفتح التطبيق بعد'
      : expectedUserName
        ? `لم يشاهدها ${expectedUserName} بعد`
        : filterRole === 'admin'
          ? 'بانتظار اطلاع الإدارة'
          : 'لم تُشاهد بعد');

  // Stage 1: Gray single checkmark (sent & app closed / not seen yet)
  if (!isTargetSeen && receipts.length === 0 && !isBlueSingleDelivered) {
    return (
      <span
        className={`inline-flex items-center justify-center text-slate-400 dark:text-slate-500 select-none ${className}`}
        title={resolvedUnseenLabel}
        aria-label={resolvedUnseenLabel}
      >
        <Check className="w-4 h-4 shrink-0 stroke-[2.25]" />
      </span>
    );
  }

  const latestSeenTime = primaryReceipt ? formatSeenShortTime(primaryReceipt.seenAt) : '';
  const latestDeliveredTime = primaryDelivered ? formatSeenShortTime(primaryDelivered.seenAt) : '';

  const badgeTooltip = isBlueSingleDelivered
    ? deliveredReceipts.length === 1
      ? `فاتح التطبيق · وصل إلى ${primaryDelivered?.userName || 'المستخدم'}${latestDeliveredTime ? ` · ${latestDeliveredTime}` : ''}`
      : `فاتح التطبيق · وصل إلى ${deliveredReceipts.length} أشخاص${latestDeliveredTime ? ` · ${latestDeliveredTime}` : ''}`
    : receipts.length === 1
      ? `شاهدها ${primaryReceipt?.userName || 'المستخدم'}${latestSeenTime ? ` · ${latestSeenTime}` : ''}`
      : `شاهدها ${receipts.length} أشخاص${latestSeenTime ? ` · آخر مشاهدة ${latestSeenTime}` : ''}`;

  const iconEl = isBlueSingleDelivered ? (
    <Check className="w-4 h-4 shrink-0 stroke-[2.4]" />
  ) : (
    <CheckCheck className="w-4 h-4 shrink-0 stroke-[2.4]" />
  );

  if (disableModal) {
    return (
      <span
        className={`inline-flex items-center justify-center text-sky-600 dark:text-[#38BDF8] select-none ${className}`}
        title={badgeTooltip}
        aria-label={badgeTooltip}
      >
        {iconEl}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setIsModalOpen(true);
        }}
        className={`inline-flex items-center justify-center text-sky-600 dark:text-[#38BDF8] hover:text-sky-700 dark:hover:text-sky-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60 rounded-md p-1 -m-1 ${className}`}
        title={badgeTooltip}
        aria-label={badgeTooltip}
      >
        {iconEl}
      </button>

      {isModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={(e) => {
              e.stopPropagation();
              setIsModalOpen(false);
            }}
            role="dialog"
            aria-modal="true"
            aria-label="سجل الوصول والمشاهدة"
          >
            <div
              className="bg-white dark:bg-slate-900 w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-safe"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {isBlueSingleDelivered ? (
                      <Check className="w-4.5 h-4.5 text-sky-600 dark:text-[#38BDF8] shrink-0 stroke-[2.4]" />
                    ) : (
                      <CheckCheck className="w-4.5 h-4.5 text-sky-600 dark:text-[#38BDF8] shrink-0" />
                    )}
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      سجل الوصول والمشاهدة
                    </h3>
                  </div>
                  {entityTitle && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                      {entityTitle}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                  aria-label="إغلاق"
                >
                  <X className="w-4.5 h-4.5" />
                </button>
              </div>

              {/* Viewers & Delivery List */}
              <div className="p-4 max-h-[65dvh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                {receipts.length > 0 && (
                  <>
                    <div className="pb-2.5 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <span>إجمالي من شاهدوه</span>
                      <span className="tabular-nums font-bold text-sky-600 dark:text-[#38BDF8]">
                        {receipts.length}{' '}
                        {receipts.length === 1 ? 'شخص' : receipts.length === 2 ? 'شخصان' : 'أشخاص'}
                      </span>
                    </div>

                    {receipts.map((entry, idx) => (
                      <div
                        key={`${entry.userId}-${entry.seenAt}`}
                        className="py-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0">
                            {getInitials(entry.userName)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                                {entry.userName}
                              </span>
                              {idx === 0 && receipts.length > 1 && (
                                <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 shrink-0">
                                  · أول مشاهدة
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {entry.role === 'admin' ? (
                                <>
                                  <ShieldCheck className="w-3 h-3 text-sky-600 dark:text-[#38BDF8] shrink-0" />
                                  <span>إدارة مراقبة الوثائق</span>
                                </>
                              ) : (
                                <>
                                  <User className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span>مهندس موقع</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="text-left shrink-0">
                          <div className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 dark:text-[#38BDF8] tabular-nums">
                            <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>{formatSeenShortTime(entry.seenAt)}</span>
                          </div>
                          <div className="flex items-center justify-end gap-1 text-[10px] text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
                            <Clock className="w-2.5 h-2.5 shrink-0" />
                            <span dir="ltr">{formatSeenFullDateTime(entry.seenAt)}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}

                {deliveredOnlyReceipts.length > 0 && (
                  <>
                    <div
                      className={`${receipts.length > 0 ? 'pt-3' : ''} pb-2.5 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400`}
                    >
                      <span>فتح التطبيق ولم يشاهد التبويب بعد</span>
                      <span className="tabular-nums font-bold text-sky-600 dark:text-[#38BDF8]">
                        {deliveredOnlyReceipts.length}
                      </span>
                    </div>
                    {deliveredOnlyReceipts.map((entry) => (
                      <div
                        key={`del-${entry.userId}-${entry.seenAt}`}
                        className="py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[11px] font-bold text-slate-600 dark:text-slate-300 shrink-0">
                            {getInitials(entry.userName)}
                          </div>
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                            {entry.userName}
                          </span>
                        </div>
                        <div className="text-left shrink-0">
                          <div className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 dark:text-[#38BDF8] tabular-nums">
                            <Check className="w-3.5 h-3.5 shrink-0 stroke-[2.4]" />
                            <span>{formatSeenShortTime(entry.seenAt)}</span>
                          </div>
                          <div className="flex items-center justify-end gap-1 text-[10px] text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
                            <Clock className="w-2.5 h-2.5 shrink-0" />
                            <span dir="ltr">{formatSeenFullDateTime(entry.seenAt)}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
