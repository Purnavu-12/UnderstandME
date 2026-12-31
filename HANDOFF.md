# UnderstandME — Handoff

## Active Milestone
- **Milestone**: Wave 3 (`v0.3.0` / M5) — Async `video_jobs` State Machine + Track A Programmatic Animated Explainer
- **Status**: **COMPLETE** (branch `feat/v0.3.0-video-track-a`; NOT pushed; M6 Veo NOT started)
- **Base HEAD**: `623e4aa` (branch `feat/v0.2.0-search-zip-and-ocr`)
- **Branch**: `feat/v0.3.0-video-track-a`
- **Zero new dependencies added**: reused `node:sqlite`, `zod`, `motion`, `lucide-react`, `window.speechSynthesis`, and `gemini-3.5-flash-lite`.

## Wave 3 (`v0.3.0` / M5) Changes Completed
1. **Shared types & schema (`PRAGMA user_version = 4`) (`shared/types.ts`, `server/db.ts`)**:
   - Added `VideoTrack`, `VideoJobStatus`, `VideoBeat`, `VideoDiagram` (`flow`, `cycle`, `comparison`, `timeline`, `curve`), `VideoStoryboard`, `VideoJobRecord`, and `ExplainVideoRequest`.
   - Extended `ExplanationAction` with `'video'` and `RecentHighlightSummary` with `hasVideo`.
   - Added `video_jobs` table (`id` UUID PK, `document_id` FK cascade, `highlight_id` nullable FK cascade, `cache_key` UNIQUE, `track`, `status`, `progress_label`, `storyboard_json`, `model_used`, `error_message`, `created_at`, `updated_at`) plus `idx_video_jobs_doc` and `idx_video_jobs_highlight`.
   - Added DB helpers (`getVideoJobById`, `getVideoJobByCacheKey`, `createVideoJob`, `updateVideoJob`, `listVideoJobsForDocument`, `deleteVideoJob`) and startup `recoverInterruptedVideoJobs()`.
   - Indexed completed storyboards (`title`, `summary`, beat titles, callouts, and narrations) into FTS5 `search_index` (`kind: 'explanation'`) and preserved them on subsequent explanation syncs.
2. **Async Video Job Service (`server/video.ts`, `server/explain.ts`, `server.ts`)**:
   - Reused exported `locatorSchema`, `capSurroundingContext`, `parseJsonObject`, `ensureHighlight`, and `extractFriendlyAiError` from `server/explain.ts`.
   - Pure `buildVideoCacheKey()` (whitespace-normalized SHA-256), `TEXT_MODEL` (`gemini-3.5-flash-lite`) with `responseMimeType: 'application/json'`, strict Zod validation with 1 retry on malformed JSON/schema errors, and curve coordinate clamping to `[0, 100]`.
   - Rate-limited, UUID-validated endpoints:
     - `POST /api/explain/video` (`200 { job, cached: true }` on cache hit, `200` idempotently on in-flight `queued | planning`, `202` async worker tracked in `activeControllers`).
     - `GET /api/explain/video/:jobId` -> `{ job }`.
     - `DELETE /api/explain/video/:jobId` -> aborts active controller, marks `'cancelled'`, returns `{ job }`.
     - `GET /api/documents/:id/video-jobs` -> `{ jobs }`.
   - Rejects `track: 'cinematic'` with HTTP `400`; `ALLOWED_MODEL_RE` untouched (no dead Veo stubs).
3. **Interactive Track A Player (`src/components/VideoExplainerPlayer.tsx`)**:
   - Animated `<svg>` templates for `flow`, `cycle`, `comparison`, `timeline`, and `curve` respecting `prefers-reduced-motion` and Light/Sepia/Dark theme variables with `#FAE125` accent.
   - Controls: **Play/Pause**, **Prev/Next beat**, proportional **beat scrubber**, speed (**`1x` | `1.25x` | `1.5x`**), optional **Voiceover** via `window.speechSynthesis` (hidden if unsupported; cancels on pause/close/unmount/beat change), **Expand lightbox** (portaled to `document.body` to escape drawer stacking contexts), and **Download JSON**.
   - Synced clickable beat transcript panel highlighting the active beat.
