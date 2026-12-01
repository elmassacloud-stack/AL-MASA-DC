import React, { useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import { dataService } from '../../services/dataService';

export type PaginatedCollectionName =
  | 'reports'
  | 'issues'
  | 'tasks'
  | 'executedWorks'
  | 'siteDeliverables';

interface LoadOlderButtonProps {
  collectionName: PaginatedCollectionName;
  label?: string;
  pageSize?: number;
}

export const LoadOlderButton: React.FC<LoadOlderButtonProps> = ({
  collectionName,
  label = 'تحميل سجلات أقدم',
  pageSize = 50
}) => {
  const [loading, setLoading] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  const [lastLoadedCount, setLastLoadedCount] = useState<number | null>(null);

  const handleLoadOlder = async () => {
    if (loading || exhausted) return;
    setLoading(true);
    try {
      const added = await dataService.loadOlderCollectionItems(collectionName, pageSize);
      if (added === 0) {
        setExhausted(true);
        setLastLoadedCount(0);
      } else {
        setLastLoadedCount(added);
      }
    } catch {
      // Errors are handled/logged inside dataService
    } finally {
      setLoading(false);
    }
  };

  if (exhausted) {
    return (
      <div className="flex justify-center pt-2">
        <span className="text-xs font-medium text-slate-400 dark:text-slate-500">
          تم عرض جميع السجلات الأقدم المتاحة
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1.5 pt-2">
      <button
        type="button"
        onClick={handleLoadOlder}
        disabled={loading}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-blue-400 dark:hover:border-blue-600 disabled:opacity-60 transition-colors cursor-pointer shadow-2xs"
      >
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        ) : (
          <History className="w-4 h-4 text-blue-600 dark:text-blue-400" />
        )}
        <span>{loading ? 'جاري تحميل السجلات الأقدم...' : label}</span>
      </button>
      {lastLoadedCount !== null && lastLoadedCount > 0 && (
        <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
          تم تحميل {lastLoadedCount} سجل إضافي
        </span>
      )}
    </div>
  );
};
