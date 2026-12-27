# UnderstandME — Handoff

## Active Milestone
- **Milestone**: M2 — Context-Aware Text/Image Explain Pipelines, Cache, ExplanationDrawer & Persistent Highlights
- **Status**: GREEN (stopped after M2; ready for Milestone 3 `pdfjs-dist`; live image generation blocked only by active Gemini API key Free Tier quota `429 RESOURCE_EXHAUSTED`, full image pipeline verified via mock integration tests)
- **Branch**: `feat/m2-explain-pipelines-and-drawer`
- **Base SHA**: `ff89b242ba7655a737159fe84036129c65b3beae` (`feat/m1-storage-and-text-reader`)
- **Verified M2 Code SHA**: `42c7d5e542e3c301c80d61989c2f0d7d5b85a191` (`feat: m2 context-aware text/image explain pipelines, cache, drawer, and persistent highlights`)

## Environment
- **Node.js**: `v24.12.0` (`node:sqlite` built-in `DatabaseSync`, externalized in `dist/server.cjs`)
- **npm**: `11.6.2`
- **OS**: Windows (PowerShell 5.1)

## M2 Changes Completed
- **M1 review fixes**:
  - Replaced mutable `headingCounter` in `src/components/TextReader.tsx` with pure deterministic `buildHeadingLineToSectionMap` (`src/lib/heading-ids.ts`) mapped via `react-markdown`'s AST `node.position.start.line` (immune to StrictMode double-renders, theme toggles, font resizes, and drawer resizes).
  - Added `listAssetKeysForDocument(documentId)` in `server/db.ts` and unlinked every `asset_key` alongside `deleted.storageKey` in `DELETE /api/documents/:id` (`server/documents.ts`).
- **Dependencies**: Added `express-rate-limit` (using named `{ rateLimit }` import to avoid deprecation warning). Did NOT install `pdfjs-dist` or `foliate-js` (deferred to M3/M4).
- **Shared types & DB** (`shared/types.ts`, `server/db.ts`):
  - Added `HighlightRecord`, `ExplanationRecord` (exposing `assetUrl` only, never raw `assetKey`), `ExplanationMessage`, `HighlightWithExplanations`, `ExplainTextRequest`, `ExplainImageRequest`, `FollowUpRequest`, atomic `ExplanationModality = 'text' | 'image'`, and `ExplanationAction = 'explain' | 'visualize' | 'both'`.
  - Added index `idx_highlights_doc_section(document_id, section)`.
  - Added `findHighlightByLocator`, `getHighlightById`, `listHighlightsForDocument`, `getExplanationById`, `getExplanationByCacheKey`, `replaceExplanationByCacheKey`, `listMessagesForHighlight`, `listAssetKeysForDocument`, and `deleteHighlight`.
- **Shared AI helper** (`server/ai.ts`): Extracted `assertAllowedModel`, `IMAGE_MODEL`, `TEXT_MODEL`, `stripHttpOptions`, `getApiKey`, `getAI`, and `AIClient` interface for clean DI testing.
- **Explain pipelines & legacy removal** (`server/explain.ts`, `server.ts`):
  - Pure `buildExplanationCacheKey` (whitespace-normalized SHA-256) with `TEXT_PROMPT_VERSION = 'v1'` and `IMAGE_PROMPT_VERSION = 'v1'`, plus `capSurroundingContext`.
  - Rate-limited endpoints (`60/min` text, `20/min` image, env-configurable via `EXPLAIN_TEXT_RATE_LIMIT` / `EXPLAIN_IMAGE_RATE_LIMIT`):
    - `POST /api/explain/text`: SSE (`meta`, `chunk`, `done`, `error`), cache-first (`cached: true`), strict grounding prompt (3 Markdown sections), `res.on('close')` abort safety (does not cache partial output).
    - `POST /api/explain/text/followup`: Zod-validated, bounded last-12 message history, persists user message before stream and assistant message only on completion.
    - `POST /api/explain/image`: cache-first + disk check, 2-step Visual Planner (`responseMimeType: 'application/json'`, Zod validation, 1 retry on bad JSON) → Image Generator (`1:1`, `1K`, safe MIME check, atomic `data/assets/` write), `regenerate: true` atomic replace + old asset unlink, clean `429` error formatting.
    - `GET /api/assets/:id`: UUID-only lookup, `Content-Type`, `X-Content-Type-Options: nosniff`, immutable cache header.
    - `GET /api/documents/:id/highlights` and `DELETE /api/highlights/:id` (cascade + asset unlink).
  - Removed legacy `/api/generate-image` and `/api/generate-content` routes from `server.ts` (0 matches remaining).
