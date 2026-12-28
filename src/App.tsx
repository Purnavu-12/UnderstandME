import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import type {
  DocumentRecord,
  DocumentSummary,
  HealthResponse,
  ReadingTheme,
  RecentHighlightSummary,
  UploadDocumentResponse,
} from '../shared/types.ts';
import { LibraryView } from './components/LibraryView.tsx';
import { TextReader } from './components/TextReader.tsx';

const PdfReader = lazy(() =>
  import('./components/PdfReader.tsx').then((m) => ({ default: m.PdfReader })),
);
const EpubReader = lazy(() =>
  import('./components/EpubReader.tsx').then((m) => ({ default: m.EpubReader })),
);

const THEME_STORAGE_KEY = 'understandme.theme';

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

interface ParsedHashRoute {
  docId: string | null;
  highlightId: string | null;
}

function parseHashRoute(): ParsedHashRoute {
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw) return { docId: null, highlightId: null };
  const params = new URLSearchParams(raw);
  const docId = params.get('doc');
  const highlightId = params.get('highlight');
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return {
    docId: docId && uuidRe.test(docId) ? docId : null,
    highlightId: highlightId && uuidRe.test(highlightId) ? highlightId : null,
  };
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // ignore JSON parse failure
  }
  return `${fallback} (HTTP ${res.status})`;
}

