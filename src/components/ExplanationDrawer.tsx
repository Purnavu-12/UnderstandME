import { useEffect, useRef, useState, type FormEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  AlertTriangle,
  Download,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ExplanationLevel,
  ExplanationMessage,
  ExplanationRecord,
  ImageStyle,
} from '../../shared/types.ts';

export type DrawerSectionStatus = 'idle' | 'loading' | 'streaming' | 'ready' | 'error';

export interface ExplanationDrawerProps {
  open: boolean;
  drawerWidth: number;
  onResizeWidth: (nextWidth: number) => void;
  onClose: () => void;
  aiConfigured: boolean;
  selectionText: string;
  highlightId: string | null;

  // Text explanation state
  level: ExplanationLevel;
  onLevelChange: (level: ExplanationLevel) => void;
  textStatus: DrawerSectionStatus;
  textContent: string;
  textCached: boolean;
  textError: string | null;
  onRetryText: () => void;
  onStopText: () => void;

  // Image explanation state
  style: ImageStyle;
  onStyleChange: (style: ImageStyle) => void;
  imageStatus: DrawerSectionStatus;
  imageRecord: ExplanationRecord | null;
  imageCached: boolean;
  imageError: string | null;
  onRetryImage: () => void;
  onRegenerateImage: () => void;
  onStopImage: () => void;

  // Follow-up thread state
  messages: ExplanationMessage[];
  followupStatus: DrawerSectionStatus;
  followupDraftText: string;
  followupError: string | null;
  onAskFollowup: (question: string) => void;
  onStopFollowup: () => void;

  // Delete highlight
  onDeleteHighlight: () => Promise<void>;
}

const LEVELS: Array<{ value: ExplanationLevel; label: string }> = [
  { value: 'simple', label: 'Simple' },
  { value: 'standard', label: 'Standard' },
  { value: 'technical', label: 'Technical' },
];

const STYLES: Array<{ value: ImageStyle; label: string }> = [
  { value: 'diagram', label: 'Diagram' },
  { value: 'metaphor', label: 'Metaphor' },
  { value: 'illustration', label: 'Illustration' },
];

const MIN_DRAWER_WIDTH = 320;
const MAX_DRAWER_WIDTH = 560;

