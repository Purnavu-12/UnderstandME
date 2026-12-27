import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildMinimalEpub } from '../tests/fixtures/make-epub.ts';
import { createDatabase, type DatabaseService } from './db.ts';
import { createDocumentsRouter } from './documents.ts';
import { EpubParseError, inspectEpubBuffer } from './epub.ts';
import { hasZipMagicBytes, UploadValidationError, validateEpubUpload } from './security.ts';
import { createStorage, type StorageService } from './storage.ts';

describe('server/epub + Range streaming', () => {
  let tempDir: string;
  let storage: StorageService;
  let db: DatabaseService;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-m4-epub-'));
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

  it('parses valid 2-chapter EPUB metadata, spine count, and TOC', async () => {
    const epub = await buildMinimalEpub({
      title: 'Clarity Through Reading',
      author: 'Ada Lovelace',
    });

    expect(hasZipMagicBytes(epub)).toBe(true);
    const meta = await inspectEpubBuffer(epub, 'fallback.epub');
    expect(meta.title).toBe('Clarity Through Reading');
    expect(meta.author).toBe('Ada Lovelace');
    expect(meta.pageCount).toBe(2);
    expect(meta.toc).toEqual([
      { title: 'Chapter One: Feedback', level: 1, section: 0 },
      { title: 'Chapter Two: Leverage Points', level: 1, section: 1 },
    ]);
  });

  it('rejects fake EPUB, non-EPUB ZIP without mimetype, and path traversal inside container.xml', async () => {
    const fake = Buffer.from('not an epub file', 'utf-8');
    expect(hasZipMagicBytes(fake)).toBe(false);
    expect(() => validateEpubUpload('fake.epub', fake)).toThrow(UploadValidationError);

    const noMime = await buildMinimalEpub({ omitMimetype: true });
    await expect(inspectEpubBuffer(noMime, 'nomime.epub')).rejects.toThrow(EpubParseError);

    const traversal = await buildMinimalEpub({ containerRootfile: '../secret.opf' });
    await expect(inspectEpubBuffer(traversal, 'bad.epub')).rejects.toThrow(/traversal/i);

    const fd = new FormData();
    fd.append('file', new Blob([fake], { type: 'application/epub+zip' }), 'fake.epub');
    const res = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: fd });
    expect(res.status).toBe(400);
  });

  it('uploads EPUB, deduplicates, clamps progress 0..spineCount-1, and streams application/epub+zip with Range 206', async () => {
    const epub = await buildMinimalEpub();
    const makeForm = () => {
      const fd = new FormData();
      fd.append(
        'file',
        new Blob([new Uint8Array(epub)], { type: 'application/epub+zip' }),
        'guide.epub',
      );
      return fd;
    };

    const up1 = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: makeForm() });
    expect(up1.status).toBe(201);
    const j1 = await up1.json();
    expect(j1.deduplicated).toBe(false);
    expect(j1.document.format).toBe('epub');
    expect(j1.document.pageCount).toBe(2);

    const docId = j1.document.id;

    const up2 = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', body: makeForm() });
    expect(up2.status).toBe(200);
    expect((await up2.json()).deduplicated).toBe(true);

    const clamped = await fetch(`${baseUrl}/api/documents/${docId}/progress`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 99 }),
    });
    expect((await clamped.json()).document.progressSection).toBe(1);

    const full = await fetch(`${baseUrl}/api/documents/${docId}/file`);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('application/epub+zip');
    expect(full.headers.get('x-content-type-options')).toBe('nosniff');

    const ranged = await fetch(`${baseUrl}/api/documents/${docId}/file`, {
      headers: { Range: 'bytes=0-3' },
    });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('content-type')).toBe('application/epub+zip');
  });
});
