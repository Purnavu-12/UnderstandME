import crypto from 'crypto';
import path from 'path';
import {
  MAX_UPLOAD_BYTES,
  type DocumentFormat,
  type TocEntry,
} from '../shared/types.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export class UploadValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'UploadValidationError';
    this.status = status;
  }
}

export interface ValidatedUpload {
  format: Extract<DocumentFormat, 'txt' | 'md'>;
  text: string;
  sha256: string;
  byteSize: number;
  title: string;
  toc: TocEntry[];
}

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sanitizeFilenameStem(originalName: string): string {
  const baseName = path.basename(originalName || '');
  const ext = path.extname(baseName);
  const withoutExt = ext
    ? baseName.slice(0, -ext.length)
    : /^\.(txt|md|markdown|pdf|epub)$/i.test(baseName)
      ? ''
      : baseName;
  const stem = withoutExt
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stem) return 'Untitled document';
  return stem.slice(0, 120);
}

export function extractMarkdownToc(markdown: string): TocEntry[] {
  const lines = markdown.split(/\r?\n/);
  const toc: TocEntry[] = [];
  let inFence = false;
  let fenceMarker = '';
  let sectionIndex = 0;

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmedStart);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceMarker = marker;
      } else if (marker === fenceMarker) {
        inFence = false;
        fenceMarker = '';
      }
      continue;
    }

    if (inFence) continue;

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmedStart);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const title = headingMatch[2].trim();
      if (title.length > 0) {
        toc.push({ title, level, section: sectionIndex });
        sectionIndex += 1;
      }
    }
  }

  return toc;
}

export function deriveTitle(
  format: Extract<DocumentFormat, 'txt' | 'md'>,
  originalName: string,
  toc: TocEntry[],
): string {
  if (format === 'md') {
    const firstH1 = toc.find((entry) => entry.level === 1);
    if (firstH1) {
      return firstH1.title.slice(0, 120);
    }
  }
  return sanitizeFilenameStem(originalName);
}

export function resolveUploadFormat(originalName: string): Extract<DocumentFormat, 'txt' | 'md'> {
  const ext = path.extname(originalName || '').toLowerCase();
  if (ext === '.txt') return 'txt';
  if (ext === '.md' || ext === '.markdown') return 'md';
  if (ext === '.pdf') {
    throw new UploadValidationError('PDF uploads are supported in M3. M1 currently accepts .txt and .md files.');
  }
  if (ext === '.epub') {
    throw new UploadValidationError('EPUB uploads are supported in M4. M1 currently accepts .txt and .md files.');
  }
  throw new UploadValidationError(
    `Unsupported file type "${ext || 'unknown'}". M1 currently accepts .txt and .md files.`,
  );
}

export function validateTextUpload(originalName: string, buffer: Buffer): ValidatedUpload {
  if (!buffer || buffer.byteLength === 0) {
    throw new UploadValidationError('Uploaded file is empty.');
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new UploadValidationError('Uploaded file exceeds the 25 MB limit.', 413);
  }

  const format = resolveUploadFormat(originalName);

  if (buffer.includes(0x00)) {
    throw new UploadValidationError(
      'Binary content detected. Only valid UTF-8 plain text and Markdown files are accepted.',
    );
  }

  let text: string;
  try {
    text = utf8Decoder.decode(buffer);
  } catch {
    throw new UploadValidationError('File must be valid UTF-8 encoded text.');
  }

  if (text.trim().length === 0) {
    throw new UploadValidationError('Uploaded file contains no readable text.');
  }

  const toc = format === 'md' ? extractMarkdownToc(text) : [];
  const title = deriveTitle(format, originalName, toc);

  return {
    format,
    text,
    sha256: computeSha256(buffer),
    byteSize: buffer.byteLength,
    title,
    toc,
  };
}
