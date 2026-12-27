# UnderstandME — Handoff

## Active Milestone
- **Milestone**: M0 — Baseline Cleanup
- **Status**: IN PROGRESS (awaiting final M0 verification)
- **Branch**: `feat/m0-baseline-cleanup`
- **Baseline Commit**: `7fac8c6d1b942a36cf030691157d4e740828ea9e` (`chore: baseline peek-a-word snapshot`)
- **Head SHA**: _to be recorded after M0 commit_

## Environment Baseline
- **Node.js**: `v24.12.0` (satisfies `>= 22.13` for `node:sqlite`)
- **npm**: `11.6.2`
- **Git**: `2.52.0.windows.1`
- **OS**: Windows (PowerShell 5.1)
- **Baseline `npm run lint` errors** (captured before edits, after `npm install`):
  - `src/App.tsx(192,9): error TS2304: Cannot find name 'textAreaRef'.`
  - `src/App.tsx(199,9): error TS2304: Cannot find name 'textAreaRef'.`

## M0 Scope Completed
- Initialized git and committed untouched baseline snapshot (`7fac8c6`).
- Added `PROJECT_BRIEF.md` and `HANDOFF.md`.
- Rebranded legacy names to `UnderstandME` (`package.json`, `index.html`, `metadata.json`, `README.md`, `src/App.tsx`).
- Updated scripts and tooling for Windows + strictness (`clean` via Node `fs.rmSync`, `strict` / `noUnusedLocals` / `noUnusedParameters`, `vitest`, smoke test, `data/` in `.gitignore`).
- Fixed `server.ts` (`dotenv` `.env.local` then `.env`, env-driven `TRUST_PROXY`, `GET /api/health`, JSON 404 for unmatched `/api/*`, bundle-relative `dist/` resolution, kept `assertAllowedModel` and `stripHttpOptions`).
- Replaced `src/App.tsx` and `src/index.css` with a clean editorial `UnderstandME` shell (removed dead code, undefined `textAreaRef`, AI Studio gate, `Special Elite`, full-page `#FAE125`, `text-justify`, and 400ms auto-firing `/api/generate-image`).

## Verification Matrix
_To be updated after running M0 verification commands._

| Check | Command | Status |
| --- | --- | --- |
| TypeScript lint | `npm run lint` | PENDING |
| Production build | `npm run build` | PENDING |
| Unit / smoke tests | `npm test` | PENDING |
| Runtime `/api/health` | `GET /api/health` (built server) | PENDING |
| Runtime `/api/does-not-exist` | `GET /api/does-not-exist` (built server) | PENDING |
| Browser UI screenshot | Built server in browser | PENDING |

## Ready for Milestone 1
- Pending M0 verification green.
- Next slice: `shared/types.ts`, `server/db.ts`, `server/storage.ts`, upload + TXT/MD slice.
