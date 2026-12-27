import express from 'express';
import fs from 'fs';
import http from 'http';
import { DatabaseSync } from 'node:sqlite';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildMinimalPdf } from '../tests/fixtures/make-pdf.ts';
import { createDatabase, type DatabaseService } from './db.ts';
import { createDocumentsRouter } from './documents.ts';
import { inspectPdfBuffer, PdfParseError } from './pdf.ts';
import { hasPdfMagicBytes, UploadValidationError, validatePdfUpload } from './security.ts';
import { createStorage, type StorageService } from './storage.ts';

describe('server/pdf + M3 migration + Range streaming', () => {
  let tempDir: string;
  let storage: StorageService;
  let db: DatabaseService;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-m3-test-'));
    storage = createStorage(tempDir);
    storage.ensureStorageReady();
    db = createDatabase(path.join(tempDir, 'understandme.sqlite'));

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/documents', createDocumentsRouter(db, storage));

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('validates PDF magic bytes and rejects fake or corrupt PDFs', async () => {
    const fakePdf = Buffer.from('Not actually a PDF file', 'utf-8');
    expect(hasPdfMagicBytes(fakePdf)).toBe(false);
    expect(() => validatePdfUpload('fake.pdf', fakePdf)).toThrow(UploadValidationError);

    const corrupt = Buffer.from('%PDF-1.4\ncorrupted garbage bytes', 'utf-8');
    expect(hasPdfMagicBytes(corrupt)).toBe(true);
    await expect(inspectPdfBuffer(corrupt, 'corrupt.pdf')).rejects.toThrow(PdfParseError);

    const fd = new FormData();
    fd.append('file', new Blob([fakePdf], { type: 'application/pdf' }), 'fake.pdf');
    const res = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: fd });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/%PDF-/);
  });

  it('extracts metadata/pageCount/needsOcr for real 2-page PDF and blank scanned-style PDF', async () => {
    const textPdf = buildMinimalPdf({
      title: 'Systems Thinking Primer',
      author: 'Ada Lovelace',
      pages: [
        [
          'Feedback loops stabilize systems when measurements arrive quickly.',
          'Delayed signals cause overshoot and persistent oscillation.',
        ],
        [
          'Stocks accumulate flows over time and create system inertia.',
          'Small structural changes often produce larger effects than tuning parameters.',
        ],
      ],
    });

    const parsed = await inspectPdfBuffer(textPdf, 'fallback.pdf');
    expect(parsed.pageCount).toBe(2);
    expect(parsed.title).toBe('Systems Thinking Primer');
    expect(parsed.author).toBe('Ada Lovelace');
    expect(parsed.needsOcr).toBe(false);

    const blankPdf = buildMinimalPdf({
      pages: [[], []],
    });
    const parsedBlank = await inspectPdfBuffer(blankPdf, 'scanned-doc.pdf');
    expect(parsedBlank.pageCount).toBe(2);
    expect(parsedBlank.title).toBe('scanned doc');
    expect(parsedBlank.needsOcr).toBe(true);
  });

  it('uploads PDF, deduplicates, clamps progress 1..pageCount, and streams with nosniff + HTTP Range', async () => {
    const textPdf = buildMinimalPdf({
      title: 'Range Stream Test',
      pages: [
        ['Page one contains enough readable text to avoid OCR flagging in UnderstandME.'],
        ['Page two also contains ample readable text for pagination and progress tests.'],
      ],
    });

    const makeForm = () => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(textPdf)], { type: 'application/pdf' }), 'primer.pdf');
      return fd;
    };

    const up1 = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: makeForm() });
    expect(up1.status).toBe(201);
    const json1 = await up1.json();
    expect(json1.deduplicated).toBe(false);
    expect(json1.document.pageCount).toBe(2);
    expect(json1.document.needsOcr).toBe(false);
    expect(json1.document.progressSection).toBe(1);

    const docId = json1.document.id;

    // Duplicate upload deduplicates cleanly
    const up2 = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: makeForm() });
    expect(up2.status).toBe(200);
    expect((await up2.json()).deduplicated).toBe(true);

    // Clamp progress to 1..pageCount
    const tooHigh = await fetch(`${baseUrl}/api/documents/${docId}/progress`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 99 }),
    });
    expect((await tooHigh.json()).document.progressSection).toBe(2);

    const tooLow = await fetch(`${baseUrl}/api/documents/${docId}/progress`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 0 }),
    });
    expect((await tooLow.json()).document.progressSection).toBe(1);

    // Stream full PDF + HTTP Range check
    const full = await fetch(`${baseUrl}/api/documents/${docId}/file`);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('application/pdf');
    expect(full.headers.get('x-content-type-options')).toBe('nosniff');

    const ranged = await fetch(`${baseUrl}/api/documents/${docId}/file`, {
      headers: { Range: 'bytes=0-7' },
    });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('content-type')).toBe('application/pdf');
    expect(await ranged.text()).toBe('%PDF-1.4');
  });

  it('migrates a pre-M3 SQLite database missing documents.needs_ocr without data loss', () => {
    const legacyDbPath = path.join(tempDir, 'legacy.sqlite');
    const rawDb = new DatabaseSync(legacyDbPath);
    rawDb.exec(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT,
        format TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        sha256 TEXT NOT NULL UNIQUE,
        byte_size INTEGER NOT NULL,
        page_count INTEGER,
        toc_json TEXT NOT NULL DEFAULT '[]',
        progress_section INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        last_opened_at TEXT
      );
      INSERT INTO documents (id, title, format, storage_key, sha256, byte_size, toc_json, progress_section, created_at)
      VALUES ('11111111-1111-4111-8111-111111111111', 'Old Note', 'md', 'uploads/11111111-1111-4111-8111-111111111111.md', 'abc', 12, '[]', 0, '2026-01-01T00:00:00.000Z');
    `);
    rawDb.close();

    const migrated = createDatabase(legacyDbPath);
    try {
      const docs = migrated.listDocuments();
      expect(docs).toHaveLength(1);
      expect(docs[0].title).toBe('Old Note');
      expect(docs[0].needsOcr).toBe(false);
    } finally {
      migrated.close();
    }
  });
});
