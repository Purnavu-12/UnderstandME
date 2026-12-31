# UnderstandME

UnderstandME is a local book and document reader with on-demand AI explanations. You upload your own files, read them in your browser, highlight any confusing passage, and ask for a text explanation, a diagram, follow-up answers, or a short animated explainer. Everything stays on your computer except the passage you explicitly send to Gemini.

[![Watch the 42-second UnderstandME demo video](docs/media/understandme-promo-poster.jpg)](docs/media/understandme-promo.mp4)

*Click the preview above to watch the [42-second demo video](docs/media/understandme-promo.mp4) (1080p MP4).*

## Screenshots

### Desktop

![UnderstandME reading desk with the Continue Reading card, book covers, Recent Highlights, Ctrl+K search, and shelf filters](docs/screenshots/web-library.png)
*Reading desk with the Continue Reading card, Recent Highlights, and shelf filters.*

![EPUB reader in light mode showing a highlighted passage and the Passage Companion Video tab with an animated curve storyboard](docs/screenshots/web-video-explainer.png)
*Paper light mode with a highlighted EPUB passage and the Video explainer tab.*

![Expanded animated explainer lightbox showing the full-width Overshoot and Oscillation curve diagram and two-column synced beat transcript](docs/screenshots/web-video-lightbox.png)
*Expanded Video explainer lightbox with the full-width diagram and synced beat transcript.*

![EPUB reader in dark mode showing the dark theme across the toolbar, chapter text, and Passage Companion Text tab](docs/screenshots/web-reader-dark.png)
*Dark mode across the reader toolbar, EPUB chapter, and Passage Companion panel.*

### Mobile

<table>
  <tr>
    <td align="center">
      <img src="docs/screenshots/mobile-library.png" alt="UnderstandME library on a narrow mobile screen with the Continue Reading card and search bar" width="280" /><br />
      <sub>Mobile library</sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/mobile-video-sheet.png" alt="UnderstandME mobile bottom sheet displaying a cached Video explainer storyboard" width="280" /><br />
      <sub>Mobile video explainer sheet</sub>
    </td>
  </tr>
</table>

## What you can do

- **Read four document formats.** Upload `.txt`, `.md` (or `.markdown`), `.pdf`, and `.epub` files up to 25 MB. Drag and drop a file anywhere in the library window to import it. Duplicate files are detected by SHA-256 hash so they are only stored once.
- **Explain a highlighted passage.** Select 2 to 1,500 characters and click Explain (or press `E`). The answer streams into the Passage Companion panel at Simple, Standard, or Technical depth. Every explanation uses the passage and up to 3,500 characters of text before and after it.
- **Generate a visual diagram.** Click Visualize (or press `V`) to run a two-step flow. Gemini first writes a visual plan and caption, then an image model renders a Diagram, Metaphor, or Illustration. Generated images are saved on disk so you can zoom, download, or regenerate them.
- **Ask follow-up questions.** Use the Q&A tab inside the Passage Companion panel to ask questions about the same highlight. Your conversation is saved with the highlight.
- **Play an animated explainer.** Click Video (or press `W`) to generate a 3 to 6 beat animated storyboard in the background. It renders flowcharts, cycles, comparisons, timelines, and curves directly in the browser with play and pause controls, a timeline scrubber, speed toggles (`1x`, `1.25x`, `1.5x`), a synced transcript, fullscreen view, JSON download, and optional browser voiceover.
- **Read scanned PDFs with OCR.** If a PDF has little or no embedded text, the reader flags it and shows an OCR button for the active page. Gemini transcribes that page into selectable text, saves it locally, and adds it to search.
- **Search every book and note.** Press `Ctrl+K` (or `Cmd+K` on macOS) to search inside the open book or across the whole library. Search matches book text, highlights, explanations, animated explainers, and Q&A turns, and jumps straight to the matching page, chapter, or drawer tab.
- **Keep your place and export notes.** UnderstandME saves your reading progress, highlights, and cached answers in SQLite. Use the library to rename books, edit authors, filter by format or status, and jump back into recent highlights. Export any document's notes as a Markdown file (`.md`) or as a portable `.zip` archive with images included for offline viewing.
- **Customize the reading view.** Switch between Light (Paper), Sepia, and Dark themes, adjust font size or PDF zoom, and read with offline-bundled fonts (Newsreader, Plus Jakarta Sans, and JetBrains Mono).

## How it works

UnderstandME runs a small Express server and a React web app on your own machine. It does not require accounts, a cloud database, or a separate file server.

### 1. Uploading and indexing

When you upload a file, the server checks its extension, size (25 MB limit), and file signature before saving it under a random UUID filename inside `data/uploads/`.

