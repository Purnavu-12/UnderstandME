import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { getApiKey, IMAGE_MODEL, stripHttpOptions, TEXT_MODEL } from './server/ai.ts';
import { createDatabase } from './server/db.ts';
import { createDocumentsRouter } from './server/documents.ts';
import { createExplainRouters } from './server/explain.ts';
import {
  apiErrorHandler,
  createCsrfOriginGuard,
  securityHeadersMiddleware,
} from './server/middleware.ts';
import { createOcrRouter } from './server/ocr.ts';
import { backfillSearchIndex, createSearchRouter } from './server/search.ts';
import { createStorage } from './server/storage.ts';
import { createVideoRouters } from './server/video.ts';

function getRuntimeDir(): string {
  return typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));
}

function resolveProjectRoot(runtimeDir: string): string {
  return path.basename(runtimeDir) === 'dist'
    ? path.dirname(runtimeDir)
    : runtimeDir;
}

function resolveDistPath(runtimeDir: string): string {
  return path.basename(runtimeDir) === 'dist'
    ? runtimeDir
    : path.join(runtimeDir, 'dist');
}

function resolveDataDir(projectRoot: string): string {
  const configured = (process.env.DATA_DIR || '').trim();
  if (!configured) {
    return path.join(projectRoot, 'data');
  }
  return path.isAbsolute(configured) ? configured : path.resolve(projectRoot, configured);
}

const RUNTIME_DIR = getRuntimeDir();
const PROJECT_ROOT = resolveProjectRoot(RUNTIME_DIR);

dotenv.config({ path: path.join(PROJECT_ROOT, '.env.local') });
dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });

function parseTrustProxy(rawValue: string | undefined): boolean | number | string {
  const normalized = (rawValue ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'false') return false;
  if (normalized === 'true') return true;
  if (/^\d+$/.test(normalized)) return Number(normalized);
  return rawValue!.trim();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

  const PORT = Number(process.env.PORT) || 3000;
  const HOST = (process.env.HOST || '').trim() || '127.0.0.1';
  const dataDir = resolveDataDir(PROJECT_ROOT);

  const storage = createStorage(dataDir);
  storage.ensureStorageReady();
  const db = createDatabase(path.join(dataDir, 'understandme.sqlite'));
  const recoveredVideos = db.recoverInterruptedVideoJobs();
  if (recoveredVideos > 0) {
    console.log(`Recovered ${recoveredVideos} interrupted video job(s).`);
  }
  const { explainRouter, assetsRouter, highlightsRouter } = createExplainRouters({
    db,
    storage,
  });
  const { videoExplainRouter, documentVideoJobsRouter } = createVideoRouters({ db });

  app.use(securityHeadersMiddleware);
  app.use('/api', createCsrfOriginGuard(process.env.ALLOWED_ORIGINS));
  app.use(express.json({ limit: '6mb' }));
  app.use(express.urlencoded({ limit: '1mb', extended: true }));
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
      storageReady: storage.isStorageReady(),
      dbReady: db.isReady(),
      nodeVersion: process.version,
      models: {
        text: TEXT_MODEL,
        image: IMAGE_MODEL,
      },
    });
  });

  app.use('/api/documents', createDocumentsRouter(db, storage));
  app.use('/api/documents', createOcrRouter({ db }));
  app.use('/api/documents', documentVideoJobsRouter);
  app.use('/api/search', createSearchRouter(db));
  app.use('/api/explain/video', videoExplainRouter);
  app.use('/api/explain', explainRouter);
  app.use('/api/assets', assetsRouter);
  app.use('/api/highlights', highlightsRouter);

  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'API route not found',
      path: req.originalUrl,
    });
  });

  app.use('/api', apiErrorHandler);

  const isProdMode =
    process.env.NODE_ENV === 'production' || path.basename(RUNTIME_DIR) === 'dist';

  if (!isProdMode) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = resolveDistPath(RUNTIME_DIR);
    app.use(['/server.cjs', '/server.cjs.map'], (_req, res) => res.status(404).end());
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.mjs')) {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
    void backfillSearchIndex({ db, storage }).then((stats) => {
      if (stats.indexedDocs > 0 || stats.indexedAnnotations > 0) {
        console.log(
          `Search index backfill complete (${stats.indexedDocs} docs, ${stats.indexedAnnotations} annotations).`,
        );
      }
    }).catch((err) => {
      console.error('Search index backfill error:', err);
    });
  });

  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer();
