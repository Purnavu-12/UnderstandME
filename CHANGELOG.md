# Changelog

All notable changes to **UnderstandME** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-31

Wave 3 (M5) introduces the async `video_jobs` state machine and **Track A Programmatic Animated Explainer** — structured SVG/Motion storyboards with synced narration and optional browser `speechSynthesis` voiceover, working on a Free Tier `GEMINI_API_KEY` (`gemini-3.5-flash-lite`) with zero new dependencies.

### Added
- **Schema migration (`PRAGMA user_version = 4`) & video job persistence (`shared/types.ts`, `server/db.ts`)**:
  - Added `VideoTrack`, `VideoJobStatus`, `VideoBeat`, `VideoDiagram` (`flow`, `cycle`, `comparison`, `timeline`, `curve`), `VideoStoryboard`, `VideoJobRecord`, and `ExplainVideoRequest`.
  - Added `video_jobs` table (`id` UUID PK, `document_id` FK cascade, `highlight_id` nullable FK cascade, `cache_key` UNIQUE, `track`, `status`, `progress_label`, `storyboard_json`, `model_used`, `error_message`, `created_at`, `updated_at`) with indexes on `document_id` and `highlight_id`.
  - Added DB helpers (`getVideoJobById`, `getVideoJobByCacheKey`, `createVideoJob`, `updateVideoJob`, `listVideoJobsForDocument`, `deleteVideoJob`) and startup `recoverInterruptedVideoJobs()` (marks stale `'queued'`/`'planning'` rows `'failed'` with retry message).
  - Indexed completed storyboards (`title`, `summary`, beat titles, callouts, and narrations) into `search_index` (`kind: 'explanation'`) and preserved them when adding text/image explanations to the same highlight.
  - Added `hasVideo` to `RecentHighlightSummary` and a subtle `Film` badge in `LibraryView`.
- **Async Video Job Service (`server/video.ts`, `server/explain.ts`, `server.ts`)**:
  - Pure whitespace-normalized SHA-256 `buildVideoCacheKey()`.
  - Uses `TEXT_MODEL` (`gemini-3.5-flash-lite`) with `responseMimeType: 'application/json'`, strict Zod validation with one automatic retry on malformed JSON/schema errors, curve coordinate clamping to `[0, 100]`, duration normalization, and `extractFriendlyAiError`.
  - Added rate-limited, UUID-validated endpoints: `POST /api/explain/video` (`200 cached: true` on cache hit, `200` idempotently on in-flight duplicate, `202` async worker tracked in `activeControllers`), `GET /api/explain/video/:jobId`, `DELETE /api/explain/video/:jobId` (abort + mark `'cancelled'`), and `GET /api/documents/:id/video-jobs`.
  - Rejects `track: 'cinematic'` cleanly with HTTP `400` (no dead Veo stubs; `ALLOWED_MODEL_RE` unchanged).
- **Interactive Track A Player (`src/components/VideoExplainerPlayer.tsx`)**:
  - Animated `<svg>` templates for `flow`, `cycle`, `comparison`, `timeline`, and `curve` respecting `prefers-reduced-motion` and Light/Sepia/Dark theme tokens with `#FAE125` accent.
  - Controls: **Play/Pause**, **Prev/Next beat**, interactive proportional **beat scrubber**, playback speed (**`1x` | `1.25x` | `1.5x`**), optional **Voiceover toggle** via `window.speechSynthesis` (hidden if unsupported; cancels on pause/close/unmount/beat change), **Expand lightbox** (portaled to `document.body` to escape drawer stacking contexts), and **Download JSON**.
  - Synced clickable beat transcript highlighting the active beat.
- **UI integration (`SelectionPopover.tsx`, `ExplanationDrawer.tsx`, `usePassageCompanion.ts`, `ShortcutsModal.tsx`, `App.tsx`, `TextReader.tsx`, `PdfReader.tsx`, `EpubReader.tsx`)**:
  - Added **Video** button (`W` shortcut) to `SelectionPopover` and `W` to `ShortcutsModal`.
  - Extended `ExplanationDrawer` tabs to `Text | Visual | Q&A | Video` (dot when ready, pulse dot while generating) and extended hash tab parsing in `App.tsx` to include `'video'`.
  - Added non-blocking `1200ms` polling while `queued | planning`, Cancel/Retry/Regenerate controls, and a subtle floating background job pill when the drawer is closed.

### Fixed
- Portaled the expanded video player lightbox to `document.body` so reader `<article>` text never overlaps it inside the drawer's `<motion.aside>` transform stacking context.

## [0.2.0] - 2026-12-28

Wave 2 adds whole-book & notes FTS5 search (`Ctrl+K` / `⌘K`), portable `.zip` study-pack export, and on-demand scanned PDF OCR powered by `gemini-3.5-flash-lite` — with zero new heavyweight dependencies.

