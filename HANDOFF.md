# UnderstandME — Handoff

## Active Milestone
- **Milestone**: M4.5 — Production UI/UX Overhaul (`Annotated Folio × Index Card Atelier × Obsidian Reading Room`)
- **Status**: **COMPLETE** (branch `feat/m4.5-production-ui`; NOT pushed; Phase 2 / M5 video NOT started)
- **Branch**: `feat/m4.5-production-ui` (branched from `feat/m4-epub-and-export` at `2002721`)
- **Verified M4.5 Code SHA**: `d03a2dc46dade08b9d1188a6211e06e29bb6d66c` (`feat: m4.5 production UI overhaul, offline fonts, recent highlights, and M4 fixes`)

## M4.5 Changes Completed
1. **Offline-safe variable typography (`package.json`, `src/main.tsx`, `src/index.css`)**:
   - Installed and bundled `@fontsource-variable/newsreader` (normal + `wght-italic.css`), `@fontsource-variable/plus-jakarta-sans`, and `@fontsource-variable/jetbrains-mono` (`6.0.1`).
   - All `.woff2` assets emit cleanly inside `dist/assets/` and load exclusively from `127.0.0.1:3000` (0 external Google Fonts CDN calls).
2. **Backend additions & tests (`shared/types.ts`, `server/db.ts`, `server/explain.ts`, `server/db-storage.test.ts`, `server/explain.test.ts`, `server/export.test.ts`)**:
   - Added `highlightCount: number` to `DocumentSummary` via `LEFT JOIN ... GROUP BY` in `listDocuments()` and correlated subqueries in `getDocumentById()` / `getDocumentBySha256()`.
   - Added `RecentHighlightSummary` type, `db.listRecentHighlights(limit = 6)`, and `GET /api/highlights/recent?limit=6` (clamped `1..20`) returning `hasText`, `hasImage`, and truncated `snippet`.
   - Added unit tests covering `highlightCount`, `snippet` truncation, `hasText`/`hasImage`, and limit clamping (`1..20`).
3. **Deep linking & reduced motion (`src/App.tsx`, `src/hooks/usePassageCompanion.ts`)**:
   - Extended hash parsing to `#doc=<uuid>` and optional `#doc=<uuid>&highlight=<highlightUuid>`.
   - Clicking a Recent Highlight opens the matching document and immediately opens `ExplanationDrawer` with the cached highlight (0 extra `/api/explain/text` calls), then cleans `&highlight=` from the URL hash via `history.replaceState`.
   - Wrapped `<App />` in `<MotionConfig reducedMotion="user">`.
   - Synced global `data-theme` (`light | sepia | dark`) across Library and Readers via `localStorage`.
4. **Design tokens & global polish (`src/index.css`)**:
   - Defined Tailwind v4 `@theme` + CSS custom properties for Light (`#F7F3EA`), Sepia (`#F3EBDA`), and Dark (`#141412`) palettes plus `color-scheme: light/dark`.
   - Pure CSS subtle SVG noise grain overlay (~2.5% opacity) on Light/Sepia canvases only.
   - Accessible `focus-visible` rings, delicate custom scrollbars, tactile card shadows, and top reading-progress hairline utility styles.
5. **Library reading desk redesign (`src/components/LibraryView.tsx`, `src/components/BookCover.tsx`, `src/lib/book-cover.ts`)**:
   - Removed stale `"before M2"` and ``".txt or .md"`` copy.
   - Single-row top bar: logo mark, Search library filter, compact System Status dot pill (popover shows `AI Service`, `SQLite Store`, `Local Storage`, `Node`, models, and `Paper | Sepia | Night` appearance switcher), and primary `Import` button.
   - Full-window drag-and-drop overlay (`Drop .txt, .md, .pdf, or .epub to add to your library`).
   - Warm editorial Empty state + dropzone; Populated asymmetric bento desk with **Continue Reading** hero + deterministic SVG/CSS typographic book covers, **Recent Highlights** strip, and responsive **Your Shelf** grid with inline `Confirm / Cancel` delete controls.
6. **Tabbed card deck companion (`src/components/ExplanationDrawer.tsx`)**:
   - Replaced vertical scroll with `Text | Visual | Q&A` tabs using Motion `layoutId` indicator (ready for Phase 2 `Video` tab).
   - Pinned passage quote with expand toggle, subtle `Cached` badge, vermilion `#D94B2B` streaming pulse dot, framed visual card + lightbox + calm Free Tier `429` setup card, and pinned Q&A composer.
   - Mobile (`< sm`): rounded-t-2xl bottom sheet with drag handle, `max-h-[85dvh]`, safe-area padding, and spring slide animation.
