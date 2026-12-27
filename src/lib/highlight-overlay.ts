import type { HighlightWithExplanations, TextLocator } from '../../shared/types.ts';

export interface TextRangeOffsets {
  start: number;
  end: number;
}

export interface RelativeRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface HighlightOverlayItem {
  highlightId: string;
  rects: RelativeRect[];
}

function commonSuffixLength(a: string, b: string): number {
  let len = 0;
  const max = Math.min(a.length, b.length);
  while (len < max && a[a.length - 1 - len] === b[b.length - 1 - len]) {
    len += 1;
  }
  return len;
}

function commonPrefixLength(a: string, b: string): number {
  let len = 0;
  const max = Math.min(a.length, b.length);
  while (len < max && a[len] === b[len]) {
    len += 1;
  }
  return len;
}

function pickBestCandidate(
  fullText: string,
  candidates: number[],
  exactLength: number,
  prefix: string,
  suffix: string,
): number {
  if (candidates.length === 1) return candidates[0];

  let bestIndex = candidates[0];
  let bestScore = -1;

  for (const start of candidates) {
    const actualPrefix = fullText.slice(Math.max(0, start - prefix.length), start);
    const actualSuffix = fullText.slice(
      start + exactLength,
      Math.min(fullText.length, start + exactLength + suffix.length),
    );
    const score =
      (prefix ? commonSuffixLength(actualPrefix, prefix) : 0) +
      (suffix ? commonPrefixLength(actualSuffix, suffix) : 0);

    if (score > bestScore) {
      bestScore = score;
      bestIndex = start;
    }
  }

  return bestIndex;
}

function normalizeWithIndexMap(input: string): { normalized: string; indexMap: number[] } {
  const chars: string[] = [];
  const indexMap: number[] = [];
  let inWhitespace = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      if (!inWhitespace) {
        chars.push(' ');
        indexMap.push(i);
        inWhitespace = true;
      }
    } else {
      chars.push(ch);
      indexMap.push(i);
      inWhitespace = false;
    }
  }

  return { normalized: chars.join(''), indexMap };
}

/**
 * Pure locator matcher: finds the character range of a W3C TextQuoteSelector
 * inside `fullText`, disambiguating repeated phrases via `prefix`/`suffix`,
 * with a whitespace-normalized fallback.
 */
export function findLocatorOffsets(
  fullText: string,
  locator: Pick<TextLocator, 'exact' | 'prefix' | 'suffix'>,
): TextRangeOffsets | null {
  const exact = locator.exact;
  if (!exact || !fullText) return null;

  const exactCandidates: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= fullText.length - exact.length) {
    const found = fullText.indexOf(exact, searchFrom);
    if (found === -1) break;
    exactCandidates.push(found);
    searchFrom = found + 1;
  }

  if (exactCandidates.length > 0) {
    const bestStart = pickBestCandidate(
      fullText,
      exactCandidates,
      exact.length,
      locator.prefix,
      locator.suffix,
    );
    return { start: bestStart, end: bestStart + exact.length };
  }

  // Fallback: whitespace-normalized match
  const { normalized: normFull, indexMap } = normalizeWithIndexMap(fullText);
  const normExact = exact.replace(/\s+/g, ' ').trim();
  const normPrefix = locator.prefix.replace(/\s+/g, ' ').trimStart();
  const normSuffix = locator.suffix.replace(/\s+/g, ' ').trimEnd();

  if (!normExact) return null;

  const normCandidates: number[] = [];
  searchFrom = 0;
  while (searchFrom <= normFull.length - normExact.length) {
    const found = normFull.indexOf(normExact, searchFrom);
    if (found === -1) break;
    normCandidates.push(found);
    searchFrom = found + 1;
  }

  if (normCandidates.length === 0) return null;

  const bestNormStart = pickBestCandidate(
    normFull,
    normCandidates,
    normExact.length,
    normPrefix,
    normSuffix,
  );
  const bestNormEnd = bestNormStart + normExact.length;
  const origStart = indexMap[bestNormStart];
  const lastCharOrig = indexMap[bestNormEnd - 1];
  if (origStart === undefined || lastCharOrig === undefined) return null;

  return { start: origStart, end: lastCharOrig + 1 };
}

interface TextNodeSpan {
  node: Text;
  start: number;
  end: number;
}

function collectTextNodes(container: HTMLElement): { fullText: string; spans: TextNodeSpan[] } {
  const ownerDoc = container.ownerDocument ?? document;
  const walker = ownerDoc.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const spans: TextNodeSpan[] = [];
  const chunks: string[] = [];
  let cursor = 0;

  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const len = textNode.data.length;
    if (len > 0) {
      spans.push({ node: textNode, start: cursor, end: cursor + len });
      chunks.push(textNode.data);
      cursor += len;
    }
    current = walker.nextNode();
  }

  return { fullText: chunks.join(''), spans };
}

function findNodePosition(
  spans: TextNodeSpan[],
  offset: number,
  isEnd: boolean,
): { node: Text; offset: number } | null {
  for (const span of spans) {
    if (isEnd ? offset <= span.end : offset < span.end) {
      return {
        node: span.node,
        offset: Math.max(0, Math.min(offset - span.start, span.node.data.length)),
      };
    }
  }
  const last = spans[spans.length - 1];
  if (last && offset >= last.end) {
    return { node: last.node, offset: last.node.data.length };
  }
  return null;
}

/**
 * Computes non-mutating overlay rectangles relative to `overlayHost`
 * for each persisted highlight locator inside `articleContainer`.
 */
export function computeHighlightOverlays(
  articleContainer: HTMLElement,
  overlayHost: HTMLElement,
  highlights: HighlightWithExplanations[],
): HighlightOverlayItem[] {
  if (highlights.length === 0) return [];

  const { fullText, spans } = collectTextNodes(articleContainer);
  if (!fullText || spans.length === 0) return [];

  const hostRect = overlayHost.getBoundingClientRect();
  const items: HighlightOverlayItem[] = [];

  for (const h of highlights) {
    const offsets = findLocatorOffsets(fullText, h);
    if (!offsets) continue;

    const startPos = findNodePosition(spans, offsets.start, false);
    const endPos = findNodePosition(spans, offsets.end, true);
    if (!startPos || !endPos) continue;

    const ownerDoc = articleContainer.ownerDocument ?? document;
    const range = ownerDoc.createRange();
    try {
      range.setStart(startPos.node, startPos.offset);
      range.setEnd(endPos.node, endPos.offset);
    } catch {
      continue;
    }

    const clientRects = Array.from(range.getClientRects()).filter(
      (r) => r.width > 1 && r.height > 1,
    );
    if (clientRects.length === 0) continue;

    items.push({
      highlightId: h.id,
      rects: clientRects.map((r) => ({
        top: r.top - hostRect.top,
        left: r.left - hostRect.left,
        width: r.width,
        height: r.height,
      })),
    });
  }

  return items;
}
