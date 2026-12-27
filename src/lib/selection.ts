import {
  CONTEXT_WINDOW_CHARS,
  LOCATOR_CONTEXT_CHARS,
  MAX_SELECTION_CHARS,
  MIN_SELECTION_CHARS,
  type SelectionEvent,
  type ViewportRect,
} from '../../shared/types.ts';

export interface ViewportRectLike {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom?: number;
  right?: number;
}

export interface BuildSelectionInput {
  fullText: string;
  startOffset: number;
  endOffset: number;
  viewportRect: ViewportRect;
  section?: number;
}

export interface PopoverSize {
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface PopoverPosition {
  left: number;
  top: number;
  placement: 'above' | 'below';
}

export function normalizeRect(rect: ViewportRectLike): ViewportRect {
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    bottom: rect.bottom ?? rect.top + rect.height,
    right: rect.right ?? rect.left + rect.width,
  };
}

export function computeUnionRect(rects: ReadonlyArray<ViewportRectLike>): ViewportRect | null {
  const nonEmpty = rects.filter((r) => r.width > 0 || r.height > 0);
  if (nonEmpty.length === 0) return null;

  let minTop = Infinity;
  let minLeft = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;

  for (const raw of nonEmpty) {
    const r = normalizeRect(raw);
    if (r.top < minTop) minTop = r.top;
    if (r.left < minLeft) minLeft = r.left;
    if (r.right > maxRight) maxRight = r.right;
    if (r.bottom > maxBottom) maxBottom = r.bottom;
  }

  return {
    top: minTop,
    left: minLeft,
    right: maxRight,
    bottom: maxBottom,
    width: Math.max(0, maxRight - minLeft),
    height: Math.max(0, maxBottom - minTop),
  };
}

export function buildSelectionEvent(input: BuildSelectionInput): SelectionEvent | null {
  const { fullText, section = 0, viewportRect } = input;
  const clampedStart = Math.max(0, Math.min(input.startOffset, fullText.length));
  const clampedEnd = Math.max(clampedStart, Math.min(input.endOffset, fullText.length));

  const rawSlice = fullText.slice(clampedStart, clampedEnd);
  const leadingWs = rawSlice.length - rawSlice.trimStart().length;
  const trailingWs = rawSlice.length - rawSlice.trimEnd().length;

  const trimmedStart = clampedStart + leadingWs;
  const trimmedEnd = clampedEnd - trailingWs;
  if (trimmedEnd <= trimmedStart) return null;

  const selectionText = fullText.slice(trimmedStart, trimmedEnd);
  if (
    selectionText.length < MIN_SELECTION_CHARS ||
    selectionText.length > MAX_SELECTION_CHARS
  ) {
    return null;
  }

  const prefixStart = Math.max(0, trimmedStart - LOCATOR_CONTEXT_CHARS);
  const suffixEnd = Math.min(fullText.length, trimmedEnd + LOCATOR_CONTEXT_CHARS);

  const contextStart = Math.max(0, trimmedStart - CONTEXT_WINDOW_CHARS);
  const contextEnd = Math.min(fullText.length, trimmedEnd + CONTEXT_WINDOW_CHARS);

  return {
    selectionText,
    surroundingContext: fullText.slice(contextStart, contextEnd),
    locator: {
      section,
      exact: selectionText,
      prefix: fullText.slice(prefixStart, trimmedStart),
      suffix: fullText.slice(trimmedEnd, suffixEnd),
    },
    viewportRect: normalizeRect(viewportRect),
  };
}

export function computePopoverPosition(
  rect: ViewportRect,
  popover: PopoverSize,
  viewport: ViewportSize,
  margin = 12,
  gap = 10,
): PopoverPosition {
  const canPlaceAbove = rect.top - gap - popover.height >= margin;
  const placement: 'above' | 'below' = canPlaceAbove ? 'above' : 'below';

  const preferredTop = placement === 'above' ? rect.top - gap - popover.height : rect.bottom + gap;
  const maxTop = Math.max(margin, viewport.height - popover.height - margin);
  const top = Math.max(margin, Math.min(preferredTop, maxTop));

  const centerLeft = rect.left + rect.width / 2 - popover.width / 2;
  const maxLeft = Math.max(margin, viewport.width - popover.width - margin);
  const left = Math.max(margin, Math.min(centerLeft, maxLeft));

  return { left, top, placement };
}

function getTextContentOffset(
  container: HTMLElement,
  node: Node,
  offset: number,
): number {
  const ownerDoc = container.ownerDocument ?? document;
  const preRange = ownerDoc.createRange();
  preRange.selectNodeContents(container);
  preRange.setEnd(node, offset);
  return (preRange.cloneContents().textContent ?? '').length;
}

export function extractSelectionEvent(
  container: HTMLElement,
  selection: Selection | null,
  section = 0,
): SelectionEvent | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }

  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) {
    return null;
  }

  const fullText = container.textContent ?? '';
  if (!fullText) return null;

  const startOffset = getTextContentOffset(container, range.startContainer, range.startOffset);
  const endOffset = getTextContentOffset(container, range.endContainer, range.endOffset);

  const clientRects = Array.from(range.getClientRects());
  const unionRect =
    computeUnionRect(clientRects) ??
    computeUnionRect([range.getBoundingClientRect()]);

  if (!unionRect) return null;

  return buildSelectionEvent({
    fullText,
    startOffset,
    endOffset,
    viewportRect: unionRect,
    section,
  });
}
