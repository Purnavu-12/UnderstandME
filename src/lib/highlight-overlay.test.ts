import { describe, expect, it } from 'vitest';
import { findLocatorOffsets } from './highlight-overlay.ts';

describe('src/lib/highlight-overlay', () => {
  it('finds exact single occurrences cleanly', () => {
    const text = 'Alpha beta gamma delta epsilon.';
    const range = findLocatorOffsets(text, {
      exact: 'gamma delta',
      prefix: 'beta ',
      suffix: ' epsilon',
    });
    expect(range).toEqual({ start: 11, end: 22 });
    expect(text.slice(range!.start, range!.end)).toBe('gamma delta');
  });

  it('disambiguates repeated phrases using prefix and suffix', () => {
    const text =
      'First context has deep focus here. Second context also has deep focus nearby.';
    const second = findLocatorOffsets(text, {
      exact: 'deep focus',
      prefix: 'also has ',
      suffix: ' nearby.',
    });
    expect(second).not.toBeNull();
    expect(text.slice(second!.start - 9, second!.end + 8)).toBe('also has deep focus nearby.');
  });

  it('falls back to whitespace-normalized matching across line breaks', () => {
    const text = 'Attention\n  shapes   durable\nmental models.';
    const match = findLocatorOffsets(text, {
      exact: 'shapes durable mental models',
      prefix: 'Attention ',
      suffix: '.',
    });
    expect(match).not.toBeNull();
    expect(text.slice(match!.start, match!.end)).toBe('shapes   durable\nmental models');
  });

  it('returns null when locator text is absent', () => {
    expect(
      findLocatorOffsets('Short sample text.', {
        exact: 'missing phrase',
        prefix: '',
        suffix: '',
      }),
    ).toBeNull();
  });
});
