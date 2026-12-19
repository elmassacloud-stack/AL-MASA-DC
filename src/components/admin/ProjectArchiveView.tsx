import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Download,
  Eye,
  FileArchive,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderArchive,
  FolderOpen,
  FolderTree,
  Loader2,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { Project, UserProfile } from '../../types';
import {
  deleteR2Object,
  fetchR2FileBlob,
  getR2PresignedDownloadUrl,
  isR2UploadAbortedError,
  listProjectArchiveFiles,
  ProjectArchiveFileItem,
  R2UploadProgressMeta,
  uploadProjectArchiveFile
} from '../../services/r2Storage';
import {
  canAccessProjectArchive,
  canUserEdit,
  resolveArchiveProjectCode
} from '../../utils/accessControl';
import { formatFileSize } from '../../utils/pdfUtils';
import { UploadProgressCard } from '../common/UploadProgressCard';
import { ProjectArchiveSmartLogTable } from './ProjectArchiveSmartLogTable';

interface ProjectArchiveViewProps {
  currentUser: UserProfile;
  project: Project;
}

interface FolderNode {
  name: string;
  path: string;
  children: FolderNode[];
}

export interface ParsedArchiveMeta {
  matched: boolean;
  type?: 'IR' | 'SUB';
  discipline?: string;
  serial?: string;
  rev?: string;
}

interface ExcelPreviewSheet {
  name: string;
  rows: string[][];
}

interface PreviewState {
  file: ProjectArchiveFileItem;
  loading: boolean;
  error?: string;
  kind: 'pdf' | 'image' | 'excel' | 'unsupported';
  objectUrl?: string;
  excelSheets?: ExcelPreviewSheet[];
  activeSheetIndex?: number;
}

interface ActiveUploadState {
  fileName: string;
  fileIndex: number;
  totalFiles: number;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond?: number;
  etaSeconds?: number;
}

const MAX_ARCHIVE_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

const STANDARD_FOLDER_PATHS: readonly string[] = [
  '1_LOG',
  '1_LOG/02-IR',
  '1_LOG/02-IR/ARCH',
  '1_LOG/02-IR/ARCH/INCOMING',
  '1_LOG/02-IR/ARCH/OUTGOING',
  '1_LOG/02-IR/CIVIL',
  '1_LOG/02-IR/CIVIL/INCOMING',
  '1_LOG/02-IR/CIVIL/OUTGOING',
  '1_LOG/03-Submittals',
  '1_LOG/03-Submittals/ARCH',
  '1_LOG/03-Submittals/ARCH/INCOMING',
  '1_LOG/03-Submittals/ARCH/OUTGOING',
  '1_LOG/03-Submittals/CIVIL',
  '1_LOG/03-Submittals/CIVIL/INCOMING',
  '1_LOG/03-Submittals/CIVIL/OUTGOING'
] as const;

const DEFAULT_EXPANDED_FOLDERS: readonly string[] = [
  '1_LOG',
  '1_LOG/02-IR',
  '1_LOG/02-IR/ARCH',
  '1_LOG/02-IR/CIVIL',
  '1_LOG/03-Submittals',
  '1_LOG/03-Submittals/ARCH',
  '1_LOG/03-Submittals/CIVIL'
] as const;

const IGNORED_SYSTEM_FILE_NAMES = new Set([
  'desktop.ini',
  '.ds_store',
  'thumbs.db',
  'ehthumbs.db',
  'icon\r',
  '.localized'
]);

function isIgnoredSystemFile(fileName: string): boolean {
  const base = (fileName || '').trim().split('/').pop()?.toLowerCase() || '';
  if (!base) return true;
  if (IGNORED_SYSTEM_FILE_NAMES.has(base)) return true;
  if (base.startsWith('~$') || base.startsWith('._')) return true;
  return false;
}

function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx === -1 || idx === fileName.length - 1) return '';
  return fileName.slice(idx + 1).toLowerCase();
}

function stripExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx > 0 ? fileName.slice(0, idx) : fileName;
}

/**
 * Parses standard document control filenames like:
 * - `IR_ARCH_0001-00.pdf`
 * - `SUB_CIVIL_0012-01.pdf`
 * - `IR-CIVIL-0045_R02.pdf`
 * - `SUB_ARCH_0003.pdf`
 */
function parseArchiveFileName(fileName: string): ParsedArchiveMeta {
  const stem = stripExtension(fileName).trim();
  const match = stem.match(
    /^(IR|SUB)(?:MITTAL)?[_\-\s]+(ARCH|CIVIL|STR|ELEC|MECH|MEP)[_\-\s]+(\d{1,6})(?:[_\-\s]+(?:REV|R)?(\d{1,3}))?(?:$|[_\-\s(])/i
  );

  if (!match) {
    return { matched: false };
  }

  const rawType = match[1].toUpperCase();
  const type: 'IR' | 'SUB' = rawType.startsWith('SUB') ? 'SUB' : 'IR';
  const discipline = match[2].toUpperCase();
  const serial = match[3];
  const rev = match[4];

  return {
    matched: true,
    type,
    discipline,
    serial,
    rev
  };
}

function buildFolderTree(discoveredFolderPaths: string[]): FolderNode[] {
  const allPaths = new Set<string>(STANDARD_FOLDER_PATHS);

  for (const folderPath of discoveredFolderPaths) {
    const clean = (folderPath || '').trim().replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    const segments = clean.split('/').filter(Boolean);
    let acc = '';
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      allPaths.add(acc);
    }
  }

  const nodeMap = new Map<string, FolderNode>();
  const roots: FolderNode[] = [];

  const sortedPaths = Array.from(allPaths).sort((a, b) => {
    const depthDiff = a.split('/').length - b.split('/').length;
    if (depthDiff !== 0) return depthDiff;
    const stdA = STANDARD_FOLDER_PATHS.indexOf(a);
    const stdB = STANDARD_FOLDER_PATHS.indexOf(b);
    if (stdA !== -1 && stdB !== -1) return stdA - stdB;
    if (stdA !== -1) return -1;
    if (stdB !== -1) return 1;
    return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
  });

  for (const path of sortedPaths) {
    const segments = path.split('/');
    const name = segments[segments.length - 1];
    const node: FolderNode = { name, path, children: [] };
    nodeMap.set(path, node);

    if (segments.length === 1) {
      roots.push(node);
    } else {
      const parentPath = segments.slice(0, -1).join('/');
      const parent = nodeMap.get(parentPath);
      if (parent) {
        parent.children.push(node);
      } else {
        roots.push(node);
      }
    }
  }

  return roots;
}

