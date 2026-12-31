# UnderstandME

A strictly local-first interactive book and document reader with grounded, on-demand AI explanations, whole-book FTS5 search, and animated SVG video storyboards.

---

## Product Film (`v0.3.0`)

[![Watch the UnderstandME v0.3.0 product promo video](docs/media/understandme-promo-poster.jpg)](docs/media/understandme-promo.mp4)

> **42-second launch reel (1080p · H.264 + AAC)**: [Watch `docs/media/understandme-promo.mp4`](docs/media/understandme-promo.mp4) — Reading Desk → deliberate `Video (W)` selection → 4-beat animated SVG storyboard (`flow`, `timeline`, `curve`, `comparison`) & expanded lightbox → `Ctrl+K` FTS5 search & grounded Q&A → Paper / Sepia / Obsidian themes & mobile bottom sheet.

---

## Highlights (Wave 1 → Wave 3 · `v0.3.0`)

- **Wave 1 (`v0.1.1`) — Hardening & Reading Continuity**: SQLite `PRAGMA user_version` migrations, `Origin` / `Sec-Fetch-Site` CSRF guard + security headers, JSON `/api` error handling, inline title/author editing (`PATCH /api/documents/:id`), library filter chips & sort, TXT/MD scroll-progress persistence, reader `ErrorBoundary`, instant local explanation cache reuse, and `?` keyboard shortcuts modal.
- **Wave 2 (`v0.2.0`) — FTS5 Search, Portable `.zip` Export & Scanned PDF OCR**:
  - **FTS5 Search (`Ctrl+K` / `⌘K`)**: Built-in `node:sqlite` `fts5` (`porter unicode61`) across book text, highlights, explanations, video storyboards, and Q&A turns with `This book` / `All books` scope, safe snippet highlighting, and direct deep-linking (`#doc=<uuid>&section=<n>&highlight=<uuid>&tab=qa|video`).
  - **Portable `.zip` Study Pack**: Offline ZIP export (`GET /api/documents/:id/export.zip`) bundling `notes.md` and referenced image assets rewritten to relative `./assets/<id>.<ext>` paths alongside classic `.md` export.
  - **On-Demand Scanned PDF OCR**: Per-page transcription cached in SQLite + FTS5 via Free Tier `gemini-3.5-flash-lite` (`GET`/`POST /api/documents/:id/pages/:page/ocr`) with a selectable **OCR Text** pane wired to highlights, Explain, Visualize, Video, and Q&A.
- **Wave 3 (`v0.3.0`) — Async `video_jobs` & Track A Animated Video Explainer**:
  - **Async Job State Machine (`video_jobs`)**: Non-blocking `queued → planning → completed | failed | cancelled` lifecycle (`POST /api/explain/video`, `GET`/`DELETE /api/explain/video/:jobId`, `GET /api/documents/:id/video-jobs`) with SHA-256 caching, duplicate in-flight idempotency, cancellation, and startup interrupted-job recovery.
  - **Track A SVG Storyboard Player**: Structured 3–6 beat animated explainers (`flow`, `cycle`, `comparison`, `timeline`, `curve`) powered by `gemini-3.5-flash-lite` — featuring Play/Pause, proportional scrubber, `1x / 1.25x / 1.5x` speed, optional `window.speechSynthesis` voiceover, portaled expanded lightbox, synced clickable transcript, JSON export, background job pill, and `W` shortcut.

---

## Gallery (4 Desktop · 2 Mobile)

### Desktop

![UnderstandME reading desk with Continue Reading hero card, typographic book covers, Recent Highlights with Video and Text badges, Ctrl+K Search, and shelf filters](docs/screenshots/web-library.png)
*Reading Desk — Continue Reading hero card, deterministic typographic covers, filter chips, `Ctrl+K` global search, and Recent Highlights showing saved Text and Video badges.*

![EPUB reader in Paper Light mode with locked yellow highlight on "overshoot and oscillation" and the Video tab playing a structured SVG curve storyboard](docs/screenshots/web-video-explainer.png)
*Track A Video Explainer — live animated SVG `curve` beat inside the `Video` tab (`CACHED` badge, proportional scrubber, `Play/Pause`, `1x | 1.25x | 1.5x`, browser `speechSynthesis` voiceover, JSON export, and synced transcript).*

![Expanded Video Explainer lightbox displaying the full-width Overshoot & Oscillation curve diagram and two-column synced beat transcript](docs/screenshots/web-video-lightbox.png)
*Expanded Lightbox — portaled full-width stage rendering all four storyboard beats (`flow`, `timeline`, `curve`, `comparison`) cleanly above the dimmed reader.*

