import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { ArrowLeft, List, Minus, Moon, Plus, Sun, BookOpen } from 'lucide-react';
import type {
  DocumentRecord,
  ExplanationModality,
  ExplanationState,
  ReadingTheme,
} from '../../shared/types.ts';
import { extractSelectionEvent } from '../lib/selection.ts';
import { SelectionPopover } from './SelectionPopover.tsx';

interface TextReaderProps {
  document: DocumentRecord;
  content: string;
  loading: boolean;
  error: string | null;
  onBack: () => void;
  onProgressChange: (section: number) => void;
}

const THEME_STORAGE_KEY = 'understandme.theme';
const FONT_SIZE_STORAGE_KEY = 'understandme.fontSize';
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

export function TextReader({
  document: doc,
  content,
  loading,
  error,
  onBack,
  onProgressChange,
}: TextReaderProps) {
  const articleRef = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState<ReadingTheme>(loadTheme);
  const [fontSize, setFontSize] = useState<number>(loadFontSize);
  const [showToc, setShowToc] = useState(doc.toc.length > 0);
  const [activeSection, setActiveSection] = useState<number>(doc.progressSection);
  const [explanationState, setExplanationState] = useState<ExplanationState>({ status: 'idle' });

  useEffect(() => {
    setActiveSection(doc.progressSection);
    setShowToc(doc.toc.length > 0);
    setExplanationState({ status: 'idle' });
  }, [doc.id, doc.progressSection, doc.toc.length]);

  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(fontSize));
    } catch {
      // ignore storage errors
    }
  }, [fontSize]);

  const handleSelectionComplete = useCallback(() => {
    if (!articleRef.current) return;
    const selection = window.getSelection();
    const extracted = extractSelectionEvent(articleRef.current, selection, activeSection);
    if (extracted) {
      setExplanationState({ status: 'popover', selection: extracted });
    } else if (explanationState.status === 'popover') {
      setExplanationState({ status: 'idle' });
    }
  }, [activeSection, explanationState.status]);

  useEffect(() => {
    const handleClearOnOutsideClick = (event: MouseEvent) => {
      if (explanationState.status === 'idle') return;
      if (articleRef.current && articleRef.current.contains(event.target as Node)) {
        return;
      }
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        if (explanationState.status === 'popover') {
          setExplanationState({ status: 'idle' });
        }
      }
    };

    window.document.addEventListener('mousedown', handleClearOnOutsideClick);
    return () => window.document.removeEventListener('mousedown', handleClearOnOutsideClick);
  }, [explanationState.status]);

  const handlePopoverAction = useCallback((modality: ExplanationModality) => {
    setExplanationState((prev) => {
      if (prev.status === 'idle') return prev;
      return {
        status: 'ready',
        selection: prev.selection,
        modality,
        contentMd: 'AI pipeline arrives in M2.',
      };
    });
  }, []);

  const handleDismissPopover = useCallback(() => {
    setExplanationState({ status: 'idle' });
    window.getSelection()?.removeAllRanges();
  }, []);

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

  // Assign deterministic sequential heading IDs matching server/security.ts TOC extraction.
  const markdownComponents = useMemo<Components>(() => {
    let headingCounter = 0;
    const makeHeading = (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') => {
      return ({ children }: { children?: ReactNode }) => {
        const id = `heading-${headingCounter}`;
        headingCounter += 1;
        return (
          <Tag id={id} className="scroll-mt-24">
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
  }, [content]);

  const txtParagraphs = useMemo(() => {
    if (doc.format !== 'txt') return [];
    return content.split(/\r?\n\r?\n+/);
  }, [content, doc.format]);

  return (
    <div data-reader-theme={theme} className="reader-shell min-h-screen transition-colors duration-200">
      <header className="reader-header sticky top-0 z-30 border-b backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="reader-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Library</span>
            </button>
            <div className="min-w-0">
              <p className="truncate font-serif text-base font-semibold leading-tight">{doc.title}</p>
              <p className="reader-muted text-[11px] uppercase tracking-wider">{doc.format}</p>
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

      <div className="mx-auto flex max-w-6xl gap-8 px-4 py-10 sm:px-6 sm:py-14">
        {doc.toc.length > 0 && showToc && (
          <aside
            aria-label="Table of contents"
            className="hidden w-60 shrink-0 lg:block"
          >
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
            <article
              ref={articleRef}
              onMouseUp={handleSelectionComplete}
              onTouchEnd={handleSelectionComplete}
              onKeyUp={handleSelectionComplete}
              style={{ fontSize: `${fontSize}px` }}
              className="reader-prose mx-auto max-w-[68ch] text-left font-serif leading-[1.65]"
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
          )}
        </main>
      </div>

      <SelectionPopover
        state={explanationState}
        onAction={handlePopoverAction}
        onDismiss={handleDismissPopover}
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
