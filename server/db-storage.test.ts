import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, SCHEMA_VERSION, type DatabaseService } from './db.ts';
import { computeSha256 } from './security.ts';
import { createStorage, StorageError, type StorageService } from './storage.ts';

async function readStreamText(stream: fs.ReadStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf-8');
}

describe('server/storage + server/db', () => {
  let tempDir: string;
  let storage: StorageService;
  let db: DatabaseService;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'understandme-m1-test-'));
    storage = createStorage(tempDir);
    storage.ensureStorageReady();
    db = createDatabase(path.join(tempDir, 'understandme.sqlite'));
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('reports live readiness for both storage and sqlite', () => {
    expect(storage.isStorageReady()).toBe(true);
    expect(db.isReady()).toBe(true);
  });

  it('rejects path traversal and non-UUID storage keys', () => {
    const validId = crypto.randomUUID();
    expect(() => storage.resolveSafePath('../outside.txt')).toThrow(StorageError);
    expect(() => storage.resolveSafePath('uploads/not-a-uuid.txt')).toThrow(StorageError);
    expect(() => storage.resolveSafePath(`uploads\\${validId}.txt`)).toThrow(StorageError);
    expect(() => storage.resolveSafePath(`other/${validId}.txt`)).toThrow(StorageError);
    expect(() =>
      storage.writeFileAtomic('uploads', 'raw-user-name.md', Buffer.from('nope')),
    ).toThrow(StorageError);
    expect(() => storage.deleteFileIfExists(`uploads/../../etc/passwd`)).toThrow(StorageError);
  });

  it('writes atomically, streams back, deduplicates by sha256, updates progress, and cascade-deletes', async () => {
    const id = crypto.randomUUID();
    const content = Buffer.from('# Local Note\n\nParagraph text.', 'utf-8');
    const sha256 = computeSha256(content);

    const storageKey = storage.writeFileAtomic('uploads', `${id}.md`, content);
    expect(storageKey).toBe(`uploads/${id}.md`);
    expect(await readStreamText(storage.readFileStream(storageKey))).toBe(content.toString('utf-8'));

    const inserted = db.insertDocument({
      id,
      title: 'Local Note',
      format: 'md',
      storageKey,
      sha256,
      byteSize: content.byteLength,
      toc: [{ title: 'Local Note', level: 1, section: 0 }],
    });

    expect(db.getDocumentBySha256(sha256)?.id).toBe(id);
    expect(db.listDocuments()).toHaveLength(1);
    expect(inserted.progressSection).toBe(0);

    // Unique SHA-256 constraint enforces deduplication at DB layer as well.
    expect(() =>
      db.insertDocument({
        id: crypto.randomUUID(),
        title: 'Duplicate Note',
        format: 'md',
        storageKey: `uploads/${crypto.randomUUID()}.md`,
        sha256,
        byteSize: content.byteLength,
        toc: [],
      }),
    ).toThrow();

    const updated = db.updateDocumentProgress(id, 3, 0.42);
    expect(updated?.progressSection).toBe(3);
    expect(updated?.progressPercent).toBeCloseTo(0.42, 4);
    expect(updated?.lastOpenedAt).toBeTruthy();

    // Updating section without progressPercent preserves existing progressPercent.
    const keptPercent = db.updateDocumentProgress(id, 4);
    expect(keptPercent?.progressSection).toBe(4);
    expect(keptPercent?.progressPercent).toBeCloseTo(0.42, 4);

    // touchDocumentOpened updates lastOpenedAt even when progress is untouched.
    const freshId = crypto.randomUUID();
    const fresh = db.insertDocument({
      id: freshId,
      title: 'Untouched Doc',
      format: 'txt',
      storageKey: `uploads/${freshId}.txt`,
      sha256: computeSha256(Buffer.from('untouched')),
      byteSize: 9,
      toc: [],
    });
    expect(fresh.lastOpenedAt).toBeNull();
    const touched = db.touchDocumentOpened(freshId);
    expect(touched?.lastOpenedAt).toBeTruthy();
    expect(db.listDocuments()[0]?.id).toBe(freshId);
    db.deleteDocument(freshId);

    // Verify foreign key cascade deletes highlights, explanations, and messages.
    const highlight = db.insertHighlight({
      documentId: id,
      section: 0,
      exact: 'Paragraph text',
      prefix: '# Local Note\n\n',
      suffix: '.',
      surroundingContext: content.toString('utf-8'),
    });
    db.insertExplanation({
      highlightId: highlight.id,
      cacheKey: `cache-${highlight.id}`,
      modality: 'text',
      variant: 'standard',
      promptVersion: 'v1',
      contentMd: 'Explanation body',
      caption: null,
      assetKey: null,
      visualPrompt: null,
      modelUsed: 'gemini-3.5-flash-lite',
    });
    db.insertExplanationMessage({
      highlightId: highlight.id,
      role: 'user',
      contentMd: 'Tell me more.',
    });

    expect(db.countDocumentRelations(id)).toEqual({
      highlights: 1,
      explanations: 1,
      messages: 1,
    });
    expect(db.listDocuments()[0]?.highlightCount).toBe(1);
    expect(db.getDocumentById(id)?.highlightCount).toBe(1);

    const recent = db.listRecentHighlights(6);
    expect(recent).toHaveLength(1);
    expect(recent[0]).toMatchObject({
      id: highlight.id,
      documentId: id,
      documentTitle: 'Local Note',
      documentFormat: 'md',
      section: 0,
      exact: 'Paragraph text',
      snippet: 'Paragraph text',
      hasText: true,
      hasImage: false,
      hasVideo: false,
    });

    const deleted = db.deleteDocument(id);
    expect(deleted?.storageKey).toBe(storageKey);
    expect(db.getDocumentById(id)).toBeNull();
    expect(db.countDocumentRelations(id)).toEqual({
      highlights: 0,
      explanations: 0,
      messages: 0,
    });

    expect(storage.deleteFileIfExists(storageKey)).toBe(true);
    expect(storage.exists(storageKey)).toBe(false);
    expect(storage.deleteFileIfExists(storageKey)).toBe(false);
  });

  it('tracks PRAGMA user_version and migrates legacy databases idempotently to SCHEMA_VERSION', () => {
    expect(db.getSchemaVersion()).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(4);

    const legacyPath = path.join(tempDir, 'legacy.sqlite');
    const legacy = new DatabaseSync(legacyPath);
    const id = crypto.randomUUID();
    legacy.exec(`
      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT,
        format TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        sha256 TEXT NOT NULL UNIQUE,
        byte_size INTEGER NOT NULL,
        page_count INTEGER,
        toc_json TEXT NOT NULL DEFAULT '[]',
        progress_section INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        last_opened_at TEXT
      );
      INSERT INTO documents (
        id, title, author, format, storage_key, sha256, byte_size, page_count,
        toc_json, progress_section, created_at, last_opened_at
      ) VALUES (
        '${id}', 'Legacy Book', 'Old Author', 'txt', 'uploads/${id}.txt',
        'legacysha', 123, NULL, '[]', 2, '2026-01-01T00:00:00.000Z', NULL
      );
    `);
    legacy.close();

    const migrated = createDatabase(legacyPath);
    expect(migrated.getSchemaVersion()).toBe(SCHEMA_VERSION);
    const doc = migrated.getDocumentById(id);
    expect(doc?.title).toBe('Legacy Book');
    expect(doc?.needsOcr).toBe(false);
    expect(doc?.progressPercent).toBe(0);
    expect(doc?.progressSection).toBe(2);

    const updated = migrated.updateDocumentProgress(id, 2, 0.75);
    expect(updated?.progressPercent).toBeCloseTo(0.75, 4);
    migrated.close();

    // Re-opening is completely idempotent and preserves migrated data.
    const reopened = createDatabase(legacyPath);
    expect(reopened.getSchemaVersion()).toBe(SCHEMA_VERSION);
    expect(reopened.getDocumentById(id)?.progressPercent).toBeCloseTo(0.75, 4);
    reopened.close();
  });
});