![EPUB reader in Obsidian Dark mode synchronized across header, chapter iframe, and four-tab Passage Companion drawer](docs/screenshots/web-reader-dark.png)
*Obsidian Dark Mode — synchronized palette across chrome, chapter iframe, and the four-tab Passage Companion (`Text | Visual | Q&A | Video`) with cached note indicators.*

### Mobile (`390px` Viewport)

<table>
  <tr>
    <td align="center">
      <img src="docs/screenshots/mobile-library.png" alt="Mobile library reading desk at 390px width with responsive Continue Reading card and stacked search bar" width="280" /><br />
      <sub><b>Mobile Library</b> — responsive card desk &amp; search</sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/mobile-video-sheet.png" alt="Mobile EPUB reader with rounded bottom sheet displaying the cached Video explainer tab and curve SVG storyboard" width="280" /><br />
      <sub><b>Mobile Video Sheet</b> — cached SVG storyboard player</sub>
    </td>
  </tr>
</table>

---

## Features

- **Multi-format local library**: Import `.txt`, `.md`/`.markdown`, `.pdf`, and `.epub` files (25 MB cap, SHA-256 deduplication, full-window drag-and-drop, inline rename/author editing, filter chips & sort).
- **PDF reader (`pdfjs-dist` v6) & on-demand OCR**: High-DPI canvas rendering, selectable `.textLayer`, outline/TOC sidebar, custom single-line zoom menu (`Fit width`, `75%–200%`), HTTP `Range` (`206`) streaming, automatic scanned-PDF `needsOcr` detection, and cached per-page OCR via `gemini-3.5-flash-lite` indexed directly into search.
- **EPUB reader (`foliate-js`)**: Server-side ZIP/EPUB validation (magic bytes, zip-bomb entry/size caps, `mimetype` check, `container.xml` path-traversal guard, EPUB 3 `nav` & EPUB 2 `ncx` TOC), iframe coordinate translation, and `ResizeObserver`-locked persistent highlights.
- **Deliberate SelectionPopover**: Selecting text opens a crisp dark toolbar with keyboard shortcuts (`E` Explain, `V` Visualize, `W` Video, `Esc` Dismiss) — zero background AI calls.
- **Tabbed Passage Companion (`Text | Visual | Q&A | Video`)**: Resizable desktop docked drawer and spring-animated mobile bottom sheet (`max-h-[85dvh]`):
  - **Text**: Grounded SSE streaming explanations at `Simple`, `Standard`, or `Technical` depth with Stop/Retry.
  - **Visual**: Two-step visual planner + image asset pipeline (`Diagram`, `Metaphor`, `Illustration`), lightbox zoom, download, regenerate, and calm Free Tier `429` setup guidance.
  - **Q&A**: Passage-anchored follow-up conversation persisted in SQLite with rollback on error/abort.
  - **Video (Track A Animated Explainer)**: Async `video_jobs` state machine (`queued → planning → completed | failed | cancelled`) producing structured 3–6 beat storyboards across five animated SVG templates (`flow`, `cycle`, `comparison`, `timeline`, `curve`) using `gemini-3.5-flash-lite` — complete with proportional scrubber, `1x / 1.25x / 1.5x` speed, optional `window.speechSynthesis` voiceover, portaled expanded lightbox, background job pill, and JSON export.
- **Whole-book & notes FTS5 search (`Ctrl+K` / `⌘K`)**: Local SQLite `fts5` (`porter unicode61`) across document text, highlights, explanations, video storyboards, and Q&A turns with `This book` / `All books` scope toggle, safe structured snippet highlighting, and direct deep links (`#doc=<uuid>&section=<n>&highlight=<uuid>&tab=qa|video`).
- **Offline-safe typography & themes**: Bundled `@fontsource-variable` webfonts (**Newsreader** normal + italic, **Plus Jakarta Sans**, **JetBrains Mono**) with zero Google Fonts CDN calls; synced **Light (Paper)**, **Sepia**, and **Dark (Obsidian)** palettes with subtle pure-CSS paper grain on light/sepia only.
- **Reading continuity & portable export**: Top `2px` reading-progress hairline across all formats, deterministic typographic book covers, **Recent Highlights** strip (`Sparkles` / `Image` / `Film` icons), SHA-256 response caching, **Markdown (`.md`)** and offline **Portable ZIP (`.zip`)** study-pack export bundling referenced image assets.

---

## Quick Start

### Prerequisites
- **Node.js `>= 22.13.0`** (required for built-in `node:sqlite` with `fts5`)

### Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Create `.env.local` from `.env.example`**:
   ```bash
   # macOS / Linux / Git Bash
   cp .env.example .env.local
   ```
   ```powershell
   # Windows PowerShell
   Copy-Item .env.example .env.local
   ```

