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
import { ArrowLeft, BookOpen, Keyboard, List, Minus, Moon, Plus, Search, Sun } from 'lucide-react';
import type { DocumentRecord, ReadingTheme } from '../../shared/types.ts';
import { usePassageCompanion } from '../hooks/usePassageCompanion.ts';
import { buildHeadingLineToSectionMap } from '../lib/heading-ids.ts';
import {
  computeHighlightOverlays,
  type HighlightOverlayItem,
} from '../lib/highlight-overlay.ts';
import { extractSelectionEvent } from '../lib/selection.ts';
import { ExplanationDrawer, type CompanionTab } from './ExplanationDrawer.tsx';
import { ExportMenu } from './ExportMenu.tsx';
import { ReadingProgressHairline } from './ReadingProgressHairline.tsx';
import { SelectionPopover } from './SelectionPopover.tsx';

interface TextReaderProps {
  document: DocumentRecord;
  content: string;
  loading: boolean;
  error: string | null;
  theme: ReadingTheme;
  onThemeChange: (theme: ReadingTheme) => void;
  initialHighlightId?: string | null;
  onConsumeInitialHighlight?: () => void;
  initialSection?: number | null;
  onConsumeInitialSection?: () => void;
  initialTab?: CompanionTab | null;
  onConsumeInitialTab?: () => void;
  aiConfigured: boolean;
  onBack: () => void;
  onProgressChange: (section: number, progressPercent?: number) => void;
  onOpenShortcuts?: () => void;
  onOpenSearch?: () => void;
}

const FONT_SIZE_STORAGE_KEY = 'understandme.fontSize';
const MIN_FONT_SIZE = 15;
const MAX_FONT_SIZE = 24;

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

