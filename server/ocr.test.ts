import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIClient } from './ai.ts';
import { createDatabase, type DatabaseService } from './db.ts';
import { createOcrRouter } from './ocr.ts';

const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]).toString('base64');

describe('server/ocr', () => {
  let tempDir: string;
  let db: DatabaseService;
  let server: http.Server;
  let baseUrl: string;
  let generateContentMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-w2-ocr-'));
    db = createDatabase(path.join(tempDir, 'understandme.sqlite'));
    generateContentMock = vi.fn().mockResolvedValue({
      text: 'Transcribed archival theorem about harmonic oscillators.',
    });
    const fakeAI: AIClient = {
      models: {
        generateContent: generateContentMock as unknown as AIClient['models']['generateContent'],
        generateContentStream: vi.fn() as unknown as AIClient['models']['generateContentStream'],
      },
    };

    const app = express();
    app.use(express.json({ limit: '6mb' }));
    app.use('/api/documents', createOcrRouter({ db, getAIClient: () => fakeAI }));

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

  it('transcribes a scanned PDF page, caches in document_pages, and indexes into FTS5', async () => {
    const docId = crypto.randomUUID();
    db.insertDocument({
      id: docId,
      title: 'Scanned Physics Book',
      format: 'pdf',
      storageKey: `uploads/${docId}.pdf`,
      sha256: 'scannedpdfsha',
      byteSize: 2048,
      pageCount: 3,
      needsOcr: true,
      toc: [],
    });

    // Initially uncached
    const initialGet = (await (
      await fetch(`${baseUrl}/api/documents/${docId}/pages/2/ocr`)
    ).json()) as { text: string | null; cached: boolean };
    expect(initialGet).toEqual({ page: 2, text: null, cached: false });

    // First POST runs mocked Gemini call
    const firstPost = await fetch(`${baseUrl}/api/documents/${docId}/pages/2/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: VALID_PNG_BASE64, mimeType: 'image/png' }),
    });
    expect(firstPost.status).toBe(200);
    const firstJson = (await firstPost.json()) as { page: number; text: string; cached: boolean };
    expect(firstJson).toEqual({
      page: 2,
      text: 'Transcribed archival theorem about harmonic oscillators.',
      cached: false,
    });
    expect(generateContentMock).toHaveBeenCalledTimes(1);

    // Immediately searchable in FTS5!
    const hits = db.search('harmonic oscillators', { documentId: docId });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind: 'document', documentId: docId, section: 2 });

    // Second POST hits SQLite cache with zero extra Gemini call
    const secondPost = await fetch(`${baseUrl}/api/documents/${docId}/pages/2/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: VALID_PNG_BASE64, mimeType: 'image/png' }),
    });
    expect(secondPost.status).toBe(200);
    expect(await secondPost.json()).toEqual({
      page: 2,
      text: 'Transcribed archival theorem about harmonic oscillators.',
      cached: true,
    });
    expect(generateContentMock).toHaveBeenCalledTimes(1);

    // GET returns cached text
    const cachedGet = (await (
      await fetch(`${baseUrl}/api/documents/${docId}/pages/2/ocr`)
    ).json()) as { page: number; text: string; cached: boolean };
    expect(cachedGet.cached).toBe(true);
    expect(cachedGet.text).toContain('harmonic oscillators');
  });

  it('rejects invalid image magic bytes, oversized images, and non-PDF documents', async () => {
    const pdfId = crypto.randomUUID();
    db.insertDocument({
      id: pdfId,
      title: 'PDF Doc',
      format: 'pdf',
      storageKey: `uploads/${pdfId}.pdf`,
      sha256: 'pdfdocsha2',
      byteSize: 1000,
      pageCount: 2,
      needsOcr: true,
      toc: [],
    });

    const txtId = crypto.randomUUID();
    db.insertDocument({
      id: txtId,
      title: 'TXT Doc',
      format: 'txt',
      storageKey: `uploads/${txtId}.txt`,
      sha256: 'txtdocsha2',
      byteSize: 100,
      toc: [],
    });

    // Wrong magic bytes (plain text pretending to be PNG)
    const badMagic = await fetch(`${baseUrl}/api/documents/${pdfId}/pages/1/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: Buffer.from('not really a png image at all').toString('base64'),
        mimeType: 'image/png',
      }),
    });
    expect(badMagic.status).toBe(400);

    // Non-PDF document rejected
    const nonPdf = await fetch(`${baseUrl}/api/documents/${txtId}/pages/1/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: VALID_PNG_BASE64, mimeType: 'image/png' }),
    });
    expect(nonPdf.status).toBe(400);

    // Oversized image (> 4 MB decoded) rejected with 413
    const hugePng = Buffer.alloc(4 * 1024 * 1024 + 64, 0x01);
    hugePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const tooLarge = await fetch(`${baseUrl}/api/documents/${pdfId}/pages/1/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: hugePng.toString('base64'),
        mimeType: 'image/png',
      }),
    });
    expect(tooLarge.status).toBe(413);

    // Missing document returns 404
    const missing = await fetch(`${baseUrl}/api/documents/${crypto.randomUUID()}/pages/1/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: VALID_PNG_BASE64, mimeType: 'image/png' }),
    });
    expect(missing.status).toBe(404);
  });

  it('formats 429 quota errors via extractFriendlyAiError', async () => {
    const pdfId = crypto.randomUUID();
    db.insertDocument({
      id: pdfId,
      title: 'Quota Test PDF',
      format: 'pdf',
      storageKey: `uploads/${pdfId}.pdf`,
      sha256: 'quotatestpdfsha',
      byteSize: 1000,
      pageCount: 1,
      needsOcr: true,
      toc: [],
    });

    generateContentMock.mockRejectedValueOnce(
      new Error(
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded, limit: 0, model: gemini-3.5-flash-lite',
          },
        }),
      ),
    );

    const res = await fetch(`${baseUrl}/api/documents/${pdfId}/pages/1/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: VALID_PNG_BASE64, mimeType: 'image/png' }),
    });
    expect(res.status).toBe(429);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe(
      'Gemini API quota exceeded (429): Quota exceeded, limit: 0, model: gemini-3.5-flash-lite',
    );
    expect(json.error).not.toContain('Image generation requires');
  });
});
