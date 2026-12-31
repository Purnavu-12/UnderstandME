import crypto from 'crypto';
import express, { type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import path from 'path';
import { z } from 'zod';
import {
  CONTEXT_WINDOW_CHARS,
  MAX_FOLLOWUP_CHARS,
  MAX_FOLLOWUP_HISTORY,
  MAX_LOCATOR_AFFIX_CHARS,
  MAX_SELECTION_CHARS,
  MIN_FOLLOWUP_CHARS,
  MIN_SELECTION_CHARS,
  type ExplanationLevel,
  type ExplanationModality,
  type ImageStyle,
  type TextLocator,
} from '../shared/types.ts';
import {
  assertAllowedModel,
  getAI,
  IMAGE_MODEL,
  TEXT_MODEL,
  type AIClient,
} from './ai.ts';
import { stripAssetKey, type DatabaseService } from './db.ts';
import { isValidUuid } from './security.ts';
import type { StorageService } from './storage.ts';

export const TEXT_PROMPT_VERSION = 'v1';
export const IMAGE_PROMPT_VERSION = 'v1';

export const locatorSchema = z.object({
  section: z.number().int().min(0).max(1_000_000),
  exact: z.string().trim().min(MIN_SELECTION_CHARS).max(MAX_SELECTION_CHARS),
  prefix: z.string().max(MAX_LOCATOR_AFFIX_CHARS),
  suffix: z.string().max(MAX_LOCATOR_AFFIX_CHARS),
});

const explainTextSchema = z.object({
  documentId: z.string().refine(isValidUuid, 'Invalid document id.'),
  locator: locatorSchema,
  surroundingContext: z.string().max(20_000).default(''),
  level: z.enum(['simple', 'standard', 'technical']).default('standard'),
});

const explainImageSchema = z.object({
  documentId: z.string().refine(isValidUuid, 'Invalid document id.'),
  locator: locatorSchema,
  surroundingContext: z.string().max(20_000).default(''),
  style: z.enum(['diagram', 'metaphor', 'illustration']).default('diagram'),
  regenerate: z.boolean().optional().default(false),
});

const followupSchema = z.object({
  highlightId: z.string().refine(isValidUuid, 'Invalid highlight id.'),
  question: z.string().trim().min(MIN_FOLLOWUP_CHARS).max(MAX_FOLLOWUP_CHARS),
});

const visualPlanSchema = z.object({
  imagePrompt: z.string().trim().min(5).max(1200),
  caption: z.string().trim().min(2).max(240),
  altText: z.string().trim().min(2).max(240),
  skipTextLabels: z.boolean(),
});

export interface CacheKeyInput {
  documentId: string;
  selectionText: string;
  surroundingContext: string;
  modality: ExplanationModality;
  variant: string;
  promptVersion: string;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function capSurroundingContext(context: string, selectionText: string): string {
  const maxLen = CONTEXT_WINDOW_CHARS * 2 + selectionText.length;
  if (context.length <= maxLen) return context;
  const idx = context.indexOf(selectionText);
  if (idx === -1) {
    return context.slice(0, maxLen);
  }
  const start = Math.max(0, idx - CONTEXT_WINDOW_CHARS);
  const end = Math.min(context.length, idx + selectionText.length + CONTEXT_WINDOW_CHARS);
  return context.slice(start, end);
}

export function buildExplanationCacheKey(input: CacheKeyInput): string {
  const payload = JSON.stringify([
    input.documentId,
    normalizeWhitespace(input.selectionText),
    normalizeWhitespace(input.surroundingContext),
    input.modality,
    input.variant,
    input.promptVersion,
  ]);
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function buildTextPrompt(params: {
  title: string;
  selectionText: string;
  surroundingContext: string;
  level: ExplanationLevel;
}): string {
  const levelGuide: Record<ExplanationLevel, string> = {
    simple: 'Explain in clear, accessible everyday language suitable for a beginner. Avoid jargon or unpack it immediately.',
    standard: 'Explain clearly for an attentive general reader with accurate precision and zero fluff.',
    technical: 'Explain with rigorous technical depth, precise terminology, and underlying mechanisms.',
  };

  return [
    `You are an accurate reading assistant helping a reader understand a highlighted passage from "${params.title}".`,
    `Depth level: ${params.level}. ${levelGuide[params.level]}`,
    '',
    'Strict grounding rules:',
    '- Ground every claim strictly in the highlighted passage and the surrounding context provided below.',
    '- If the surrounding context does not provide enough information to determine the meaning with confidence, explicitly say what is missing rather than guessing or inventing facts.',
    '- Keep your response concise, well-structured, and free of meta-commentary.',
    '',
    'Output format (use these exact 3 Markdown headings):',
    '### Direct Meaning in This Passage',
    '### Why It Matters Here',
    '### Concrete Analogy or Example',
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

function buildVisualPlannerPrompt(params: {
  title: string;
  selectionText: string;
  surroundingContext: string;
  style: ImageStyle;
}): string {
  const styleGuide: Record<ImageStyle, string> = {
    diagram: 'A clean editorial schematic/diagram on a light neutral paper background using crisp lines, restrained colors, and a small yellow (#FAE125) accent.',
    metaphor: 'A visual metaphor illustration with zero clutter, clear focal subject, warm editorial lighting, and zero text inside the image.',
    illustration: 'A crisp modern editorial spot illustration conveying the core concept at a glance, warm paper background, minimal geometric polish.',
  };

  return [
    `Design a single educational visual for a highlighted passage from "${params.title}".`,
    `Requested style: ${params.style}. ${styleGuide[params.style]}`,
    '',
    'Constraints:',
    '- Keep in-image text labels strictly to 0-3 short words total, or omit text entirely (prefer pure visual metaphor when text could misrender).',
    '- Return JSON with exact keys: "imagePrompt" (string), "caption" (1 concise sentence explaining what the image illustrates), "altText" (concise accessible description), "skipTextLabels" (boolean).',
    '- Do not include Markdown fences outside the JSON object.',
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

function buildFollowUpPrompt(params: {
  title: string;
  selectionText: string;
  surroundingContext: string;
  baseExplanation: string | null;
  history: Array<{ role: 'user' | 'assistant'; contentMd: string }>;
  question: string;
}): string {
  const historyLines = params.history
    .map((m) => `${m.role === 'user' ? 'Reader' : 'Assistant'}: ${m.contentMd}`)
    .join('\n\n');

  return [
    `You are answering a follow-up question about a highlighted passage from "${params.title}".`,
    'Stay strictly grounded in the surrounding context, the passage, and prior notes. If the context is insufficient, say so clearly instead of inventing details.',
    'Respond concisely in clean Markdown.',
    '',
    '<surrounding_context>',
    params.surroundingContext || params.selectionText,
    '</surrounding_context>',
    '',
    '<highlighted_passage>',
    params.selectionText,
    '</highlighted_passage>',
    params.baseExplanation ? `\n<prior_explanation>\n${params.baseExplanation}\n</prior_explanation>` : '',
    historyLines ? `\n<conversation_history>\n${historyLines}\n</conversation_history>` : '',
    '',
    `Reader follow-up question: ${params.question}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function parseJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  return JSON.parse(unfenced);
}

function initSseHeaders(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

function sendSseEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export function ensureHighlight(
  db: DatabaseService,
  documentId: string,
  locator: TextLocator,
  surroundingContext: string,
) {
  const existing = db.findHighlightByLocator(documentId, locator);
  if (existing) return existing;
  return db.insertHighlight({
    documentId,
    section: locator.section,
    exact: locator.exact,
    prefix: locator.prefix,
    suffix: locator.suffix,
    surroundingContext,
  });
}

function mimeToExt(rawMime: string | undefined): { mime: string; ext: 'png' | 'jpg' | 'webp' } | null {
  const normalized = (rawMime || '').trim().toLowerCase();
  if (normalized === 'image/png') return { mime: 'image/png', ext: 'png' };
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (normalized === 'image/webp') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

export function extractFriendlyAiError(
  err: unknown,
  fallback: string,
  options?: { includeImageBillingHint?: boolean },
): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : fallback;
  const errStatus =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  let parsedCode: number | undefined;
  let parsedStatus: string | undefined;
  let parsedMessage: string | undefined;
  try {
    const outer = JSON.parse(raw) as {
      error?: { code?: number; status?: string; message?: string };
    };
    parsedCode = outer?.error?.code;
    parsedStatus = outer?.error?.status;
    parsedMessage = outer?.error?.message;
  } catch {
    // not JSON
  }

  const isQuotaError =
    errStatus === 429 ||
    parsedCode === 429 ||
    parsedStatus === 'RESOURCE_EXHAUSTED' ||
    /RESOURCE_EXHAUSTED|quota exceeded/i.test(raw);

  if (isQuotaError) {
    const detail = parsedMessage ? parsedMessage.split('\n')[0] : 'Quota exceeded for this Gemini model.';
    const billingHint =
      options?.includeImageBillingHint !== false && /limit:\s*0/i.test(raw)
        ? ' Image generation requires a billing-enabled Gemini API key.'
        : '';
    return {
      status: 429,
      message: `Gemini API quota exceeded (429): ${detail}${billingHint}`,
    };
  }

  return {
    status: Number.isFinite(errStatus) && errStatus >= 400 && errStatus < 600 ? errStatus : 500,
    message: parsedMessage || raw || fallback,
  };
}

function extToMime(storageKey: string): string {
  const ext = path.extname(storageKey).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

export interface ExplainRouterOptions {
  db: DatabaseService;
  storage: StorageService;
  getAIClient?: () => AIClient | null;
  textLimitPerMin?: number;
  imageLimitPerMin?: number;
}

export function createExplainRouters(options: ExplainRouterOptions) {
  const { db, storage } = options;
  const resolveAI = options.getAIClient ?? getAI;

  const textLimitPerMin =
    options.textLimitPerMin ?? (Number(process.env.EXPLAIN_TEXT_RATE_LIMIT) || 60);
  const imageLimitPerMin =
    options.imageLimitPerMin ?? (Number(process.env.EXPLAIN_IMAGE_RATE_LIMIT) || 20);

  const textLimiter = rateLimit({
    windowMs: 60_000,
    max: textLimitPerMin,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Text explanation rate limit exceeded. Please wait a moment and try again.' },
  });

  const imageLimiter = rateLimit({
    windowMs: 60_000,
    max: imageLimitPerMin,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Image generation rate limit exceeded. Please wait a moment and try again.' },
  });

  const explainRouter = express.Router();

  explainRouter.post('/text', textLimiter, async (req, res) => {
    const parsed = explainTextSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid explain text request.', issues: parsed.error.issues });
      return;
    }

    const { documentId, locator, level } = parsed.data;
    const surroundingContext = capSurroundingContext(
      parsed.data.surroundingContext || locator.exact,
      locator.exact,
    );

    const document = db.getDocumentById(documentId);
    if (!document) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const cacheKey = buildExplanationCacheKey({
      documentId,
      selectionText: locator.exact,
      surroundingContext,
      modality: 'text',
      variant: level,
      promptVersion: TEXT_PROMPT_VERSION,
    });

    const cached = db.getExplanationByCacheKey(cacheKey);
    if (cached) {
      initSseHeaders(res);
      sendSseEvent(res, 'done', {
        highlightId: cached.highlightId,
        explanation: stripAssetKey(cached),
        cached: true,
      });
      res.end();
      return;
    }

    const ai = resolveAI();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    let aborted = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
      }
    });

    initSseHeaders(res);
    sendSseEvent(res, 'meta', {
      cached: false,
      level,
      model: TEXT_MODEL,
      promptVersion: TEXT_PROMPT_VERSION,
    });

    let fullText = '';
    try {
      const prompt = buildTextPrompt({
        title: document.title,
        selectionText: locator.exact,
        surroundingContext,
        level,
      });

      const stream = await ai.models.generateContentStream({
        model: assertAllowedModel(TEXT_MODEL),
        contents: { parts: [{ text: prompt }] },
      });

      for await (const chunk of stream) {
        if (aborted) break;
        const text = typeof chunk?.text === 'string' ? chunk.text : '';
        if (text) {
          fullText += text;
          sendSseEvent(res, 'chunk', { text });
        }
      }

      if (aborted) {
        res.end();
        return;
      }

      if (!fullText.trim()) {
        sendSseEvent(res, 'error', { error: 'Model returned an empty explanation.' });
        res.end();
        return;
      }

      const highlight = ensureHighlight(db, documentId, locator, surroundingContext);
      let explanation;
      try {
        explanation = db.insertExplanation({
          highlightId: highlight.id,
          cacheKey,
          modality: 'text',
          variant: level,
          promptVersion: TEXT_PROMPT_VERSION,
          contentMd: fullText.trim(),
          caption: null,
          assetKey: null,
          visualPrompt: null,
          modelUsed: TEXT_MODEL,
        });
      } catch (insertErr) {
        const existing = db.getExplanationByCacheKey(cacheKey);
        if (!existing) throw insertErr;
        explanation = existing;
      }

      sendSseEvent(res, 'done', {
        highlightId: highlight.id,
        explanation: stripAssetKey(explanation),
        cached: false,
      });
      res.end();
    } catch (err) {
      console.error('Text explanation stream error:', err);
      const friendly = extractFriendlyAiError(err, 'Failed to generate explanation.');
      if (!aborted) {
        sendSseEvent(res, 'error', { error: friendly.message });
      }
      res.end();
    }
  });

  explainRouter.post('/text/followup', textLimiter, async (req, res) => {
    const parsed = followupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid follow-up request.', issues: parsed.error.issues });
      return;
    }

    const { highlightId, question } = parsed.data;
    const highlight = db.getHighlightById(highlightId);
    if (!highlight) {
      res.status(404).json({ error: 'Highlight not found.' });
      return;
    }

    const document = db.getDocumentById(highlight.documentId);
    if (!document) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const ai = resolveAI();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const history = db.listMessagesForHighlight(highlightId, MAX_FOLLOWUP_HISTORY);
    const baseExp = db.getLatestTextExplanationForHighlight(highlightId)?.contentMd ?? null;

    const previewUserMessage = {
      id: `pending-${crypto.randomUUID()}`,
      highlightId,
      role: 'user' as const,
      contentMd: question,
      createdAt: new Date().toISOString(),
    };

    let aborted = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
      }
    });

    initSseHeaders(res);
    sendSseEvent(res, 'meta', { userMessage: previewUserMessage, model: TEXT_MODEL });

    let fullAnswer = '';
    try {
      const prompt = buildFollowUpPrompt({
        title: document.title,
        selectionText: highlight.exact,
        surroundingContext: highlight.surroundingContext,
        baseExplanation: baseExp,
        history,
        question,
      });

      const stream = await ai.models.generateContentStream({
        model: assertAllowedModel(TEXT_MODEL),
        contents: { parts: [{ text: prompt }] },
      });

      for await (const chunk of stream) {
        if (aborted) break;
        const text = typeof chunk?.text === 'string' ? chunk.text : '';
        if (text) {
          fullAnswer += text;
          sendSseEvent(res, 'chunk', { text });
        }
      }

      if (aborted) {
        res.end();
        return;
      }

      if (!fullAnswer.trim()) {
        sendSseEvent(res, 'error', { error: 'Model returned an empty answer.' });
        res.end();
        return;
      }

      // Persist both turns only on full stream completion so failures/aborts leave no orphans.
      const userMessage = db.insertExplanationMessage({
        highlightId,
        role: 'user',
        contentMd: question,
      });
      const assistantMessage = db.insertExplanationMessage({
        highlightId,
        role: 'assistant',
        contentMd: fullAnswer.trim(),
      });

      sendSseEvent(res, 'done', {
        highlightId,
        userMessage,
        assistantMessage,
      });
      res.end();
    } catch (err) {
      console.error('Follow-up stream error:', err);
      const friendly = extractFriendlyAiError(err, 'Failed to generate follow-up answer.');
      if (!aborted) {
        sendSseEvent(res, 'error', { error: friendly.message });
      }
      res.end();
    }
  });

  explainRouter.post('/image', imageLimiter, async (req, res) => {
    const parsed = explainImageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid explain image request.', issues: parsed.error.issues });
      return;
    }

    const { documentId, locator, style, regenerate } = parsed.data;
    const surroundingContext = capSurroundingContext(
      parsed.data.surroundingContext || locator.exact,
      locator.exact,
    );

    const document = db.getDocumentById(documentId);
    if (!document) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const cacheKey = buildExplanationCacheKey({
      documentId,
      selectionText: locator.exact,
      surroundingContext,
      modality: 'image',
      variant: style,
      promptVersion: IMAGE_PROMPT_VERSION,
    });

    if (!regenerate) {
      const cached = db.getExplanationByCacheKey(cacheKey);
      if (cached && cached.assetKey && storage.exists(cached.assetKey)) {
        res.status(200).json({
          highlightId: cached.highlightId,
          explanation: stripAssetKey(cached),
          cached: true,
        });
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

    // Step 1: Visual planner (retry once on JSON/schema failure)
    const plannerPrompt = buildVisualPlannerPrompt({
      title: document.title,
      selectionText: locator.exact,
      surroundingContext,
      style,
    });

    let plan: z.infer<typeof visualPlanSchema> | null = null;
    let lastPlanError = '';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const planResponse = await ai.models.generateContent({
          model: assertAllowedModel(TEXT_MODEL),
          contents: {
            parts: [
              {
                text:
                  attempt === 0
                    ? plannerPrompt
                    : `${plannerPrompt}\n\nPrevious response was invalid JSON (${lastPlanError}). Return ONLY a valid JSON object matching the exact schema.`,
              },
            ],
          },
          config: {
            responseMimeType: 'application/json',
          },
        });
        const rawText = planResponse.text || '';
        const validated = visualPlanSchema.safeParse(parseJsonObject(rawText));
        if (validated.success) {
          plan = validated.data;
          break;
        }
        lastPlanError = validated.error.issues.map((i) => i.message).join('; ');
      } catch (err) {
        lastPlanError = err instanceof Error ? err.message : 'Invalid JSON output';
      }
    }

    if (!plan) {
      res.status(502).json({
        error: `Visual planner failed to return valid JSON: ${lastPlanError || 'unknown error'}`,
      });
      return;
    }

    // Step 2: Image generation
    let assetKey: string | null = null;
    try {
      const labelInstruction = plan.skipTextLabels
        ? 'Do not render any text or labels inside the image.'
        : 'Keep any in-image text labels strictly to 1-3 short legible words maximum.';

      const finalImagePrompt = `${plan.imagePrompt}\n${labelInstruction}`;
      const imageResponse = await ai.models.generateContent({
        model: assertAllowedModel(IMAGE_MODEL),
        contents: { parts: [{ text: finalImagePrompt }] },
        config: {
          imageConfig: {
            aspectRatio: '1:1',
            imageSize: '1K',
          },
        },
      });

      let rawBase64: string | null = null;
      let rawMime: string | undefined;
      for (const part of imageResponse.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData?.data) {
          rawBase64 = part.inlineData.data;
          rawMime = part.inlineData.mimeType;
          break;
        }
      }

      if (!rawBase64) {
        res.status(502).json({ error: 'Image model returned no image data.' });
        return;
      }

      const safeImage = mimeToExt(rawMime);
      if (!safeImage) {
        res.status(502).json({ error: `Unsupported image MIME type returned: ${rawMime || 'unknown'}` });
        return;
      }

      const imageBuffer = Buffer.from(rawBase64, 'base64');
      if (imageBuffer.byteLength === 0) {
        res.status(502).json({ error: 'Decoded image payload is empty.' });
        return;
      }

      assetKey = storage.writeFileAtomic('assets', `${crypto.randomUUID()}.${safeImage.ext}`, imageBuffer);
      const highlight = ensureHighlight(db, documentId, locator, surroundingContext);

      let stored;
      if (regenerate) {
        const replaced = db.replaceExplanationByCacheKey({
          highlightId: highlight.id,
          cacheKey,
          modality: 'image',
          variant: style,
          promptVersion: IMAGE_PROMPT_VERSION,
          contentMd: plan.altText,
          caption: plan.caption,
          assetKey,
          visualPrompt: finalImagePrompt,
          modelUsed: IMAGE_MODEL,
        });
        stored = replaced.explanation;
        if (replaced.previousAssetKey && replaced.previousAssetKey !== assetKey) {
          try {
            storage.deleteFileIfExists(replaced.previousAssetKey);
          } catch (cleanupErr) {
            console.error('Failed to delete replaced asset:', replaced.previousAssetKey, cleanupErr);
          }
        }
      } else {
        try {
          stored = db.insertExplanation({
            highlightId: highlight.id,
            cacheKey,
            modality: 'image',
            variant: style,
            promptVersion: IMAGE_PROMPT_VERSION,
            contentMd: plan.altText,
            caption: plan.caption,
            assetKey,
            visualPrompt: finalImagePrompt,
            modelUsed: IMAGE_MODEL,
          });
        } catch (insertErr) {
          // Clean up newly written asset if concurrent insert won the cache key race.
          storage.deleteFileIfExists(assetKey);
          assetKey = null;
          const existing = db.getExplanationByCacheKey(cacheKey);
          if (existing && existing.assetKey && storage.exists(existing.assetKey)) {
            res.status(200).json({
              highlightId: existing.highlightId,
              explanation: stripAssetKey(existing),
              cached: true,
            });
            return;
          }
          throw insertErr;
        }
      }

      res.status(200).json({
        highlightId: highlight.id,
        explanation: stripAssetKey(stored),
        cached: false,
      });
    } catch (err) {
      if (assetKey) {
        try {
          storage.deleteFileIfExists(assetKey);
        } catch {
          // ignore cleanup failure
        }
      }
      console.error('Image explanation error:', err);
      const friendly = extractFriendlyAiError(err, 'Failed to generate visual explanation.');
      res.status(friendly.status).json({
        error: friendly.message,
      });
    }
  });

  const assetsRouter = express.Router();
  assetsRouter.get('/:id', (req, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid asset id.' });
      return;
    }

    const explanation = db.getExplanationById(id);
    if (!explanation || !explanation.assetKey) {
      res.status(404).json({ error: 'Asset not found.' });
      return;
    }

    if (!storage.exists(explanation.assetKey)) {
      res.status(404).json({ error: 'Asset file is missing on disk.' });
      return;
    }

    res.setHeader('Content-Type', extToMime(explanation.assetKey));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

    const stream = storage.readFileStream(explanation.assetKey);
    stream.on('error', (err) => {
      console.error('Asset stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to stream asset.' });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  });

  const highlightsRouter = express.Router();
  highlightsRouter.get('/recent', (req, res) => {
    const rawLimit = req.query.limit;
    const parsedLimit =
      typeof rawLimit === 'string' && rawLimit.trim() !== '' ? Number(rawLimit) : 6;
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(20, Math.max(1, Math.trunc(parsedLimit)))
      : 6;
    res.json({ highlights: db.listRecentHighlights(limit) });
  });

  highlightsRouter.delete('/:id', (req, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid highlight id.' });
      return;
    }

    const { deleted, assetKeys } = db.deleteHighlight(id);
    if (!deleted) {
      res.status(404).json({ error: 'Highlight not found.' });
      return;
    }

    for (const key of assetKeys) {
      try {
        storage.deleteFileIfExists(key);
      } catch (err) {
        console.error('Failed to delete highlight asset:', key, err);
      }
    }

    res.json({ deleted: true, id });
  });

  return { explainRouter, assetsRouter, highlightsRouter };
}
