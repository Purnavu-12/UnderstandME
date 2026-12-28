import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { assertAllowedModel, getAI, TEXT_MODEL, type AIClient } from './ai.ts';
import type { DatabaseService } from './db.ts';
import { extractFriendlyAiError } from './explain.ts';
import { isValidUuid } from './security.ts';

const MAX_OCR_IMAGE_BYTES = 4 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

const ocrRequestSchema = z.object({
  imageBase64: z.string().trim().min(16),
  mimeType: z.enum(['image/png', 'image/jpeg']),
  force: z.boolean().optional().default(false),
});

function hasExpectedImageMagic(buffer: Buffer, mimeType: 'image/png' | 'image/jpeg'): boolean {
  if (mimeType === 'image/png') {
    return buffer.byteLength >= PNG_MAGIC.byteLength && buffer.subarray(0, 8).equals(PNG_MAGIC);
  }
  return buffer.byteLength >= JPEG_MAGIC.byteLength && buffer.subarray(0, 3).equals(JPEG_MAGIC);
}

function buildOcrPrompt(): string {
  return [
    'Transcribe all legible text from this scanned document page verbatim into clean plain text and paragraphs.',
    'Preserve headings, lists, punctuation, and natural reading order.',
    'Do not summarize, explain, invent, or hallucinate missing words.',
    'If the page contains no legible text, respond with exactly: [no legible text]',
  ].join('\n');
}

export interface OcrRouterOptions {
  db: DatabaseService;
  getAIClient?: () => AIClient | null;
  limitPerMin?: number;
}

export function createOcrRouter(options: OcrRouterOptions): express.Router {
  const { db } = options;
  const resolveAI = options.getAIClient ?? getAI;
  const limitPerMin =
    options.limitPerMin ?? (Number(process.env.EXPLAIN_TEXT_RATE_LIMIT) || 60);

  const ocrLimiter = rateLimit({
    windowMs: 60_000,
    max: limitPerMin,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'OCR rate limit exceeded. Please wait a moment and try again.' },
  });

  const router = express.Router();

  router.get('/:id/pages/:page/ocr', (req, res) => {
    const { id, page: rawPage } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid document id.' });
      return;
    }

    const page = Number(rawPage);
    if (!Number.isInteger(page) || page < 1) {
      res.status(400).json({ error: 'Invalid page number.' });
      return;
    }

    const doc = db.getDocumentById(id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (doc.format !== 'pdf') {
      res.status(400).json({ error: 'OCR is only supported for PDF documents.' });
      return;
    }
    if (doc.pageCount && page > doc.pageCount) {
      res.status(400).json({ error: 'Page number exceeds document length.' });
      return;
    }

    const cached = db.getDocumentPage(id, page, 'ocr');
    if (!cached) {
      res.json({ page, text: null, cached: false });
      return;
    }
    res.json({ page, text: cached.textContent, cached: true });
  });

  router.post('/:id/pages/:page/ocr', ocrLimiter, async (req, res) => {
    const { id, page: rawPage } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid document id.' });
      return;
    }

    const page = Number(rawPage);
    if (!Number.isInteger(page) || page < 1) {
      res.status(400).json({ error: 'Invalid page number.' });
      return;
    }

    const parsed = ocrRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid OCR request payload.', issues: parsed.error.issues });
      return;
    }

    const doc = db.getDocumentById(id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (doc.format !== 'pdf') {
      res.status(400).json({ error: 'OCR is only supported for PDF documents.' });
      return;
    }
    if (doc.pageCount && page > doc.pageCount) {
      res.status(400).json({ error: 'Page number exceeds document length.' });
      return;
    }

    const { mimeType, force } = parsed.data;
    const strippedBase64 = parsed.data.imageBase64.replace(
      /^data:image\/(?:png|jpeg|jpg);base64,/i,
      '',
    );
    const cleanedBase64 = strippedBase64.replace(/\s+/g, '');

    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64)) {
      res.status(400).json({ error: 'Invalid Base64 image data.' });
      return;
    }

    const approxBytes = Math.floor((cleanedBase64.length * 3) / 4);
    if (approxBytes > MAX_OCR_IMAGE_BYTES + 4) {
      res.status(413).json({ error: 'OCR page image exceeds the 4 MB limit.' });
      return;
    }

    const imageBuffer = Buffer.from(cleanedBase64, 'base64');
    if (imageBuffer.byteLength === 0) {
      res.status(400).json({ error: 'Decoded OCR image is empty.' });
      return;
    }
    if (imageBuffer.byteLength > MAX_OCR_IMAGE_BYTES) {
      res.status(413).json({ error: 'OCR page image exceeds the 4 MB limit.' });
      return;
    }
    if (!hasExpectedImageMagic(imageBuffer, mimeType)) {
      res.status(400).json({ error: `Image data does not match declared MIME type (${mimeType}).` });
      return;
    }

    if (!force) {
      const cached = db.getDocumentPage(id, page, 'ocr');
      if (cached) {
        res.json({ page, text: cached.textContent, cached: true });
        return;
      }
    }

    const ai = resolveAI();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: assertAllowedModel(TEXT_MODEL),
        contents: {
          parts: [
            { text: buildOcrPrompt() },
            {
              inlineData: {
                mimeType,
                data: cleanedBase64,
              },
            },
          ],
        },
      });

      const transcribed = (
        response.text ??
        response.candidates?.[0]?.content?.parts
          ?.map((part) => (typeof part.text === 'string' ? part.text : ''))
          .join('') ??
        ''
      ).trim();

      if (!transcribed) {
        res.status(502).json({ error: 'OCR model returned an empty transcription.' });
        return;
      }

      db.upsertDocumentPage({
        documentId: id,
        section: page,
        textContent: transcribed,
        source: 'ocr',
      });

      res.json({ page, text: transcribed, cached: false });
    } catch (err) {
      console.error('OCR error:', err);
      const friendly = extractFriendlyAiError(err, 'Failed to run OCR on page.', {
        includeImageBillingHint: false,
      });
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  return router;
}