3. **Set your Gemini API key** inside `.env.local`:
   ```env
   GEMINI_API_KEY="your-gemini-api-key"
   ```
   > **Free Tier note**: Reading, library management, FTS5 search, **Text explanations**, **Q&A follow-ups**, **PDF OCR**, and **Track A Animated Video explainers** all work on a Free Tier Gemini API key (`gemini-3.5-flash-lite`). **Raster image generation** (`gemini-3.1-flash-lite-image`) requires a billing-enabled Gemini API key; on Free Tier the Visual tab shows a calm setup notice while everything else works normally.

4. **Start the app**:
   - **Development** (Express + Vite middleware on `http://127.0.0.1:3000`):
     ```bash
     npm run dev
     ```
   - **Production build & start**:
     ```bash
     npm run build
     npm start
     ```

---

## Configuration

All environment variables are loaded from `.env.local` (and `.env` as fallback) without committing secrets:

| Variable | Default | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | *(required for AI)* | Gemini API key used server-side for Text, Q&A, OCR, Video storyboards, and Visual pipelines. |
| `HOST` | `127.0.0.1` | Bind address for the Express server (localhost-only by default). |
| `PORT` | `3000` | HTTP port for the server. |
| `DATA_DIR` | `./data` | Local directory holding `understandme.sqlite`, `uploads/`, and generated `assets/`. |
| `ALLOWED_ORIGINS` | *(same-origin)* | Optional comma-separated Origin allowlist for the CSRF guard on mutating `/api/*` routes. |
| `TRUST_PROXY` | `false` | Express `trust proxy` setting (`false`, `true`, hop count, or CIDR) for reverse-proxy setups. |
| `EXPLAIN_TEXT_RATE_LIMIT` | `60` | Per-minute rate limit for text explanations, Q&A, OCR, and video storyboard generation. |
| `EXPLAIN_IMAGE_RATE_LIMIT` | `20` | Per-minute rate limit for `/api/explain/image`. |

---

## Architecture Overview

```text
UnderstandME/
├── shared/          # Shared TypeScript contracts & validation constants
│   └── types.ts
├── server/          # Express API, built-in node:sqlite (FTS5), local file storage, AI pipelines
│   ├── ai.ts        # Model allowlist (assertAllowedModel) & request sanitizer (stripHttpOptions)
│   ├── db.ts        # SQLite schema v4, FTS5 sync, video_jobs helpers & startup recovery
│   ├── documents.ts # Upload, listing, metadata PATCH, Range streaming, progress, export.md / export.zip
│   ├── epub.ts      # @zip.js/zip.js EPUB validation, metadata & nav/ncx TOC parser
│   ├── explain.ts   # Grounded SSE text/Q&A, 2-step image pipeline, caching, assets, recent highlights
│   ├── export.ts    # Markdown & portable ZIP study-pack builder
│   ├── middleware.ts# CSRF origin guard, security headers, JSON /api error handler
│   ├── ocr.ts       # On-demand scanned PDF page OCR cached in document_pages + FTS5
│   ├── pdf.ts       # PDF metadata, outline & scanned needsOcr inspection
│   ├── search.ts    # Text extraction, idempotent startup backfill, GET /api/search
│   ├── security.ts  # Magic-byte checks, zip-bomb caps, UUID validation, upload errors
│   ├── storage.ts   # Atomic writes & UUID-locked path traversal guard inside DATA_DIR
│   └── video.ts     # Async video_jobs state machine, Zod storyboard planner & curve clamping
├── src/             # React 19 + Tailwind v4 + Motion frontend (Vite)
│   ├── components/  # LibraryView, TextReader, PdfReader, EpubReader, ExplanationDrawer, VideoExplainerPlayer, SearchPalette, ExportMenu, SelectionPopover, ShortcutsModal, ErrorBoundary, BookCover, ReadingProgressHairline
│   ├── hooks/       # usePassageCompanion (highlights, SSE streams, Q&A, video polling, deep links)
│   ├── lib/         # Highlight overlay, selection locator, SSE parser, heading IDs, PDF worker, cover hash
│   ├── App.tsx      # Hash routing (#doc=<uuid>&section=<n>&highlight=<uuid>&tab=...), theme sync, lazy readers
│   ├── index.css    # Tailwind v4 @theme tokens (Light / Sepia / Dark), grain, typography rules
│   └── main.tsx     # Offline @fontsource-variable font imports
├── tests/fixtures/  # Minimal pure-TS PDF and EPUB generators for Vitest
└── server.ts        # Server entrypoint (bundled to dist/server.cjs for production)
```

### Key API Routes

