import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { MAX_UPLOAD_BYTES, type DocumentFormat, type TocEntry } from '../shared/types.ts';
import type { DatabaseService } from './db.ts';
import { EpubParseError, inspectEpubBuffer } from './epub.ts';
import {
  buildStudyPackZipBuffer,
  formatStudyPackMarkdown,
  safeExportFilename,
  safeZipFilename,
} from './export.ts';
import { inspectPdfBuffer, PdfParseError } from './pdf.ts';
import { splitTextIntoSearchPages, type ExtractedDocumentPage } from './search.ts';
import {
  isValidUuid,
  resolveSupportedUploadFormat,
  sanitizeMetadataText,
  UploadValidationError,
  validateEpubUpload,
  validatePdfUpload,
  validateTextUpload,
} from './security.ts';
import type { StorageService } from './storage.ts';

const progressSchema = z.object({
  section: z.number().int().min(0).max(1_000_000),
  progressPercent: z.number().finite().min(0).max(1).optional(),
});

const metadataUpdateSchema = z
  .object({
    title: z.string().trim().min(1, 'Title cannot be empty.').max(160).optional(),
    author: z.union([z.string().trim().max(160), z.null()]).optional(),
  })
  .refine((value) => value.title !== undefined || value.author !== undefined, {
    message: 'Provide at least one field to update (title or author).',
  });

