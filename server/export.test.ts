import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DocumentRecord, HighlightWithExplanations } from '../shared/types.ts';
import { createDatabase, type DatabaseService } from './db.ts';
import { createDocumentsRouter } from './documents.ts';
import { formatStudyPackMarkdown, safeExportFilename } from './export.ts';
import { createStorage, type StorageService } from './storage.ts';

describe('server/export', () => {
  it('formats Markdown study packs cleanly with headings, explanations, Q&A, and visual links', () => {
    const doc: DocumentRecord = {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Feedback Control',
      author: 'Ada Lovelace',
      format: 'epub',
      storageKey: 'uploads/11111111-1111-4111-8111-111111111111.epub',
      sha256: 'abc',
      byteSize: 1000,
      pageCount: 2,
      needsOcr: false,
      toc: [{ title: 'Chapter One: Feedback', level: 1, section: 0 }],
      progressSection: 0,
      progressPercent: 0,
      highlightCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      lastOpenedAt: null,
    };

    const highlights: HighlightWithExplanations[] = [
      {
        id: '22222222-2222-4222-8222-222222222222',
        documentId: doc.id,
        section: 0,
        exact: 'overshoot and oscillation',
        prefix: 'create ',
        suffix: ' when delayed',
        surroundingContext: 'Delayed feedback can create overshoot and oscillation.',
        createdAt: '2026-01-01T00:00:00.000Z',
        explanations: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            highlightId: '22222222-2222-4222-8222-222222222222',
            cacheKey: 'ck-text',
            modality: 'text',
            variant: 'standard',
            promptVersion: 'v1',
            contentMd: '### Direct Meaning in This Passage\nPassing the target repeatedly.',
            caption: null,
            assetUrl: null,
            visualPrompt: null,
            modelUsed: 'gemini-3.5-flash-lite',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: '44444444-4444-4444-8444-444444444444',
            highlightId: '22222222-2222-4222-8222-222222222222',
            cacheKey: 'ck-img',
            modality: 'image',
            variant: 'diagram',
            promptVersion: 'v1',
            contentMd: 'Oscillating wave diagram',
            caption: 'Delayed correction swings above and below the target.',
            assetUrl: '/api/assets/44444444-4444-4444-8444-444444444444',
            visualPrompt: 'clean diagram',
            modelUsed: 'gemini-3.1-flash-lite-image',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        messages: [
          {
            id: 'm1',
            highlightId: '22222222-2222-4222-8222-222222222222',
            role: 'user',
            contentMd: 'What causes overshoot?',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'm2',
            highlightId: '22222222-2222-4222-8222-222222222222',
            role: 'assistant',
            contentMd: 'Long delays between sensing and correction.',
            createdAt: '2026-01-01T00:00:01.000Z',
          },
        ],
      },
    ];

    const md = formatStudyPackMarkdown(doc, highlights, '2026-12-27T00:00:00.000Z');
    expect(md).toContain('# Feedback Control — Study Pack');
    expect(md).toContain('- **Author**: Ada Lovelace');
    expect(md).toContain('## Chapter One: Feedback');
    expect(md).toContain('> overshoot and oscillation');
    expect(md).toContain('### Explanation (Standard)');
    expect(md).toContain('**Question:** What causes overshoot?');
    expect(md).toContain('**Answer:** Long delays between sensing and correction.');
    expect(md).toContain('![Oscillating wave diagram](/api/assets/44444444-4444-4444-8444-444444444444)');
    expect(safeExportFilename('Feedback Control: Part 1!')).toBe('feedback-control-part-1-notes.md');
  });

  describe('GET /api/documents/:id/export.md', () => {
    let tempDir: string;
    let storage: StorageService;
    let db: DatabaseService;
    let server: http.Server;
    let baseUrl: string;

    beforeEach(async () => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-m4-export-'));
      storage = createStorage(tempDir);
      storage.ensureStorageReady();
      db = createDatabase(path.join(tempDir, 'understandme.sqlite'));
      const app = express();
      app.use('/api/documents', createDocumentsRouter(db, storage));
      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    afterEach(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('returns attachment headers and handles invalid/missing UUIDs', async () => {
      expect((await fetch(`${baseUrl}/api/documents/not-a-uuid/export.md`)).status).toBe(400);
      expect((await fetch(`${baseUrl}/api/documents/${crypto.randomUUID()}/export.md`)).status).toBe(404);

      const id = crypto.randomUUID();
      db.insertDocument({
        id,
        title: 'Export Test Book',
        format: 'md',
        storageKey: `uploads/${id}.md`,
        sha256: 'deadbeef',
        byteSize: 10,
        toc: [],
      });
      const h = db.insertHighlight({
        documentId: id,
        section: 0,
        exact: 'test phrase',
        prefix: '',
        suffix: '',
        surroundingContext: 'test phrase',
      });
      db.insertExplanation({
        highlightId: h.id,
        cacheKey: 'ck-export-1',
        modality: 'text',
        variant: 'simple',
        promptVersion: 'v1',
        contentMd: 'Simple explanation text.',
        caption: null,
        assetKey: null,
        visualPrompt: null,
        modelUsed: 'gemini-3.5-flash-lite',
      });

      const res = await fetch(`${baseUrl}/api/documents/${id}/export.md`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(res.headers.get('content-disposition')).toBe(
        'attachment; filename="export-test-book-notes.md"',
      );
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      const body = await res.text();
      expect(body).toContain('> test phrase');
      expect(body).toContain('Simple explanation text.');
    });

    it('exports portable ZIP study pack with notes.md and bundled assets', async () => {
      expect((await fetch(`${baseUrl}/api/documents/not-a-uuid/export.zip`)).status).toBe(400);
      expect((await fetch(`${baseUrl}/api/documents/${crypto.randomUUID()}/export.zip`)).status).toBe(404);

      const id = crypto.randomUUID();
      const pngBytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]);
      const assetKey = storage.writeFileAtomic('assets', `${crypto.randomUUID()}.png`, pngBytes);

      db.insertDocument({
        id,
        title: 'ZIP Test Book',
        format: 'md',
        storageKey: `uploads/${id}.md`,
        sha256: 'zipdeadbeef',
        byteSize: 20,
        toc: [],
      });
      const h = db.insertHighlight({
        documentId: id,
        section: 0,
        exact: 'feedback diagram phrase',
        prefix: '',
        suffix: '',
        surroundingContext: 'feedback diagram phrase context',
      });
      const imgExp = db.insertExplanation({
        highlightId: h.id,
        cacheKey: 'ck-zip-img-1',
        modality: 'image',
        variant: 'diagram',
        promptVersion: 'v1',
        contentMd: 'Diagram alt text',
        caption: 'Feedback loop schematic.',
        assetKey,
        visualPrompt: 'minimal diagram',
        modelUsed: 'gemini-3.1-flash-lite-image',
      });

      const res = await fetch(`${baseUrl}/api/documents/${id}/export.zip`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/zip');
      expect(res.headers.get('content-disposition')).toBe(
        'attachment; filename="zip-test-book-study-pack.zip"',
      );
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');

      const zipBytes = new Uint8Array(await res.arrayBuffer());
      const zipJs = await import('@zip.js/zip.js');
      zipJs.configure({ useWebWorkers: false });
      const reader = new zipJs.ZipReader(new zipJs.Uint8ArrayReader(zipBytes));
      try {
        const entries = await reader.getEntries();
        const names = entries.map((e) => e.filename).sort();
        expect(names).toEqual([`assets/${imgExp.id}.png`, 'notes.md']);

        const notesEntry = entries.find((e) => e.filename === 'notes.md');
        if (!notesEntry || notesEntry.directory || typeof notesEntry.getData !== 'function') {
          throw new Error('Missing notes.md file entry');
        }
        const notesText = await notesEntry.getData(new zipJs.TextWriter());
        expect(notesText).toContain(`![Diagram alt text](./assets/${imgExp.id}.png)`);
        expect(notesText).not.toContain(`/api/assets/${imgExp.id}`);

        const assetEntry = entries.find((e) => e.filename === `assets/${imgExp.id}.png`);
        if (!assetEntry || assetEntry.directory || typeof assetEntry.getData !== 'function') {
          throw new Error('Missing bundled asset file entry');
        }
        const extractedBytes = await assetEntry.getData(new zipJs.Uint8ArrayWriter());
        expect(Buffer.from(extractedBytes).equals(pngBytes)).toBe(true);
      } finally {
        await reader.close();
      }
    });
  });
});
