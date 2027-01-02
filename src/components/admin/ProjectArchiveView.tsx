import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  FolderPlus,
  FolderTree,
  Loader2,
  Plus,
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
import { MobileFilterDrawer } from '../common/MobileFilterDrawer';
import { matchesSmartSearch, prepareSmartSearchQuery } from '../../utils/smartSearch';
import { ProjectArchiveSmartLogTable } from './ProjectArchiveSmartLogTable';
import { ArchiveFilePreviewModal } from './ArchiveFilePreviewModal';
import {
  ARCHIVE_LOG_ROOT,
  CustomDisciplinesMap,
  DEFAULT_EXPANDED_ARCHIVE_FOLDERS,
  expandDisciplineFolderPaths,
  isDisciplineEnabledFolder,
  isIncomingArchiveFolder,
  isStandardArchiveFolder,
  loadCustomDisciplines,
  normalizeArchiveFolderPath,
  QUICK_DISCIPLINE_SUGGESTIONS,
  saveCustomDisciplines,
  STANDARD_ARCHIVE_FOLDER_PATHS,
  STANDARD_LOG_CATEGORY_CODES,
  validateDisciplineCode
} from '../../utils/archiveStructure';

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
  type?: string;
  discipline?: string;
  serial?: string;
  rev?: string;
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

const STANDARD_FOLDER_INDEX = new Map<string, number>(
  STANDARD_ARCHIVE_FOLDER_PATHS.map((p, idx) => [p, idx])
);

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
 * - `IR_ARC_0001-00.pdf`
 * - `SD_STR_0012-01.pdf`
 * - `MIR-STR-0004_R02.pdf`
 * - `RFI_MEP_0003.pdf`
 */