- Text and Markdown files must be valid UTF-8 with no binary null bytes. Markdown headings populate the table of contents and split the text into searchable sections.
- PDF files are checked for the `%PDF-` header. The server reads page count, title, author, outline entries, and per-page text with `pdfjs-dist`. If the first five pages average fewer than 25 non-whitespace characters, the document is marked as needing OCR.
- EPUB files are checked for a ZIP header, an `application/epub+zip` mimetype, a limit of 5,000 entries and 100 MB uncompressed, and safe paths inside `META-INF/container.xml`. The server reads title, author, spine count, table of contents, and chapter text with `@zip.js/zip.js`.

Extracted text is stored in SQLite and indexed in an FTS5 virtual table (`search_index`) so `Ctrl+K` search works offline without a separate search service.

### 2. Selecting text and keeping highlights aligned

Passive text selection never calls the Gemini API. Highlighting text opens a small toolbar where you choose Explain, Visualize, Both, or Video.

When you trigger an action, the browser saves a quote selector with the exact text, the 32 characters before and after it, and the page or chapter number. On reload, UnderstandME draws translucent yellow bands over matching text using that selector instead of altering the underlying document markup. If a PDF is zoomed or an EPUB chapter reflows when the drawer opens, a `ResizeObserver` repositions the bands.

### 3. Caching AI results

Every text explanation, image, and animated video storyboard is keyed by a SHA-256 hash of the document ID, normalized selection, normalized context window, output type, style or depth, and prompt version. Requesting the same explanation again loads it from SQLite and `data/assets/` immediately without calling Gemini. Switching between already-fetched depth or style variants in the drawer also loads locally.

### 4. Background video explainers

Animated explainers use an async job queue stored in the `video_jobs` SQLite table. When you click Video, the server returns a job ID right away so you can keep reading while Gemini plans the JSON storyboard. The browser polls until the job completes, fails, or is cancelled. If the server restarts while a job is still running, startup recovery marks that job as failed so you can retry it cleanly. The player draws each beat with SVG and Motion animations and uses the browser's built-in `speechSynthesis` API when you turn on voiceover.

## Keyboard shortcuts

Press `?` anywhere in the app to open the shortcuts dialog.

| Key | Action |
| --- | --- |
| `E` | Explain selected text |
| `V` | Visualize selected text |
| `W` | Generate an animated explainer for selected text |
| `Ctrl+K` / `Cmd+K` | Search books, highlights, explanations, and Q&A |
| `Left` / `Right` | Previous or next page in PDF and EPUB |
| `Esc` | Close the popover, modal, or drawer |
| `?` | Open keyboard shortcuts |

## Project layout

```text
UnderstandME/
├── shared/
│   └── types.ts        Shared types and size limits used by client and server
├── server/
│   ├── ai.ts           Gemini client setup and model allowlist
│   ├── db.ts           node:sqlite schema, migrations, FTS5 search, and queries
│   ├── documents.ts    Upload, metadata, file streaming, progress, delete, and export routes
│   ├── epub.ts         EPUB validation, metadata, TOC, and chapter text extraction
│   ├── explain.ts      Text SSE, Q&A follow-up, two-step image pipeline, and asset routes
│   ├── export.ts       Markdown and portable ZIP study-pack builders
│   ├── middleware.ts   Security headers, origin check, and JSON error handler
│   ├── ocr.ts          On-demand PDF page transcription via Gemini
│   ├── pdf.ts          PDF validation, metadata, outline, and OCR detection
│   ├── search.ts       FTS5 search endpoint and startup index backfill
│   ├── security.ts     File validation, hashing, and UUID checks
│   ├── storage.ts      Atomic writes and path-containment rules inside DATA_DIR
│   └── video.ts        Async storyboard jobs for animated explainers
├── src/
│   ├── components/     Library, readers (TXT/MD, PDF, EPUB), drawer, search palette, and player
│   ├── hooks/          Shared highlight, streaming, Q&A, and video job state
│   ├── lib/            Selection locators, highlight overlays, SSE parser, and cover helpers
│   ├── App.tsx         Hash routing, theme sync, and lazy-loaded readers
│   ├── index.css       Tailwind theme tokens and reading styles
│   └── main.tsx        Bundled offline variable fonts
├── tests/fixtures/     Small pure-TypeScript PDF and EPUB generators for tests
└── server.ts           Express entrypoint bundled to dist/server.cjs
```

## Run it locally

### Prerequisites

- Node.js `>= 22.13.0` (required for built-in `node:sqlite`)

### Setup

1. Install dependencies.

```bash
npm install
```

2. Create `.env.local` from `.env.example`.

```bash
# macOS, Linux, or Git Bash
cp .env.example .env.local
```

```powershell
# Windows PowerShell
Copy-Item .env.example .env.local
```

3. Add your Gemini API key to `.env.local`.

