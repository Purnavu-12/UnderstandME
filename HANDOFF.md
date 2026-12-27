# UnderstandME — Handoff

## Active Milestone
- **Milestone**: M3 — Full PDF Upload, Validation, OCR Detection, `pdfjs-dist` Reader & Persistent Per-Page Highlights
- **Status**: GREEN (stopped after M3; ready for Milestone 4 `foliate-js` EPUB + Markdown export)
- **Branch**: `feat/m3-pdf-reader`
- **Base SHA**: `1a60ac481282a6e13bbcd1e4a48799a71a2dab29` (`feat/m2-explain-pipelines-and-drawer`)
- **Verified M3 Code SHA**: `f3d0f084e172b97f59f30fd9b083d93051118a39` (`feat: m3 pdfjs-dist reader, server PDF validation/OCR check, and Range streaming`)

## Environment
- **Node.js**: `v24.12.0` (`node:sqlite` built-in `DatabaseSync`, external `pdfjs-dist/legacy/build/pdf.mjs` dynamic import in `dist/server.cjs`)
- **pdfjs-dist**: `6.5.438` (uses `page.render({ canvas, viewport })`, `new pdfjsLib.TextLayer({ textContentSource, container, viewport }).render()`, and `--total-scale-factor` CSS var)
- **npm**: `11.6.2`
- **OS**: Windows (PowerShell 5.1)

## M3 Changes Completed
- **M2 review fixes**:
  - Added `getLatestTextExplanationForHighlight(highlightId)` in `server/db.ts` and used it in `POST /api/explain/text/followup`.
  - Deferred persisting `userMessage` and `assistantMessage` until full follow-up stream completion (no orphan user messages on error/abort); optimistic `pending-` user message is also cleared client-side on error.
  - Normalized `\r\n` → `\n` on incoming decoded chunks in `src/lib/sse.ts` before scanning `\n\n` boundaries.
  - Hid the highlight count badge on mobile (`< sm`) in `TextReader.tsx` and `PdfReader.tsx`.
  - Appended billing-enabled API key note when `429` error mentions `limit: 0` in `server/explain.ts`.
- **Dependencies**: Added `pdfjs-dist` (`6.5.438`). Did NOT install `foliate-js` (deferred to M4).
- **Schema & migration** (`shared/types.ts`, `server/db.ts`):
  - Added `needsOcr: boolean` to `DocumentSummary` / `DocumentRecord`.
  - Added idempotent migration (`PRAGMA table_info(documents)` → `ALTER TABLE documents ADD COLUMN needs_ocr INTEGER NOT NULL DEFAULT 0`).
  - Defaulted PDF `progress_section` to `1` and clamped updates to `1..pageCount`.
- **Server PDF pipeline** (`server/security.ts`, `server/pdf.ts`, `server/documents.ts`, `server.ts`):
  - Magic-byte check (`%PDF-` within first 1024 bytes), 25 MB cap, non-empty check; `.epub` keeps explicit `400 JSON` ("supported in M4").
  - `server/pdf.ts`: wraps dynamic `import('pdfjs-dist/legacy/build/pdf.mjs')` (external in `dist/server.cjs`), extracts `pageCount`, metadata `title`/`author`, outline `toc` (capped at 200), and `needsOcr` (`avgChars < 25` across first 5 pages). Clean `400 JSON` errors for corrupt/encrypted PDFs.
  - `GET /api/documents/:id/file`: serves PDFs with `res.sendFile`, `Content-Type: application/pdf`, `X-Content-Type-Options: nosniff`, and HTTP `Range` (`206`).
  - `server.ts`: explicit `Content-Type: text/javascript; charset=utf-8` header for `.mjs` worker assets in `express.static`.
