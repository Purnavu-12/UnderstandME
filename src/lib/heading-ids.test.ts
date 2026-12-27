import { describe, expect, it } from 'vitest';
import { buildHeadingLineToSectionMap } from './heading-ids.ts';

describe('src/lib/heading-ids', () => {
  it('assigns stable sequential section indices ignoring fenced code blocks', () => {
    const md = [
      '# Title',
      '',
      'Intro text.',
      '',
      '```md',
      '# Ignored Heading',
      '```',
      '',
      '## Section One',
      '### Subsection A',
      '## Section Two',
    ].join('\n');

    const first = buildHeadingLineToSectionMap(md);
    const second = buildHeadingLineToSectionMap(md);

    expect(Array.from(first.entries())).toEqual([
      [1, 0],
      [9, 1],
      [10, 2],
      [11, 3],
    ]);
    // Pure determinism across repeated render passes / StrictMode double-renders
    expect(Array.from(second.entries())).toEqual(Array.from(first.entries()));
  });
});
