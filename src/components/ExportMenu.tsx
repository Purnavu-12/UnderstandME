import { useEffect, useRef, useState } from 'react';
import { Download, FileArchive, FileText } from 'lucide-react';

interface ExportMenuProps {
  documentId: string;
}

export function ExportMenu({ documentId }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const encodedId = encodeURIComponent(documentId);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Export study pack"
        title="Export study pack (.md or .zip)"
        aria-haspopup="menu"
        aria-expanded={open}
        className="reader-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg"
      >
        <Download className="h-4 w-4" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Export options"
          className="editorial-card absolute right-0 top-full z-40 mt-1.5 w-56 overflow-hidden rounded-xl bg-[var(--reader-surface)] p-1 text-[var(--reader-ink)]"
        >
          <a
            href={`/api/documents/${encodedId}/export.md`}
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[var(--reader-subtle)]"
          >
            <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--reader-muted)]" />
            <div>
              <p className="font-medium">Markdown (.md)</p>
              <p className="text-[10.5px] text-[var(--reader-muted)]">Highlights, notes & Q&A</p>
            </div>
          </a>
          <a
            href={`/api/documents/${encodedId}/export.zip`}
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[var(--reader-subtle)]"
          >
            <FileArchive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--reader-muted)]" />
            <div>
              <p className="font-medium">Portable ZIP (.zip)</p>
              <p className="text-[10.5px] text-[var(--reader-muted)]">notes.md + offline images</p>
            </div>
          </a>
        </div>
      )}
    </div>
  );
}
