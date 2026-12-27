# UnderstandME — Handoff

## Active Milestone
- **Milestone**: M4 — `usePassageCompanion`, `foliate-js` EPUB Reader, Markdown Study-Pack Export & Lazy Code-Splitting
- **Status**: **PHASE 1 MVP COMPLETE** (stopped after M4; not pushed; Phase 2 / M5 video deferred)
- **Branch**: `feat/m4-epub-and-export`
- **Base SHA**: `bb6c95b70fb62a969108de88ff5dff8237e10c98` (`feat/m3-pdf-reader`)
- **Verified M4 Code SHA**: `11e7c7b3849890d4898d82d551e2b3906cd5f97b` (`feat: m4 usePassageCompanion refactor, foliate-js EPUB reader, export.md, and lazy splitting`)

## Phase 1 MVP Summary (`7fac8c6` → `11e7c7b`)
- **M0**: Git baseline, rebrand to `UnderstandME`, Windows-safe scripts, strict TS, Vitest harness, `/api/health`, JSON 404 for unmatched `/api/*`, editorial shell.
- **M1**: Local-first `node:sqlite` + `data/` storage boundary, upload validation/SHA-256 dedupe, `LibraryView`, `TextReader` (TXT/MD), `SelectionPopover`.
- **M2**: Grounded SSE text explanation + follow-up Q&A + 2-step image planner/asset pipeline, SHA-256 caching, rate limiting, docked `ExplanationDrawer` / mobile bottom sheet, non-mutating persistent highlights, legacy `/api/generate-*` removed.
- **M3**: `pdfjs-dist` (`6.5.438`) reader with selectable `.textLayer`, high-DPI canvas, `needsOcr` detection + idempotent DB migration, HTTP `Range` (`206`) streaming.
- **M4**: Shared `usePassageCompanion` hook, `foliate-js` (`1.0.1`) EPUB reader with iframe coordinate translation, `@zip.js/zip.js` server EPUB validation (zip-bomb guards, mimetype check, path-traversal guard, EPUB 3 `nav` / EPUB 2 `ncx` TOC), `GET /api/documents/:id/export.md` study pack export, and `React.lazy` route splitting.

## M4 Changes Completed
- **Shared hook & M3 polish**:
  - Extracted `src/hooks/usePassageCompanion.ts` (highlights fetch, drawer open/close, level/style state, `AbortController`, SSE streaming, image generate/regenerate, follow-up Q&A with `pending-` rollback on error, highlight delete). Refactored `TextReader.tsx` and `PdfReader.tsx` to use it.
  - Gated `hostWidth` in `PdfReader.tsx` via `effectiveFitWidth = zoom === 'fit' ? hostWidth : 0` so fixed-zoom pages never re-render on drawer resize or sidebar toggle.
  - Removed duplicate custom chevron inside `PdfReader` zoom `<select>` (single native caret now).
  - Updated `src/lib/selection.ts` and `src/lib/highlight-overlay.ts` to use `container.ownerDocument` for seamless iframe compatibility.
- **Dependencies**: Installed `foliate-js` (`1.0.1`) and `@zip.js/zip.js` (`2.29.0`, external in `dist/server.cjs`). Added `src/types/foliate.d.ts` for strict TS.
- **Server EPUB & export** (`server/security.ts`, `server/epub.ts`, `server/export.ts`, `server/documents.ts`):
  - ZIP magic-byte check (`PK\x03\x04` / `PK\x05\x06`), 25 MB cap, zip-bomb guards (`5000` entries / `100 MB` uncompressed), `mimetype === application/epub+zip`, `META-INF/container.xml` traversal guard, `dc:title` / `dc:creator` / spine count / EPUB 3 `nav` & EPUB 2 `ncx` TOC extraction.
  - `GET /api/documents/:id/file`: streams EPUB as `application/epub+zip` with `nosniff` + `Range` (`206`).
  - `PATCH /api/documents/:id/progress`: clamps EPUB section to `0..spineCount-1`.
  - `GET /api/documents/:id/export.md`: pure `formatStudyPackMarkdown` returning `text/markdown; charset=utf-8`, `Content-Disposition: attachment; filename="<safe-stem>-notes.md"`, `nosniff`.
