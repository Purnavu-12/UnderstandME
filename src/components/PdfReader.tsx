import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  List,
  Moon,
  Sun,
} from 'lucide-react';
import {
  CONTEXT_WINDOW_CHARS,
  type DocumentRecord,
  type ReadingTheme,
  type SelectionEvent,
} from '../../shared/types.ts';
import { usePassageCompanion } from '../hooks/usePassageCompanion.ts';
import {
  computeHighlightOverlays,
  type HighlightOverlayItem,
} from '../lib/highlight-overlay.ts';
import { pdfjsLib } from '../lib/pdf-worker.ts';
import { extractSelectionEvent } from '../lib/selection.ts';
import { ExplanationDrawer } from './ExplanationDrawer.tsx';
import { SelectionPopover } from './SelectionPopover.tsx';

interface PdfReaderProps {
  document: DocumentRecord;
  aiConfigured: boolean;
  onBack: () => void;
  onProgressChange: (pageNumber: number) => void;
}

type ZoomMode = 'fit' | 0.75 | 1 | 1.25 | 1.5 | 2;

const ZOOM_PRESETS: Array<{ value: ZoomMode; label: string }> = [
  { value: 'fit', label: 'Fit width' },
  { value: 0.75, label: '75%' },
  { value: 1, label: '100%' },
  { value: 1.25, label: '125%' },
  { value: 1.5, label: '150%' },
  { value: 2, label: '200%' },
];

const THEME_STORAGE_KEY = 'understandme.theme';
const ZOOM_STORAGE_KEY = 'understandme.pdfZoom';

function loadTheme(): ReadingTheme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'sepia' || saved === 'dark') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'light';
}

function loadZoom(): ZoomMode {
  try {
    const saved = localStorage.getItem(ZOOM_STORAGE_KEY);
    if (saved === 'fit') return 'fit';
    const num = Number(saved);
    if ([0.75, 1, 1.25, 1.5, 2].includes(num)) {
      return num as ZoomMode;
    }
  } catch {
    // ignore
  }
  return 1;
}

async function extractPagePlainText(pdf: PDFDocumentProxy, pageNum: number): Promise<string> {
  if (pageNum < 1 || pageNum > pdf.numPages) return '';
  const page = await pdf.getPage(pageNum);
  try {
    const tc = await page.getTextContent();
    return tc.items
      .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  } finally {
    page.cleanup();
  }
}

