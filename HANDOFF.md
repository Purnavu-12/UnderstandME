# UnderstandME — Handoff

## Active Milestone
- **Milestone**: Wave 1 (`v0.1.1`) — Hardening, Continuity, Reader Stability & Library Polish
- **Status**: **COMPLETE** (branch `fix/v0.1.1-hardening-and-continuity`; NOT pushed; Wave 2 / `FTS5` search NOT started)
- **Base HEAD**: `77c06c9` (`main`, merging `bef1929` `chore/open-source-release`)
- **Branch**: `fix/v0.1.1-hardening-and-continuity`

## Wave 1 (`v0.1.1`) Changes Completed
1. **`last_opened_at` & progress continuity (`shared/types.ts`, `server/db.ts`, `server/documents.ts`, `src/App.tsx`, `src/components/TextReader.tsx`, `src/lib/book-cover.ts`)**:
   - Added `db.touchDocumentOpened(id)` and invoked it in `GET /api/documents/:id` (opt-out with `?touch=0`).
   - Updated `handleProgressChange` in `src/App.tsx` to update the `documents` summary list in place rather than replacing `activeDoc`, preventing reader UI state (e.g. closed TOC) from resetting mid-read.
   - Added `progress_percent REAL NOT NULL DEFAULT 0` via idempotent migration and `progressPercent` on `DocumentSummary`.
   - Added debounced scroll progress saving in `TextReader.tsx` (with flush on Back and initial scroll restore) and updated `computeReadingProgress` to show real percentage completion bars for TXT/MD.
   - Scoped `showToc`/`showSidebar` resets to `[doc.id]` in `TextReader.tsx` and `PdfReader.tsx`.
2. **Hardening & schema versioning (`server/db.ts`, `server/middleware.ts`, `server.ts`)**:
   - Added `PRAGMA user_version` tracking (`SCHEMA_VERSION = 2`) with idempotent column migrations (`needs_ocr`, `progress_percent`) and `getSchemaVersion()`.
   - Added `securityHeadersMiddleware` (`X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`).
   - Added `createCsrfOriginGuard` for mutating `/api/*` requests (`POST`, `PATCH`, `PUT`, `DELETE`): enforces matching `Origin` hostname vs `Host` hostname (unless in `ALLOWED_ORIGINS`) and rejects unexpected `Sec-Fetch-Site: cross-site`, while allowing same-origin and no-`Origin` CLI/curl requests.
   - Added `apiErrorHandler` at the end of `/api` returning clean JSON (`400` for malformed JSON `SyntaxError`, `413` for payload too large, `500` otherwise, zero HTML leak).
3. **Reader stability & instant local caching (`src/components/ErrorBoundary.tsx`, `src/components/EpubReader.tsx`, `src/components/TextReader.tsx`, `src/hooks/usePassageCompanion.ts`)**:
   - Wrapped readers inside `ErrorBoundary` in `App.tsx` with `Back to library` and `Reload` recovery actions.
   - Upgraded `EpubReader.tsx` to track `ResizeObserver` and listener cleanups in maps by section index, listen for `unload`, prune detached frames (`frameElement.isConnected === false`), and remove `foliate-view` listeners on unmount.
   - Skipped highlight-overlay click interception when `event.target` is inside interactive elements (`a`, `button`, `input`, `summary`, `select`, `textarea`, `[role="button"]`).
   - Added `findCachedExplanation` in `usePassageCompanion.ts` to reuse already-loaded `level` and `style` variants immediately (`0ms`) before issuing `/api/explain/text` or `/api/explain/image`.
4. **Library polish & discoverability (`server/documents.ts`, `src/components/LibraryView.tsx`, `src/components/ShortcutsModal.tsx`)**:
   - Added Zod-validated `PATCH /api/documents/:id` (`{ title?, author? }`) backed by `db.updateDocumentMetadata` with inline rename/edit forms on Continue Reading and shelf cards.
   - Added filter chips (`All`, `In progress`, `Unread`, `PDF`, `EPUB`, `TXT / MD`, `With notes`) and sort selector (`Recent`, `Title`, `Most notes`) above Your Shelf.
   - Added `ShortcutsModal` (`?` key + header button in Library and all 3 readers, plus iframe `?` forwarding in `EpubReader.tsx`) listing `E`, `V`, `Esc`, `←/→`, and `?`.

## Verification Matrix (Wave 1)
| Check | Result | Notes |
| --- | --- | --- |
| `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| `npm test` (`vitest run`) | **PASS** | 13/13 files, 46/46 tests (incl. `server/middleware.test.ts`, `PRAGMA user_version` migration, `touchDocumentOpened`, `PATCH /api/documents/:id`, `progressPercent`, `findCachedExplanation`) |
| `npm run build` (`vite build` + `esbuild`) | **PASS** | Clean build; 1 benign `import.meta` CJS warning |
| Live security headers (`GET /api/health`) | **PASS** | `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()` |
| Live bad JSON `POST /api/explain/text` | **PASS** | HTTP `400` `{"error":"Malformed JSON request body."}` (no HTML leak) |
| Live cross-origin `POST /api/documents/upload` | **PASS** | HTTP `403` `{"error":"Cross-origin request blocked."}` |
| Live SQLite `PRAGMA user_version` | **PASS** | `2` in isolated scratch DB |
| Live browser: `.txt` scroll & Continue Reading `%` | **PASS** | Scrolled ~50%, returned to Library -> `long systems essay` in Continue Reading at `49% read` / `49%` |
| Live browser: inline rename & reload persistence | **PASS** | Renamed `Feedback Notes` -> `Feedback Notes (Revised)` with author `Ada Lovelace`; persisted after reload |
| Live browser: filter chips & Reset filters | **PASS** | `PDF` chip showed empty match state + `Reset filters` restored both docs |
| Live browser: TOC continuity across progress update | **PASS** | Closed TOC in `Feedback Notes (Revised)` (>=1024px CSS width), triggered `PATCH /progress` (HTTP 200) -> TOC stayed closed (`countAfterProgress: 0`, `aria-pressed="false"`) |
| Live browser: `?` Shortcuts Modal & `Esc` | **PASS** | Opened `Keyboard shortcuts` dialog showing `E`, `V`, `Esc`, `←/→`, `?`; dismissed cleanly with `Escape` |
| Live browser: console errors | **PASS** | `0` console errors across entire session |
| Cleanup | **PASS** | Isolated scratch `verify-data-w1` removed; port `3011` server stopped; pre-existing user `data/` untouched |

## Open Non-Blockers & Wave 2 Readiness
- `esbuild` logs 1 benign CJS warning for the unused ESM `import.meta` branch in `getRuntimeDir()`.
- Node `v24.12.0` prints `ExperimentalWarning: SQLite is an experimental feature` on stderr when importing `node:sqlite`.
- Active `.env.local` Gemini API key remains on Free Tier (`limit: 0` on `gemini-3.1-flash-lite-image`).
- **Ready for Wave 2**: SQLite schema is cleanly versioned at `PRAGMA user_version = 2`, ready for future `FTS5` search and `video_jobs` migrations. Not pushed and Wave 2 not started.
