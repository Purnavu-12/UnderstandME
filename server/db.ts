import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type {
  DocumentFormat,
  DocumentPageSource,
  DocumentRecord,
  DocumentSummary,
  ExplanationMessage,
  ExplanationModality,
  ExplanationRecord,
  HighlightRecord,
  HighlightWithExplanations,
  RecentHighlightSummary,
  SearchResultItem,
  SearchResultKind,
  SearchSnippetPart,
  TextLocator,
  TocEntry,
  VideoJobRecord,
  VideoJobStatus,
  VideoStoryboard,
  VideoTrack,
} from '../shared/types.ts';

export const SCHEMA_VERSION = 4;

const SNIPPET_START = '\u0001';
const SNIPPET_END = '\u0002';
const FTS_RESERVED_WORDS = new Set(['or', 'and', 'not', 'near']);

export function buildSafeFtsQuery(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[^\p{L}\p{N}_]+/gu, ' ').trim();
  if (!cleaned) return null;

  const tokens = cleaned
    .split(/\s+/)
    .filter((token) => token.length > 0 && !FTS_RESERVED_WORDS.has(token.toLowerCase()))
    .slice(0, 10);

  if (tokens.length === 0) return null;
  return tokens.map((token) => `"${token}"*`).join(' ');
}

export function parseSnippetParts(rawSnippet: string): SearchSnippetPart[] {
  const parts: SearchSnippetPart[] = [];
  if (!rawSnippet) return parts;

  let cursor = 0;
  while (cursor < rawSnippet.length) {
    const startIdx = rawSnippet.indexOf(SNIPPET_START, cursor);
    if (startIdx === -1) {
      const tail = rawSnippet.slice(cursor).replace(/[\u0001\u0002]/g, '');
      if (tail) parts.push({ text: tail, match: false });
      break;
    }
    if (startIdx > cursor) {
      parts.push({ text: rawSnippet.slice(cursor, startIdx), match: false });
    }
    const endIdx = rawSnippet.indexOf(SNIPPET_END, startIdx + 1);
    if (endIdx === -1) {
      const rest = rawSnippet.slice(startIdx + 1).replace(/[\u0001\u0002]/g, '');
      if (rest) parts.push({ text: rest, match: true });
      break;
    }
    const matchText = rawSnippet.slice(startIdx + 1, endIdx);
    if (matchText) parts.push({ text: matchText, match: true });
    cursor = endIdx + 1;
  }

  return parts;
}

export interface DocumentPageRecord {
  documentId: string;
  section: number;
  textContent: string;
  source: DocumentPageSource;
  updatedAt: string;
}

export interface UpsertDocumentPageInput {
  documentId: string;
  section: number;
  textContent: string;
  source: DocumentPageSource;
}

interface DocumentPageRow {
  document_id: string;
  section: number;
  text_content: string;
  source: string;
  updated_at: string;
}

interface SearchRow {
  kind: string;
  document_id: string;
  document_title: string;
  document_format: string;
  highlight_id: string;
  section: number;
  snippet_text: string;
  score: number;
}

interface DocumentRow {
  id: string;
  title: string;
  author: string | null;
  format: string;
  storage_key: string;
  sha256: string;
  byte_size: number;
  page_count: number | null;
  needs_ocr: number;
  toc_json: string;
  progress_section: number;
  progress_percent: number;
  highlight_count: number;
  created_at: string;
  last_opened_at: string | null;
}

interface RecentHighlightRow {
  id: string;
  document_id: string;
  document_title: string;
  document_format: string;
  section: number;
  exact: string;
  has_text: number;
  has_image: number;
  has_video: number;
  created_at: string;
}