| Method & Route | Purpose |
| --- | --- |
| `GET /api/health` | Runtime status (`aiConfigured`, `dbReady`, `storageReady`, `nodeVersion`, `models`). |
| `GET /api/documents` | List all documents with `highlightCount` ordered by recency. |
| `POST /api/documents/upload` | Validate, deduplicate (SHA-256), index text, and store `.txt`, `.md`, `.pdf`, or `.epub`. |
| `GET /api/documents/:id` | Document metadata and TOC (updates `lastOpenedAt` unless `?touch=0`). |
| `PATCH /api/documents/:id` | Rename document or update author metadata (updates FTS5 index). |
| `GET /api/documents/:id/file` | Stream document file with `Range` (`206`) support for PDF/EPUB. |
| `PATCH /api/documents/:id/progress` | Persist reading progress (section/page/chapter and `progressPercent`). |
| `GET /api/documents/:id/highlights` | Highlights, cached explanations, and Q&A history for a document. |
| `GET /api/documents/:id/video-jobs` | List Track A video explainer jobs for a document. |
| `GET /api/documents/:id/export.md` | Download Markdown study pack with highlights, explanations, and Q&A. |
| `GET /api/documents/:id/export.zip` | Download portable offline ZIP study pack (`notes.md` + bundled image assets). |
| `GET / POST /api/documents/:id/pages/:page/ocr` | Fetch cached OCR text or transcribe a scanned PDF page into SQLite + FTS5. |
| `DELETE /api/documents/:id` | Cascade-delete document, highlights, video jobs, FTS5 rows, cached assets, and stored file. |
| `GET /api/search?q=&documentId=&limit=` | Ranked SQLite FTS5 search with safe structured `snippetParts`. |
| `GET /api/highlights/recent?limit=6` | Recent study highlights across the library (`hasText`, `hasImage`, `hasVideo`). |
| `DELETE /api/highlights/:id` | Delete a highlight and clean up associated assets and FTS5 entries. |
| `POST /api/explain/text` | Grounded SSE text explanation (`simple`, `standard`, `technical`) with SHA-256 cache. |
| `POST /api/explain/text/followup` | Grounded SSE follow-up Q&A anchored to a highlight. |
| `POST /api/explain/image` | 2-step visual planner + image asset generation with cache & `regenerate`. |
| `POST /api/explain/video` | Queue or return cached/in-flight Track A animated SVG storyboard job. |
| `GET / DELETE /api/explain/video/:jobId` | Poll job status/storyboard or cancel an active job cleanly. |
| `GET /api/assets/:id` | Serve locally cached generated image assets with `X-Content-Type-Options: nosniff`. |

---

## Scripts

- `npm run dev` — Start Express + Vite dev server on `http://127.0.0.1:3000`
- `npm run lint` — Run strict TypeScript typecheck (`tsc --noEmit`)
- `npm test` — Run Vitest unit & integration test suite (`vitest run`)
- `npm run build` — Build frontend assets and bundle `dist/server.cjs`
- `npm start` — Run built production server (`node dist/server.cjs`)
- `npm run clean` — Cross-platform removal of `dist/`

---

## Security & Privacy

- **Localhost-only by default**: Server binds to `127.0.0.1:3000` with `Origin` / `Sec-Fetch-Site` CSRF protection and baseline security headers.
- **Private local storage**: Documents, SQLite database (`understandme.sqlite`), video storyboards, and generated visual assets remain strictly inside `DATA_DIR` (`./data`). No accounts, telemetry, or cloud sync.
- **Zero background AI calls**: AI requests fire only when you explicitly trigger **Explain**, **Visualize**, **Both**, **Video**, **OCR**, or a **Q&A** message.
- **Hardened uploads & serving**: Magic-byte validation, 25 MB upload cap, EPUB zip-bomb limits (`5000` entries / `100 MB` uncompressed), `container.xml` traversal checks, UUID-only file lookups (`StorageError` on traversal), and `X-Content-Type-Options: nosniff`.
- **Model & payload safety**: Server enforces a Gemini model allowlist (`assertAllowedModel`) and strips sensitive nested keys (`stripHttpOptions`, `cachedContent`, etc.) from request bodies.

See [SECURITY.md](SECURITY.md) for reporting vulnerabilities and threat-model details.

---

## Roadmap

- **Completed**:
  - **v0.1.0 (M0–M4.5)**: Multi-format local library, PDF & EPUB readers, grounded Text/Visual/Q&A companion, reading desk UI, Markdown export.
  - **v0.1.1**: Schema versioning, CSRF guard, metadata editing, TXT/MD scroll continuity, shortcuts modal, ErrorBoundary.
  - **v0.2.0**: SQLite FTS5 global search (`Ctrl+K`), portable `.zip` study pack, on-demand scanned PDF OCR.
  - **v0.3.0 (M5)**: Async `video_jobs` state machine + Track A Programmatic Animated SVG Explainer with voiceover & lightbox.
- **Next**:
  - **Track B cinematic clips (M6)**: Optional Veo generative video track behind the existing `video_jobs` state machine.
  - **Active recall**: Flashcards and passage-grounded quizzes generated from saved highlights.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

Released under the [MIT License](LICENSE).
