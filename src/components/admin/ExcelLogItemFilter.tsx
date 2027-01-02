import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  Filter,
  RotateCcw,
  Search,
  X
} from 'lucide-react';
import {
  ALL_LOG_ITEM_FILTER_CHILD_IDS,
  LOG_ITEM_FILTER_TREE,
  LogItemFilterChild,
  LogItemFilterCounts,
  LogItemFilterGroup
} from '../../utils/excelLogAnalytics';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';

interface IndeterminateCheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  ariaLabel: string;
}

const IndeterminateCheckbox: React.FC<IndeterminateCheckboxProps> = ({
  checked,
  indeterminate = false,
  onChange,
  ariaLabel
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <input
      ref={inputRef}
      type="checkbox"
      checked={checked}
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={ariaLabel}
      onChange={onChange}
      className="w-3.5 h-3.5 rounded border-[#CBD5E1] dark:border-[#3A3B44] text-[#2563EB] dark:text-[#D6D8DE] accent-[#2563EB] dark:accent-[#D6D8DE] focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 cursor-pointer shrink-0"
    />
  );
};

interface ExcelLogItemFilterPopoverProps {
  selectedItemIds: Set<string>;
  counts: LogItemFilterCounts;
  onToggleChild: (childId: string) => void;
  onToggleParent: (group: LogItemFilterGroup) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
}

