import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AIClient } from './ai.ts';
import { createDatabase, type DatabaseService } from './db.ts';
import { createDocumentsRouter } from './documents.ts';
import {
  buildExplanationCacheKey,
  capSurroundingContext,
  createExplainRouters,
} from './explain.ts';
import { computeSha256 } from './security.ts';
import { createStorage, type StorageService } from './storage.ts';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

async function parseSse(res: Response) {
  const raw = await res.text();
  const events: Array<{ event: string; data: any }> = [];
  for (const block of raw.split('\n\n')) {
    if (!block.trim()) continue;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

describe('server/explain', () => {
  let tempDir: string;
  let storage: StorageService;
  let db: DatabaseService;
  let server: http.Server;
  let baseUrl: string;
  let docId: string;
  let streamCalls: number;
  let planCalls: number;
  let imageCalls: number;
  let aiEnabled: boolean;
  let failFirstPlanJson: boolean;
  let slowStream: boolean;
  let streamErrorMessage: string | null;
  let imageErrorMessage: string | null;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-m2-test-'));
    storage = createStorage(tempDir);
    storage.ensureStorageReady();
    db = createDatabase(path.join(tempDir, 'understandme.sqlite'));

    docId = crypto.randomUUID();
    const md = '# Test Book\n\nEpistemic humility keeps readers grounded in context.\n';
    const buf = Buffer.from(md, 'utf-8');
    const storageKey = storage.writeFileAtomic('uploads', `${docId}.md`, buf);
    db.insertDocument({
      id: docId,
      title: 'Test Book',
      format: 'md',
      storageKey,
      sha256: computeSha256(buf),
      byteSize: buf.byteLength,
      toc: [{ title: 'Test Book', level: 1, section: 0 }],
    });

    streamCalls = 0;
    planCalls = 0;
    imageCalls = 0;
    aiEnabled = true;
    failFirstPlanJson = false;
    slowStream = false;
    streamErrorMessage = null;
    imageErrorMessage = null;

    const mockAI: AIClient = {
      models: {
        async generateContent(params) {
          if (params.config && params.config.responseMimeType === 'application/json') {
            planCalls += 1;
            if (failFirstPlanJson && planCalls === 1) {
              return { text: 'NOT VALID JSON {{{' };
            }
            return {
              text: JSON.stringify({
                imagePrompt: 'Minimal diagram showing balanced scales on neutral paper.',
                caption: 'Epistemic humility balances evidence and assumptions.',
                altText: 'A diagram of balanced scales representing epistemic humility.',
                skipTextLabels: true,
              }),
            };
          }
          imageCalls += 1;
          if (imageErrorMessage) {
            throw new Error(imageErrorMessage);
          }
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'image/png',
                        data: TINY_PNG_BASE64,
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
        async generateContentStream() {
          streamCalls += 1;
          if (streamErrorMessage) {
            throw new Error(streamErrorMessage);
          }
          return (async function* () {
            yield { text: '### Direct Meaning in This Passage\nGrounds claims ' };
            if (slowStream) {
              await new Promise((r) => setTimeout(r, 250));
            }
            yield { text: 'in context.\n\n### Why It Matters Here\nAvoids guesswork.' };
          })();
        },
      },
    };

    const app = express();
    app.use(express.json({ limit: '1mb' }));
    const { explainRouter, assetsRouter, highlightsRouter } = createExplainRouters({
      db,
      storage,
      getAIClient: () => (aiEnabled ? mockAI : null),
      textLimitPerMin: 1000,
      imageLimitPerMin: 1000,
    });
    app.use('/api/documents', createDocumentsRouter(db, storage));
    app.use('/api/explain', explainRouter);
    app.use('/api/assets', assetsRouter);
    app.use('/api/highlights', highlightsRouter);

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

  it('normalizes whitespace and incorporates modality, variant, and promptVersion in cache key', () => {
    const k1 = buildExplanationCacheKey({
      documentId: docId,
      selectionText: 'epistemic   humility',
      surroundingContext: 'a\n  b\t c',
      modality: 'text',
      variant: 'standard',
      promptVersion: 'v1',
    });
    const k2 = buildExplanationCacheKey({
      documentId: docId,
      selectionText: 'epistemic humility',
      surroundingContext: 'a b c',
      modality: 'text',
      variant: 'standard',
      promptVersion: 'v1',
    });
    const k3 = buildExplanationCacheKey({
      documentId: docId,
      selectionText: 'epistemic humility',
      surroundingContext: 'a b c',
      modality: 'text',
      variant: 'technical',
      promptVersion: 'v1',
    });
    const k4 = buildExplanationCacheKey({
      documentId: docId,
      selectionText: 'epistemic humility',
      surroundingContext: 'a b c',
      modality: 'text',
      variant: 'standard',
      promptVersion: 'v2',
    });

    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).not.toBe(k4);

    const huge = `${'x'.repeat(5000)}target${'y'.repeat(5000)}`;
    const capped = capSurroundingContext(huge, 'target');
    expect(capped.length).toBe(7006);
  });

  it('streams SSE text explanation, caches identical requests, and supports follow-up Q&A', async () => {
    const body = {
      documentId: docId,
      locator: {
        section: 0,
        exact: 'Epistemic humility',
        prefix: '# Test Book',
        suffix: ' keeps readers',
      },
      surroundingContext: 'Epistemic humility keeps readers grounded in context.',
      level: 'standard',
    };

    const res1 = await fetch(`${baseUrl}/api/explain/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res1.status).toBe(200);
    expect(res1.headers.get('content-type')).toContain('text/event-stream');
    const events1 = await parseSse(res1);
    expect(events1.some((e) => e.event === 'chunk')).toBe(true);
    const done1 = events1.find((e) => e.event === 'done');
    expect(done1?.data.cached).toBe(false);
    expect(streamCalls).toBe(1);

    // 2nd identical call must hit cache (0 extra AI calls)
    const res2 = await fetch(`${baseUrl}/api/explain/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const events2 = await parseSse(res2);
    const done2 = events2.find((e) => e.event === 'done');
    expect(done2?.data.cached).toBe(true);
    expect(streamCalls).toBe(1);

    // Follow-up persists user + assistant messages
    const followRes = await fetch(`${baseUrl}/api/explain/text/followup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        highlightId: done1!.data.highlightId,
        question: 'Can you summarize that in one line?',
      }),
    });
    expect(followRes.status).toBe(200);
    const followEvents = await parseSse(followRes);
    const followDone = followEvents.find((e) => e.event === 'done');
    expect(followDone?.data.assistantMessage.role).toBe('assistant');
    expect(db.listMessagesForHighlight(done1!.data.highlightId)).toHaveLength(2);
  });

  it('returns 400 on invalid payload, 404 on unknown document, and 503 when AI key is missing', async () => {
    const bad = await fetch(`${baseUrl}/api/explain/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentId: 'not-a-uuid' }),
    });
    expect(bad.status).toBe(400);

    const missingDoc = await fetch(`${baseUrl}/api/explain/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentId: crypto.randomUUID(),
        locator: { section: 0, exact: 'Valid text', prefix: '', suffix: '' },
        surroundingContext: 'Valid text',
        level: 'standard',
      }),
    });
    expect(missingDoc.status).toBe(404);

    aiEnabled = false;
    const unconfigured = await fetch(`${baseUrl}/api/explain/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentId: docId,
        locator: { section: 0, exact: 'Epistemic humility', prefix: '', suffix: '' },
        surroundingContext: 'Epistemic humility',
        level: 'simple',
      }),
    });
    expect(unconfigured.status).toBe(503);
  });

  it('does not cache partial output when client aborts mid-stream', async () => {
    slowStream = true;
    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/api/explain/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        documentId: docId,
        locator: { section: 0, exact: 'grounded in context', prefix: '', suffix: '' },
        surroundingContext: 'Epistemic humility keeps readers grounded in context.',
        level: 'standard',
      }),
    });

    const reader = res.body!.getReader();
    await reader.read(); // read meta + first chunk
    controller.abort();
    try {
      await reader.cancel();
    } catch {
      // expected on abort
    }
    await new Promise((r) => setTimeout(r, 80));

    expect(db.listHighlightsForDocument(docId)).toHaveLength(0);
  });

  it('runs 2-step planner with retry, caches asset, replaces old asset on regenerate, and cleans up on deletes', async () => {
    failFirstPlanJson = true;
    const body = {
      documentId: docId,
      locator: { section: 0, exact: 'Epistemic humility', prefix: '', suffix: '' },
      surroundingContext: 'Epistemic humility keeps readers grounded in context.',
      style: 'diagram',
    };

    const img1Res = await fetch(`${baseUrl}/api/explain/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(img1Res.status).toBe(200);
    const img1 = await img1Res.json();
    expect(img1.cached).toBe(false);
    expect(planCalls).toBe(2); // retried once after bad JSON
    expect(imageCalls).toBe(1);
    expect(img1.explanation.assetUrl).toMatch(/^\/api\/assets\/[0-9a-f-]{36}$/i);
    expect(img1.explanation.assetKey).toBeUndefined();

    // Serve asset with nosniff + image/png
    const assetRes = await fetch(`${baseUrl}${img1.explanation.assetUrl}`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('content-type')).toBe('image/png');
    expect(assetRes.headers.get('x-content-type-options')).toBe('nosniff');

    const badAsset = await fetch(`${baseUrl}/api/assets/not-a-uuid`);
    expect(badAsset.status).toBe(400);

    // 2nd identical call hits cache
    const img2Res = await fetch(`${baseUrl}/api/explain/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const img2 = await img2Res.json();
    expect(img2.cached).toBe(true);
    expect(imageCalls).toBe(1);

    // Regenerate replaces row and deletes previous file
    const assetsDir = path.join(tempDir, 'assets');
    const filesBeforeRegen = fs.readdirSync(assetsDir);
    expect(filesBeforeRegen).toHaveLength(1);

    const regenRes = await fetch(`${baseUrl}/api/explain/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, regenerate: true }),
    });
    const regen = await regenRes.json();
    expect(regen.cached).toBe(false);
    expect(imageCalls).toBe(2);

    const filesAfterRegen = fs.readdirSync(assetsDir);
    expect(filesAfterRegen).toHaveLength(1);
    expect(filesAfterRegen[0]).not.toBe(filesBeforeRegen[0]);

    // Deleting highlight removes asset file
    const delHighlight = await fetch(`${baseUrl}/api/highlights/${regen.highlightId}`, {
      method: 'DELETE',
    });
    expect(delHighlight.status).toBe(200);
    expect(fs.readdirSync(assetsDir)).toHaveLength(0);

    // Re-create asset and verify DELETE /api/documents/:id cleans up BOTH upload and asset files
    const img3Res = await fetch(`${baseUrl}/api/explain/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(img3Res.status).toBe(200);
    expect(fs.readdirSync(assetsDir)).toHaveLength(1);

    const delDoc = await fetch(`${baseUrl}/api/documents/${docId}`, { method: 'DELETE' });
    expect(delDoc.status).toBe(200);
    expect(fs.readdirSync(assetsDir)).toHaveLength(0);
    expect(fs.readdirSync(path.join(tempDir, 'uploads'))).toHaveLength(0);
  });

  it('does not persist orphan user message on followup error and formats 429 limit:0 hint', async () => {
    const expRes = await fetch(`${baseUrl}/api/explain/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentId: docId,
        locator: { section: 0, exact: 'Epistemic humility', prefix: '', suffix: '' },
        surroundingContext: 'Epistemic humility keeps readers grounded.',
        level: 'standard',
      }),
    });
    const expDone = (await parseSse(expRes)).find((e) => e.event === 'done');
    const highlightId = expDone!.data.highlightId;

    streamErrorMessage = 'Upstream temporary failure';
    const failFollow = await fetch(`${baseUrl}/api/explain/text/followup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ highlightId, question: 'Will this be orphaned?' }),
    });
    const failEvents = await parseSse(failFollow);
    expect(failEvents.some((e) => e.event === 'error')).toBe(true);
    expect(db.listMessagesForHighlight(highlightId)).toHaveLength(0);

    streamErrorMessage = null;
    imageErrorMessage = JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded, limit: 0, model: gemini-3.1-flash-lite-image',
      },
    });
    const quotaRes = await fetch(`${baseUrl}/api/explain/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentId: docId,
        locator: { section: 0, exact: 'Epistemic humility', prefix: '', suffix: '' },
        surroundingContext: 'Epistemic humility keeps readers grounded.',
        style: 'diagram',
      }),
    });
    expect(quotaRes.status).toBe(429);
    const quotaJson = await quotaRes.json();
    expect(quotaJson.error).toMatch(/billing-enabled/i);
  });

  it('exposes highlightCount on documents list and serves GET /api/highlights/recent with clamped limit', async () => {
    const emptyDocsRes = await fetch(`${baseUrl}/api/documents`);
    const emptyDocs = await emptyDocsRes.json();
    expect(emptyDocs.documents[0].highlightCount).toBe(0);

    const longExact =
      'Epistemic humility keeps readers grounded in context when analyzing subtle arguments across complex paragraphs and demanding chapters.';
    const h1 = db.insertHighlight({
      documentId: docId,
      section: 2,
      exact: longExact,
      prefix: '',
      suffix: '',
      surroundingContext: longExact,
    });
    db.insertExplanation({
      highlightId: h1.id,
      cacheKey: `recent-text-${h1.id}`,
      modality: 'text',
      variant: 'standard',
      promptVersion: 'v1',
      contentMd: 'Grounded meaning.',
      caption: null,
      assetKey: null,
      visualPrompt: null,
      modelUsed: 'gemini-3.5-flash-lite',
    });
    const h2 = db.insertHighlight({
      documentId: docId,
      section: 0,
      exact: 'Second highlight',
      prefix: '',
      suffix: '',
      surroundingContext: 'Second highlight context',
    });
    db.insertExplanation({
      highlightId: h2.id,
      cacheKey: `recent-img-${h2.id}`,
      modality: 'image',
      variant: 'diagram',
      promptVersion: 'v1',
      contentMd: 'Alt text',
      caption: 'Caption',
      assetKey: `assets/${crypto.randomUUID()}.png`,
      visualPrompt: 'diagram',
      modelUsed: 'gemini-3.1-flash-lite-image',
    });

    const docsRes = await fetch(`${baseUrl}/api/documents`);
    const docsJson = await docsRes.json();
    expect(docsJson.documents[0].highlightCount).toBe(2);

    const recentOneRes = await fetch(`${baseUrl}/api/highlights/recent?limit=1`);
    expect(recentOneRes.status).toBe(200);
    const recentOne = await recentOneRes.json();
    expect(recentOne.highlights).toHaveLength(1);
    expect(recentOne.highlights[0]).toMatchObject({
      id: h2.id,
      documentId: docId,
      documentTitle: 'Test Book',
      documentFormat: 'md',
      section: 0,
      hasText: false,
      hasImage: true,
      hasVideo: false,
    });

    const recentAllRes = await fetch(`${baseUrl}/api/highlights/recent?limit=99`);
    expect(recentAllRes.status).toBe(200);
    const recentAll = await recentAllRes.json();
    expect(recentAll.highlights).toHaveLength(2);
    expect(recentAll.highlights[1].id).toBe(h1.id);
    expect(recentAll.highlights[1].hasText).toBe(true);
    expect(recentAll.highlights[1].hasImage).toBe(false);
    expect(recentAll.highlights[1].hasVideo).toBe(false);
    expect(recentAll.highlights[1].snippet.length).toBeLessThanOrEqual(142);

    const recentZeroRes = await fetch(`${baseUrl}/api/highlights/recent?limit=0`);
    expect(recentZeroRes.status).toBe(200);
    const recentZero = await recentZeroRes.json();
    expect(recentZero.highlights).toHaveLength(1);
  });
});