function findFolderNode(nodes: FolderNode[], targetPath: string): FolderNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) return node;
    const found = findFolderNode(node.children, targetPath);
    if (found) return found;
  }
  return null;
}

function formatArabicDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function getFileVisualMeta(fileName: string) {
  const ext = getFileExtension(fileName);
  if (ext === 'pdf') {
    return {
      icon: FileText,
      iconClass: 'text-rose-600 dark:text-rose-400',
      bgClass: 'bg-rose-50 dark:bg-rose-950/50 border-rose-200/80 dark:border-rose-800/70',
      extLabel: 'PDF'
    };
  }
  if (['xlsx', 'xls', 'xlsm', 'csv'].includes(ext)) {
    return {
      icon: FileSpreadsheet,
      iconClass: 'text-emerald-600 dark:text-emerald-400',
      bgClass: 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/80 dark:border-emerald-800/70',
      extLabel: ext.toUpperCase()
    };
  }
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
    return {
      icon: FileImage,
      iconClass: 'text-amber-600 dark:text-amber-400',
      bgClass: 'bg-amber-50 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-800/70',
      extLabel: ext.toUpperCase()
    };
  }
  if (['dwg', 'dxf'].includes(ext)) {
    return {
      icon: FileCode2,
      iconClass: 'text-indigo-600 dark:text-indigo-400',
      bgClass: 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200/80 dark:border-indigo-800/70',
      extLabel: ext.toUpperCase()
    };
  }
  if (['zip', 'rar', '7z'].includes(ext)) {
    return {
      icon: FileArchive,
      iconClass: 'text-purple-600 dark:text-purple-400',
      bgClass: 'bg-purple-50 dark:bg-purple-950/50 border-purple-200/80 dark:border-purple-800/70',
      extLabel: ext.toUpperCase()
    };
  }
  return {
    icon: FileText,
    iconClass: 'text-blue-600 dark:text-blue-400',
    bgClass: 'bg-blue-50 dark:bg-blue-950/50 border-blue-200/80 dark:border-blue-800/70',
    extLabel: ext ? ext.toUpperCase() : 'FILE'
  };
}

