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
  Keyboard,
  List,
  Loader2,
  Moon,
  ScanText,
  Search,
  Sun,
} from 'lucide-react';
import {
  CONTEXT_WINDOW_CHARS,
  type DocumentRecord,
  type OcrPageResponse,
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
import { ExplanationDrawer, type CompanionTab } from './ExplanationDrawer.tsx';
import { ExportMenu } from './ExportMenu.tsx';
import { ReadingProgressHairline } from './ReadingProgressHairline.tsx';
import { SelectionPopover } from './SelectionPopover.tsx';

interface PdfReaderProps {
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
  onProgressChange: (pageNumber: number) => void;
  onOpenShortcuts?: () => void;
  onOpenSearch?: () => void;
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

const ZOOM_STORAGE_KEY = 'understandme.pdfZoom';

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
}: PdfReaderProps) {
  const viewportHostRef = useRef<HTMLDivElement>(null);
  const pageStageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const ocrTextRef = useRef<HTMLDivElement>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  const renderTaskRef = useRef<RenderTask | null>(null);
  const renderInFlightRef = useRef<Promise<void>>(Promise.resolve());
  const textLayerInstanceRef = useRef<{ cancel: () => void } | null>(null);
  const zoomMenuRef = useRef<HTMLDivElement>(null);

  const [zoom, setZoom] = useState<ZoomMode>(loadZoom);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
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
  const [ocrTextByPage, setOcrTextByPage] = useState<Record<number, string>>({});
  const [ocrOpenByPage, setOcrOpenByPage] = useState<Record<number, boolean>>({});
  const [ocrLoadingPage, setOcrLoadingPage] = useState<number | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [currentPageCharCount, setCurrentPageCharCount] = useState<number | null>(null);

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
    initialHighlightId,
    onConsumeInitialHighlight,
    initialTab,
    onConsumeInitialTab,
    enrichContext: buildEnrichedContext,
    onNavigateToHighlightSection: (sec) => {
      if (sec !== pageNumber && sec >= 1 && sec <= numPages) {
        goToPage(sec);
      }
    },
  });

  useEffect(() => {
    try {
      localStorage.setItem(ZOOM_STORAGE_KEY, String(zoom));
    } catch {
      // ignore
    }
  }, [zoom]);

  useEffect(() => {
    setPageInput(String(pageNumber));
    setOcrError(null);
  }, [pageNumber]);

  // Deep-link jump to requested PDF page (e.g. from Ctrl+K search)
  useEffect(() => {
    if (initialSection == null || pdfLoading) return;
    if (initialSection >= 1 && initialSection <= numPages) {
      goToPage(initialSection);
    }
    onConsumeInitialSection?.();
  }, [initialSection, pdfLoading, numPages, goToPage, onConsumeInitialSection]);

  // Load cached OCR text for low-text/scanned pages
  useEffect(() => {
    if (pdfLoading) return;
    const isLowText = doc.needsOcr || (currentPageCharCount !== null && currentPageCharCount < 25);
    if (!isLowText) return;
    if (Object.prototype.hasOwnProperty.call(ocrTextByPage, pageNumber)) return;

    const controller = new AbortController();
    fetch(`/api/documents/${encodeURIComponent(doc.id)}/pages/${pageNumber}/ocr`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as OcrPageResponse;
        if (data.cached && data.text) {
          setOcrTextByPage((prev) => ({ ...prev, [pageNumber]: data.text! }));
        }
      })
      .catch(() => {
        // ignore transient fetch errors
      });
    return () => controller.abort();
  }, [doc.id, doc.needsOcr, pageNumber, pdfLoading, currentPageCharCount, ocrTextByPage]);

  const handleRunOcr = useCallback(async () => {
    const sourceCanvas = canvasRef.current;
    if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) return;

    setOcrLoadingPage(pageNumber);
    setOcrError(null);

    try {
      const MAX_OCR_WIDTH = 1400;
      const scale = sourceCanvas.width > MAX_OCR_WIDTH ? MAX_OCR_WIDTH / sourceCanvas.width : 1;
      const targetWidth = Math.max(1, Math.round(sourceCanvas.width * scale));
      const targetHeight = Math.max(1, Math.round(sourceCanvas.height * scale));

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = targetWidth;
      exportCanvas.height = targetHeight;
      const ctx = exportCanvas.getContext('2d');
      if (!ctx) throw new Error('Unable to prepare image canvas for OCR.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(sourceCanvas, 0, 0, targetWidth, targetHeight);

      const dataUrl = exportCanvas.toDataURL('image/png');
      const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');

      const res = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/pages/${pageNumber}/ocr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: 'image/png',
        }),
      });

      const payload = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || !payload.text) {
        throw new Error(payload.error || `OCR failed (HTTP ${res.status})`);
      }

      setOcrTextByPage((prev) => ({ ...prev, [pageNumber]: payload.text! }));
      setOcrOpenByPage((prev) => ({ ...prev, [pageNumber]: true }));
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : 'Failed to run OCR on this page.');
    } finally {
      setOcrLoadingPage(null);
    }
  }, [doc.id, pageNumber]);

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
    setOcrTextByPage({});
    setOcrOpenByPage({});
    setOcrError(null);
    setCurrentPageCharCount(null);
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
    // Only reload PDF proxy and reset sidebar when opening a different document
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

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
          setCurrentPageCharCount(pagePlain.replace(/\s+/g, '').length);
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

  const handleOcrSelectionComplete = useCallback(() => {
    if (!ocrTextRef.current) return;
    const extracted = extractSelectionEvent(
      ocrTextRef.current,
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

  const progressRatio = numPages > 0 ? pageNumber / numPages : 0;

  return (
    <div data-reader-theme={theme} className="reader-shell flex min-h-screen flex-col transition-colors duration-200">
      <ReadingProgressHairline ratio={progressRatio} />

      <header className="reader-header sticky top-0 z-30 border-b backdrop-blur-md">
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
                PDF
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
                disabled={pageNumber <= 1}
                aria-label="Previous page"
                onClick={() => goToPage(pageNumber - 1)}
                className="reader-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-30"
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
                  className="w-7 rounded bg-transparent text-center font-mono text-[11px] focus:bg-[var(--reader-surface)] focus:outline-none"
                />
                <span className="reader-muted font-mono text-[10.5px]">/ {numPages}</span>
              </form>
              <button
                type="button"
                disabled={pageNumber >= numPages}
                aria-label="Next page"
                onClick={() => goToPage(pageNumber + 1)}
                className="reader-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-30"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Crisp single-line custom zoom dropdown (fixes M4 Bug 2 caret wrap in Chromium) */}
            <div ref={zoomMenuRef} className="relative hidden sm:block">
              <button
                type="button"
                aria-label="Zoom level"
                aria-haspopup="menu"
                aria-expanded={zoomMenuOpen}
                onClick={() => setZoomMenuOpen((prev) => !prev)}
                className="inline-flex h-8 min-w-[116px] shrink-0 items-center justify-between gap-2 whitespace-nowrap rounded-lg bg-[var(--reader-subtle)]/70 px-3 text-xs font-medium text-[var(--reader-ink)] hover:bg-[var(--reader-subtle)]"
              >
                <span>{ZOOM_PRESETS.find((p) => p.value === zoom)?.label ?? '100%'}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-65" />
              </button>
              {zoomMenuOpen && (
                <div
                  role="menu"
                  aria-label="Zoom options"
                  className="editorial-card absolute right-0 top-full z-40 mt-1.5 min-w-[128px] overflow-hidden rounded-xl p-1"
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
                      className={`block w-full whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-xs ${
                        zoom === preset.value
                          ? 'bg-[var(--brand-accent)] font-semibold text-[#1C1B18]'
                          : 'text-[var(--reader-ink)] hover:bg-[var(--reader-subtle)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              )}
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

      <div className="flex flex-1">
        {showSidebar && (doc.toc.length > 0 || companion.highlights.length > 0) && (
          <aside
            aria-label="Contents and highlights"
            className="hidden w-60 shrink-0 border-r border-[var(--reader-border)]/70 lg:block"
          >
            <div className="sticky top-[52px] flex h-[calc(100vh-52px)] flex-col p-3.5">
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
                        const isActive = pageNumber === entry.section;
                        return (
                          <button
                            key={`${entry.section}-${idx}`}
                            type="button"
                            onClick={() => goToPage(entry.section)}
                            style={{ paddingLeft: `${Math.max(0, entry.level - 1) * 10 + 10}px` }}
                            className={`flex w-full items-baseline justify-between gap-2 border-l-2 py-1.5 pr-2 text-left text-xs leading-snug ${
                              isActive
                                ? 'rounded-r-md border-[var(--brand-accent)] bg-[var(--reader-subtle)]/75 font-semibold text-[var(--reader-ink)]'
                                : 'border-transparent reader-muted hover:text-[var(--reader-ink)]'
                            }`}
                          >
                            <span className="truncate">{entry.title}</span>
                            <span className="shrink-0 font-mono text-[10px] opacity-65">
                              {entry.section}
                            </span>
                          </button>
                        );
                      })}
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
                        className="block w-full rounded-lg border-l-2 border-[var(--brand-accent)] bg-[var(--reader-subtle)]/50 px-3 py-2.5 text-left text-xs hover:bg-[var(--reader-subtle)]"
                      >
                        <p className="line-clamp-2 font-serif leading-snug">{h.exact}</p>
                        <p className="reader-muted mt-1 font-mono text-[9.5px]">Page {h.section}</p>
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
          {(doc.needsOcr || (currentPageCharCount !== null && currentPageCharCount < 25)) && !pdfLoading && !pdfError && (() => {
            const cachedOcr = ocrTextByPage[pageNumber];
            const isOcrOpen = Boolean(ocrOpenByPage[pageNumber]);
            const isRunning = ocrLoadingPage === pageNumber;
            return (
              <div
                role="status"
                className="mx-auto mb-5 max-w-2xl rounded-xl border border-amber-300/70 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 dark:border-amber-700/50 dark:bg-amber-950/35 dark:text-amber-100"
              >
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                    <p className="leading-relaxed">
                      {cachedOcr
                        ? `OCR text is cached and searchable for page ${pageNumber}.`
                        : 'This page appears scanned or has minimal selectable text.'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {cachedOcr ? (
                      <button
                        type="button"
                        onClick={() =>
                          setOcrOpenByPage((prev) => ({ ...prev, [pageNumber]: !prev[pageNumber] }))
                        }
                        className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-amber-400/80 bg-white/80 px-2.5 text-[11px] font-semibold text-amber-950 hover:bg-white dark:bg-amber-900/50 dark:text-amber-100"
                      >
                        <ScanText className="h-3.5 w-3.5" />
                        <span>{isOcrOpen ? 'Hide OCR text' : 'Show OCR text'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isRunning || !aiConfigured}
                        title={
                          !aiConfigured
                            ? 'Add GEMINI_API_KEY in .env.local to enable OCR'
                            : 'Transcribe this page with Gemini'
                        }
                        onClick={() => void handleRunOcr()}
                        className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#1C1B18] px-3 text-[11px] font-semibold text-[#F7F3EA] hover:opacity-90 disabled:opacity-50"
                      >
                        {isRunning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ScanText className="h-3.5 w-3.5" />
                        )}
                        <span>{isRunning ? 'Transcribing…' : 'OCR this page'}</span>
                      </button>
                    )}
                  </div>
                </div>
                {ocrError && (
                  <p className="mt-2 rounded-md bg-red-100/80 px-2.5 py-1.5 text-[11px] text-red-900 dark:bg-red-950/60 dark:text-red-200">
                    {ocrError}
                  </p>
                )}
              </div>
            );
          })()}

          {pdfLoading ? (
            <div className="reader-muted py-16 text-center text-sm">Loading PDF…</div>
          ) : pdfError ? (
            <div className="mx-auto max-w-lg rounded-xl border border-red-300/70 bg-red-50 px-5 py-4 text-sm text-red-900">
              {pdfError}
            </div>
          ) : (
            <div className="flex justify-center">
              <div
                ref={pageStageRef}
                onClick={handleStageClick}
                className="pdf-page-stage relative overflow-hidden rounded-sm bg-white shadow-[0_2px_8px_rgba(28,27,24,0.08),0_18px_40px_-18px_rgba(28,27,24,0.22)]"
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
                            ? 'bg-[var(--brand-accent)]/48'
                            : 'bg-[var(--brand-accent)]/26'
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

          {!pdfLoading && !pdfError && ocrTextByPage[pageNumber] && ocrOpenByPage[pageNumber] && (
            <section
              aria-label={`OCR text for page ${pageNumber}`}
              className="editorial-card mx-auto mt-6 max-w-2xl rounded-xl bg-[var(--reader-surface)] p-5 sm:p-6"
            >
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--reader-border)]/70 pb-2.5">
                <div className="flex items-center gap-2">
                  <ScanText className="h-3.5 w-3.5 text-[var(--reader-muted)]" />
                  <h2 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--reader-muted)]">
                    OCR Text · Page {pageNumber}
                  </h2>
                </div>
                <span className="text-[10.5px] text-[var(--reader-muted)]">
                  Select any passage to explain
                </span>
              </div>
              <div
                ref={ocrTextRef}
                onMouseUp={handleOcrSelectionComplete}
                onTouchEnd={handleOcrSelectionComplete}
                onKeyUp={handleOcrSelectionComplete}
                className="whitespace-pre-wrap font-serif text-[16px] leading-[1.7] text-[var(--reader-ink)] selection:bg-[var(--brand-accent)]/60"
              >
                {ocrTextByPage[pageNumber]}
              </div>
            </section>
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