- **Frontend**:
  - `src/components/SelectionPopover.tsx`: compact action bar only (Explain `E`, Visualize `V`, Both, `Esc`).
  - `src/components/ExplanationDrawer.tsx`: docked right panel (`380px` default, draggable `320px..560px`, persisted in `localStorage`) on desktop, bottom sheet on mobile (`< sm`), Cached badge, level/style switchers, Stop/Retry, follow-up Q&A thread, image Zoom lightbox, Download, Regenerate, inline delete confirm, non-blocking `aiConfigured === false` notice.
  - `src/lib/highlight-overlay.ts` + `src/lib/sse.ts`: non-mutating overlay band matcher (exact + `prefix`/`suffix` disambiguation + whitespace-normalized fallback) rendered behind prose so drag-selection works effortlessly while clicking any saved highlight opens cached explanations instantly (0 API calls); recomputes on `ResizeObserver`, font size, TOC toggle, and drawer resize.
  - `src/components/TextReader.tsx`: wires `AbortController` cancellation on highlight switch, variant change, drawer close, and document change; `Both` fires text + image in parallel.

## Verification Matrix (at `42c7d5e`)
| Check | Command / Action | Result | Details |
| --- | --- | --- | --- |
| TypeScript lint | `npm run lint` | PASS | Exit 0, 0 errors (`strict`, `noUnusedLocals`, `noUnusedParameters`) |
| Production build | `npm run build` | PASS | `dist/index.html` (0.40 kB), `dist/assets/index-DGjLuUta.css` (32.87 kB), `dist/assets/index-Zy-oPg91.js` (376.39 kB), `dist/server.cjs` (60.4 kB) |
| Legacy route removal | `Select-String '/api/generate-'` + live `POST` | PASS | 0 source/bundle matches; live `POST /api/generate-image` & `/api/generate-content` → HTTP `404` JSON |
| Unit & integration tests | `npm test` | PASS | 7 test files, 25/25 passed (`server/explain.test.ts` covers SSE, cache hit, client abort non-cache, planner JSON retry, `regenerate` old-asset unlink, `GET /api/assets/:id` `nosniff`, highlight delete + doc delete asset cleanup) |
| Live Gemini text explain (run 1) | `POST /api/explain/text` | PASS | HTTP `200`, `ms=1974`, `chunks=9`, `cached=false`, `chars=933` |
| Live Gemini text explain (run 2) | `POST /api/explain/text` (identical) | PASS | HTTP `200`, `ms=2`, `cached=true`, same `highlightId` |
| Live Gemini follow-up | `POST /api/explain/text/followup` | PASS | HTTP `200`, `ms=789`, `chunks=4`, `answerChars=269` (plus browser follow-up strictly refused to hallucinate unstated details) |
| Live Gemini image explain | `POST /api/explain/image` | BLOCKED BY QUOTA | Step 1 visual planner (`gemini-3.5-flash-lite`) succeeded; Step 2 (`gemini-3.1-flash-lite-image`) returned HTTP `429 RESOURCE_EXHAUSTED` (Free Tier `limit: 0` on active key). Friendly 429 Error + Retry UI verified in browser; full disk-asset/cache/regenerate/delete path verified in `server/explain.test.ts` with injected mock AI client |
| Browser E2E (desktop + mobile) | Persistent highlight click, TOC jump after Dark/Light toggle, live follow-up, clean 429 error card, reload persistence, mobile `390x844` bottom sheet | PASS | Zero console errors; only expected HTTP 429 on `/api/explain/image`; zero extra `/api/explain/text` call on cached highlight reopen |
| Cleanup & teardown | Delete test document, stop server, check port 3000 | PASS | `data/uploads/` = `0`, `data/assets/` = `0`, port 3000 listeners = `0` |

- **Screenshot evidence**:
  - Host-verified mobile bottom sheet (with cached real Gemini 3-section explanation): `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/e7d2aea3-3362-4623-855a-549348ab344d/final_step_22.png`

## Open Notes / Non-Blockers
- Active `.env.local` Gemini API key is on Free Tier where `gemini-3.1-flash-lite-image` has `limit: 0` (`429 RESOURCE_EXHAUSTED`). Enabling billing or configuring a billed key will light up live image rendering immediately without code changes.
- `esbuild` emits 1 benign CJS warning for the unused ESM `import.meta` branch in `getRuntimeDir()`.
- Node `v24.12.0` prints `ExperimentalWarning: SQLite is an experimental feature` on stderr when importing `node:sqlite`.

## Ready for Milestone 3
- **Status**: READY
- **Next slice**: PDF reading via `pdfjs-dist` using the existing `documents` / `storage` / `highlights` / `ExplanationDrawer` contracts.
