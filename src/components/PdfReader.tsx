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
  ChevronLeft,
  ChevronRight,
  List,
  Moon,
  Sun,
} from 'lucide-react';
import {
  CONTEXT_WINDOW_CHARS,
  type DocumentRecord,
  type ExplanationAction,
  type ExplanationLevel,
  type ExplanationMessage,
  type ExplanationRecord,
  type HighlightWithExplanations,
  type ImageStyle,
  type ReadingTheme,
  type SelectionEvent,
  type TextLocator,
} from '../../shared/types.ts';
import {
  computeHighlightOverlays,
  type HighlightOverlayItem,
} from '../lib/highlight-overlay.ts';
import { pdfjsLib } from '../lib/pdf-worker.ts';
import { extractSelectionEvent } from '../lib/selection.ts';
import { consumeSseStream } from '../lib/sse.ts';
import { ExplanationDrawer, type DrawerSectionStatus } from './ExplanationDrawer.tsx';
import { SelectionPopover } from './SelectionPopover.tsx';

interface PdfReaderProps {
  document: DocumentRecord;
  aiConfigured: boolean;
  onBack: () => void;
  onProgressChange: (pageNumber: number) => void;
}

interface ActiveContext {
  highlightId: string | null;
  locator: TextLocator;
  surroundingContext: string;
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
const DRAWER_WIDTH_STORAGE_KEY = 'understandme.drawerWidth';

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

function loadDrawerWidth(): number {
  try {
    const saved = Number(localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= 320 && saved <= 560) {
      return saved;
    }
  } catch {
    // ignore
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
  const [drawerWidth, setDrawerWidth] = useState<number>(loadDrawerWidth);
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

  // Selection popover
  const [popoverSelection, setPopoverSelection] = useState<SelectionEvent | null>(null);

  // Persistent highlights & overlays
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
      // ignore transient error
    }
  }, [doc.id]);

  // Persist reader prefs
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
    try {
      localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(drawerWidth));
    } catch {
      // ignore
    }
  }, [drawerWidth]);

  useEffect(() => {
    setPageInput(String(pageNumber));
  }, [pageNumber]);

  // Track viewport host width for Fit Width zoom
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

  // Load PDF document
  useEffect(() => {
    abortAll();
    setPopoverSelection(null);
    setDrawerOpen(false);
    setActiveContext(null);
    setPdfLoading(true);
    setPdfError(null);
    pageTextCacheRef.current.clear();

    const initialPage = doc.progressSection >= 1 ? doc.progressSection : 1;
    setPageNumber(doc.pageCount ? Math.min(initialPage, doc.pageCount) : initialPage);
    setShowSidebar(doc.toc.length > 0);
    setSidebarTab(doc.toc.length > 0 ? 'toc' : 'highlights');
    void refreshHighlights();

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
      abortAll();
      renderTaskRef.current?.cancel();
      textLayerInstanceRef.current?.cancel();
      pdfDocRef.current = null;
      void loadingTask.destroy();
    };
  }, [doc.id, doc.pageCount, doc.toc.length, abortAll, refreshHighlights]);

  // Render active PDF page onto canvas + selectable textLayer
  useEffect(() => {
    const pdf = pdfDocRef.current;
    const canvas = canvasRef.current;
    const textLayerEl = textLayerRef.current;
    const stageEl = pageStageRef.current;
    if (!pdf || !canvas || !textLayerEl || !stageEl || pdfLoading) return;

    let cancelled = false;

    const renderPage = async () => {
      // Cancel and wait for any previous canvas render to settle before reusing the canvas.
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
          const availableWidth = Math.max(280, (hostWidth || viewportHostRef.current?.clientWidth || 720) - 24);
          scale = Math.min(2, Math.max(0.5, availableWidth / baseViewport.width));
        }

        const cssViewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({ scale: scale * dpr });

        // Fetch text content first so we never kick off a canvas render only to cancel it during teardown.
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

        // Cache current page plain text for adjacent-page context enrichment.
        const pagePlain = textContent.items
          .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        pageTextCacheRef.current.set(pageNumber, pagePlain);

        const renderTask = page.render({
          canvas,
          viewport: renderViewport,
        });
        renderTaskRef.current = renderTask;
        // Attach a rejection handler immediately so rapid cancels never surface as uncaught promises.
        const safeCanvasPromise = renderTask.promise.catch((err: unknown) => {
          if (err instanceof Error && err.name === 'RenderingCancelledException') {
            return;
          }
          throw err;
        });

        const textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerEl,
          viewport: cssViewport,
        });
        textLayerInstanceRef.current = textLayer;
        const safeTextPromise = textLayer.render().catch((err: unknown) => {
          if (err instanceof Error && (err.name === 'AbortException' || err.name === 'RenderingCancelledException')) {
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
  }, [pageNumber, zoom, hostWidth, pdfLoading]);

  const pageHighlights = highlights.filter((h) => h.section === pageNumber);

  // Recompute overlay bands whenever page finishes rendering, highlights change, or layout shifts.
  const recomputeOverlays = useCallback(() => {
    if (!textLayerRef.current || !pageStageRef.current) {
      setOverlays([]);
      return;
    }
    const matching = highlights.filter((h) => h.section === pageNumber);
    setOverlays(computeHighlightOverlays(textLayerRef.current, pageStageRef.current, matching));
  }, [highlights, pageNumber]);

  useLayoutEffect(() => {
    recomputeOverlays();
  }, [recomputeOverlays, pageRenderVersion, drawerOpen, drawerWidth, showSidebar, zoom]);

  const goToPage = useCallback(
    (target: number) => {
      const clamped = Math.min(Math.max(1, target), Math.max(1, numPages));
      setPageNumber(clamped);
      setPopoverSelection(null);
      window.getSelection()?.removeAllRanges();
      onProgressChange(clamped);
    },
    [numPages, onProgressChange],
  );

  // Keyboard navigation Left/Right when not typing in input/textarea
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
      if (saved.section !== pageNumber && saved.section >= 1 && saved.section <= numPages) {
        goToPage(saved.section);
      }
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
    [abortAll, pageNumber, numPages, goToPage],
  );

  const handleSelectionComplete = useCallback(() => {
    if (!textLayerRef.current) return;
    const selection = window.getSelection();
    const extracted = extractSelectionEvent(textLayerRef.current, selection, pageNumber);
    if (extracted) {
      setPopoverSelection(extracted);
    } else {
      setPopoverSelection(null);
    }
  }, [pageNumber]);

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
      const baseSelection = popoverSelection;

      abortAll();
      setPopoverSelection(null);
      setDrawerOpen(true);
      setMessages([]);
      setFollowupStatus('idle');
      setFollowupDraftText('');
      setFollowupError(null);
      setTextStatus('idle');
      setTextContent('');
      setTextCached(false);
      setTextError(null);
      setImageStatus('idle');
      setImageRecord(null);
      setImageCached(false);
      setImageError(null);

      window.getSelection()?.removeAllRanges();

      const startActions = async () => {
        const enrichedContext = await buildEnrichedContext(baseSelection);
        const ctx: ActiveContext = {
          highlightId: null,
          locator: baseSelection.locator,
          surroundingContext: enrichedContext,
        };
        setActiveContext(ctx);
        if (action === 'explain' || action === 'both') {
          void runTextExplain(ctx, level);
        }
        if (action === 'visualize' || action === 'both') {
          void runImageExplain(ctx, style, false);
        }
      };

      void startActions();
    },
    [popoverSelection, abortAll, buildEnrichedContext, runTextExplain, runImageExplain, level, style],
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
                abortAll();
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
                {highlights.length > 0 && (
                  <span className="hidden sm:inline">
                    {` · ${highlights.length} highlight${highlights.length === 1 ? '' : 's'}`}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {(doc.toc.length > 0 || highlights.length > 0) && (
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

            {/* Page navigation */}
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

            {/* Zoom selector */}
            <select
              aria-label="Zoom level"
              value={String(zoom)}
              onChange={(e) => {
                const raw = e.target.value;
                setZoom(raw === 'fit' ? 'fit' : (Number(raw) as ZoomMode));
              }}
              className="reader-btn hidden h-8 shrink-0 whitespace-nowrap rounded-lg border bg-transparent px-2 text-xs font-medium sm:block"
            >
              {ZOOM_PRESETS.map((preset) => (
                <option key={String(preset.value)} value={String(preset.value)}>
                  {preset.label}
                </option>
              ))}
            </select>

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
        {showSidebar && (doc.toc.length > 0 || highlights.length > 0) && (
          <aside aria-label="Contents and highlights" className="hidden w-60 shrink-0 border-r border-[var(--reader-border)] lg:block">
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
                  Notes ({highlights.length})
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
                ) : highlights.length > 0 ? (
                  <div className="space-y-2">
                    {highlights.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => handleOpenSavedHighlight(h)}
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

                {/* Non-mutating highlight overlay bands */}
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
                          activeContext?.highlightId === item.highlightId && drawerOpen
                            ? 'bg-[var(--color-accent)]/45'
                            : 'bg-[var(--color-accent)]/25'
                        }`}
                      />
                    )),
                  )}
                </div>

                {/* Selectable PDF.js TextLayer aligned cleanly over canvas */}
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
          open={drawerOpen}
          drawerWidth={drawerWidth}
          onResizeWidth={setDrawerWidth}
          onClose={() => {
            abortAll();
            setDrawerOpen(false);
          }}
          aiConfigured={aiConfigured}
          selectionText={activeContext?.locator.exact ?? ''}
          highlightId={activeContext?.highlightId ?? null}
          level={level}
          onLevelChange={(next) => {
            setLevel(next);
            if (activeContext) void runTextExplain(activeContext, next);
          }}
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
          onStyleChange={(next) => {
            setStyle(next);
            if (activeContext) void runImageExplain(activeContext, next, false);
          }}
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
