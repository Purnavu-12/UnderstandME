import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  FileText,
  Highlighter,
  Loader2,
  MessageSquare,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { SearchResponse, SearchResultItem, SearchResultKind } from '../../shared/types.ts';

interface SearchPaletteProps {
  open: boolean;
  onClose: () => void;
  activeDocId: string | null;
  activeDocTitle: string | null;
  onSelectResult: (result: SearchResultItem) => void;
}

const KIND_META: Record<
  SearchResultKind,
  { label: string; badgeClass: string; Icon: typeof FileText }
> = {
  document: {
    label: 'Book text',
    badgeClass: 'bg-[var(--surface-subtle)] text-[var(--text-muted)]',
    Icon: FileText,
  },
  highlight: {
    label: 'Highlight',
    badgeClass: 'bg-[var(--brand-accent)]/35 text-[var(--text-ink)]',
    Icon: Highlighter,
  },
  explanation: {
    label: 'Explanation',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    Icon: Sparkles,
  },
  message: {
    label: 'Q&A',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    Icon: MessageSquare,
  },
};

function formatLocation(item: SearchResultItem): string {
  if (item.documentFormat === 'pdf') return `p. ${item.section}`;
  if (item.documentFormat === 'epub') return `Ch. ${item.section + 1}`;
  if (item.documentFormat === 'md') return `Sec. ${item.section + 1}`;
  return 'Text';
}

export function SearchPalette({
  open,
  onClose,
  activeDocId,
  activeDocTitle,
  onSelectResult,
}: SearchPaletteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'book' | 'all'>(activeDocId ? 'book' : 'all');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setScope(activeDocId ? 'book' : 'all');
      setError(null);
      setActiveIndex(0);
      const t = window.setTimeout(() => inputRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [open, activeDocId]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ q: trimmed, limit: '20' });
        if (scope === 'book' && activeDocId) {
          params.set('documentId', activeDocId);
        }
        const res = await fetch(`/api/search?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Search failed (HTTP ${res.status})`);
        }
        const data = (await res.json()) as SearchResponse;
        setResults(data.results);
        setActiveIndex(0);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Search failed.');
        setResults([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, scope, activeDocId]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length === 0 ? 0 : (prev - 1 + results.length) % results.length,
        );
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        onSelectResult(results[activeIndex]);
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, results, activeIndex, onSelectResult, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-3 pt-[8vh] backdrop-blur-[2px] sm:px-4 sm:pt-[12vh]"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Search books and notes"
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="editorial-card flex max-h-[82dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-[var(--surface-card)] text-[var(--text-ink)]"
          >
            {/* Input row */}
            <div className="flex items-center gap-2.5 border-b border-[var(--line-border)] px-4 py-3">
              {loading ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--text-muted)]" />
              ) : (
                <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              )}
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  scope === 'book' && activeDocTitle
                    ? `Search in "${activeDocTitle}"…`
                    : 'Search across all books, highlights, explanations & Q&A…'
                }
                aria-label="Search query"
                className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search query"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-ink)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="hidden rounded-md border border-[var(--line-border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] sm:inline-flex"
              >
                Esc
              </button>
            </div>

            {/* Scope toggle */}
            {activeDocId && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--line-border)]/70 bg-[var(--surface-subtle)]/40 px-4 py-2">
                <div
                  role="tablist"
                  aria-label="Search scope"
                  className="inline-flex rounded-lg bg-[var(--surface-subtle)] p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scope === 'book'}
                    onClick={() => setScope('book')}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      scope === 'book'
                        ? 'bg-[var(--surface-card)] text-[var(--text-ink)] shadow-2xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    This book
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scope === 'all'}
                    onClick={() => setScope('all')}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      scope === 'all'
                        ? 'bg-[var(--surface-card)] text-[var(--text-ink)] shadow-2xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-ink)]'
                    }`}
                  >
                    All books
                  </button>
                </div>
                <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                  {results.length > 0 ? `${results.length} matches` : 'FTS5 instant search'}
                </span>
              </div>
            )}

            {/* Results list */}
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {error ? (
                <div className="px-4 py-8 text-center text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              ) : !query.trim() ? (
                <div className="px-4 py-10 text-center text-xs text-[var(--text-muted)]">
                  Type a word or phrase to search passages, highlights, explanations, and Q&A.
                </div>
              ) : results.length === 0 && !loading ? (
                <div className="px-4 py-10 text-center text-xs text-[var(--text-muted)]">
                  No matches found for &ldquo;{query.trim()}&rdquo;.
                </div>
              ) : (
                <ul role="listbox" aria-label="Search results" className="space-y-1">
                  {results.map((item, idx) => {
                    const meta = KIND_META[item.kind];
                    const Icon = meta.Icon;
                    const selected = idx === activeIndex;
                    return (
                      <li key={`${item.kind}-${item.documentId}-${item.section}-${item.highlightId ?? 'doc'}-${idx}`}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => {
                            onSelectResult(item);
                            onClose();
                          }}
                          className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                            selected
                              ? 'bg-[var(--surface-subtle)]'
                              : 'hover:bg-[var(--surface-subtle)]/60'
                          }`}
                        >
                          <span
                            className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${meta.badgeClass}`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="truncate font-serif font-semibold text-[var(--text-ink)]">
                                {item.documentTitle}
                              </span>
                              <span className="shrink-0 rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-[var(--text-muted)]">
                                {formatLocation(item)}
                              </span>
                              <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                                {meta.label}
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--text-muted)]">
                              {item.snippetParts.map((part, pIdx) =>
                                part.match ? (
                                  <mark
                                    key={pIdx}
                                    className="rounded-[2px] bg-[var(--brand-accent)]/70 px-0.5 text-[#1C1B18]"
                                  >
                                    {part.text}
                                  </mark>
                                ) : (
                                  <span key={pIdx}>{part.text}</span>
                                ),
                              )}
                            </p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Footer hint */}
            <div className="hidden items-center justify-between border-t border-[var(--line-border)]/70 bg-[var(--surface-subtle)]/35 px-4 py-2 text-[10.5px] text-[var(--text-muted)] sm:flex">
              <div className="flex items-center gap-3">
                <span>
                  <kbd className="rounded border border-[var(--line-border)] bg-[var(--surface-card)] px-1 font-mono text-[9.5px]">
                    ↑↓
                  </kbd>{' '}
                  Navigate
                </span>
                <span>
                  <kbd className="rounded border border-[var(--line-border)] bg-[var(--surface-card)] px-1 font-mono text-[9.5px]">
                    Enter
                  </kbd>{' '}
                  Jump to match
                </span>
              </div>
              <span>
                <kbd className="rounded border border-[var(--line-border)] bg-[var(--surface-card)] px-1 font-mono text-[9.5px]">
                  Esc
                </kbd>{' '}
                Close
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