export function ExplanationDrawer(props: ExplanationDrawerProps) {
  const {
    open,
    drawerWidth,
    onResizeWidth,
    onClose,
    aiConfigured,
    selectionText,
    highlightId,
    level,
    onLevelChange,
    textStatus,
    textContent,
    textCached,
    textError,
    onRetryText,
    onStopText,
    style,
    onStyleChange,
    imageStatus,
    imageRecord,
    imageCached,
    imageError,
    onRetryImage,
    onRegenerateImage,
    onStopImage,
    messages,
    followupStatus,
    followupDraftText,
    followupError,
    onAskFollowup,
    onStopFollowup,
    onDeleteHighlight,
  } = props;

  const [question, setQuestion] = useState('');
  const [zoomOpen, setZoomOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);

  useEffect(() => {
    setConfirmDelete(false);
    setZoomOpen(false);
  }, [highlightId, selectionText, open]);

  useEffect(() => {
    if (!zoomOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomOpen]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!dragStartRef.current) return;
      const delta = dragStartRef.current.x - e.clientX;
      const clamped = Math.max(
        MIN_DRAWER_WIDTH,
        Math.min(MAX_DRAWER_WIDTH, dragStartRef.current.width + delta),
      );
      onResizeWidth(clamped);
    };

    const handlePointerUp = () => {
      dragStartRef.current = null;
      document.body.style.userSelect = '';
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [onResizeWidth]);

  if (!open) return null;

  const handleSubmitFollowup = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (trimmed.length < 2 || followupStatus === 'streaming') return;
    onAskFollowup(trimmed);
    setQuestion('');
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteHighlight();
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const drawerBody = (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="reader-header flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--color-accent)] text-stone-950">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="text-sm font-semibold">Passage Companion</span>
        </div>
        <div className="flex items-center gap-1">
          {highlightId && !confirmDelete && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Delete highlight"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--reader-muted)] transition-colors hover:bg-red-500/10 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close explanation drawer"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--reader-muted)] transition-colors hover:bg-black/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {confirmDelete && (
        <div className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-900">
          <span>Delete highlight and saved explanations?</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="rounded bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {deleting ? 'Deleting…' : 'Confirm'}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => setConfirmDelete(false)}
              className="rounded border border-red-200 bg-white px-2.5 py-1 font-medium text-red-800 hover:bg-red-100"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Body */}
      <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
        {/* Highlighted quote */}
        <blockquote className="rounded-r-lg border-l-2 border-[var(--color-accent)] bg-black/5 px-3 py-2 font-serif text-sm leading-relaxed">
          {selectionText}
        </blockquote>

        {!aiConfigured && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
            <p>
              Add <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">GEMINI_API_KEY</code> to{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">.env.local</code> and restart to generate
              explanations and visuals.
            </p>
          </div>
        )}

        {/* TEXT SECTION */}
        <section aria-label="Text explanation" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--reader-muted)]">
                Explanation
              </h3>
              {textCached && textStatus === 'ready' && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                  Cached
                </span>
              )}
            </div>
            {(textStatus === 'streaming' || textStatus === 'loading') && (
              <button
                type="button"
                onClick={onStopText}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--reader-border)] px-2 py-1 text-[11px] font-medium hover:bg-black/5"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                Stop
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Explanation depth"
            className="reader-btn-group grid grid-cols-3 rounded-lg border p-0.5 text-xs"
          >
            {LEVELS.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={level === item.value}
                onClick={() => onLevelChange(item.value)}
                className={`rounded-md py-1.5 font-medium transition-colors ${
                  level === item.value
                    ? 'bg-[var(--color-accent)] text-stone-950'
                    : 'text-[var(--reader-muted)] hover:bg-black/5'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {textStatus === 'idle' && (
            <button
              type="button"
              onClick={onRetryText}
              className="w-full rounded-lg border border-[var(--reader-border)] px-3 py-2 text-xs font-semibold transition-colors hover:bg-black/5"
            >
              Explain this passage ({level})
            </button>
          )}

          {textStatus === 'loading' && (
            <div className="flex items-center gap-2 py-4 text-xs text-[var(--reader-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Reading surrounding context…</span>
            </div>
          )}

          {(textStatus === 'streaming' || textStatus === 'ready') && textContent && (
            <div className="drawer-prose text-sm leading-relaxed">
              <ReactMarkdown>{textContent}</ReactMarkdown>
              {textStatus === 'streaming' && (
                <span className="inline-block h-3.5 w-1.5 animate-pulse bg-[var(--color-accent)] align-middle" />
              )}
            </div>
          )}

          {textStatus === 'error' && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
              <p>{textError || 'Failed to generate explanation.'}</p>
              <button
                type="button"
                onClick={onRetryText}
                className="mt-2 inline-flex items-center gap-1 rounded bg-red-700 px-2.5 py-1 font-semibold text-white hover:bg-red-800"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}

          {/* FOLLOW-UP Q&A */}
          {highlightId && (
            <div className="space-y-2.5 border-t border-[var(--reader-border)] pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--reader-muted)]">
                Follow-up Q&amp;A
              </p>

              {messages.length > 0 && (
                <div className="space-y-2">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-lg px-3 py-2 text-xs leading-relaxed ${
                        msg.role === 'user'
                          ? 'ml-6 bg-black/5 font-medium'
                          : 'drawer-prose mr-2 border border-[var(--reader-border)]'
                      }`}
                    >
                      {msg.role === 'assistant' ? (
                        <ReactMarkdown>{msg.contentMd}</ReactMarkdown>
                      ) : (
                        msg.contentMd
                      )}
                    </div>
                  ))}
                </div>
              )}

              {followupStatus === 'streaming' && followupDraftText && (
                <div className="drawer-prose mr-2 rounded-lg border border-[var(--reader-border)] px-3 py-2 text-xs leading-relaxed">
                  <ReactMarkdown>{followupDraftText}</ReactMarkdown>
                </div>
              )}

              {followupError && (
                <p className="text-xs text-red-700">{followupError}</p>
              )}

              <form onSubmit={handleSubmitFollowup} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ask a follow-up about this passage…"
                  aria-label="Follow-up question"
                  className="min-w-0 flex-1 rounded-lg border border-[var(--reader-border)] bg-transparent px-2.5 py-1.5 text-xs focus:border-stone-500 focus:outline-none"
                />
                {followupStatus === 'streaming' ? (
                  <button
                    type="button"
                    onClick={onStopFollowup}
                    aria-label="Stop follow-up answer"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--reader-border)] hover:bg-black/5"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={question.trim().length < 2}
                    aria-label="Send follow-up question"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-stone-900 text-white transition-colors hover:bg-stone-800 disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                )}
              </form>
            </div>
          )}
        </section>

        {/* IMAGE SECTION */}
        <section
          aria-label="Visual explanation"
          className="space-y-3 border-t border-[var(--reader-border)] pt-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--reader-muted)]">
                Visual
              </h3>
              {imageCached && imageStatus === 'ready' && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                  Cached
                </span>
              )}
            </div>
            {imageStatus === 'loading' && (
              <button
                type="button"
                onClick={onStopImage}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--reader-border)] px-2 py-1 text-[11px] font-medium hover:bg-black/5"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                Stop
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Visual style"
            className="reader-btn-group grid grid-cols-3 rounded-lg border p-0.5 text-xs"
          >
            {STYLES.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={style === item.value}
                onClick={() => onStyleChange(item.value)}
                className={`rounded-md py-1.5 font-medium transition-colors ${
                  style === item.value
                    ? 'bg-[var(--color-accent)] text-stone-950'
                    : 'text-[var(--reader-muted)] hover:bg-black/5'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {imageStatus === 'idle' && (
            <button
              type="button"
              onClick={onRetryImage}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--reader-border)] px-3 py-2 text-xs font-semibold transition-colors hover:bg-black/5"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Generate {style}
            </button>
          )}

          {imageStatus === 'loading' && (
            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--reader-border)] py-10 text-xs text-[var(--reader-muted)]">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Planning and rendering {style}…</span>
            </div>
          )}

          {imageStatus === 'ready' && imageRecord?.assetUrl && (
            <div className="space-y-2">
              <div className="group relative overflow-hidden rounded-xl border border-[var(--reader-border)] bg-white">
                <img
                  src={imageRecord.assetUrl}
                  alt={imageRecord.contentMd || imageRecord.caption || 'Visual explanation'}
                  onClick={() => setZoomOpen(true)}
                  className="aspect-square w-full cursor-zoom-in object-cover"
                />
                <button
                  type="button"
                  onClick={() => setZoomOpen(true)}
                  aria-label="Zoom image"
                  className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-md bg-stone-950/75 text-white opacity-90 transition-opacity hover:opacity-100"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
              {imageRecord.caption && (
                <p className="text-xs leading-relaxed text-[var(--reader-muted)]">
                  {imageRecord.caption}
                </p>
              )}
              <div className="flex items-center gap-2">
                <a
                  href={imageRecord.assetUrl}
                  download={`understandme-${style}.png`}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--reader-border)] px-2.5 py-1.5 text-xs font-medium hover:bg-black/5"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </a>
                <button
                  type="button"
                  onClick={onRegenerateImage}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--reader-border)] px-2.5 py-1.5 text-xs font-medium hover:bg-black/5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Regenerate
                </button>
              </div>
            </div>
          )}

          {imageStatus === 'error' && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
              <p>{imageError || 'Failed to generate visual.'}</p>
              <button
                type="button"
                onClick={onRetryImage}
                className="mt-2 inline-flex items-center gap-1 rounded bg-red-700 px-2.5 py-1 font-semibold text-white hover:bg-red-800"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop docked panel */}
      <aside
        aria-label="Explanation drawer"
        style={{ width: `${drawerWidth}px` }}
        className="reader-drawer relative hidden shrink-0 border-l sm:block"
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize explanation drawer"
          onPointerDown={(e) => {
            dragStartRef.current = { x: e.clientX, width: drawerWidth };
            document.body.style.userSelect = 'none';
          }}
          className="absolute -left-1 top-0 z-20 h-full w-2 cursor-col-resize hover:bg-[var(--color-accent)]/60"
        />
        <div className="sticky top-[57px] h-[calc(100vh-57px)]">{drawerBody}</div>
      </aside>

      {/* Mobile bottom sheet */}
      <div
        role="dialog"
        aria-label="Explanation drawer"
        className="reader-drawer fixed inset-x-0 bottom-0 z-50 flex max-h-[82vh] flex-col rounded-t-2xl border-t shadow-2xl sm:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-stone-400/50" aria-hidden="true" />
        <div className="min-h-0 flex-1 overflow-hidden">{drawerBody}</div>
      </div>

      {/* Image zoom lightbox */}
      {zoomOpen && imageRecord?.assetUrl && (
        <div
          role="dialog"
          aria-label="Image zoom preview"
          onClick={() => setZoomOpen(false)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] max-w-[90vw] overflow-hidden rounded-xl bg-white p-2 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setZoomOpen(false)}
              aria-label="Close zoom preview"
              className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-full bg-stone-950/80 text-white hover:bg-stone-950"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={imageRecord.assetUrl}
              alt={imageRecord.contentMd || imageRecord.caption || 'Zoomed visual explanation'}
              className="max-h-[82vh] max-w-[85vw] rounded-lg object-contain"
            />
            {imageRecord.caption && (
              <p className="px-2 pt-2 text-center text-xs text-stone-700">{imageRecord.caption}</p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
