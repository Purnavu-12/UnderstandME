import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoJobRecord, VideoStoryboard } from '../shared/types.ts';
import type { AIClient } from './ai.ts';
import { createDatabase, type DatabaseService } from './db.ts';
import { buildVideoCacheKey, createVideoRouters, videoStoryboardSchema } from './video.ts';

function sampleStoryboard(): VideoStoryboard {
  return {
    title: 'Understanding Overshoot & Oscillation',
    summary: 'How high gain drives repeated swings around the target setpoint.',
    totalDurationSec: 40,
    beats: [
      {
        id: 'beat-1',
        title: 'Feedback Flow',
        durationSec: 8,
        narration: 'Error pushes the controller to apply a corrective action toward the setpoint.',
        callout: 'Error drives correction',
        diagram: {
          kind: 'flow',
          steps: [
            { label: 'Setpoint', detail: 'Target value' },
            { label: 'Controller', detail: 'Applies gain', highlight: true },
            { label: 'Plant', detail: 'System response' },
          ],
        },
      },
      {
        id: 'beat-2',
        title: 'Loop Dynamics',
        durationSec: 7,
        narration: 'A feedback loop continuously feeds measured output back into the error term.',
        callout: 'Continuous feedback cycle',
        diagram: {
          kind: 'cycle',
          centerLabel: 'Feedback Loop',
          steps: [
            { label: 'Measure' },
            { label: 'Compare', highlight: true },
            { label: 'Actuate' },
          ],
        },
      },
      {
        id: 'beat-3',
        title: 'Damping Comparison',
        durationSec: 9,
        narration: 'Underdamped responses oscillate, whereas overdamped responses converge slowly.',
        callout: 'Gain vs stability',
        diagram: {
          kind: 'comparison',
          leftTitle: 'Underdamped',
          leftPoints: ['Fast initial rise', 'Crosses setpoint'],
          rightTitle: 'Overdamped',
          rightPoints: ['No overshoot', 'Slow settling'],
        },
      },
      {
        id: 'beat-4',
        title: 'Step Response Stages',
        durationSec: 6,
        narration: 'The system rises, peaks past target, dips back, and finally settles.',
        callout: 'Rise peak settle',
        diagram: {
          kind: 'timeline',
          events: [
            { label: 'Rise', note: 'Crosses 50%' },
            { label: 'Overshoot', note: 'Peak error', active: true },
            { label: 'Settle', note: 'Within 2%' },
          ],
        },
      },
      {
        id: 'beat-5',
        title: 'Oscillation Curve',
        durationSec: 10,
        narration: 'A damped sine wave captures decaying overshoot around the desired target.',
        callout: 'Decaying sinusoidal wave',
        diagram: {
          kind: 'curve',
          title: 'Step Response',
          xLabel: 'Time',
          yLabel: 'Output',
          series: [
            {
              label: 'Response',
              accent: true,
              points: [
                { x: -12, y: -5 },
                { x: 25, y: 128 },
                { x: 55, y: 62 },
                { x: 115, y: 82 },
              ],
            },
          ],
        },
      },
    ],
  };
}

async function waitForTerminalJob(
  baseUrl: string,
  jobId: string,
  timeoutMs = 3000,
): Promise<VideoJobRecord> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/explain/video/${jobId}`);
    const data = (await res.json()) as { job: VideoJobRecord };
    if (
      data.job.status === 'completed' ||
      data.job.status === 'failed' ||
      data.job.status === 'cancelled'
    ) {
      return data.job;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for video job ${jobId}`);
}

