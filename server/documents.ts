import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { MAX_UPLOAD_BYTES } from '../shared/types.ts';
import type { DatabaseService } from './db.ts';
import { isValidUuid, UploadValidationError, validateTextUpload } from './security.ts';
import type { StorageService } from './storage.ts';

const progressSchema = z.object({
  section: z.number().int().min(0).max(1_000_000),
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

  router.post('/upload', handleUploadMiddleware, (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Multipart file field "file" is required.' });
      return;
    }

    let validated;
    try {
      validated = validateTextUpload(file.originalname, file.buffer);
    } catch (err) {
      if (err instanceof UploadValidationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'Invalid upload.' });
      return;
    }

    const existing = db.getDocumentBySha256(validated.sha256);
    if (existing) {
      res.status(200).json({
        document: existing,
        deduplicated: true,
      });
      return;
    }

    const id = crypto.randomUUID();
    const filename = `${id}.${validated.format}`;
    let storageKey: string | null = null;

    try {
      storageKey = storage.writeFileAtomic('uploads', filename, file.buffer);
      const document = db.insertDocument({
        id,
        title: validated.title,
        author: null,
        format: validated.format,
        storageKey,
        sha256: validated.sha256,
        byteSize: validated.byteSize,
        pageCount: null,
        toc: validated.toc,
      });

      res.status(201).json({
        document,
        deduplicated: false,
      });
    } catch (err) {
      // Handle rare concurrent duplicate insert gracefully.
      if (storageKey) {
        try {
          storage.deleteFileIfExists(storageKey);
        } catch {
          // ignore rollback cleanup failure
        }
      }
      const concurrent = db.getDocumentBySha256(validated.sha256);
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

    const document = db.getDocumentById(id);
    if (!document) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    res.json({ document });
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

    if (document.format !== 'txt' && document.format !== 'md') {
      res.status(400).json({ error: `Document format "${document.format}" is not yet supported for streaming.` });
      return;
    }

    if (!storage.exists(document.storageKey)) {
      res.status(404).json({ error: 'Stored document file is missing.' });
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

    const updated = db.updateDocumentProgress(id, parsed.data.section);
    if (!updated) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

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