export const ExcelLogItemFilterPopover: React.FC<ExcelLogItemFilterPopoverProps> = ({
  selectedItemIds,
  counts,
  onToggleChild,
  onToggleParent,
  onSelectAll,
  onClearAll
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedParents, setExpandedParents] = useState<Set<string>>(() => new Set(['IR', 'SD']));
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Close on outside click or Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const preparedQuery = useMemo(
    () => prepareSmartSearchQuery(searchQuery),
    [searchQuery]
  );

  const filteredTree = useMemo(() => {
    if (!preparedQuery.norm) {
      return LOG_ITEM_FILTER_TREE.map((group) => ({
        group,
        matchingChildren: group.children,
        forceExpand: false
      }));
    }

    const result: Array<{
      group: LogItemFilterGroup;
      matchingChildren: LogItemFilterChild[];
      forceExpand: boolean;
    }> = [];

    for (const group of LOG_ITEM_FILTER_TREE) {
      const parentMatches = matchesSmartSearch(preparedQuery, [
        group.code,
        group.englishName,
        group.arabicName
      ]);

      const matchingChildren = group.children.filter((child) =>
        matchesSmartSearch(preparedQuery, [
          child.id,
          child.label,
          ...child.searchAliases
        ])
      );

      if (parentMatches) {
        result.push({
          group,
          matchingChildren: group.children,
          forceExpand: true
        });
      } else if (matchingChildren.length > 0) {
        result.push({
          group,
          matchingChildren,
          forceExpand: true
        });
      }
    }

    return result;
  }, [preparedQuery]);

  const toggleExpandParent = (parentId: string) => {
    setExpandedParents((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) {
        next.delete(parentId);
      } else {
        next.add(parentId);
      }
      return next;
    });
  };

  const activeCount = selectedItemIds.size;
  const allSelected =
    activeCount > 0 && activeCount === ALL_LOG_ITEM_FILTER_CHILD_IDS.length;

  return (
    <div className="relative min-w-0" ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-lg border text-[11px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
          activeCount > 0
            ? 'bg-[#EFF6FF] dark:bg-[#1E2027] border-[#BFDBFE] dark:border-[#3F434F] text-[#1D4ED8] dark:text-[#D6D8DE]'
            : 'bg-white dark:bg-[#1A1B1F] border-[#E2E8F0] dark:border-[#2A2B30] text-[#475569] dark:text-[#F4F4F6] hover:bg-[#EFF6FF] dark:hover:bg-[#222329] hover:border-[#BFDBFE] dark:hover:border-[#555A69] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA]'
        }`}
      >
        <Filter className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">فلتر البنود</span>
        {activeCount > 0 && (
          <span
            dir="ltr"
            className="font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#2563EB] dark:bg-[#24262D] dark:border dark:border-[#3F434F] text-white dark:text-[#F8F9FA] text-[9.5px] sm:text-[10px] font-extrabold leading-none"
          >
            {activeCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="فلتر البنود"
          className="fixed inset-x-3 top-20 sm:inset-auto sm:absolute sm:left-0 sm:top-full sm:mt-2 sm:w-[370px] z-40 bg-white dark:bg-[#131417] border border-[#E2E8F0] dark:border-[#2A2B30] rounded-xl shadow-xl dark:shadow-black/60 p-3 space-y-2.5"
        >
          {/* Popover Header */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0] dark:border-[#2A2B30]">
            <div className="flex items-center gap-1.5 min-w-0">
              <Filter className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#D6D8DE] shrink-0" />
              <span className="text-xs font-extrabold text-[#0F172A] dark:text-[#F4F4F6] truncate">
                فلتر البنود والتخصصات
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="إغلاق قائمة فلتر البنود"
              className="p-1 rounded-md text-[#64748B] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F4F4F6] hover:bg-[#F1F5F9] dark:hover:bg-[#1E1F24] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] dark:text-[#A3A6B0] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث سريع (مثل IR، ARCH، SURVEY، NCR...)"
              className="w-full h-8 pr-8 pl-7 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1B1F] border border-[#E2E8F0] dark:border-[#2A2B30] text-xs text-[#0F172A] dark:text-[#F4F4F6] placeholder:text-[#94A3B8] dark:placeholder:text-[#7A7D87] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 dark:focus:ring-[#555A69]/40 focus:border-[#2563EB] dark:focus:border-[#555A69]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="مسح البحث"
                className="absolute left-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F4F4F6] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Quick Actions: Select All + Clear Filter */}
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onSelectAll}
                disabled={allSelected}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] dark:border-[#2A2B30] bg-[#F8FAFC] dark:bg-[#1A1B1F] hover:border-[#BFDBFE] dark:hover:border-[#555A69] text-[#0F172A] dark:text-[#F4F4F6] hover:text-[#1D4ED8] dark:hover:text-[#F8F9FA] font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <CheckSquare className="w-3 h-3" />
                <span>تحديد الكل</span>
              </button>
              <button
                type="button"
                onClick={onClearAll}
                disabled={activeCount === 0}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] dark:border-[#2A2B30] bg-[#F8FAFC] dark:bg-[#1A1B1F] hover:border-rose-300 dark:hover:border-rose-500/40 text-[#475569] dark:text-[#A3A6B0] hover:text-rose-600 dark:hover:text-rose-400 font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <RotateCcw className="w-3 h-3" />
                <span>مسح التصفية</span>
              </button>
            </div>
            <span className="font-mono tabular-nums text-[10.5px] font-semibold text-[#64748B] dark:text-[#A3A6B0]">
              {activeCount > 0 ? `${activeCount} نشط` : 'الكل معروض'}
            </span>
          </div>

          {/* Collapsible Hierarchical Tree */}
          <div className="max-h-72 sm:max-h-80 overflow-y-auto space-y-1 pl-1">
            {filteredTree.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#64748B] dark:text-[#A3A6B0]">
                لا توجد بنود مطابقة للبحث «{searchQuery}»
              </div>
            ) : (
              filteredTree.map(({ group, matchingChildren, forceExpand }) => {
                const selectedChildrenCount = group.children.filter((c) =>
                  selectedItemIds.has(c.id)
                ).length;
                const isAllChecked =
                  group.children.length > 0 &&
                  selectedChildrenCount === group.children.length;
                const isIndeterminate =
                  selectedChildrenCount > 0 &&
                  selectedChildrenCount < group.children.length;
                const isExpanded = forceExpand || expandedParents.has(group.id);
                const parentRecordCount = counts.byParent[group.id] || 0;

                return (
                  <div
                    key={group.id}
                    className="rounded-lg border border-transparent hover:border-[#F1F5F9] dark:hover:border-[#2A2B30] transition-colors"
                  >
                    {/* Parent Row */}
                    <div
                      className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg transition-colors ${
                        isAllChecked || isIndeterminate
                          ? 'bg-[#EFF6FF]/70 dark:bg-[#1E2027]'
                          : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1A1B1F]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => toggleExpandParent(group.id)}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `طي ${group.code}` : `فتح ${group.code}`}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#64748B] dark:text-[#A3A6B0] hover:text-[#0F172A] dark:hover:text-[#F8F9FA] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer shrink-0"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronLeft className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <IndeterminateCheckbox
                          checked={isAllChecked}
                          indeterminate={isIndeterminate}
                          onChange={() => onToggleParent(group)}
                          ariaLabel={`تحديد مجموعة ${group.code}`}
                        />

                        <button
                          type="button"
                          onClick={() => toggleExpandParent(group.id)}
                          className="flex items-center gap-1.5 min-w-0 flex-1 text-right cursor-pointer"
                        >
                          <span
                            dir="ltr"
                            className={`font-mono text-xs font-extrabold shrink-0 ${
                              isAllChecked || isIndeterminate
                                ? 'text-[#1D4ED8] dark:text-[#D6D8DE]'
                                : 'text-[#0F172A] dark:text-[#F4F4F6]'
                            }`}
                          >
                            {group.code}
                          </span>
                          <span className="text-[10.5px] text-[#64748B] dark:text-[#A3A6B0] truncate">
                            {group.englishName}
                          </span>
                        </button>
                      </div>

                      <span
                        dir="ltr"
                        className={`font-mono tabular-nums text-[11px] font-bold shrink-0 ${
                          parentRecordCount > 0
                            ? isAllChecked || isIndeterminate
                              ? 'text-[#1D4ED8] dark:text-[#D6D8DE]'
                              : 'text-[#475569] dark:text-[#D6D8DE]'
                            : 'text-[#94A3B8] dark:text-[#52545C]'
                        }`}
                      >
                        ({parentRecordCount.toLocaleString('en-US')})
                      </span>
                    </div>

                    {/* Sub-Items List */}
                    {isExpanded && (
                      <div className="mr-5 pr-2.5 my-1 border-r border-[#E2E8F0] dark:border-[#2A2B30] space-y-0.5">
                        {matchingChildren.map((child) => {
                          const isChecked = selectedItemIds.has(child.id);
                          const childCount = counts.byChild[child.id] || 0;

                          return (
                            <label
                              key={child.id}
                              className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md cursor-pointer transition-colors ${
                                isChecked
                                  ? 'bg-[#EFF6FF]/70 dark:bg-[#1E2027]'
                                  : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1A1B1F]'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <IndeterminateCheckbox
                                  checked={isChecked}
                                  onChange={() => onToggleChild(child.id)}
                                  ariaLabel={`تحديد ${child.label}`}
                                />
                                <span
                                  dir="ltr"
                                  className={`font-mono text-[11.5px] font-semibold truncate ${
                                    isChecked
                                      ? 'text-[#1D4ED8] dark:text-[#D6D8DE] font-bold'
                                      : 'text-[#334155] dark:text-[#E8E9ED]'
                                  }`}
                                >
                                  {child.label}
                                </span>
                              </div>
                              <span
                                dir="ltr"
                                className={`font-mono tabular-nums text-[10.5px] shrink-0 ${
                                  childCount > 0
                                    ? isChecked
                                      ? 'text-[#1D4ED8] dark:text-[#D6D8DE] font-bold'
                                      : 'text-[#64748B] dark:text-[#A3A6B0] font-semibold'
                                    : 'text-[#CBD5E1] dark:text-[#52545C]'
                                }`}
                              >
                                ({childCount.toLocaleString('en-US')})
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface ExcelLogActiveItemChipsProps {
  selectedItemIds: Set<string>;
  counts: LogItemFilterCounts;
  onRemoveParent: (group: LogItemFilterGroup) => void;
  onRemoveChild: (childId: string) => void;
  onClearAll: () => void;
}

export const ExcelLogActiveItemChips: React.FC<ExcelLogActiveItemChipsProps> = ({
  selectedItemIds,
  counts,
  onRemoveParent,
  onRemoveChild,
  onClearAll
}) => {
  const chips = useMemo(() => {
    if (selectedItemIds.size === 0) return [];
    const items: Array<
      | { kind: 'parent'; id: string; label: string; count: number; group: LogItemFilterGroup }
      | { kind: 'child'; id: string; label: string; count: number }
    > = [];

    for (const group of LOG_ITEM_FILTER_TREE) {
      const selectedInGroup = group.children.filter((c) => selectedItemIds.has(c.id));
      if (selectedInGroup.length === 0) continue;
      if (selectedInGroup.length === group.children.length) {
        items.push({
          kind: 'parent',
          id: `parent-${group.id}`,
          label: `${group.code} (الكل)`,
          count: counts.byParent[group.id] || 0,
          group
        });
      } else {
        for (const child of selectedInGroup) {
          items.push({
            kind: 'child',
            id: child.id,
            label: child.label,
            count: counts.byChild[child.id] || 0
          });
        }
      }
    }
    return items;
  }, [selectedItemIds, counts]);

  if (chips.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="البنود المختارة في التصفية"
      className="bg-white dark:bg-[#131417] border border-[#BFDBFE] dark:border-[#3F434F] rounded-xl px-3 py-2 flex flex-wrap items-center gap-1.5 sm:gap-2"
    >
      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#1D4ED8] dark:text-[#D6D8DE] shrink-0 ml-1">
        <Filter className="w-3 h-3" />
        <span>البنود النشطة:</span>
      </span>

      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          onClick={() =>
            chip.kind === 'parent'
              ? onRemoveParent(chip.group)
              : onRemoveChild(chip.id)
          }
          title={`إزالة فلتر ${chip.label}`}
          className="group inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-[#BFDBFE] dark:border-[#3F434F] bg-[#EFF6FF] dark:bg-[#1E2027] hover:bg-[#DBEAFE] dark:hover:bg-[#2C2F38] text-[#1E40AF] dark:text-[#D6D8DE] text-[11px] font-bold transition-colors cursor-pointer"
        >
          <span dir="ltr" className="font-mono font-extrabold">
            {chip.label}
          </span>
          <span
            dir="ltr"
            className="font-mono tabular-nums text-[10px] opacity-80"
          >
            ({chip.count.toLocaleString('en-US')})
          </span>
          <X className="w-3 h-3 opacity-75 group-hover:opacity-100 shrink-0" />
        </button>
      ))}

      <button
        type="button"
        onClick={onClearAll}
        className="mr-auto inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold text-[#64748B] dark:text-[#A3A6B0] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer whitespace-nowrap"
      >
        <RotateCcw className="w-3 h-3" />
        <span>مسح التصفية</span>
      </button>
    </div>
  );
};
