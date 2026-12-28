# Contributing to UnderstandME

Thank you for your interest in contributing to **UnderstandME**! This guide covers local setup, code standards, testing, and submitting pull requests.

## Prerequisites

- **Node.js `>= 22.13.0`** (required for built-in `node:sqlite`)
- **npm** (included with Node.js)

## Local Setup

1. Fork and clone the repository.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env.local` (optional if you only work on reading/UI/storage features):
   ```bash
   cp .env.example .env.local
   ```
   ```powershell
   # Windows PowerShell
   Copy-Item .env.example .env.local
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```

> **Never commit `data/`, `verify-data/`, `.env.local`, or personal documents.** Always use synthetic fixtures from `tests/fixtures/` or isolated temporary `DATA_DIR` paths during testing.

## Branch & Pull Request Workflow

1. Create a focused branch from `main` (e.g. `feat/fts5-search`, `fix/epub-toc-nested`, `docs/setup-guide`).
2. Keep changes scoped and follow existing strict TypeScript, Tailwind v4, and local-first storage conventions.
3. Add or update unit/integration tests when changing storage, parsers, security checks, or API routes.
   - Server/storage/parser tests live under `server/*.test.ts`.
   - Client utility tests live under `src/lib/*.test.ts`.
   - Use pure-TS fixture builders in `tests/fixtures/` rather than committing large binary blobs.
4. Run all verification checks before opening a PR:
   ```bash
   npm run lint
   npm test
   npm run build
   ```
5. For UI changes, attach desktop and mobile (`390×844`) screenshots (Light and Dark modes when relevant) in the PR description.

## Coding Standards

- **Strict TypeScript**: Keep `tsc --noEmit` green with zero unused locals/parameters.
- **Local-first**: Do not introduce external CDN dependencies for fonts, scripts, or assets. Bundle static assets locally.
- **No background AI calls**: AI endpoints must only run in response to an explicit user action.
- **Windows-safe scripts**: Keep `package.json` scripts cross-platform (avoid POSIX-only shell syntax).

## Reporting Issues

Use the GitHub issue templates for bug reports and feature requests. For security vulnerabilities, **do not open a public issue** — follow [SECURITY.md](SECURITY.md) instead.
