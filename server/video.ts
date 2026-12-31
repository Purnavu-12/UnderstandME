import crypto from 'crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { VideoBeat, VideoDiagram, VideoStoryboard, VideoTrack } from '../shared/types.ts';
import { assertAllowedModel, getAI, TEXT_MODEL, type AIClient } from './ai.ts';
import type { DatabaseService } from './db.ts';
import {
  capSurroundingContext,
  ensureHighlight,
  extractFriendlyAiError,
  locatorSchema,
  parseJsonObject,
} from './explain.ts';
import { isValidUuid } from './security.ts';

export const VIDEO_PROMPT_VERSION = 'v1';

const explainVideoSchema = z.object({
  documentId: z.string().refine(isValidUuid, 'Invalid document id.'),
  locator: locatorSchema,
  surroundingContext: z.string().max(20_000).default(''),
  track: z.enum(['animated', 'cinematic']).default('animated'),
  regenerate: z.boolean().optional().default(false),
});

const flowDiagramSchema = z.object({
  kind: z.literal('flow'),
  steps: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        detail: z.string().trim().max(120).optional(),
        highlight: z.boolean().optional(),
      }),
    )
    .min(2)
    .max(5),
});

const cycleDiagramSchema = z.object({
  kind: z.literal('cycle'),
  steps: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        highlight: z.boolean().optional(),
      }),
    )
    .min(3)
    .max(5),
  centerLabel: z.string().trim().max(50).optional(),
});

const comparisonDiagramSchema = z.object({
  kind: z.literal('comparison'),
  leftTitle: z.string().trim().min(1).max(50),
  leftPoints: z.array(z.string().trim().min(1).max(90)).min(1).max(4),
  rightTitle: z.string().trim().min(1).max(50),
  rightPoints: z.array(z.string().trim().min(1).max(90)).min(1).max(4),
});

const timelineDiagramSchema = z.object({
  kind: z.literal('timeline'),
  events: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(50),
        note: z.string().trim().max(100).optional(),
        active: z.boolean().optional(),
      }),
    )
    .min(3)
    .max(5),
});

const curveDiagramSchema = z.object({
  kind: z.literal('curve'),
  title: z.string().trim().min(1).max(80),
  xLabel: z.string().trim().min(1).max(40),
  yLabel: z.string().trim().min(1).max(40),
  series: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(40),
        points: z
          .array(
            z.object({
              x: z.number().finite(),
              y: z.number().finite(),
            }),
          )
          .min(2)
          .max(24),
        accent: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(3),
});

export const videoDiagramSchema = z.discriminatedUnion('kind', [
  flowDiagramSchema,
  cycleDiagramSchema,
  comparisonDiagramSchema,
  timelineDiagramSchema,
  curveDiagramSchema,
]);

export const videoBeatSchema = z.object({
  id: z.string().trim().min(1).max(48),
  title: z.string().trim().min(2).max(80),
  durationSec: z.number().finite().min(4).max(18),
  narration: z.string().trim().min(8).max(480),
  callout: z.string().trim().min(2).max(100),
  diagram: videoDiagramSchema,
});

export const videoStoryboardSchema = z.object({
  title: z.string().trim().min(2).max(100),
  summary: z.string().trim().min(6).max(320),
  totalDurationSec: z.number().finite().positive().optional(),
  beats: z.array(videoBeatSchema).min(3).max(6),
});

