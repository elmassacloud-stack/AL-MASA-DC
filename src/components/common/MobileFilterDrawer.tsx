import React, { useState } from 'react';
import { ChevronDown, Filter, RotateCcw } from 'lucide-react';

interface MobileFilterDrawerProps {
  /** Number of currently active filters (excluding default "all" state) */
  activeCount?: number;
  /** Label shown on the mobile collapse button */
  label?: string;
  /** Optional quick summary text shown next to the label on mobile */
  summary?: string;
  /** Optional reset handler shown as a small reset button on mobile when activeCount > 0 */
  onReset?: () => void;
  /** Optional default expanded state on mobile (defaults to false so data stays visible first) */
  defaultOpenMobile?: boolean;
  /** Optional wrapper className for the outer container */
  className?: string;
  /** Filter content (always rendered cleanly on md+ desktop; collapsible on <md mobile) */
  children: React.ReactNode;
}

/**
 * Reusable mobile-only collapsible filter wrapper.
 * - On mobile (<768px): renders a sleek compact "تصفية وبحث" toggle bar with active filter count badge
 *   so data stays front-and-center; tapping expands all filter controls smoothly.
 * - On desktop/tablet (>=768px): transparently renders children without altering desktop layout.
 */
export const MobileFilterDrawer: React.FC<MobileFilterDrawerProps> = ({
  activeCount = 0,
  label = 'تصفية وبحث',
  summary,
  onReset,
  defaultOpenMobile = false,
  className = '',
  children
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpenMobile);

  return (
    <div className={className}>
      {/* Mobile-only compact toggle bar */}
      <div className="md:hidden flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          className={`flex-1 min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer touch-manipulation ${
            activeCount > 0 || isOpen
              ? 'bg-blue-50/80 dark:bg-[#24262D] border-blue-200 dark:border-[#3F434F] text-blue-700 dark:text-[#F8F9FA]'
              : 'bg-white dark:bg-[#131417] border-slate-200 dark:border-[#2A2B30] text-slate-700 dark:text-[#E8E9ED]'
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Filter className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{label}</span>
            {activeCount > 0 && (
              <span
                dir="ltr"
                className="font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-blue-600 dark:bg-[#323640] text-white dark:text-[#F8F9FA] dark:border dark:border-[#4D5160] text-[10px] font-extrabold leading-none shrink-0"
              >
                {activeCount}
              </span>
            )}
            {summary && !isOpen && (
              <span className="text-[10.5px] font-medium text-slate-500 dark:text-[#A3A6B0] truncate">
                · {summary}
              </span>
            )}
          </span>
          <ChevronDown
            className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {activeCount > 0 && onReset && (
          <button
            type="button"
            onClick={onReset}
            aria-label="إعادة ضبط الفلاتر"
            title="إعادة ضبط الفلاتر"
            className="min-h-[42px] min-w-[42px] px-2.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center cursor-pointer touch-manipulation shrink-0"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Collapsible body on mobile; always visible on md+ desktop */}
      <div className={`${isOpen ? 'block mt-2 md:mt-0' : 'hidden md:block'}`}>
        {children}
      </div>
    </div>
  );
};
