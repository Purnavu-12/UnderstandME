# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Reporting a Vulnerability

If you discover a security vulnerability in **UnderstandME**, please **do not** disclose it in a public GitHub issue or pull request.

Instead:
- Use **GitHub Private Vulnerability Reporting** (`Security` tab → `Report a vulnerability`) on the repository, **or**
- Contact the maintainer privately at **[security-contact@example.com — replace before publishing]**.

Please include:
1. A concise description of the issue and its potential impact.
2. Steps to reproduce (or a minimal proof of concept).
3. Your Node.js version, OS, and relevant configuration flags (never share your real `GEMINI_API_KEY`).

You can expect an initial acknowledgment within 72 hours and updates as a fix is prepared.

## Security & Local-First Threat Model

UnderstandME is designed as a **single-user, local-first** application:

- **Network exposure**: The Express server binds to `127.0.0.1:3000` by default. Avoid exposing it directly to the public internet without authentication and a properly configured reverse proxy (`TRUST_PROXY`).
- **Private local storage**: Uploaded books, `understandme.sqlite`, and generated visual assets live solely in `DATA_DIR` (`./data` by default). All stored file lookups are restricted to validated UUID keys inside `uploads/` or `assets/` and reject path traversal attempts (`StorageError`).
- **Upload validation**:
  - 25 MB maximum upload size (`LIMIT_FILE_SIZE` -> HTTP `413`).
  - Format detection and magic-byte verification for PDF (`%PDF-`) and EPUB (`PK\x03\x04` / `PK\x05\x06`).
  - EPUB zip-bomb limits (`5000` entries max, `100 MB` uncompressed max), `mimetype === application/epub+zip` verification, and `META-INF/container.xml` path-traversal rejection.
  - Served files and assets include `X-Content-Type-Options: nosniff`.
- **AI & API hardening**:
  - Server enforces a strict Gemini model allowlist (`assertAllowedModel`).
  - Request bodies pass through `stripHttpOptions` to strip unsafe keys (`httpOptions`, `__proto__`, `cachedContent`, `corpora`, etc.).
  - Per-minute rate limiting (`express-rate-limit`) guards `/api/explain/text`, `/api/explain/text/followup`, and `/api/explain/image`.
  - No background AI requests and no client-side exposure of `GEMINI_API_KEY`.
- **Privacy**: Do not commit `.env.local`, `data/`, or personal documents to version control.
