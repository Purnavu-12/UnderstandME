/**
 * Deterministically maps 1-indexed Markdown heading source lines to sequential
 * TOC section indices (0, 1, 2, ...), skipping fenced code blocks.
 * Matches server/security.ts heading extraction without mutable render counters.
 */
export function buildHeadingLineToSectionMap(markdown: string): Map<number, number> {
  const lines = markdown.split(/\r?\n/);
  const map = new Map<number, number>();
  let inFence = false;
  let fenceMarker = '';
  let sectionIndex = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmedStart = lines[i].trimStart();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmedStart);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceMarker = marker;
      } else if (marker === fenceMarker) {
        inFence = false;
        fenceMarker = '';
      }
      continue;
    }

    if (inFence) continue;

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmedStart);
    if (headingMatch && headingMatch[2].trim().length > 0) {
      map.set(i + 1, sectionIndex);
      sectionIndex += 1;
    }
  }

  return map;
}
