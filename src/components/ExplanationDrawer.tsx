import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import {
  AlertTriangle,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageSquare,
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
  VideoJobRecord,
} from '../../shared/types.ts';
import { VideoExplainerPlayer } from './VideoExplainerPlayer.tsx';

export type DrawerSectionStatus = 'idle' | 'loading' | 'streaming' | 'ready' | 'error';

export type CompanionTab = 'text' | 'visual' | 'qa' | 'video';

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

  // Video explainer state (Track A)
  videoJob: VideoJobRecord | null;
  videoCached: boolean;
  videoError: string | null;
  onGenerateVideo: () => void;
  onRegenerateVideo: () => void;
  onCancelVideo: () => void;
  backgroundVideoJob?: VideoJobRecord | null;
  onOpenBackgroundVideo?: () => void;

  // Delete highlight
  onDeleteHighlight: () => Promise<void>;

  // Optional tab override (e.g. deep-linking to Q&A from search)
  preferredTab?: CompanionTab | null;
  onConsumePreferredTab?: () => void;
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

const MIN_DRAWER_WIDTH = 336;
const MAX_DRAWER_WIDTH = 560;

function isQuotaLimitError(message: string | null): boolean {
  if (!message) return false;
  return /429|quota|limit:\s*0|billing/i.test(message);
}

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
    videoJob,
    videoCached,
    videoError,
    onGenerateVideo,
    onRegenerateVideo,
    onCancelVideo,
    backgroundVideoJob,
    onOpenBackgroundVideo,
    onDeleteHighlight,
    preferredTab,
    onConsumePreferredTab,
  } = props;

  const instanceId = useId();
  const [activeTab, setActiveTab] = useState<CompanionTab>('text');
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const [question, setQuestion] = useState('');
  const [zoomOpen, setZoomOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);
  const qaEndRef = useRef<HTMLDivElement>(null);

  const prevOpenRef = useRef(false);
  const prevSelectionRef = useRef('');

  useEffect(() => {
    setConfirmDelete(false);
    setZoomOpen(false);
    setQuoteExpanded(false);
  }, [highlightId, selectionText, open]);

  // Pick a sensible initial tab when the drawer newly opens or switches passage
  useEffect(() => {
    if (open && preferredTab) {
      prevOpenRef.current = open;
      prevSelectionRef.current = selectionText;
      setActiveTab(preferredTab);
      onConsumePreferredTab?.();
      return;
    }

    const justOpened = open && !prevOpenRef.current;
    const changedPassage = open && selectionText !== prevSelectionRef.current;
    prevOpenRef.current = open;
    prevSelectionRef.current = selectionText;

    if (justOpened || changedPassage) {
      if (
        (imageStatus === 'loading' || imageStatus === 'ready') &&
        textStatus === 'idle' &&
        !textContent
      ) {
        setActiveTab('visual');
      } else {
        setActiveTab('text');
      }
    }
  }, [open, selectionText, imageStatus, textStatus, textContent, preferredTab, onConsumePreferredTab]);

  useEffect(() => {
    if (activeTab === 'qa' && (messages.length > 0 || followupDraftText)) {
      qaEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeTab, messages.length, followupDraftText]);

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

  const isLongQuote = selectionText.length > 165;
  const isVideoGenerating =
    videoJob?.status === 'queued' || videoJob?.status === 'planning';

  const isCachedBadgeVisible =
    (activeTab === 'text' && textCached && textStatus === 'ready') ||
    (activeTab === 'visual' && imageCached && imageStatus === 'ready') ||
    (activeTab === 'video' && videoCached && videoJob?.status === 'completed');

  const tabs: Array<{
    id: CompanionTab;
    label: string;
    hasDot: boolean;
    isPulsing?: boolean;
    count?: number;
  }> = [
    {
      id: 'text',
      label: 'Text',
      hasDot: textStatus === 'ready' || textStatus === 'streaming' || textStatus === 'loading',
      isPulsing: textStatus === 'streaming' || textStatus === 'loading',
    },
    {
      id: 'visual',
      label: 'Visual',
      hasDot: imageStatus === 'ready' || imageStatus === 'loading',
      isPulsing: imageStatus === 'loading',
    },
    {
      id: 'qa',
      label: 'Q&A',
      hasDot: false,
      count: messages.length > 0 ? messages.length : undefined,
    },
    {
      id: 'video',
      label: 'Video',
      hasDot: videoJob?.status === 'completed' || isVideoGenerating,
      isPulsing: isVideoGenerating,
    },
  ];

  const renderTabBar = (layoutPrefix: string) => (
    <div
      role="tablist"
      aria-label="Companion views"
      className="flex items-center gap-1 border-b border-[var(--reader-border)] px-4"
    >
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => setActiveTab(tab.id)}
            className={`relative inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold ${
              isActive
                ? 'text-[var(--reader-ink)]'
                : 'text-[var(--reader-muted)] hover:text-[var(--reader-ink)]'
            }`}
          >
            <span>{tab.label}</span>
            {tab.hasDot && (
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  tab.isPulsing
                    ? 'animate-pulse bg-[var(--reader-signal)]'
                    : 'bg-emerald-500'
                }`}
              />
            )}
            {typeof tab.count === 'number' && (
              <span className="rounded-full bg-[var(--reader-subtle)] px-1.5 py-0 font-mono text-[10px] font-medium text-[var(--reader-muted)]">
                {tab.count}
              </span>
            )}
            {isActive && (
              <motion.span
                layoutId={`${instanceId}-${layoutPrefix}-tab-indicator`}
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className="absolute inset-x-1 bottom-0 h-[2px] rounded-full bg-[var(--brand-accent)]"
              />
            )}
          </button>
        );
      })}
    </div>
  );

  const renderDrawerContent = (layoutPrefix: string) => (
    <div className="flex h-full flex-col">
      {/* Minimal Header */}
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--brand-accent)] text-[#1C1B18]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="font-serif text-[15px] font-semibold tracking-[-0.01em]">
            Passage Companion
          </span>
          {isCachedBadgeVisible && (
            <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              Cached
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {highlightId && !confirmDelete && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Delete highlight"
              title="Delete highlight"
              className="reader-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg hover:bg-red-500/10 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close explanation drawer"
            title="Close"
            className="reader-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Inline delete confirmation */}
      <AnimatePresence>
        {confirmDelete && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden border-y border-red-200/80 bg-red-50/95 text-xs text-red-950"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-2.5">
              <span>Remove highlight &amp; saved notes?</span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="rounded-md bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {deleting ? 'Removing…' : 'Confirm'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-md border border-red-200 bg-white px-2.5 py-1 font-medium text-red-800 hover:bg-red-100"
                >
                  Cancel
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Pinned passage quote */}
      <div className="px-4 pb-3">
        <div className="rounded-r-lg border-l-[3px] border-[var(--brand-accent)] bg-[var(--reader-subtle)]/75 px-3 py-2">
          <p
            className={`font-serif text-[13.5px] leading-relaxed text-[var(--reader-ink)] ${
              !quoteExpanded && isLongQuote ? 'line-clamp-3' : ''
            }`}
          >
            {selectionText}
          </p>
          {isLongQuote && (
            <button
              type="button"
              onClick={() => setQuoteExpanded((prev) => !prev)}
              className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--reader-muted)] hover:text-[var(--reader-ink)]"
            >
              {quoteExpanded ? 'Show less' : 'Show full quote'}
            </button>
          )}
        </div>
      </div>

      {/* Tabbed deck switcher */}
      {renderTabBar(layoutPrefix)}

      {/* Optional missing API key notice */}
      {!aiConfigured && (
        <div className="px-4 pt-3">
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-amber-300/70 bg-amber-50/90 px-3 py-2 text-[11px] leading-relaxed text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
            <p>
              Add <code className="rounded bg-amber-200/70 px-1 py-0.5 font-mono">GEMINI_API_KEY</code> to{' '}
              <code className="rounded bg-amber-200/70 px-1 py-0.5 font-mono">.env.local</code> and restart to
              enable live explanations and visuals.
            </p>
          </div>
        </div>
      )}

      {/* Active tab panel */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <AnimatePresence mode="wait" initial={false}>
          {activeTab === 'text' && (
            <motion.div
              key="tab-text"
              role="tabpanel"
              aria-label="Text explanation"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-4"
            >
              {/* Depth segmented toggle */}
              <div className="flex items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Explanation depth"
                  className="grid flex-1 grid-cols-3 gap-0.5 rounded-lg bg-[var(--reader-subtle)] p-0.5 text-xs"
                >
                  {LEVELS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={level === item.value}
                      onClick={() => onLevelChange(item.value)}
                      className={`rounded-md py-1.5 font-medium ${
                        level === item.value
                          ? 'bg-[var(--reader-surface)] text-[var(--reader-ink)] shadow-xs'
                          : 'text-[var(--reader-muted)] hover:text-[var(--reader-ink)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {(textStatus === 'streaming' || textStatus === 'loading') && (
                  <button
                    type="button"
                    onClick={onStopText}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--reader-border)] px-2.5 text-[11px] font-medium hover:bg-[var(--reader-code-bg)]"
                  >
                    <Square className="h-2.5 w-2.5 fill-current text-[var(--reader-signal)]" />
                    Stop
                  </button>
                )}
              </div>

              {textStatus === 'idle' && (
                <div className="rounded-xl border border-dashed border-[var(--reader-border)] bg-[var(--reader-subtle)]/40 px-4 py-8 text-center">
                  <Sparkles className="mx-auto h-5 w-5 text-[var(--reader-muted)]" />
                  <p className="mt-2.5 text-xs text-[var(--reader-muted)]">
                    Unpack this passage with a grounded {level} explanation.
                  </p>
                  <button
                    type="button"
                    onClick={onRetryText}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--reader-ink)] px-4 py-2 text-xs font-semibold text-[var(--reader-bg)] hover:opacity-90"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Explain ({level})
                  </button>
                </div>
              )}

              {textStatus === 'loading' && (
                <div className="flex items-center gap-2.5 py-6 text-xs text-[var(--reader-muted)]">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 animate-pulse rounded-full bg-[var(--reader-signal)]"
                  />
                  <span>Reading surrounding context…</span>
                </div>
              )}

              {(textStatus === 'streaming' || textStatus === 'ready') && textContent && (
                <div className="drawer-prose text-[13.5px] leading-[1.65]">
                  <ReactMarkdown>{textContent}</ReactMarkdown>
                  {textStatus === 'streaming' && (
                    <span
                      aria-hidden="true"
                      className="ml-1 inline-block h-2 w-2 animate-pulse rounded-full bg-[var(--reader-signal)] align-middle"
                    />
                  )}
                </div>
              )}

              {textStatus === 'error' && (
                <div className="rounded-xl border border-red-300/70 bg-red-50/90 p-3.5 text-xs text-red-950">
                  <p className="leading-relaxed">{textError || 'Failed to generate explanation.'}</p>
                  <button
                    type="button"
                    onClick={onRetryText}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3 py-1.5 font-semibold text-white hover:bg-red-800"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {activeTab === 'visual' && (
            <motion.div
              key="tab-visual"
              role="tabpanel"
              aria-label="Visual explanation"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-4"
            >
              {/* Style segmented toggle */}
              <div className="flex items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Visual style"
                  className="grid flex-1 grid-cols-3 gap-0.5 rounded-lg bg-[var(--reader-subtle)] p-0.5 text-xs"
                >
                  {STYLES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={style === item.value}
                      onClick={() => onStyleChange(item.value)}
                      className={`rounded-md py-1.5 font-medium ${
                        style === item.value
                          ? 'bg-[var(--reader-surface)] text-[var(--reader-ink)] shadow-xs'
                          : 'text-[var(--reader-muted)] hover:text-[var(--reader-ink)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {imageStatus === 'loading' && (
                  <button
                    type="button"
                    onClick={onStopImage}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--reader-border)] px-2.5 text-[11px] font-medium hover:bg-[var(--reader-code-bg)]"
                  >
                    <Square className="h-2.5 w-2.5 fill-current text-[var(--reader-signal)]" />
                    Stop
                  </button>
                )}
              </div>

              {imageStatus === 'idle' && (
                <div className="rounded-xl border border-dashed border-[var(--reader-border)] bg-[var(--reader-subtle)]/40 px-4 py-10 text-center">
                  <ImageIcon className="mx-auto h-5 w-5 text-[var(--reader-muted)]" />
                  <p className="mt-2.5 text-xs text-[var(--reader-muted)]">
                    Render a clean editorial {style} anchored to this passage.
                  </p>
                  <button
                    type="button"
                    onClick={onRetryImage}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--reader-ink)] px-4 py-2 text-xs font-semibold text-[var(--reader-bg)] hover:opacity-90"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    Generate {style}
                  </button>
                </div>
              )}

              {imageStatus === 'loading' && (
                <div className="flex aspect-square flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[var(--reader-border)] bg-[var(--reader-subtle)]/40 text-xs text-[var(--reader-muted)]">
                  <Loader2 className="h-5 w-5 animate-spin text-[var(--reader-signal)]" />
                  <span>Planning and rendering {style}…</span>
                </div>
              )}

              {imageStatus === 'ready' && imageRecord?.assetUrl && (
                <div className="space-y-3">
                  <figure className="overflow-hidden rounded-xl border border-[var(--reader-border)] bg-white shadow-sm">
                    <div className="group relative">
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
                        className="absolute right-2.5 top-2.5 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#1C1B18]/75 text-white opacity-90 backdrop-blur-xs hover:opacity-100"
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {imageRecord.caption && (
                      <figcaption className="border-t border-[#DDD6C7]/70 bg-[#FAF7F0] px-3.5 py-2.5 font-serif text-xs italic leading-relaxed text-[#4E4A42]">
                        {imageRecord.caption}
                      </figcaption>
                    )}
                  </figure>

                  <div className="flex items-center gap-2">
                    <a
                      href={imageRecord.assetUrl}
                      download={`understandme-${style}.png`}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--reader-border)] px-3 py-2 text-xs font-medium hover:bg-[var(--reader-code-bg)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </a>
                    <button
                      type="button"
                      onClick={onRegenerateImage}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--reader-border)] px-3 py-2 text-xs font-medium hover:bg-[var(--reader-code-bg)]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Regenerate
                    </button>
                  </div>
                </div>
              )}

              {imageStatus === 'error' &&
                (isQuotaLimitError(imageError) ? (
                  <div className="rounded-xl border border-[var(--reader-border)] bg-[var(--reader-subtle)]/75 p-4 text-xs">
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--brand-accent)]/35 text-[var(--reader-ink)]">
                        <ImageIcon className="h-3.5 w-3.5" />
                      </span>
                      <div className="space-y-1.5">
                        <p className="font-semibold text-[var(--reader-ink)]">
                          Image generation needs billing enabled
                        </p>
                        <p className="leading-relaxed text-[var(--reader-muted)]">
                          Your current Gemini API key is on the Free Tier (image quota limit: 0). Text
                          explanations and Q&amp;A continue working normally. Attach a billing-enabled
                          key in <code className="rounded bg-[var(--reader-code-bg)] px-1 py-0.5 font-mono">.env.local</code> to unlock diagrams and illustrations.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onRetryImage}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[var(--reader-border)] bg-[var(--reader-surface)] px-3 py-1.5 font-medium text-[var(--reader-ink)] hover:bg-[var(--reader-code-bg)]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Check again
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-red-300/70 bg-red-50/90 p-3.5 text-xs text-red-950">
                    <p className="leading-relaxed">{imageError || 'Failed to generate visual.'}</p>
                    <button
                      type="button"
                      onClick={onRetryImage}
                      className="mt-2.5 inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3 py-1.5 font-semibold text-white hover:bg-red-800"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Retry
                    </button>
                  </div>
                ))}
            </motion.div>
          )}

          {activeTab === 'qa' && (
            <motion.div
              key="tab-qa"
              role="tabpanel"
              aria-label="Follow-up Q&A"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="flex min-h-full flex-col gap-3"
            >
              {!highlightId ? (
                <div className="rounded-xl border border-dashed border-[var(--reader-border)] bg-[var(--reader-subtle)]/40 px-4 py-10 text-center">
                  <MessageSquare className="mx-auto h-5 w-5 text-[var(--reader-muted)]" />
                  <p className="mt-2.5 text-xs leading-relaxed text-[var(--reader-muted)]">
                    Generate a Text or Visual note first to anchor a follow-up conversation to this
                    passage.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('text')}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--reader-ink)] px-3.5 py-2 text-xs font-semibold text-[var(--reader-bg)] hover:opacity-90"
                  >
                    Go to Text tab
                  </button>
                </div>
              ) : messages.length === 0 && followupStatus !== 'streaming' ? (
                <div className="rounded-xl border border-dashed border-[var(--reader-border)] bg-[var(--reader-subtle)]/40 px-4 py-8 text-center">
                  <MessageSquare className="mx-auto h-5 w-5 text-[var(--reader-muted)]" />
                  <p className="mt-2.5 text-xs font-medium text-[var(--reader-ink)]">
                    Ask anything about this passage
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--reader-muted)]">
                    Follow-ups stay grounded in the surrounding text and save automatically to this
                    highlight.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={
                        msg.role === 'user'
                          ? 'ml-8 rounded-2xl rounded-br-sm bg-[var(--reader-subtle)] px-3.5 py-2.5 text-xs font-medium leading-relaxed text-[var(--reader-ink)]'
                          : 'drawer-prose mr-4 rounded-2xl rounded-bl-sm border border-[var(--reader-border)] bg-[var(--reader-surface)] px-3.5 py-2.5 text-[13px] leading-[1.6] shadow-2xs'
                      }
                    >
                      {msg.role === 'assistant' ? (
                        <ReactMarkdown>{msg.contentMd}</ReactMarkdown>
                      ) : (
                        msg.contentMd
                      )}
                    </div>
                  ))}

                  {followupStatus === 'streaming' && (
                    <div className="drawer-prose mr-4 rounded-2xl rounded-bl-sm border border-[var(--reader-border)] bg-[var(--reader-surface)] px-3.5 py-2.5 text-[13px] leading-[1.6]">
                      {followupDraftText ? (
                        <>
                          <ReactMarkdown>{followupDraftText}</ReactMarkdown>
                          <span
                            aria-hidden="true"
                            className="ml-1 inline-block h-2 w-2 animate-pulse rounded-full bg-[var(--reader-signal)] align-middle"
                          />
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-2 text-xs text-[var(--reader-muted)]">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--reader-signal)]" />
                          Thinking…
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {followupError && (
                <p className="rounded-lg border border-red-300/70 bg-red-50/90 px-3 py-2 text-xs text-red-900">
                  {followupError}
                </p>
              )}
              <div ref={qaEndRef} />
            </motion.div>
          )}

          {activeTab === 'video' && (
            <motion.div
              key="tab-video"
              role="tabpanel"
              aria-label="Animated video explainer"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-4"
            >
              {isVideoGenerating && videoJob && (
                <div className="rounded-xl border border-[var(--reader-border)] bg-[var(--reader-subtle)]/55 p-4 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--reader-signal)]" />
                      <div>
                        <p className="font-semibold text-[var(--reader-ink)]">
                          {videoJob.progressLabel || 'Designing animated storyboard…'}
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--reader-muted)]">
                          Status: <span className="font-mono">{videoJob.status}</span>. You can
                          close this drawer and keep reading while it finishes.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onCancelVideo}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[var(--reader-border)] bg-[var(--reader-surface)] px-2.5 text-[11px] font-medium text-[var(--reader-ink)] hover:bg-[var(--reader-code-bg)]"
                    >
                      <Square className="h-2.5 w-2.5 fill-current text-[var(--reader-signal)]" />
                      Cancel
                    </button>
                  </div>
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--reader-border)]/70">
                    <div
                      className="h-full animate-pulse rounded-full bg-[var(--brand-accent)] transition-all duration-300"
                      style={{ width: videoJob.status === 'planning' ? '62%' : '26%' }}
                    />
                  </div>
                </div>
              )}

              {!isVideoGenerating && videoJob?.status === 'completed' && videoJob.storyboard && (
                <div className="space-y-3">
                  <VideoExplainerPlayer storyboard={videoJob.storyboard} />
                  <div className="flex items-center justify-between gap-2 border-t border-[var(--reader-border)]/70 pt-3">
                    <span className="font-mono text-[10px] text-[var(--reader-muted)]">
                      {videoJob.modelUsed || 'animated storyboard'}
                    </span>
                    <button
                      type="button"
                      onClick={onRegenerateVideo}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--reader-border)] px-3 py-1.5 text-[11px] font-medium text-[var(--reader-ink)] hover:bg-[var(--reader-code-bg)]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Regenerate
                    </button>
                  </div>
                </div>
              )}

              {!isVideoGenerating && (videoJob?.status === 'failed' || videoError) && (
                <div className="rounded-xl border border-red-300/70 bg-red-50/90 p-3.5 text-xs text-red-950">
                  <p className="leading-relaxed">
                    {videoError || videoJob?.errorMessage || 'Failed to generate video explainer.'}
                  </p>
                  <button
                    type="button"
                    onClick={onGenerateVideo}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3 py-1.5 font-semibold text-white hover:bg-red-800"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </button>
                </div>
              )}

              {!isVideoGenerating && videoJob?.status === 'cancelled' && !videoError && (
                <div className="rounded-xl border border-dashed border-[var(--reader-border)] bg-[var(--reader-subtle)]/40 px-4 py-8 text-center">
                  <Film className="mx-auto h-5 w-5 text-[var(--reader-muted)]" />
                  <p className="mt-2.5 text-xs font-medium text-[var(--reader-ink)]">
                    Video generation cancelled
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--reader-muted)]">
                    Generate a fresh animated storyboard whenever you are ready.
                  </p>
                  <button
                    type="button"
                    onClick={onGenerateVideo}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--reader-ink)] px-4 py-2 text-xs font-semibold text-[var(--reader-bg)] hover:opacity-90"
                  >
                    <Film className="h-3.5 w-3.5" />
                    Generate again
                  </button>
                </div>
              )}

              {!videoJob && !videoError && (
                <div className="rounded-xl border border-dashed border-[var(--reader-border)] bg-[var(--reader-subtle)]/40 px-4 py-10 text-center">
                  <Film className="mx-auto h-5 w-5 text-[var(--reader-muted)]" />
                  <p className="mt-2.5 text-xs font-medium text-[var(--reader-ink)]">
                    Animated SVG storyboard explainer
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--reader-muted)]">
                    Turns this passage into a short narrated sequence of animated diagrams using
                    your text model.
                  </p>
                  <button
                    type="button"
                    onClick={onGenerateVideo}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--reader-ink)] px-4 py-2 text-xs font-semibold text-[var(--reader-bg)] hover:opacity-90"
                  >
                    <Film className="h-3.5 w-3.5" />
                    Generate Video
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Pinned Q&A Composer when Q&A tab is active & highlight exists */}
      {activeTab === 'qa' && highlightId && (
        <form
          onSubmit={handleSubmitFollowup}
          className="border-t border-[var(--reader-border)] bg-[var(--reader-surface)] px-4 py-3"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask a follow-up about this passage…"
              aria-label="Follow-up question"
              className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--reader-border)] bg-[var(--reader-bg)] px-3 text-xs text-[var(--reader-ink)] placeholder:text-[var(--reader-muted)] focus:border-[var(--reader-ink)] focus:outline-none"
            />
            {followupStatus === 'streaming' ? (
              <button
                type="button"
                onClick={onStopFollowup}
                aria-label="Stop follow-up answer"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--reader-border)] hover:bg-[var(--reader-code-bg)]"
              >
                <Square className="h-3 w-3 fill-current text-[var(--reader-signal)]" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={question.trim().length < 2}
                aria-label="Send follow-up question"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--reader-ink)] text-[var(--reader-bg)] hover:opacity-90 disabled:opacity-35"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );

  return (
    <>
      <AnimatePresence>
        {open && (
          <>
            {/* Desktop docked panel */}
            <motion.aside
              key="desktop-drawer"
              aria-label="Explanation drawer"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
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
                className="absolute -left-1 top-0 z-20 h-full w-2 cursor-col-resize hover:bg-[var(--brand-accent)]/65"
              />
              <div className="sticky top-[52px] h-[calc(100vh-52px)]">
                {renderDrawerContent('desktop')}
              </div>
            </motion.aside>

            {/* Mobile bottom sheet */}
            <motion.div
              key="mobile-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={onClose}
              className="fixed inset-0 z-40 bg-black/35 backdrop-blur-[1px] sm:hidden"
            />
            <motion.div
              key="mobile-sheet"
              role="dialog"
              aria-label="Explanation drawer"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 36 }}
              className="reader-drawer fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl border-t shadow-2xl sm:hidden"
              style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
            >
              <div className="flex shrink-0 justify-center pt-2.5 pb-1" aria-hidden="true">
                <div className="h-1 w-10 rounded-full bg-[var(--reader-muted)]/35" />
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {renderDrawerContent('mobile')}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Subtle floating pill when a video job is running in background while drawer is closed */}
      <AnimatePresence>
        {!open &&
          backgroundVideoJob &&
          (backgroundVideoJob.status === 'queued' || backgroundVideoJob.status === 'planning') &&
          onOpenBackgroundVideo && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              onClick={onOpenBackgroundVideo}
              className="fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-full border border-[var(--reader-border)] bg-[var(--reader-surface)] px-3.5 py-2 text-xs font-medium text-[var(--reader-ink)] shadow-lg hover:border-[var(--brand-accent)]"
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 animate-pulse rounded-full bg-[var(--reader-signal)]"
              />
              <span>{backgroundVideoJob.progressLabel || 'Generating video…'}</span>
            </motion.button>
          )}
      </AnimatePresence>

      {/* Image zoom lightbox */}
      <AnimatePresence>
        {zoomOpen && imageRecord?.assetUrl && (
          <motion.div
            role="dialog"
            aria-label="Image zoom preview"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setZoomOpen(false)}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/82 p-4 backdrop-blur-xs"
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="relative max-h-[90vh] max-w-[90vw] overflow-hidden rounded-2xl bg-[#FAF7F0] p-2.5 shadow-2xl"
            >
              <button
                type="button"
                onClick={() => setZoomOpen(false)}
                aria-label="Close zoom preview"
                className="absolute right-5 top-5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#1C1B18]/80 text-white hover:bg-[#1C1B18]"
              >
                <X className="h-4 w-4" />
              </button>
              <img
                src={imageRecord.assetUrl}
                alt={imageRecord.contentMd || imageRecord.caption || 'Zoomed visual explanation'}
                className="max-h-[80vh] max-w-[85vw] rounded-xl object-contain"
              />
              {imageRecord.caption && (
                <p className="px-2 pt-2.5 text-center font-serif text-xs italic text-[#4E4A42]">
                  {imageRecord.caption}
                </p>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