export function PdfReader({
  document: doc,
  aiConfigured,
  onBack,
  onProgressChange,
}: PdfReaderProps) {
  const viewportHostRef = useRef<HTMLDivElement>(null);
  const pageStageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const renderTaskRef = useRef<RenderTask | null>(null);
  const renderInFlightRef = useRef<Promise<void>>(Promise.resolve());
  const textLayerInstanceRef = useRef<{ cancel: () => void } | null>(null);

  const [theme, setTheme] = useState<ReadingTheme>(loadTheme);
  const [zoom, setZoom] = useState<ZoomMode>(loadZoom);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement>(null);
  const [showSidebar, setShowSidebar] = useState(doc.toc.length > 0);
  const [sidebarTab, setSidebarTab] = useState<'toc' | 'highlights'>(
    doc.toc.length > 0 ? 'toc' : 'highlights',
  );

  const [pdfLoading, setPdfLoading] = useState(true);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState<number>(doc.pageCount ?? 1);
  const [pageNumber, setPageNumber] = useState<number>(() => {
    const initial = doc.progressSection >= 1 ? doc.progressSection : 1;
    return doc.pageCount ? Math.min(initial, doc.pageCount) : initial;
  });
  const [pageInput, setPageInput] = useState<string>(String(pageNumber));
  const [pageRenderVersion, setPageRenderVersion] = useState(0);
  const [hostWidth, setHostWidth] = useState(0);
  const [overlays, setOverlays] = useState<HighlightOverlayItem[]>([]);

  const effectiveFitWidth = zoom === 'fit' ? hostWidth : 0;

  const goToPage = useCallback(
    (target: number) => {
      const clamped = Math.min(Math.max(1, target), Math.max(1, numPages));
      setPageNumber(clamped);
      window.getSelection()?.removeAllRanges();
      onProgressChange(clamped);
    },
    [numPages, onProgressChange],
  );

  const buildEnrichedContext = useCallback(
    async (baseSelection: SelectionEvent): Promise<string> => {
      const pdf = pdfDocRef.current;
      if (!pdf) return baseSelection.surroundingContext;

      const getCachedOrExtract = async (p: number) => {
        if (p < 1 || p > pdf.numPages) return '';
        const existing = pageTextCacheRef.current.get(p);
        if (existing !== undefined) return existing;
        const text = await extractPagePlainText(pdf, p);
        pageTextCacheRef.current.set(p, text);
        return text;
      };

      const [prevText, nextText] = await Promise.all([
        getCachedOrExtract(pageNumber - 1),
        getCachedOrExtract(pageNumber + 1),
      ]);

      const tail = prevText.slice(-Math.floor(CONTEXT_WINDOW_CHARS / 2));
      const head = nextText.slice(0, Math.floor(CONTEXT_WINDOW_CHARS / 2));
      const combined = [tail, baseSelection.surroundingContext, head].filter(Boolean).join('\n\n');
      const maxLen = CONTEXT_WINDOW_CHARS * 2 + baseSelection.selectionText.length;
      if (combined.length <= maxLen) return combined;

      const idx = combined.indexOf(baseSelection.selectionText);
      if (idx === -1) return combined.slice(0, maxLen);
      const start = Math.max(0, idx - CONTEXT_WINDOW_CHARS);
      const end = Math.min(
        combined.length,
        idx + baseSelection.selectionText.length + CONTEXT_WINDOW_CHARS,
      );
      return combined.slice(start, end);
    },
    [pageNumber],
  );

  const companion = usePassageCompanion({
    documentId: doc.id,
    enrichContext: buildEnrichedContext,
    onNavigateToHighlightSection: (sec) => {
      if (sec !== pageNumber && sec >= 1 && sec <= numPages) {
        goToPage(sec);
      }
    },
  });

  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(ZOOM_STORAGE_KEY, String(zoom));
    } catch {
      // ignore
    }
  }, [zoom]);

  useEffect(() => {
    setPageInput(String(pageNumber));
  }, [pageNumber]);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (zoomMenuRef.current && !zoomMenuRef.current.contains(e.target as Node)) {
        setZoomMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomMenuOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [zoomMenuOpen]);

  useEffect(() => {
    const el = viewportHostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setHostWidth(Math.floor(entry.contentRect.width));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setPdfLoading(true);
    setPdfError(null);
    pageTextCacheRef.current.clear();

    const initialPage = doc.progressSection >= 1 ? doc.progressSection : 1;
    setPageNumber(doc.pageCount ? Math.min(initialPage, doc.pageCount) : initialPage);
    setShowSidebar(doc.toc.length > 0);
    setSidebarTab(doc.toc.length > 0 ? 'toc' : 'highlights');

    const loadingTask = pdfjsLib.getDocument({
      url: `/api/documents/${encodeURIComponent(doc.id)}/file`,
    });

    let cancelled = false;
    loadingTask.promise
      .then((pdf) => {
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        pdfDocRef.current = pdf;
        setNumPages(pdf.numPages);
        setPageNumber((prev) => Math.min(Math.max(1, prev), pdf.numPages));
        setPdfLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPdfError(err instanceof Error ? err.message : 'Failed to load PDF document.');
        setPdfLoading(false);
      });

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
      textLayerInstanceRef.current?.cancel();
      pdfDocRef.current = null;
      void loadingTask.destroy();
    };
  }, [doc.id, doc.pageCount, doc.toc.length]);

  useEffect(() => {
    const pdf = pdfDocRef.current;
    const canvas = canvasRef.current;
    const textLayerEl = textLayerRef.current;
    const stageEl = pageStageRef.current;
    if (!pdf || !canvas || !textLayerEl || !stageEl || pdfLoading) return;

    let cancelled = false;

    const renderPage = async () => {
      renderTaskRef.current?.cancel();
      renderTaskRef.current = null;
      textLayerInstanceRef.current?.cancel();
      textLayerInstanceRef.current = null;
      await renderInFlightRef.current.catch(() => {});
      if (cancelled) return;

      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) {
          page.cleanup();
          return;
        }

        const baseViewport = page.getViewport({ scale: 1 });
        let scale: number = typeof zoom === 'number' ? zoom : 1;
        if (zoom === 'fit') {
          const availableWidth = Math.max(
            280,
            (effectiveFitWidth || viewportHostRef.current?.clientWidth || 720) - 24,
          );
          scale = Math.min(2, Math.max(0.5, availableWidth / baseViewport.width));
        }

        const cssViewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({ scale: scale * dpr });

        const textContent = await page.getTextContent();
        if (cancelled) {
          page.cleanup();
          return;
        }

        canvas.width = Math.floor(renderViewport.width);
        canvas.height = Math.floor(renderViewport.height);
        canvas.style.width = `${cssViewport.width}px`;
        canvas.style.height = `${cssViewport.height}px`;
        canvas.getContext('2d')?.setTransform(1, 0, 0, 1, 0, 0);

        stageEl.style.width = `${cssViewport.width}px`;
        stageEl.style.height = `${cssViewport.height}px`;
        stageEl.style.setProperty('--scale-factor', String(scale));
        stageEl.style.setProperty('--total-scale-factor', String(scale));

        textLayerEl.innerHTML = '';
        textLayerEl.style.width = `${cssViewport.width}px`;
        textLayerEl.style.height = `${cssViewport.height}px`;
        textLayerEl.style.setProperty('--scale-factor', String(scale));
        textLayerEl.style.setProperty('--total-scale-factor', String(scale));

        const pagePlain = textContent.items
          .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        pageTextCacheRef.current.set(pageNumber, pagePlain);

        const renderTask = page.render({ canvas, viewport: renderViewport });
        renderTaskRef.current = renderTask;
        const safeCanvasPromise = renderTask.promise.catch((err: unknown) => {
          if (err instanceof Error && err.name === 'RenderingCancelledException') return;
          throw err;
        });

        const textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerEl,
          viewport: cssViewport,
        });
        textLayerInstanceRef.current = textLayer;
        const safeTextPromise = textLayer.render().catch((err: unknown) => {
          if (
            err instanceof Error &&
            (err.name === 'AbortException' || err.name === 'RenderingCancelledException')
          ) {
            return;
          }
          throw err;
        });

        const combined = Promise.all([safeCanvasPromise, safeTextPromise]).then(() => {});
        renderInFlightRef.current = combined.catch(() => {});
        await combined;
        page.cleanup();

        if (!cancelled) {
          setPageRenderVersion((v) => v + 1);
        }
      } catch (err) {
        if (cancelled) return;
        if (
          err instanceof Error &&
          (err.name === 'RenderingCancelledException' || err.name === 'AbortException')
        ) {
          return;
        }
        console.error('PDF page render error:', err);
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
      textLayerInstanceRef.current?.cancel();
    };
  }, [pageNumber, zoom, effectiveFitWidth, pdfLoading]);

  const pageHighlights = companion.highlights.filter((h) => h.section === pageNumber);

  const recomputeOverlays = useCallback(() => {
    if (!textLayerRef.current || !pageStageRef.current) {
      setOverlays([]);
      return;
    }
    const matching = companion.highlights.filter((h) => h.section === pageNumber);
    setOverlays(computeHighlightOverlays(textLayerRef.current, pageStageRef.current, matching));
  }, [companion.highlights, pageNumber]);

  useLayoutEffect(() => {
    recomputeOverlays();
  }, [
    recomputeOverlays,
    pageRenderVersion,
    companion.drawerOpen,
    companion.drawerWidth,
    showSidebar,
    zoom,
  ]);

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
        goToPage(pageNumber - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToPage(pageNumber + 1);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [pageNumber, goToPage]);

  const handleSelectionComplete = useCallback(() => {
    if (!textLayerRef.current) return;
    const extracted = extractSelectionEvent(
      textLayerRef.current,
      window.getSelection(),
      pageNumber,
    );
    companion.setPopoverSelection(extracted);
  }, [pageNumber, companion]);

  const handleStageClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      if (!pageStageRef.current || overlays.length === 0) return;

      const hostRect = pageStageRef.current.getBoundingClientRect();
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

  const handlePageJumpSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number(pageInput);
    if (Number.isFinite(parsed)) {
      goToPage(Math.trunc(parsed));
    } else {
      setPageInput(String(pageNumber));
    }
  };

  return (
    <div data-reader-theme={theme} className="reader-shell flex min-h-screen flex-col transition-colors duration-200">
      <header className="reader-header sticky top-0 z-30 border-b backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => {
                companion.abortAll();
                onBack();
              }}
              className="reader-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Library</span>
            </button>
            <div className="min-w-0">
              <p className="truncate font-serif text-sm font-semibold leading-tight sm:text-base">
                {doc.title}
              </p>
              <p className="reader-muted text-[11px] uppercase tracking-wider">
                PDF
                {companion.highlights.length > 0 && (
                  <span className="hidden sm:inline">
                    {` · ${companion.highlights.length} highlight${companion.highlights.length === 1 ? '' : 's'}`}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {(doc.toc.length > 0 || companion.highlights.length > 0) && (
              <button
                type="button"
                onClick={() => setShowSidebar((prev) => !prev)}
                aria-label="Toggle contents and highlights"
                aria-pressed={showSidebar}
                className="reader-btn inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors"
              >
                <List className="h-3.5 w-3.5" />
              </button>
            )}

            <div className="reader-btn-group flex items-center rounded-lg border p-0.5 text-xs">
              <button
                type="button"
                disabled={pageNumber <= 1}
                aria-label="Previous page"
                onClick={() => goToPage(pageNumber - 1)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-black/10 disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <form onSubmit={handlePageJumpSubmit} className="flex items-center gap-1 px-1">
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Current page number"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={handlePageJumpSubmit}
                  className="w-8 rounded bg-transparent text-center font-mono text-xs focus:bg-black/5 focus:outline-none"
                />
                <span className="reader-muted font-mono text-[11px]">/ {numPages}</span>
              </form>
              <button
                type="button"
                disabled={pageNumber >= numPages}
                aria-label="Next page"
                onClick={() => goToPage(pageNumber + 1)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-black/10 disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Crisp single-line zoom menu (avoids native Chromium select caret wrap) */}
            <div ref={zoomMenuRef} className="relative hidden sm:block">
              <button
                type="button"
                aria-label="Zoom level"
                aria-haspopup="menu"
                aria-expanded={zoomMenuOpen}
                onClick={() => setZoomMenuOpen((prev) => !prev)}
                className="reader-btn inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors"
              >
                <span>{ZOOM_PRESETS.find((p) => p.value === zoom)?.label ?? '100%'}</span>
                <ChevronDown className="h-3.5 w-3.5 opacity-65" />
              </button>
              {zoomMenuOpen && (
                <div
                  role="menu"
                  aria-label="Zoom options"
                  className="reader-drawer absolute right-0 top-full z-40 mt-1.5 min-w-[120px] overflow-hidden rounded-lg border p-1 shadow-lg"
                >
                  {ZOOM_PRESETS.map((preset) => (
                    <button
                      key={String(preset.value)}
                      type="button"
                      role="menuitemradio"
                      aria-checked={zoom === preset.value}
                      onClick={() => {
                        setZoom(preset.value);
                        setZoomMenuOpen(false);
                      }}
                      className={`block w-full whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                        zoom === preset.value
                          ? 'bg-[var(--color-accent)] font-semibold text-stone-950'
                          : 'hover:bg-black/5'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <a
              href={`/api/documents/${encodeURIComponent(doc.id)}/export.md`}
              aria-label="Export Markdown notes"
              title="Export Markdown study pack"
              className="reader-btn inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
            </a>

            <div
              className="reader-btn-group hidden items-center rounded-lg border p-0.5 sm:flex"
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
        {showSidebar && (doc.toc.length > 0 || companion.highlights.length > 0) && (
          <aside
            aria-label="Contents and highlights"
            className="hidden w-60 shrink-0 border-r border-[var(--reader-border)] lg:block"
          >
            <div className="sticky top-[57px] flex h-[calc(100vh-57px)] flex-col p-3">
              <div className="reader-btn-group mb-3 grid grid-cols-2 rounded-lg border p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSidebarTab('toc')}
                  className={`rounded-md py-1 font-medium ${
                    sidebarTab === 'toc' ? 'bg-[var(--color-accent)] text-stone-950' : 'reader-muted'
                  }`}
                >
                  Contents
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab('highlights')}
                  className={`rounded-md py-1 font-medium ${
                    sidebarTab === 'highlights' ? 'bg-[var(--color-accent)] text-stone-950' : 'reader-muted'
                  }`}
                >
                  Notes ({companion.highlights.length})
                </button>
              </div>
              <div className="flex-1 overflow-y-auto pr-1">
                {sidebarTab === 'toc' ? (
                  doc.toc.length > 0 ? (
                    <nav className="space-y-1">
                      {doc.toc.map((entry, idx) => (
                        <button
                          key={`${entry.section}-${idx}`}
                          type="button"
                          onClick={() => goToPage(entry.section)}
                          style={{ paddingLeft: `${Math.max(0, entry.level - 1) * 10 + 8}px` }}
                          className={`flex w-full items-baseline justify-between gap-2 rounded-md py-1.5 pr-2 text-left text-xs leading-snug ${
                            pageNumber === entry.section
                              ? 'bg-[var(--color-accent)] font-semibold text-stone-950'
                              : 'reader-muted hover:bg-black/5'
                          }`}
                        >
                          <span className="truncate">{entry.title}</span>
                          <span className="shrink-0 font-mono text-[10px] opacity-70">
                            {entry.section}
                          </span>
                        </button>
                      ))}
                    </nav>
                  ) : (
                    <p className="reader-muted px-2 py-4 text-xs">No PDF outline available.</p>
                  )
                ) : companion.highlights.length > 0 ? (
                  <div className="space-y-2">
                    {companion.highlights.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => companion.openSavedHighlight(h)}
                        className="block w-full rounded-lg border border-[var(--reader-border)] p-2.5 text-left text-xs hover:bg-black/5"
                      >
                        <p className="line-clamp-2 font-serif leading-snug">{h.exact}</p>
                        <p className="reader-muted mt-1 font-mono text-[10px]">Page {h.section}</p>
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

        <main ref={viewportHostRef} className="min-w-0 flex-1 overflow-x-auto px-3 py-6 sm:px-6 sm:py-8">
          {doc.needsOcr && (
            <div
              role="status"
              className="mx-auto mb-5 flex max-w-2xl items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <p>
                This PDF looks scanned or image-only. Text selection is limited until OCR is added in Phase 2.
              </p>
            </div>
          )}

          {pdfLoading ? (
            <div className="reader-muted py-16 text-center text-sm">Loading PDF…</div>
          ) : pdfError ? (
            <div className="mx-auto max-w-lg rounded-lg border border-red-300 bg-red-50 px-5 py-4 text-sm text-red-900">
              {pdfError}
            </div>
          ) : (
            <div className="flex justify-center">
              <div
                ref={pageStageRef}
                onClick={handleStageClick}
                className="pdf-page-stage relative overflow-hidden rounded-sm bg-white shadow-md"
              >
                <canvas ref={canvasRef} className="pdf-canvas block" />
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10">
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
                        className={`absolute rounded-[2px] ${
                          companion.activeContext?.highlightId === item.highlightId && companion.drawerOpen
                            ? 'bg-[var(--color-accent)]/45'
                            : 'bg-[var(--color-accent)]/25'
                        }`}
                      />
                    )),
                  )}
                </div>
                <div
                  ref={textLayerRef}
                  onMouseUp={handleSelectionComplete}
                  onTouchEnd={handleSelectionComplete}
                  onKeyUp={handleSelectionComplete}
                  className="textLayer absolute left-0 top-0 z-20"
                />
              </div>
            </div>
          )}

          {!pdfLoading && !pdfError && pageHighlights.length > 0 && (
            <p className="reader-muted mt-4 text-center text-[11px]">
              {pageHighlights.length} saved highlight{pageHighlights.length === 1 ? '' : 's'} on page {pageNumber} ·
              click highlighted text to reopen
            </p>
          )}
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
          onDeleteHighlight={companion.deleteActiveHighlight}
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
