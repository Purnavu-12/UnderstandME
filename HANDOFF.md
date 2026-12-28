# UnderstandME — Handoff

## Active Milestone
- **Milestone**: Wave 2 (`v0.2.0`) — FTS5 Search (`Ctrl+K`), Portable `.zip` Study Pack, and On-Demand Scanned PDF OCR
- **Status**: **COMPLETE** (branch `feat/v0.2.0-search-zip-and-ocr`; NOT pushed; Wave 3 / M5 Track A video NOT started)
- **Base HEAD**: `9a8fcf2` (branch `fix/v0.1.1-hardening-and-continuity`)
- **Branch**: `feat/v0.2.0-search-zip-and-ocr`
- **Zero new dependencies added**: reused built-in `node:sqlite` (`fts5`), `@zip.js/zip.js`, and `gemini-3.5-flash-lite`.

## Wave 2 (`v0.2.0`) Changes Completed
1. **Schema migration (`PRAGMA user_version = 3`) & FTS5 sync (`shared/types.ts`, `server/db.ts`)**:
   - Verified built-in `node:sqlite` on Node `v24.12.0` supports `fts5` with `porter unicode61`.
   - Added `document_pages` (`document_id, section, text_content, source` PK `(document_id, section)`) and `search_index` FTS5 virtual table (`kind`, `document_id`, `highlight_id`, `section`, `title`, `content`).
   - Kept `search_index` synchronized on document upload, rename, delete, highlight/explanation/Q&A insert & delete, and OCR upsert.
   - Added `buildSafeFtsQuery()` (handles `C++`, `foo-bar`, unmatched quotes, reserved operators `OR`/`AND`/`NOT`/`NEAR`) and `parseSnippetParts()` for safe structured React highlighting without `dangerouslySetInnerHTML`.
2. **Text extraction, backfill & Search API (`server/search.ts`, `server/pdf.ts`, `server/epub.ts`, `server/documents.ts`, `server.ts`)**:
   - Extracted plain text on upload across TXT, MD (split by heading sections aligned with TOC), PDF (all pages during `inspectPdfBuffer`), and EPUB (stripped spine XHTML chapters during `inspectEpubBuffer`).
   - Added non-blocking idempotent `backfillSearchIndex()` at startup (skips missing/corrupt files safely).
   - Added `GET /api/search?q=<query>&documentId=<optionalUuid>&limit=20` with `bm25` ranking and safe `snippetParts`.
3. **Portable `.zip` Study Pack export (`server/export.ts`, `server/documents.ts`, `src/components/ExportMenu.tsx`)**:
   - Added optional `assetPathMap` rewriting to `formatStudyPackMarkdown()` so `.md` keeps `/api/assets/<id>` and `.zip` rewrites to `./assets/<id>.<ext>`.
   - Added `GET /api/documents/:id/export.zip` via `@zip.js/zip.js` (`ZipWriter`, `Uint8ArrayWriter`, `Uint8ArrayReader`) bundling `notes.md` and referenced image assets.
   - Added `ExportMenu` dropdown in `TextReader`, `PdfReader`, and `EpubReader` offering **Markdown (.md)** and **Portable ZIP (.zip)**.
4. **On-demand scanned PDF OCR (`server/ocr.ts`, `src/components/PdfReader.tsx`)**:
   - Added `GET` / `POST /api/documents/:id/pages/:page/ocr` with Zod validation, Base64 decoding, `4 MB` cap, PNG/JPEG magic-byte check, rate limiting, SQLite cache lookup, `gemini-3.5-flash-lite` verbatim transcription, and immediate FTS5 indexing.
   - Bumped `express.json({ limit: '6mb' })` in `server.ts` to accommodate Base64-encoded 4 MB page images.
   - Added **OCR this page** / **Show OCR text** banner controls and a selectable **OCR Text** pane in `PdfReader.tsx` wired to `extractSelectionEvent` for highlights, Explain, Visualize, and Q&A.
