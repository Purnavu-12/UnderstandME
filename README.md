# UnderstandME

A strictly local-first interactive book and document reader with grounded, on-demand AI explanations.

![UnderstandME reading desk with Continue Reading hero card, typographic book covers, Recent Highlights strip, and shelf grid](docs/screenshots/web-library.png)

---

## Web & Mobile Gallery

### Desktop Reading Views

![EPUB reader in Light mode showing Reading Desk theme, locked yellow highlight on "overshoot and oscillation", and Passage Companion drawer](docs/screenshots/web-reader-light.png)
*EPUB reader (`foliate-js`) in Paper Light mode with live-streamed explanation, tabbed Passage Companion (`Text | Visual | Q&A`), and `ResizeObserver`-locked highlight overlay.*

![EPUB reader in Dark mode showing Obsidian Reading Room palette across header, iframe chapter, and companion drawer](docs/screenshots/web-reader-dark.png)
*Obsidian Reading Room dark mode synchronized across chrome, chapter iframe, and Passage Companion drawer with persisted Q&A count badge.*

![PDF reader showing Fit width zoom menu with single-line label and single chevron](docs/screenshots/web-pdf-reader.png)
*PDF reader (`pdfjs-dist` v6) with crisp single-line `Fit width` zoom menu, selectable `.textLayer`, and top reading-progress hairline.*

### Mobile (`390px` Viewport)

<table>
  <tr>
    <td align="center">
      <img src="docs/screenshots/mobile-library.png" alt="Mobile library reading desk at 390px width with responsive Continue Reading card and stacked search bar" width="280" /><br />
      <sub><b>Mobile Library</b> — responsive card desk &amp; search</sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/mobile-reader-sheet.png" alt="Mobile EPUB reader with rounded bottom sheet Passage Companion displaying cached explanation and Q&A badge" width="280" /><br />
      <sub><b>Mobile Bottom Sheet</b> — cached Passage Companion</sub>
    </td>
  </tr>
</table>

---

## Features (Phase 1)

- **Multi-format local library**: Import `.txt`, `.md`/`.markdown`, `.pdf`, and `.epub` files (25 MB cap, SHA-256 deduplication, full-window drag-and-drop).
- **PDF reader (`pdfjs-dist` v6)**: High-DPI canvas rendering, selectable `.textLayer`, outline/TOC sidebar, custom single-line zoom menu (`Fit width`, `75%–200%`), HTTP `Range` (`206`) streaming, and automatic scanned-PDF `needsOcr` detection.
- **EPUB reader (`foliate-js`)**: Server-side ZIP/EPUB validation (magic bytes, zip-bomb entry/size caps, `mimetype` check, `container.xml` path-traversal guard, EPUB 3 `nav` & EPUB 2 `ncx` TOC), iframe coordinate translation, and `ResizeObserver`-locked persistent highlights.
- **Deliberate SelectionPopover**: Selecting text opens a crisp dark toolbar with keyboard shortcuts (`E` Explain, `V` Visualize, `Esc` Dismiss) — zero background AI calls.
- **Tabbed Passage Companion (`Text | Visual | Q&A`)**: Resizable desktop docked drawer and spring-animated mobile bottom sheet (`max-h-[85dvh]`), structured so Phase 2 adds a `Video` tab cleanly.
  - **Text**: Grounded SSE streaming explanations at `Simple`, `Standard`, or `Technical` depth with Stop/Retry.
  - **Visual**: Two-step visual planner + image asset pipeline (`Diagram`, `Metaphor`, `Illustration`), lightbox zoom, download, regenerate, and calm Free Tier `429` setup guidance.
  - **Q&A**: Passage-anchored follow-up conversation persisted in SQLite with rollback on error/abort.
- **Offline-safe typography & themes**: Bundled `@fontsource-variable` webfonts (**Newsreader** normal + italic, **Plus Jakarta Sans**, **JetBrains Mono**) with zero Google Fonts CDN calls; synced **Light (Paper)**, **Sepia**, and **Dark (Obsidian)** palettes with subtle pure-CSS paper grain on light/sepia only.
- **Reading continuity & export**: Top `2px` reading-progress hairline across all formats, deterministic typographic book covers, **Recent Highlights** deep links (`#doc=<uuid>&highlight=<uuid>` opening straight from cache), SHA-256 response caching, inline delete confirmation, and Markdown study-pack export (`GET /api/documents/:id/export.md`).

---

## Quick Start

### Prerequisites
- **Node.js `>= 22.13.0`** (required for built-in `node:sqlite`)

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
   > **Free Tier note**: Reading, library management, **Text explanations**, and **Q&A follow-ups** work with a Free Tier Gemini API key (`gemini-3.5-flash-lite`). **Visual/image generation** (`gemini-3.1-flash-lite-image`) requires a billing-enabled Gemini API key; on Free Tier the Visual tab displays a calm setup notice instead of failing the rest of the reader.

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
| `GEMINI_API_KEY` | *(required for AI)* | Gemini API key used server-side for Text, Q&A, and Visual pipelines. |
| `HOST` | `127.0.0.1` | Bind address for the Express server (localhost-only by default). |
| `PORT` | `3000` | HTTP port for the server. |
| `DATA_DIR` | `./data` | Local directory holding `understandme.sqlite`, `uploads/`, and generated `assets/`. |
| `TRUST_PROXY` | `false` | Express `trust proxy` setting (`false`, `true`, hop count, or CIDR) for reverse-proxy setups. |
| `EXPLAIN_TEXT_RATE_LIMIT` | `60` | Per-minute rate limit for `/api/explain/text` and `/api/explain/text/followup`. |
| `EXPLAIN_IMAGE_RATE_LIMIT` | `20` | Per-minute rate limit for `/api/explain/image`. |

