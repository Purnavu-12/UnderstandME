# UnderstandME

A strictly local-first interactive reading workspace built with React, Vite, Express, and Node.js.

## Phase 1 Scope
- **First**: Local TXT, MD, and PDF documents (stored locally via `node:sqlite` and a local `data/` directory, no authentication).
- **Next**: EPUB support via `foliate-js`.
- **Deferred (Phase 2)**: Video support.

## Prerequisites
- **Node.js >= 22.13** (required for built-in `node:sqlite`)

## Run Locally

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY`:
   ```bash
   cp .env.example .env.local
   ```
3. Start development server:
   ```bash
   npm run dev
   ```

## Scripts
- `npm run dev` — Start Express + Vite development server
- `npm run lint` — Run TypeScript typechecking (`tsc --noEmit`)
- `npm run test` — Run Vitest test suite (`vitest run`)
- `npm run build` — Build frontend and bundle server to `dist/server.cjs`
- `npm start` — Run built production server from `dist/server.cjs`
- `npm run clean` — Cross-platform removal of `dist/`

## Health Check
- `GET /api/health` returns runtime status including `aiConfigured`, `storageReady`, `dbReady`, `nodeVersion`, and configured `models`.