function parseArchiveFileName(fileName: string): ParsedArchiveMeta {
  const stem = stripExtension(fileName).trim();
  const match = stem.match(
    /^(W?IR|SD|CPR|DS|TS|MS|MIR|MOS|QS|RFI|RFP|SWI|SUB)(?:MITTAL)?[_\-\s]+(?:(STR|ARC|ARCH|CIVIL|SURVEY|SUR|MEP|ELEC|MECH|HVAC|PLUMB|FIRE|ID)[_\-\s]+)?(\d{1,6})(?:[_\-\s]+(?:REV|R)?(\d{1,3}))?(?:$|[_\-\s(])/i
  );

  if (!match) {
    return { matched: false };
  }

  const rawType = match[1].toUpperCase();
  let type = rawType;
  if (rawType === 'WIR') type = 'IR';
  else if (rawType.startsWith('SUB')) type = 'SD';

  const discipline = match[2] ? match[2].toUpperCase() : undefined;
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

function inferCategoryFromFolder(folderPath: string): string | undefined {
  const upper = normalizeArchiveFolderPath(folderPath).toUpperCase();
  if (!upper) return undefined;
  const parts = upper.split('/');
  const seg = parts[0] === '01_LOG' || parts[0] === '1_LOG' ? parts[1] || '' : parts[0];
  if (!seg) return undefined;
  const m = seg.match(/^\d{1,2}[-_]([A-Z.]+)$/);
  if (m?.[1]) return m[1];
  return undefined;
}

function inferDisciplineFromFolder(folderPath: string): string | undefined {
  const upper = normalizeArchiveFolderPath(folderPath).toUpperCase();
  const parts = upper.split('/');
  const reserved = new Set(['01_LOG', '1_LOG', 'INCOMING', 'OUTGOING', 'TO', 'FROM']);
  for (let i = 2; i < parts.length; i++) {
    const seg = parts[i];
    if (seg && !reserved.has(seg)) {
      return seg;
    }
  }
  return undefined;
}

function normalizeArchiveFileDisplay(item: ProjectArchiveFileItem): ProjectArchiveFileItem {
  return {
    ...item,
    folderPath: normalizeArchiveFolderPath(item.folderPath)
  };
}

function buildFolderTree(
  discoveredFolderPaths: string[],
  customDisciplines: CustomDisciplinesMap
): FolderNode[] {
  const allPaths = new Set<string>(STANDARD_ARCHIVE_FOLDER_PATHS);

  // Add user-defined custom disciplines (each with INCOMING & OUTGOING)
  for (const [parentFolder, discs] of Object.entries(customDisciplines)) {
    for (const disc of discs) {
      for (const virtualPath of expandDisciplineFolderPaths(parentFolder, disc)) {
        allPaths.add(virtualPath);
      }
    }
  }

  // Merge any additional folders discovered from real uploaded R2 files
  for (const folderPath of discoveredFolderPaths) {
    const clean = normalizeArchiveFolderPath(folderPath);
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
    const stdA = STANDARD_FOLDER_INDEX.get(a);
    const stdB = STANDARD_FOLDER_INDEX.get(b);
    if (stdA !== undefined && stdB !== undefined) return stdA - stdB;
    if (stdA !== undefined) return -1;
    if (stdB !== undefined) return 1;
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
      iconClass: 'text-violet-600 dark:text-violet-400',
      bgClass: 'bg-violet-50 dark:bg-violet-950/50 border-violet-200/80 dark:border-violet-800/70',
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

  const [currentFolder, setCurrentFolder] = useState<string>(ARCHIVE_LOG_ROOT);
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(true);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    () => new Set(DEFAULT_EXPANDED_ARCHIVE_FOLDERS)
  );
  const [mobileTreeOpen, setMobileTreeOpen] = useState<boolean>(false);

  const [customDisciplines, setCustomDisciplines] = useState<CustomDisciplinesMap>(() =>
    loadCustomDisciplines(projectCode)
  );
  const [addDisciplineTarget, setAddDisciplineTarget] = useState<string | null>(null);
  const [newDisciplineInput, setNewDisciplineInput] = useState<string>('');
  const [newDisciplineError, setNewDisciplineError] = useState<string>('');

  useEffect(() => {
    setCustomDisciplines(loadCustomDisciplines(projectCode));
    setCurrentFolder(ARCHIVE_LOG_ROOT);
    setExpandedFolders(new Set(DEFAULT_EXPANDED_ARCHIVE_FOLDERS));
  }, [projectCode]);

  const handleArchiveFileUploaded = useCallback((uploadedItem: ProjectArchiveFileItem) => {
    const normalized = normalizeArchiveFileDisplay(uploadedItem);
    setFiles((prev) => {
      const withoutSameKey = prev.filter((item) => item.key !== normalized.key);
      return [normalized, ...withoutSameKey];
    });
  }, []);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [disciplineFilter, setDisciplineFilter] = useState<string>('ALL');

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
  const [previewFile, setPreviewFile] = useState<ProjectArchiveFileItem | null>(null);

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
        const sanitized = (res.files || [])
          .filter((item) => item && item.fileName && !isIgnoredSystemFile(item.fileName))
          .map(normalizeArchiveFileDisplay);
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

  // Abort in-flight upload on unmount
  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  // Build dynamic folder tree from standard structure + custom disciplines + discovered R2 folders
  const folderTree = useMemo(() => {
    const discovered = files.map((f) => f.folderPath).filter(Boolean);
    return buildFolderTree(discovered, customDisciplines);
  }, [files, customDisciplines]);

  // Dynamic list of discipline filter choices (standard + custom + discovered)
  const disciplineFilterOptions = useMemo(() => {
    const set = new Set<string>(['STR', 'ARC', 'SURVEY', 'SUR', 'MEP', 'ELEC', 'MECH']);
    for (const list of Object.values(customDisciplines)) {
      for (const d of list) set.add(d);
    }
    for (const f of files) {
      const inferred = inferDisciplineFromFolder(f.folderPath);
      if (inferred) set.add(inferred);
    }
    return Array.from(set);
  }, [customDisciplines, files]);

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
    setExpandedFolders(new Set([ARCHIVE_LOG_ROOT]));
  }, []);

  const openAddDisciplineModal = useCallback((parentFolder: string) => {
    setAddDisciplineTarget(parentFolder);
    setNewDisciplineInput('');
    setNewDisciplineError('');
  }, []);

  const handleConfirmAddDiscipline = useCallback(() => {
    if (!addDisciplineTarget) return;
    const validation = validateDisciplineCode(newDisciplineInput);
    if (!validation.valid) {
      setNewDisciplineError(validation.error || 'رمز التخصص غير صالح.');
      return;
    }

    const discCode = validation.value;
    const targetPath = `${addDisciplineTarget}/${discCode}`;
    const existsInTree = Boolean(findFolderNode(folderTree, targetPath));
    if (existsInTree) {
      setNewDisciplineError(`التخصص "${discCode}" موجود بالفعل داخل هذا المجلد.`);
      return;
    }

    const nextMap: CustomDisciplinesMap = {
      ...customDisciplines,
      [addDisciplineTarget]: [...(customDisciplines[addDisciplineTarget] || []), discCode]
    };
    setCustomDisciplines(nextMap);
    saveCustomDisciplines(projectCode, nextMap);

    setExpandedFolders((prev) => {
      const next = new Set(prev);
      next.add(ARCHIVE_LOG_ROOT);
      next.add(addDisciplineTarget);
      next.add(targetPath);
      return next;
    });
    setCurrentFolder(targetPath);
    setAddDisciplineTarget(null);
    setNewDisciplineInput('');
    setNewDisciplineError('');
    showNotice(
      'success',
      `تم إنشاء التخصص "${discCode}" داخل ${addDisciplineTarget} مع مجلدات INCOMING و OUTGOING تلقائياً.`
    );
  }, [addDisciplineTarget, newDisciplineInput, folderTree, customDisciplines, projectCode, showNotice]);

  const handleRemoveCustomDiscipline = useCallback(
    (parentFolder: string, discCode: string) => {
      const targetPath = `${parentFolder}/${discCode}`;
      const existingCount = folderFileCounts.get(targetPath) || 0;
      if (existingCount > 0) {
        showNotice('error', `لا يمكن إزالة "${discCode}" لأنه يحتوي على ${existingCount} ملف.`);
        return;
      }
      const remaining = (customDisciplines[parentFolder] || []).filter((d) => d !== discCode);
      const nextMap: CustomDisciplinesMap = { ...customDisciplines };
      if (remaining.length > 0) {
        nextMap[parentFolder] = remaining;
      } else {
        delete nextMap[parentFolder];
      }
      setCustomDisciplines(nextMap);
      saveCustomDisciplines(projectCode, nextMap);
      if (currentFolder === targetPath || currentFolder.startsWith(`${targetPath}/`)) {
        setCurrentFolder(parentFolder);
      }
      showNotice('info', `تمت إزالة التخصص المخصص "${discCode}" من ${parentFolder}.`);
    },
    [customDisciplines, folderFileCounts, projectCode, currentFolder, showNotice]
  );

  // Filtered files for the table
  const filteredFiles = useMemo(() => {
    const pq = prepareSmartSearchQuery(searchQuery);
    const hasGlobalSearch = pq.norm.length > 0 || typeFilter !== 'ALL' || disciplineFilter !== 'ALL';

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

        // Type filter (SD / IR / CPR / DS / TS / MS / MIR / MOS / QS / RFI / ...)
        if (typeFilter !== 'ALL') {
          const inferredType = parsed.type || inferCategoryFromFolder(file.folderPath);
          if (inferredType !== typeFilter) return false;
        }

        // Discipline filter (STR / ARC / SURVEY / SUR / MEP / ELEC / MECH / ...)
        if (disciplineFilter !== 'ALL') {
          const inferredDiscipline =
            parsed.discipline || inferDisciplineFromFolder(file.folderPath);
          if (inferredDiscipline !== disciplineFilter) return false;
        }

        // Search query (serial, filename, discipline, rev, type, folder path)
        if (pq.norm) {
          const matched = matchesSmartSearch(pq, [
            file.fileName,
            file.folderPath,
            parsed.type,
            parsed.discipline,
            parsed.serial,
            parsed.rev ? `rev ${parsed.rev} rev${parsed.rev} r${parsed.rev} ${parsed.rev}` : ''
          ]);

          if (!matched) return false;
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
  const uploadTargetFolder = normalizeArchiveFolderPath(currentFolder) || ARCHIVE_LOG_ROOT;
  const isIncomingUploadTarget = isIncomingArchiveFolder(uploadTargetFolder);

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
      if (isIncomingUploadTarget) {
        const ext = getFileExtension(file.name);
        const mime = (file.type || '').toLowerCase();
        if (ext !== 'pdf' || (mime && mime !== 'application/pdf' && mime !== 'application/octet-stream')) {
          skippedReasons.push(`فولدر INCOMING يقبل ملفات PDF فقط — تم رفض "${file.name}"`);
          continue;
        }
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
        const normalizedUploaded = normalizeArchiveFileDisplay(uploadedItem);
        setFiles((prev) => {
          const withoutSameKey = prev.filter((item) => item.key !== normalizedUploaded.key);
          return [normalizedUploaded, ...withoutSameKey];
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

  const handleOpenPreview = (item: ProjectArchiveFileItem) => {
    setPreviewFile(item);
  };

  const handleClosePreview = () => {
    setPreviewFile(null);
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
      if (previewFile?.key === target.key) {
        setPreviewFile(null);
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
      const allowsNewDiscipline = canEdit && isDisciplineEnabledFolder(node.path);

      const parentPath = node.path.includes('/')
        ? node.path.slice(0, node.path.lastIndexOf('/'))
        : '';
      const isCustomDisciplineNode =
        canEdit &&
        Boolean(parentPath) &&
        !isStandardArchiveFolder(node.path) &&
        (customDisciplines[parentPath] || []).includes(node.name);

      return (
        <div key={node.path}>
          <div
            className={`group flex items-center gap-1 rounded-xl px-2 py-1.5 text-xs transition-colors ${
              isSelected
                ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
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
              className="flex-1 min-w-0 flex items-center justify-between gap-1.5 text-right cursor-pointer py-0.5"
            >
              <span className="flex items-center gap-2 min-w-0">
                {isSelected || (hasChildren && isExpanded) ? (
                  <FolderOpen
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-blue-100' : 'text-violet-500 dark:text-violet-400'
                    }`}
                  />
                ) : (
                  <Folder
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-blue-100' : 'text-violet-500 dark:text-violet-400'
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

            {allowsNewDiscipline && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openAddDisciplineModal(node.path);
                }}
                title={`إضافة تخصص جديد داخل ${node.name}`}
                aria-label={`إضافة تخصص جديد داخل ${node.name}`}
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-opacity cursor-pointer ${
                  isSelected
                    ? 'hover:bg-blue-500/80 text-white opacity-90 hover:opacity-100'
                    : 'text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/80 dark:hover:bg-slate-700 opacity-0 group-hover:opacity-100 focus:opacity-100'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}

            {isCustomDisciplineNode && count === 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemoveCustomDiscipline(parentPath, node.name);
                }}
                title={`إزالة التخصص ${node.name}`}
                aria-label={`إزالة التخصص ${node.name}`}
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-opacity cursor-pointer ${
                  isSelected
                    ? 'hover:bg-rose-500/80 text-white opacity-80 hover:opacity-100'
                    : 'text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 opacity-0 group-hover:opacity-100 focus:opacity-100'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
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
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800">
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
                      accept={
                        isIncomingUploadTarget
                          ? '.pdf,application/pdf'
                          : '.pdf,.xlsx,.xls,.xlsm,.csv,.jpg,.jpeg,.png,.webp,.doc,.docx,.dwg,.dxf,.zip,.rar'
                      }
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={Boolean(activeUpload)}
                      title={isIncomingUploadTarget ? 'فولدر INCOMING يقبل ملفات PDF فقط' : 'رفع ملف إلى هذا الفولدر'}
                      className="px-4 py-2.5 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] active:bg-[#D19600] text-[#0B0D11] text-xs sm:text-sm font-bold flex items-center gap-2 shadow-xs cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <Upload className="w-4 h-4 shrink-0" />
                      <span>{isIncomingUploadTarget ? 'رفع PDF هنا' : 'رفع ملف هنا'}</span>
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
                ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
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
                ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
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
                ? 'bg-[#F5B301] text-[#0B0D11] shadow-xs'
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
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-[#F5B301]/60"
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
          <div className="p-3 sm:p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
            <MobileFilterDrawer
              activeCount={activeFiltersCount}
              label="تصفية وبحث الملفات"
              onReset={resetFilters}
            >
              <div className="flex flex-col md:flex-row gap-2.5">
                {/* Quick Search */}
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="بحث سريع بالرقم التسلسلي (0001)، اسم الملف، التخصص (STR / ARC / MEP)، أو رقم الإصدار (Rev)..."
                    className="w-full pr-10 pl-9 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#F5B301]/60/30 focus:border-blue-500 transition-all"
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

                {/* Filter Controls */}
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
                  <select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                    aria-label="تصفية حسب التصنيف"
                    className="w-full sm:w-auto px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#F5B301]/60/30 cursor-pointer"
                  >
                    <option value="ALL">كل التصنيفات</option>
                    {STANDARD_LOG_CATEGORY_CODES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>

                  <select
                    value={disciplineFilter}
                    onChange={(e) => setDisciplineFilter(e.target.value)}
                    aria-label="تصفية حسب التخصص"
                    className="w-full sm:w-auto px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#F5B301]/60/30 cursor-pointer"
                  >
                    <option value="ALL">كل التخصصات</option>
                    {disciplineFilterOptions.map((disc) => (
                      <option key={disc} value={disc}>
                        {disc}
                      </option>
                    ))}
                  </select>

                  {canEdit && isDisciplineEnabledFolder(currentFolder) && (
                    <button
                      type="button"
                      onClick={() => openAddDisciplineModal(currentFolder)}
                      className="col-span-2 sm:col-span-1 px-3 py-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                      <span>إضافة تخصص</span>
                    </button>
                  )}

                  {activeFiltersCount > 0 && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="col-span-2 sm:col-span-1 px-2.5 py-2 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer transition-colors"
                    >
                      مسح الفلاتر
                    </button>
                  )}
                </div>
              </div>
            </MobileFilterDrawer>

            {/* Direct Subfolder Shortcuts when inside a parent folder */}
            {(activeSubfolders.length > 0 || (canEdit && isDisciplineEnabledFolder(currentFolder))) && (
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
                      <Folder className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400 shrink-0" />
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
                {canEdit && isDisciplineEnabledFolder(currentFolder) && (
                  <button
                    type="button"
                    onClick={() => openAddDisciplineModal(currentFolder)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-dashed border-blue-300 dark:border-blue-700 text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>تخصص جديد</span>
                  </button>
                )}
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
                className="px-4 py-2 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold cursor-pointer transition-colors"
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
                    : isIncomingUploadTarget
                      ? `فولدر "${uploadTargetFolder}" يقبل ملفات PDF فقط.`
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
                    className="px-4 py-2 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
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
                                              ? 'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800'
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
                                    <Folder className="w-3 h-3 text-violet-500 shrink-0" />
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
                                      ? 'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800'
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

      {/* Shared Quick Preview Modal */}
      <ArchiveFilePreviewModal
        file={previewFile}
        onClose={handleClosePreview}
        onDownloadError={(msg) => showNotice('error', msg)}
      />

      {/* Move to Recycle Bin Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !deletingKey && setDeleteTarget(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-md max-h-[92dvh] overflow-y-auto p-5 pb-safe space-y-4"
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
      {/* Add Custom Discipline Modal (auto-creates INCOMING & OUTGOING virtually) */}
      {addDisciplineTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setAddDisciplineTarget(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-md max-h-[92dvh] overflow-y-auto p-5 pb-safe space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                  <FolderPlus className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                    إضافة تخصص جديد
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    داخل <span dir="ltr" className="font-mono font-bold text-slate-700 dark:text-slate-200">{addDisciplineTarget}</span> — سيتم إنشاء مجلدي <span dir="ltr" className="font-mono font-bold">INCOMING</span> و <span dir="ltr" className="font-mono font-bold">OUTGOING</span> تلقائياً.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAddDisciplineTarget(null)}
                aria-label="إغلاق"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                رمز التخصص (بالإنجليزية)
              </label>
              <input
                type="text"
                dir="ltr"
                autoFocus
                value={newDisciplineInput}
                onChange={(e) => {
                  setNewDisciplineInput(e.target.value.toUpperCase());
                  if (newDisciplineError) setNewDisciplineError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleConfirmAddDiscipline();
                  }
                }}
                placeholder="مثال: MEP أو ELEC أو MECH"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#F5B301]/60/30 focus:border-blue-500"
              />
              {newDisciplineError && (
                <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                  {newDisciplineError}
                </p>
              )}

              <div className="pt-1 space-y-1.5">
                <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500">
                  اختيار سريع:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_DISCIPLINE_SUGGESTIONS.map((disc) => (
                    <button
                      key={disc}
                      type="button"
                      onClick={() => {
                        setNewDisciplineInput(disc);
                        setNewDisciplineError('');
                      }}
                      dir="ltr"
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-400 dark:hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 text-xs font-mono font-bold text-slate-700 dark:text-slate-200 cursor-pointer transition-colors"
                    >
                      {disc}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAddDisciplineTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmAddDiscipline}
                className="px-4 py-2 rounded-xl bg-[#F5B301] hover:bg-[#E0A300] dark:hover:bg-[#FFBF1A] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة التخصص</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