interface VideoJobRow {
  id: string;
  document_id: string;
  highlight_id: string | null;
  cache_key: string;
  track: string;
  status: string;
  progress_label: string | null;
  storyboard_json: string | null;
  model_used: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

interface HighlightRow {
  id: string;
  document_id: string;
  section: number;
  exact: string;
  prefix: string;
  suffix: string;
  surrounding_context: string;
  created_at: string;
}

interface ExplanationRow {
  id: string;
  highlight_id: string;
  cache_key: string;
  modality: string;
  variant: string;
  prompt_version: string;
  content_md: string | null;
  caption: string | null;
  asset_key: string | null;
  visual_prompt: string | null;
  model_used: string | null;
  created_at: string;
}

interface ExplanationMessageRow {
  id: string;
  highlight_id: string;
  role: string;
  content_md: string;
  created_at: string;
}

export interface StoredExplanation extends ExplanationRecord {
  assetKey: string | null;
}

export interface InsertDocumentInput {
  id?: string;
  title: string;
  author?: string | null;
  format: DocumentFormat;
  storageKey: string;
  sha256: string;
  byteSize: number;
  pageCount?: number | null;
  needsOcr?: boolean;
  toc: TocEntry[];
}

export interface InsertHighlightInput {
  id?: string;
  documentId: string;
  section: number;
  exact: string;
  prefix: string;
  suffix: string;
  surroundingContext: string;
}

export interface InsertExplanationInput {
  id?: string;
  highlightId: string;
  cacheKey: string;
  modality: ExplanationModality;
  variant: string;
  promptVersion: string;
  contentMd: string | null;
  caption: string | null;
  assetKey: string | null;
  visualPrompt: string | null;
  modelUsed: string | null;
}

export interface InsertExplanationMessageInput {
  id?: string;
  highlightId: string;
  role: 'user' | 'assistant';
  contentMd: string;
}

export interface CreateVideoJobInput {
  id?: string;
  documentId: string;
  highlightId?: string | null;
  cacheKey: string;
  track: VideoTrack;
  status?: VideoJobStatus;
  progressLabel?: string | null;
  storyboard?: VideoStoryboard | null;
  modelUsed?: string | null;
  errorMessage?: string | null;
}

export interface UpdateVideoJobInput {
  highlightId?: string | null;
  status?: VideoJobStatus;
  progressLabel?: string | null;
  storyboard?: VideoStoryboard | null;
  modelUsed?: string | null;
  errorMessage?: string | null;
}

export interface DatabaseService {
  readonly dbPath: string;
  isReady(): boolean;
  getSchemaVersion(): number;
  listDocuments(): DocumentSummary[];
  getDocumentById(id: string): DocumentRecord | null;
  getDocumentBySha256(sha256: string): DocumentRecord | null;
  insertDocument(input: InsertDocumentInput): DocumentRecord;
  touchDocumentOpened(id: string): DocumentRecord | null;
  updateDocumentMetadata(
    id: string,
    updates: { title?: string; author?: string | null },
  ): DocumentRecord | null;
  updateDocumentProgress(
    id: string,
    section: number,
    progressPercent?: number,
  ): DocumentRecord | null;
  deleteDocument(id: string): DocumentRecord | null;
  findHighlightByLocator(documentId: string, locator: TextLocator): HighlightRecord | null;
  getHighlightById(id: string): HighlightRecord | null;
  listHighlightsForDocument(documentId: string): HighlightWithExplanations[];
  listRecentHighlights(limit?: number): RecentHighlightSummary[];
  insertHighlight(input: InsertHighlightInput): HighlightRecord;
  deleteHighlight(id: string): { deleted: boolean; assetKeys: string[] };
  getExplanationById(id: string): StoredExplanation | null;
  getExplanationByCacheKey(cacheKey: string): StoredExplanation | null;
  getLatestTextExplanationForHighlight(highlightId: string): StoredExplanation | null;
  insertExplanation(input: InsertExplanationInput): StoredExplanation;
  replaceExplanationByCacheKey(input: InsertExplanationInput): {
    explanation: StoredExplanation;
    previousAssetKey: string | null;
  };
  listMessagesForHighlight(highlightId: string, limit?: number): ExplanationMessage[];
  insertExplanationMessage(input: InsertExplanationMessageInput): ExplanationMessage;
  listAssetKeysForDocument(documentId: string): string[];
  countDocumentRelations(documentId: string): {
    highlights: number;
    explanations: number;
    messages: number;
  };
  getDocumentPage(
    documentId: string,
    section: number,
    source?: DocumentPageSource,
  ): DocumentPageRecord | null;
  countDocumentPages(documentId: string): number;
  upsertDocumentPage(input: UpsertDocumentPageInput): DocumentPageRecord;
  upsertDocumentPages(
    documentId: string,
    pages: Array<{ section: number; textContent: string; source: DocumentPageSource }>,
  ): void;
  search(
    query: string,
    options?: { documentId?: string; limit?: number },
  ): SearchResultItem[];
  syncMissingAnnotationsToSearchIndex(): number;
  getVideoJobById(id: string): VideoJobRecord | null;
  getVideoJobByCacheKey(cacheKey: string): VideoJobRecord | null;
  createVideoJob(input: CreateVideoJobInput): VideoJobRecord;
  updateVideoJob(id: string, updates: UpdateVideoJobInput): VideoJobRecord | null;
  listVideoJobsForDocument(documentId: string): VideoJobRecord[];
  deleteVideoJob(id: string): boolean;
  recoverInterruptedVideoJobs(): number;
  close(): void;
}

function parseToc(raw: string): TocEntry[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TocEntry[]) : [];
  } catch {
    return [];
  }
}

function mapSummary(row: DocumentRow): DocumentSummary {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    format: row.format as DocumentFormat,
    byteSize: row.byte_size,
    pageCount: row.page_count,
    needsOcr: Boolean(row.needs_ocr),
    progressSection: row.progress_section,
    progressPercent: Math.max(0, Math.min(1, Number(row.progress_percent ?? 0) || 0)),
    highlightCount: Number(row.highlight_count ?? 0),
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
  };
}

function makeHighlightSnippet(exact: string, maxChars = 140): string {
  const normalized = exact.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  const sliced = normalized.slice(0, maxChars).replace(/\s+\S*$/, '').trim();
  return `${sliced || normalized.slice(0, maxChars).trim()}…`;
}

function mapRecentHighlight(row: RecentHighlightRow): RecentHighlightSummary {
  return {
    id: row.id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    documentFormat: row.document_format as DocumentFormat,
    section: row.section,
    exact: row.exact,
    snippet: makeHighlightSnippet(row.exact),
    hasText: Boolean(row.has_text),
    hasImage: Boolean(row.has_image),
    hasVideo: Boolean(row.has_video),
    createdAt: row.created_at,
  };
}

function parseStoryboard(raw: string | null): VideoStoryboard | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as VideoStoryboard;
    return parsed && Array.isArray(parsed.beats) ? parsed : null;
  } catch {
    return null;
  }
}

function mapVideoJob(row: VideoJobRow): VideoJobRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    highlightId: row.highlight_id,
    cacheKey: row.cache_key,
    track: (row.track === 'cinematic' ? 'cinematic' : 'animated') as VideoTrack,
    status: row.status as VideoJobStatus,
    progressLabel: row.progress_label,
    storyboard: parseStoryboard(row.storyboard_json),
    modelUsed: row.model_used,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatStoryboardForSearch(storyboard: VideoStoryboard): string {
  const parts = [storyboard.title, storyboard.summary];
  for (const beat of storyboard.beats) {
    if (beat.title) parts.push(beat.title);
    if (beat.callout) parts.push(beat.callout);
    if (beat.narration) parts.push(beat.narration);
  }
  return parts.map((p) => p.trim()).filter(Boolean).join(' ').trim();
}

function mapRecord(row: DocumentRow): DocumentRecord {
  return {
    ...mapSummary(row),
    storageKey: row.storage_key,
    sha256: row.sha256,
    toc: parseToc(row.toc_json),
  };
}

function mapHighlight(row: HighlightRow): HighlightRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    section: row.section,
    exact: row.exact,
    prefix: row.prefix,
    suffix: row.suffix,
    surroundingContext: row.surrounding_context,
    createdAt: row.created_at,
  };
}

function mapStoredExplanation(row: ExplanationRow): StoredExplanation {
  return {
    id: row.id,
    highlightId: row.highlight_id,
    cacheKey: row.cache_key,
    modality: row.modality === 'image' ? 'image' : 'text',
    variant: row.variant,
    promptVersion: row.prompt_version,
    contentMd: row.content_md,
    caption: row.caption,
    assetUrl: row.asset_key ? `/api/assets/${row.id}` : null,
    assetKey: row.asset_key,
    visualPrompt: row.visual_prompt,
    modelUsed: row.model_used,
    createdAt: row.created_at,
  };
}