export default function App() {
  const [theme, setTheme] = useState<ReadingTheme>(loadTheme);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [recentHighlights, setRecentHighlights] = useState<RecentHighlightSummary[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);

  const [route, setRoute] = useState<ParsedHashRoute>(parseHashRoute);
  const [activeDoc, setActiveDoc] = useState<DocumentRecord | null>(null);
  const [activeContent, setActiveContent] = useState('');
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);

  const activeDocId = route.docId;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const fetchLibraryData = useCallback(async () => {
    setDocsLoading(true);
    try {
      const [docsRes, highlightsRes] = await Promise.all([
        fetch('/api/documents'),
        fetch('/api/highlights/recent?limit=6'),
      ]);
      if (!docsRes.ok) {
        throw new Error(await readErrorMessage(docsRes, 'Failed to load documents'));
      }
      const docsData = (await docsRes.json()) as { documents: DocumentSummary[] };
      setDocuments(docsData.documents);

      if (highlightsRes.ok) {
        const highlightsData = (await highlightsRes.json()) as {
          highlights: RecentHighlightSummary[];
        };
        setRecentHighlights(highlightsData.highlights);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Health check failed with HTTP ${res.status}`);
        }
        return (await res.json()) as HealthResponse;
      })
      .then((data) => {
        setHealth(data);
        setHealthError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setHealthError(err instanceof Error ? err.message : 'Unable to reach server health check.');
      });

    void fetchLibraryData();

    return () => controller.abort();
  }, [fetchLibraryData]);

  useEffect(() => {
    const handleHashChange = () => {
      setRoute(parseHashRoute());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  useEffect(() => {
    if (!activeDocId) {
      setActiveDoc(null);
      setActiveContent('');
      setReaderError(null);
      return;
    }

    const controller = new AbortController();
    setReaderLoading(true);
    setReaderError(null);

    fetch(`/api/documents/${encodeURIComponent(activeDocId)}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(await readErrorMessage(res, 'Failed to load document metadata'));
        }
        const data = (await res.json()) as { document: DocumentRecord };
        return data.document;
      })
      .then(async (doc) => {
        if (doc.format === 'pdf' || doc.format === 'epub') {
          return { doc, text: '' };
        }
        const fileRes = await fetch(`/api/documents/${encodeURIComponent(activeDocId)}/file`, {
          signal: controller.signal,
        });
        if (!fileRes.ok) {
          throw new Error(await readErrorMessage(fileRes, 'Failed to load document content'));
        }
        return { doc, text: await fileRes.text() };
      })
      .then(({ doc, text }) => {
        setActiveDoc(doc);
        setActiveContent(text);
        setReaderError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setReaderError(err instanceof Error ? err.message : 'Failed to open document.');
      })
      .finally(() => {
        setReaderLoading(false);
      });

    return () => controller.abort();
  }, [activeDocId]);

  const handleUpload = useCallback(
    async (file: File): Promise<UploadDocumentResponse> => {
      const formData = new FormData();
      formData.append('file', file);

      const res = await fetch('/api/documents/upload', {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        throw new Error(await readErrorMessage(res, 'Upload failed'));
      }

      const data = (await res.json()) as UploadDocumentResponse;
      await fetchLibraryData();
      return data;
    },
    [fetchLibraryData],
  );

  const handleOpenDocument = useCallback((id: string, highlightId?: string) => {
    const nextHash = highlightId ? `doc=${id}&highlight=${highlightId}` : `doc=${id}`;
    window.location.hash = nextHash;
    setRoute({ docId: id, highlightId: highlightId ?? null });
  }, []);

  const handleConsumeInitialHighlight = useCallback(() => {
    setRoute((prev) => (prev.highlightId ? { ...prev, highlightId: null } : prev));
    if (activeDocId) {
      window.history.replaceState(null, '', `#doc=${activeDocId}`);
    }
  }, [activeDocId]);

  const handleBackToLibrary = useCallback(() => {
    window.location.hash = '';
    setRoute({ docId: null, highlightId: null });
    void fetchLibraryData();
  }, [fetchLibraryData]);

  const handleDeleteDocument = useCallback(async (id: string) => {
    const res = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      throw new Error(await readErrorMessage(res, 'Failed to delete document'));
    }
    setDocuments((prev) => prev.filter((d) => d.id !== id));
    setRecentHighlights((prev) => prev.filter((h) => h.documentId !== id));
  }, []);

  const handleProgressChange = useCallback(
    (section: number) => {
      if (!activeDocId) return;
      fetch(`/api/documents/${encodeURIComponent(activeDocId)}/progress`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section }),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as { document: DocumentRecord };
          setActiveDoc(data.document);
        })
        .catch((err) => {
          console.error('Progress update error:', err);
        });
    },
    [activeDocId],
  );

  let content: React.ReactNode;

  if (activeDocId && activeDoc) {
    if (activeDoc.format === 'pdf') {
      content = (
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] text-sm text-[var(--text-muted)]">
              Loading PDF reader…
            </div>
          }
        >
          <PdfReader
            document={activeDoc}
            theme={theme}
            onThemeChange={setTheme}
            initialHighlightId={route.highlightId}
            onConsumeInitialHighlight={handleConsumeInitialHighlight}
            aiConfigured={health?.aiConfigured ?? false}
            onBack={handleBackToLibrary}
            onProgressChange={handleProgressChange}
          />
        </Suspense>
      );
    } else if (activeDoc.format === 'epub') {
      content = (
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] text-sm text-[var(--text-muted)]">
              Loading EPUB reader…
            </div>
          }
        >
          <EpubReader
            document={activeDoc}
            theme={theme}
            onThemeChange={setTheme}
            initialHighlightId={route.highlightId}
            onConsumeInitialHighlight={handleConsumeInitialHighlight}
            aiConfigured={health?.aiConfigured ?? false}
            onBack={handleBackToLibrary}
            onProgressChange={handleProgressChange}
          />
        </Suspense>
      );
    } else {
      content = (
        <TextReader
          document={activeDoc}
          content={activeContent}
          loading={readerLoading}
          error={readerError}
          theme={theme}
          onThemeChange={setTheme}
          initialHighlightId={route.highlightId}
          onConsumeInitialHighlight={handleConsumeInitialHighlight}
          aiConfigured={health?.aiConfigured ?? false}
          onBack={handleBackToLibrary}
          onProgressChange={handleProgressChange}
        />
      );
    }
  } else {
    content = (
      <LibraryView
        documents={documents}
        recentHighlights={recentHighlights}
        loading={docsLoading}
        health={health}
        healthError={healthError}
        theme={theme}
        onThemeChange={setTheme}
        onUpload={handleUpload}
        onOpen={handleOpenDocument}
        onDelete={handleDeleteDocument}
      />
    );
  }

  return <MotionConfig reducedMotion="user">{content}</MotionConfig>;
}
