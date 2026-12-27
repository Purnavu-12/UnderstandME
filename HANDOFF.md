# UnderstandME — Handoff

## Active Milestone
- **Milestone**: M0 — Baseline Cleanup
- **Status**: GREEN (ready for Milestone 1; awaiting independent verification if required by workflow)
- **Branch**: `feat/m0-baseline-cleanup`
- **Baseline Commit**: `7fac8c6d1b942a36cf030691157d4e740828ea9e` (`chore: baseline peek-a-word snapshot`)
- **Verified M0 Code SHA**: `21b587fa3b75d5e5fa9afcad9738b8c13ab6b43e` (`feat: m0 baseline cleanup for UnderstandME`)

## Environment Baseline
- **Node.js**: `v24.12.0` (satisfies `>= 22.13` for built-in `node:sqlite`)
- **npm**: `11.6.2`
- **Git**: `2.52.0.windows.1`
- **OS**: Windows (PowerShell 5.1)
- **Baseline `npm run lint` errors** (before edits):
  - Before `npm install`: `'tsc' is not recognized as an internal or external command` (no `node_modules`).
  - After `npm install`:
    - `src/App.tsx(192,9): error TS2304: Cannot find name 'textAreaRef'.`
    - `src/App.tsx(199,9): error TS2304: Cannot find name 'textAreaRef'.`

## M0 Changes Completed
- Initialized git and committed untouched baseline snapshot (`7fac8c6`).
- Added `PROJECT_BRIEF.md` and `HANDOFF.md`.
- Rebranded legacy names to `UnderstandME` (`package.json` as lowercase `understandme`, `index.html`, `metadata.json`, `README.md`, `src/App.tsx`).
- Updated scripts and tooling for Windows + strictness:
  - Cross-platform `clean` script using `node -e "const fs=require('fs'); fs.rmSync('dist',{recursive:true,force:true})"`.
  - Enabled `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true` in `tsconfig.json`.
  - Installed `vitest` (`^5.1.2`), `@types/react`, and `@types/react-dom` as devDependencies (React type packages were required once `strict: true` enabled `noImplicitAny`).
  - Added `"test": "vitest run"` and smoke test `src/smoke.test.ts`.
  - Added `data/` to `.gitignore` (`.env.local` already covered by `.env*`).
- Fixed `server.ts`:
  - Loaded `.env.local` then `.env` via `dotenv`.
  - Made `trust proxy` env-driven via `TRUST_PROXY` (default `false`).
  - Added `GET /api/health` returning `{ ok: true, aiConfigured, storageReady, dbReady, nodeVersion, models }`.
  - Added JSON `404` handler for unmatched `/api/*` requests before Vite middleware / SPA fallback.
  - Resolved `dist/` relative to bundle directory (`getRuntimeDir` / `resolveDistPath`), and served `dist/` automatically when running from `dist/server.cjs` so `npm start` works on Windows without POSIX `NODE_ENV=production` prefix.
  - Preserved `assertAllowedModel` and `stripHttpOptions` intact.
- Replaced `src/App.tsx` and `src/index.css` with a clean editorial `UnderstandME` shell:
  - Removed undefined `textAreaRef` handler, unused imports (`Loader2`, `MoreHorizontal`), dead state/refs (`isMouseDown`, `isTyping`, `rectsRef`, `isMouseDownRef`, `selectionTextRef`), `NodeJS.Timeout`, `ScrambleParagraph`, `PixelArtLoader`, `Lorem ipsum`, `animate-blink-cursor`, AI Studio `openSelectKey` gate, and 400ms auto-firing `/api/generate-image` call.
  - Replaced `Special Elite`, full-page `#FAE125`, and `text-justify` with warm paper editorial serif/sans typography and `#FAE125` accent only.
  - Displays clear setup banner when `GET /api/health` reports `aiConfigured: false`.

## Verification Matrix (at `21b587f`)
| Check | Command / Action | Result | Details |
| --- | --- | --- | --- |
| Legacy token grep | `Select-String` across core source files | PASS | 0 matches |
| Cross-platform clean | `npm run clean` | PASS | Exited 0 |
| TypeScript lint | `npm run lint` | PASS | 0 errors (`tsc --noEmit` with strict flags) |
| Production build | `npm run build` | PASS | `dist/index.html`, `dist/assets/*`, `dist/server.cjs` (1 benign esbuild warning on unused ESM `import.meta` branch in CJS bundle) |
| Unit / smoke tests | `npm test` | PASS | 1 passed (`src/smoke.test.ts`, Vitest v5.1.2) |
| Runtime `/api/health` | `npm start` + `fetch('http://localhost:3000/api/health')` | PASS | HTTP `200`, `application/json`, `{"ok":true,"aiConfigured":false,"storageReady":false,"dbReady":false,"nodeVersion":"v24.12.0","models":{"text":"gemini-3.5-flash-lite","image":"gemini-3.1-flash-lite-image"}}` |
| Runtime `/api/does-not-exist` | `npm start` + `fetch('http://localhost:3000/api/does-not-exist')` | PASS | HTTP `404`, `application/json`, `{"error":"API route not found","path":"/api/does-not-exist"}` |
| Browser UI screenshot | Built server at `http://localhost:3000` | PASS | Title `UnderstandME`, setup banner visible, warm paper editorial layout with `#FAE125` accent, no console errors, all 4 requests HTTP 200 |
| Server teardown | Cancelled `npm start` task + checked port 3000 | PASS | 0 listeners on port 3000 |

- **Screenshot evidence**: `C:/Users/ASUS/.gemini/antigravity/brain/125bb7b6-ddc7-411c-bcf7-e697a2854278/browser_evidence/4012d390-ad3d-4869-a6f1-cd96562fa5ad/final_step_2.png`

## Open Notes / Non-Blockers
- `esbuild` emits 1 warning about `import.meta` in CJS output from the ESM dev fallback branch in `getRuntimeDir()`; harmless at runtime in `dist/server.cjs` because `typeof __dirname !== 'undefined'` is true.
- Existing `npm audit` reports 12 vulnerabilities (4 moderate, 6 high, 2 critical) inherited from baseline dependencies; out of M0 scope.
- Visual polish (optional in M1): adding `whitespace-nowrap` to the `<mark>` around `"on demand"` keeps the highlight bar on one line at narrower widths.
- Per `software-factory`, this self-verification should be followed by an independent verifier only if desired before merging.

## Ready for Milestone 1
- **Status**: READY
- **Next slice**: `shared/types.ts`, `server/db.ts` (`node:sqlite`), `server/storage.ts` (local `data/` folder), upload + TXT/MD ingestion and reading slice, plus updating `/api/health` to probe real `dbReady` and `storageReady`.