export function TextReader({
  document: doc,
  content,
  loading,
  error,
  theme,
  onThemeChange,
  initialHighlightId,
  onConsumeInitialHighlight,
  initialSection,
  onConsumeInitialSection,
  initialTab,
  onConsumeInitialTab,
  aiConfigured,
  onBack,
  onProgressChange,
  onOpenShortcuts,
  onOpenSearch,
}: TextReaderProps) {
  const articleRef = useRef<HTMLElement>(null);
  const overlayHostRef = useRef<HTMLDivElement>(null);
  const activeSectionRef = useRef<number>(doc.progressSection);
  const lastSavedRatioRef = useRef<number>(doc.progressPercent ?? 0);
  const pendingRatioRef = useRef<number | null>(null);
  const scrollSaveTimerRef = useRef<number | null>(null);
  const restoredDocIdRef = useRef<string | null>(null);

  const [fontSize, setFontSize] = useState<number>(loadFontSize);
  const [showToc, setShowToc] = useState(doc.toc.length > 0);
  const [activeSection, setActiveSection] = useState<number>(doc.progressSection);
  const [scrollRatio, setScrollRatio] = useState(doc.progressPercent ?? 0);
  const [overlays, setOverlays] = useState<HighlightOverlayItem[]>([]);

  activeSectionRef.current = activeSection;

  const companion = usePassageCompanion({
    documentId: doc.id,
    initialHighlightId,
    onConsumeInitialHighlight,
    initialTab,
    onConsumeInitialTab,
  });

  useEffect(() => {
    setActiveSection(doc.progressSection);
    setShowToc(doc.toc.length > 0);
    setScrollRatio(doc.progressPercent ?? 0);
    lastSavedRatioRef.current = doc.progressPercent ?? 0;
    pendingRatioRef.current = null;
    restoredDocIdRef.current = null;
    if (scrollSaveTimerRef.current !== null) {
      window.clearTimeout(scrollSaveTimerRef.current);
      scrollSaveTimerRef.current = null;
    }
    // Only reset reader UI state when opening a different document
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  useEffect(() => {
    try {
      localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(fontSize));
    } catch {
      // ignore
    }
  }, [fontSize]);

  const flushPendingScrollProgress = useCallback(() => {
    if (scrollSaveTimerRef.current !== null) {
      window.clearTimeout(scrollSaveTimerRef.current);
      scrollSaveTimerRef.current = null;
    }
    const pending = pendingRatioRef.current;
    if (pending !== null && Math.abs(pending - lastSavedRatioRef.current) >= 0.005) {
      lastSavedRatioRef.current = pending;
      pendingRatioRef.current = null;
      onProgressChange(activeSectionRef.current, pending);
    } else {
      pendingRatioRef.current = null;
    }
  }, [onProgressChange]);

  // Restore saved scroll position once content is ready
  useEffect(() => {
    if (loading || error || !content) return;
    if (restoredDocIdRef.current === doc.id) return;
    restoredDocIdRef.current = doc.id;

    if ((doc.progressPercent ?? 0) > 0) {
      const raf = window.requestAnimationFrame(() => {
        const scrollable = document.documentElement.scrollHeight - window.innerHeight;
        if (scrollable > 0) {
          const targetY = Math.round(scrollable * Math.max(0, Math.min(1, doc.progressPercent)));
          window.scrollTo({ top: targetY, behavior: 'auto' });
          setScrollRatio(doc.progressPercent);
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }
    return undefined;
  }, [doc.id, doc.progressPercent, loading, error, content]);

  // Deep-link jump to heading section (e.g. from Ctrl+K search)
  useEffect(() => {
    if (initialSection == null || loading || error || !content) return;
    setActiveSection(initialSection);
    const raf = window.requestAnimationFrame(() => {
      const heading = window.document.getElementById(`heading-${initialSection}`);
      if (heading) {
        heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      onConsumeInitialSection?.();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [initialSection, loading, error, content, onConsumeInitialSection]);

  // Track scroll position for top reading progress hairline + debounced persistence
  useEffect(() => {
    if (loading || error || !content) return;

    const scheduleSave = (ratio: number) => {
      const rounded = Number(ratio.toFixed(4));
      if (Math.abs(rounded - lastSavedRatioRef.current) < 0.01) return;
      pendingRatioRef.current = rounded;
      if (scrollSaveTimerRef.current !== null) {
        window.clearTimeout(scrollSaveTimerRef.current);
      }
      scrollSaveTimerRef.current = window.setTimeout(() => {
        scrollSaveTimerRef.current = null;
        if (pendingRatioRef.current !== null) {
          lastSavedRatioRef.current = pendingRatioRef.current;
          const toSave = pendingRatioRef.current;
          pendingRatioRef.current = null;
          onProgressChange(activeSectionRef.current, toSave);
        }
      }, 450);
    };

    const updateScroll = (isUserScroll: boolean) => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable <= 0) {
        setScrollRatio(0);
        return;
      }
      const ratio = Math.max(0, Math.min(1, window.scrollY / scrollable));
      setScrollRatio(ratio);
      if (isUserScroll) {
        scheduleSave(ratio);
      }
    };

    const onScroll = () => updateScroll(true);
    const onResize = () => updateScroll(false);

    updateScroll(false);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [content, fontSize, companion.drawerOpen, showToc, loading, error, onProgressChange]);

  useEffect(() => {
    return () => {
      if (scrollSaveTimerRef.current !== null) {
        window.clearTimeout(scrollSaveTimerRef.current);
      }
    };
  }, []);

  const recomputeOverlays = useCallback(() => {
    if (!articleRef.current || !overlayHostRef.current) {
      setOverlays([]);
      return;
    }
    setOverlays(
      computeHighlightOverlays(articleRef.current, overlayHostRef.current, companion.highlights),
    );
  }, [companion.highlights]);

  useLayoutEffect(() => {
    recomputeOverlays();
  }, [recomputeOverlays, content, fontSize, theme, showToc, companion.drawerOpen, companion.drawerWidth]);

  useEffect(() => {
    if (!articleRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => recomputeOverlays());
    observer.observe(articleRef.current);
    if (overlayHostRef.current) observer.observe(overlayHostRef.current);
    window.addEventListener('resize', recomputeOverlays);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', recomputeOverlays);
    };
  }, [recomputeOverlays, content]);

  const handleSelectionComplete = useCallback(() => {
    if (!articleRef.current) return;
    const extracted = extractSelectionEvent(articleRef.current, window.getSelection(), activeSection);
    companion.setPopoverSelection(extracted);
  }, [activeSection, companion]);

  const handleArticleClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('a, button, input, summary, select, textarea, [role="button"]')) {
        return;
      }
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
          const found = companion.highlights.find((h) => h.id === item.highlightId);
          if (found) companion.openSavedHighlight(found);
          return;
        }
      }
    },
    [overlays, companion],
  );

  const handleJumpToSection = useCallback(
    (section: number) => {
      setActiveSection(section);
      onProgressChange(section);
      const heading = window.document.getElementById(`heading-${section}`);
      if (heading) heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [onProgressChange],
  );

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
      <ReadingProgressHairline ratio={scrollRatio} />

      <header className="reader-header sticky top-0 z-30 border-b backdrop-blur-md">
        <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-5">
          {/* Left: Back + Title */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => {
                flushPendingScrollProgress();
                companion.abortAll();
                onBack();
              }}
              aria-label="Back to library"
              className="reader-icon-btn inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Library</span>
            </button>
            <div className="hidden h-4 w-px bg-[var(--reader-border)] sm:block" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate font-serif text-sm font-medium leading-tight sm:text-[15px]">
                {doc.title}
              </p>
              <p className="reader-muted font-mono text-[9.5px] uppercase tracking-[0.14em]">
                {doc.format}
                {companion.highlights.length > 0 && (
                  <span className="hidden sm:inline">
                    {` · ${companion.highlights.length} ${companion.highlights.length === 1 ? 'note' : 'notes'}`}
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Right: Quiet grouped controls */}
          <div className="flex shrink-0 items-center gap-1">
            {doc.toc.length > 0 && (
              <button
                type="button"
                onClick={() => setShowToc((prev) => !prev)}
                aria-label="Toggle table of contents"
                title="Table of contents"
                aria-pressed={showToc}
                className="reader-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg"
              >
                <List className="h-4 w-4" />
              </button>
            )}

            <div
              className="flex items-center rounded-lg bg-[var(--reader-subtle)]/70 p-0.5"
              role="group"
              aria-label="Font size"
            >
              <button
                type="button"
                aria-label="Decrease font size"
                title="Smaller text"
                onClick={() => setFontSize((s) => Math.max(MIN_FONT_SIZE, s - 1))}
                className="reader-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="w-7 text-center font-mono text-[10.5px] text-[var(--reader-muted)]">
                {fontSize}
              </span>
              <button
                type="button"
                aria-label="Increase font size"
                title="Larger text"
                onClick={() => setFontSize((s) => Math.min(MAX_FONT_SIZE, s + 1))}
                className="reader-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {onOpenSearch && (
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label="Search books and notes"
                title="Search (Ctrl+K)"
                className="reader-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg"
              >
                <Search className="h-4 w-4" />
              </button>
            )}

            <ExportMenu documentId={doc.id} />

            {onOpenShortcuts && (
              <button
                type="button"
                onClick={onOpenShortcuts}
                aria-label="Keyboard shortcuts"
                title="Keyboard shortcuts (?)"
                className="reader-icon-btn hidden h-8 w-8 items-center justify-center rounded-lg sm:inline-flex"
              >
                <Keyboard className="h-4 w-4" />
              </button>
            )}

            <div className="mx-1 hidden h-4 w-px bg-[var(--reader-border)] sm:block" aria-hidden="true" />

            <div
              className="flex items-center gap-0.5 rounded-lg bg-[var(--reader-subtle)]/70 p-0.5"
              role="group"
              aria-label="Reading theme"
            >
              <ThemeButton
                active={theme === 'light'}
                label="Light theme"
                onClick={() => onThemeChange('light')}
                icon={<Sun className="h-3.5 w-3.5" />}
              />
              <ThemeButton
                active={theme === 'sepia'}
                label="Sepia theme"
                onClick={() => onThemeChange('sepia')}
                icon={<BookOpen className="h-3.5 w-3.5" />}
              />
              <ThemeButton
                active={theme === 'dark'}
                label="Dark theme"
                onClick={() => onThemeChange('dark')}
                icon={<Moon className="h-3.5 w-3.5" />}
              />
            </div>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <div className="mx-auto flex min-w-0 flex-1 gap-8 px-4 py-10 sm:px-8 sm:py-14">
          {doc.toc.length > 0 && showToc && (
            <aside aria-label="Table of contents" className="hidden w-56 shrink-0 lg:block">
              <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pr-2">
                <p className="reader-muted mb-3 font-mono text-[10px] font-semibold uppercase tracking-[0.16em]">
                  Contents
                </p>
                <nav className="space-y-0.5">
                  {doc.toc.map((entry) => {
                    const isActive = activeSection === entry.section;
                    return (
                      <button
                        key={entry.section}
                        type="button"
                        onClick={() => handleJumpToSection(entry.section)}
                        style={{ paddingLeft: `${Math.max(0, entry.level - 1) * 12 + 10}px` }}
                        className={`block w-full border-l-2 py-1.5 pr-2 text-left text-xs leading-snug ${
                          isActive
                            ? 'rounded-r-md border-[var(--brand-accent)] bg-[var(--reader-subtle)]/75 font-semibold text-[var(--reader-ink)]'
                            : 'border-transparent reader-muted hover:text-[var(--reader-ink)]'
                        }`}
                      >
                        {entry.title}
                      </button>
                    );
                  })}
                </nav>
              </div>
            </aside>
          )}

          <main className="min-w-0 flex-1">
            {loading ? (
              <div className="reader-muted mx-auto max-w-[68ch] py-16 text-center text-sm">
                Loading document…
              </div>
            ) : error ? (
              <div className="mx-auto max-w-[68ch] rounded-xl border border-red-300/70 bg-red-50 px-5 py-4 text-sm text-red-900">
                {error}
              </div>
            ) : (
              <div ref={overlayHostRef} className="relative mx-auto max-w-[68ch]">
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
                          companion.activeContext?.highlightId === item.highlightId && companion.drawerOpen
                            ? 'bg-[var(--brand-accent)]/48'
                            : 'bg-[var(--brand-accent)]/26'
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
                  className="reader-prose relative z-10 text-left font-serif leading-[1.68]"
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
          open={companion.drawerOpen}
          drawerWidth={companion.drawerWidth}
          onResizeWidth={companion.setDrawerWidth}
          onClose={companion.closeDrawer}
          aiConfigured={aiConfigured}
          selectionText={companion.activeContext?.locator.exact ?? ''}
          highlightId={companion.activeContext?.highlightId ?? null}
          level={companion.level}
          onLevelChange={companion.handleLevelChange}
          textStatus={companion.textStatus}
          textContent={companion.textContent}
          textCached={companion.textCached}
          textError={companion.textError}
          onRetryText={companion.retryText}
          onStopText={companion.stopText}
          style={companion.style}
          onStyleChange={companion.handleStyleChange}
          imageStatus={companion.imageStatus}
          imageRecord={companion.imageRecord}
          imageCached={companion.imageCached}
          imageError={companion.imageError}
          onRetryImage={companion.retryImage}
          onRegenerateImage={companion.regenerateImage}
          onStopImage={companion.stopImage}
          messages={companion.messages}
          followupStatus={companion.followupStatus}
          followupDraftText={companion.followupDraftText}
          followupError={companion.followupError}
          onAskFollowup={(q) => void companion.askFollowup(q)}
          onStopFollowup={companion.stopFollowup}
          videoJob={companion.videoJob}
          videoCached={companion.videoCached}
          videoError={companion.videoError}
          onGenerateVideo={companion.generateVideo}
          onRegenerateVideo={companion.regenerateVideo}
          onCancelVideo={companion.cancelVideo}
          backgroundVideoJob={companion.backgroundVideoJob}
          onOpenBackgroundVideo={companion.openBackgroundVideo}
          onDeleteHighlight={companion.deleteActiveHighlight}
          preferredTab={companion.preferredTab}
          onConsumePreferredTab={companion.consumePreferredTab}
        />
      </div>

      <SelectionPopover
        selection={companion.popoverSelection}
        onAction={(action) =>
          companion.triggerActionFromPopover(action, () => window.getSelection()?.removeAllRanges())
        }
        onDismiss={() => {
          companion.setPopoverSelection(null);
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
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-md ${
        active
          ? 'bg-[var(--brand-accent)] text-[#1C1B18]'
          : 'text-[var(--reader-muted)] hover:text-[var(--reader-ink)]'
      }`}
    >
      {icon}
    </button>
  );
}