7. **Reader chrome & M4 bug fixes (`ReadingProgressHairline.tsx`, `SelectionPopover.tsx`, `TextReader.tsx`, `PdfReader.tsx`, `EpubReader.tsx`)**:
   - Added razor-thin `2px` top reading progress hairline reflecting scroll position (TXT/MD), `pageNumber / numPages` (PDF), or `(sectionIndex + 1) / pageCount` (EPUB).
   - Calmer single-line reader headers, borderless Contents/Notes rail with yellow bar active marker, and dark ink `SelectionPopover` with `150ms` Motion entrance/exit.
   - **M4 Bug 1 fixed (`EpubReader.tsx`)**: `ResizeObserver` on `chapterDoc.body` + settled repaint keeps highlight bands locked onto `"overshoot and oscillation"` with `ExplanationDrawer` open. Also added `min-height: 100%` + matching `bg-[var(--reader-bg)]` on EPUB host container for seamless Dark mode.
   - **M4 Bug 2 fixed (`PdfReader.tsx`)**: Replaced cramped native `<select>` with a clean `min-w-[116px]` custom zoom dropdown (`Fit width` + `75%–200%`, single `ChevronDown`, zero caret wrap).

## Verification Matrix
| Check | Result | Notes |
| --- | --- | --- |
| `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| `npm test` (`vitest run`) | **PASS** | 11/11 files, 37/37 tests (incl. `highlightCount` & `GET /api/highlights/recent`) |
| `npm run build` (`vite build` + `esbuild`) | **PASS** | All 3 variable fonts bundled as `.woff2` in `dist/assets/`; 1 benign `import.meta` CJS warning |
| Empty Library desktop (`1440×900`) | **PASS** | Warm rag paper canvas, no stale copy, accepts `.txt, .md, .pdf, .epub` |
| Upload `.md`, `.pdf`, `.epub` | **PASS** | All 3 uploaded (`HTTP 201`) in isolated scratch `DATA_DIR` |
| EPUB live Text stream + Q&A + highlight lock | **PASS** | Live Gemini stream, Q&A badge `2`, highlight locked onto `"overshoot and oscillation"` with drawer open |
| EPUB Visual tab (`429` Free Tier) | **PASS** | Calm `"Image generation needs billing enabled"` card |
| EPUB Dark mode (`Obsidian Reading Room`) | **PASS** | Cohesive dark chrome, chapter text, and drawer; added follow-up `color-scheme` + host bg polish before final build |
| Populated Library + Status popover | **PASS** | Hero cover + progress, Recent Highlights, shelf, popover (`Node`, models, `Paper/Sepia/Night`) |
| PDF `Fit width` zoom menu | **PASS** | Single line, single chevron (`svgCount: 1`, `width: 116`, `height: 32`) |
| Recent Highlights deep link | **PASS** | Opens book + cached drawer directly; **0** extra `POST /api/explain/text` calls |
| Mobile Library + Bottom Sheet (`390×844`) | **PASS** | Responsive stack + rounded-t-2xl bottom sheet with drag handle & legible tabs |
| Console & Font Audit | **PASS** | 0 app console errors (1 benign `ResizeObserver loop` warning); all `.woff2` served `200` from `127.0.0.1:3000`; 0 external CDN font requests |
| Cleanup | **PASS** | Isolated `verify-data` deleted; port `3000` stopped & clear; pre-existing user PDF in `data/uploads/` (`dd20cc9d-6be0-406d-a7dd-6733b9c7ad9d.pdf`) left untouched; `data/assets/` = `0` |

## Evidence Screenshots (M4.5)
- Empty Library desktop: `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_2_shot_1_library_empty_desktop.png`
- EPUB Light reader + drawer + highlight lock: `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_16_shot_1_epub_reader_light_drawer.png`
- EPUB Visual tab (calm `429` card): `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_18_shot_1_epub_visual_tab.png`
- EPUB Dark reader + drawer: `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_20_shot_1_epub_reader_dark_drawer.png`
- Populated Library desktop: `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_22_shot_1_library_populated_desktop.png`
- Library System Status popover: `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_24_shot_1_library_status_popover.png`
- PDF `Fit width` zoom menu: `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_28_shot_1_pdf_reader_fit_width.png`
- Mobile Library (`390×844`): `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_41_shot_1_library_mobile.png`
- Mobile EPUB bottom sheet (`390×844`): `C:/Users/ASUS/.gemini/antigravity/brain/71766eb4-5764-433b-bdc3-03e6cde6f9a7/evidence/step_45_shot_1_epub_reader_mobile_sheet.png`

## Open Non-Blockers & Phase 2 Readiness
- Active `.env.local` Gemini API key is on Free Tier (`limit: 0` on `gemini-3.1-flash-lite-image`); live image generation activates automatically with a billing-enabled key.
- `esbuild` logs 1 benign CJS warning for the unused ESM `import.meta` branch in `getRuntimeDir()`.
- Node `v24.12.0` prints `ExperimentalWarning: SQLite is an experimental feature` on stderr when importing `node:sqlite`.
- During rapid layout/iframe changes in Chromium, one benign `"ResizeObserver loop completed with undelivered notifications."` warning may appear.
- Note: A pre-existing user PDF (`dd20cc9d-6be0-406d-a7dd-6733b9c7ad9d.pdf`) in `data/uploads/` was intentionally preserved untouched by running live verification against an isolated scratch `DATA_DIR`.
- **Ready for Phase 2 (M5)**: `ExplanationDrawer` now uses a clean tabbed card deck (`Text | Visual | Q&A`) ready for adding a **Video** tab without restructuring reader chrome. Not started and not pushed.
