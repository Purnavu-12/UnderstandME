import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES } from '../shared/types.ts';
import {
  extractMarkdownToc,
  isValidUuid,
  sanitizeFilenameStem,
  UploadValidationError,
  validateTextUpload,
} from './security.ts';

describe('server/security', () => {
  it('validates UTF-8 .txt uploads and derives sanitized title', () => {
    const buffer = Buffer.from('Hello UnderstandME reading world.\n\nSecond paragraph.', 'utf-8');
    const result = validateTextUpload('my_great-notes_01.txt', buffer);

    expect(result.format).toBe('txt');
    expect(result.title).toBe('my great notes 01');
    expect(result.byteSize).toBe(buffer.byteLength);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.toc).toEqual([]);
  });

  it('extracts Markdown TOC while ignoring headings in fenced code blocks and derives H1 title', () => {
    const md = [
      '# Field Guide to Reading',
      '',
      'Intro paragraph.',
      '',
      '```markdown',
      '# Not a heading',
      '## Also ignored',
      '```',
      '',
      '## Chapter One',
      '### Section A',
      '~~~sh',
      '# shell comment ignored',
      '~~~',
      '## Chapter Two #',
    ].join('\n');

    const result = validateTextUpload('fallback-name.md', Buffer.from(md, 'utf-8'));
    expect(result.format).toBe('md');
    expect(result.title).toBe('Field Guide to Reading');
    expect(result.toc).toEqual([
      { title: 'Field Guide to Reading', level: 1, section: 0 },
      { title: 'Chapter One', level: 2, section: 1 },
      { title: 'Section A', level: 3, section: 2 },
      { title: 'Chapter Two', level: 2, section: 3 },
    ]);
    expect(extractMarkdownToc('No headings here')).toEqual([]);
  });

  it('rejects .pdf and .epub with explicit M3/M4 messages', () => {
    expect(() => validateTextUpload('book.pdf', Buffer.from('%PDF-1.7'))).toThrow(/M3/);
    expect(() => validateTextUpload('book.epub', Buffer.from('PK'))).toThrow(/M4/);
    expect(() => validateTextUpload('notes.docx', Buffer.from('hello'))).toThrow(
      UploadValidationError,
    );
  });

  it('rejects binary null-byte files disguised as .txt or .md', () => {
    const fakeTxt = Buffer.from([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x00, 0x57, 0x6f, 0x72, 0x6c, 0x64]);
    expect(() => validateTextUpload('binary.txt', fakeTxt)).toThrow(/Binary content/i);
    expect(() => validateTextUpload('binary.md', fakeTxt)).toThrow(/Binary content/i);
  });

  it('rejects invalid UTF-8 byte sequences', () => {
    const invalidUtf8 = Buffer.from([0xff, 0xfe, 0x80, 0x81]);
    expect(() => validateTextUpload('bad-encoding.txt', invalidUtf8)).toThrow(/UTF-8/i);
  });

  it('rejects empty, whitespace-only, and oversized files', () => {
    expect(() => validateTextUpload('empty.txt', Buffer.alloc(0))).toThrow(/empty/i);
    expect(() => validateTextUpload('blank.md', Buffer.from('   \n\t  '))).toThrow(/no readable text/i);

    const oversized = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x61);
    try {
      validateTextUpload('huge.txt', oversized);
      expect.unreachable('Expected UploadValidationError for oversized file');
    } catch (err) {
      expect(err).toBeInstanceOf(UploadValidationError);
      expect((err as UploadValidationError).status).toBe(413);
    }
  });

  it('sanitizes filenames and validates UUIDs', () => {
    expect(sanitizeFilenameStem('../../secret_folder/my__doc.md')).toBe('my doc');
    expect(sanitizeFilenameStem('.txt')).toBe('Untitled document');
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('../550e8400-e29b-41d4-a716-446655440000')).toBe(false);
    expect(isValidUuid('not-a-uuid')).toBe(false);
  });
});