export function stripAssetKey(exp: StoredExplanation): ExplanationRecord {
  const { assetKey: _assetKey, ...wire } = exp;
  return wire;
}

function mapMessage(row: ExplanationMessageRow): ExplanationMessage {
  return {
    id: row.id,
    highlightId: row.highlight_id,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    contentMd: row.content_md,
    createdAt: row.created_at,
  };
}

export function createDatabase(dbPath: string): DatabaseService {
  const resolvedPath = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

  const db = new DatabaseSync(resolvedPath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT,
      format TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      sha256 TEXT NOT NULL UNIQUE,
      byte_size INTEGER NOT NULL,
      page_count INTEGER,
      needs_ocr INTEGER NOT NULL DEFAULT 0,
      toc_json TEXT NOT NULL DEFAULT '[]',
      progress_section INTEGER NOT NULL DEFAULT 0,
      progress_percent REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_opened_at TEXT
    );

    CREATE TABLE IF NOT EXISTS highlights (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      section INTEGER NOT NULL DEFAULT 0,
      exact TEXT NOT NULL,
      prefix TEXT NOT NULL DEFAULT '',
      suffix TEXT NOT NULL DEFAULT '',
      surrounding_context TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_highlights_doc_section
      ON highlights(document_id, section);

    CREATE TABLE IF NOT EXISTS explanations (
      id TEXT PRIMARY KEY,
      highlight_id TEXT NOT NULL,
      cache_key TEXT NOT NULL UNIQUE,
      modality TEXT NOT NULL,
      variant TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      content_md TEXT,
      caption TEXT,
      asset_key TEXT,
      visual_prompt TEXT,
      model_used TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (highlight_id) REFERENCES highlights(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS explanation_messages (
      id TEXT PRIMARY KEY,
      highlight_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content_md TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (highlight_id) REFERENCES highlights(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS document_pages (
      document_id TEXT NOT NULL,
      section INTEGER NOT NULL,
      text_content TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('text', 'pdf', 'epub', 'ocr')),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (document_id, section),
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
      kind UNINDEXED,
      document_id UNINDEXED,
      highlight_id UNINDEXED,
      section UNINDEXED,
      title,
      content,
      tokenize='porter unicode61'
    );

    CREATE TABLE IF NOT EXISTS video_jobs (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      highlight_id TEXT,
      cache_key TEXT NOT NULL UNIQUE,
      track TEXT NOT NULL CHECK (track IN ('animated', 'cinematic')),
      status TEXT NOT NULL CHECK (status IN ('queued', 'planning', 'completed', 'failed', 'cancelled')),
      progress_label TEXT,
      storyboard_json TEXT,
      model_used TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (highlight_id) REFERENCES highlights(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_video_jobs_doc
      ON video_jobs(document_id, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_video_jobs_highlight
      ON video_jobs(highlight_id);
  `);

  // Idempotent schema migrations tracked via PRAGMA user_version
  const versionRow = db.prepare(`PRAGMA user_version`).get() as { user_version?: number } | undefined;
  const currentVersion = Number(versionRow?.user_version ?? 0);

  const docColumns = db.prepare(`PRAGMA table_info(documents)`).all() as unknown as Array<{
    name: string;
  }>;
  if (!docColumns.some((c) => c.name === 'needs_ocr')) {
    db.exec(`ALTER TABLE documents ADD COLUMN needs_ocr INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!docColumns.some((c) => c.name === 'progress_percent')) {
    db.exec(`ALTER TABLE documents ADD COLUMN progress_percent REAL NOT NULL DEFAULT 0;`);
  }
  if (currentVersion < SCHEMA_VERSION) {
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  }

  const stmtListDocs = db.prepare(`
    SELECT d.id, d.title, d.author, d.format, d.storage_key, d.sha256, d.byte_size, d.page_count,
           d.needs_ocr, d.toc_json, d.progress_section, d.progress_percent, d.created_at, d.last_opened_at,
           COUNT(h.id) AS highlight_count
    FROM documents d
    LEFT JOIN highlights h ON h.document_id = d.id
    GROUP BY d.id
    ORDER BY COALESCE(d.last_opened_at, d.created_at) DESC, d.created_at DESC
  `);

  const stmtGetDocById = db.prepare(`
    SELECT d.id, d.title, d.author, d.format, d.storage_key, d.sha256, d.byte_size, d.page_count,
           d.needs_ocr, d.toc_json, d.progress_section, d.progress_percent, d.created_at, d.last_opened_at,
           (SELECT COUNT(*) FROM highlights h WHERE h.document_id = d.id) AS highlight_count
    FROM documents d
    WHERE d.id = ?
  `);

  const stmtGetDocBySha = db.prepare(`
    SELECT d.id, d.title, d.author, d.format, d.storage_key, d.sha256, d.byte_size, d.page_count,
           d.needs_ocr, d.toc_json, d.progress_section, d.progress_percent, d.created_at, d.last_opened_at,
           (SELECT COUNT(*) FROM highlights h WHERE h.document_id = d.id) AS highlight_count
    FROM documents d
    WHERE d.sha256 = ?
  `);

  const stmtListRecentHighlights = db.prepare(`
    SELECT h.id, h.document_id, d.title AS document_title, d.format AS document_format,
           h.section, h.exact, h.created_at,
           EXISTS(SELECT 1 FROM explanations e WHERE e.highlight_id = h.id AND e.modality = 'text') AS has_text,
           EXISTS(SELECT 1 FROM explanations e WHERE e.highlight_id = h.id AND e.modality = 'image') AS has_image,
           EXISTS(SELECT 1 FROM video_jobs v WHERE v.highlight_id = h.id AND v.status = 'completed') AS has_video
    FROM highlights h
    INNER JOIN documents d ON d.id = h.document_id
    ORDER BY h.created_at DESC, h.rowid DESC
    LIMIT ?
  `);

  const stmtInsertDoc = db.prepare(`
    INSERT INTO documents (
      id, title, author, format, storage_key, sha256, byte_size, page_count,
      needs_ocr, toc_json, progress_section, progress_percent, created_at, last_opened_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
  `);

  const stmtTouchOpened = db.prepare(`
    UPDATE documents
    SET last_opened_at = ?
    WHERE id = ?
  `);

  const stmtUpdateProgress = db.prepare(`
    UPDATE documents
    SET progress_section = ?, last_opened_at = ?
    WHERE id = ?
  `);

  const stmtUpdateProgressWithPercent = db.prepare(`
    UPDATE documents
    SET progress_section = ?, progress_percent = ?, last_opened_at = ?
    WHERE id = ?
  `);

  const stmtUpdateTitle = db.prepare(`
    UPDATE documents
    SET title = ?
    WHERE id = ?
  `);

  const stmtUpdateAuthor = db.prepare(`
    UPDATE documents
    SET author = ?
    WHERE id = ?
  `);

  const stmtUpdateTitleAndAuthor = db.prepare(`
    UPDATE documents
    SET title = ?, author = ?
    WHERE id = ?
  `);

  const stmtDeleteDoc = db.prepare(`DELETE FROM documents WHERE id = ?`);

  const stmtFindHighlight = db.prepare(`
    SELECT id, document_id, section, exact, prefix, suffix, surrounding_context, created_at
    FROM highlights
    WHERE document_id = ? AND section = ? AND exact = ? AND prefix = ? AND suffix = ?
    ORDER BY created_at ASC
    LIMIT 1
  `);

  const stmtGetHighlightById = db.prepare(`
    SELECT id, document_id, section, exact, prefix, suffix, surrounding_context, created_at
    FROM highlights
    WHERE id = ?
  `);

  const stmtListHighlightsForDoc = db.prepare(`
    SELECT id, document_id, section, exact, prefix, suffix, surrounding_context, created_at
    FROM highlights
    WHERE document_id = ?
    ORDER BY section ASC, created_at ASC
  `);

  const stmtInsertHighlight = db.prepare(`
    INSERT INTO highlights (
      id, document_id, section, exact, prefix, suffix, surrounding_context, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const stmtDeleteHighlight = db.prepare(`DELETE FROM highlights WHERE id = ?`);

  const stmtGetExpById = db.prepare(`
    SELECT id, highlight_id, cache_key, modality, variant, prompt_version,
           content_md, caption, asset_key, visual_prompt, model_used, created_at
    FROM explanations
    WHERE id = ?
  `);

  const stmtGetExpByCacheKey = db.prepare(`
    SELECT id, highlight_id, cache_key, modality, variant, prompt_version,
           content_md, caption, asset_key, visual_prompt, model_used, created_at
    FROM explanations
    WHERE cache_key = ?
  `);

  const stmtGetLatestTextExp = db.prepare(`
    SELECT id, highlight_id, cache_key, modality, variant, prompt_version,
           content_md, caption, asset_key, visual_prompt, model_used, created_at
    FROM explanations
    WHERE highlight_id = ? AND modality = 'text'
    ORDER BY created_at DESC
    LIMIT 1
  `);

  const stmtListExpForHighlight = db.prepare(`
    SELECT id, highlight_id, cache_key, modality, variant, prompt_version,
           content_md, caption, asset_key, visual_prompt, model_used, created_at
    FROM explanations
    WHERE highlight_id = ?
    ORDER BY created_at DESC
  `);

  const stmtInsertExplanation = db.prepare(`
    INSERT INTO explanations (
      id, highlight_id, cache_key, modality, variant, prompt_version,
      content_md, caption, asset_key, visual_prompt, model_used, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const stmtDeleteExpByCacheKey = db.prepare(`DELETE FROM explanations WHERE cache_key = ?`);

  const stmtListMessages = db.prepare(`
    SELECT id, highlight_id, role, content_md, created_at
    FROM explanation_messages
    WHERE highlight_id = ?
    ORDER BY created_at ASC
  `);

  const stmtInsertMessage = db.prepare(`
    INSERT INTO explanation_messages (id, highlight_id, role, content_md, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  const stmtAssetKeysForDoc = db.prepare(`
    SELECT e.asset_key AS asset_key
    FROM explanations e
    INNER JOIN highlights h ON h.id = e.highlight_id
    WHERE h.document_id = ? AND e.asset_key IS NOT NULL
  `);

  const stmtAssetKeysForHighlight = db.prepare(`
    SELECT asset_key
    FROM explanations
    WHERE highlight_id = ? AND asset_key IS NOT NULL
  `);

  const stmtCountHighlights = db.prepare(
    `SELECT COUNT(*) AS count FROM highlights WHERE document_id = ?`,
  );
  const stmtCountExplanations = db.prepare(`
    SELECT COUNT(*) AS count
    FROM explanations e
    INNER JOIN highlights h ON h.id = e.highlight_id
    WHERE h.document_id = ?
  `);
  const stmtCountMessages = db.prepare(`
    SELECT COUNT(*) AS count
    FROM explanation_messages m
    INNER JOIN highlights h ON h.id = m.highlight_id
    WHERE h.document_id = ?
  `);

  const stmtGetDocPage = db.prepare(`
    SELECT document_id, section, text_content, source, updated_at
    FROM document_pages
    WHERE document_id = ? AND section = ?
  `);

  const stmtGetDocPageBySource = db.prepare(`
    SELECT document_id, section, text_content, source, updated_at
    FROM document_pages
    WHERE document_id = ? AND section = ? AND source = ?
  `);

  const stmtCountDocPages = db.prepare(`
    SELECT COUNT(*) AS count
    FROM document_pages
    WHERE document_id = ?
  `);

  const stmtUpsertDocPage = db.prepare(`
    INSERT INTO document_pages (document_id, section, text_content, source, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(document_id, section) DO UPDATE SET
      text_content = excluded.text_content,
      source = excluded.source,
      updated_at = excluded.updated_at
  `);

  const stmtInsertSearch = db.prepare(`
    INSERT INTO search_index (kind, document_id, highlight_id, section, title, content)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const stmtDeleteSearchDocSection = db.prepare(`
    DELETE FROM search_index
    WHERE kind = 'document' AND document_id = ? AND section = ?
  `);

  const stmtDeleteSearchForDoc = db.prepare(`
    DELETE FROM search_index WHERE document_id = ?
  `);

  const stmtDeleteSearchForHighlight = db.prepare(`
    DELETE FROM search_index WHERE highlight_id = ?
  `);

  const stmtDeleteSearchExplanationsForHighlight = db.prepare(`
    DELETE FROM search_index WHERE kind = 'explanation' AND highlight_id = ?
  `);

  const stmtDeleteSearchHighlightRows = db.prepare(`
    DELETE FROM search_index WHERE kind = 'highlight' AND highlight_id = ?
  `);

  const stmtDeleteSearchMessagesForHighlight = db.prepare(`
    DELETE FROM search_index WHERE kind = 'message' AND highlight_id = ?
  `);

  const stmtUpdateSearchTitle = db.prepare(`
    UPDATE search_index SET title = ? WHERE document_id = ?
  `);

  const stmtCountSearchForHighlightKind = db.prepare(`
    SELECT COUNT(*) AS count FROM search_index WHERE kind = ? AND highlight_id = ?
  `);

  const stmtGetVideoJobById = db.prepare(`
    SELECT id, document_id, highlight_id, cache_key, track, status, progress_label,
           storyboard_json, model_used, error_message, created_at, updated_at
    FROM video_jobs
    WHERE id = ?
  `);

  const stmtGetVideoJobByCacheKey = db.prepare(`
    SELECT id, document_id, highlight_id, cache_key, track, status, progress_label,
           storyboard_json, model_used, error_message, created_at, updated_at
    FROM video_jobs
    WHERE cache_key = ?
  `);

  const stmtListVideoJobsForDoc = db.prepare(`
    SELECT id, document_id, highlight_id, cache_key, track, status, progress_label,
           storyboard_json, model_used, error_message, created_at, updated_at
    FROM video_jobs
    WHERE document_id = ?
    ORDER BY updated_at DESC, created_at DESC
  `);

  const stmtListCompletedVideoJobsForHighlight = db.prepare(`
    SELECT id, document_id, highlight_id, cache_key, track, status, progress_label,
           storyboard_json, model_used, error_message, created_at, updated_at
    FROM video_jobs
    WHERE highlight_id = ? AND status = 'completed' AND storyboard_json IS NOT NULL
    ORDER BY updated_at DESC
  `);

  const stmtInsertVideoJob = db.prepare(`
    INSERT INTO video_jobs (
      id, document_id, highlight_id, cache_key, track, status, progress_label,
      storyboard_json, model_used, error_message, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const stmtUpdateVideoJob = db.prepare(`
    UPDATE video_jobs
    SET highlight_id = ?,
        status = ?,
        progress_label = ?,
        storyboard_json = ?,
        model_used = ?,
        error_message = ?,
        updated_at = ?
    WHERE id = ?
  `);

  const stmtDeleteVideoJob = db.prepare(`
    DELETE FROM video_jobs WHERE id = ?
  `);

  const stmtRecoverVideoJobs = db.prepare(`
    UPDATE video_jobs
    SET status = 'failed',
        progress_label = 'Interrupted',
        error_message = ?,
        updated_at = ?
    WHERE status IN ('queued', 'planning')
  `);

  const stmtSearchAll = db.prepare(`
    SELECT search_index.kind, search_index.document_id, d.title AS document_title, d.format AS document_format,
           search_index.highlight_id, search_index.section,
           snippet(search_index, 5, '${SNIPPET_START}', '${SNIPPET_END}', '…', 20) AS snippet_text,
           bm25(search_index, 0.0, 0.0, 0.0, 0.0, 2.0, 1.0) AS score
    FROM search_index
    INNER JOIN documents d ON d.id = search_index.document_id
    WHERE search_index MATCH ?
    ORDER BY score ASC
    LIMIT ?
  `);

  const stmtSearchByDoc = db.prepare(`
    SELECT search_index.kind, search_index.document_id, d.title AS document_title, d.format AS document_format,
           search_index.highlight_id, search_index.section,
           snippet(search_index, 5, '${SNIPPET_START}', '${SNIPPET_END}', '…', 20) AS snippet_text,
           bm25(search_index, 0.0, 0.0, 0.0, 0.0, 2.0, 1.0) AS score
    FROM search_index
    INNER JOIN documents d ON d.id = search_index.document_id
    WHERE search_index MATCH ? AND search_index.document_id = ?
    ORDER BY score ASC
    LIMIT ?
  `);

  function syncHighlightExplanationsToSearch(highlightId: string): void {
    const highlight = getHighlightById(highlightId);
    if (!highlight) return;
    const doc = getDocumentById(highlight.documentId);
    if (!doc) return;
    stmtDeleteSearchExplanationsForHighlight.run(highlightId);
    const expRows = stmtListExpForHighlight.all(highlightId) as unknown as ExplanationRow[];
    for (const exp of expRows) {
      const text = [exp.content_md, exp.caption]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .join(' ')
        .trim();
      if (text) {
        stmtInsertSearch.run(
          'explanation',
          doc.id,
          highlightId,
          highlight.section,
          doc.title,
          text,
        );
      }
    }
    const videoRows = stmtListCompletedVideoJobsForHighlight.all(
      highlightId,
    ) as unknown as VideoJobRow[];
    for (const row of videoRows) {
      const storyboard = parseStoryboard(row.storyboard_json);
      if (!storyboard) continue;
      const text = formatStoryboardForSearch(storyboard);
      if (text) {
        stmtInsertSearch.run(
          'explanation',
          doc.id,
          highlightId,
          highlight.section,
          doc.title,
          text,
        );
      }
    }
  }

  function syncHighlightMessagesToSearch(highlightId: string): void {
    const highlight = getHighlightById(highlightId);
    if (!highlight) return;
    const doc = getDocumentById(highlight.documentId);
    if (!doc) return;
    stmtDeleteSearchMessagesForHighlight.run(highlightId);
    const msgRows = stmtListMessages.all(highlightId) as unknown as ExplanationMessageRow[];
    for (const msg of msgRows) {
      const text = msg.content_md.trim();
      if (text) {
        stmtInsertSearch.run(
          'message',
          doc.id,
          highlightId,
          highlight.section,
          doc.title,
          text,
        );
      }
    }
  }

  function isReady(): boolean {
    try {
      const row = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  function getSchemaVersion(): number {
    const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
    return Number(row?.user_version ?? 0);
  }

  function listDocuments(): DocumentSummary[] {
    const rows = stmtListDocs.all() as unknown as DocumentRow[];
    return rows.map(mapSummary);
  }

  function getDocumentById(id: string): DocumentRecord | null {
    const row = stmtGetDocById.get(id) as unknown as DocumentRow | undefined;
    return row ? mapRecord(row) : null;
  }

  function getDocumentBySha256(sha256: string): DocumentRecord | null {
    const row = stmtGetDocBySha.get(sha256) as unknown as DocumentRow | undefined;
    return row ? mapRecord(row) : null;
  }

  function insertDocument(input: InsertDocumentInput): DocumentRecord {
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    const initialProgress = input.format === 'pdf' ? 1 : 0;
    stmtInsertDoc.run(
      id,
      input.title,
      input.author ?? null,
      input.format,
      input.storageKey,
      input.sha256,
      input.byteSize,
      input.pageCount ?? null,
      input.needsOcr ? 1 : 0,
      JSON.stringify(input.toc),
      initialProgress,
      now,
    );
    return getDocumentById(id)!;
  }

  function touchDocumentOpened(id: string): DocumentRecord | null {
    const now = new Date().toISOString();
    const result = stmtTouchOpened.run(now, id);
    if (Number(result.changes) === 0) return null;
    return getDocumentById(id);
  }

  function updateDocumentMetadata(
    id: string,
    updates: { title?: string; author?: string | null },
  ): DocumentRecord | null {
    const hasTitle = updates.title !== undefined;
    const hasAuthor = updates.author !== undefined;
    if (!hasTitle && !hasAuthor) return getDocumentById(id);

    let changes = 0;
    if (hasTitle && hasAuthor) {
      changes = Number(stmtUpdateTitleAndAuthor.run(updates.title!, updates.author ?? null, id).changes);
    } else if (hasTitle) {
      changes = Number(stmtUpdateTitle.run(updates.title!, id).changes);
    } else {
      changes = Number(stmtUpdateAuthor.run(updates.author ?? null, id).changes);
    }
    if (changes === 0) return null;
    if (hasTitle) {
      stmtUpdateSearchTitle.run(updates.title!, id);
    }
    return getDocumentById(id);
  }

  function updateDocumentProgress(
    id: string,
    section: number,
    progressPercent?: number,
  ): DocumentRecord | null {
    const now = new Date().toISOString();
    const result =
      typeof progressPercent === 'number' && Number.isFinite(progressPercent)
        ? stmtUpdateProgressWithPercent.run(
            section,
            Math.max(0, Math.min(1, progressPercent)),
            now,
            id,
          )
        : stmtUpdateProgress.run(section, now, id);
    if (Number(result.changes) === 0) return null;
    return getDocumentById(id);
  }

  function deleteDocument(id: string): DocumentRecord | null {
    const existing = getDocumentById(id);
    if (!existing) return null;
    stmtDeleteSearchForDoc.run(id);
    stmtDeleteDoc.run(id);
    return existing;
  }

  function findHighlightByLocator(documentId: string, locator: TextLocator): HighlightRecord | null {
    const row = stmtFindHighlight.get(
      documentId,
      locator.section,
      locator.exact,
      locator.prefix,
      locator.suffix,
    ) as unknown as HighlightRow | undefined;
    return row ? mapHighlight(row) : null;
  }

  function getHighlightById(id: string): HighlightRecord | null {
    const row = stmtGetHighlightById.get(id) as unknown as HighlightRow | undefined;
    return row ? mapHighlight(row) : null;
  }

  function listHighlightsForDocument(documentId: string): HighlightWithExplanations[] {
    const rows = stmtListHighlightsForDoc.all(documentId) as unknown as HighlightRow[];
    return rows.map((row) => {
      const highlight = mapHighlight(row);
      const expRows = stmtListExpForHighlight.all(row.id) as unknown as ExplanationRow[];
      const msgRows = stmtListMessages.all(row.id) as unknown as ExplanationMessageRow[];
      return {
        ...highlight,
        explanations: expRows.map((e) => stripAssetKey(mapStoredExplanation(e))),
        messages: msgRows.map(mapMessage),
      };
    });
  }

  function listRecentHighlights(limit = 6): RecentHighlightSummary[] {
    const safeLimit = Math.min(20, Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 6));
    const rows = stmtListRecentHighlights.all(safeLimit) as unknown as RecentHighlightRow[];
    return rows.map(mapRecentHighlight);
  }

  function insertHighlight(input: InsertHighlightInput): HighlightRecord {
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    stmtInsertHighlight.run(
      id,
      input.documentId,
      input.section,
      input.exact,
      input.prefix,
      input.suffix,
      input.surroundingContext,
      now,
    );
    const doc = getDocumentById(input.documentId);
    if (doc && input.exact.trim().length > 0) {
      stmtDeleteSearchHighlightRows.run(id);
      stmtInsertSearch.run('highlight', doc.id, id, input.section, doc.title, input.exact.trim());
    }
    return getHighlightById(id)!;
  }

  function deleteHighlight(id: string): { deleted: boolean; assetKeys: string[] } {
    const assetRows = stmtAssetKeysForHighlight.all(id) as unknown as Array<{ asset_key: string }>;
    const assetKeys = assetRows.map((r) => r.asset_key);
    const result = stmtDeleteHighlight.run(id);
    if (Number(result.changes) > 0) {
      stmtDeleteSearchForHighlight.run(id);
    }
    return { deleted: Number(result.changes) > 0, assetKeys };
  }

  function getExplanationById(id: string): StoredExplanation | null {
    const row = stmtGetExpById.get(id) as unknown as ExplanationRow | undefined;
    return row ? mapStoredExplanation(row) : null;
  }

  function getExplanationByCacheKey(cacheKey: string): StoredExplanation | null {
    const row = stmtGetExpByCacheKey.get(cacheKey) as unknown as ExplanationRow | undefined;
    return row ? mapStoredExplanation(row) : null;
  }

  function getLatestTextExplanationForHighlight(highlightId: string): StoredExplanation | null {
    const row = stmtGetLatestTextExp.get(highlightId) as unknown as ExplanationRow | undefined;
    return row ? mapStoredExplanation(row) : null;
  }

  function insertExplanation(input: InsertExplanationInput): StoredExplanation {
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    stmtInsertExplanation.run(
      id,
      input.highlightId,
      input.cacheKey,
      input.modality,
      input.variant,
      input.promptVersion,
      input.contentMd,
      input.caption,
      input.assetKey,
      input.visualPrompt,
      input.modelUsed,
      now,
    );
    syncHighlightExplanationsToSearch(input.highlightId);
    return getExplanationById(id)!;
  }

  function replaceExplanationByCacheKey(input: InsertExplanationInput): {
    explanation: StoredExplanation;
    previousAssetKey: string | null;
  } {
    const previous = getExplanationByCacheKey(input.cacheKey);
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (previous) {
        stmtDeleteExpByCacheKey.run(input.cacheKey);
      }
      stmtInsertExplanation.run(
        id,
        input.highlightId,
        input.cacheKey,
        input.modality,
        input.variant,
        input.promptVersion,
        input.contentMd,
        input.caption,
        input.assetKey,
        input.visualPrompt,
        input.modelUsed,
        now,
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    syncHighlightExplanationsToSearch(input.highlightId);
    return {
      explanation: getExplanationById(id)!,
      previousAssetKey: previous?.assetKey ?? null,
    };
  }

  function listMessagesForHighlight(highlightId: string, limit?: number): ExplanationMessage[] {
    const rows = stmtListMessages.all(highlightId) as unknown as ExplanationMessageRow[];
    const mapped = rows.map(mapMessage);
    if (typeof limit === 'number' && limit > 0 && mapped.length > limit) {
      return mapped.slice(mapped.length - limit);
    }
    return mapped;
  }

  function insertExplanationMessage(input: InsertExplanationMessageInput): ExplanationMessage {
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    stmtInsertMessage.run(id, input.highlightId, input.role, input.contentMd, now);
    const highlight = getHighlightById(input.highlightId);
    if (highlight && input.contentMd.trim().length > 0) {
      const doc = getDocumentById(highlight.documentId);
      if (doc) {
        stmtInsertSearch.run(
          'message',
          doc.id,
          input.highlightId,
          highlight.section,
          doc.title,
          input.contentMd.trim(),
        );
      }
    }
    return {
      id,
      highlightId: input.highlightId,
      role: input.role,
      contentMd: input.contentMd,
      createdAt: now,
    };
  }

  function listAssetKeysForDocument(documentId: string): string[] {
    const rows = stmtAssetKeysForDoc.all(documentId) as unknown as Array<{ asset_key: string }>;
    return rows.map((r) => r.asset_key);
  }

  function countDocumentRelations(documentId: string) {
    const h = stmtCountHighlights.get(documentId) as { count: number };
    const e = stmtCountExplanations.get(documentId) as { count: number };
    const m = stmtCountMessages.get(documentId) as { count: number };
    return {
      highlights: Number(h.count),
      explanations: Number(e.count),
      messages: Number(m.count),
    };
  }

  function mapDocPage(row: DocumentPageRow): DocumentPageRecord {
    return {
      documentId: row.document_id,
      section: row.section,
      textContent: row.text_content,
      source: row.source as DocumentPageSource,
      updatedAt: row.updated_at,
    };
  }

  function getDocumentPage(
    documentId: string,
    section: number,
    source?: DocumentPageSource,
  ): DocumentPageRecord | null {
    const row = (
      source
        ? stmtGetDocPageBySource.get(documentId, section, source)
        : stmtGetDocPage.get(documentId, section)
    ) as unknown as DocumentPageRow | undefined;
    return row ? mapDocPage(row) : null;
  }

  function countDocumentPages(documentId: string): number {
    const row = stmtCountDocPages.get(documentId) as { count: number };
    return Number(row.count);
  }

  function upsertDocumentPage(input: UpsertDocumentPageInput): DocumentPageRecord {
    const now = new Date().toISOString();
    const doc = getDocumentById(input.documentId);
    const cleaned = input.textContent.trim();
    db.exec('BEGIN IMMEDIATE');
    try {
      stmtUpsertDocPage.run(input.documentId, input.section, cleaned, input.source, now);
      stmtDeleteSearchDocSection.run(input.documentId, input.section);
      if (doc && cleaned.length > 0) {
        stmtInsertSearch.run('document', doc.id, '', input.section, doc.title, cleaned);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return getDocumentPage(input.documentId, input.section)!;
  }

  function upsertDocumentPages(
    documentId: string,
    pages: Array<{ section: number; textContent: string; source: DocumentPageSource }>,
  ): void {
    if (pages.length === 0) return;
    const doc = getDocumentById(documentId);
    if (!doc) return;
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const page of pages) {
        const cleaned = page.textContent.trim();
        stmtUpsertDocPage.run(documentId, page.section, cleaned, page.source, now);
        stmtDeleteSearchDocSection.run(documentId, page.section);
        if (cleaned.length > 0) {
          stmtInsertSearch.run('document', doc.id, '', page.section, doc.title, cleaned);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function search(
    query: string,
    options?: { documentId?: string; limit?: number },
  ): SearchResultItem[] {
    const ftsQuery = buildSafeFtsQuery(query);
    if (!ftsQuery) return [];
    const safeLimit = Math.min(
      50,
      Math.max(1, Number.isFinite(options?.limit) ? Math.trunc(options!.limit!) : 20),
    );
    const rows = (
      options?.documentId
        ? stmtSearchByDoc.all(ftsQuery, options.documentId, safeLimit)
        : stmtSearchAll.all(ftsQuery, safeLimit)
    ) as unknown as SearchRow[];

    return rows.map((row) => ({
      kind: row.kind as SearchResultKind,
      documentId: row.document_id,
      documentTitle: row.document_title,
      documentFormat: row.document_format as DocumentFormat,
      highlightId: row.highlight_id ? row.highlight_id : null,
      section: Number(row.section),
      snippetParts: parseSnippetParts(row.snippet_text),
      score: Number(row.score),
    }));
  }

  function syncMissingAnnotationsToSearchIndex(): number {
    let synced = 0;
    const docs = listDocuments();
    for (const doc of docs) {
      const highlights = listHighlightsForDocument(doc.id);
      for (const h of highlights) {
        const hCount = Number(
          (stmtCountSearchForHighlightKind.get('highlight', h.id) as { count: number }).count,
        );
        if (hCount === 0 && h.exact.trim().length > 0) {
          stmtInsertSearch.run('highlight', doc.id, h.id, h.section, doc.title, h.exact.trim());
          synced += 1;
        }
        const eCount = Number(
          (stmtCountSearchForHighlightKind.get('explanation', h.id) as { count: number }).count,
        );
        const hasCompletedVideo =
          (stmtListCompletedVideoJobsForHighlight.all(h.id) as unknown as VideoJobRow[]).length > 0;
        if (
          eCount === 0 &&
          (h.explanations.some((e) => e.contentMd || e.caption) || hasCompletedVideo)
        ) {
          syncHighlightExplanationsToSearch(h.id);
          synced += 1;
        }
        const mCount = Number(
          (stmtCountSearchForHighlightKind.get('message', h.id) as { count: number }).count,
        );
        if (mCount === 0 && h.messages.length > 0) {
          syncHighlightMessagesToSearch(h.id);
          synced += 1;
        }
      }
    }
    return synced;
  }

  function getVideoJobById(id: string): VideoJobRecord | null {
    const row = stmtGetVideoJobById.get(id) as unknown as VideoJobRow | undefined;
    return row ? mapVideoJob(row) : null;
  }

  function getVideoJobByCacheKey(cacheKey: string): VideoJobRecord | null {
    const row = stmtGetVideoJobByCacheKey.get(cacheKey) as unknown as VideoJobRow | undefined;
    return row ? mapVideoJob(row) : null;
  }

  function createVideoJob(input: CreateVideoJobInput): VideoJobRecord {
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    const status = input.status ?? 'queued';
    stmtInsertVideoJob.run(
      id,
      input.documentId,
      input.highlightId ?? null,
      input.cacheKey,
      input.track,
      status,
      input.progressLabel ?? null,
      input.storyboard ? JSON.stringify(input.storyboard) : null,
      input.modelUsed ?? null,
      input.errorMessage ?? null,
      now,
      now,
    );
    const created = getVideoJobById(id)!;
    if (created.status === 'completed' && created.highlightId && created.storyboard) {
      syncHighlightExplanationsToSearch(created.highlightId);
    }
    return created;
  }

  function updateVideoJob(id: string, updates: UpdateVideoJobInput): VideoJobRecord | null {
    const existing = getVideoJobById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextHighlightId =
      updates.highlightId !== undefined ? updates.highlightId : existing.highlightId;
    const nextStatus = updates.status !== undefined ? updates.status : existing.status;
    const nextProgressLabel =
      updates.progressLabel !== undefined ? updates.progressLabel : existing.progressLabel;
    const nextStoryboard =
      updates.storyboard !== undefined ? updates.storyboard : existing.storyboard;
    const nextModelUsed = updates.modelUsed !== undefined ? updates.modelUsed : existing.modelUsed;
    const nextErrorMessage =
      updates.errorMessage !== undefined ? updates.errorMessage : existing.errorMessage;

    stmtUpdateVideoJob.run(
      nextHighlightId,
      nextStatus,
      nextProgressLabel,
      nextStoryboard ? JSON.stringify(nextStoryboard) : null,
      nextModelUsed,
      nextErrorMessage,
      now,
      id,
    );

    const updated = getVideoJobById(id);
    if (updated?.highlightId && (updated.status === 'completed' || existing.status === 'completed')) {
      syncHighlightExplanationsToSearch(updated.highlightId);
    }
    return updated;
  }

  function listVideoJobsForDocument(documentId: string): VideoJobRecord[] {
    const rows = stmtListVideoJobsForDoc.all(documentId) as unknown as VideoJobRow[];
    return rows.map(mapVideoJob);
  }

  function deleteVideoJob(id: string): boolean {
    const existing = getVideoJobById(id);
    if (!existing) return false;
    const result = stmtDeleteVideoJob.run(id);
    const deleted = Number(result.changes) > 0;
    if (deleted && existing.highlightId && existing.status === 'completed') {
      syncHighlightExplanationsToSearch(existing.highlightId);
    }
    return deleted;
  }

  function recoverInterruptedVideoJobs(): number {
    const now = new Date().toISOString();
    const result = stmtRecoverVideoJobs.run(
      'Video generation was interrupted by a server restart. Please retry.',
      now,
    );
    return Number(result.changes);
  }

  function close(): void {
    db.close();
  }

  return {
    dbPath: resolvedPath,
    isReady,
    getSchemaVersion,
    listDocuments,
    getDocumentById,
    getDocumentBySha256,
    insertDocument,
    touchDocumentOpened,
    updateDocumentMetadata,
    updateDocumentProgress,
    deleteDocument,
    findHighlightByLocator,
    getHighlightById,
    listHighlightsForDocument,
    listRecentHighlights,
    insertHighlight,
    deleteHighlight,
    getExplanationById,
    getExplanationByCacheKey,
    getLatestTextExplanationForHighlight,
    insertExplanation,
    replaceExplanationByCacheKey,
    listMessagesForHighlight,
    insertExplanationMessage,
    listAssetKeysForDocument,
    countDocumentRelations,
    getDocumentPage,
    countDocumentPages,
    upsertDocumentPage,
    upsertDocumentPages,
    search,
    syncMissingAnnotationsToSearchIndex,
    getVideoJobById,
    getVideoJobByCacheKey,
    createVideoJob,
    updateVideoJob,
    listVideoJobsForDocument,
    deleteVideoJob,
    recoverInterruptedVideoJobs,
    close,
  };
}
