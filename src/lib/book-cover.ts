import type { DocumentFormat } from '../../shared/types.ts';

export interface BookCoverPalette {
  name: string;
  bg: string;
  bgDeep: string;
  ink: string;
  muted: string;
  rule: string;
  accent: string;
}

const PALETTES: BookCoverPalette[] = [
  {
    name: 'forest',
    bg: '#1F3A32',
    bgDeep: '#152923',
    ink: '#F2EDE2',
    muted: 'rgba(242, 237, 226, 0.68)',
    rule: 'rgba(242, 237, 226, 0.22)',
    accent: '#FAE125',
  },
  {
    name: 'oxblood',
    bg: '#4A2125',
    bgDeep: '#351619',
    ink: '#F5EDE4',
    muted: 'rgba(245, 237, 228, 0.68)',
    rule: 'rgba(245, 237, 228, 0.22)',
    accent: '#F5D62F',
  },
  {
    name: 'slate',
    bg: '#233040',
    bgDeep: '#17212C',
    ink: '#EDF0F4',
    muted: 'rgba(237, 240, 244, 0.66)',
    rule: 'rgba(237, 240, 244, 0.22)',
    accent: '#F5D93B',
  },
  {
    name: 'ochre',
    bg: '#6E4C1E',
    bgDeep: '#523713',
    ink: '#FAF3E3',
    muted: 'rgba(250, 243, 227, 0.72)',
    rule: 'rgba(250, 243, 227, 0.24)',
    accent: '#FAE125',
  },
  {
    name: 'ink',
    bg: '#1E1D1A',
    bgDeep: '#12110F',
    ink: '#EFEAE0',
    muted: 'rgba(239, 234, 224, 0.64)',
    rule: 'rgba(239, 234, 224, 0.2)',
    accent: '#FAE125',
  },
  {
    name: 'sage',
    bg: '#3B4A3E',
    bgDeep: '#2A362C',
    ink: '#F4F1E8',
    muted: 'rgba(244, 241, 232, 0.68)',
    rule: 'rgba(244, 241, 232, 0.22)',
    accent: '#FAE125',
  },
  {
    name: 'umber',
    bg: '#4A3628',
    bgDeep: '#35261B',
    ink: '#F6EFE6',
    muted: 'rgba(246, 239, 230, 0.68)',
    rule: 'rgba(246, 239, 230, 0.22)',
    accent: '#F5D62F',
  },
  {
    name: 'indigo',
    bg: '#282C4A',
    bgDeep: '#1B1E35',
    ink: '#EEF0F7',
    muted: 'rgba(238, 240, 247, 0.68)',
    rule: 'rgba(238, 240, 247, 0.22)',
    accent: '#F5D93B',
  },
];

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getBookCoverPalette(title: string, id: string): BookCoverPalette {
  const hash = hashString(`${title}::${id}`);
  return PALETTES[hash % PALETTES.length];
}

export function getCoverMotifIndex(title: string, id: string): 0 | 1 | 2 | 3 {
  return (hashString(`motif::${title}::${id}`) % 4) as 0 | 1 | 2 | 3;
}

export function computeReadingProgress(doc: {
  format: DocumentFormat;
  progressSection: number;
  progressPercent?: number;
  pageCount: number | null;
}): { ratio: number; label: string } {
  if (doc.format === 'pdf') {
    if (doc.pageCount && doc.pageCount > 0) {
      const current = Math.min(Math.max(1, doc.progressSection || 1), doc.pageCount);
      const ratio = current / doc.pageCount;
      return { ratio, label: `Page ${current} of ${doc.pageCount}` };
    }
    return { ratio: doc.progressSection > 0 ? 0.1 : 0, label: doc.progressSection > 0 ? `Page ${doc.progressSection}` : 'Ready' };
  }

  if (doc.format === 'epub') {
    if (doc.pageCount && doc.pageCount > 0) {
      const current = Math.min(Math.max(0, doc.progressSection), doc.pageCount - 1) + 1;
      const ratio = current / doc.pageCount;
      return { ratio, label: `Ch. ${current} of ${doc.pageCount}` };
    }
    return { ratio: doc.progressSection > 0 ? 0.15 : 0, label: `Ch. ${doc.progressSection + 1}` };
  }

  // TXT / MD
  if (typeof doc.progressPercent === 'number' && Number.isFinite(doc.progressPercent) && doc.progressPercent > 0) {
    const pct = Math.max(0, Math.min(1, doc.progressPercent));
    if (pct >= 0.99) {
      return { ratio: 1, label: 'Finished' };
    }
    return { ratio: pct, label: `${Math.round(pct * 100)}% read` };
  }
  if (doc.progressSection > 0) {
    return { ratio: Math.min(0.95, 0.18 + doc.progressSection * 0.12), label: `Section ${doc.progressSection + 1}` };
  }
  return { ratio: 0, label: 'Unread' };
}
