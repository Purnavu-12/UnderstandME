import { describe, expect, it } from 'vitest';
import type { HighlightWithExplanations } from '../../shared/types.ts';
import { computeReadingProgress } from '../lib/book-cover.ts';
import { findCachedExplanation } from './usePassageCompanion.ts';

describe('Wave 1 companion cache reuse & reading progress', () => {
  const sampleHighlight: HighlightWithExplanations = {
    id: 'h-1',
    documentId: 'd-1',
    section: 0,
    exact: 'negative feedback loop',
    prefix: 'a ',
    suffix: ' stabilizes',
    surroundingContext: 'A negative feedback loop stabilizes output.',
    createdAt: '2026-01-01T00:00:00.000Z',
    explanations: [
      {
        id: 'e-simple',
        highlightId: 'h-1',
        cacheKey: 'ck-simple',
        modality: 'text',
        variant: 'simple',
        promptVersion: 'v1',
        contentMd: 'Simple cached answer.',
        caption: null,
        assetUrl: null,
        visualPrompt: null,
        modelUsed: 'gemini-3.5-flash-lite',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'e-diagram',
        highlightId: 'h-1',
        cacheKey: 'ck-diagram',
        modality: 'image',
        variant: 'diagram',
        promptVersion: 'v1',
        contentMd: 'Diagram description',
        caption: 'Feedback loop diagram',
        assetUrl: '/api/assets/e-diagram',
        visualPrompt: 'clean diagram',
        modelUsed: 'gemini-3.1-flash-lite-image',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    messages: [],
  };

  it('reuses cached text and image variants instantly by highlightId or locator', () => {
    const byId = {
      highlightId: 'h-1',
      locator: {
        section: 0,
        exact: 'negative feedback loop',
        prefix: 'a ',
        suffix: ' stabilizes',
      },
      surroundingContext: sampleHighlight.surroundingContext,
    };

    expect(findCachedExplanation([sampleHighlight], byId, 'text', 'simple')?.contentMd).toBe(
      'Simple cached answer.',
    );
    expect(findCachedExplanation([sampleHighlight], byId, 'text', 'technical')).toBeNull();
    expect(findCachedExplanation([sampleHighlight], byId, 'image', 'diagram')?.assetUrl).toBe(
      '/api/assets/e-diagram',
    );
    expect(findCachedExplanation([sampleHighlight], byId, 'image', 'metaphor')).toBeNull();

    // Matches by locator when highlightId is not yet attached to activeContext
    const byLocator = { ...byId, highlightId: null };
    expect(findCachedExplanation([sampleHighlight], byLocator, 'text', 'simple')?.id).toBe(
      'e-simple',
    );
  });

  it('computes TXT/MD reading progress from persisted progressPercent', () => {
    expect(
      computeReadingProgress({ format: 'txt', progressSection: 0, progressPercent: 0, pageCount: null }),
    ).toEqual({ ratio: 0, label: 'Unread' });

    expect(
      computeReadingProgress({ format: 'txt', progressSection: 0, progressPercent: 0.52, pageCount: null }),
    ).toEqual({ ratio: 0.52, label: '52% read' });

    expect(
      computeReadingProgress({ format: 'md', progressSection: 1, progressPercent: 0.995, pageCount: null }),
    ).toEqual({ ratio: 1, label: 'Finished' });
  });
});