export const ProjectArchiveView: React.FC<ProjectArchiveViewProps> = ({
  currentUser,
  project
}) => {
  const isAuthorized = canAccessProjectArchive(currentUser, project);
  const canEdit = canUserEdit(currentUser);
  const projectCode = useMemo(() => resolveArchiveProjectCode(project), [project]);

  const [activeMode, setActiveMode] = useState<'smart-log' | 'files'>('smart-log');
  const [files, setFiles] = useState<ProjectArchiveFileItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');

  const [currentFolder, setCurrentFolder] = useState<string>('1_LOG');
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(true);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    () => new Set(DEFAULT_EXPANDED_FOLDERS)
  );
  const [mobileTreeOpen, setMobileTreeOpen] = useState<boolean>(false);

  const handleArchiveFileUploaded = useCallback((uploadedItem: ProjectArchiveFileItem) => {
    setFiles((prev) => {
      const withoutSameKey = prev.filter((item) => item.key !== uploadedItem.key);
      return [uploadedItem, ...withoutSameKey];
    });
  }, []);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'IR' | 'SUB'>('ALL');
  const [disciplineFilter, setDisciplineFilter] = useState<'ALL' | 'ARCH' | 'CIVIL'>('ALL');

  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(
    null
  );

  // Upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [activeUpload, setActiveUpload] = useState<ActiveUploadState | null>(null);

  // Download & Recycle Bin state
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectArchiveFileItem | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  // Preview Modal state
  const [previewState, setPreviewState] = useState<PreviewState | null>(null);

  const showNotice = useCallback(
    (type: 'success' | 'error' | 'info', message: string) => {
      setNotice({ type, message });
    },
    []
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const fetchArchiveFiles = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (!isAuthorized) return;
      if (mode === 'initial') {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setLoadError('');

      try {
        const res = await listProjectArchiveFiles(projectCode);
        const sanitized = (res.files || []).filter(
          (item) => item && item.fileName && !isIgnoredSystemFile(item.fileName)
        );
        setFiles(sanitized);
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'تعذر تحميل ملفات أرشيف المشروع من Cloudflare R2.';
        setLoadError(msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isAuthorized, projectCode]
  );

  useEffect(() => {
    void fetchArchiveFiles('initial');
  }, [fetchArchiveFiles]);

  // Cleanup any active preview Object URL on unmount or replacement
  useEffect(() => {
    const currentUrl = previewState?.objectUrl;
    return () => {
      if (currentUrl) {
        URL.revokeObjectURL(currentUrl);
      }
    };
  }, [previewState?.objectUrl]);

  // Abort in-flight upload on unmount
  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  // Build dynamic folder tree merging standard structure + any R2 folders
  const folderTree = useMemo(() => {
    const discovered = files.map((f) => f.folderPath).filter(Boolean);
    return buildFolderTree(discovered);
  }, [files]);

  // Pre-parse every file once for fast filtering and display
  const enrichedFiles = useMemo(() => {
    return files.map((file) => ({
      file,
      parsed: parseArchiveFileName(file.fileName)
    }));
  }, [files]);

  // Compute nested counts per folder path for sidebar badges
  const folderFileCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { file } of enrichedFiles) {
      const fp = (file.folderPath || '').trim();
      if (!fp) continue;
      const parts = fp.split('/').filter(Boolean);
      let acc = '';
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        counts.set(acc, (counts.get(acc) || 0) + 1);
      }
    }
    return counts;
  }, [enrichedFiles]);

  // Direct children folders of currently selected folder
  const activeSubfolders = useMemo(() => {
    if (!currentFolder) return folderTree;
    const node = findFolderNode(folderTree, currentFolder);
    return node ? node.children : [];
  }, [folderTree, currentFolder]);

  // Breadcrumb segments
  const breadcrumbSegments = useMemo(() => {
    if (!currentFolder) return [];
    const parts = currentFolder.split('/').filter(Boolean);
    return parts.map((label, index) => ({
      label,
      path: parts.slice(0, index + 1).join('/')
    }));
  }, [currentFolder]);

  const navigateToFolder = useCallback((folderPath: string) => {
    setCurrentFolder(folderPath);
    if (folderPath) {
      const parts = folderPath.split('/').filter(Boolean);
      setExpandedFolders((prev) => {
        const next = new Set(prev);
        let acc = '';
        for (const p of parts) {
          acc = acc ? `${acc}/${p}` : p;
          next.add(acc);
        }
        return next;
      });
    }
    setMobileTreeOpen(false);
  }, []);

  const toggleFolderExpand = useCallback((folderPath: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return next;
    });
  }, []);

  const expandAllFolders = useCallback(() => {
    const allPaths = new Set<string>();
    const visit = (nodes: FolderNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0) {
          allPaths.add(n.path);
          visit(n.children);
        }
      }
    };
    visit(folderTree);
    setExpandedFolders(allPaths);
  }, [folderTree]);

  const collapseAllFolders = useCallback(() => {
    setExpandedFolders(new Set(['1_LOG']));
  }, []);

  // Filtered files for the table
  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const hasGlobalSearch = q.length > 0 || typeFilter !== 'ALL' || disciplineFilter !== 'ALL';

    return enrichedFiles
      .filter(({ file, parsed }) => {
        // Folder scope check
        if (currentFolder) {
          const fp = file.folderPath || '';
          const inScope =
            fp === currentFolder ||
            ((includeSubfolders || hasGlobalSearch) && fp.startsWith(`${currentFolder}/`));
          if (!inScope) return false;
        }

        // Type filter (IR / SUB)
        if (typeFilter !== 'ALL') {
          const folderUpper = (file.folderPath || '').toUpperCase();
          const inferredType =
            parsed.type ||
            (folderUpper.includes('02-IR') ? 'IR' : folderUpper.includes('03-SUBMITTAL') ? 'SUB' : undefined);
          if (inferredType !== typeFilter) return false;
        }

        // Discipline filter (ARCH / CIVIL)
        if (disciplineFilter !== 'ALL') {
          const folderUpper = (file.folderPath || '').toUpperCase();
          const inferredDiscipline =
            parsed.discipline ||
            (folderUpper.includes('/ARCH') ? 'ARCH' : folderUpper.includes('/CIVIL') ? 'CIVIL' : undefined);
          if (inferredDiscipline !== disciplineFilter) return false;
        }

        // Search query (serial, filename, discipline, rev, type, folder path)
        if (q) {
          const haystack = [
            file.fileName,
            file.folderPath,
            parsed.type || '',
            parsed.discipline || '',
            parsed.serial || '',
            parsed.rev ? `rev ${parsed.rev} rev${parsed.rev} r${parsed.rev} ${parsed.rev}` : ''
          ]
            .join(' ')
            .toLowerCase();

          if (!haystack.includes(q)) return false;
        }

        return true;
      })
      .sort((a, b) => {
        const timeA = Date.parse(a.file.lastModified || '') || 0;
        const timeB = Date.parse(b.file.lastModified || '') || 0;
        if (timeB !== timeA) return timeB - timeA;
        return a.file.fileName.localeCompare(b.file.fileName, 'en', {
          numeric: true,
          sensitivity: 'base'
        });
      });
  }, [enrichedFiles, currentFolder, includeSubfolders, searchQuery, typeFilter, disciplineFilter]);

  const activeFiltersCount =
    (searchQuery.trim() ? 1 : 0) +
    (typeFilter !== 'ALL' ? 1 : 0) +
    (disciplineFilter !== 'ALL' ? 1 : 0);

  const resetFilters = () => {
    setSearchQuery('');
    setTypeFilter('ALL');
    setDisciplineFilter('ALL');
  };

  // Destination folder when uploading
  const uploadTargetFolder = currentFolder || '1_LOG';

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort();
  };

  const handleFileSelection = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files || []);
    event.target.value = '';
    if (!canEdit || picked.length === 0) return;

    const validFiles: File[] = [];
    const skippedReasons: string[] = [];

    for (const file of picked) {
      if (isIgnoredSystemFile(file.name)) {
        skippedReasons.push(`تم تجاهل ملف النظام "${file.name}"`);
        continue;
      }
      if (file.size <= 0) {
        skippedReasons.push(`الملف "${file.name}" فارغ`);
        continue;
      }
      if (file.size > MAX_ARCHIVE_UPLOAD_BYTES) {
        skippedReasons.push(`الملف "${file.name}" يتجاوز الحد الأقصى (50 ميجابايت)`);
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) {
      if (skippedReasons.length > 0) {
        showNotice('error', skippedReasons.join(' • '));
      }
      return;
    }

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    let uploadedCount = 0;

    try {
      for (let i = 0; i < validFiles.length; i += 1) {
        const file = validFiles[i];
        setActiveUpload({
          fileName: file.name,
          fileIndex: i + 1,
          totalFiles: validFiles.length,
          loadedBytes: 0,
          totalBytes: file.size,
          percent: 0
        });

        const uploadedItem = await uploadProjectArchiveFile({
          projectCode,
          folderPath: uploadTargetFolder,
          file,
          signal: controller.signal,
          onProgress: (loadedBytes, totalBytes, percent, meta?: R2UploadProgressMeta) => {
            setActiveUpload({
              fileName: file.name,
              fileIndex: i + 1,
              totalFiles: validFiles.length,
              loadedBytes,
              totalBytes,
              percent,
              bytesPerSecond: meta?.bytesPerSecond,
              etaSeconds: meta?.etaSeconds
            });
          }
        });

        uploadedCount += 1;
        setFiles((prev) => {
          const withoutSameKey = prev.filter((item) => item.key !== uploadedItem.key);
          return [uploadedItem, ...withoutSameKey];
        });
      }

      const suffix =
        skippedReasons.length > 0 ? ` (${skippedReasons.join(' • ')})` : '';
      showNotice(
        'success',
        uploadedCount === 1
          ? `تم رفع الملف بنجاح داخل "${uploadTargetFolder}"${suffix}`
          : `تم رفع ${uploadedCount} ملفات بنجاح داخل "${uploadTargetFolder}"${suffix}`
      );
    } catch (err) {
      if (isR2UploadAbortedError(err)) {
        showNotice(
          'info',
          uploadedCount > 0
            ? `تم إلغاء رفع الملفات المتبقية (تم حفظ ${uploadedCount} ملف قبل الإلغاء).`
            : 'تم إلغاء عملية الرفع وإعادة النموذج لحالته الطبيعية.'
        );
      } else {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'تعذر رفع الملف إلى أرشيف المشروع.';
        showNotice('error', msg);
      }
    } finally {
      uploadAbortRef.current = null;
      setActiveUpload(null);
    }
  };

  const handleDownloadFile = async (item: ProjectArchiveFileItem) => {
    setDownloadingKey(item.key);
    try {
      const downloadUrl = await getR2PresignedDownloadUrl(item.key, {
        fileName: item.fileName,
        download: true
      });
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = item.fileName;
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      try {
        const blob = await fetchR2FileBlob(item.key, { fileName: item.fileName });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = item.fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      } catch (fallbackErr) {
        const msg =
          fallbackErr instanceof Error && fallbackErr.message
            ? fallbackErr.message
            : 'تعذر تحميل الملف من السحابة.';
        showNotice('error', msg);
      }
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleOpenPreview = async (item: ProjectArchiveFileItem) => {
    const ext = getFileExtension(item.fileName);
    const kind: PreviewState['kind'] =
      ext === 'pdf'
        ? 'pdf'
        : ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)
          ? 'image'
          : ['xlsx', 'xls', 'xlsm', 'csv'].includes(ext)
            ? 'excel'
            : 'unsupported';

    if (kind === 'unsupported') {
      setPreviewState({
        file: item,
        loading: false,
        kind: 'unsupported'
      });
      return;
    }

    setPreviewState({
      file: item,
      loading: true,
      kind
    });

    try {
      const fallbackMime =
        kind === 'pdf'
          ? 'application/pdf'
          : kind === 'image'
            ? `image/${ext === 'jpg' ? 'jpeg' : ext}`
            : 'application/octet-stream';

      const blob = await fetchR2FileBlob(item.key, {
        fileName: item.fileName,
        fallbackMimeType: fallbackMime
      });

      if (kind === 'excel') {
        const buffer = await blob.arrayBuffer();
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

        setPreviewState({
          file: item,
          loading: false,
          kind: 'excel',
          excelSheets: sheets,
          activeSheetIndex: 0
        });
        return;
      }

      const objectUrl = URL.createObjectURL(blob);
      setPreviewState({
        file: item,
        loading: false,
        kind,
        objectUrl
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'تعذر معاينة هذا الملف حالياً.';
      setPreviewState({
        file: item,
        loading: false,
        kind,
        error: msg
      });
    }
  };

  const handleClosePreview = () => {
    setPreviewState(null);
  };

  const handleConfirmMoveToRecycleBin = async () => {
    if (!deleteTarget || !canEdit) return;
    const target = deleteTarget;
    setDeletingKey(target.key);
    try {
      const ok = await deleteR2Object(target.key);
      if (!ok) {
        showNotice('error', 'تعذر نقل الملف إلى سلة المهملات. يرجى التحقق من صلاحيات الأدمن.');
        return;
      }
      setFiles((prev) => prev.filter((item) => item.key !== target.key));
      setDeleteTarget(null);
      if (previewState?.file.key === target.key) {
        setPreviewState(null);
      }
      showNotice('success', `تم نقل "${target.fileName}" إلى سلة المهملات بنجاح.`);
    } catch {
      showNotice('error', 'حدث خطأ أثناء نقل الملف إلى سلة المهملات.');
    } finally {
      setDeletingKey(null);
    }
  };

  // Recursive folder tree renderer
  const renderFolderNodes = (nodes: FolderNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = expandedFolders.has(node.path);
      const isSelected = currentFolder === node.path;
      const count = folderFileCounts.get(node.path) || 0;

      return (
        <div key={node.path}>
          <div
            className={`group flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs transition-colors ${
              isSelected
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80'
            }`}
            style={{ paddingRight: `${depth * 14 + 8}px` }}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFolderExpand(node.path);
                }}
                aria-label={isExpanded ? `طي ${node.name}` : `توسيع ${node.name}`}
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isSelected
                    ? 'hover:bg-blue-500/70 text-white'
                    : 'hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronLeft className="w-3.5 h-3.5" />
                )}
              </button>
            ) : (
              <span className="w-6 h-6 shrink-0" />
            )}

            <button
              type="button"
              onClick={() => navigateToFolder(node.path)}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-right cursor-pointer py-0.5"
            >
              <span className="flex items-center gap-2 min-w-0">
                {isSelected || (hasChildren && isExpanded) ? (
                  <FolderOpen
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-blue-100' : 'text-amber-500 dark:text-amber-400'
                    }`}
                  />
                ) : (
                  <Folder
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-blue-100' : 'text-amber-500 dark:text-amber-400'
                    }`}
                  />
                )}
                <span className="truncate font-semibold font-mono text-[12px]" dir="ltr">
                  {node.name}
                </span>
              </span>

              {count > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums shrink-0 ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-200/80 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          </div>

          {hasChildren && isExpanded && (
            <div className="mt-0.5 space-y-0.5">
              {renderFolderNodes(node.children, depth + 1)}
            </div>
          )}
        </div>
      );
    });
  };

  if (!isAuthorized) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center">
        <FolderArchive className="w-10 h-10 text-slate-400 mx-auto mb-3" />
        <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
          تبويب «أرشيف المشروع» متاح لحساب الأدمن ضمن مشروع «تجربة» فقط.
        </p>
      </div>
    );
  }

  const parsedPreviewMeta = previewState ? parseArchiveFileName(previewState.file.fileName) : null;

  return (
    <div className="space-y-4">
      {/* Top Action Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-800/70 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
              <FolderArchive className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                  أرشيف المشروع — {project.name}
                </h2>
                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                  للأدمن فقط
                </span>
                {!canEdit && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    وضع عرض فقط
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>إدارة ملفات المشروع السحابية على Cloudflare R2 وتحليل مسمياتها تلقائياً</span>
                <span className="hidden sm:inline text-slate-300 dark:text-slate-600">•</span>
                <span
                  className="font-mono text-[11px] text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md"
                  dir="ltr"
                >
                  dc/projects/{projectCode}/{uploadTargetFolder}/
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeMode === 'files' && (
              <>
                <button
                  type="button"
                  onClick={() => setMobileTreeOpen((v) => !v)}
                  className="lg:hidden px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <FolderTree className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>شجرة الفولدرات</span>
                </button>

                <button
                  type="button"
                  onClick={() => void fetchArchiveFiles('refresh')}
                  disabled={refreshing || loading}
                  className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                  title="تحديث قائمة الملفات من Cloudflare R2"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>تحديث</span>
                </button>

                {canEdit && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      onChange={handleFileSelection}
                      accept=".pdf,.xlsx,.xls,.xlsm,.csv,.jpg,.jpeg,.png,.webp,.doc,.docx,.dwg,.dxf,.zip,.rar"
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={Boolean(activeUpload)}
                      className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-xs cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <Upload className="w-4 h-4 shrink-0" />
                      <span>رفع ملف هنا</span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Workspace Mode Switcher: Smart Log Table vs Folder Tree & Files */}
        <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveMode('smart-log')}
            className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              activeMode === 'smart-log'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
            }`}
          >
            <Table2 className="w-4 h-4 shrink-0" />
            <span>جدول اللوج الذكي</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMode('files')}
            className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              activeMode === 'files'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
            }`}
          >
            <FolderTree className="w-4 h-4 shrink-0" />
            <span>ملفات وفولدرات الأرشيف</span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                activeMode === 'files'
                  ? 'bg-white/20 text-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
              }`}
            >
              {files.length}
            </span>
          </button>
        </div>

        {/* Active Upload Progress */}
        {activeUpload && (
          <div className="mt-4">
            <UploadProgressCard
              label={
                activeUpload.totalFiles > 1
                  ? `جاري الرفع (${activeUpload.fileIndex}/${activeUpload.totalFiles}) إلى ${uploadTargetFolder}: ${activeUpload.fileName}`
                  : `جاري الرفع إلى ${uploadTargetFolder}: ${activeUpload.fileName}`
              }
              percent={activeUpload.percent}
              uploadedBytes={activeUpload.loadedBytes}
              totalBytes={activeUpload.totalBytes}
              bytesPerSecond={activeUpload.bytesPerSecond}
              etaSeconds={activeUpload.etaSeconds}
              canCancel
              onCancel={handleCancelUpload}
            />
          </div>
        )}

        {/* Inline Status Notice */}
        {notice && (
          <div
            className={`mt-4 px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 ${
              notice.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : notice.type === 'error'
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                  : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {notice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate sm:whitespace-normal">{notice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
              aria-label="إغلاق الإشعار"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Smart Log Table View (Synced live with Excel Logs + R2 IN/OUT PDFs) */}
      {activeMode === 'smart-log' && (
        <ProjectArchiveSmartLogTable
          currentUser={currentUser}
          project={project}
          projectCode={projectCode}
          canEdit={canEdit}
          archiveFiles={files}
          onPreviewFile={(file) => void handleOpenPreview(file)}
          onArchiveFileUploaded={handleArchiveFileUploaded}
          onRefreshArchiveFiles={() => void fetchArchiveFiles('refresh')}
        />
      )}

      {/* Main Split Workspace: Interactive Folder Tree + Files Area */}
      {activeMode === 'files' && (
      <div className="grid grid-cols-1 lg:grid-cols-[285px_minmax(0,1fr)] gap-4 items-start">
        {/* Folder Tree Sidebar (Always visible on desktop, collapsible on mobile) */}
        <aside
          className={`${
            mobileTreeOpen ? 'block' : 'hidden lg:block'
          } bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 shadow-xs lg:sticky lg:top-4`}
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <FolderTree className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                شجرة الفولدرات
              </h3>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={expandAllFolders}
                className="px-2 py-1 rounded-lg text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title="توسيع كل الفولدرات"
              >
                توسيع
              </button>
              <button
                type="button"
                onClick={collapseAllFolders}
                className="px-2 py-1 rounded-lg text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title="طي الفولدرات الفرعية"
              >
                طي
              </button>
            </div>
          </div>

          {/* All Project Files Root Shortcut */}
          <button
            type="button"
            onClick={() => navigateToFolder('')}
            className={`w-full mb-2 flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              currentFolder === ''
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <FolderArchive
                className={`w-4 h-4 shrink-0 ${
                  currentFolder === '' ? 'text-blue-100' : 'text-blue-600 dark:text-blue-400'
                }`}
              />
              <span className="truncate">كل ملفات «{project.name}»</span>
            </span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                currentFolder === ''
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-200/80 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300'
              }`}
            >
              {files.length}
            </span>
          </button>

          <div className="space-y-0.5 max-h-[65vh] overflow-y-auto pl-1">
            {renderFolderNodes(folderTree, 0)}
          </div>
        </aside>

        {/* Main Content Panel: Breadcrumbs + Search/Filters + Subfolders + Files Table */}
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden min-w-0">
          {/* Interactive Breadcrumbs Bar */}
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
            <nav
              aria-label="مسار الفولدر الحالي"
              className="flex flex-wrap items-center gap-1 text-xs sm:text-sm min-w-0"
            >
              <button
                type="button"
                onClick={() => navigateToFolder('')}
                className={`px-2 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                  currentFolder === ''
                    ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {project.name}
              </button>

              {breadcrumbSegments.map((seg, idx) => {
                const isLast = idx === breadcrumbSegments.length - 1;
                return (
                  <React.Fragment key={seg.path}>
                    <ChevronLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <button
                      type="button"
                      onClick={() => navigateToFolder(seg.path)}
                      dir="ltr"
                      className={`px-2 py-1 rounded-lg font-mono text-xs transition-colors cursor-pointer ${
                        isLast
                          ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-extrabold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 font-semibold'
                      }`}
                    >
                      {seg.label}
                    </button>
                  </React.Fragment>
                );
              })}
            </nav>

            <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
              {currentFolder && activeSubfolders.length > 0 && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-semibold text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={includeSubfolders}
                    onChange={(e) => setIncludeSubfolders(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                  />
                  <span>عرض الفولدرات الفرعية</span>
                </label>
              )}
              <span className="font-mono tabular-nums font-bold text-slate-700 dark:text-slate-200">
                {filteredFiles.length} ملف
              </span>
            </div>
          </div>

          {/* Search & Quick Filters Bar */}
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex flex-col md:flex-row gap-2.5">
              {/* Quick Search */}
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث سريع بالرقم التسلسلي (0001)، اسم الملف، التخصص (ARCH / CIVIL)، أو رقم الإصدار (Rev)..."
                  className="w-full pr-10 pl-9 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition-all"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="مسح البحث"
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Filter Button Groups */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Type Filter */}
                <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-0.5">
                  {(['ALL', 'IR', 'SUB'] as const).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTypeFilter(val)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        typeFilter === val
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                      }`}
                    >
                      {val === 'ALL' ? 'الكل' : val}
                    </button>
                  ))}
                </div>

                {/* Discipline Filter */}
                <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-0.5">
                  {(['ALL', 'ARCH', 'CIVIL'] as const).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setDisciplineFilter(val)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        disciplineFilter === val
                          ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                      }`}
                    >
                      {val === 'ALL' ? 'كل التخصصات' : val}
                    </button>
                  ))}
                </div>

                {activeFiltersCount > 0 && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="px-2.5 py-2 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer transition-colors"
                  >
                    مسح الفلاتر
                  </button>
                )}
              </div>
            </div>

            {/* Direct Subfolder Shortcuts when inside a parent folder */}
            {activeSubfolders.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 ml-1">
                  الفولدرات الفرعية:
                </span>
                {activeSubfolders.map((sub) => {
                  const subCount = folderFileCounts.get(sub.path) || 0;
                  return (
                    <button
                      key={sub.path}
                      type="button"
                      onClick={() => navigateToFolder(sub.path)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-blue-400 dark:hover:border-blue-500 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      <Folder className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                      <span className="font-mono" dir="ltr">
                        {sub.name}
                      </span>
                      {subCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-md bg-slate-100 dark:bg-slate-700 text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {subCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Content Area: Loading / Error / Empty / Table + Mobile Cards */}
          {loading ? (
            <div className="p-8 space-y-3">
              {[1, 2, 3, 4].map((row) => (
                <div
                  key={row}
                  className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
                />
              ))}
            </div>
          ) : loadError ? (
            <div className="p-8 text-center space-y-3">
              <AlertCircle className="w-10 h-10 text-rose-500 mx-auto" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                {loadError}
              </p>
              <button
                type="button"
                onClick={() => void fetchArchiveFiles('initial')}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
                <FolderOpen className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm sm:text-base font-extrabold text-slate-800 dark:text-slate-100">
                  {activeFiltersCount > 0
                    ? 'لا توجد ملفات مطابقة لنتائج البحث أو الفلاتر'
                    : 'لا توجد ملفات في هذا الفولدر حالياً'}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {activeFiltersCount > 0
                    ? 'جرّب تعديل كلمات البحث أو إلغاء الفلاتر لعرض جميع الملفات.'
                    : `يمكنك رفع ملفات جديدة مباشرةً داخل "${uploadTargetFolder}" (يتم تجاهل ملفات النظام مثل desktop.ini تلقائياً).`}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                {activeFiltersCount > 0 && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    مسح الفلاتر
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={Boolean(activeUpload)}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4" />
                    <span>رفع ملف هنا</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 text-[11px] font-extrabold text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">الملف والتحليل التلقائي</th>
                      <th className="py-3 px-3 whitespace-nowrap">الحجم</th>
                      <th className="py-3 px-3 whitespace-nowrap">آخر تحديث</th>
                      <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
                    {filteredFiles.map(({ file, parsed }) => {
                      const visual = getFileVisualMeta(file.fileName);
                      const FileIcon = visual.icon;
                      const isDownloading = downloadingKey === file.key;
                      const showFolderChip =
                        !currentFolder || file.folderPath !== currentFolder;

                      return (
                        <tr
                          key={file.key}
                          className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-start gap-3 min-w-0">
                              <div
                                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${visual.bgClass}`}
                              >
                                <FileIcon className={`w-4 h-4 ${visual.iconClass}`} />
                              </div>

                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenPreview(file)}
                                    className="font-bold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-right break-all cursor-pointer font-mono text-xs sm:text-[13px]"
                                    dir="ltr"
                                  >
                                    {file.fileName}
                                  </button>

                                  {/* Smart Parsed Badges */}
                                  {parsed.matched && (
                                    <div className="inline-flex flex-wrap items-center gap-1.5">
                                      {parsed.type && (
                                        <span
                                          className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold font-mono border ${
                                            parsed.type === 'IR'
                                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                                              : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                          }`}
                                        >
                                          {parsed.type}
                                        </span>
                                      )}
                                      {parsed.discipline && (
                                        <span
                                          className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold font-mono border ${
                                            parsed.discipline === 'ARCH'
                                              ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                              : 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800'
                                          }`}
                                        >
                                          {parsed.discipline}
                                        </span>
                                      )}
                                      {parsed.serial && (
                                        <span
                                          className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                                          dir="ltr"
                                        >
                                          #{parsed.serial}
                                        </span>
                                      )}
                                      {parsed.rev && (
                                        <span
                                          className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800"
                                          dir="ltr"
                                        >
                                          Rev {parsed.rev}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {showFolderChip && file.folderPath && (
                                  <button
                                    type="button"
                                    onClick={() => navigateToFolder(file.folderPath)}
                                    dir="ltr"
                                    className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                                  >
                                    <Folder className="w-3 h-3 text-amber-500 shrink-0" />
                                    <span>{file.folderPath}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300" dir="ltr">
                            {formatFileSize(file.size)}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                            {formatArabicDateTime(file.lastModified)}
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleOpenPreview(file)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:border-blue-300 dark:hover:border-blue-700 text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                title="معاينة سريعة"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>معاينة</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => void handleDownloadFile(file)}
                                disabled={isDownloading}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:border-emerald-300 dark:hover:border-emerald-700 text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                                title="تحميل الملف"
                              >
                                {isDownloading ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Download className="w-3.5 h-3.5" />
                                )}
                                <span>تحميل</span>
                              </button>

                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(file)}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:border-rose-300 dark:hover:border-rose-700 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer transition-colors"
                                  title="نقل إلى سلة المهملات"
                                  aria-label={`نقل ${file.fileName} إلى سلة المهملات`}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredFiles.map(({ file, parsed }) => {
                  const visual = getFileVisualMeta(file.fileName);
                  const FileIcon = visual.icon;
                  const isDownloading = downloadingKey === file.key;

                  return (
                    <div key={file.key} className="p-4 space-y-3">
                      <div className="flex items-start gap-3">
                        <div
                          className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${visual.bgClass}`}
                        >
                          <FileIcon className={`w-5 h-5 ${visual.iconClass}`} />
                        </div>

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <p
                            className="font-bold font-mono text-xs text-slate-900 dark:text-slate-100 break-all"
                            dir="ltr"
                          >
                            {file.fileName}
                          </p>

                          {parsed.matched && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {parsed.type && (
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold font-mono border ${
                                    parsed.type === 'IR'
                                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                                      : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                  }`}
                                >
                                  {parsed.type}
                                </span>
                              )}
                              {parsed.discipline && (
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold font-mono border ${
                                    parsed.discipline === 'ARCH'
                                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                      : 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800'
                                  }`}
                                >
                                  {parsed.discipline}
                                </span>
                              )}
                              {parsed.serial && (
                                <span
                                  className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                                  dir="ltr"
                                >
                                  #{parsed.serial}
                                </span>
                              )}
                              {parsed.rev && (
                                <span
                                  className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800"
                                  dir="ltr"
                                >
                                  Rev {parsed.rev}
                                </span>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono tabular-nums" dir="ltr">
                              {formatFileSize(file.size)}
                            </span>
                            <span>{formatArabicDateTime(file.lastModified)}</span>
                          </div>

                          {file.folderPath && (
                            <p
                              className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate"
                              dir="ltr"
                            >
                              {file.folderPath}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleOpenPreview(file)}
                          className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                          <span>معاينة</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDownloadFile(file)}
                          disabled={isDownloading}
                          className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {isDownloading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Download className="w-4 h-4" />
                          )}
                          <span>تحميل</span>
                        </button>

                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(file)}
                            className="min-h-[40px] min-w-[40px] px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                            title="نقل لسلة المهملات"
                            aria-label={`نقل ${file.fileName} لسلة المهملات`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </div>
      )}

      {/* Quick Preview Modal */}
      {previewState && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={handleClosePreview}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden"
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
                    {previewState.file.fileName}
                  </h3>
                  {parsedPreviewMeta?.matched && (
                    <div className="inline-flex items-center gap-1">
                      {parsedPreviewMeta.type && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                          {parsedPreviewMeta.type}
                        </span>
                      )}
                      {parsedPreviewMeta.discipline && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                          {parsedPreviewMeta.discipline}
                        </span>
                      )}
                      {parsedPreviewMeta.serial && (
                        <span
                          className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                          dir="ltr"
                        >
                          #{parsedPreviewMeta.serial}
                        </span>
                      )}
                      {parsedPreviewMeta.rev && (
                        <span
                          className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300"
                          dir="ltr"
                        >
                          Rev {parsedPreviewMeta.rev}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <p
                  className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate"
                  dir="ltr"
                >
                  {previewState.file.folderPath} • {formatFileSize(previewState.file.size)}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadFile(previewState.file)}
                  className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل</span>
                </button>
                <button
                  type="button"
                  onClick={handleClosePreview}
                  aria-label="إغلاق المعاينة"
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-auto bg-slate-50 dark:bg-slate-950 min-h-[380px] flex flex-col">
              {previewState.loading ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 p-10 text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                  <p className="text-xs sm:text-sm font-bold">جاري تحميل المعاينة من Cloudflare R2...</p>
                </div>
              ) : previewState.error ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 p-10 text-center">
                  <AlertCircle className="w-9 h-9 text-rose-500" />
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    {previewState.error}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleDownloadFile(previewState.file)}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>تحميل الملف بدلاً من المعاينة</span>
                  </button>
                </div>
              ) : previewState.kind === 'pdf' && previewState.objectUrl ? (
                <iframe
                  src={previewState.objectUrl}
                  title={previewState.file.fileName}
                  className="w-full h-[75vh] border-0 bg-white"
                />
              ) : previewState.kind === 'image' && previewState.objectUrl ? (
                <div className="flex-1 flex items-center justify-center p-4">
                  <img
                    src={previewState.objectUrl}
                    alt={previewState.file.fileName}
                    className="max-w-full max-h-[74vh] object-contain rounded-xl shadow-md"
                  />
                </div>
              ) : previewState.kind === 'excel' && previewState.excelSheets ? (
                <div className="flex-1 flex flex-col overflow-hidden">
                  {previewState.excelSheets.length > 1 && (
                    <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap gap-1.5">
                      {previewState.excelSheets.map((sheet, idx) => (
                        <button
                          key={sheet.name}
                          type="button"
                          onClick={() =>
                            setPreviewState((prev) =>
                              prev ? { ...prev, activeSheetIndex: idx } : prev
                            )
                          }
                          className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            (previewState.activeSheetIndex || 0) === idx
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
                      const activeSheet =
                        previewState.excelSheets[previewState.activeSheetIndex || 0];
                      if (!activeSheet || activeSheet.rows.length === 0) {
                        return (
                          <p className="text-center text-xs text-slate-500 py-8">
                            هذه الورقة فارغة.
                          </p>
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
                    onClick={() => void handleDownloadFile(previewState.file)}
                    className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>تحميل الملف الآن</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Move to Recycle Bin Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !deletingKey && setDeleteTarget(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-md p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                  نقل الملف إلى سلة المهملات
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  سيتم نقل هذا الملف من أرشيف المشروع إلى سلة المهملات في Cloudflare R2 ولن يتم حذفه نهائياً.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-200 break-all" dir="ltr">
              {deleteTarget.folderPath}/{deleteTarget.fileName}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={Boolean(deletingKey)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmMoveToRecycleBin()}
                disabled={Boolean(deletingKey)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {deletingKey ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>نقل لسلة المهملات</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
