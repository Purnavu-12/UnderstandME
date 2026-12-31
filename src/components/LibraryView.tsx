import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Database,
  FileText,
  Film,
  HardDrive,
  Highlighter,
  Image as ImageIcon,
  Keyboard,
  Moon,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DocumentSummary,
  HealthResponse,
  ReadingTheme,
  RecentHighlightSummary,
  UploadDocumentResponse,
} from '../../shared/types.ts';
import { computeReadingProgress } from '../lib/book-cover.ts';
import { BookCover } from './BookCover.tsx';

interface LibraryViewProps {
  documents: DocumentSummary[];
  recentHighlights: RecentHighlightSummary[];
  loading: boolean;
  health: HealthResponse | null;
  healthError: string | null;
  theme: ReadingTheme;
  onThemeChange: (theme: ReadingTheme) => void;
  onUpload: (file: File) => Promise<UploadDocumentResponse>;
  onOpen: (documentId: string, highlightId?: string) => void;
  onUpdate: (documentId: string, updates: { title?: string; author?: string | null }) => Promise<void>;
  onDelete: (documentId: string) => Promise<void>;
  onOpenShortcuts?: () => void;
  onOpenSearch?: () => void;
}

type ShelfFilter = 'all' | 'in_progress' | 'unread' | 'pdf' | 'epub' | 'text' | 'notes';
type ShelfSort = 'recent' | 'title' | 'notes';

const FILTER_CHIPS: Array<{ id: ShelfFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'unread', label: 'Unread' },
  { id: 'pdf', label: 'PDF' },
  { id: 'epub', label: 'EPUB' },
  { id: 'text', label: 'TXT / MD' },
  { id: 'notes', label: 'With notes' },
];

function isDocInProgress(doc: DocumentSummary): boolean {
  if (doc.lastOpenedAt) return true;
  if ((doc.progressPercent ?? 0) > 0) return true;
  return doc.format === 'pdf' ? doc.progressSection > 1 : doc.progressSection > 0;
}

type UploadNotice =
  | { kind: 'success'; message: string }
  | { kind: 'info'; message: string }
  | { kind: 'error'; message: string };

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return 'Just added';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatLocationChip(h: RecentHighlightSummary): string {
  if (h.documentFormat === 'pdf') return `p. ${h.section}`;
  if (h.documentFormat === 'epub') return `Ch. ${h.section + 1}`;
  return `Sec. ${h.section + 1}`;
}

function formatUnitCount(doc: DocumentSummary): string | null {
  if (!doc.pageCount || doc.pageCount <= 0) return null;
  if (doc.format === 'epub') {
    return `${doc.pageCount} ch.`;
  }
  return `${doc.pageCount} p.`;
}