- **Client PDF reader** (`src/lib/pdf-worker.ts`, `src/components/PdfReader.tsx`, `src/App.tsx`, `src/components/LibraryView.tsx`, `src/index.css`):
  - Single-page high-DPI `<canvas>` (DPR capped at 2) + selectable `.textLayer` (`pdfjs-dist` v6 API + `pdf_viewer.css`).
  - Serialized canvas renders via `renderInFlightRef`, immediate `.catch()` on cancelled render/textLayer promises (eliminated `RenderingCancelledException` & `Fit width` upside-down canvas race), and `--total-scale-factor` CSS variable (fixed exact `.textLayer` + highlight overlay alignment).
  - Prev/Next + page-number jump + `←`/`→` keyboard navigation, zoom presets (`Fit width`, `75%–200%`, persisted in `localStorage`), Light/Sepia/Dark theme chrome + subtle canvas filter, collapsible Contents/Highlights sidebar, `needsOcr` warning banner, adjacent-page `surroundingContext` enrichment, and full reuse of `SelectionPopover`, `ExplanationDrawer`, and `computeHighlightOverlays`.
  - Updated `LibraryView` to accept `.txt, .md, .pdf` and display `pageCount` + `Scanned / Needs OCR` badge.

## Verification Matrix (at `f3d0f08`)
| Check | Command / Action | Result | Details |
| --- | --- | --- | --- |
| TypeScript lint | `npm run lint` | PASS | Exit 0, 0 errors (`strict`, `noUnusedLocals`, `noUnusedParameters`) |
| Production build | `npm run build` | PASS | Emits `dist/assets/pdf.worker.min-CIqJB0yW.mjs` (1.27 MB), `dist/assets/index-j4m0lBb3.js` (900.44 kB), `dist/server.cjs` (68.7 kB with dynamic `import("pdfjs-dist/legacy/build/pdf.mjs")` external) |
| Unit & integration tests | `npm test` | PASS | 9 test files, 31/31 passed (`server/pdf.test.ts` covers magic bytes, corrupt PDF, 2-page text PDF, blank `needsOcr: true` PDF, pre-M3 DB migration, `Range` `206` + `nosniff`, progress clamping; `server/explain.test.ts` covers followup no-orphan + `limit: 0` hint; `src/lib/sse.test.ts` covers CRLF chunk boundaries) |
| Worker MIME type | `GET /assets/pdf.worker.min-CIqJB0yW.mjs` | PASS | HTTP `200`, `text/javascript; charset=utf-8` |
| Bundled `dist/server.cjs` PDF uploads | `m3-smoke.ts` against `npm start` | PASS | `systems-primer.pdf`: 201 `pages=2 needsOcr=false`; `scanned-notes.pdf`: 201 `pages=2 needsOcr=true`; `Range: bytes=0-7` → `206 application/pdf`, `nosniff`, `%PDF-1.4` |
| Browser E2E + re-verification | Library badges, scanned OCR banner, page 1→2→reload persistence, live SSE Explain stream, zoom `150%`/`Fit width`, reload cached highlight click, mobile `390x844` drawer, rapid Next→Prev | PASS | Initial pass caught `RenderingCancelledException` + `Fit width` canvas flip + `--total-scale-factor`; fixed & re-verified upright canvas, pixel-accurate highlight alignment, **0 console errors**, 0 new `/api/explain/text` calls on cached reopen |
| Cleanup & teardown | Delete both test PDFs, stop server, check port 3000 | PASS | `data/uploads/` = `0`, `data/assets/` = `0`, port 3000 listeners = `0` |

- **Screenshot evidence**:
  - Initial M3 desktop reader + drawer pass (caught `--total-scale-factor` width stretch): `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/c174cf9a-1200-4002-bda1-c474dbd6dd83/final_step_31.png`
  - Post-fix upright `Fit width` PDF page + pixel-accurate highlight alignment (0 console errors): `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/c174cf9a-1200-4002-bda1-c474dbd6dd83/final_step_51.png`

## Open Notes / Non-Blockers
- Minor cosmetic polish for M4: inside the native `<select>` for `Fit width` zoom in Chromium, the dropdown caret wraps below the label at narrow width (`appearance-none` + custom icon or `min-w-[96px]` will polish it in 1 line).
- Vite logs a benign chunk-size advisory (>500 kB) now that `pdfjs-dist` is bundled; dynamic route code-splitting can be added in M4 if desired.
- Active `.env.local` Gemini API key remains on Free Tier (`limit: 0` on `gemini-3.1-flash-lite-image`); clean `429` billing hint is now shown in the drawer.

## Ready for Milestone 4
- **Status**: READY
- **Next slice**: EPUB support via `foliate-js` + Markdown notes export.
