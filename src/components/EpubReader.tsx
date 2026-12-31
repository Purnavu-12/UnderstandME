import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { FoliateViewElement } from 'foliate-js/view.js';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Keyboard,
  List,
  Minus,
  Moon,
  Plus,
  Search,
  Sun,
} from 'lucide-react';
import type {
  DocumentRecord,
  HighlightWithExplanations,
  ReadingTheme,
} from '../../shared/types.ts';
import { usePassageCompanion } from '../hooks/usePassageCompanion.ts';
import { computeHighlightOverlays } from '../lib/highlight-overlay.ts';
import { extractSelectionEvent } from '../lib/selection.ts';
import { ExplanationDrawer, type CompanionTab } from './ExplanationDrawer.tsx';
import { ExportMenu } from './ExportMenu.tsx';
import { ReadingProgressHairline } from './ReadingProgressHairline.tsx';
import { SelectionPopover } from './SelectionPopover.tsx';

interface EpubReaderProps {
  document: DocumentRecord;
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
  onProgressChange: (sectionIndex: number) => void;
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
    // ignore
  }
  return 18;
}

function buildChapterStyles(theme: ReadingTheme, fontSize: number): string {
  const palette =
    theme === 'dark'
      ? { bg: '#141412', ink: '#EAE5D8', muted: '#969184', accent: '#F5D93B' }
      : theme === 'sepia'
        ? { bg: '#F3EBDA', ink: '#382C1D', muted: '#6E5E48', accent: '#F5D62F' }
        : { bg: '#F7F3EA', ink: '#1C1B18', muted: '#625E55', accent: '#FAE125' };

  return `
    html {
      min-height: 100% !important;
      background-color: ${palette.bg} !important;
      color-scheme: ${theme === 'dark' ? 'dark' : 'light'} !important;
    }
    html, body {
      background-color: ${palette.bg} !important;
      color: ${palette.ink} !important;
      font-family: "Newsreader Variable", "Iowan Old Style", "Palatino Linotype", Georgia, serif !important;
      font-size: ${fontSize}px !important;
      line-height: 1.68 !important;
      text-align: left !important;
      -webkit-font-smoothing: antialiased !important;
    }
    body {
      max-width: 68ch !important;
      margin: 0 auto !important;
      padding: 2.25rem 1.5rem 4rem !important;
      box-sizing: border-box !important;
    }
    h1, h2, h3, h4, h5, h6 {
      line-height: 1.24 !important;
      letter-spacing: -0.015em !important;
      color: ${palette.ink} !important;
    }
    p { margin-bottom: 1.1em !important; }
    blockquote {
      border-left: 3px solid ${palette.accent} !important;
      padding-left: 1em !important;
      color: ${palette.muted} !important;
      font-style: italic !important;
    }
    a { color: inherit !important; text-decoration-color: ${palette.accent} !important; }
    ::selection { background: rgba(250, 225, 37, 0.55) !important; color: #1C1B18 !important; }
    [data-understandme-band="1"] {
      position: absolute;
      border-radius: 2px;
      background: rgba(250, 225, 37, 0.28);
      pointer-events: none;
    }
    [data-understandme-band="active"] {
      position: absolute;
      border-radius: 2px;
      background: rgba(250, 225, 37, 0.48);
      pointer-events: none;
    }
  `;
}

function getIframeRect(chapterDoc: Document): { left: number; top: number } {
  const frameEl = chapterDoc.defaultView?.frameElement;
  if (!frameEl) return { left: 0, top: 0 };
  const rect = frameEl.getBoundingClientRect();
  return { left: rect.left, top: rect.top };
}

function renderChapterHighlights(
  chapterDoc: Document,
  sectionIndex: number,
  highlights: HighlightWithExplanations[],
  activeHighlightId: string | null,
): void {
  if (!chapterDoc.body) return;
  let host = chapterDoc.getElementById('understandme-highlight-layer');
  if (!host) {
    host = chapterDoc.createElement('div');
    host.id = 'understandme-highlight-layer';
    host.setAttribute('aria-hidden', 'true');
    Object.assign(host.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      right: '0',
      bottom: '0',
      pointerEvents: 'none',
      zIndex: '0',
    });
    chapterDoc.body.style.position = 'relative';
    chapterDoc.body.appendChild(host);
  }

  host.innerHTML = '';
  const matching = highlights.filter((h) => h.section === sectionIndex);
  if (matching.length === 0) return;

  const items = computeHighlightOverlays(chapterDoc.body, host, matching);
  for (const item of items) {
    const isActive = item.highlightId === activeHighlightId;
    for (const rect of item.rects) {
      const band = chapterDoc.createElement('span');
      band.setAttribute('data-understandme-band', isActive ? 'active' : '1');
      band.setAttribute('data-highlight-id', item.highlightId);
      band.style.top = `${rect.top}px`;
      band.style.left = `${rect.left}px`;
      band.style.width = `${rect.width}px`;
      band.style.height = `${rect.height}px`;
      host.appendChild(band);
    }
  }
}

