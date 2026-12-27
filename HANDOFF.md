# UnderstandME — Handoff

## Active Milestone
- **Milestone**: Phase 1 MVP (`M0` → `M4` + final polish) — **MERGED ONTO `main`**
- **Status**: **COMPLETE** (not pushed; Phase 2 / M5 video deferred)
- **Branches merged**: `feat/m0-baseline-cleanup` → `feat/m1-storage-and-text-reader` → `feat/m2-explain-pipelines-and-drawer` → `feat/m3-pdf-reader` → `feat/m4-epub-and-export` → `main`

## Phase 1 MVP Summary (`7fac8c6` → `main`)
- **M0**: Git baseline, rebrand to `UnderstandME`, Windows-safe scripts, strict TS, Vitest harness, `/api/health`, JSON 404 for unmatched `/api/*`, editorial shell.
- **M1**: Local-first `node:sqlite` + `data/` storage boundary, upload validation/SHA-256 dedupe, `LibraryView`, `TextReader` (TXT/MD), `SelectionPopover`.
- **M2**: Grounded SSE text explanation + follow-up Q&A + 2-step image planner/asset pipeline, SHA-256 caching, rate limiting, docked `ExplanationDrawer` / mobile bottom sheet, non-mutating persistent highlights, legacy `/api/generate-*` removed.
- **M3**: `pdfjs-dist` (`6.5.438`) reader with selectable `.textLayer`, high-DPI canvas, `needsOcr` detection + idempotent DB migration, HTTP `Range` (`206`) streaming.
- **M4**: Shared `usePassageCompanion` hook, `foliate-js` (`1.0.1`) EPUB reader with iframe coordinate translation, `@zip.js/zip.js` server EPUB validation (zip-bomb guards, mimetype check, path-traversal guard, EPUB 3 `nav` / EPUB 2 `ncx` TOC), `GET /api/documents/:id/export.md` study pack export, and `React.lazy` route splitting.

## Final Phase 1 Polish Verified
- `src/components/EpubReader.tsx`: attached a `ResizeObserver` on `chapterDoc.body` (disconnected cleanly on teardown) so highlight overlay bands snap pixel-flush whenever opening/resizing the right-hand `ExplanationDrawer` wraps lines mid-chapter. Host-verified screenshot: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/2226aafe-ad4a-4617-a517-c148d702d13d/final_step_24.png`.
- `src/components/PdfReader.tsx`: replaced the native Chromium `<select>` with a clean single-line custom zoom dropdown menu (`Fit width` + `75%–200%`, Escape/outside-click close, single Lucide `ChevronDown`). Verified green with zero caret wrap and zero duplicate carets.
- Lint (`tsc --noEmit`), build (`vite build` + `esbuild`), and `vitest run` (`11/11` files, `36/36` tests) all green before merging onto `main`.

## Evidence Index
- M0 UI shell: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/4012d390-ad3d-4869-a6f1-cd96562fa5ad/final_step_2.png`
- M1 reader + exact locator: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/d5eaa0d1-9feb-4651-b0e7-ba5132eb5449/final_step_22.png`
- M2 mobile drawer + cached Gemini explanation: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/e7d2aea3-3362-4623-855a-549348ab344d/final_step_22.png`
- M3 `Fit width` PDF + pixel-aligned highlight: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/c174cf9a-1200-4002-bda1-c474dbd6dd83/final_step_51.png`
- M4 EPUB mobile bottom sheet: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/3c22d579-5685-4cce-a1cb-79357f351b16/final_step_62.png`
- M4 final polished EPUB + `ResizeObserver` highlight: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/2226aafe-ad4a-4617-a517-c148d702d13d/final_step_24.png`

## Open Non-Blockers
- Active `.env.local` Gemini API key is on Free Tier (`limit: 0` on `gemini-3.1-flash-lite-image`); live image generation turns on automatically with a billing-enabled key.
- `esbuild` logs 1 benign CJS warning for the unused ESM `import.meta` branch in `getRuntimeDir()`.
- Node `v24.12.0` prints `ExperimentalWarning: SQLite is an experimental feature` on stderr when importing `node:sqlite`.
- During rapid keyboard navigation in the EPUB iframe, Chromium may emit one harmless `"ResizeObserver loop completed with undelivered notifications."` warning.

## Phase 2 (Deferred — Not Started)
- Dual-track passage video explanations (Track A programmatic animated explainers + Track B Veo generative clips), async jobs, OCR for scanned PDFs, flashcards/quizzes, and whole-book grounding.
