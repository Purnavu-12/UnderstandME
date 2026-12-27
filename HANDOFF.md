# UnderstandME — Handoff

## Active Milestone
- **Milestone**: M1 — Foundation, Local-First Storage, Upload API, TXT/MD Reader & SelectionPopover
- **Status**: GREEN (stopped after M1; ready for Milestone 2)
- **Branch**: `feat/m1-storage-and-text-reader`
- **Base SHA**: `3505978f178c4ead6200723e2a9c04a5e6c97725` (`feat/m0-baseline-cleanup`)
- **Verified M1 Code SHA**: `659987108406be7574582d7d62b113170f994f40` (`feat: m1 local-first storage, document API, TXT/MD reader, and SelectionPopover`)

## Environment
- **Node.js**: `v24.12.0` (`node:sqlite` built-in `DatabaseSync`, externalized cleanly in `dist/server.cjs`)
- **npm**: `11.6.2`
- **OS**: Windows (PowerShell 5.1)

## M1 Changes Completed
- **M0 review fixes**:
  - Bound `app.listen(PORT, HOST, ...)` with `HOST = process.env.HOST || '127.0.0.1'`.
  - Lowered global `express.json` and `express.urlencoded` limits to `'1mb'`.
  - Resolved `DATA_DIR` and `.env.local`/`.env` paths from `PROJECT_ROOT` rather than only `process.cwd()`.
  - Updated Phase 2 wording in `PROJECT_BRIEF.md`.
  - Added `whitespace-nowrap` to the `<mark>` around `"on demand"` in `LibraryView.tsx`.
- **Dependencies added**: `multer`, `zod`, `react-markdown`, dev `@types/multer`. Did NOT install `pdfjs-dist` or `foliate-js` (deferred to M3/M4).
- **Shared contract** (`shared/types.ts`): `DocumentFormat`, `ExplanationLevel`, `ImageStyle`, `ReadingTheme`, `ExplanationModality`, `TocEntry`, `TextLocator`, `ViewportRect`, `SelectionEvent`, `DocumentSummary`, `DocumentRecord`, `UploadDocumentResponse`, `HealthResponse`, `ExplanationState`, and sizing constants (`MIN_SELECTION_CHARS=2`, `MAX_SELECTION_CHARS=1500`, `MAX_UPLOAD_BYTES=25MB`, `CONTEXT_WINDOW_CHARS=3500`, `LOCATOR_CONTEXT_CHARS=32`).
- **Storage & DB boundary**:
  - `server/storage.ts`: `data/uploads/` and `data/assets/`, `ensureStorageReady()`, `isStorageReady()`, `writeFileAtomic()` (same-dir temp + `fsync` + `rename`), `readFileStream()`, `deleteFileIfExists()`, strict UUID + path-containment validation.
  - `server/db.ts`: `node:sqlite` `DatabaseSync`, `PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;`, tables `documents`, `highlights`, `explanations`, `explanation_messages`, typed repository methods with SHA-256 uniqueness and FK cascade delete.
  - Wired live `dbReady` and `storageReady` probes into `GET /api/health`.
- **Security & Document API** (`server/security.ts`, `server/documents.ts`):
  - Extension + null-byte binary + fatal UTF-8 + 25 MB validation (`.pdf` → 400 M3 message, `.epub` → 400 M4 message).
  - SHA-256 deduplication (`deduplicated: true` without duplicating disk files).
  - Markdown H1 title derivation, sanitized filename stem (handles dot-only `.txt` edge case), fenced-code-block-aware TOC extraction.
  - Endpoints: `POST /api/documents/upload`, `GET /api/documents`, `GET /api/documents/:id`, `GET /api/documents/:id/file` (`Content-Type` + `X-Content-Type-Options: nosniff`), `PATCH /api/documents/:id/progress` (Zod), `DELETE /api/documents/:id` (DB cascade + safe file delete).