```env
GEMINI_API_KEY="your-gemini-api-key"
```

Reading, search, highlights, and exports work offline. Text explanations, Q&A, OCR, and animated video explainers use `gemini-3.5-flash-lite` and work on a Gemini Free Tier key. Image generation uses `gemini-3.1-flash-lite-image` and requires a billing-enabled Gemini API key. Without billing enabled, the Visual tab shows a setup notice while the rest of the app keeps working.

4. Start the app.

```bash
# Development server on http://127.0.0.1:3000
npm run dev
```

```bash
# Production build and start
npm run build
npm start
```

## Configuration

The server loads environment variables from `.env.local`, then falls back to `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Required for AI | Gemini API key used only on the server |
| `HOST` | `127.0.0.1` | Server bind address (localhost only by default) |
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` | Directory storing `understandme.sqlite`, `uploads/`, and `assets/` |
| `TRUST_PROXY` | `false` | Express `trust proxy` setting for reverse-proxy deployments |
| `ALLOWED_ORIGINS` | Empty | Optional comma-separated origins allowed by the mutating-route CSRF guard |
| `EXPLAIN_TEXT_RATE_LIMIT` | `60` | Per-minute limit for text, Q&A, OCR, and video requests |
| `EXPLAIN_IMAGE_RATE_LIMIT` | `20` | Per-minute limit for image generation requests |

## API summary

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Reports API key status, database status, storage status, Node version, and model names |
| `GET /api/documents` | Lists documents with reading progress and highlight counts |
| `POST /api/documents/upload` | Validates, deduplicates, indexes, and stores a `.txt`, `.md`, `.pdf`, or `.epub` file |
| `GET /api/documents/:id` | Returns document metadata and updates `last_opened_at` |
| `PATCH /api/documents/:id` | Updates document title or author |
| `GET /api/documents/:id/file` | Streams the stored document with HTTP Range support for PDF and EPUB |
| `PATCH /api/documents/:id/progress` | Saves reading progress |
| `GET /api/documents/:id/highlights` | Returns highlights, saved explanations, and Q&A history |
| `GET /api/documents/:id/video-jobs` | Returns animated explainer jobs for a document |
| `GET /api/documents/:id/export.md` | Downloads a Markdown study pack |
| `GET /api/documents/:id/export.zip` | Downloads a portable ZIP study pack with embedded images |
| `DELETE /api/documents/:id` | Deletes the document, database records, stored file, and generated image assets |
| `GET /api/documents/:id/pages/:page/ocr` | Returns cached OCR text for a PDF page |
| `POST /api/documents/:id/pages/:page/ocr` | Runs Gemini OCR on a rendered PDF page and indexes the text |
| `GET /api/search?q=...` | Runs FTS5 search across the library or one `documentId` |
| `GET /api/highlights/recent?limit=6` | Returns recent highlights across the library |
| `DELETE /api/highlights/:id` | Deletes a highlight and removes its generated image assets |
| `POST /api/explain/text` | Streams a grounded text explanation over SSE with SHA-256 caching |
| `POST /api/explain/text/followup` | Streams a follow-up answer anchored to a highlight |
| `POST /api/explain/image` | Runs the visual planner and image model and saves the image to disk |
| `GET /api/assets/:id` | Serves a saved image asset by UUID |
| `POST /api/explain/video` | Returns a cached animated explainer or starts an async planning job |
| `GET /api/explain/video/:jobId` | Polls an animated explainer job |
| `DELETE /api/explain/video/:jobId` | Cancels an active animated explainer job |

## Security and privacy

- The server binds to `127.0.0.1:3000` by default and has no built-in user authentication. Do not expose it directly to the public internet without adding authentication and HTTPS.
- Documents, SQLite data, and generated images stay inside `DATA_DIR` (`./data`). File routes accept UUIDs only and reject path traversal.
- Uploaded files and assets are served with `X-Content-Type-Options: nosniff`. Mutating `/api/*` requests reject cross-origin `Origin` and `Sec-Fetch-Site: cross-site` calls unless listed in `ALLOWED_ORIGINS`.
- The server enforces a Gemini model allowlist (`assertAllowedModel`) and strips unsafe nested keys (`stripHttpOptions`) from request bodies.
- Do not commit `.env.local`, `data/`, or personal documents.

## Scripts

- `npm run dev` starts the Express and Vite development server.
- `npm run lint` runs TypeScript typechecking (`tsc --noEmit`).
- `npm test` runs the Vitest suite.
- `npm run build` builds the frontend and bundles the server into `dist/server.cjs`.
- `npm start` runs the production server from `dist/server.cjs`.
- `npm run clean` deletes `dist/`.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request and [SECURITY.md](SECURITY.md) for reporting vulnerabilities. Released under the [MIT License](LICENSE).
