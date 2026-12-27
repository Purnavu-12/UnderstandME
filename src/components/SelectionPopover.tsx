import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Image, Layers, Sparkles, X } from 'lucide-react';
import type { ExplanationModality, ExplanationState } from '../../shared/types.ts';
import { computePopoverPosition } from '../lib/selection.ts';

interface SelectionPopoverProps {
  state: ExplanationState;
  onAction: (modality: ExplanationModality) => void;
  onDismiss: () => void;
}

const MODALITY_LABELS: Record<ExplanationModality, string> = {
  explain: 'Explain',
  visualize: 'Visualize',
  both: 'Both',
};

export function SelectionPopover({ state, onAction, onDismiss }: SelectionPopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; placement: 'above' | 'below' }>({
    left: 16,
    top: 16,
    placement: 'above',
  });
  const [showDetails, setShowDetails] = useState(false);

  const activeSelection = state.status === 'idle' ? null : state.selection;
  const isActionView = state.status !== 'idle' && state.status !== 'popover';

  useEffect(() => {
    setShowDetails(false);
  }, [activeSelection?.selectionText, state.status]);

  useLayoutEffect(() => {
    if (!activeSelection || !containerRef.current) return;

    const updatePosition = () => {
      if (!containerRef.current) return;
      const box = containerRef.current.getBoundingClientRect();
      const next = computePopoverPosition(
        activeSelection.viewportRect,
        { width: box.width || 300, height: box.height || 48 },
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
  }, [activeSelection, isActionView, showDetails]);

  useEffect(() => {
    if (state.status === 'idle') return;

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
      } else if (state.status === 'popover' && !event.ctrlKey && !event.metaKey && !event.altKey) {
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
  }, [state.status, onAction, onDismiss]);

  if (state.status === 'idle' || !activeSelection) {
    return null;
  }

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
      {state.status === 'popover' ? (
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
      ) : (
        <div className="w-[min(360px,calc(100vw-24px))] p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded bg-[var(--color-accent)] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-stone-950">
                {MODALITY_LABELS[state.modality]}
              </span>
              <p className="mt-2 text-sm font-medium text-stone-100">AI pipeline arrives in M2</p>
              <p className="mt-1 text-xs leading-relaxed text-stone-400">
                No API call was fired. Your passage locator and surrounding context window are captured and ready for
                Milestone 2.
              </p>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close captured selection preview"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-stone-400 transition-colors hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            className="mt-3 flex w-full items-center justify-between rounded-lg border border-stone-800 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition-colors hover:border-stone-700"
          >
            <span>Captured locator &amp; context ({activeSelection.surroundingContext.length} chars)</span>
            {showDetails ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showDetails && (
            <div className="mt-2.5 space-y-2 rounded-lg border border-stone-800 bg-stone-900/70 p-3 text-xs text-stone-300">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-wider text-stone-500">Selection</span>
                <p className="mt-0.5 break-words text-stone-100">{activeSelection.selectionText}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-stone-500">Prefix</span>
                  <p className="mt-0.5 break-words font-mono text-[11px] text-stone-300">
                    {activeSelection.locator.prefix || '—'}
                  </p>
                </div>
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-stone-500">Suffix</span>
                  <p className="mt-0.5 break-words font-mono text-[11px] text-stone-300">
                    {activeSelection.locator.suffix || '—'}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-stone-800 pt-2 font-mono text-[11px] text-stone-400">
                <span>Section {activeSelection.locator.section}</span>
                <span>Context: {activeSelection.surroundingContext.length} chars</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface PopoverButtonProps {
  icon: React.ReactNode;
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
