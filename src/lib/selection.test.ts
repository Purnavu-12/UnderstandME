import { describe, expect, it } from 'vitest';
import {
  CONTEXT_WINDOW_CHARS,
  LOCATOR_CONTEXT_CHARS,
  MAX_SELECTION_CHARS,
} from '../../shared/types.ts';
import {
  buildSelectionEvent,
  computePopoverPosition,
  computeUnionRect,
} from './selection.ts';

const baseRect = { top: 200, left: 100, width: 120, height: 24, bottom: 224, right: 220 };

describe('src/lib/selection', () => {
  it('trims whitespace, extracts 32-char prefix/suffix, and clamps context to +/-3500 chars', () => {
    const before = 'A'.repeat(5000);
    const target = 'epistemic humility';
    const after = 'B'.repeat(5000);
    const fullText = `${before}  ${target}  ${after}`;

    const startOffset = before.length;
    const endOffset = startOffset + target.length + 4;

    const event = buildSelectionEvent({
      fullText,
      startOffset,
      endOffset,
      viewportRect: baseRect,
      section: 2,
    });

    expect(event).not.toBeNull();
    expect(event!.selectionText).toBe(target);
    expect(event!.locator).toEqual({
      section: 2,
      exact: target,
      prefix: fullText.slice(before.length + 2 - LOCATOR_CONTEXT_CHARS, before.length + 2),
      suffix: fullText.slice(
        before.length + 2 + target.length,
        before.length + 2 + target.length + LOCATOR_CONTEXT_CHARS,
      ),
    });
    expect(event!.locator.prefix.length).toBe(LOCATOR_CONTEXT_CHARS);
    expect(event!.locator.suffix.length).toBe(LOCATOR_CONTEXT_CHARS);
    expect(event!.surroundingContext.length).toBe(
      CONTEXT_WINDOW_CHARS + target.length + CONTEXT_WINDOW_CHARS,
    );
  });

  it('enforces MIN_SELECTION_CHARS (2) and MAX_SELECTION_CHARS (1500)', () => {
    const text = `x ${'a'.repeat(MAX_SELECTION_CHARS + 10)}`;

    expect(
      buildSelectionEvent({ fullText: text, startOffset: 0, endOffset: 1, viewportRect: baseRect }),
    ).toBeNull();
    expect(
      buildSelectionEvent({ fullText: text, startOffset: 0, endOffset: 2, viewportRect: baseRect }),
    ).toBeNull(); // trims to 'x' (1 char)
    expect(
      buildSelectionEvent({ fullText: text, startOffset: 2, endOffset: 4, viewportRect: baseRect }),
    ).not.toBeNull();

    expect(
      buildSelectionEvent({
        fullText: text,
        startOffset: 2,
        endOffset: 2 + MAX_SELECTION_CHARS,
        viewportRect: baseRect,
      }),
    ).not.toBeNull();
    expect(
      buildSelectionEvent({
        fullText: text,
        startOffset: 2,
        endOffset: 2 + MAX_SELECTION_CHARS + 1,
        viewportRect: baseRect,
      }),
    ).toBeNull();
  });

  it('computes union rect across multi-line client rects and ignores empty rects', () => {
    const union = computeUnionRect([
      { top: 0, left: 0, width: 0, height: 0 },
      { top: 100, left: 80, width: 200, height: 22 },
      { top: 128, left: 40, width: 120, height: 22 },
    ]);

    expect(union).toEqual({
      top: 100,
      left: 40,
      right: 280,
      bottom: 150,
      width: 240,
      height: 50,
    });
    expect(computeUnionRect([])).toBeNull();
  });

  it('places popover above when space allows, flips below near top, and clamps horizontally', () => {
    const above = computePopoverPosition(
      { top: 200, left: 300, width: 100, height: 20, bottom: 220, right: 400 },
      { width: 280, height: 44 },
      { width: 1024, height: 768 },
    );
    expect(above.placement).toBe('above');
    expect(above.top).toBe(146);

    const below = computePopoverPosition(
      { top: 20, left: 10, width: 60, height: 20, bottom: 40, right: 70 },
      { width: 280, height: 44 },
      { width: 1024, height: 768 },
    );
    expect(below.placement).toBe('below');
    expect(below.top).toBe(50);
    expect(below.left).toBe(12); // clamped inside left margin
  });
});
