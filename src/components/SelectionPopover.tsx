import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Image, Layers, Sparkles, X } from 'lucide-react';
import type { ExplanationAction, SelectionEvent } from '../../shared/types.ts';
import { computePopoverPosition } from '../lib/selection.ts';

interface SelectionPopoverProps {
  selection: SelectionEvent | null;
  onAction: (action: ExplanationAction) => void;
  onDismiss: () => void;
}

export function SelectionPopover({ selection, onAction, onDismiss }: SelectionPopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; placement: 'above' | 'below' }>({
    left: 16,
    top: 16,
    placement: 'above',
  });

  useLayoutEffect(() => {
    if (!selection || !containerRef.current) return;

    const updatePosition = () => {
      if (!containerRef.current) return;
      const box = containerRef.current.getBoundingClientRect();
      const next = computePopoverPosition(
        selection.viewportRect,
        { width: box.width || 290, height: box.height || 44 },
        { width: window.innerWidth, height: window.innerHeight },
      );
      setCoords(next);
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [selection]);

  useEffect(() => {
    if (!selection) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        onDismiss();
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === 'e' || event.key === 'E') {
          event.preventDefault();
          onAction('explain');
        } else if (event.key === 'v' || event.key === 'V') {
          event.preventDefault();
          onAction('visualize');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selection, onAction, onDismiss]);

  if (!selection) return null;

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Selection actions"
      data-placement={coords.placement}
      onMouseDown={(e) => e.stopPropagation()}
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      className="pointer-events-auto fixed z-50 rounded-xl border border-stone-700 bg-stone-950 text-stone-50 shadow-2xl"
    >
      <div className="flex items-center gap-1 p-1.5">
        <PopoverButton
          icon={<Sparkles className="h-3.5 w-3.5" />}
          label="Explain"
          shortcut="E"
          onClick={() => onAction('explain')}
        />
        <PopoverButton
          icon={<Image className="h-3.5 w-3.5" />}
          label="Visualize"
          shortcut="V"
          onClick={() => onAction('visualize')}
        />
        <PopoverButton
          icon={<Layers className="h-3.5 w-3.5" />}
          label="Both"
          onClick={() => onAction('both')}
        />
        <div className="mx-0.5 h-5 w-px bg-stone-700" aria-hidden="true" />
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss selection popover"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 transition-colors hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

interface PopoverButtonProps {
  icon: ReactNode;
  label: string;
  shortcut?: string;
  onClick: () => void;
}

function PopoverButton({ icon, label, shortcut, onClick }: PopoverButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-100 transition-colors hover:bg-[var(--color-accent)] hover:text-stone-950"
    >
      {icon}
      <span>{label}</span>
      {shortcut && (
        <kbd className="rounded bg-stone-800 px-1 py-0.5 font-mono text-[10px] text-stone-400">{shortcut}</kbd>
      )}
    </button>
  );
}
