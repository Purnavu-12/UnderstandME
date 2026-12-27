# UnderstandME — Project Brief

## Product Name
**UnderstandME** (locked)

Rebranded from legacy prototype names (`react-example`, `Noodle Knows`, `Interactive Visual Dictionary`, `peek-a-word`).

## Deployment Constraint (Phase 1)
- **Strictly local-first**: built-in `node:sqlite` database + local `data/` directory, no authentication.
- **Portability boundary**: keep all database and filesystem I/O behind thin helper modules (`server/db.ts`, `server/storage.ts`) so storage and persistence can later be swapped to cloud services without rewriting routes or UI.
- **Runtime requirement**: Node.js `>= 22.13` (for built-in `node:sqlite`). Verified local runtime: `v24.12.0`.

## Scope
### Phase 1
1. **TXT, MD, and PDF ingestion & reading first** — local library import, document persistence, clean editorial reading view, and user-initiated contextual explanations/visuals.
2. **EPUB support via `foliate-js` next** — built on the same library/storage/reader contract.

### Phase 2 (Deferred)
- Dual-track passage video explanations (Track A programmatic animated explainers + Track B Veo generative clips), async jobs, OCR for scanned PDFs, flashcards/quizzes, and whole-book grounding.

## Architecture Principles
- Keep server endpoints behind explicit validation and JSON error contracts; unmatched `/api/*` paths return HTTP 404 JSON rather than SPA HTML.
- Keep `assertAllowedModel` and `stripHttpOptions` safeguards in `server.ts`.
- Never auto-fire paid AI calls on passive text selection; AI actions must be explicit and user-triggered (implemented in later milestones).
- Maintain strict TypeScript (`strict`, `noUnusedLocals`, `noUnusedParameters`), Vite production build, and Vitest test coverage.

## Milestones
- **M0 — Baseline Cleanup (Done)**: git baseline snapshot, docs, rebrand, Windows-safe scripts, strict TS, Vitest harness, server hygiene (`/api/health`, dotenv, env-driven `trust proxy`, `/api/*` 404 JSON, bundle-relative `dist/`), clean editorial `UnderstandME` UI shell.
- **M1 — Foundation & TXT/MD Slice (Active)**: `shared/types.ts`, `server/db.ts` (`node:sqlite`), `server/storage.ts` (`data/`), upload validation/dedupe API, library view, TXT/MD reader, and deliberate `SelectionPopover`.