export function createDocumentsRouter(db: DatabaseService, storage: StorageService): express.Router {
  const router = express.Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 1,
    },
  });

  function handleUploadMiddleware(req: Request, res: Response, next: NextFunction): void {
    upload.single('file')(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'Uploaded file exceeds the 25 MB limit.' });
          return;
        }
        res.status(400).json({ error: `Upload error: ${err.message}` });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to parse multipart upload.',
      });
    });
  }

  router.post('/upload', handleUploadMiddleware, async (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Multipart file field "file" is required.' });
      return;
    }

    let format: DocumentFormat;
    let sha256: string;
    let byteSize: number;
    let title: string;
    let author: string | null = null;
    let pageCount: number | null = null;
    let needsOcr = false;
    let toc: TocEntry[] = [];
    let searchPages: ExtractedDocumentPage[] = [];

    try {
      format = resolveSupportedUploadFormat(file.originalname);

      if (format === 'pdf') {
        const precheck = validatePdfUpload(file.originalname, file.buffer);
        sha256 = precheck.sha256;
        byteSize = precheck.byteSize;

        const existingPdf = db.getDocumentBySha256(sha256);
        if (existingPdf) {
          res.status(200).json({ document: existingPdf, deduplicated: true });
          return;
        }

        const parsed = await inspectPdfBuffer(file.buffer, file.originalname);
        title = parsed.title;
        author = parsed.author;
        pageCount = parsed.pageCount;
        needsOcr = parsed.needsOcr;
        toc = parsed.toc;
        searchPages = parsed.pages;
      } else if (format === 'epub') {
        const precheck = validateEpubUpload(file.originalname, file.buffer);
        sha256 = precheck.sha256;
        byteSize = precheck.byteSize;

        const existingEpub = db.getDocumentBySha256(sha256);
        if (existingEpub) {
          res.status(200).json({ document: existingEpub, deduplicated: true });
          return;
        }

        const parsed = await inspectEpubBuffer(file.buffer, file.originalname);
        title = parsed.title;
        author = parsed.author;
        pageCount = parsed.pageCount;
        needsOcr = false;
        toc = parsed.toc;
        searchPages = parsed.pages;
      } else {
        const validated = validateTextUpload(file.originalname, file.buffer);
        sha256 = validated.sha256;
        byteSize = validated.byteSize;
        title = validated.title;
        toc = validated.toc;
        searchPages = splitTextIntoSearchPages(format, validated.text);

        const existingText = db.getDocumentBySha256(sha256);
        if (existingText) {
          res.status(200).json({ document: existingText, deduplicated: true });
          return;
        }
      }
    } catch (err) {
      if (
        err instanceof UploadValidationError ||
        err instanceof PdfParseError ||
        err instanceof EpubParseError
      ) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'Invalid upload.' });
      return;
    }

    const id = crypto.randomUUID();
    const filename = `${id}.${format}`;
    let storageKey: string | null = null;

    try {
      storageKey = storage.writeFileAtomic('uploads', filename, file.buffer);
      const document = db.insertDocument({
        id,
        title,
        author,
        format,
        storageKey,
        sha256,
        byteSize,
        pageCount,
        needsOcr,
        toc,
      });

      if (searchPages.length > 0) {
        try {
          db.upsertDocumentPages(id, searchPages);
        } catch (indexErr) {
          console.error('Search indexing error on upload:', id, indexErr);
        }
      }

      res.status(201).json({
        document,
        deduplicated: false,
      });
    } catch (err) {
      if (storageKey) {
        try {
          storage.deleteFileIfExists(storageKey);
        } catch {
          // ignore rollback cleanup failure
        }
      }
      const concurrent = db.getDocumentBySha256(sha256);
      if (concurrent) {
        res.status(200).json({
          document: concurrent,
          deduplicated: true,
        });
        return;
      }
      console.error('Document upload error:', err);
      res.status(500).json({ error: 'Failed to store uploaded document.' });
    }
  });

  router.get('/', (_req, res) => {
    res.json({ documents: db.listDocuments() });
  });

  router.get('/:id', (req, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid document id.' });
      return;
    }

    const skipTouch = req.query.touch === '0' || req.query.touch === 'false';
    const document = skipTouch ? db.getDocumentById(id) : db.touchDocumentOpened(id);
    if (!document) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    res.json({ document });
  });

  router.patch('/:id', (req, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid document id.' });
      return;
    }

    const parsed = metadataUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid metadata update payload.',
        issues: parsed.error.issues,
      });
      return;
    }

    const updates: { title?: string; author?: string | null } = {};
    if (parsed.data.title !== undefined) {
      const cleanedTitle = sanitizeMetadataText(parsed.data.title);
      if (!cleanedTitle) {
        res.status(400).json({ error: 'Title cannot be empty.' });
        return;
      }
      updates.title = cleanedTitle;
    }
    if (parsed.data.author !== undefined) {
      updates.author = parsed.data.author === null ? null : sanitizeMetadataText(parsed.data.author);
    }

    const updated = db.updateDocumentMetadata(id, updates);
    if (!updated) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    res.json({ document: updated });
  });

  router.get('/:id/highlights', (req, res) => {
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

    res.json({ highlights: db.listHighlightsForDocument(id) });
  });

  router.get('/:id/export.md', (req, res) => {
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

    const highlights = db.listHighlightsForDocument(id);
    const markdown = formatStudyPackMarkdown(document, highlights);
    const filename = safeExportFilename(document.title);

    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(markdown);
  });

  router.get('/:id/export.zip', async (req, res) => {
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

    try {
      const highlights = db.listHighlightsForDocument(id);
      const zipBuffer = await buildStudyPackZipBuffer(document, highlights, db, storage);
      const filename = safeZipFilename(document.title);

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).send(zipBuffer);
    } catch (err) {
      console.error('ZIP export error:', id, err);
      res.status(500).json({ error: 'Failed to create ZIP study pack.' });
    }
  });

  router.get('/:id/file', (req, res) => {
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

    if (!storage.exists(document.storageKey)) {
      res.status(404).json({ error: 'Stored document file is missing.' });
      return;
    }

    if (document.format === 'pdf' || document.format === 'epub') {
      const absPath = storage.resolveSafePath(document.storageKey);
      const mimeType =
        document.format === 'pdf' ? 'application/pdf' : 'application/epub+zip';
      res.sendFile(absPath, {
        acceptRanges: true,
        headers: {
          'Content-Type': mimeType,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
      return;
    }

    const contentType =
      document.format === 'md' ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8';
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const stream = storage.readFileStream(document.storageKey);
    stream.on('error', (err) => {
      console.error('Stream read error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to read document file.' });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  });

  router.patch('/:id/progress', (req, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid document id.' });
      return;
    }

    const parsed = progressSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid progress payload.',
        issues: parsed.error.issues,
      });
      return;
    }

    const existing = db.getDocumentById(id);
    if (!existing) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    let nextSection = parsed.data.section;
    if (existing.format === 'pdf' && existing.pageCount && existing.pageCount > 0) {
      nextSection = Math.min(Math.max(1, nextSection), existing.pageCount);
    } else if (existing.format === 'epub' && existing.pageCount && existing.pageCount > 0) {
      nextSection = Math.min(Math.max(0, nextSection), existing.pageCount - 1);
    }

    const updated = db.updateDocumentProgress(id, nextSection, parsed.data.progressPercent);
    res.json({ document: updated });
  });

  router.delete('/:id', (req, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid document id.' });
      return;
    }

    const assetKeys = db.listAssetKeysForDocument(id);
    const deleted = db.deleteDocument(id);
    if (!deleted) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const keysToDelete = [deleted.storageKey, ...assetKeys];
    for (const key of keysToDelete) {
      try {
        storage.deleteFileIfExists(key);
      } catch (err) {
        console.error('Failed to delete stored file for document:', id, key, err);
      }
    }

    res.json({ deleted: true, id: deleted.id });
  });

  return router;
}
