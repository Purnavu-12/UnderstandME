import express from 'express';
import fs from 'fs';
import type { DocumentPageSource } from '../shared/types.ts';
import type { DatabaseService } from './db.ts';
import { inspectEpubBuffer } from './epub.ts';
import { inspectPdfBuffer } from './pdf.ts';
import { isValidUuid } from './security.ts';
import type { StorageService } from './storage.ts';

const MAX_TEXT_SECTION_CHARS = 200_000;

export interface ExtractedDocumentPage {
  section: number;
  textContent: string;
  source: DocumentPageSource;
}

export function splitTextIntoSearchPages(
  format: 'txt' | 'md',
  text: string,
): ExtractedDocumentPage[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  if (format === 'txt') {
    return [
      {
        section: 0,
        textContent: trimmed.slice(0, MAX_TEXT_SECTION_CHARS),
        source: 'text',
      },
    ];
  }

  // Split Markdown by heading lines outside fenced code blocks so section numbers match TOC entries.
  const lines = text.split(/\r?\n/);
  const pages: ExtractedDocumentPage[] = [];
  let inFence = false;
  let fenceMarker = '';
  let currentSection = 0;
  let headingCounter = 0;
  let buffer: string[] = [];

  const flush = () => {
    const content = buffer.join('\n').trim();
    if (content.length > 0) {
      pages.push({
        section: currentSection,
        textContent: content.slice(0, MAX_TEXT_SECTION_CHARS),
        source: 'text',
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const trimmedStart = line.trimStart();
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
      buffer.push(line);
      continue;
    }

    if (!inFence) {
      const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmedStart);
      if (headingMatch && headingMatch[2].trim().length > 0) {
        if (buffer.some((l) => l.trim().length > 0)) {
          flush();
        }
        currentSection = headingCounter;
        headingCounter += 1;
        buffer.push(line);
        continue;
      }
    }

    buffer.push(line);
  }

  flush();
  if (pages.length === 0) {
    return [
      {
        section: 0,
        textContent: trimmed.slice(0, MAX_TEXT_SECTION_CHARS),
        source: 'text',
      },
    ];
  }
  return pages;
}

export async function backfillSearchIndex(options: {
  db: DatabaseService;
  storage: StorageService;
}): Promise<{ indexedDocs: number; indexedAnnotations: number }> {
  const { db, storage } = options;
  let indexedDocs = 0;

  const docs = db.listDocuments();
  for (const summary of docs) {
    if (db.countDocumentPages(summary.id) > 0) continue;
    const record = db.getDocumentById(summary.id);
    if (!record) continue;

    try {
      if (!storage.exists(record.storageKey)) continue;
      const absPath = storage.resolveSafePath(record.storageKey);
      const buffer = fs.readFileSync(absPath);

      if (record.format === 'pdf') {
        const parsed = await inspectPdfBuffer(buffer, `${record.title}.pdf`);
        if (parsed.pages.length > 0) {
          db.upsertDocumentPages(record.id, parsed.pages);
          indexedDocs += 1;
        }
      } else if (record.format === 'epub') {
        const parsed = await inspectEpubBuffer(buffer, `${record.title}.epub`);
        if (parsed.pages.length > 0) {
          db.upsertDocumentPages(record.id, parsed.pages);
          indexedDocs += 1;
        }
      } else {
        const text = buffer.toString('utf-8');
        const pages = splitTextIntoSearchPages(record.format, text);
        if (pages.length > 0) {
          db.upsertDocumentPages(record.id, pages);
          indexedDocs += 1;
        }
      }
    } catch (err) {
      console.error(`Search index backfill skipped for document ${record.id}:`, err);
    }
  }

  let indexedAnnotations = 0;
  try {
    indexedAnnotations = db.syncMissingAnnotationsToSearchIndex();
  } catch (err) {
    console.error('Search index annotation backfill error:', err);
  }

  return { indexedDocs, indexedAnnotations };
}

export function createSearchRouter(db: DatabaseService): express.Router {
  const router = express.Router();

  router.get('/', (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q : '';
    const trimmedQ = rawQ.trim();
    const rawDocId = typeof req.query.documentId === 'string' ? req.query.documentId.trim() : '';

    if (rawDocId && !isValidUuid(rawDocId)) {
      res.status(400).json({ error: 'Invalid documentId query parameter.' });
      return;
    }

    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;
    const limit = Number.isFinite(rawLimit)
      ? Math.min(50, Math.max(1, Math.trunc(rawLimit)))
      : 20;

    if (!trimmedQ) {
      res.json({ query: '', results: [] });
      return;
    }

    const results = db.search(trimmedQ, {
      documentId: rawDocId || undefined,
      limit,
    });

    res.json({ query: trimmedQ, results });
  });

  return router;
}
