import React from 'react';
import { Loader2, XCircle, Gauge, Clock } from 'lucide-react';
import { formatFileSize } from '../../utils/pdfUtils';
import { formatUploadSpeed, formatEtaArabic } from '../../services/r2Storage';

export interface UploadProgressCardProps {
  label: string;
  percent: number;
  uploadedBytes?: number;
  totalBytes?: number;
  bytesPerSecond?: number;
  etaSeconds?: number;
  canCancel?: boolean;
  onCancel?: () => void;
  compact?: boolean;
}

export const UploadProgressCard: React.FC<UploadProgressCardProps> = ({
  label,
  percent,
  uploadedBytes,
  totalBytes,
  bytesPerSecond,
  etaSeconds,
  canCancel = true,
  onCancel,
  compact = false
}) => {
  const safePercent = Math.min(100, Math.max(0, Math.round(percent)));
  const speedText = formatUploadSpeed(bytesPerSecond);
  const etaText = formatEtaArabic(etaSeconds);
  const hasBytes = typeof totalBytes === 'number' && totalBytes > 0;

  return (
    <div
      className={`${
        compact ? 'p-3 rounded-xl space-y-2' : 'p-4 rounded-2xl space-y-2.5'
      } bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 shadow-xs`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-blue-800 dark:text-blue-200 min-w-0">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="truncate">{label}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="px-2.5 py-0.5 rounded-lg bg-blue-600 text-white text-xs font-extrabold font-mono">
            {safePercent}%
          </span>

          {canCancel && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/70 dark:hover:bg-rose-900/70 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
              title="إلغاء الرفع"
            >
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              <span>إلغاء الرفع</span>
            </button>
          )}
        </div>
      </div>

      <div
        role="progressbar"
        aria-label="نسبة التقدم في رفع الملف"
        aria-valuenow={safePercent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="w-full h-3 bg-blue-100 dark:bg-slate-800 rounded-full overflow-hidden border border-blue-200/80 dark:border-slate-700"
      >
        <div
          className="h-full bg-gradient-to-l from-blue-600 via-blue-500 to-cyan-500 transition-all duration-200 rounded-full"
          style={{ width: `${safePercent}%` }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
        {hasBytes && (
          <span className="font-mono" dir="ltr">
            {formatFileSize(Math.min(totalBytes!, uploadedBytes ?? 0))} / {formatFileSize(totalBytes!)}
          </span>
        )}

        <div className="flex flex-wrap items-center gap-3 mr-auto">
          {speedText && (
            <span
              className="inline-flex items-center gap-1 font-mono text-blue-700 dark:text-blue-300"
              dir="ltr"
            >
              <Gauge className="w-3.5 h-3.5 shrink-0" />
              <span>{speedText}</span>
            </span>
          )}
          {etaText && (
            <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
              <Clock className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
              <span>{etaText}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
