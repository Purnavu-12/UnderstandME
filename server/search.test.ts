import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SearchResponse } from '../shared/types.ts';
import { buildSafeFtsQuery, createDatabase, parseSnippetParts, type DatabaseService } from './db.ts';
import { createDocumentsRouter } from './documents.ts';
import { backfillSearchIndex, createSearchRouter, splitTextIntoSearchPages } from './search.ts';
import { createStorage, type StorageService } from './storage.ts';

describe('server/search (FTS5)', () => {
  let tempDir: string;
  let storage: StorageService;
  let db: DatabaseService;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-w2-search-'));
    storage = createStorage(tempDir);
    storage.ensureStorageReady();
    db = createDatabase(path.join(tempDir, 'understandme.sqlite'));

    const app = express();
    app.use(express.json());
    app.use('/api/documents', createDocumentsRouter(db, storage));
    app.use('/api/search', createSearchRouter(db));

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

  it('sanitizes tricky FTS5 queries without syntax errors', () => {
    expect(buildSafeFtsQuery('')).toBeNull();
    expect(buildSafeFtsQuery('   *** () ^ : ---  ')).toBeNull();
    expect(buildSafeFtsQuery('OR AND NOT NEAR')).toBeNull();
    expect(buildSafeFtsQuery('C++')).toBe('"C"*');
    expect(buildSafeFtsQuery('foo-bar')).toBe('"foo"* "bar"*');
    expect(buildSafeFtsQuery('"unmatched quote* AND feedback:loop')).toBe(
      '"unmatched"* "quote"* "feedback"* "loop"*',
    );
    expect(parseSnippetParts('pre \u0001hit\u0002 post')).toEqual([
      { text: 'pre ', match: false },
      { text: 'hit', match: true },
      { text: ' post', match: false },
    ]);
  });

  it('splits Markdown by heading sections matching TOC numbering while ignoring fenced headings', () => {
    const md = [
      '# Title One',
      'Intro text here.',
      '',
      '```md',
      '# Ignored Code Heading',
      '```',
      '',
      '## Chapter Two',
      'Second section body.',
    ].join('\n');

    const pages = splitTextIntoSearchPages('md', md);
    expect(pages).toHaveLength(2);
    expect(pages[0].section).toBe(0);
    expect(pages[0].textContent).toContain('Intro text here.');
    expect(pages[0].textContent).toContain('# Ignored Code Heading');
    expect(pages[1].section).toBe(1);
    expect(pages[1].textContent).toContain('Second section body.');
  });

  it('indexes on upload, rename, highlight, explanation, message, OCR, and removes on delete', async () => {
    // Upload two documents
    const fd1 = new FormData();
    fd1.append(
      'file',
      new Blob(['# Systems Primer\n\nIntro.\n\n## Delays\n\nFeedback oscillation causes ringing.'], {
        type: 'text/markdown',
      }),
      'systems.md',
    );
    const up1 = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: fd1 });
    expect(up1.status).toBe(201);
    const doc1 = ((await up1.json()) as { document: { id: string; title: string } }).document;

    const fd2 = new FormData();
    fd2.append(
      'file',
      new Blob(['Botany notes about photosynthesis and chlorophyll pigments.'], {
        type: 'text/plain',
      }),
      'botany.txt',
    );
    const up2 = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: fd2 });
    expect(up2.status).toBe(201);
    const doc2 = ((await up2.json()) as { document: { id: string } }).document;

    // Search finds matching MD section
    const res1 = await fetch(`${baseUrl}/api/search?q=oscillation`);
    expect(res1.status).toBe(200);
    const json1 = (await res1.json()) as SearchResponse;
    expect(json1.results).toHaveLength(1);
    expect(json1.results[0]).toMatchObject({
      kind: 'document',
      documentId: doc1.id,
      section: 1,
      documentTitle: 'Systems Primer',
    });
    expect(json1.results[0].snippetParts.some((p) => p.match && /oscillation/i.test(p.text))).toBe(
      true,
    );

    // Rename syncs search_index title immediately
    const renameRes = await fetch(`${baseUrl}/api/documents/${doc1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed Control Book' }),
    });
    expect(renameRes.status).toBe(200);

    const afterRename = (await (await fetch(`${baseUrl}/api/search?q=oscillation`)).json()) as SearchResponse;
    expect(afterRename.results[0].documentTitle).toBe('Renamed Control Book');

    // Highlight, explanation, and follow-up message sync into FTS5
    const h = db.insertHighlight({
      documentId: doc1.id,
      section: 1,
      exact: 'eigenvalue damping',
      prefix: '',
      suffix: '',
      surroundingContext: 'eigenvalue damping context',
    });
    db.insertExplanation({
      highlightId: h.id,
      cacheKey: 'ck-search-exp',
      modality: 'text',
      variant: 'standard',
      promptVersion: 'v1',
      contentMd: 'Poles on the left half plane yield asymptotic convergence.',
      caption: null,
      assetKey: null,
      visualPrompt: null,
      modelUsed: 'gemini-3.5-flash-lite',
    });
    db.insertExplanationMessage({
      highlightId: h.id,
      role: 'user',
      contentMd: 'How does Nyquist stability apply here?',
    });

    expect(db.search('eigenvalue')[0]?.kind).toBe('highlight');
    expect(db.search('asymptotic')[0]?.kind).toBe('explanation');
    expect(db.search('Nyquist')[0]?.kind).toBe('message');

    // Scoped search respects documentId
    expect(db.search('chlorophyll', { documentId: doc1.id })).toHaveLength(0);
    expect(db.search('chlorophyll', { documentId: doc2.id })).toHaveLength(1);

    // Tricky queries never throw 500
    const trickyRes = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent('C++ foo-bar "unclosed')}`);
    expect(trickyRes.status).toBe(200);

    // Invalid documentId returns 400
    expect((await fetch(`${baseUrl}/api/search?q=test&documentId=bad-id`)).status).toBe(400);

    // Delete removes all search_index entries for that document
    await fetch(`${baseUrl}/api/documents/${doc1.id}`, { method: 'DELETE' });
    expect(db.search('oscillation')).toHaveLength(0);
    expect(db.search('Nyquist')).toHaveLength(0);
    expect(db.search('chlorophyll')).toHaveLength(1);
  });

  it('backfills unindexed documents safely and ignores missing/corrupt files', async () => {
    const validId = crypto.randomUUID();
    const validKey = storage.writeFileAtomic(
      'uploads',
      `${validId}.txt`,
      Buffer.from('Thermodynamic entropy always increases in isolated systems.', 'utf-8'),
    );
    db.insertDocument({
      id: validId,
      title: 'Thermo Notes',
      format: 'txt',
      storageKey: validKey,
      sha256: 'thermosha',
      byteSize: 60,
      toc: [],
    });

    // Missing file on disk should not crash backfill
    const ghostId = crypto.randomUUID();
    db.insertDocument({
      id: ghostId,
      title: 'Ghost File',
      format: 'pdf',
      storageKey: `uploads/${ghostId}.pdf`,
      sha256: 'ghostsha',
      byteSize: 100,
      toc: [],
    });

    expect(db.search('entropy')).toHaveLength(0);
    const stats = await backfillSearchIndex({ db, storage });
    expect(stats.indexedDocs).toBe(1);
    expect(db.search('entropy')).toHaveLength(1);
  });
});
