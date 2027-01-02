import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileCode2,
  Loader2,
  X
} from 'lucide-react';
import {
  fetchR2FileBlob,
  getR2PresignedDownloadUrl,
  ProjectArchiveFileItem
} from '../../services/r2Storage';
import { formatFileSize } from '../../utils/pdfUtils';

interface ExcelPreviewSheet {
  name: string;
  rows: string[][];
}

interface ParsedArchiveMeta {
  matched: boolean;
  type?: 'IR' | 'SUB';
  discipline?: string;
  serial?: string;
  rev?: string;
}

type PreviewKind = 'pdf' | 'image' | 'excel' | 'unsupported';

interface ArchiveFilePreviewModalProps {
  file: ProjectArchiveFileItem | null;
  onClose: () => void;
  onDownloadError?: (message: string) => void;
}

function getFileExtension(fileName: string): string {
  const idx = (fileName || '').lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
}

function parseArchiveFileNameMeta(fileName: string): ParsedArchiveMeta {
  const dotIdx = (fileName || '').lastIndexOf('.');
  const stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  const match = stem.match(
    /^(IR|SUB)(?:MITTAL)?[_\-\s]+(ARCH|CIVIL|STR|ELEC|MECH|MEP)[_\-\s]+(\d{1,6})(?:[_\-\s]+(?:REV|R)?(\d{1,3}))?(?:$|[_\-\s(])/i
  );
  if (!match) return { matched: false };
  const rawType = match[1].toUpperCase();
  return {
    matched: true,
    type: rawType.startsWith('SUB') ? 'SUB' : 'IR',
    discipline: match[2].toUpperCase(),
    serial: match[3],
    rev: match[4]
  };
}

/**
 * Shared R2 archive file preview modal used by both "أرشيف المشروع" (IN button)
 * and "شيت اللوج" (unified SCAN button for pilot project "تجربة" / Admin only).
 */
export const ArchiveFilePreviewModal: React.FC<ArchiveFilePreviewModalProps> = ({
  file,
  onClose,
  onDownloadError
}) => {
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<PreviewKind>('unsupported');
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [excelSheets, setExcelSheets] = useState<ExcelPreviewSheet[] | null>(null);
  const [activeSheetIndex, setActiveSheetIndex] = useState(0);

  const parsedMeta = useMemo(
    () => (file ? parseArchiveFileNameMeta(file.fileName) : null),
    [file]
  );

  useEffect(() => {
    let cancelled = false;
    let localUrl: string | null = null;

    if (!file) {
      setLoading(false);
      setError(null);
      setObjectUrl(null);
      setExcelSheets(null);
      return;
    }

    const ext = getFileExtension(file.fileName);
    const nextKind: PreviewKind =
      ext === 'pdf'
        ? 'pdf'
        : ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)
          ? 'image'
          : ['xlsx', 'xls', 'xlsm', 'csv'].includes(ext)
            ? 'excel'
            : 'unsupported';

    setKind(nextKind);
    setError(null);
    setObjectUrl(null);
    setExcelSheets(null);
    setActiveSheetIndex(0);

    if (nextKind === 'unsupported') {
      setLoading(false);
      return;
    }

    setLoading(true);

    const load = async () => {
      try {
        const fallbackMime =
          nextKind === 'pdf'
            ? 'application/pdf'
            : nextKind === 'image'
              ? `image/${ext === 'jpg' ? 'jpeg' : ext}`
              : 'application/octet-stream';

        const blob = await fetchR2FileBlob(file.key, {
          fileName: file.fileName,
          fallbackMimeType: fallbackMime
        });

        if (cancelled) return;

        if (nextKind === 'excel') {
          const [buffer, XLSX] = await Promise.all([blob.arrayBuffer(), import('xlsx')]);
          if (cancelled) return;
          const workbook = XLSX.read(buffer, { type: 'array' });
          const sheets: ExcelPreviewSheet[] = workbook.SheetNames.slice(0, 12).map((sheetName) => {
            const sheet = workbook.Sheets[sheetName];
            const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
              header: 1,
              defval: '',
              blankrows: false
            });
            const rows = rawRows.slice(0, 150).map((r) =>
              (Array.isArray(r) ? r : []).slice(0, 20).map((cell) =>
                cell === null || cell === undefined ? '' : String(cell)
              )
            );
            return { name: sheetName, rows };
          });
          setExcelSheets(sheets);
          setLoading(false);
          return;
        }

        const typedBlob =
          nextKind === 'pdf' && blob.type !== 'application/pdf'
            ? new Blob([blob], { type: 'application/pdf' })
            : blob;
        localUrl = URL.createObjectURL(typedBlob);
        setObjectUrl(localUrl);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.message ? err.message : 'تعذر معاينة هذا الملف حالياً.';
        setError(msg);
        setLoading(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
      if (localUrl) {
        URL.revokeObjectURL(localUrl);
      }
    };
  }, [file]);

  const handleDownload = async () => {
    if (!file || downloading) return;
    setDownloading(true);
    try {
      if (objectUrl) {
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = file.fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
      const downloadUrl = await getR2PresignedDownloadUrl(file.key, {
        fileName: file.fileName,
        download: true
      });
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = file.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      onDownloadError?.('تعذر تحميل الملف من Cloudflare R2.');
    } finally {
      setDownloading(false);
    }
  };

  if (!file) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-5xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                className="font-mono text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate"
                dir="ltr"
              >
                {file.fileName}
              </h3>
              {parsedMeta?.matched && (
                <div className="inline-flex items-center gap-1">
                  {parsedMeta.type && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                      {parsedMeta.type}
                    </span>
                  )}
                  {parsedMeta.discipline && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800">
                      {parsedMeta.discipline}
                    </span>
                  )}
                  {parsedMeta.serial && (
                    <span
                      className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                      dir="ltr"
                    >
                      #{parsedMeta.serial}
                    </span>
                  )}
                  {parsedMeta.rev && (
                    <span
                      className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300"
                      dir="ltr"
                    >
                      Rev {parsedMeta.rev}
                    </span>
                  )}
                </div>
              )}
            </div>
            <p
              className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate"
              dir="ltr"
            >
              {file.folderPath} • {formatFileSize(file.size)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownload()}
              className="px-3 py-1.5 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>تحميل</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المعاينة"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-auto bg-slate-50 dark:bg-slate-950 min-h-[380px] flex flex-col">
          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-10 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
              <p className="text-xs sm:text-sm font-bold">
                جاري تحميل المعاينة من Cloudflare R2...
              </p>
            </div>
          ) : error ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-10 text-center">
              <AlertCircle className="w-9 h-9 text-rose-500" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{error}</p>
              <button
                type="button"
                onClick={() => void handleDownload()}
                className="px-4 py-2 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تحميل الملف بدلاً من المعاينة</span>
              </button>
            </div>
          ) : kind === 'pdf' && objectUrl ? (
            <iframe
              src={objectUrl}
              title={file.fileName}
              className="w-full h-[75vh] border-0 bg-white"
            />
          ) : kind === 'image' && objectUrl ? (
            <div className="flex-1 flex items-center justify-center p-4">
              <img
                src={objectUrl}
                alt={file.fileName}
                className="max-w-full max-h-[74vh] object-contain rounded-xl shadow-md"
              />
            </div>
          ) : kind === 'excel' && excelSheets ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              {excelSheets.length > 1 && (
                <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap gap-1.5">
                  {excelSheets.map((sheet, idx) => (
                    <button
                      key={sheet.name}
                      type="button"
                      onClick={() => setActiveSheetIndex(idx)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                        activeSheetIndex === idx
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {sheet.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex-1 overflow-auto p-4">
                {(() => {
                  const activeSheet = excelSheets[activeSheetIndex];
                  if (!activeSheet || activeSheet.rows.length === 0) {
                    return (
                      <p className="text-center text-xs text-slate-500 py-8">هذه الورقة فارغة.</p>
                    );
                  }
                  return (
                    <table className="w-full text-xs border-collapse bg-white dark:bg-slate-900 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">
                      <tbody>
                        {activeSheet.rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={
                              rIdx === 0
                                ? 'bg-slate-100 dark:bg-slate-800 font-bold text-slate-900 dark:text-slate-100'
                                : 'border-t border-slate-100 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                            }
                          >
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-2.5 py-2 border-l border-slate-100 dark:border-slate-800 max-w-[240px] truncate"
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })()}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-10 text-center">
              <FileCode2 className="w-11 h-11 text-blue-500" />
              <div className="space-y-1 max-w-md">
                <p className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
                  المعاينة المباشرة غير مدعومة لهذا النوع من الملفات داخل المتصفح
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  يمكنك تحميل الملف مباشرة على جهازك لفتحه بالبرنامج المخصص (مثل AutoCAD أو Word أو برامج الضغط).
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDownload()}
                className="px-4 py-2.5 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تحميل الملف الآن</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
