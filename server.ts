import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';

dotenv.config({ path: '.env.local' });
dotenv.config({ path: '.env' });

const ALLOWED_MODEL_RE = /^(?!.*\.\.)(gemini-|imagen-)[a-zA-Z0-9._-]{1,64}$/;
function assertAllowedModel(model: string): string {
  if (!ALLOWED_MODEL_RE.test(model)) {
    throw new Error('Disallowed model name.');
  }
  return model;
}

const IMAGE_MODEL = assertAllowedModel('gemini-3.1-flash-lite-image');
const TEXT_MODEL = assertAllowedModel('gemini-3.5-flash-lite');

function stripHttpOptions(val: any): any {
  if (!val || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(stripHttpOptions);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    if (
      k === 'httpOptions' ||
      k === 'http_options' ||
      k === '__proto__' ||
      k === 'constructor' ||
      k === 'prototype' ||
      k === 'cachedContent' ||
      k === 'cached_content' ||
      k === 'fileSearch' ||
      k === 'file_search' ||
      k === 'corpora' ||
      k === 'semanticRetriever' ||
      k === 'semantic_retriever'
    ) continue;
    if ((k === 'fileData' || k === 'file_data') && v && typeof v === 'object') {
      const rawU = (v as any).fileUri ?? (v as any).file_uri;
      const u = typeof rawU === 'string' ? rawU.trim() : '';
      if (!/^https:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(u)) continue;
    }
    out[k] = stripHttpOptions(v);
  }
  return out;
}

function getApiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
}

function getAI(): GoogleGenAI | null {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'understandme-local',
      },
    },
  });
}

function parseTrustProxy(rawValue: string | undefined): boolean | number | string {
  const normalized = (rawValue ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'false') return false;
  if (normalized === 'true') return true;
  if (/^\d+$/.test(normalized)) return Number(normalized);
  return rawValue!.trim();
}

function getRuntimeDir(): string {
  return typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));
}

function resolveDistPath(runtimeDir: string): string {
  return path.basename(runtimeDir) === 'dist'
    ? runtimeDir
    : path.join(runtimeDir, 'dist');
}

async function startServer() {
  const app = express();
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ limit: '10mb', extended: true }));
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === 'object') {
      req.body = stripHttpOptions(req.body);
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      aiConfigured: getApiKey().length > 0,
      storageReady: false,
      dbReady: false,
      nodeVersion: process.version,
      models: {
        text: TEXT_MODEL,
        image: IMAGE_MODEL,
      },
    });
  });

  app.post('/api/generate-image', async (req, res) => {
    try {
      const { prompt } = req.body || {};
      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Prompt is required' });
      }

      const ai = getAI();
      if (!ai) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server.',
        });
      }

      console.log('Generating image and explanation for prompt:', prompt);
      const [imageResponse, textResponse] = await Promise.all([
        ai.models.generateContent({
          model: assertAllowedModel(IMAGE_MODEL),
          contents: {
            parts: [
              {
                text: prompt,
              },
            ],
          },
          config: {
            imageConfig: {
              aspectRatio: '1:1',
              imageSize: '1K',
            },
          },
        }),
        ai.models.generateContent({
          model: assertAllowedModel(TEXT_MODEL),
          contents: {
            parts: [
              {
                text: `Provide a short, 2 to 3 line definition or brief explanation of "${prompt}". Return only the text without any markup.`,
              },
            ],
          },
        }),
      ]);

      let imageUrl: string | null = null;
      for (const part of imageResponse.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData?.data) {
          const base64EncodeString = part.inlineData.data;
          const rawMime = typeof part.inlineData.mimeType === 'string' ? part.inlineData.mimeType : '';
          const safeMime = /^image\/(?:png|jpeg|webp|gif)$/.test(rawMime) ? rawMime : 'image/png';
          imageUrl = `data:${safeMime};base64,${base64EncodeString}`;
          break;
        }
      }

      if (imageUrl) {
        res.json({ imageUrl, explanation: textResponse.text });
      } else {
        res.status(500).json({ error: 'No image found in response' });
      }
    } catch (error: any) {
      console.error('Image generation error:', error);
      res.status(500).json({ error: error.message || 'Failed to generate image' });
    }
  });

  app.post('/api/generate-content', async (req, res) => {
    try {
      const { query } = req.body || {};
      if (!query || typeof query !== 'string' || !query.trim()) {
        return res.status(400).json({ error: 'Query is required' });
      }

      const ai = getAI();
      if (!ai) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server.',
        });
      }

      console.log('Generating content for:', query);
      const response = await ai.models.generateContent({
        model: assertAllowedModel(TEXT_MODEL),
        contents: {
          parts: [
            {
              text: `Write a detailed article about "${query}". Return the response as a JSON object with two fields: "title" (a suitable title) and "paragraphs" (an array of strings, where each string is a paragraph of the article, at least 5 paragraphs). Do not include any markdown formatting outside the JSON object.`,
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
        },
      });

      const text = response.text;
      if (text) {
        try {
          const parsed = JSON.parse(text);
          res.json(parsed);
        } catch (e) {
          console.error('Failed to parse JSON response:', e);
          res.status(500).json({ error: 'Failed to parse JSON response' });
        }
      } else {
        res.status(500).json({ error: 'No text content found' });
      }
    } catch (error: any) {
      console.error('Content generation error:', error);
      res.status(500).json({ error: error.message || 'Failed to generate content' });
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'API route not found',
      path: req.originalUrl,
    });
  });

  const runtimeDir = getRuntimeDir();
  const isProdMode =
    process.env.NODE_ENV === 'production' || path.basename(runtimeDir) === 'dist';

  if (!isProdMode) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = resolveDistPath(runtimeDir);
    app.use(['/server.cjs', '/server.cjs.map'], (_req, res) => res.status(404).end());
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
