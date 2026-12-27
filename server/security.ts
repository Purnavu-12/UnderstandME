import crypto from 'crypto';
import path from 'path';
import {
  MAX_UPLOAD_BYTES,
  type DocumentFormat,
  type TocEntry,
} from '../shared/types.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');
const PDF_HEADER_SCAN_BYTES = 1024;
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

export interface ValidatedPdfPrecheck {
  format: 'pdf';
  sha256: string;
  byteSize: number;
}

export interface ValidatedEpubPrecheck {
  format: 'epub';
  sha256: string;
  byteSize: number;
}

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function hasZipMagicBytes(buffer: Buffer): boolean {
  if (!buffer || buffer.byteLength < 4) return false;
  const isLocalFile =
    buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  const isEmptyArchive =
    buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x05 && buffer[3] === 0x06;
  return isLocalFile || isEmptyArchive;
}

export function hasPdfMagicBytes(buffer: Buffer): boolean {
  if (!buffer || buffer.byteLength < PDF_MAGIC.byteLength) return false;
  const headerSlice = buffer.subarray(0, Math.min(buffer.byteLength, PDF_HEADER_SCAN_BYTES));
  return headerSlice.indexOf(PDF_MAGIC) !== -1;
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

export function sanitizeMetadataText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 160) : null;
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

export function resolveSupportedUploadFormat(originalName: string): DocumentFormat {
  const ext = path.extname(originalName || '').toLowerCase();
  if (ext === '.txt') return 'txt';
  if (ext === '.md' || ext === '.markdown') return 'md';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.epub') return 'epub';
  throw new UploadValidationError(
    `Unsupported file type "${ext || 'unknown'}". Supported formats: .txt, .md, .pdf, and .epub.`,
  );
}

export function resolveUploadFormat(originalName: string): Extract<DocumentFormat, 'txt' | 'md'> {
  const format = resolveSupportedUploadFormat(originalName);
  if (format === 'pdf' || format === 'epub') {
    throw new UploadValidationError(`Use dedicated validator for ${format.toUpperCase()} files.`);
  }
  return format;
}

export function validateEpubUpload(originalName: string, buffer: Buffer): ValidatedEpubPrecheck {
  if (!buffer || buffer.byteLength === 0) {
    throw new UploadValidationError('Uploaded file is empty.');
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new UploadValidationError('Uploaded file exceeds the 25 MB limit.', 413);
  }
  if (path.extname(originalName || '').toLowerCase() !== '.epub') {
    throw new UploadValidationError('File must have an .epub extension.');
  }
  if (!hasZipMagicBytes(buffer)) {
    throw new UploadValidationError('Invalid EPUB file: missing ZIP archive header.');
  }
  return {
    format: 'epub',
    sha256: computeSha256(buffer),
    byteSize: buffer.byteLength,
  };
}

export function validatePdfUpload(originalName: string, buffer: Buffer): ValidatedPdfPrecheck {
  if (!buffer || buffer.byteLength === 0) {
    throw new UploadValidationError('Uploaded file is empty.');
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new UploadValidationError('Uploaded file exceeds the 25 MB limit.', 413);
  }
  if (path.extname(originalName || '').toLowerCase() !== '.pdf') {
    throw new UploadValidationError('File must have a .pdf extension.');
  }
  if (!hasPdfMagicBytes(buffer)) {
    throw new UploadValidationError(
      'Invalid PDF file: missing %PDF- header within the first 1024 bytes.',
    );
  }

  return {
    format: 'pdf',
    sha256: computeSha256(buffer),
    byteSize: buffer.byteLength,
  };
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
