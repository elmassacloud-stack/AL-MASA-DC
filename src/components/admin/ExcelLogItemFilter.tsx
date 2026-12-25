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
      className="w-3.5 h-3.5 rounded border-[#CBD5E1] dark:border-[#3A3A3A] text-[#F97316] dark:text-[#F5B301] accent-[#F97316] dark:accent-[#F5B301] focus:ring-2 focus:ring-[#F97316]/30 dark:focus:ring-[#F5B301]/30 cursor-pointer shrink-0"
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

  const normalizedQuery = searchQuery.trim().toLowerCase().replace(/[\s_-]+/g, '');

  const filteredTree = useMemo(() => {
    if (!normalizedQuery) {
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
      const parentHaystack = [group.code, group.englishName, group.arabicName]
        .join(' ')
        .toLowerCase()
        .replace(/[\s_-]+/g, '');
      const parentMatches = parentHaystack.includes(normalizedQuery);

      const matchingChildren = group.children.filter((child) => {
        const childHaystack = [child.id, child.label, ...child.searchAliases]
          .join(' ')
          .toLowerCase()
          .replace(/[\s_-]+/g, '');
        return childHaystack.includes(normalizedQuery);
      });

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
  }, [normalizedQuery]);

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
        className={`inline-flex items-center justify-center gap-1 sm:gap-2 h-7 sm:h-9 px-2 sm:px-3 rounded-md sm:rounded-lg border text-[10px] sm:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
          activeCount > 0
            ? 'bg-[#FFF7ED] dark:bg-[#F5B301]/12 border-[#FED7AA] dark:border-[#F5B301]/45 text-[#EA580C] dark:text-[#F5B301]'
            : 'bg-white dark:bg-[#1A1A1A] border-[#E2E8F0] dark:border-[#262626] text-[#475569] dark:text-[#F4F4F5] hover:bg-[#FFF7ED] dark:hover:bg-[#222222] hover:border-[#FED7AA] dark:hover:border-[#F5B301]/35 hover:text-[#EA580C] dark:hover:text-[#F5B301]'
        }`}
      >
        <Filter className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span className="truncate">فلتر البنود</span>
        {activeCount > 0 && (
          <span
            dir="ltr"
            className="font-mono tabular-nums px-1.5 py-0.5 rounded bg-[#F97316] dark:bg-[#F5B301] text-white dark:text-[#0A0A0A] text-[9px] sm:text-[10px] font-extrabold leading-none"
          >
            {activeCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="فلتر البنود"
          className="absolute right-0 sm:right-auto sm:left-0 mt-2 w-[calc(100vw-1.5rem)] max-w-[360px] sm:w-[370px] z-40 bg-white dark:bg-[#121212] border border-[#E2E8F0] dark:border-[#2A2A2A] rounded-xl shadow-xl dark:shadow-black/60 p-3 space-y-2.5"
        >
          {/* Popover Header */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0] dark:border-[#262626]">
            <div className="flex items-center gap-1.5 min-w-0">
              <Filter className="w-3.5 h-3.5 text-[#F97316] dark:text-[#F5B301] shrink-0" />
              <span className="text-xs font-extrabold text-[#0F172A] dark:text-[#F4F4F5] truncate">
                فلتر البنود والتخصصات
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="إغلاق قائمة فلتر البنود"
              className="p-1 rounded-md text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-[#F4F4F5] hover:bg-[#F1F5F9] dark:hover:bg-[#1E1E1E] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] dark:text-[#A1A1AA] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث سريع (مثل IR، ARCH، SURVEY، NCR...)"
              className="w-full h-8 pr-8 pl-7 rounded-lg bg-[#F8FAFC] dark:bg-[#1A1A1A] border border-[#E2E8F0] dark:border-[#2A2A2A] text-xs text-[#0F172A] dark:text-[#F4F4F5] placeholder:text-[#94A3B8] dark:placeholder:text-[#71717A] focus:outline-none focus:ring-2 focus:ring-[#F97316]/30 dark:focus:ring-[#F5B301]/30 focus:border-[#F97316] dark:focus:border-[#F5B301]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="مسح البحث"
                className="absolute left-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F4F4F5] cursor-pointer"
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
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] dark:border-[#2A2A2A] bg-[#F8FAFC] dark:bg-[#1A1A1A] hover:border-[#FED7AA] dark:hover:border-[#F5B301]/40 text-[#0F172A] dark:text-[#F4F4F5] hover:text-[#EA580C] dark:hover:text-[#F5B301] font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <CheckSquare className="w-3 h-3" />
                <span>تحديد الكل</span>
              </button>
              <button
                type="button"
                onClick={onClearAll}
                disabled={activeCount === 0}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] dark:border-[#2A2A2A] bg-[#F8FAFC] dark:bg-[#1A1A1A] hover:border-rose-300 dark:hover:border-rose-500/40 text-[#475569] dark:text-[#A1A1AA] hover:text-rose-600 dark:hover:text-rose-400 font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <RotateCcw className="w-3 h-3" />
                <span>مسح التصفية</span>
              </button>
            </div>
            <span className="font-mono tabular-nums text-[10.5px] font-semibold text-[#64748B] dark:text-[#A1A1AA]">
              {activeCount > 0 ? `${activeCount} نشط` : 'الكل معروض'}
            </span>
          </div>

          {/* Collapsible Hierarchical Tree */}
          <div className="max-h-72 sm:max-h-80 overflow-y-auto space-y-1 pl-1">
            {filteredTree.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#64748B] dark:text-[#A1A1AA]">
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
                    className="rounded-lg border border-transparent hover:border-[#F1F5F9] dark:hover:border-[#242424] transition-colors"
                  >
                    {/* Parent Row */}
                    <div
                      className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg transition-colors ${
                        isAllChecked || isIndeterminate
                          ? 'bg-[#FFF7ED]/70 dark:bg-[#F5B301]/10'
                          : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1A1A1A]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => toggleExpandParent(group.id)}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `طي ${group.code}` : `فتح ${group.code}`}
                          className="w-5 h-5 rounded flex items-center justify-center text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-[#F5B301] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer shrink-0"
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
                                ? 'text-[#EA580C] dark:text-[#F5B301]'
                                : 'text-[#0F172A] dark:text-[#F4F4F5]'
                            }`}
                          >
                            {group.code}
                          </span>
                          <span className="text-[10.5px] text-[#64748B] dark:text-[#A1A1AA] truncate">
                            {group.englishName}
                          </span>
                        </button>
                      </div>

                      <span
                        dir="ltr"
                        className={`font-mono tabular-nums text-[11px] font-bold shrink-0 ${
                          parentRecordCount > 0
                            ? isAllChecked || isIndeterminate
                              ? 'text-[#EA580C] dark:text-[#F5B301]'
                              : 'text-[#475569] dark:text-[#D4D4D8]'
                            : 'text-[#94A3B8] dark:text-[#52525B]'
                        }`}
                      >
                        ({parentRecordCount.toLocaleString('en-US')})
                      </span>
                    </div>

                    {/* Sub-Items List */}
                    {isExpanded && (
                      <div className="mr-5 pr-2.5 my-1 border-r border-[#E2E8F0] dark:border-[#2A2A2A] space-y-0.5">
                        {matchingChildren.map((child) => {
                          const isChecked = selectedItemIds.has(child.id);
                          const childCount = counts.byChild[child.id] || 0;

                          return (
                            <label
                              key={child.id}
                              className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md cursor-pointer transition-colors ${
                                isChecked
                                  ? 'bg-[#FFF7ED]/70 dark:bg-[#F5B301]/10'
                                  : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1A1A1A]'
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
                                      ? 'text-[#EA580C] dark:text-[#F5B301] font-bold'
                                      : 'text-[#334155] dark:text-[#E4E4E7]'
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
                                      ? 'text-[#EA580C] dark:text-[#F5B301] font-bold'
                                      : 'text-[#64748B] dark:text-[#A1A1AA] font-semibold'
                                    : 'text-[#CBD5E1] dark:text-[#52525B]'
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
      className="bg-white dark:bg-[#141414] border border-[#FED7AA] dark:border-[#F5B301]/30 rounded-xl px-3 py-2 flex flex-wrap items-center gap-1.5 sm:gap-2"
    >
      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#EA580C] dark:text-[#F5B301] shrink-0 ml-1">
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
          className="group inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-[#FED7AA] dark:border-[#F5B301]/35 bg-[#FFF7ED] dark:bg-[#F5B301]/12 hover:bg-[#FFEDD5] dark:hover:bg-[#F5B301]/20 text-[#C2410C] dark:text-[#F5B301] text-[11px] font-bold transition-colors cursor-pointer"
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
        className="mr-auto inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold text-[#64748B] dark:text-[#A1A1AA] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer whitespace-nowrap"
      >
        <RotateCcw className="w-3 h-3" />
        <span>مسح التصفية</span>
      </button>
    </div>
  );
};
