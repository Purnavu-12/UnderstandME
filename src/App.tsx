import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type {
  DocumentRecord,
  DocumentSummary,
  HealthResponse,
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

function parseHashDocumentId(): string | null {
  const match = /^#doc=([0-9a-f-]{36})$/i.exec(window.location.hash);
  return match ? match[1] : null;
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
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);

  const [activeDocId, setActiveDocId] = useState<string | null>(parseHashDocumentId);
  const [activeDoc, setActiveDoc] = useState<DocumentRecord | null>(null);
  const [activeContent, setActiveContent] = useState('');
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);

  const fetchDocuments = useCallback(async () => {
    setDocsLoading(true);
    try {
      const res = await fetch('/api/documents');
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, 'Failed to load documents'));
      }
      const data = (await res.json()) as { documents: DocumentSummary[] };
      setDocuments(data.documents);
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

    void fetchDocuments();

    return () => controller.abort();
  }, [fetchDocuments]);

  useEffect(() => {
    const handleHashChange = () => {
      setActiveDocId(parseHashDocumentId());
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
      await fetchDocuments();
      return data;
    },
    [fetchDocuments],
  );

  const handleOpenDocument = useCallback((id: string) => {
    window.location.hash = `doc=${id}`;
    setActiveDocId(id);
  }, []);

  const handleBackToLibrary = useCallback(() => {
    window.location.hash = '';
    setActiveDocId(null);
    void fetchDocuments();
  }, [fetchDocuments]);

  const handleDeleteDocument = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, 'Failed to delete document'));
      }
      setDocuments((prev) => prev.filter((d) => d.id !== id));
    },
    [],
  );

  const handleProgressChange = useCallback((section: number) => {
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
  }, [activeDocId]);

  if (activeDocId && activeDoc) {
    if (activeDoc.format === 'pdf') {
      return (
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[var(--color-paper)] text-sm text-[var(--color-muted)]">
              Loading PDF reader…
            </div>
          }
        >
          <PdfReader
            document={activeDoc}
            aiConfigured={health?.aiConfigured ?? false}
            onBack={handleBackToLibrary}
            onProgressChange={handleProgressChange}
          />
        </Suspense>
      );
    }
    if (activeDoc.format === 'epub') {
      return (
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[var(--color-paper)] text-sm text-[var(--color-muted)]">
              Loading EPUB reader…
            </div>
          }
        >
          <EpubReader
            document={activeDoc}
            aiConfigured={health?.aiConfigured ?? false}
            onBack={handleBackToLibrary}
            onProgressChange={handleProgressChange}
          />
        </Suspense>
      );
    }
    return (
      <TextReader
        document={activeDoc}
        content={activeContent}
        loading={readerLoading}
        error={readerError}
        aiConfigured={health?.aiConfigured ?? false}
        onBack={handleBackToLibrary}
        onProgressChange={handleProgressChange}
      />
    );
  }

  return (
    <LibraryView
      documents={documents}
      loading={docsLoading}
      health={health}
      healthError={healthError}
      onUpload={handleUpload}
      onOpen={handleOpenDocument}
      onDelete={handleDeleteDocument}
    />
  );
}