### Added
- **SQLite FTS5 schema & sync (`server/db.ts`, `shared/types.ts`)**:
  - Bumped `SCHEMA_VERSION` to `3` (`PRAGMA user_version = 3`).
  - Added `document_pages` (`source`: `'text' | 'pdf' | 'epub' | 'ocr'`) and FTS5 virtual table `search_index` (`tokenize='porter unicode61'`).
  - Kept `search_index` synced across document upload, rename, delete, highlight/explanation/Q&A insert & delete, and OCR saves.
  - Added `buildSafeFtsQuery()` (neutralizing FTS5 operators like `C++`, `foo-bar`, unmatched quotes, and reserved words `OR`/`AND`/`NOT`/`NEAR`) and `parseSnippetParts()` for safe structured snippet rendering.
- **Extraction, backfill & Search API (`server/search.ts`, `server/pdf.ts`, `server/epub.ts`, `server/documents.ts`, `server.ts`)**:
  - Extracts plain text on upload for all 4 formats (TXT, MD split by heading section matching TOC numbering, PDF per-page, EPUB per spine chapter).
  - Added idempotent startup `backfillSearchIndex()` (non-blocking, safely skips missing/corrupt files).
  - Added `GET /api/search?q=<query>&documentId=<optionalUuid>&limit=20` ranked via `bm25(search_index)` with safe structured `snippetParts` (no HTML injection).
- **Portable `.zip` Study Pack export (`server/export.ts`, `server/documents.ts`, `src/components/ExportMenu.tsx`)**:
  - Extended `formatStudyPackMarkdown` with optional `assetPathMap` rewriting `/api/assets/<id>` to relative `./assets/<id>.<ext>` paths.
  - Added `GET /api/documents/:id/export.zip` via existing `@zip.js/zip.js` bundling `notes.md` and referenced image assets offline.
  - Added compact `ExportMenu` dropdown in TXT/MD, PDF, and EPUB headers offering **Markdown (.md)** and **Portable ZIP (.zip)**.
- **On-demand scanned PDF OCR (`server/ocr.ts`, `src/components/PdfReader.tsx`)**:
  - Added `GET` / `POST /api/documents/:id/pages/:page/ocr` with Zod validation, Base64 decoding, `4 MB` cap, PNG/JPEG magic-byte checks, rate limiting, SQLite cache check, and `gemini-3.5-flash-lite` verbatim transcription indexed straight into FTS5.
  - Added **OCR this page** / **Show OCR text** banner controls and a selectable **OCR Text** pane in `PdfReader.tsx` supporting highlights, Explain, Visualize, and Q&A.
- **Global Command Palette (`src/components/SearchPalette.tsx`, `src/App.tsx`, `src/components/ShortcutsModal.tsx`, `src/components/LibraryView.tsx`)**:
  - Added `Ctrl+K` / `⌘K` search palette (also forwarded from `EpubReader` chapter iframes) with **This book** / **All books** scope toggle, `180ms` debounce, keyboard navigation (`↑`/`↓`/`Enter`/`Esc`), and safe `<mark>` highlighting.
  - Extended hash deep-linking to `#doc=<uuid>&section=<n>&highlight=<uuid>` and added `Ctrl+K` / `⌘K` to `ShortcutsModal`.

## [0.1.1] - 2026-12-28

Wave 1 hardening, reading continuity, stability fixes, and Library discoverability polish.

### Added
- **Schema versioning (`server/db.ts`)**: `PRAGMA user_version` tracking (`SCHEMA_VERSION = 2`) with idempotent column migrations (`needs_ocr`, `progress_percent`) and `getSchemaVersion()`.
- **Localhost security & JSON error handling (`server/middleware.ts`, `server.ts`)**:
  - `Origin` / `Sec-Fetch-Site: cross-site` CSRF guard for mutating `/api/*` requests (`POST`, `PATCH`, `PUT`, `DELETE`), with `ALLOWED_ORIGINS` allowlist support and full compatibility for no-`Origin` CLI/curl clients.
  - Baseline security headers (`X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`).
  - `/api` Express error-handling middleware returning JSON `400` on malformed JSON `SyntaxError`, `413` on oversized bodies, and `500` otherwise (zero HTML leak).
- **Document metadata editing (`server/documents.ts`, `src/components/LibraryView.tsx`)**: Zod-validated `PATCH /api/documents/:id` (`{ title?, author? }`) with inline rename/edit forms on Continue Reading and shelf cards.
- **Library filtering & sorting (`src/components/LibraryView.tsx`)**: Filter chips (`All`, `In progress`, `Unread`, `PDF`, `EPUB`, `TXT / MD`, `With notes`) and sort selector (`Recent`, `Title`, `Most notes`).
- **Keyboard shortcuts modal (`src/components/ShortcutsModal.tsx`)**: Lightweight `?` help dialog accessible from the Library and every reader (`E`, `V`, `Esc`, `←/→`, `?`).
- **Reader `ErrorBoundary` (`src/components/ErrorBoundary.tsx`)**: Wraps readers in `App.tsx` with a calm recovery card (`Back to library` / `Reload`).
- **Instant local explanation cache (`src/hooks/usePassageCompanion.ts`)**: `findCachedExplanation` serves previously fetched `level` and `style` variants immediately (`0ms`) without extra `/api/explain/*` calls.