- **Client EPUB reader & lazy splitting** (`src/components/EpubReader.tsx`, `src/App.tsx`, `src/components/LibraryView.tsx`):
  - Wraps `<foliate-view>` in StrictMode-safe lifecycle (`[doc.id]` mount dependency only — fixed remount + `paginator.js` `createTreeWalker` error caught in E2E).
  - Translates iframe selection `viewportRect` by adding `frameElement.getBoundingClientRect()` `.left`/`.top` so `SelectionPopover` anchors directly above the highlighted phrase.
  - Non-mutating highlight overlay layer (`position: absolute` inside `chapterDoc.body` + `rAF` repaint).
  - Lazy-splits `PdfReader` and `EpubReader` with `React.lazy` + `Suspense` (initial `index` chunk dropped from `900.44 kB` → `381.33 kB`).
  - Updated `LibraryView` to accept `.txt, .md, .pdf, .epub` (displays chapter count for EPUB).
  - Added **Export Markdown** button in `TextReader`, `PdfReader`, and `EpubReader` headers.

## Verification Matrix (at `11e7c7b`)
| Check | Command / Action | Result | Details |
| --- | --- | --- | --- |
| TypeScript lint | `npm run lint` | PASS | Exit 0, 0 errors (`strict`, `noUnusedLocals`, `noUnusedParameters`) |
| Production build | `npm run build` | PASS | Initial `index-HO8AhmL4.js` `381.33 kB` (`116.24 kB` gzip); lazy `EpubReader` `15.11 kB` + `foliate-js` chunks; lazy `PdfReader` `516.29 kB`; `dist/server.cjs` `84.0 kB` (`import("@zip.js/zip.js")` external) |
| Unit & integration tests | `npm test` | PASS | 11 test files, 36/36 passed (`server/epub.test.ts`, `server/export.test.ts`, `server/pdf.test.ts`, `server/explain.test.ts`, `server/db-storage.test.ts`, `server/security.test.ts`, `src/lib/*.test.ts`) |
| Live bundled EPUB/PDF smoke | `m4-smoke.ts` against `npm start` | PASS | EPUB `201` (`chapters=2`, `toc=2`), `Range: bytes=0-3` → `206 application/epub+zip`, `nosniff`; PDF `201` |
| Live `export.md` check | `GET /api/documents/:id/export.md` | PASS | HTTP `200`, `text/markdown; charset=utf-8`, `attachment; filename="systems-reading-guide-notes.md"`, `nosniff`, real highlight + Gemini explanation included |
| Browser E2E (desktop + mobile) | EPUB TOC/chapter nav/reload persistence, Dark/Sepia/Light themes, in-iframe drag-selection + anchored `SelectionPopover`, live Explain stream, reload persistent highlight click (0 new `/api/explain/text` calls), mobile `390x844` bottom sheet, PDF `Fit width` single caret | PASS | Post-fix pass: **0 console errors**, **0 remount flashes**, **0 `createTreeWalker` errors** |
| Cleanup & teardown | Delete test EPUB + PDF, stop server, check port 3000 | PASS | `data/uploads/` = `0`, `data/assets/` = `0`, port 3000 listeners = `0` |

- **Screenshot evidence**:
  - Mobile `390x844` EPUB bottom sheet with cached Gemini explanation: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/3c22d579-5685-4cce-a1cb-79357f351b16/final_step_62.png`
  - Desktop `1280x800` EPUB (`Contents` / `Notes (1)` sidebar + chapter + persistent highlight + docked `Passage Companion` `CACHED`): `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/3c22d579-5685-4cce-a1cb-79357f351b16/final_step_76.png`

## Minor Cosmetic Follow-Ups (Non-Blockers)
- In `EpubReader`, attach a `ResizeObserver` on `chapterDoc.body` so highlight overlay bands snap instantaneously when opening the right-hand `ExplanationDrawer` wraps a line mid-chapter (aligned accurately before drawer open; shifts ~4 chars when drawer narrows `<main>`).
- In `PdfReader`, Chromium still wraps the native `<select>` triangle beneath `"Fit width"` at `min-w-[104px]`; widening to `min-w-[120px]` or using a custom menu button will keep it on one line.
- Active `.env.local` Gemini API key is on Free Tier (`limit: 0` on `gemini-3.1-flash-lite-image`); live image generation turns on automatically with a billing-enabled key.

## Phase 2 (Deferred — Not Started)
- Dual-track passage video explanations (Track A programmatic animated explainers + Track B Veo generative clips), async jobs, OCR for scanned PDFs, flashcards/quizzes, and whole-book grounding.
