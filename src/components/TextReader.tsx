import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { ArrowLeft, BookOpen, List, Minus, Moon, Plus, Sun } from 'lucide-react';
import type {
  DocumentRecord,
  ExplanationAction,
  ExplanationLevel,
  ExplanationMessage,
  ExplanationRecord,
  HighlightWithExplanations,
  ImageStyle,
  ReadingTheme,
  SelectionEvent,
  TextLocator,
} from '../../shared/types.ts';
import { buildHeadingLineToSectionMap } from '../lib/heading-ids.ts';
import {
  computeHighlightOverlays,
  type HighlightOverlayItem,
} from '../lib/highlight-overlay.ts';
import { extractSelectionEvent } from '../lib/selection.ts';
import { consumeSseStream } from '../lib/sse.ts';
import { ExplanationDrawer, type DrawerSectionStatus } from './ExplanationDrawer.tsx';
import { SelectionPopover } from './SelectionPopover.tsx';

interface TextReaderProps {
  document: DocumentRecord;
  content: string;
  loading: boolean;
  error: string | null;
  aiConfigured: boolean;
  onBack: () => void;
  onProgressChange: (section: number) => void;
}

interface ActiveContext {
  highlightId: string | null;
  locator: TextLocator;
  surroundingContext: string;
}

const THEME_STORAGE_KEY = 'understandme.theme';
const FONT_SIZE_STORAGE_KEY = 'understandme.fontSize';
const DRAWER_WIDTH_STORAGE_KEY = 'understandme.drawerWidth';
const MIN_FONT_SIZE = 15;
const MAX_FONT_SIZE = 24;

function loadTheme(): ReadingTheme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'sepia' || saved === 'dark') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'light';
}