4. **UI Integration (`SelectionPopover.tsx`, `ExplanationDrawer.tsx`, `usePassageCompanion.ts`, `ShortcutsModal.tsx`, `LibraryView.tsx`, `App.tsx`, `TextReader.tsx`, `PdfReader.tsx`, `EpubReader.tsx`)**:
   - Added **Video** button (`W` shortcut) to `SelectionPopover` and `W` to `ShortcutsModal`.
   - Extended `ExplanationDrawer` tabs to `Text | Visual | Q&A | Video` (emerald dot when ready, pulse dot while generating) and extended `App.tsx` hash tab parsing with `'video'`.
   - Added non-blocking `1200ms` polling while `queued | planning` (cleared on terminal state/unmount), Cancel/Retry/Regenerate controls, `videoJobs` hydration on deep-link reload, and a subtle floating background job pill when the drawer is closed.
   - Added tiny `Film` icon on `LibraryView` Recent Highlights cards when `hasVideo` is true.

## Verification Matrix (Wave 3)
| Check | Result | Notes |
| --- | --- | --- |
| `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| `npm test` (`vitest run`) | **PASS** | 16/16 files, 58/58 tests (incl. `server/video.test.ts`, `SCHEMA_VERSION = 4`, `hasVideo`) |
| `npm run build` (`vite build` + `esbuild`) | **PASS** | Clean build (1 benign `import.meta` CJS warning) |
| Live E2E: Highlight `"overshoot and oscillation"` -> **Video** | **PASS** | `queued -> planning -> completed` via real `gemini-3.5-flash-lite` (4 beats, `0:32`, included `flow`, `curve`, `comparison`; 1 transient high-demand spike recovered cleanly via Retry in 3.46s) |
| Live E2E: Track A Player controls | **PASS** | Play/Pause (`0:00 -> 0:04`), Next beat (`Beat 1/4 -> Beat 2/4` `curve` SVG), `1.25x` (`aria-pressed="true"`), synced transcript highlight |
| Live E2E: Expanded lightbox (post-portal fix) | **PASS** | `createPortal(..., document.body)` eliminated `<article>` stacking overlap; `Escape` closed cleanly |
| Live E2E: Reload & zero-call cache | **PASS** | `Film` icon shown on `LibraryView` Recent Highlights; reopened with `CACHED` badge and `0` new `POST /api/explain/video` calls |
| Live E2E: `Ctrl+K` -> `Q&A` deep-link (`&tab=qa`) | **PASS** | Clicked `kalman` Q&A hit -> opened directly onto `Q&A` tab (`aria-selected="true"`) with saved turns |
| Live E2E: Mobile (`390×844`) bottom sheet `Video` tab | **PASS** | Clean layout, zero horizontal overflow |
| Live E2E: console errors | **PASS** | `0` console errors across all steps |
| Cleanup | **PASS** | Scratch `verify-data-w3` deleted; server on port `3013` stopped; `data/` untouched |

## Open Non-Blockers & Next Steps
- `esbuild` logs 1 benign CJS warning for the unused ESM `import.meta` branch in `getRuntimeDir()`.
- Node `v24.12.0` prints `ExperimentalWarning: SQLite is an experimental feature` on stderr when importing `node:sqlite`.
- Active `.env.local` Gemini API key remains on Free Tier (`gemini-3.5-flash-lite` works live for text explanations, Q&A, OCR, and Track A animated video storyboards; occasional transient demand spikes recover via Retry).
- **Ready for review / next wave**: Branch `feat/v0.3.0-video-track-a` is committed cleanly. Not pushed; M6 (Veo cinematic track) not started.