- **Frontend vertical slice**:
  - `src/lib/selection.ts`: pure `buildSelectionEvent`, `computeUnionRect`, `computePopoverPosition`, and DOM `extractSelectionEvent` using `preRange.cloneContents().textContent` (fixed 2-char block-boundary offset mismatch caught in screenshot inspection).
  - `src/components/LibraryView.tsx`: drag-and-drop / file picker (`.txt`, `.md`), dedupe/error notices, document list with inline delete confirm, non-blocking AI setup banner if `aiConfigured === false`, live status cards.
  - `src/components/TextReader.tsx`: `68ch` measure, `1.65` line height, left-aligned prose, safe `react-markdown` (no raw HTML), Light/Sepia/Dark theme + font size persisted in `localStorage`, Markdown heading TOC sidebar with progress updates, completed-selection hook.
  - `src/components/SelectionPopover.tsx`: viewport-clamped floating toolbar (flips below near top edge), **Explain** / **Visualize** / **Both**, `E`/`V`/`Escape` shortcuts, `"AI pipeline arrives in M2"` stub with collapsible captured locator & context preview, zero AI API calls fired.

## Verification Matrix (at `6599871`)
| Check | Command / Action | Result | Details |
| --- | --- | --- | --- |
| TypeScript lint | `npm run lint` | PASS | Exit 0, 0 errors (`strict`, `noUnusedLocals`, `noUnusedParameters`) |
| Production build | `npm run build` | PASS | `dist/index.html` (0.40 kB), `dist/assets/index-vhLmGsCn.css` (26.08 kB), `dist/assets/index-DjXxHNXs.js` (352.71 kB), `dist/server.cjs` (32.3 kB, `require("node:sqlite")` external) |
| Unit tests | `npm test` | PASS | 4 test files, 15/15 passed (`src/smoke.test.ts`, `src/lib/selection.test.ts`, `server/security.test.ts`, `server/db-storage.test.ts`) |
| Health check | `GET http://127.0.0.1:3000/api/health` | PASS | HTTP 200, `aiConfigured: true`, `storageReady: true`, `dbReady: true`, `nodeVersion: "v24.12.0"` |
| Upload + dedupe | `POST /api/documents/upload` x2 | PASS | 1st: HTTP 201 `deduplicated: false`; 2nd: HTTP 200 `deduplicated: true` (same UUID, 1 file on disk) |
| Validation rejections | Binary `.txt`, `.pdf`, invalid UUID | PASS | All HTTP 400 JSON with explicit messages |
| Progress + restart persistence | `PATCH /progress` → stop → restart → `GET /:id` | PASS | `progressSection: 1` persisted across server restart |
| Safe file stream | `GET /api/documents/:id/file` | PASS | HTTP 200, `text/markdown; charset=utf-8`, `X-Content-Type-Options: nosniff` |
| Delete cleanup | `DELETE /api/documents/:id` → `GET /:id` | PASS | HTTP 200 deleted, subsequent GET 404, disk file removed (`false`) |
| Browser E2E + visual check | Upload `sample-guide.md`, open, switch Light/Sepia/Dark, drag-select, Explain + expand locator | PASS | Exact selection match (`"dictionary gloss rarely helps on its own."`), prefix/suffix clean, 0 console errors, 0 AI API calls |
| Cleanup & teardown | Delete test upload, stop `npm start` + listener PID 25592 | PASS | `data/uploads/` count `0`, port 3000 listener count `0` |

- **Screenshot evidence**:
  - Initial M1 reader/popover pass (caught 2-char offset bug): `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/d5eaa0d1-9feb-4651-b0e7-ba5132eb5449/final_step_14.png`
  - Post-fix verified locator preview: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/d5eaa0d1-9feb-4651-b0e7-ba5132eb5449/final_step_22.png`

## Open Notes / Non-Blockers
- `esbuild` logs 1 benign CJS warning for the unused ESM `import.meta` branch in `getRuntimeDir()`.
- Node v24.12.0 prints `ExperimentalWarning: SQLite is an experimental feature and might change at any time` on stderr when importing `node:sqlite`.
- Stopping `npm start` on Windows can leave the child `node dist/server.cjs` process alive if only the wrapper `npm` process is killed (stopped PID 25592 explicitly; verified 0 listeners on port 3000).
- Baseline `npm audit` vulnerabilities (12 total) remain unchanged and out of M1 scope.

## Ready for Milestone 2
- **Status**: READY
- **Next slice**: Wire AI explanation/visualization pipeline behind `SelectionPopover` using `highlights`, `explanations`, and `explanation_messages` tables already created in `server/db.ts`, with cache keys, streaming/retry UX, and generated asset storage in `data/assets/`.