function loadFontSize(): number {
  try {
    const saved = Number(localStorage.getItem(FONT_SIZE_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= MIN_FONT_SIZE && saved <= MAX_FONT_SIZE) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 18;
}

function loadDrawerWidth(): number {
  try {
    const saved = Number(localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= 320 && saved <= 560) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 380;
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // ignore
  }
  return `${fallback} (HTTP ${res.status})`;
}

export function TextReader({
  document: doc,
  content,
  loading,
  error,
  aiConfigured,
  onBack,
  onProgressChange,
}: TextReaderProps) {
  const articleRef = useRef<HTMLElement>(null);
  const overlayHostRef = useRef<HTMLDivElement>(null);

  const [theme, setTheme] = useState<ReadingTheme>(loadTheme);
  const [fontSize, setFontSize] = useState<number>(loadFontSize);
  const [drawerWidth, setDrawerWidth] = useState<number>(loadDrawerWidth);
  const [showToc, setShowToc] = useState(doc.toc.length > 0);
  const [activeSection, setActiveSection] = useState<number>(doc.progressSection);

  // Selection popover (compact toolbar only)
  const [popoverSelection, setPopoverSelection] = useState<SelectionEvent | null>(null);

  // Saved highlights & non-mutating overlay rects
  const [highlights, setHighlights] = useState<HighlightWithExplanations[]>([]);
  const [overlays, setOverlays] = useState<HighlightOverlayItem[]>([]);

  // Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeContext, setActiveContext] = useState<ActiveContext | null>(null);

  // Text explanation state
  const [level, setLevel] = useState<ExplanationLevel>('standard');
  const [textStatus, setTextStatus] = useState<DrawerSectionStatus>('idle');
  const [textContent, setTextContent] = useState('');
  const [textCached, setTextCached] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  // Image explanation state
  const [style, setStyle] = useState<ImageStyle>('diagram');
  const [imageStatus, setImageStatus] = useState<DrawerSectionStatus>('idle');
  const [imageRecord, setImageRecord] = useState<ExplanationRecord | null>(null);
  const [imageCached, setImageCached] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  // Follow-up state
  const [messages, setMessages] = useState<ExplanationMessage[]>([]);
  const [followupStatus, setFollowupStatus] = useState<DrawerSectionStatus>('idle');
  const [followupDraftText, setFollowupDraftText] = useState('');
  const [followupError, setFollowupError] = useState<string | null>(null);

  // In-flight request controllers
  const textAbortRef = useRef<AbortController | null>(null);
  const imageAbortRef = useRef<AbortController | null>(null);
  const followupAbortRef = useRef<AbortController | null>(null);

  const abortAll = useCallback(() => {
    textAbortRef.current?.abort();
    textAbortRef.current = null;
    imageAbortRef.current?.abort();
    imageAbortRef.current = null;
    followupAbortRef.current?.abort();
    followupAbortRef.current = null;
  }, []);

  const refreshHighlights = useCallback(async () => {
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/highlights`);
      if (!res.ok) return;
      const data = (await res.json()) as { highlights: HighlightWithExplanations[] };
      setHighlights(data.highlights);
    } catch {
      // ignore transient fetch failure
    }
  }, [doc.id]);

  // Reset state when switching documents
  useEffect(() => {
    abortAll();
    setActiveSection(doc.progressSection);
    setShowToc(doc.toc.length > 0);
    setPopoverSelection(null);
    setDrawerOpen(false);
    setActiveContext(null);
    setTextStatus('idle');
    setTextContent('');
    setTextCached(false);
    setTextError(null);
    setImageStatus('idle');
    setImageRecord(null);
    setImageCached(false);
    setImageError(null);
    setMessages([]);
    setFollowupStatus('idle');
    setFollowupDraftText('');
    setFollowupError(null);
    void refreshHighlights();

    return () => {
      abortAll();
    };
  }, [doc.id, doc.progressSection, doc.toc.length, abortAll, refreshHighlights]);

  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(fontSize));
    } catch {
      // ignore
    }
  }, [fontSize]);

  useEffect(() => {
    try {
      localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(drawerWidth));
    } catch {
      // ignore
    }
  }, [drawerWidth]);

  // Recompute non-mutating highlight overlay rects cleanly
  const recomputeOverlays = useCallback(() => {
    if (!articleRef.current || !overlayHostRef.current) {
      setOverlays([]);
      return;
    }
    setOverlays(computeHighlightOverlays(articleRef.current, overlayHostRef.current, highlights));
  }, [highlights]);

  useLayoutEffect(() => {
    recomputeOverlays();
  }, [recomputeOverlays, content, fontSize, theme, showToc, drawerOpen, drawerWidth]);

  useEffect(() => {
    if (!articleRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      recomputeOverlays();
    });
    observer.observe(articleRef.current);
    if (overlayHostRef.current) {
      observer.observe(overlayHostRef.current);
    }
    window.addEventListener('resize', recomputeOverlays);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', recomputeOverlays);
    };
  }, [recomputeOverlays, content]);

  const runTextExplain = useCallback(
    async (ctx: ActiveContext, targetLevel: ExplanationLevel) => {
      textAbortRef.current?.abort();
      const controller = new AbortController();
      textAbortRef.current = controller;

      setTextStatus('loading');
      setTextContent('');
      setTextCached(false);
      setTextError(null);

      try {
        const res = await fetch('/api/explain/text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            documentId: doc.id,
            locator: ctx.locator,
            surroundingContext: ctx.surroundingContext,
            level: targetLevel,
          }),
        });

        if (!res.ok) {
          throw new Error(await readError(res, 'Failed to explain passage'));
        }

        let streamed = '';
        await consumeSseStream(
          res,
          (evt) => {
            if (evt.event === 'chunk') {
              const payload = JSON.parse(evt.data) as { text?: string };
              if (payload.text) {
                streamed += payload.text;
                setTextStatus('streaming');
                setTextContent(streamed);
              }
            } else if (evt.event === 'done') {
              const payload = JSON.parse(evt.data) as {
                highlightId: string;
                explanation: ExplanationRecord;
                cached: boolean;
              };
              setTextStatus('ready');
              setTextContent(payload.explanation.contentMd || streamed);
              setTextCached(Boolean(payload.cached));
              setActiveContext((prev) =>
                prev ? { ...prev, highlightId: payload.highlightId } : prev,
              );
              void refreshHighlights();
            } else if (evt.event === 'error') {
              const payload = JSON.parse(evt.data) as { error?: string };
              throw new Error(payload.error || 'Streaming explanation failed.');
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        setTextStatus('error');
        setTextError(err instanceof Error ? err.message : 'Failed to explain passage.');
      }
    },
    [doc.id, refreshHighlights],
  );

  const runImageExplain = useCallback(
    async (ctx: ActiveContext, targetStyle: ImageStyle, regenerate = false) => {
      imageAbortRef.current?.abort();
      const controller = new AbortController();
      imageAbortRef.current = controller;

      setImageStatus('loading');
      setImageCached(false);
      setImageError(null);

      try {
        const res = await fetch('/api/explain/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            documentId: doc.id,
            locator: ctx.locator,
            surroundingContext: ctx.surroundingContext,
            style: targetStyle,
            regenerate,
          }),
        });

        if (!res.ok) {
          throw new Error(await readError(res, 'Failed to generate visual'));
        }

        const payload = (await res.json()) as {
          highlightId: string;
          explanation: ExplanationRecord;
          cached: boolean;
        };

        if (controller.signal.aborted) return;
        setImageStatus('ready');
        setImageRecord(payload.explanation);
        setImageCached(Boolean(payload.cached));
        setActiveContext((prev) =>
          prev ? { ...prev, highlightId: payload.highlightId } : prev,
        );
        void refreshHighlights();
      } catch (err) {
        if (controller.signal.aborted) return;
        setImageStatus('error');
        setImageError(err instanceof Error ? err.message : 'Failed to generate visual.');
      }
    },
    [doc.id, refreshHighlights],
  );

  const handleOpenSavedHighlight = useCallback(
    (saved: HighlightWithExplanations) => {
      abortAll();
      setPopoverSelection(null);
      setDrawerOpen(true);
      setActiveContext({
        highlightId: saved.id,
        locator: {
          section: saved.section,
          exact: saved.exact,
          prefix: saved.prefix,
          suffix: saved.suffix,
        },
        surroundingContext: saved.surroundingContext,
      });

      const savedText = saved.explanations.find((e) => e.modality === 'text');
      if (savedText) {
        if (
          savedText.variant === 'simple' ||
          savedText.variant === 'standard' ||
          savedText.variant === 'technical'
        ) {
          setLevel(savedText.variant);
        }
        setTextStatus('ready');
        setTextContent(savedText.contentMd || '');
        setTextCached(true);
        setTextError(null);
      } else {
        setTextStatus('idle');
        setTextContent('');
        setTextCached(false);
        setTextError(null);
      }

      const savedImage = saved.explanations.find((e) => e.modality === 'image');
      if (savedImage) {
        if (
          savedImage.variant === 'diagram' ||
          savedImage.variant === 'metaphor' ||
          savedImage.variant === 'illustration'
        ) {
          setStyle(savedImage.variant);
        }
        setImageStatus('ready');
        setImageRecord(savedImage);
        setImageCached(true);
        setImageError(null);
      } else {
        setImageStatus('idle');
        setImageRecord(null);
        setImageCached(false);
        setImageError(null);
      }

      setMessages(saved.messages);
      setFollowupStatus('idle');
      setFollowupDraftText('');
      setFollowupError(null);
    },
    [abortAll],
  );

  const handleSelectionComplete = useCallback(() => {
    if (!articleRef.current) return;
    const selection = window.getSelection();
    const extracted = extractSelectionEvent(articleRef.current, selection, activeSection);
    if (extracted) {
      setPopoverSelection(extracted);
    } else {
      setPopoverSelection(null);
    }
  }, [activeSection]);

  const handleArticleClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      if (!overlayHostRef.current || overlays.length === 0) return;

      const hostRect = overlayHostRef.current.getBoundingClientRect();
      const x = event.clientX - hostRect.left;
      const y = event.clientY - hostRect.top;

      for (const item of overlays) {
        const hit = item.rects.some(
          (r) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height,
        );
        if (hit) {
          const found = highlights.find((h) => h.id === item.highlightId);
          if (found) {
            handleOpenSavedHighlight(found);
          }
          return;
        }
      }
    },
    [overlays, highlights, handleOpenSavedHighlight],
  );

  const handlePopoverAction = useCallback(
    (action: ExplanationAction) => {
      if (!popoverSelection) return;
      const ctx: ActiveContext = {
        highlightId: null,
        locator: popoverSelection.locator,
        surroundingContext: popoverSelection.surroundingContext,
      };

      abortAll();
      setPopoverSelection(null);
      setDrawerOpen(true);
      setActiveContext(ctx);
      setMessages([]);
      setFollowupStatus('idle');
      setFollowupDraftText('');
      setFollowupError(null);

      // Reset sections before triggering requested modalities
      setTextStatus('idle');
      setTextContent('');
      setTextCached(false);
      setTextError(null);
      setImageStatus('idle');
      setImageRecord(null);
      setImageCached(false);
      setImageError(null);

      window.getSelection()?.removeAllRanges();

      if (action === 'explain' || action === 'both') {
        void runTextExplain(ctx, level);
      }
      if (action === 'visualize' || action === 'both') {
        void runImageExplain(ctx, style, false);
      }
    },
    [popoverSelection, abortAll, runTextExplain, runImageExplain, level, style],
  );

  const handleLevelChange = useCallback(
    (nextLevel: ExplanationLevel) => {
      setLevel(nextLevel);
      if (activeContext) {
        void runTextExplain(activeContext, nextLevel);
      }
    },
    [activeContext, runTextExplain],
  );

  const handleStyleChange = useCallback(
    (nextStyle: ImageStyle) => {
      setStyle(nextStyle);
      if (activeContext) {
        void runImageExplain(activeContext, nextStyle, false);
      }
    },
    [activeContext, runImageExplain],
  );

  const handleAskFollowup = useCallback(
    async (question: string) => {
      if (!activeContext?.highlightId) return;
      followupAbortRef.current?.abort();
      const controller = new AbortController();
      followupAbortRef.current = controller;

      setFollowupStatus('streaming');
      setFollowupDraftText('');
      setFollowupError(null);

      try {
        const res = await fetch('/api/explain/text/followup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            highlightId: activeContext.highlightId,
            question,
          }),
        });

        if (!res.ok) {
          throw new Error(await readError(res, 'Failed to send follow-up'));
        }

        let streamed = '';
        await consumeSseStream(
          res,
          (evt) => {
            if (evt.event === 'meta') {
              const payload = JSON.parse(evt.data) as { userMessage?: ExplanationMessage };
              if (payload.userMessage) {
                setMessages((prev) => [...prev, payload.userMessage!]);
              }
            } else if (evt.event === 'chunk') {
              const payload = JSON.parse(evt.data) as { text?: string };
              if (payload.text) {
                streamed += payload.text;
                setFollowupDraftText(streamed);
              }
            } else if (evt.event === 'done') {
              const payload = JSON.parse(evt.data) as {
                userMessage?: ExplanationMessage;
                assistantMessage?: ExplanationMessage;
              };
              setMessages((prev) => {
                const withoutPending = prev.filter((m) => !m.id.startsWith('pending-'));
                const next = [...withoutPending];
                if (payload.userMessage) next.push(payload.userMessage);
                if (payload.assistantMessage) next.push(payload.assistantMessage);
                return next;
              });
              setFollowupDraftText('');
              setFollowupStatus('ready');
              void refreshHighlights();
            } else if (evt.event === 'error') {
              const payload = JSON.parse(evt.data) as { error?: string };
              throw new Error(payload.error || 'Follow-up stream error.');
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        setMessages((prev) => prev.filter((m) => !m.id.startsWith('pending-')));
        setFollowupStatus('error');
        setFollowupDraftText('');
        setFollowupError(err instanceof Error ? err.message : 'Failed to answer follow-up.');
      }
    },
    [activeContext?.highlightId, refreshHighlights],
  );

  const handleDeleteHighlight = useCallback(async () => {
    if (!activeContext?.highlightId) return;
    const id = activeContext.highlightId;
    const res = await fetch(`/api/highlights/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) {
      throw new Error(await readError(res, 'Failed to delete highlight'));
    }
    abortAll();
    setHighlights((prev) => prev.filter((h) => h.id !== id));
    setDrawerOpen(false);
    setActiveContext(null);
  }, [activeContext?.highlightId, abortAll]);

  const handleCloseDrawer = useCallback(() => {
    abortAll();
    setDrawerOpen(false);
  }, [abortAll]);

  const handleJumpToSection = useCallback(
    (section: number) => {
      setActiveSection(section);
      onProgressChange(section);
      const heading = window.document.getElementById(`heading-${section}`);
      if (heading) {
        heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [onProgressChange],
  );

  // Pure deterministic heading ID mapping — immune to StrictMode double-renders,
  // theme switches, font resizes, and drawer resizes.
  const headingLineMap = useMemo(() => buildHeadingLineToSectionMap(content), [content]);

  const markdownComponents = useMemo<Components>(() => {
    const makeHeading = (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') => {
      return ({ node, children }: { node?: { position?: { start?: { line?: number } } }; children?: ReactNode }) => {
        const startLine = node?.position?.start?.line;
        const section = startLine !== undefined ? headingLineMap.get(startLine) : undefined;
        return (
          <Tag id={section !== undefined ? `heading-${section}` : undefined} className="scroll-mt-24">
            {children}
          </Tag>
        );
      };
    };

    return {
      h1: makeHeading('h1'),
      h2: makeHeading('h2'),
      h3: makeHeading('h3'),
      h4: makeHeading('h4'),
      h5: makeHeading('h5'),
      h6: makeHeading('h6'),
    };
  }, [headingLineMap]);

  const txtParagraphs = useMemo(() => {
    if (doc.format !== 'txt') return [];
    return content.split(/\r?\n\r?\n+/);
  }, [content, doc.format]);

  return (
    <div data-reader-theme={theme} className="reader-shell flex min-h-screen flex-col transition-colors duration-200">
      <header className="reader-header sticky top-0 z-30 border-b backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => {
                abortAll();
                onBack();
              }}
              className="reader-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Library</span>
            </button>
            <div className="min-w-0">
              <p className="truncate font-serif text-base font-semibold leading-tight">{doc.title}</p>
              <p className="reader-muted text-[11px] uppercase tracking-wider">
                {doc.format}
                {highlights.length > 0 && (
                  <span className="hidden sm:inline">
                    {` · ${highlights.length} highlight${highlights.length === 1 ? '' : 's'}`}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {doc.toc.length > 0 && (
              <button
                type="button"
                onClick={() => setShowToc((prev) => !prev)}
                aria-label="Toggle table of contents"
                aria-pressed={showToc}
                className="reader-btn inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors"
              >
                <List className="h-3.5 w-3.5" />
              </button>
            )}

            <div
              className="reader-btn-group flex items-center rounded-lg border p-0.5"
              role="group"
              aria-label="Font size"
            >
              <button
                type="button"
                aria-label="Decrease font size"
                onClick={() => setFontSize((s) => Math.max(MIN_FONT_SIZE, s - 1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-black/10"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="w-8 text-center font-mono text-[11px]">{fontSize}</span>
              <button
                type="button"
                aria-label="Increase font size"
                onClick={() => setFontSize((s) => Math.min(MAX_FONT_SIZE, s + 1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-black/10"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <div
              className="reader-btn-group flex items-center rounded-lg border p-0.5"
              role="group"
              aria-label="Reading theme"
            >
              <ThemeButton
                active={theme === 'light'}
                label="Light theme"
                onClick={() => setTheme('light')}
                icon={<Sun className="h-3.5 w-3.5" />}
              />
              <ThemeButton
                active={theme === 'sepia'}
                label="Sepia theme"
                onClick={() => setTheme('sepia')}
                icon={<BookOpen className="h-3.5 w-3.5" />}
              />
              <ThemeButton
                active={theme === 'dark'}
                label="Dark theme"
                onClick={() => setTheme('dark')}
                icon={<Moon className="h-3.5 w-3.5" />}
              />
            </div>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <div className="mx-auto flex min-w-0 flex-1 gap-8 px-4 py-10 sm:px-6 sm:py-14">
          {doc.toc.length > 0 && showToc && (
            <aside aria-label="Table of contents" className="hidden w-56 shrink-0 lg:block">
              <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-2">
                <p className="reader-muted mb-3 text-[11px] font-semibold uppercase tracking-wider">Contents</p>
                <nav className="space-y-1">
                  {doc.toc.map((entry) => (
                    <button
                      key={entry.section}
                      type="button"
                      onClick={() => handleJumpToSection(entry.section)}
                      style={{ paddingLeft: `${Math.max(0, entry.level - 1) * 12 + 8}px` }}
                      className={`block w-full rounded-md py-1.5 pr-2 text-left text-xs leading-snug transition-colors ${
                        activeSection === entry.section
                          ? 'bg-[var(--color-accent)] font-semibold text-stone-950'
                          : 'reader-muted hover:bg-black/5'
                      }`}
                    >
                      {entry.title}
                    </button>
                  ))}
                </nav>
              </div>
            </aside>
          )}

          <main className="min-w-0 flex-1">
            {loading ? (
              <div className="reader-muted mx-auto max-w-[68ch] py-12 text-center text-sm">
                Loading document…
              </div>
            ) : error ? (
              <div className="mx-auto max-w-[68ch] rounded-lg border border-red-300 bg-red-50 px-5 py-4 text-sm text-red-900">
                {error}
              </div>
            ) : (
              <div ref={overlayHostRef} className="relative mx-auto max-w-[68ch]">
                {/* Non-mutating persistent highlight bands behind prose */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0">
                  {overlays.map((item) =>
                    item.rects.map((rect, idx) => (
                      <span
                        key={`${item.highlightId}-${idx}`}
                        data-highlight-id={item.highlightId}
                        style={{
                          top: `${rect.top}px`,
                          left: `${rect.left}px`,
                          width: `${rect.width}px`,
                          height: `${rect.height}px`,
                        }}
                        className={`absolute rounded-[2px] transition-colors ${
                          activeContext?.highlightId === item.highlightId && drawerOpen
                            ? 'bg-[var(--color-accent)]/45'
                            : 'bg-[var(--color-accent)]/25'
                        }`}
                      />
                    )),
                  )}
                </div>

                <article
                  ref={articleRef}
                  onMouseUp={handleSelectionComplete}
                  onTouchEnd={handleSelectionComplete}
                  onKeyUp={handleSelectionComplete}
                  onClick={handleArticleClick}
                  style={{ fontSize: `${fontSize}px` }}
                  className="reader-prose relative z-10 text-left font-serif leading-[1.65]"
                >
                  {doc.format === 'md' ? (
                    <ReactMarkdown components={markdownComponents}>{content}</ReactMarkdown>
                  ) : (
                    txtParagraphs.map((para, idx) => (
                      <p key={idx} className="whitespace-pre-wrap">
                        {para}
                      </p>
                    ))
                  )}
                </article>
              </div>
            )}
          </main>
        </div>

        <ExplanationDrawer
          open={drawerOpen}
          drawerWidth={drawerWidth}
          onResizeWidth={setDrawerWidth}
          onClose={handleCloseDrawer}
          aiConfigured={aiConfigured}
          selectionText={activeContext?.locator.exact ?? ''}
          highlightId={activeContext?.highlightId ?? null}
          level={level}
          onLevelChange={handleLevelChange}
          textStatus={textStatus}
          textContent={textContent}
          textCached={textCached}
          textError={textError}
          onRetryText={() => activeContext && void runTextExplain(activeContext, level)}
          onStopText={() => {
            textAbortRef.current?.abort();
            setTextStatus(textContent ? 'ready' : 'idle');
          }}
          style={style}
          onStyleChange={handleStyleChange}
          imageStatus={imageStatus}
          imageRecord={imageRecord}
          imageCached={imageCached}
          imageError={imageError}
          onRetryImage={() => activeContext && void runImageExplain(activeContext, style, false)}
          onRegenerateImage={() => activeContext && void runImageExplain(activeContext, style, true)}
          onStopImage={() => {
            imageAbortRef.current?.abort();
            setImageStatus(imageRecord ? 'ready' : 'idle');
          }}
          messages={messages}
          followupStatus={followupStatus}
          followupDraftText={followupDraftText}
          followupError={followupError}
          onAskFollowup={(q) => void handleAskFollowup(q)}
          onStopFollowup={() => {
            followupAbortRef.current?.abort();
            setFollowupStatus('idle');
            setFollowupDraftText('');
          }}
          onDeleteHighlight={handleDeleteHighlight}
        />
      </div>

      <SelectionPopover
        selection={popoverSelection}
        onAction={handlePopoverAction}
        onDismiss={() => {
          setPopoverSelection(null);
          window.getSelection()?.removeAllRanges();
        }}
      />
    </div>
  );
}

interface ThemeButtonProps {
  active: boolean;
  label: string;
  onClick: () => void;
  icon: ReactNode;
}

function ThemeButton({ active, label, onClick, icon }: ThemeButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
        active ? 'bg-[var(--color-accent)] text-stone-950' : 'hover:bg-black/10'
      }`}
    >
      {icon}
    </button>
  );
}
