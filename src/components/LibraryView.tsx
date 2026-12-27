import { useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Database,
  FileText,
  HardDrive,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DocumentSummary, HealthResponse, UploadDocumentResponse } from '../../shared/types.ts';

interface LibraryViewProps {
  documents: DocumentSummary[];
  loading: boolean;
  health: HealthResponse | null;
  healthError: string | null;
  onUpload: (file: File) => Promise<UploadDocumentResponse>;
  onOpen: (documentId: string) => void;
  onDelete: (documentId: string) => Promise<void>;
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
  if (!iso) return 'Never opened';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function LibraryView({
  documents,
  loading,
  health,
  healthError,
  onUpload,
  onOpen,
  onDelete,
}: LibraryViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [notice, setNotice] = useState<UploadNotice | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const showSetupBanner = health !== null && !health.aiConfigured;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setIsUploading(true);
    setNotice(null);
    try {
      const result = await onUpload(file);
      if (result.deduplicated) {
        setNotice({
          kind: 'info',
          message: `"${result.document.title}" is already in your library (deduplicated by SHA-256).`,
        });
      } else {
        setNotice({
          kind: 'success',
          message: `Added "${result.document.title}" (${result.document.format.toUpperCase()}).`,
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
    const file = event.target.files?.[0];
    void handleFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    void handleFile(file);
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

  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)]">
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface)]/80 backdrop-blur-sm">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--color-accent)] text-[var(--color-ink)]"
            >
              <BookOpen className="h-4 w-4" />
            </span>
            <span className="font-serif text-xl font-semibold tracking-tight">UnderstandME</span>
          </div>
          <span className="rounded-full border border-[var(--color-border)] px-3 py-1 text-xs font-medium text-[var(--color-muted)]">
            Local-first · Phase 1
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-10 sm:py-14">
        {showSetupBanner && (
          <div
            role="status"
            className="mb-8 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3.5 text-sm text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Gemini API key not configured</p>
              <p className="mt-0.5 leading-relaxed text-amber-900">
                Reading and local uploads work normally. Add{' '}
                <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-xs">GEMINI_API_KEY</code> to{' '}
                <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-xs">.env.local</code> before M2 to
                enable AI explanations and visuals.
              </p>
            </div>
          </div>
        )}

        {healthError && (
          <div
            role="alert"
            className="mb-8 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-red-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
            <div>
              <p className="font-semibold">Server health check unavailable</p>
              <p className="mt-0.5">{healthError}</p>
            </div>
          </div>
        )}

        <section className="max-w-2xl">
          <h1 className="font-serif text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            Read deeply. Understand{' '}
            <mark className="whitespace-nowrap rounded-sm bg-[var(--color-accent)] px-1.5 py-0.5 text-[var(--color-ink)]">
              on demand
            </mark>
            .
          </h1>
          <p className="mt-4 text-base leading-7 text-[var(--color-muted)]">
            Import local plain text, Markdown, PDF, or EPUB documents into your private library. Files stay in{' '}
            <code className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-xs">data/</code> and index into built-in
            SQLite—no accounts and no background AI calls.
          </p>
        </section>

        <section className="mt-8" aria-label="Upload document">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
              isDragging
                ? 'border-stone-900 bg-amber-50/70'
                : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:border-stone-400'
            }`}
          >
            <Upload className="h-6 w-6 text-[var(--color-muted)]" />
            <p className="mt-3 text-sm font-medium text-[var(--color-ink)]">
              {isUploading ? 'Uploading document…' : 'Drop a .txt, .md, .pdf, or .epub file here'}
            </p>
            <p className="mt-1 text-xs text-[var(--color-muted)]">
              UTF-8 .txt / .md, .pdf, or .epub · up to 25 MB · SHA-256 deduplicated
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.markdown,.pdf,.epub"
              onChange={handleInputChange}
              className="sr-only"
              aria-label="Choose a text, Markdown, PDF, or EPUB file"
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 inline-flex items-center gap-2 rounded-lg border border-stone-900 bg-stone-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-stone-800 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              Choose file
            </button>
          </div>

          {notice && (
            <div
              role={notice.kind === 'error' ? 'alert' : 'status'}
              className={`mt-3 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm ${
                notice.kind === 'error'
                  ? 'border-red-200 bg-red-50 text-red-900'
                  : notice.kind === 'info'
                    ? 'border-stone-300 bg-stone-100 text-stone-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              {notice.kind === 'error' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{notice.message}</span>
            </div>
          )}
        </section>

        <section className="mt-10" aria-label="Library documents">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--color-muted)]">
              Your Library ({documents.length})
            </h2>
          </div>

          {loading ? (
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center text-sm text-[var(--color-muted)]">
              Loading library…
            </div>
          ) : documents.length === 0 ? (
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-10 text-center">
              <FileText className="mx-auto h-6 w-6 text-[var(--color-muted)]" />
              <p className="mt-3 text-sm font-medium text-[var(--color-ink)]">No documents yet</p>
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                Upload a `.txt` or `.md` file above to start reading.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--color-border)] overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]">
              {documents.map((doc) => {
                const isConfirming = confirmDeleteId === doc.id;
                const isDeleting = deletingId === doc.id;
                return (
                  <li
                    key={doc.id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                  >
                    <button
                      type="button"
                      onClick={() => onOpen(doc.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-serif text-lg font-semibold text-[var(--color-ink)] hover:underline">
                          {doc.title}
                        </span>
                        <span className="shrink-0 rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-stone-700">
                          {doc.format}
                        </span>
                        {doc.needsOcr && (
                          <span className="shrink-0 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Scanned / Needs OCR
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-[var(--color-muted)]">
                        {formatBytes(doc.byteSize)}
                        {doc.pageCount
                          ? doc.format === 'epub'
                            ? ` · ${doc.pageCount} chapter${doc.pageCount === 1 ? '' : 's'}`
                            : ` · ${doc.pageCount} page${doc.pageCount === 1 ? '' : 's'}`
                          : ''}
                        {` · Added ${formatDate(doc.createdAt)}`}
                        {doc.lastOpenedAt ? ` · Opened ${formatDate(doc.lastOpenedAt)}` : ''}
                        {doc.format === 'pdf' && doc.progressSection > 0
                          ? ` · Page ${doc.progressSection}`
                          : doc.format === 'epub' && doc.progressSection > 0
                            ? ` · Chapter ${doc.progressSection + 1}`
                            : doc.progressSection > 0
                              ? ` · Section ${doc.progressSection}`
                              : ''}
                      </p>
                    </button>

                    <div className="flex shrink-0 items-center gap-2">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => void handleConfirmDelete(doc.id)}
                            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                          >
                            {isDeleting ? 'Deleting…' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-xs font-medium text-[var(--color-muted)] transition-colors hover:bg-stone-50"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpen(doc.id)}
                            className="rounded-lg border border-stone-900 bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-stone-800"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(doc.id)}
                            aria-label={`Delete ${doc.title}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--color-border)] text-[var(--color-muted)] transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-label="System status" className="mt-10 grid gap-3 sm:grid-cols-3">
          <StatusCard
            icon={<Sparkles className="h-4 w-4" />}
            label="AI Service"
            value={health ? (health.aiConfigured ? 'Configured' : 'Needs API key') : 'Checking…'}
            ready={health?.aiConfigured ?? false}
          />
          <StatusCard
            icon={<Database className="h-4 w-4" />}
            label="SQLite Store"
            value={health ? (health.dbReady ? 'Ready' : 'Offline') : 'Checking…'}
            ready={health?.dbReady ?? false}
          />
          <StatusCard
            icon={<HardDrive className="h-4 w-4" />}
            label="Local Storage"
            value={health ? (health.storageReady ? 'Ready' : 'Offline') : 'Checking…'}
            ready={health?.storageReady ?? false}
          />
        </section>

        {health && (
          <p className="mt-4 font-mono text-xs text-[var(--color-muted)]">
            Node {health.nodeVersion} · text: {health.models.text} · image: {health.models.image}
          </p>
        )}
      </main>
    </div>
  );
}

interface StatusCardProps {
  icon: ReactNode;
  label: string;
  value: string;
  ready: boolean;
}

function StatusCard({ icon, label, value, ready }: StatusCardProps) {
  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
      <div className="flex items-center justify-between text-[var(--color-muted)]">
        <span className="text-xs font-medium uppercase tracking-wider">{label}</span>
        {icon}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span
          aria-hidden="true"
          className={`h-2 w-2 rounded-full ${ready ? 'bg-emerald-500' : 'bg-amber-400'}`}
        />
        <span className="text-sm font-semibold text-[var(--color-ink)]">{value}</span>
      </div>
    </div>
  );
}
