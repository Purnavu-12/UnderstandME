import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseService } from './db.ts';
import { createDocumentsRouter } from './documents.ts';
import {
  apiErrorHandler,
  createCsrfOriginGuard,
  securityHeadersMiddleware,
} from './middleware.ts';
import { createStorage, type StorageService } from './storage.ts';

async function startTestServer(db: DatabaseService, storage: StorageService, allowedOrigins?: string) {
  const app = express();
  app.use(securityHeadersMiddleware);
  app.use('/api', createCsrfOriginGuard(allowedOrigins));
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/documents', createDocumentsRouter(db, storage));
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API route not found', path: req.originalUrl });
  });
  app.use('/api', apiErrorHandler);

  let server!: http.Server;
  let baseUrl = '';
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('server/middleware + documents continuity routes', () => {
  let tempDir: string;
  let storage: StorageService;
  let db: DatabaseService;
  let server: Awaited<ReturnType<typeof startTestServer>>;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-w1-mw-'));
    storage = createStorage(tempDir);
    storage.ensureStorageReady();
    db = createDatabase(path.join(tempDir, 'understandme.sqlite'));
    server = await startTestServer(db, storage, 'https://trusted.example');
  });

  afterEach(async () => {
    await server.close();
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('sets baseline security headers on API responses', async () => {
    const res = await fetch(`${server.baseUrl}/api/documents`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(res.headers.get('referrer-policy')).toBe('same-origin');
    expect(res.headers.get('permissions-policy')).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
  });

  it('enforces CSRF/Origin guard on mutating requests while allowing same-origin, allowlist, and no-Origin CLI', async () => {
    const id = crypto.randomUUID();
    db.insertDocument({
      id,
      title: 'Guard Test',
      format: 'txt',
      storageKey: `uploads/${id}.txt`,
      sha256: 'abc123',
      byteSize: 42,
      toc: [],
    });

    // No Origin (CLI / curl) is allowed
    const cliPatch = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'CLI Rename' }),
    });
    expect(cliPatch.status).toBe(200);

    // Same-origin is allowed
    const sameOriginPatch = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: server.baseUrl,
      },
      body: JSON.stringify({ title: 'Same Origin Rename' }),
    });
    expect(sameOriginPatch.status).toBe(200);

    // Allowlisted origin is allowed
    const allowlistedPatch = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://trusted.example',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ title: 'Allowlisted Rename' }),
    });
    expect(allowlistedPatch.status).toBe(200);

    // Cross-origin POST is rejected
    const crossPost = await fetch(`${server.baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
      },
    });
    expect(crossPost.status).toBe(403);
    expect(await crossPost.json()).toEqual({ error: 'Cross-origin request blocked.' });

    // Cross-origin DELETE is rejected
    const crossDelete = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'DELETE',
      headers: {
        Origin: 'https://evil.example',
      },
    });
    expect(crossDelete.status).toBe(403);
    expect(db.getDocumentById(id)).not.toBeNull();

    // Origin: null is rejected
    const nullOrigin = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'DELETE',
      headers: {
        Origin: 'null',
      },
    });
    expect(nullOrigin.status).toBe(403);

    // Unexpected Sec-Fetch-Site: cross-site on mutating call is rejected even without Origin
    const crossSiteFetch = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'DELETE',
      headers: {
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    expect(crossSiteFetch.status).toBe(403);
    expect(await crossSiteFetch.json()).toEqual({ error: 'Cross-site request blocked.' });

    // Cross-origin GET is still allowed (guard applies only to mutating requests)
    const crossGet = await fetch(`${server.baseUrl}/api/documents`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(crossGet.status).toBe(200);
  });

  it('returns clean JSON 400 for malformed JSON bodies (no HTML leak)', async () => {
    const id = crypto.randomUUID();
    const res = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '{"title": broken-json',
    });

    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toMatch(/application\/json/i);
    const json = (await res.json()) as { error?: string };
    expect(json.error).toBe('Malformed JSON request body.');
  });

  it('touches lastOpenedAt on GET /api/documents/:id unless ?touch=0 is set', async () => {
    const id = crypto.randomUUID();
    db.insertDocument({
      id,
      title: 'Fresh Book',
      format: 'txt',
      storageKey: `uploads/${id}.txt`,
      sha256: 'freshsha',
      byteSize: 100,
      toc: [],
    });

    // Opt-out leaves lastOpenedAt null
    const noTouchRes = await fetch(`${server.baseUrl}/api/documents/${id}?touch=0`);
    expect(noTouchRes.status).toBe(200);
    const noTouchJson = (await noTouchRes.json()) as { document: { lastOpenedAt: string | null } };
    expect(noTouchJson.document.lastOpenedAt).toBeNull();

    // Default GET updates lastOpenedAt
    const touchRes = await fetch(`${server.baseUrl}/api/documents/${id}`);
    expect(touchRes.status).toBe(200);
    const touchJson = (await touchRes.json()) as { document: { lastOpenedAt: string | null } };
    expect(touchJson.document.lastOpenedAt).toBeTruthy();
  });

  it('supports PATCH /api/documents/:id rename & author editing with validation', async () => {
    const id = crypto.randomUUID();
    db.insertDocument({
      id,
      title: 'Old Title',
      author: 'Initial Author',
      format: 'md',
      storageKey: `uploads/${id}.md`,
      sha256: 'renamesha',
      byteSize: 120,
      toc: [],
    });

    // Invalid UUID
    expect(
      (
        await fetch(`${server.baseUrl}/api/documents/not-a-uuid`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'New' }),
        })
      ).status,
    ).toBe(400);

    // Empty title rejected
    expect(
      (
        await fetch(`${server.baseUrl}/api/documents/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: '   ' }),
        })
      ).status,
    ).toBe(400);

    // Empty payload rejected
    expect(
      (
        await fetch(`${server.baseUrl}/api/documents/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);

    // Rename only keeps author intact
    const renameRes = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '  New   Title  ' }),
    });
    expect(renameRes.status).toBe(200);
    const renamed = (await renameRes.json()) as {
      document: { title: string; author: string | null };
    };
    expect(renamed.document.title).toBe('New Title');
    expect(renamed.document.author).toBe('Initial Author');

    // Clear author with null
    const authorRes = await fetch(`${server.baseUrl}/api/documents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ author: null }),
    });
    expect(authorRes.status).toBe(200);
    const cleared = (await authorRes.json()) as {
      document: { title: string; author: string | null };
    };
    expect(cleared.document.title).toBe('New Title');
    expect(cleared.document.author).toBeNull();

    // Missing document returns 404
    expect(
      (
        await fetch(`${server.baseUrl}/api/documents/${crypto.randomUUID()}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Ghost' }),
        })
      ).status,
    ).toBe(404);
  });

  it('persists progressPercent via PATCH /api/documents/:id/progress', async () => {
    const id = crypto.randomUUID();
    db.insertDocument({
      id,
      title: 'Long TXT',
      format: 'txt',
      storageKey: `uploads/${id}.txt`,
      sha256: 'txtprogsha',
      byteSize: 5000,
      toc: [],
    });

    const res = await fetch(`${server.baseUrl}/api/documents/${id}/progress`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 0, progressPercent: 0.54 }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      document: { progressPercent: number; lastOpenedAt: string | null };
    };
    expect(data.document.progressPercent).toBeCloseTo(0.54, 4);
    expect(data.document.lastOpenedAt).toBeTruthy();

    // Out of range rejected
    const badRes = await fetch(`${server.baseUrl}/api/documents/${id}/progress`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 0, progressPercent: 1.5 }),
    });
    expect(badRes.status).toBe(400);
  });
});
