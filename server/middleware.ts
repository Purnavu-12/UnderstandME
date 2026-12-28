import type { NextFunction, Request, Response } from 'express';

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const result = new Set<string>();
  if (!raw) return result;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      result.add(new URL(trimmed).origin.toLowerCase());
    } catch {
      // ignore malformed entries
    }
  }
  return result;
}

function extractRequestHostname(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const trimmed = hostHeader.trim();
  if (!trimmed) return null;
  try {
    return new URL(`http://${trimmed}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function securityHeadersMiddleware(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

export function createCsrfOriginGuard(allowedOriginsRaw = process.env.ALLOWED_ORIGINS) {
  const allowlist = parseAllowedOrigins(allowedOriginsRaw);

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const originHeader = req.get('origin');
    const secFetchSite = req.get('sec-fetch-site')?.trim().toLowerCase();

    let normalizedOrigin: string | null = null;
    let originHostname: string | null = null;
    if (originHeader !== undefined) {
      const trimmedOrigin = originHeader.trim();
      if (trimmedOrigin === '' || trimmedOrigin.toLowerCase() === 'null') {
        res.status(403).json({ error: 'Cross-origin request blocked.' });
        return;
      }
      try {
        const parsed = new URL(trimmedOrigin);
        normalizedOrigin = parsed.origin.toLowerCase();
        originHostname = parsed.hostname.toLowerCase();
      } catch {
        res.status(403).json({ error: 'Invalid Origin header.' });
        return;
      }
    }

    const isAllowlisted = normalizedOrigin !== null && allowlist.has(normalizedOrigin);

    if (secFetchSite === 'cross-site' && !isAllowlisted) {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return;
    }

    if (originHostname !== null && !isAllowlisted) {
      const reqHostname = extractRequestHostname(req.get('host'));
      if (!reqHostname || originHostname !== reqHostname) {
        res.status(403).json({ error: 'Cross-origin request blocked.' });
        return;
      }
    }

    next();
  };
}

export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const errObj = err as { type?: string; status?: number; statusCode?: number } | null;
  const isMalformedJson =
    (err instanceof SyntaxError && errObj !== null && 'body' in err) ||
    errObj?.type === 'entity.parse.failed';

  if (isMalformedJson) {
    res.status(400).json({ error: 'Malformed JSON request body.' });
    return;
  }

  if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
    res.status(413).json({ error: 'Request payload is too large.' });
    return;
  }

  console.error('Unhandled API error:', err);
  res.status(500).json({ error: 'Internal server error.' });
}