---

## Architecture Overview

```text
UnderstandME/
├── shared/          # Shared TypeScript contracts & validation constants
│   └── types.ts
├── server/          # Express API, built-in node:sqlite DB, local file storage, AI pipelines
│   ├── ai.ts        # Model allowlist (assertAllowedModel) & request sanitizer (stripHttpOptions)
│   ├── db.ts        # SQLite schema, migrations, document/highlight/explanation queries
│   ├── documents.ts # Upload, listing, Range streaming, progress PATCH, delete, export.md
│   ├── epub.ts      # @zip.js/zip.js EPUB validation, metadata & nav/ncx TOC parser
│   ├── explain.ts   # Grounded SSE text/Q&A, 2-step image pipeline, caching, assets, recent highlights
│   ├── export.ts    # Pure Markdown study-pack formatter
│   ├── pdf.ts       # PDF metadata, outline & scanned needsOcr inspection
│   ├── security.ts  # Magic-byte checks, zip-bomb caps, UUID validation, upload errors
│   └── storage.ts   # Atomic writes & UUID-locked path traversal guard inside DATA_DIR
├── src/             # React 19 + Tailwind v4 + Motion frontend (Vite)
│   ├── components/  # LibraryView, TextReader, PdfReader, EpubReader, ExplanationDrawer, SelectionPopover, BookCover, ReadingProgressHairline
│   ├── hooks/       # usePassageCompanion (shared highlight/stream/Q&A/deep-link state)
│   ├── lib/         # Highlight overlay, selection locator, SSE parser, heading IDs, PDF worker, cover hash
│   ├── App.tsx      # Hash routing (#doc=<uuid>&highlight=<uuid>), theme sync, lazy reader splitting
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
| `POST /api/documents/upload` | Validate, deduplicate (SHA-256), and store `.txt`, `.md`, `.pdf`, or `.epub`. |
| `GET /api/documents/:id` | Document metadata and TOC. |
| `GET /api/documents/:id/file` | Stream document file with `Range` (`206`) support for PDF/EPUB. |
| `PATCH /api/documents/:id/progress` | Persist reading progress (section/page/chapter, clamped safely). |
| `GET /api/documents/:id/highlights` | Highlights, cached explanations, and Q&A history for a document. |
| `GET /api/documents/:id/export.md` | Download Markdown study pack with highlights, explanations, and Q&A. |
| `DELETE /api/documents/:id` | Cascade-delete document, highlights, cached assets, and stored file. |
| `GET /api/highlights/recent?limit=6` | Recent study highlights across the library (`limit` clamped `1..20`). |
| `DELETE /api/highlights/:id` | Delete a highlight and clean up any generated image assets. |
| `POST /api/explain/text` | Grounded SSE text explanation (`simple`, `standard`, `technical`) with SHA-256 cache. |
| `POST /api/explain/text/followup` | Grounded SSE follow-up Q&A anchored to a highlight. |
| `POST /api/explain/image` | 2-step visual planner + image asset generation with cache & `regenerate`. |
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

- **Localhost-only by default**: Server binds to `127.0.0.1:3000`.
- **Private local storage**: Documents, SQLite database (`understandme.sqlite`), and generated visual assets remain strictly inside `DATA_DIR` (`./data`). No accounts, telemetry, or cloud sync.
- **Zero background AI calls**: AI requests fire only when you explicitly click **Explain**, **Visualize**, **Both**, or send a **Q&A** message.
- **Hardened uploads & serving**: Magic-byte validation, 25 MB upload cap, EPUB zip-bomb limits (`5000` entries / `100 MB` uncompressed), `container.xml` traversal checks, UUID-only file lookups (`StorageError` on traversal), and `X-Content-Type-Options: nosniff` on served files/assets.
- **Model & payload safety**: Server enforces a Gemini model allowlist (`assertAllowedModel`) and strips sensitive nested keys (`stripHttpOptions`, `cachedContent`, etc.) from request bodies.

See [SECURITY.md](SECURITY.md) for reporting vulnerabilities and threat-model details.

---

## Roadmap (Phase 2)

- **Dual-track passage video explanations**: Track A programmatic animated explainers + Track B generative clips inside a new `Video` tab in `ExplanationDrawer`.
- **Async job queue** for longer background media generation.
- **OCR pipeline** for scanned/image-only PDFs flagged with `needsOcr`.
- **Full-text search (SQLite FTS5)** across all documents and margin notes.
- **Active recall**: Flashcards and passage-grounded quizzes generated from saved highlights.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

Released under the [MIT License](LICENSE).