export function EpubReader({
  document: doc,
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
}: EpubReaderProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<FoliateViewElement | null>(null);
  const loadedDocsRef = useRef<Map<number, Document>>(new Map());
  const observersRef = useRef<Map<number, ResizeObserver>>(new Map());
  const chapterCleanupsRef = useRef<Map<number, () => void>>(new Map());
  const activeDocRef = useRef<Document | null>(null);
  const onOpenShortcutsRef = useRef(onOpenShortcuts);
  onOpenShortcutsRef.current = onOpenShortcuts;
  const onOpenSearchRef = useRef(onOpenSearch);
  onOpenSearchRef.current = onOpenSearch;
  const sectionCount = doc.pageCount ?? Math.max(1, doc.toc.length);

  const [fontSize, setFontSize] = useState<number>(loadFontSize);
  const [showSidebar, setShowSidebar] = useState(doc.toc.length > 0);
  const [sidebarTab, setSidebarTab] = useState<'toc' | 'highlights'>(
    doc.toc.length > 0 ? 'toc' : 'highlights',
  );
  const [sectionIndex, setSectionIndex] = useState<number>(Math.max(0, doc.progressSection));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const goToSection = useCallback(
    (targetIndex: number) => {
      const clamped = Math.max(0, Math.min(targetIndex, Math.max(0, sectionCount - 1)));
      setSectionIndex(clamped);
      onProgressChange(clamped);
      const view = viewRef.current;
      if (view) {
        void view.goTo(clamped);
      }
    },
    [sectionCount, onProgressChange],
  );

  const companion = usePassageCompanion({
    documentId: doc.id,
    initialHighlightId,
    onConsumeInitialHighlight,
    initialTab,
    onConsumeInitialTab,
    onNavigateToHighlightSection: (sec) => {
      if (sec !== sectionIndex) {
        goToSection(sec);
      }
    },
  });

  // Keep latest callbacks/values accessible to iframe listeners & mount effect
  // without tearing down <foliate-view> whenever progress updates.
  const companionRef = useRef(companion);
  companionRef.current = companion;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const initialSectionRef = useRef(doc.progressSection);
  const sectionCountRef = useRef(sectionCount);
  sectionCountRef.current = sectionCount;
  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;

  useEffect(() => {
    try {
      localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(fontSize));
    } catch {
      // ignore
    }
  }, [fontSize]);

  // Apply styles & repaint overlays whenever layout, theme, font size, or drawer state changes
  const syncStylesAndHighlights = useCallback(() => {
    const view = viewRef.current;
    if (view?.renderer?.setStyles) {
      view.renderer.setStyles(buildChapterStyles(theme, fontSize));
    }
    const repaint = () => {
      for (const [idx, chapterDoc] of loadedDocsRef.current.entries()) {
        renderChapterHighlights(
          chapterDoc,
          idx,
          companion.highlights,
          companion.drawerOpen ? companion.activeContext?.highlightId ?? null : null,
        );
      }
    };
    repaint();
    const raf = window.requestAnimationFrame(repaint);
    // Extra settled repaint after drawer entrance animation completes
    const timer = window.setTimeout(repaint, 240);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [
    theme,
    fontSize,
    showSidebar,
    companion.highlights,
    companion.drawerOpen,
    companion.drawerWidth,
    companion.activeContext?.highlightId,
  ]);

  useEffect(() => {
    return syncStylesAndHighlights();
  }, [syncStylesAndHighlights]);

  // Mount foliate-js view inside StrictMode-safe lifecycle boundary
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let disposed = false;
    let mountedView: FoliateViewElement | null = null;
    let onLoadHandler: ((evt: Event) => void) | null = null;
    let onRelocateHandler: ((evt: Event) => void) | null = null;
    let onUnloadHandler: ((evt: Event) => void) | null = null;

    const cleanupChapter = (index: number) => {
      const observer = observersRef.current.get(index);
      if (observer) {
        observer.disconnect();
        observersRef.current.delete(index);
      }
      const cleanup = chapterCleanupsRef.current.get(index);
      if (cleanup) {
        cleanup();
        chapterCleanupsRef.current.delete(index);
      }
      loadedDocsRef.current.delete(index);
    };

    const pruneDetachedDocs = () => {
      for (const [idx, chapterDoc] of Array.from(loadedDocsRef.current.entries())) {
        if (chapterDoc.defaultView?.frameElement?.isConnected === false || !chapterDoc.defaultView) {
          cleanupChapter(idx);
          if (activeDocRef.current === chapterDoc) {
            activeDocRef.current = null;
          }
        }
      }
    };

    loadedDocsRef.current.clear();
    observersRef.current.clear();
    chapterCleanupsRef.current.clear();
    activeDocRef.current = null;
    setLoading(true);
    setError(null);

    const mount = async () => {
      try {
        await import('foliate-js/view.js');
        const res = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/file`);
        if (!res.ok) {
          throw new Error(`Failed to load EPUB (HTTP ${res.status})`);
        }
        const blob = await res.blob();
        if (disposed) return;

        const file = new File([blob], `${doc.id}.epub`, { type: 'application/epub+zip' });
        const view = document.createElement('foliate-view') as FoliateViewElement;
        view.style.display = 'block';
        view.style.width = '100%';
        view.style.height = '100%';

        const onLoad = (evt: Event) => {
          const detail = (evt as CustomEvent<{ doc: Document; index: number }>).detail;
          if (!detail?.doc?.body) return;
          const { doc: chapterDoc, index } = detail;

          pruneDetachedDocs();
          cleanupChapter(index);

          loadedDocsRef.current.set(index, chapterDoc);
          activeDocRef.current = chapterDoc;

          // Attach iframe selection listener translating client rects to outer viewport coordinates.
          const handleSelection = () => {
            const sel = chapterDoc.getSelection();
            const extracted = extractSelectionEvent(chapterDoc.body, sel, index);
            if (!extracted) {
              companionRef.current.setPopoverSelection(null);
              return;
            }
            const offset = getIframeRect(chapterDoc);
            companionRef.current.setPopoverSelection({
              ...extracted,
              viewportRect: {
                top: extracted.viewportRect.top + offset.top,
                bottom: extracted.viewportRect.bottom + offset.top,
                left: extracted.viewportRect.left + offset.left,
                right: extracted.viewportRect.right + offset.left,
                width: extracted.viewportRect.width,
                height: extracted.viewportRect.height,
              },
            });
          };

          const handleChapterClick = (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest('a, button, input, summary, select, textarea, [role="button"]')) {
              return;
            }
            const sel = chapterDoc.getSelection();
            if (sel && !sel.isCollapsed) return;
            const host = chapterDoc.getElementById('understandme-highlight-layer');
            if (!host) return;
            const bands = host.querySelectorAll<HTMLElement>('[data-highlight-id]');
            for (const band of bands) {
              const r = band.getBoundingClientRect();
              if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
                const hid = band.getAttribute('data-highlight-id');
                const found = companionRef.current.highlights.find((h) => h.id === hid);
                if (found) {
                  companionRef.current.openSavedHighlight(found);
                  return;
                }
              }
            }
          };

          const handleChapterKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
              e.preventDefault();
              onOpenSearchRef.current?.();
              return;
            }
            const target = e.target as HTMLElement | null;
            if (
              target &&
              (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
            ) {
              return;
            }
            if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
              e.preventDefault();
              onOpenShortcutsRef.current?.();
            }
          };

          const scheduleRepaint = () => {
            chapterDoc.defaultView?.requestAnimationFrame(() => {
              renderChapterHighlights(
                chapterDoc,
                index,
                companionRef.current.highlights,
                companionRef.current.drawerOpen
                  ? companionRef.current.activeContext?.highlightId ?? null
                  : null,
              );
            });
          };

          const chapterWindow = chapterDoc.defaultView;
          chapterDoc.addEventListener('mouseup', handleSelection);
          chapterDoc.addEventListener('touchend', handleSelection);
          chapterDoc.addEventListener('keyup', handleSelection);
          chapterDoc.addEventListener('click', handleChapterClick);
          chapterDoc.addEventListener('keydown', handleChapterKeyDown);
          chapterWindow?.addEventListener('resize', scheduleRepaint);

          chapterCleanupsRef.current.set(index, () => {
            chapterDoc.removeEventListener('mouseup', handleSelection);
            chapterDoc.removeEventListener('touchend', handleSelection);
            chapterDoc.removeEventListener('keyup', handleSelection);
            chapterDoc.removeEventListener('click', handleChapterClick);
            chapterDoc.removeEventListener('keydown', handleChapterKeyDown);
            chapterWindow?.removeEventListener('resize', scheduleRepaint);
          });

          // Fix M4 Bug 1: keep highlight bands locked on chapter reflow when drawer opens/resizes.
          if (typeof ResizeObserver !== 'undefined') {
            const chapterObserver = new ResizeObserver(() => {
              scheduleRepaint();
            });
            chapterObserver.observe(chapterDoc.body);
            observersRef.current.set(index, chapterObserver);
          }

          scheduleRepaint();
        };

        const onUnload = (evt: Event) => {
          const detail = (evt as CustomEvent<{ index?: number }>).detail;
          if (typeof detail?.index === 'number') {
            cleanupChapter(detail.index);
          } else {
            pruneDetachedDocs();
          }
        };

        const onRelocate = (evt: Event) => {
          pruneDetachedDocs();
          const detail = (evt as CustomEvent<{ index?: number }>).detail;
          if (typeof detail?.index === 'number' && Number.isInteger(detail.index)) {
            setSectionIndex(detail.index);
            onProgressChangeRef.current(detail.index);
          }
        };

        onLoadHandler = onLoad;
        onRelocateHandler = onRelocate;
        onUnloadHandler = onUnload;
        view.addEventListener('load', onLoad);
        view.addEventListener('relocate', onRelocate);
        view.addEventListener('unload', onUnload);

        container.innerHTML = '';
        container.appendChild(view);
        mountedView = view;
        viewRef.current = view;

        await view.open(file);
        if (disposed) {
          view.close();
          view.remove();
          return;
        }

        view.renderer?.setAttribute('flow', 'scrolled');
        view.renderer?.setStyles?.(buildChapterStyles(themeRef.current, fontSizeRef.current));

        const startIdx = Math.max(
          0,
          Math.min(initialSectionRef.current, Math.max(0, sectionCountRef.current - 1)),
        );
        await view.init({ lastLocation: startIdx });
        setLoading(false);
      } catch (err) {
        if (disposed) return;
        setError(err instanceof Error ? err.message : 'Failed to open EPUB document.');
        setLoading(false);
      }
    };

    void mount();

    return () => {
      disposed = true;
      for (const observer of observersRef.current.values()) {
        observer.disconnect();
      }
      observersRef.current.clear();
      for (const cleanup of chapterCleanupsRef.current.values()) {
        cleanup();
      }
      chapterCleanupsRef.current.clear();
      loadedDocsRef.current.clear();
      activeDocRef.current = null;
      if (mountedView) {
        if (onLoadHandler) mountedView.removeEventListener('load', onLoadHandler);
        if (onRelocateHandler) mountedView.removeEventListener('relocate', onRelocateHandler);
        if (onUnloadHandler) mountedView.removeEventListener('unload', onUnloadHandler);
        try {
          mountedView.close();
        } catch {
          // ignore close errors during StrictMode teardown
        }
        mountedView.remove();
      }
      if (viewRef.current === mountedView) {
        viewRef.current = null;
      }
    };
  }, [doc.id]);

  // Deep-link jump to requested EPUB spine chapter (e.g. from Ctrl+K search)
  useEffect(() => {
    if (initialSection == null || loading) return;
    goToSection(initialSection);
    onConsumeInitialSection?.();
  }, [initialSection, loading, goToSection, onConsumeInitialSection]);

  // Keyboard navigation Left/Right
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToSection(sectionIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToSection(sectionIndex + 1);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [sectionIndex, goToSection]);

  const clearAllSelections = () => {
    window.getSelection()?.removeAllRanges();
    activeDocRef.current?.getSelection()?.removeAllRanges();
  };

  const progressRatio = sectionCount > 0 ? (sectionIndex + 1) / sectionCount : 0;

  return (
    <div data-reader-theme={theme} className="reader-shell flex h-screen flex-col transition-colors duration-200">
      <ReadingProgressHairline ratio={progressRatio} />

      <header className="reader-header sticky top-0 z-30 shrink-0 border-b backdrop-blur-md">
        <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-5">
          {/* Left: Back + Title */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => {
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
                EPUB
                {companion.highlights.length > 0 && (
                  <span className="hidden sm:inline">
                    {` · ${companion.highlights.length} ${companion.highlights.length === 1 ? 'note' : 'notes'}`}
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Right: Quiet grouped controls */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            {(doc.toc.length > 0 || companion.highlights.length > 0) && (
              <button
                type="button"
                onClick={() => setShowSidebar((prev) => !prev)}
                aria-label="Toggle contents and highlights"
                title="Contents & notes"
                aria-pressed={showSidebar}
                className="reader-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg"
              >
                <List className="h-4 w-4" />
              </button>
            )}

            <div className="flex items-center rounded-lg bg-[var(--reader-subtle)]/70 p-0.5 text-xs">
              <button
                type="button"
                disabled={sectionIndex <= 0}
                aria-label="Previous chapter"
                onClick={() => goToSection(sectionIndex - 1)}
                className="reader-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-30"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1.5 font-mono text-[10.5px] text-[var(--reader-muted)]">
                {sectionIndex + 1} / {sectionCount}
              </span>
              <button
                type="button"
                disabled={sectionIndex >= sectionCount - 1}
                aria-label="Next chapter"
                onClick={() => goToSection(sectionIndex + 1)}
                className="reader-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-30"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div
              className="hidden items-center rounded-lg bg-[var(--reader-subtle)]/70 p-0.5 sm:flex"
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
              className="hidden items-center gap-0.5 rounded-lg bg-[var(--reader-subtle)]/70 p-0.5 sm:flex"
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

      <div className="flex min-h-0 flex-1">
        {showSidebar && (doc.toc.length > 0 || companion.highlights.length > 0) && (
          <aside
            aria-label="Contents and highlights"
            className="hidden w-60 shrink-0 border-r border-[var(--reader-border)]/70 lg:block"
          >
            <div className="flex h-full flex-col p-3.5">
              <div className="mb-3.5 grid grid-cols-2 gap-0.5 rounded-lg bg-[var(--reader-subtle)]/80 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSidebarTab('toc')}
                  className={`rounded-md py-1 font-medium ${
                    sidebarTab === 'toc'
                      ? 'bg-[var(--reader-surface)] text-[var(--reader-ink)] shadow-2xs'
                      : 'reader-muted hover:text-[var(--reader-ink)]'
                  }`}
                >
                  Contents
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab('highlights')}
                  className={`rounded-md py-1 font-medium ${
                    sidebarTab === 'highlights'
                      ? 'bg-[var(--reader-surface)] text-[var(--reader-ink)] shadow-2xs'
                      : 'reader-muted hover:text-[var(--reader-ink)]'
                  }`}
                >
                  Notes ({companion.highlights.length})
                </button>
              </div>
              <div className="flex-1 overflow-y-auto pr-1">
                {sidebarTab === 'toc' ? (
                  doc.toc.length > 0 ? (
                    <nav className="space-y-0.5">
                      {doc.toc.map((entry, idx) => {
                        const isActive = sectionIndex === entry.section;
                        return (
                          <button
                            key={`${entry.section}-${idx}`}
                            type="button"
                            onClick={() => goToSection(entry.section)}
                            style={{ paddingLeft: `${Math.max(0, entry.level - 1) * 10 + 10}px` }}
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
                  ) : (
                    <p className="reader-muted px-2 py-4 text-xs">No table of contents available.</p>
                  )
                ) : companion.highlights.length > 0 ? (
                  <div className="space-y-2">
                    {companion.highlights.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => companion.openSavedHighlight(h)}
                        className="block w-full rounded-lg border-l-2 border-[var(--brand-accent)] bg-[var(--reader-subtle)]/50 px-3 py-2.5 text-left text-xs hover:bg-[var(--reader-subtle)]"
                      >
                        <p className="line-clamp-2 font-serif leading-snug">{h.exact}</p>
                        <p className="reader-muted mt-1 font-mono text-[9.5px]">
                          Chapter {h.section + 1}
                        </p>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="reader-muted px-2 py-4 text-xs">No highlights yet.</p>
                )}
              </div>
            </div>
          </aside>
        )}

        <main className="relative min-h-0 min-w-0 flex-1 bg-[var(--reader-bg)]">
          {loading && (
            <div className="reader-muted absolute inset-0 z-10 flex items-center justify-center text-sm">
              Loading EPUB…
            </div>
          )}
          {error && (
            <div className="mx-auto mt-10 max-w-lg rounded-xl border border-red-300/70 bg-red-50 px-5 py-4 text-sm text-red-900">
              {error}
            </div>
          )}
          <div ref={hostRef} className="h-full w-full bg-[var(--reader-bg)]" />
        </main>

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
        onAction={(action) => companion.triggerActionFromPopover(action, clearAllSelections)}
        onDismiss={() => {
          companion.setPopoverSelection(null);
          clearAllSelections();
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
