import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import type {
  DocumentRecord,
  DocumentSummary,
  HealthResponse,
  ReadingTheme,
  RecentHighlightSummary,
  SearchResultItem,
  UploadDocumentResponse,
} from '../shared/types.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import type { CompanionTab } from './components/ExplanationDrawer.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import { SearchPalette } from './components/SearchPalette.tsx';
import { ShortcutsModal } from './components/ShortcutsModal.tsx';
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
  section: number | null;
  tab: CompanionTab | null;
}

function parseHashRoute(): ParsedHashRoute {
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw) return { docId: null, highlightId: null, section: null, tab: null };
  const params = new URLSearchParams(raw);
  const docId = params.get('doc');
  const highlightId = params.get('highlight');
  const rawSection = params.get('section');
  const rawTab = params.get('tab');
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let section: number | null = null;
  if (rawSection !== null && /^\d+$/.test(rawSection)) {
    const num = Number(rawSection);
    if (Number.isSafeInteger(num) && num >= 0) {
      section = num;
    }
  }
  const tab: CompanionTab | null =
    rawTab === 'qa' || rawTab === 'visual' || rawTab === 'text' || rawTab === 'video'
      ? rawTab
      : null;
  return {
    docId: docId && uuidRe.test(docId) ? docId : null,
    highlightId: highlightId && uuidRe.test(highlightId) ? highlightId : null,
    section,
    tab,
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
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const activeDocId = route.docId;

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShortcutsOpen(false);
        setSearchOpen((prev) => !prev);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setSearchOpen(false);
        setShortcutsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, []);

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

  const handleOpenDocument = useCallback(
    (id: string, highlightId?: string, section?: number, tab?: CompanionTab) => {
      const params = new URLSearchParams({ doc: id });
      if (typeof section === 'number' && Number.isInteger(section) && section >= 0) {
        params.set('section', String(section));
      }
      if (highlightId) {
        params.set('highlight', highlightId);
      }
      if (tab) {
        params.set('tab', tab);
      }
      window.location.hash = params.toString();
      setRoute({
        docId: id,
        highlightId: highlightId ?? null,
        section: section ?? null,
        tab: tab ?? null,
      });
    },
    [],
  );

  const handleSelectSearchResult = useCallback(
    (item: SearchResultItem) => {
      const tab: CompanionTab | undefined = item.kind === 'message' ? 'qa' : undefined;
      handleOpenDocument(item.documentId, item.highlightId ?? undefined, item.section, tab);
    },
    [handleOpenDocument],
  );

  const handleConsumeInitialHighlight = useCallback(() => {
    setRoute((prev) => {
      if (!prev.highlightId) return prev;
      if (activeDocId) {
        const params = new URLSearchParams({ doc: activeDocId });
        if (prev.section !== null) params.set('section', String(prev.section));
        if (prev.tab) params.set('tab', prev.tab);
        window.history.replaceState(null, '', `#${params.toString()}`);
      }
      return { ...prev, highlightId: null };
    });
  }, [activeDocId]);

  const handleConsumeInitialSection = useCallback(() => {
    setRoute((prev) => {
      if (prev.section === null) return prev;
      if (activeDocId) {
        const params = new URLSearchParams({ doc: activeDocId });
        if (prev.highlightId) params.set('highlight', prev.highlightId);
        if (prev.tab) params.set('tab', prev.tab);
        window.history.replaceState(null, '', `#${params.toString()}`);
      }
      return { ...prev, section: null };
    });
  }, [activeDocId]);

  const handleConsumeInitialTab = useCallback(() => {
    setRoute((prev) => {
      if (!prev.tab) return prev;
      if (activeDocId) {
        const params = new URLSearchParams({ doc: activeDocId });
        if (prev.section !== null) params.set('section', String(prev.section));
        if (prev.highlightId) params.set('highlight', prev.highlightId);
        window.history.replaceState(null, '', `#${params.toString()}`);
      }
      return { ...prev, tab: null };
    });
  }, [activeDocId]);

  const handleBackToLibrary = useCallback(() => {
    window.location.hash = '';
    setRoute({ docId: null, highlightId: null, section: null, tab: null });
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

  const handleUpdateDocument = useCallback(
    async (id: string, updates: { title?: string; author?: string | null }) => {
      const res = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, 'Failed to update document metadata'));
      }
      const data = (await res.json()) as { document: DocumentRecord };
      const { storageKey: _storageKey, sha256: _sha256, toc: _toc, ...summary } = data.document;
      setDocuments((prev) => prev.map((d) => (d.id === id ? summary : d)));
      setRecentHighlights((prev) =>
        prev.map((h) =>
          h.documentId === id ? { ...h, documentTitle: data.document.title } : h,
        ),
      );
      setActiveDoc((prev) => (prev && prev.id === id ? data.document : prev));
    },
    [],
  );

  const handleProgressChange = useCallback(
    (section: number, progressPercent?: number) => {
      if (!activeDocId) return;
      const body: { section: number; progressPercent?: number } = { section };
      if (typeof progressPercent === 'number' && Number.isFinite(progressPercent)) {
        body.progressPercent = Math.max(0, Math.min(1, progressPercent));
      }
      fetch(`/api/documents/${encodeURIComponent(activeDocId)}/progress`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as { document: DocumentRecord };
          const { storageKey: _storageKey, sha256: _sha256, toc: _toc, ...summary } = data.document;
          // Update library summary list in place without replacing activeDoc so reader UI state (e.g. closed TOC) never resets.
          setDocuments((prev) => prev.map((d) => (d.id === summary.id ? summary : d)));
        })
        .catch((err) => {
          console.error('Progress update error:', err);
        });
    },
    [activeDocId],
  );

  let content: React.ReactNode;

  if (activeDocId && activeDoc) {
    const readerNode =
      activeDoc.format === 'pdf' ? (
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
            initialSection={route.section}
            onConsumeInitialSection={handleConsumeInitialSection}
            initialTab={route.tab}
            onConsumeInitialTab={handleConsumeInitialTab}
            aiConfigured={health?.aiConfigured ?? false}
            onBack={handleBackToLibrary}
            onProgressChange={handleProgressChange}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onOpenSearch={() => setSearchOpen(true)}
          />
        </Suspense>
      ) : activeDoc.format === 'epub' ? (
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
            initialSection={route.section}
            onConsumeInitialSection={handleConsumeInitialSection}
            initialTab={route.tab}
            onConsumeInitialTab={handleConsumeInitialTab}
            aiConfigured={health?.aiConfigured ?? false}
            onBack={handleBackToLibrary}
            onProgressChange={handleProgressChange}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onOpenSearch={() => setSearchOpen(true)}
          />
        </Suspense>
      ) : (
        <TextReader
          document={activeDoc}
          content={activeContent}
          loading={readerLoading}
          error={readerError}
          theme={theme}
          onThemeChange={setTheme}
          initialHighlightId={route.highlightId}
          onConsumeInitialHighlight={handleConsumeInitialHighlight}
          initialSection={route.section}
          onConsumeInitialSection={handleConsumeInitialSection}
          initialTab={route.tab}
          onConsumeInitialTab={handleConsumeInitialTab}
          aiConfigured={health?.aiConfigured ?? false}
          onBack={handleBackToLibrary}
          onProgressChange={handleProgressChange}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
        />
      );

    content = (
      <ErrorBoundary resetKey={activeDoc.id} onBack={handleBackToLibrary}>
        {readerNode}
      </ErrorBoundary>
    );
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
        onUpdate={handleUpdateDocument}
        onDelete={handleDeleteDocument}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
      />
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      {content}
      <SearchPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        activeDocId={activeDoc ? activeDoc.id : null}
        activeDocTitle={activeDoc ? activeDoc.title : null}
        onSelectResult={handleSelectSearchResult}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </MotionConfig>
  );
}
