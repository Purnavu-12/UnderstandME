import { GoogleGenAI } from '@google/genai';

const ALLOWED_MODEL_RE = /^(?!.*\.\.)(gemini-|imagen-)[a-zA-Z0-9._-]{1,64}$/;

export function assertAllowedModel(model: string): string {
  if (!ALLOWED_MODEL_RE.test(model)) {
    throw new Error('Disallowed model name.');
  }
  return model;
}

export const IMAGE_MODEL = assertAllowedModel('gemini-3.1-flash-lite-image');
export const TEXT_MODEL = assertAllowedModel('gemini-3.5-flash-lite');

export function stripHttpOptions(val: any): any {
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

export function getApiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
}

export interface AIGenerateResponse {
  text?: string;
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        inlineData?: {
          data?: string;
          mimeType?: string;
        };
      }>;
    };
  }>;
}

export interface AIClient {
  models: {
    generateContent(params: {
      model: string;
      contents: unknown;
      config?: Record<string, unknown>;
    }): Promise<AIGenerateResponse>;
    generateContentStream(params: {
      model: string;
      contents: unknown;
      config?: Record<string, unknown>;
    }): Promise<AsyncIterable<{ text?: string }>>;
  };
}

export function getAI(): AIClient | null {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'understandme-local',
      },
    },
  }) as unknown as AIClient;
}