describe('server/video', () => {
  let tempDir: string;
  let db: DatabaseService;
  let server: http.Server;
  let baseUrl: string;
  let generateContentMock: ReturnType<typeof vi.fn>;
  let docId: string;

  const basePayload = () => ({
    documentId: docId,
    locator: {
      section: 0,
      exact: 'overshoot and oscillation',
      prefix: 'causing ',
      suffix: ' before settling',
    },
    surroundingContext: 'High gain causes overshoot and oscillation before settling to steady state.',
    track: 'animated' as const,
  });

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-w3-video-'));
    db = createDatabase(path.join(tempDir, 'understandme.sqlite'));
    docId = crypto.randomUUID();
    db.insertDocument({
      id: docId,
      title: 'Control Theory Primer',
      format: 'md',
      storageKey: `uploads/${docId}.md`,
      sha256: 'controltheorysha',
      byteSize: 1024,
      toc: [],
    });

    generateContentMock = vi.fn().mockResolvedValue({
      text: JSON.stringify(sampleStoryboard()),
    });

    const fakeAI: AIClient = {
      models: {
        generateContent: generateContentMock as unknown as AIClient['models']['generateContent'],
        generateContentStream: vi.fn() as unknown as AIClient['models']['generateContentStream'],
      },
    };

    const { videoExplainRouter, documentVideoJobsRouter } = createVideoRouters({
      db,
      getAIClient: () => fakeAI,
    });

    const app = express();
    app.use(express.json());
    app.use('/api/documents', documentVideoJobsRouter);
    app.use('/api/explain/video', videoExplainRouter);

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

  it('validates all 5 diagram schemas and builds whitespace-normalized cache keys', () => {
    const parsed = videoStoryboardSchema.safeParse(sampleStoryboard());
    expect(parsed.success).toBe(true);

    const k1 = buildVideoCacheKey({
      documentId: docId,
      selectionText: 'overshoot   and\noscillation',
      surroundingContext: '  high   gain ',
      track: 'animated',
      promptVersion: 'v1',
    });
    const k2 = buildVideoCacheKey({
      documentId: docId,
      selectionText: 'overshoot and oscillation',
      surroundingContext: 'high gain',
      track: 'animated',
      promptVersion: 'v1',
    });
    expect(k1).toBe(k2);
  });

  it('retries once on malformed JSON, clamps curve coordinates, caches hits, and indexes into FTS5', async () => {
    generateContentMock
      .mockResolvedValueOnce({ text: '{ not valid json' })
      .mockResolvedValueOnce({ text: JSON.stringify(sampleStoryboard()) });

    const createRes = await fetch(`${baseUrl}/api/explain/video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(basePayload()),
    });
    expect(createRes.status).toBe(202);
    const created = (await createRes.json()) as { job: VideoJobRecord; cached: boolean };
    expect(created.cached).toBe(false);
    expect(created.job.status).toBe('queued');
    expect(created.job.highlightId).toBeTruthy();

    const completed = await waitForTerminalJob(baseUrl, created.job.id);
    expect(completed.status).toBe('completed');
    expect(generateContentMock).toHaveBeenCalledTimes(2);

    // Curve coordinates clamped into [0, 100]
    const curveBeat = completed.storyboard?.beats.find((b) => b.diagram.kind === 'curve');
    expect(curveBeat?.diagram.kind).toBe('curve');
    if (curveBeat && curveBeat.diagram.kind === 'curve') {
      expect(curveBeat.diagram.series[0].points).toEqual([
        { x: 0, y: 0 },
        { x: 25, y: 100 },
        { x: 55, y: 62 },
        { x: 100, y: 82 },
      ]);
    }
    expect(completed.storyboard?.totalDurationSec).toBe(40);

    // Cache hit returns 200 cached: true with zero new Gemini calls
    const cachedRes = await fetch(`${baseUrl}/api/explain/video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(basePayload()),
    });
    expect(cachedRes.status).toBe(200);
    const cachedJson = (await cachedRes.json()) as { job: VideoJobRecord; cached: boolean };
    expect(cachedJson.cached).toBe(true);
    expect(cachedJson.job.id).toBe(created.job.id);
    expect(generateContentMock).toHaveBeenCalledTimes(2);

    // Listed under document video-jobs
    const listRes = await fetch(`${baseUrl}/api/documents/${docId}/video-jobs`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { jobs: VideoJobRecord[] };
    expect(listJson.jobs).toHaveLength(1);
    expect(listJson.jobs[0].id).toBe(created.job.id);

    // Recent highlights reports hasVideo: true
    const recent = db.listRecentHighlights(5);
    expect(recent[0]?.hasVideo).toBe(true);

    // Searchable in FTS5 under kind: 'explanation'
    const hits = db.search('sinusoidal', { documentId: docId });
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]).toMatchObject({
      kind: 'explanation',
      documentId: docId,
      highlightId: created.job.highlightId,
    });

    // Adding a text explanation to the same highlight preserves the indexed video storyboard
    db.insertExplanation({
      highlightId: created.job.highlightId!,
      cacheKey: 'ck-extra-text',
      modality: 'text',
      variant: 'standard',
      promptVersion: 'v1',
      contentMd: 'Extra text explanation about damping ratio.',
      caption: null,
      assetKey: null,
      visualPrompt: null,
      modelUsed: 'gemini-3.5-flash-lite',
    });
    expect(db.search('sinusoidal', { documentId: docId }).length).toBeGreaterThanOrEqual(1);
    expect(db.search('damping ratio', { documentId: docId }).length).toBeGreaterThanOrEqual(1);
  });

  it('returns 200 idempotently for duplicate in-flight jobs and supports DELETE cancel', async () => {
    let release!: () => void;
    generateContentMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ text: JSON.stringify(sampleStoryboard()) });
        }),
    );

    const firstRes = await fetch(`${baseUrl}/api/explain/video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(basePayload()),
    });
    expect(firstRes.status).toBe(202);
    const first = (await firstRes.json()) as { job: VideoJobRecord; cached: boolean };

    // Second request while first is queued/planning returns 200 with same job id
    const dupRes = await fetch(`${baseUrl}/api/explain/video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(basePayload()),
    });
    expect(dupRes.status).toBe(200);
    const dup = (await dupRes.json()) as { job: VideoJobRecord; cached: boolean };
    expect(dup.cached).toBe(false);
    expect(dup.job.id).toBe(first.job.id);

    // Cancel via DELETE
    const delRes = await fetch(`${baseUrl}/api/explain/video/${first.job.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);
    const cancelled = (await delRes.json()) as { job: VideoJobRecord };
    expect(cancelled.job.status).toBe('cancelled');

    // Resolving the underlying promise after abort must not overwrite 'cancelled'
    release();
    await new Promise((r) => setTimeout(r, 40));
    const afterRes = await fetch(`${baseUrl}/api/explain/video/${first.job.id}`);
    const after = (await afterRes.json()) as { job: VideoJobRecord };
    expect(after.job.status).toBe('cancelled');
  });

  it('rejects cinematic track and recovers interrupted jobs on startup', async () => {
    const cinematicRes = await fetch(`${baseUrl}/api/explain/video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...basePayload(), track: 'cinematic' }),
    });
    expect(cinematicRes.status).toBe(400);

    db.createVideoJob({
      documentId: docId,
      cacheKey: 'ck-stale-queued',
      track: 'animated',
      status: 'queued',
      progressLabel: 'Queued…',
    });
    db.createVideoJob({
      documentId: docId,
      cacheKey: 'ck-stale-planning',
      track: 'animated',
      status: 'planning',
      progressLabel: 'Designing…',
    });
    db.createVideoJob({
      documentId: docId,
      cacheKey: 'ck-already-done',
      track: 'animated',
      status: 'completed',
      progressLabel: 'Ready',
      storyboard: sampleStoryboard(),
    });

    const recovered = db.recoverInterruptedVideoJobs();
    expect(recovered).toBe(2);

    const q = db.getVideoJobByCacheKey('ck-stale-queued');
    const p = db.getVideoJobByCacheKey('ck-stale-planning');
    const c = db.getVideoJobByCacheKey('ck-already-done');
    expect(q?.status).toBe('failed');
    expect(q?.errorMessage).toMatch(/interrupted|retry/i);
    expect(p?.status).toBe('failed');
    expect(c?.status).toBe('completed');
  });
});