### Fixed
- **`last_opened_at` freshness (`server/db.ts`, `server/documents.ts`)**: `GET /api/documents/:id` now calls `db.touchDocumentOpened(id)` (opt-out with `?touch=0`) so opening any book immediately updates **Continue Reading**.
- **Mid-read TOC reset (`src/App.tsx`, `src/components/TextReader.tsx`, `src/components/PdfReader.tsx`)**: `handleProgressChange` updates the `documents` list entry in place instead of replacing `activeDoc`, and reader sidebar/TOC state resets only when `doc.id` changes.
- **TXT/MD scroll progress (`shared/types.ts`, `server/db.ts`, `src/components/TextReader.tsx`, `src/lib/book-cover.ts`)**: Debounced scroll progress persistence (`progress_percent` `REAL` `0..1`, flushed on leaving reader) with real percentage completion bars in **Continue Reading** and shelf cards.
- **EPUB observer & listener cleanup (`src/components/EpubReader.tsx`)**: Listens for `unload`, prunes detached chapter iframes/observers via `frameElement.isConnected === false`, and removes `foliate-view` and chapter DOM listeners on unmount.
- **Interactive click passthrough (`src/components/TextReader.tsx`, `src/components/EpubReader.tsx`)**: Highlight click handlers skip clicks inside interactive elements (`a`, `button`, `input`, `summary`, `select`, `textarea`, `[role="button"]`).

## [0.1.0] - 2026-12-28

First Phase 1 open-source release covering milestones **M0** through **M4.5**.

### Added
- **Local-first foundation (M0–M1)**: Express + Vite + React 19 + TypeScript strict-mode workspace backed by built-in `node:sqlite` (`>= 22.13.0`) and atomic UUID-locked storage inside `DATA_DIR` (`./data`).
- **Multi-format library & uploads**: `.txt`, `.md`/`.markdown`, `.pdf`, and `.epub` imports (25 MB cap, SHA-256 deduplication, full-window drag-and-drop, inline delete confirmation).
- **Grounded AI companion (M2)**:
  - Server-sent events (SSE) text explanations at `Simple`, `Standard`, and `Technical` depth with SHA-256 caching and Stop/Retry controls.
  - Passage-anchored follow-up Q&A persisted in SQLite with clean rollback on abort or failure.
  - Two-step visual planner and image asset pipeline (`Diagram`, `Metaphor`, `Illustration`) with lightbox zoom, download, regenerate, and calm Free Tier `429` guidance.
  - Non-mutating persistent yellow highlight overlays and deliberate `SelectionPopover` (`E`, `V`, `Esc`).
- **PDF reader (M3)**: `pdfjs-dist` v6 rendering with high-DPI canvas, selectable `.textLayer`, outline/TOC sidebar, custom single-line zoom menu (`Fit width`, `75%–200%`), HTTP `Range` (`206`) streaming, and automatic scanned-PDF `needsOcr` detection.
- **EPUB reader & export (M4)**: `foliate-js` EPUB reader with server-side `@zip.js/zip.js` validation (magic bytes, zip-bomb caps, `mimetype` check, path-traversal guard, EPUB 3 `nav` / EPUB 2 `ncx` TOC), iframe coordinate translation, shared `usePassageCompanion` hook, `React.lazy` reader code-splitting, and Markdown study-pack export (`GET /api/documents/:id/export.md`).
- **Production UI/UX overhaul (M4.5)**:
  - Offline-bundled `@fontsource-variable` typography (**Newsreader** normal + italic, **Plus Jakarta Sans**, **JetBrains Mono**).
  - Light (Paper), Sepia, and Dark (Obsidian Reading Room) themes with subtle pure-CSS rag-paper grain on light/sepia only.
  - Redesigned reading desk `LibraryView` with **Continue Reading** hero card, deterministic typographic book covers, **Recent Highlights** strip (`GET /api/highlights/recent` + `highlightCount` on documents), client-side search, and **System Status** popover.
  - Deep linking (`#doc=<uuid>&highlight=<uuid>`) opening cached highlights immediately with zero extra AI calls.
  - Tabbed card-deck `ExplanationDrawer` (`Text | Visual | Q&A`) with Motion `layoutId` indicator and spring-animated mobile bottom sheet.
  - Razor-thin top reading-progress hairline across TXT/MD, PDF, and EPUB.
  - `ResizeObserver`-locked EPUB highlights and crisp single-line PDF `Fit width` zoom menu.
- **Open-source release hygiene**: Screenshots gallery in `README.md`, updated `.env.example`, `LICENSE` (MIT), `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, GitHub Actions CI, and issue/PR templates.
