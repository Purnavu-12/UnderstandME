import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Film, Image, Layers, Sparkles, X } from 'lucide-react';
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
        { width: box.width || 292, height: box.height || 44 },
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
        } else if (event.key === 'w' || event.key === 'W') {
          event.preventDefault();
          onAction('video');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selection, onAction, onDismiss]);

  return (
    <AnimatePresence>
      {selection && (
        <motion.div
          ref={containerRef}
          role="dialog"
          aria-label="Selection actions"
          data-placement={coords.placement}
          initial={{ opacity: 0, scale: 0.94, y: coords.placement === 'above' ? 4 : -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: coords.placement === 'above' ? 3 : -3 }}
          transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
          onMouseDown={(e) => e.stopPropagation()}
          style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
          className="pointer-events-auto fixed z-50 rounded-xl border border-[#302F2A] bg-[#1C1B18] text-[#EAE5D8] shadow-[0_12px_32px_-8px_rgba(0,0,0,0.45)]"
        >
          <div className="flex items-center gap-0.5 p-1">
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
            <PopoverButton
              icon={<Film className="h-3.5 w-3.5" />}
              label="Video"
              shortcut="W"
              onClick={() => onAction('video')}
            />
            <div className="mx-1 h-4 w-px bg-white/15" aria-hidden="true" />
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss selection popover"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#969184] hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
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
      className="group inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#EAE5D8] hover:bg-[#FAE125] hover:text-[#1C1B18]"
    >
      {icon}
      <span>{label}</span>
      {shortcut && (
        <kbd className="rounded bg-white/10 px-1 py-0.5 font-mono text-[9.5px] text-[#969184] group-hover:bg-black/15 group-hover:text-[#1C1B18]">
          {shortcut}
        </kbd>
      )}
    </button>
  );
}