export interface VideoCacheKeyInput {
  documentId: string;
  selectionText: string;
  surroundingContext: string;
  track: VideoTrack;
  promptVersion: string;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function buildVideoCacheKey(input: VideoCacheKeyInput): string {
  const payload = JSON.stringify([
    'video',
    input.documentId,
    normalizeWhitespace(input.selectionText),
    normalizeWhitespace(input.surroundingContext),
    input.track,
    input.promptVersion,
  ]);
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function clampUnit(value: number): number {
  const clamped = Math.max(0, Math.min(100, value));
  return Math.round(clamped * 100) / 100;
}

export function normalizeVideoDiagram(diagram: VideoDiagram): VideoDiagram {
  if (diagram.kind !== 'curve') return diagram;
  return {
    ...diagram,
    series: diagram.series.map((series) => ({
      ...series,
      points: series.points.map((pt) => ({
        x: clampUnit(pt.x),
        y: clampUnit(pt.y),
      })),
    })),
  };
}

export function normalizeVideoStoryboard(
  raw: z.infer<typeof videoStoryboardSchema>,
): VideoStoryboard {
  const beats: VideoBeat[] = raw.beats.map((beat, idx) => ({
    id: beat.id || `beat-${idx + 1}`,
    title: beat.title,
    durationSec: Math.max(4, Math.min(18, Math.round(beat.durationSec))),
    narration: beat.narration,
    callout: beat.callout,
    diagram: normalizeVideoDiagram(beat.diagram),
  }));

  const totalDurationSec = beats.reduce((sum, beat) => sum + beat.durationSec, 0);

  return {
    title: raw.title,
    summary: raw.summary,
    totalDurationSec,
    beats,
  };
}

function buildStoryboardPrompt(params: {
  title: string;
  selectionText: string;
  surroundingContext: string;
}): string {
  return [
    `Create a concise, accurate animated explainer storyboard for a highlighted passage from "${params.title}".`,
    'Return ONLY a single valid JSON object (no Markdown fences, no commentary) matching this exact schema:',
    '',
    '{',
    '  "title": "Short engaging title (max 80 chars)",',
    '  "summary": "One concise sentence summarizing the takeaway (max 240 chars)",',
    '  "totalDurationSec": 36,',
    '  "beats": [',
    '    {',
    '      "id": "beat-1",',
    '      "title": "Short beat title",',
    '      "durationSec": 8,',
    '      "narration": "Clear spoken voiceover explaining this beat in 1-2 natural sentences.",',
    '      "callout": "2 to 8 word punchy takeaway",',
    '      "diagram": <one of the 5 diagram objects below>',
    '    }',
    '  ]',
    '}',
    '',
    'Allowed "diagram" templates (vary templates across beats so the explainer feels visual and dynamic):',
    '1. { "kind": "flow", "steps": [{ "label": "Short node", "detail": "optional brief note", "highlight": true|false }] } (2 to 5 nodes)',
    '2. { "kind": "cycle", "steps": [{ "label": "Short node", "highlight": true|false }], "centerLabel": "optional hub label" } (3 to 5 nodes)',
    '3. { "kind": "comparison", "leftTitle": "A", "leftPoints": ["..."], "rightTitle": "B", "rightPoints": ["..."] } (1 to 4 concise points per side)',
    '4. { "kind": "timeline", "events": [{ "label": "Stage", "note": "optional brief note", "active": true|false }] } (3 to 5 events)',
    '5. { "kind": "curve", "title": "Chart title", "xLabel": "Time", "yLabel": "Output", "series": [{ "label": "Response", "points": [{ "x": 0, "y": 10 }, ...], "accent": true|false }] } (x and y must be numeric values from 0 to 100; 1 to 3 series; 4 to 14 points each)',
    '',
    'Strict requirements:',
    '- Produce 4 beats ideally (allowed range: 3 to 6 beats).',
    '- Each beat "durationSec" must be an integer between 4 and 18.',
    '- Each beat "callout" must be 2 to 8 words.',
    '- Ground every claim strictly in the surrounding context and highlighted passage below. Do not invent facts.',
    '- When describing dynamics like overshoot, oscillation, feedback, or convergence, include at least one "curve" beat showing the actual shape clearly.',
    '',
    '<surrounding_context>',
    params.surroundingContext || params.selectionText,
    '</surrounding_context>',
    '',
    '<highlighted_passage>',
    params.selectionText,
    '</highlighted_passage>',
  ].join('\n');
}

export interface VideoRouterOptions {
  db: DatabaseService;
  getAIClient?: () => AIClient | null;
  limitPerMin?: number;
}

export interface VideoServiceRouters {
  videoExplainRouter: express.Router;
  documentVideoJobsRouter: express.Router;
  activeControllers: Map<string, AbortController>;
}

export function createVideoRouters(options: VideoRouterOptions): VideoServiceRouters {
  const { db } = options;
  const resolveAI = options.getAIClient ?? getAI;
  const activeControllers = new Map<string, AbortController>();

  const limitPerMin =
    options.limitPerMin ?? (Number(process.env.EXPLAIN_TEXT_RATE_LIMIT) || 60);

  const videoLimiter = rateLimit({
    windowMs: 60_000,
    max: limitPerMin,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Video explainer rate limit exceeded. Please wait a moment and try again.' },
  });

  async function generateStoryboardWithRetry(
    ai: AIClient,
    params: { title: string; selectionText: string; surroundingContext: string },
    signal: AbortSignal,
  ): Promise<VideoStoryboard> {
    const basePrompt = buildStoryboardPrompt(params);
    let lastError = '';

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (signal.aborted) {
        throw new DOMException('Video job cancelled', 'AbortError');
      }

      const prompt =
        attempt === 0
          ? basePrompt
          : `${basePrompt}\n\nPrevious response failed validation (${lastError}). Return ONLY a valid JSON object strictly matching the schema.`;

      const response = await ai.models.generateContent({
        model: assertAllowedModel(TEXT_MODEL),
        contents: { parts: [{ text: prompt }] },
        config: {
          responseMimeType: 'application/json',
        },
      });

      if (signal.aborted) {
        throw new DOMException('Video job cancelled', 'AbortError');
      }

      const rawText = response.text || '';
      try {
        const parsedJson = parseJsonObject(rawText);
        const validated = videoStoryboardSchema.safeParse(parsedJson);
        if (validated.success) {
          return normalizeVideoStoryboard(validated.data);
        }
        lastError = validated.error.issues
          .slice(0, 6)
          .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
          .join('; ');
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Invalid JSON output';
      }
    }

    throw new Error(`Storyboard planner failed to return valid JSON: ${lastError || 'unknown error'}`);
  }

  function startAsyncJob(params: {
    jobId: string;
    documentTitle: string;
    selectionText: string;
    surroundingContext: string;
    ai: AIClient;
  }): void {
    const controller = new AbortController();
    activeControllers.set(params.jobId, controller);

    const run = async () => {
      try {
        if (controller.signal.aborted) return;

        const currentBeforePlan = db.getVideoJobById(params.jobId);
        if (!currentBeforePlan || currentBeforePlan.status === 'cancelled') return;

        db.updateVideoJob(params.jobId, {
          status: 'planning',
          progressLabel: 'Designing animated storyboard…',
          errorMessage: null,
        });

        const storyboard = await generateStoryboardWithRetry(
          params.ai,
          {
            title: params.documentTitle,
            selectionText: params.selectionText,
            surroundingContext: params.surroundingContext,
          },
          controller.signal,
        );

        if (controller.signal.aborted) return;

        const latest = db.getVideoJobById(params.jobId);
        if (!latest || latest.status === 'cancelled') return;

        db.updateVideoJob(params.jobId, {
          status: 'completed',
          progressLabel: 'Ready',
          storyboard,
          modelUsed: TEXT_MODEL,
          errorMessage: null,
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        const latest = db.getVideoJobById(params.jobId);
        if (!latest || latest.status === 'cancelled') return;

        console.error('Video storyboard generation error:', err);
        const friendly = extractFriendlyAiError(
          err,
          'Failed to generate animated video storyboard.',
          { includeImageBillingHint: false },
        );
        db.updateVideoJob(params.jobId, {
          status: 'failed',
          progressLabel: 'Failed',
          errorMessage: friendly.message,
        });
      } finally {
        if (activeControllers.get(params.jobId) === controller) {
          activeControllers.delete(params.jobId);
        }
      }
    };

    void run();
  }

  const videoExplainRouter = express.Router();

  videoExplainRouter.post('/', videoLimiter, (req, res) => {
    const parsed = explainVideoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid video explainer request.', issues: parsed.error.issues });
      return;
    }

    const { documentId, locator, track, regenerate } = parsed.data;
    if (track !== 'animated') {
      res.status(400).json({
        error: 'Cinematic video generation is not yet available. Use track "animated".',
      });
      return;
    }

    const surroundingContext = capSurroundingContext(
      parsed.data.surroundingContext || locator.exact,
      locator.exact,
    );

    const document = db.getDocumentById(documentId);
    if (!document) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const cacheKey = buildVideoCacheKey({
      documentId,
      selectionText: locator.exact,
      surroundingContext,
      track,
      promptVersion: VIDEO_PROMPT_VERSION,
    });

    const existing = db.getVideoJobByCacheKey(cacheKey);
    if (existing) {
      if (existing.status === 'queued' || existing.status === 'planning') {
        res.status(200).json({ job: existing, cached: false });
        return;
      }
      if (!regenerate && existing.status === 'completed' && existing.storyboard) {
        res.status(200).json({ job: existing, cached: true });
        return;
      }
    }

    const ai = resolveAI();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    if (existing) {
      db.deleteVideoJob(existing.id);
    }

    const highlight = ensureHighlight(db, documentId, locator, surroundingContext);
    let job;
    try {
      job = db.createVideoJob({
        documentId,
        highlightId: highlight.id,
        cacheKey,
        track,
        status: 'queued',
        progressLabel: 'Queued…',
      });
    } catch (err) {
      const concurrent = db.getVideoJobByCacheKey(cacheKey);
      if (concurrent) {
        res.status(200).json({
          job: concurrent,
          cached: concurrent.status === 'completed',
        });
        return;
      }
      throw err;
    }

    res.status(202).json({ job, cached: false });

    startAsyncJob({
      jobId: job.id,
      documentTitle: document.title,
      selectionText: locator.exact,
      surroundingContext,
      ai,
    });
  });

  videoExplainRouter.get('/:jobId', (req, res) => {
    const { jobId } = req.params;
    if (!isValidUuid(jobId)) {
      res.status(400).json({ error: 'Invalid video job id.' });
      return;
    }

    const job = db.getVideoJobById(jobId);
    if (!job) {
      res.status(404).json({ error: 'Video job not found.' });
      return;
    }

    res.json({ job });
  });

  videoExplainRouter.delete('/:jobId', (req, res) => {
    const { jobId } = req.params;
    if (!isValidUuid(jobId)) {
      res.status(400).json({ error: 'Invalid video job id.' });
      return;
    }

    const existing = db.getVideoJobById(jobId);
    if (!existing) {
      res.status(404).json({ error: 'Video job not found.' });
      return;
    }

    const controller = activeControllers.get(jobId);
    if (controller) {
      controller.abort();
      activeControllers.delete(jobId);
    }

    if (existing.status === 'queued' || existing.status === 'planning') {
      const cancelled = db.updateVideoJob(jobId, {
        status: 'cancelled',
        progressLabel: 'Cancelled',
        errorMessage: null,
      });
      res.json({ job: cancelled ?? existing });
      return;
    }

    res.json({ job: existing });
  });

  const documentVideoJobsRouter = express.Router();
  documentVideoJobsRouter.get('/:id/video-jobs', (req, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid document id.' });
      return;
    }

    const document = db.getDocumentById(id);
    if (!document) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    res.json({ jobs: db.listVideoJobsForDocument(id) });
  });

  return {
    videoExplainRouter,
    documentVideoJobsRouter,
    activeControllers,
  };
}
