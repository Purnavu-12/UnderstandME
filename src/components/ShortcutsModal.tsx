import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string[]; label: string; context: string }> = [
  { keys: ['Ctrl+K', '⌘K'], label: 'Search books & notes', context: 'Everywhere' },
  { keys: ['E'], label: 'Explain selected passage', context: 'With text selected' },
  { keys: ['V'], label: 'Visualize selected passage', context: 'With text selected' },
  { keys: ['W'], label: 'Generate animated video explainer', context: 'With text selected' },
  { keys: ['Esc'], label: 'Dismiss popover, modal, or drawer', context: 'Everywhere' },
  { keys: ['←', '→'], label: 'Previous / next page or chapter', context: 'PDF & EPUB' },
  { keys: ['?'], label: 'Toggle keyboard shortcuts', context: 'Everywhere' },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-modal-title"
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="editorial-card w-full max-w-md overflow-hidden rounded-2xl bg-[var(--surface-card)] text-[var(--text-ink)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--line-border)] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--text-ink)]">
                  <Keyboard className="h-4 w-4" />
                </span>
                <div>
                  <h2
                    id="shortcuts-modal-title"
                    className="font-serif text-lg font-semibold leading-tight"
                  >
                    Keyboard shortcuts
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Navigate and study without leaving the page
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close keyboard shortcuts"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-ink)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-y divide-[var(--line-border)]/70 px-5 py-2">
              {SHORTCUTS.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div>
                    <p className="text-[13px] font-medium text-[var(--text-ink)]">{item.label}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{item.context}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.keys.map((key) => (
                      <kbd
                        key={key}
                        className="inline-flex min-w-[26px] items-center justify-center rounded-md border border-[var(--line-border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-ink)] shadow-[0_1px_0_var(--line-border)]"
                      >
                        {key}
                      </kbd>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-[var(--line-border)] bg-[var(--surface-subtle)]/50 px-5 py-3 text-right">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-[var(--text-ink)] px-3.5 py-1.5 text-xs font-semibold text-[var(--surface-canvas)] hover:opacity-90"
              >
                Done
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