export function LibraryView({
  documents,
  recentHighlights,
  loading,
  health,
  healthError,
  theme,
  onThemeChange,
  onUpload,
  onOpen,
  onUpdate,
  onDelete,
  onOpenShortcuts,
  onOpenSearch,
}: LibraryViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const dragDepthRef = useRef(0);

  const [isDraggingWindow, setIsDraggingWindow] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [notice, setNotice] = useState<UploadNotice | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<ShelfFilter>('all');
  const [sortBy, setSortBy] = useState<ShelfSort>('recent');
  const [statusOpen, setStatusOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const showSetupBanner = health !== null && !health.aiConfigured;
  const allSystemsReady = Boolean(health?.aiConfigured && health?.dbReady && health?.storageReady);

  useEffect(() => {
    if (!statusOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (statusRef.current && !statusRef.current.contains(e.target as Node)) {
        setStatusOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStatusOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [statusOpen]);

  // Full-window drag-and-drop listeners
  useEffect(() => {
    const hasFiles = (e: globalThis.DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const handleDragEnter = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingWindow(true);
    };
    const handleDragOver = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const handleDragLeave = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingWindow(false);
      }
    };
    const handleDrop = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingWindow(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) void handleFile(file);
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
    };
  });

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setIsUploading(true);
    setNotice(null);
    try {
      const result = await onUpload(file);
      if (result.deduplicated) {
        setNotice({
          kind: 'info',
          message: `"${result.document.title}" is already on your shelf (deduplicated by SHA-256).`,
        });
      } else {
        setNotice({
          kind: 'success',
          message: `Added "${result.document.title}" (${result.document.format.toUpperCase()}) to your shelf.`,
        });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Upload failed.',
      });
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    void handleFile(event.target.files?.[0]);
  }

  function handleZoneDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingWindow(false);
    void handleFile(event.dataTransfer.files?.[0]);
  }

  async function handleConfirmDelete(id: string) {
    setDeletingId(id);
    setNotice(null);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to delete document.',
      });
    } finally {
      setDeletingId(null);
    }
  }

  function startEdit(doc: DocumentSummary) {
    setConfirmDeleteId(null);
    setEditingDocId(doc.id);
    setEditTitle(doc.title);
    setEditAuthor(doc.author ?? '');
  }

  function cancelEdit() {
    setEditingDocId(null);
    setEditTitle('');
    setEditAuthor('');
  }

  async function saveEdit(id: string) {
    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) {
      setNotice({ kind: 'error', message: 'Title cannot be empty.' });
      return;
    }
    setSavingEdit(true);
    setNotice(null);
    try {
      const trimmedAuthor = editAuthor.trim();
      await onUpdate(id, {
        title: trimmedTitle,
        author: trimmedAuthor.length > 0 ? trimmedAuthor : null,
      });
      setEditingDocId(null);
      setNotice({ kind: 'success', message: `Renamed to "${trimmedTitle}".` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to update metadata.',
      });
    } finally {
      setSavingEdit(false);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isDefaultView = !normalizedQuery && activeFilter === 'all' && sortBy === 'recent';

  const filteredDocuments = useMemo(() => {
    const list = documents.filter((doc) => {
      if (normalizedQuery) {
        const matchesQuery =
          doc.title.toLowerCase().includes(normalizedQuery) ||
          doc.format.toLowerCase().includes(normalizedQuery) ||
          (doc.author && doc.author.toLowerCase().includes(normalizedQuery));
        if (!matchesQuery) return false;
      }
      if (activeFilter === 'in_progress') return isDocInProgress(doc);
      if (activeFilter === 'unread') return !isDocInProgress(doc);
      if (activeFilter === 'pdf') return doc.format === 'pdf';
      if (activeFilter === 'epub') return doc.format === 'epub';
      if (activeFilter === 'text') return doc.format === 'txt' || doc.format === 'md';
      if (activeFilter === 'notes') return doc.highlightCount > 0;
      return true;
    });

    if (sortBy === 'title') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (sortBy === 'notes') {
      return [...list].sort((a, b) => {
        if (b.highlightCount !== a.highlightCount) {
          return b.highlightCount - a.highlightCount;
        }
        const aTime = a.lastOpenedAt || a.createdAt;
        const bTime = b.lastOpenedAt || b.createdAt;
        return bTime.localeCompare(aTime);
      });
    }
    return list;
  }, [documents, normalizedQuery, activeFilter, sortBy]);

  // Hero is most recently opened or latest added document (already sorted by backend)
  const heroDoc = isDefaultView && documents.length > 0 ? documents[0] : null;
  const shelfDocs = heroDoc ? documents.slice(1) : filteredDocuments;

  const totalHighlights = useMemo(
    () => documents.reduce((sum, d) => sum + (d.highlightCount || 0), 0),
    [documents],
  );

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-ink)]">
      {/* Hidden global file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,.markdown,.pdf,.epub"
        onChange={handleInputChange}
        className="sr-only"
        aria-label="Import a text, Markdown, PDF, or EPUB file"
      />

      {/* Full-window drag-and-drop overlay */}
      <AnimatePresence>
        {isDraggingWindow && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onDrop={handleZoneDrop}
            onDragOver={(e) => e.preventDefault()}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--surface-canvas)]/88 p-6 backdrop-blur-md"
          >
            <div className="flex max-w-md flex-col items-center rounded-2xl border-2 border-dashed border-[var(--brand-accent)] bg-[var(--surface-card)] px-10 py-12 text-center shadow-2xl">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--brand-accent)] text-[#1C1B18]">
                <Upload className="h-6 w-6" />
              </span>
              <p className="mt-4 font-serif text-2xl font-semibold tracking-tight">
                Drop to shelve this book
              </p>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                Drop .txt, .md, .pdf, or .epub to add to your library
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Single-row top bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--line-border)]/80 bg-[var(--surface-header)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          {/* Logo mark */}
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="flex shrink-0 items-center gap-2.5 text-left"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--brand-accent)] text-[#1C1B18] shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)]"
            >
              <BookOpen className="h-4 w-4" />
            </span>
            <span className="font-serif text-lg font-semibold tracking-[-0.02em] sm:text-xl">
              UnderstandME
            </span>
          </button>

          {/* Right cluster: Search (when populated) + Status dot pill + Import */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            {documents.length > 0 && (
              <div className="relative hidden w-48 sm:block md:w-64">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search library…"
                  aria-label="Search library"
                  className="h-8 w-full rounded-lg border border-[var(--line-border)] bg-[var(--surface-card)]/80 pl-8 pr-7 text-xs text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:border-[var(--text-ink)] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            {/* System Status dot pill + popover */}
            <div ref={statusRef} className="relative">
              <button
                type="button"
                aria-label="System status"
                aria-haspopup="dialog"
                aria-expanded={statusOpen}
                onClick={() => setStatusOpen((prev) => !prev)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-border)] bg-[var(--surface-card)]/75 px-2.5 text-xs font-medium text-[var(--text-muted)] hover:border-[var(--text-muted)]/60 hover:text-[var(--text-ink)]"
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    healthError
                      ? 'bg-[var(--brand-signal)]'
                      : allSystemsReady
                        ? 'bg-emerald-500'
                        : 'bg-amber-400'
                  }`}
                />
                <span className="hidden md:inline">
                  {healthError ? 'Offline' : allSystemsReady ? 'Ready' : 'Status'}
                </span>
              </button>

              <AnimatePresence>
                {statusOpen && (
                  <motion.div
                    role="dialog"
                    aria-label="System status details"
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.14 }}
                    className="editorial-card absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-xl p-4"
                  >
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                        Local Workspace
                      </span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {health?.nodeVersion ?? 'Node'}
                      </span>
                    </div>

                    <div className="space-y-2.5 text-xs">
                      <StatusRow
                        icon={<Sparkles className="h-3.5 w-3.5" />}
                        label="AI Service"
                        value={health ? (health.aiConfigured ? 'Configured' : 'Needs key') : 'Checking…'}
                        ready={health?.aiConfigured ?? false}
                      />
                      <StatusRow
                        icon={<Database className="h-3.5 w-3.5" />}
                        label="SQLite Store"
                        value={health ? (health.dbReady ? 'Ready' : 'Offline') : 'Checking…'}
                        ready={health?.dbReady ?? false}
                      />
                      <StatusRow
                        icon={<HardDrive className="h-3.5 w-3.5" />}
                        label="Local Storage"
                        value={health ? (health.storageReady ? 'Ready' : 'Offline') : 'Checking…'}
                        ready={health?.storageReady ?? false}
                      />
                    </div>

                    {health && (
                      <div className="mt-3.5 border-t border-[var(--line-border)] pt-3 font-mono text-[10px] leading-relaxed text-[var(--text-muted)]">
                        <p className="truncate">Text: {health.models.text}</p>
                        <p className="truncate">Image: {health.models.image}</p>
                      </div>
                    )}

                    <div className="mt-3.5 border-t border-[var(--line-border)] pt-3">
                      <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                        Appearance
                      </p>
                      <div
                        role="group"
                        aria-label="Workspace theme"
                        className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--surface-subtle)] p-0.5 text-[11px]"
                      >
                        {(
                          [
                            { id: 'light', label: 'Paper', icon: <Sun className="h-3 w-3" /> },
                            { id: 'sepia', label: 'Sepia', icon: <BookOpen className="h-3 w-3" /> },
                            { id: 'dark', label: 'Night', icon: <Moon className="h-3 w-3" /> },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={theme === opt.id}
                            onClick={() => onThemeChange(opt.id)}
                            className={`inline-flex items-center justify-center gap-1 rounded-md py-1 font-medium ${
                              theme === opt.id
                                ? 'bg-[var(--brand-accent)] text-[#1C1B18]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                            }`}
                          >
                            {opt.icon}
                            <span>{opt.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {onOpenSearch && documents.length > 0 && (
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label="Search books and notes"
                title="Search books & notes (Ctrl+K)"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line-border)] bg-[var(--surface-card)]/75 px-2.5 text-xs font-medium text-[var(--text-muted)] hover:border-[var(--text-muted)]/60 hover:text-[var(--text-ink)]"
              >
                <Search className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Search</span>
                <kbd className="hidden rounded bg-[var(--surface-subtle)] px-1 py-0.5 font-mono text-[9.5px] lg:inline">
                  Ctrl+K
                </kbd>
              </button>
            )}

            {onOpenShortcuts && (
              <button
                type="button"
                onClick={onOpenShortcuts}
                aria-label="Keyboard shortcuts"
                title="Keyboard shortcuts (?)"
                className="hidden h-8 w-8 items-center justify-center rounded-lg border border-[var(--line-border)] bg-[var(--surface-card)]/75 text-[var(--text-muted)] hover:border-[var(--text-muted)]/60 hover:text-[var(--text-ink)] sm:inline-flex"
              >
                <Keyboard className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--text-ink)] px-3 text-xs font-semibold text-[var(--surface-canvas)] hover:opacity-90 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isUploading ? 'Importing…' : 'Import'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Optional non-blocking setup banner */}
      {showSetupBanner && (
        <div className="border-b border-amber-300/60 bg-amber-50/90 text-amber-950 dark:border-amber-700/40 dark:bg-amber-950/30 dark:text-amber-100">
          <div className="mx-auto flex max-w-6xl items-center gap-2.5 px-4 py-2 text-xs sm:px-6">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <p>
              Add <code className="rounded bg-amber-200/70 px-1 py-0.5 font-mono text-[11px] dark:bg-amber-900/60">GEMINI_API_KEY</code> to{' '}
              <code className="rounded bg-amber-200/70 px-1 py-0.5 font-mono text-[11px] dark:bg-amber-900/60">.env.local</code> and restart to enable AI explanations and visuals.
            </p>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        {healthError && (
          <div
            role="alert"
            className="mb-6 flex items-start gap-3 rounded-xl border border-red-300/70 bg-red-50 px-4 py-3 text-sm text-red-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>
              <p className="font-semibold">Server health check unavailable</p>
              <p className="mt-0.5 text-xs">{healthError}</p>
            </div>
          </div>
        )}

        {/* Mobile search input */}
        {documents.length > 0 && (
          <div className="relative mb-6 sm:hidden">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search library…"
              aria-label="Search library"
              className="h-9 w-full rounded-lg border border-[var(--line-border)] bg-[var(--surface-card)] pl-9 pr-8 text-xs text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:border-[var(--text-ink)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Upload feedback toast/notice */}
        <AnimatePresence>
          {notice && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              role={notice.kind === 'error' ? 'alert' : 'status'}
              className={`mb-6 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
                notice.kind === 'error'
                  ? 'border-red-300/80 bg-red-50 text-red-900'
                  : notice.kind === 'info'
                    ? 'border-[var(--line-border)] bg-[var(--surface-subtle)] text-[var(--text-ink)]'
                    : 'border-emerald-300/80 bg-emerald-50 text-emerald-950'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {notice.kind === 'error' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                )}
                <span>{notice.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notice"
                className="shrink-0 opacity-60 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {loading ? (
          <div className="editorial-card rounded-2xl p-12 text-center text-sm text-[var(--text-muted)]">
            Preparing your reading desk…
          </div>
        ) : documents.length === 0 ? (
          /* EMPTY STATE: warm editorial welcome + dropzone */
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto max-w-2xl py-6 sm:py-14"
          >
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-[var(--text-muted)]">
              Personal Reading Desk
            </p>
            <h1 className="mt-3 font-serif text-4xl font-medium leading-[1.1] tracking-[-0.025em] sm:text-6xl">
              Read deeply. Understand{' '}
              <mark className="whitespace-nowrap rounded-[3px] bg-[var(--brand-accent)] px-2 py-0.5 text-[#1C1B18]">
                on demand
              </mark>
              .
            </h1>
            <p className="mt-5 max-w-xl text-base leading-7 text-[var(--text-muted)]">
              A quiet, local-first study shelf for your books, papers, and notes. Highlight any
              passage to unpack its meaning, generate a visual diagram, or ask a follow-up — all
              stored privately on this machine.
            </p>

            <div
              onDrop={handleZoneDrop}
              onDragOver={(e) => e.preventDefault()}
              className="editorial-card mt-10 flex flex-col items-center rounded-2xl border-dashed px-6 py-12 text-center sm:py-14"
            >
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--surface-subtle)] text-[var(--text-ink)]">
                <Upload className="h-5 w-5" />
              </span>
              <p className="mt-4 font-serif text-xl font-medium tracking-tight">
                {isUploading ? 'Shelving document…' : 'Place your first book on the desk'}
              </p>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                Drop a <span className="font-mono">.txt</span>,{' '}
                <span className="font-mono">.md</span>,{' '}
                <span className="font-mono">.pdf</span>, or{' '}
                <span className="font-mono">.epub</span> file · up to 25 MB · SHA-256 deduplicated
              </p>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[var(--text-ink)] px-5 py-2.5 text-xs font-semibold text-[var(--surface-canvas)] hover:opacity-90 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Choose file
              </button>
            </div>
          </motion.section>
        ) : (
          /* POPULATED READING DESK */
          <div className="space-y-10 sm:space-y-12">
            {/* Compact editorial desk greeting & summary */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-serif text-3xl font-medium tracking-[-0.02em] sm:text-4xl">
                  Your Reading Desk
                </h1>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                  {documents.length} {documents.length === 1 ? 'volume' : 'volumes'} on your shelf
                  {totalHighlights > 0
                    ? ` · ${totalHighlights} saved ${totalHighlights === 1 ? 'highlight' : 'highlights'}`
                    : ''}
                </p>
              </div>
              <p className="hidden font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--text-muted)] sm:block">
                Drop any file to import
              </p>
            </div>

            {/* Continue Reading Hero Card */}
            {heroDoc && (
              <motion.section
                aria-label="Continue reading"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="editorial-card editorial-card-interactive group grid overflow-hidden rounded-2xl sm:grid-cols-[200px_1fr] md:grid-cols-[230px_1fr]">
                  {/* Typographic cover column */}
                  <button
                    type="button"
                    onClick={() => onOpen(heroDoc.id)}
                    className="flex items-center justify-center bg-[var(--surface-subtle)] p-6 text-left sm:p-5"
                  >
                    <BookCover
                      id={heroDoc.id}
                      title={heroDoc.title}
                      author={heroDoc.author}
                      format={heroDoc.format}
                      size="hero"
                      className="w-36 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:rotate-[-0.5deg] sm:w-full"
                    />
                  </button>

                  {/* Metadata & progress column */}
                  <div className="flex flex-col justify-between p-6 sm:p-8">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-accent)]/35 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-ink)]">
                          Continue reading
                        </span>
                        <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                          {heroDoc.format}
                        </span>
                        {heroDoc.highlightCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                            <Highlighter className="h-3 w-3" />
                            {heroDoc.highlightCount}
                          </span>
                        )}
                        {heroDoc.needsOcr && (
                          <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            Needs OCR
                          </span>
                        )}
                      </div>

                      {editingDocId === heroDoc.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void saveEdit(heroDoc.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              cancelEdit();
                            }
                          }}
                          className="mt-4 max-w-md space-y-2.5"
                        >
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            aria-label="Document title"
                            placeholder="Title"
                            autoFocus
                            className="h-9 w-full rounded-lg border border-[var(--line-border)] bg-[var(--surface-canvas)] px-3 font-serif text-lg font-medium text-[var(--text-ink)] focus:border-[var(--text-ink)] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={editAuthor}
                            onChange={(e) => setEditAuthor(e.target.value)}
                            aria-label="Document author"
                            placeholder="Author (optional)"
                            className="h-8 w-full rounded-lg border border-[var(--line-border)] bg-[var(--surface-canvas)] px-3 text-xs text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:border-[var(--text-ink)] focus:outline-none"
                          />
                          <div className="flex items-center gap-2 pt-0.5">
                            <button
                              type="submit"
                              disabled={savingEdit}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--text-ink)] px-3.5 text-xs font-semibold text-[var(--surface-canvas)] hover:opacity-90 disabled:opacity-50"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>{savingEdit ? 'Saving…' : 'Save'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={cancelEdit}
                              className="h-8 rounded-lg border border-[var(--line-border)] px-3 text-xs text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <div className="mt-4 flex items-start justify-between gap-2">
                            <h2 className="font-serif text-2xl font-semibold leading-tight tracking-[-0.02em] sm:text-3xl">
                              <button
                                type="button"
                                onClick={() => onOpen(heroDoc.id)}
                                className="text-left hover:underline decoration-[var(--brand-accent)] decoration-2 underline-offset-4"
                              >
                                {heroDoc.title}
                              </button>
                            </h2>
                            <button
                              type="button"
                              onClick={() => startEdit(heroDoc)}
                              aria-label={`Edit ${heroDoc.title}`}
                              title="Rename or edit author"
                              className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-ink)]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {heroDoc.author && (
                            <p className="mt-1.5 text-sm text-[var(--text-muted)]">{heroDoc.author}</p>
                          )}
                        </>
                      )}
                      <p className="mt-2 text-xs text-[var(--text-muted)]">
                        {formatBytes(heroDoc.byteSize)}
                        {formatUnitCount(heroDoc) ? ` · ${formatUnitCount(heroDoc)}` : ''}
                        {heroDoc.lastOpenedAt
                          ? ` · Last opened ${formatDate(heroDoc.lastOpenedAt)}`
                          : ` · Added ${formatDate(heroDoc.createdAt)}`}
                      </p>
                    </div>

                    <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                      {(() => {
                        const progress = computeReadingProgress(heroDoc);
                        return (
                          <div className="w-full max-w-xs">
                            <div className="mb-1.5 flex items-center justify-between text-[11px]">
                              <span className="font-medium text-[var(--text-muted)]">
                                {progress.label}
                              </span>
                              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                {Math.round(progress.ratio * 100)}%
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                              <div
                                className="h-full rounded-full bg-[var(--brand-accent)] transition-all duration-300"
                                style={{ width: `${Math.max(progress.ratio * 100, heroDoc.lastOpenedAt ? 4 : 0)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={() => onOpen(heroDoc.id)}
                        className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-[var(--text-ink)] px-5 text-xs font-semibold text-[var(--surface-canvas)] hover:opacity-90"
                      >
                        <span>Continue reading</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </motion.section>
            )}

            {/* Recent Highlights strip (only in default reading desk view) */}
            {isDefaultView && recentHighlights.length > 0 && (
              <motion.section
                aria-label="Recent highlights"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.32, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="mb-3.5 flex items-center justify-between">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">
                    Recent Highlights
                  </h2>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    Jump back to passage
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {recentHighlights.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => onOpen(h.documentId, h.id)}
                      className="editorial-card editorial-card-interactive group flex flex-col justify-between rounded-xl p-4 text-left"
                    >
                      <blockquote className="line-clamp-3 border-l-2 border-[var(--brand-accent)] pl-3 font-serif text-[14.5px] leading-snug text-[var(--text-ink)]">
                        {h.snippet}
                      </blockquote>

                      <div className="mt-3.5 flex items-center justify-between gap-2 pt-2 border-t border-[var(--line-border)]/70">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[11px] font-medium text-[var(--text-muted)] group-hover:text-[var(--text-ink)]">
                            {h.documentTitle}
                          </span>
                          <span className="shrink-0 rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-[var(--text-muted)]">
                            {formatLocationChip(h)}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1 text-[var(--text-muted)]">
                          {h.hasText && (
                            <span title="Saved text explanation" className="inline-flex h-5 w-5 items-center justify-center rounded bg-[var(--surface-subtle)]">
                              <Sparkles className="h-2.5 w-2.5" />
                            </span>
                          )}
                          {h.hasImage && (
                            <span title="Saved visual explanation" className="inline-flex h-5 w-5 items-center justify-center rounded bg-[var(--surface-subtle)]">
                              <ImageIcon className="h-2.5 w-2.5" />
                            </span>
                          )}
                          {h.hasVideo && (
                            <span title="Saved animated video explainer" className="inline-flex h-5 w-5 items-center justify-center rounded bg-[var(--surface-subtle)]">
                              <Film className="h-2.5 w-2.5" />
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </motion.section>
            )}

            {/* Your Shelf grid */}
            <motion.section
              aria-label="Your shelf"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.32, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="mb-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">
                    {!isDefaultView
                      ? `Matches (${filteredDocuments.length})`
                      : heroDoc
                        ? `Your Shelf (${shelfDocs.length})`
                        : `Your Shelf (${documents.length})`}
                  </h2>

                  <div className="flex items-center gap-1.5">
                    <label htmlFor="shelf-sort" className="text-[11px] text-[var(--text-muted)]">
                      Sort
                    </label>
                    <select
                      id="shelf-sort"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as ShelfSort)}
                      className="h-7 rounded-lg border border-[var(--line-border)] bg-[var(--surface-card)] px-2 text-[11px] font-medium text-[var(--text-ink)] focus:border-[var(--text-ink)] focus:outline-none"
                    >
                      <option value="recent">Recent</option>
                      <option value="title">Title</option>
                      <option value="notes">Most notes</option>
                    </select>
                  </div>
                </div>

                {/* Compact filter chips */}
                <div
                  role="tablist"
                  aria-label="Filter library"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {FILTER_CHIPS.map((chip) => {
                    const active = activeFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveFilter(chip.id)}
                        className={`h-7 rounded-full px-3 text-[11px] font-medium transition-colors ${
                          active
                            ? 'bg-[var(--text-ink)] text-[var(--surface-canvas)]'
                            : 'border border-[var(--line-border)] bg-[var(--surface-card)]/70 text-[var(--text-muted)] hover:border-[var(--text-muted)]/60 hover:text-[var(--text-ink)]'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {shelfDocs.length === 0 ? (
                <div className="editorial-card rounded-xl p-8 text-center">
                  <FileText className="mx-auto h-5 w-5 text-[var(--text-muted)]" />
                  <p className="mt-2.5 text-sm font-medium">
                    {!isDefaultView
                      ? 'No volumes match your current search or filter.'
                      : 'All of your reading is front and center above.'}
                  </p>
                  {!isDefaultView ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setActiveFilter('all');
                        setSortBy('recent');
                      }}
                      className="mt-3 text-xs font-semibold underline decoration-[var(--brand-accent)] underline-offset-4"
                    >
                      Reset filters
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-3 text-xs font-semibold underline decoration-[var(--brand-accent)] underline-offset-4"
                    >
                      Import another volume
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  {shelfDocs.map((doc) => {
                    const progress = computeReadingProgress(doc);
                    const isConfirming = confirmDeleteId === doc.id;
                    const isDeleting = deletingId === doc.id;
                    const isEditing = editingDocId === doc.id;

                    return (
                      <article
                        key={doc.id}
                        className="editorial-card editorial-card-interactive group relative flex flex-col overflow-hidden rounded-xl"
                      >
                        <button
                          type="button"
                          onClick={() => onOpen(doc.id)}
                          className="relative flex items-center justify-center bg-[var(--surface-subtle)] p-4 pb-3"
                        >
                          <BookCover
                            id={doc.id}
                            title={doc.title}
                            author={doc.author}
                            format={doc.format}
                            size="shelf"
                            className="w-full max-w-[140px] transition-transform duration-300 group-hover:-translate-y-0.5"
                          />
                        </button>

                        <div className="flex flex-1 flex-col justify-between p-3.5">
                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void saveEdit(doc.id);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  cancelEdit();
                                }
                              }}
                              className="space-y-2"
                            >
                              <input
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                aria-label="Document title"
                                placeholder="Title"
                                autoFocus
                                className="h-7 w-full rounded-md border border-[var(--line-border)] bg-[var(--surface-canvas)] px-2 text-xs font-medium text-[var(--text-ink)] focus:border-[var(--text-ink)] focus:outline-none"
                              />
                              <input
                                type="text"
                                value={editAuthor}
                                onChange={(e) => setEditAuthor(e.target.value)}
                                aria-label="Document author"
                                placeholder="Author (optional)"
                                className="h-7 w-full rounded-md border border-[var(--line-border)] bg-[var(--surface-canvas)] px-2 text-[11px] text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:border-[var(--text-ink)] focus:outline-none"
                              />
                              <div className="flex items-center gap-1.5 pt-0.5">
                                <button
                                  type="submit"
                                  disabled={savingEdit}
                                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-[var(--text-ink)] py-1 text-[11px] font-semibold text-[var(--surface-canvas)] hover:opacity-90 disabled:opacity-50"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>{savingEdit ? 'Saving…' : 'Save'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={savingEdit}
                                  onClick={cancelEdit}
                                  className="rounded-md border border-[var(--line-border)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          ) : (
                            <>
                              <div>
                                <button
                                  type="button"
                                  onClick={() => onOpen(doc.id)}
                                  className="line-clamp-2 text-left font-serif text-[15px] font-semibold leading-snug text-[var(--text-ink)] hover:underline decoration-[var(--brand-accent)] decoration-2 underline-offset-2"
                                >
                                  {doc.title}
                                </button>
                                {doc.author && (
                                  <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                                    {doc.author}
                                  </p>
                                )}
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                                  <span className="font-mono text-[9.5px] font-semibold uppercase">
                                    {doc.format}
                                  </span>
                                  {formatUnitCount(doc) && <span>· {formatUnitCount(doc)}</span>}
                                  {doc.highlightCount > 0 && (
                                    <span className="inline-flex items-center gap-0.5">
                                      · <Highlighter className="h-2.5 w-2.5" /> {doc.highlightCount}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="mt-3">
                                {/* Thin progress bar */}
                                <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                                  <div
                                    className="h-full rounded-full bg-[var(--brand-accent)]"
                                    style={{ width: `${Math.max(progress.ratio * 100, doc.lastOpenedAt ? 5 : 0)}%` }}
                                  />
                                </div>

                                {isConfirming ? (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => void handleConfirmDelete(doc.id)}
                                      className="flex-1 rounded-md bg-red-600 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                                    >
                                      {isDeleting ? 'Removing…' : 'Confirm'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="rounded-md border border-[var(--line-border)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-ink)]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                                    <span>{progress.label}</span>
                                    <div className="flex items-center gap-0.5">
                                      <button
                                        type="button"
                                        onClick={() => startEdit(doc)}
                                        aria-label={`Edit ${doc.title}`}
                                        title="Rename or edit author"
                                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] opacity-70 hover:bg-[var(--surface-subtle)] hover:text-[var(--text-ink)] hover:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                                      >
                                        <Pencil className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(doc.id)}
                                        aria-label={`Delete ${doc.title}`}
                                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] opacity-70 hover:bg-red-500/10 hover:text-red-600 hover:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </motion.section>
          </div>
        )}
      </main>
    </div>
  );
}

interface StatusRowProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  ready: boolean;
}

function StatusRow({ icon, label, value, ready }: StatusRowProps) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2 text-[var(--text-muted)]">
        {icon}
        <span>{label}</span>
      </div>
      <div className="flex items-center gap-1.5 font-medium text-[var(--text-ink)]">
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 rounded-full ${ready ? 'bg-emerald-500' : 'bg-amber-400'}`}
        />
        <span>{value}</span>
      </div>
    </div>
  );
}