5. **Global Command Palette & Deep Linking (`src/components/SearchPalette.tsx`, `src/App.tsx`, `src/components/ShortcutsModal.tsx`, `src/components/LibraryView.tsx`, `src/components/EpubReader.tsx`, `src/components/TextReader.tsx`)**:
   - Added `SearchPalette` triggered by `Ctrl+K` / `⌘K` everywhere (including forwarded from `EpubReader` iframe) and header Search buttons.
   - Scope toggle (**This book** / **All books**), `180ms` debounced search, keyboard navigation (`↑`/`↓`/`Enter`/`Esc`), distinct icons (**Book text**, **Highlight**, **Explanation**, **Q&A**).
   - Extended URL hash parsing to `#doc=<uuid>&section=<n>&highlight=<uuid>` so search hits jump straight to the matching PDF page, EPUB chapter, or MD heading.
   - Updated `ShortcutsModal` with `Ctrl+K` / `⌘K` (`Search books & notes`).

## Verification Matrix (Wave 2)
| Check | Result | Notes |
| --- | --- | --- |
| Node 24 built-in `fts5` check | **PASS** | `porter unicode61` verified on Node `v24.12.0` |
| `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| `npm test` (`vitest run`) | **PASS** | 15/15 files, 53/53 tests (incl. `server/search.test.ts`, `server/export.test.ts` ZIP, `server/ocr.test.ts`, `SCHEMA_VERSION = 3`) |
| `npm run build` (`vite build` + `esbuild`) | **PASS** | Clean build (1 benign `import.meta` CJS warning) |
| Live API search: `"resonance"` (PDF p. 2) | **PASS** | Matched `Wave Dynamics Primer` `section: 2` with structured `snippetParts` |
| Live API search: `"kalman"` (Q&A message) | **PASS** | Matched both `Estimation Notes` Q&A turns (`kind: 'message'`, `highlightId`) |
| Live `.zip` study pack inspection | **PASS** | `HTTP 200`, `application/zip`, contains `notes.md` (`./assets/<id>.png`) + exact bundled PNG asset |
| Live browser: `Ctrl+K` + deep-link to PDF p. 2 | **PASS** | Opened `Wave Dynamics Primer` directly on page 2 (`Chapter Two: Resonance`) |
| Live browser: Export menu (`.md` & `.zip`) | **PASS** | Both options shown and dismissed cleanly with `Escape` |
| Live browser: In-reader scope & Q&A deep-link | **PASS** | Defaulted to `This book`, switched to `All books`, clicked `kalman` -> opened `Estimation Notes` + drawer (note: drawer defaults to `Text` tab; `Q&A 2` tab has the Kalman Q&A) |
| Live browser: Real Gemini OCR on scanned PDF | **PASS** | `POST .../pages/1/ocr` returned `HTTP 200 {"page":1,"text":"[no legible text]","cached":false}`; reload showed cached `Show OCR text` button immediately |
| Live browser: Mobile `SearchPalette` (`390×844`) | **PASS** | Clean layout, zero horizontal overflow |
| Live browser: console errors | **PASS** | `0` console errors across entire session |
| Cleanup | **PASS** | Isolated scratch `verify-data-w2` deleted; port `3012` stopped; pre-existing `data/` untouched |

## Open Non-Blockers & Wave 3 Readiness
- Minor UX polish candidate: deep-linking directly from a `kind: 'message'` (Q&A) search result could auto-focus the `Q&A` tab inside `ExplanationDrawer` (currently opens on `Text` tab with `Q&A 2` badge visible).
- `esbuild` logs 1 benign CJS warning for the unused ESM `import.meta` branch in `getRuntimeDir()`.
- Node `v24.12.0` prints `ExperimentalWarning: SQLite is an experimental feature` on stderr when importing `node:sqlite`.
- Active `.env.local` Gemini API key remains on Free Tier (`limit: 0` on `gemini-3.1-flash-lite-image`; `gemini-3.5-flash-lite` multimodal OCR works live on Free Tier!).
- **Ready for Wave 3**: M5 Track A (local animated visual explainer / video) not started and branch not pushed.
