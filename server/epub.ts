import path from 'path';
import type { TocEntry } from '../shared/types.ts';
import { sanitizeFilenameStem, sanitizeMetadataText } from './security.ts';

const MAX_EPUB_ENTRIES = 5000;
const MAX_EPUB_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const MAX_TOC_ENTRIES = 200;
const MAX_EPUB_CHAPTER_TEXT_CHARS = 100_000;

export class EpubParseError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'EpubParseError';
    this.status = status;
  }
}

export interface EpubExtractedPage {
  section: number;
  textContent: string;
  source: 'epub';
}

export interface EpubMetadataResult {
  pageCount: number; // spine item count
  title: string;
  author: string | null;
  toc: TocEntry[];
  pages: EpubExtractedPage[];
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function stripTags(raw: string): string {
  const withoutBlocks = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  return decodeXmlEntities(withoutBlocks.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function normalizeArchivePath(rawPath: string): string {
  const decoded = decodeURIComponent(rawPath.split('#')[0].split('?')[0]);
  if (
    decoded.includes('\0') ||
    decoded.includes('\\') ||
    decoded.startsWith('/') ||
    /^[a-zA-Z]:/.test(decoded)
  ) {
    throw new EpubParseError('Invalid archive path inside EPUB metadata.');
  }
  const normalized = path.posix.normalize(decoded);
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new EpubParseError('EPUB metadata contains disallowed path traversal.');
  }
  return normalized.replace(/^\.\//, '');
}

function resolveRelativeArchivePath(baseFile: string, href: string): string | null {
  try {
    const cleanHref = decodeURIComponent(href.split('#')[0].split('?')[0]).trim();
    if (!cleanHref || cleanHref.includes('\0') || cleanHref.includes('\\')) return null;
    if (/^[a-z]+:/i.test(cleanHref)) return null;
    const baseDir = path.posix.dirname(baseFile);
    const joined = baseDir === '.' ? cleanHref : path.posix.join(baseDir, cleanHref);
    const normalized = path.posix.normalize(joined);
    if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
      return null;
    }
    return normalized.replace(/^\.\//, '');
  } catch {
    return null;
  }
}

function getAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = re.exec(tag);
  return match ? decodeXmlEntities(match[1] ?? match[2] ?? '') : null;
}

function extractFirstTagText(xml: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i');
  const match = re.exec(xml);
  return match ? sanitizeMetadataText(stripTags(match[1])) : null;
}

function parseNavToc(
  navXhtml: string,
  navPath: string,
  spineIndexByPath: Map<string, number>,
): TocEntry[] {
  const tocNavMatch = /<nav\b[^>]*\bepub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(
    navXhtml,
  );
  const sectionHtml = tocNavMatch ? tocNavMatch[1] : navXhtml;
  const entries: TocEntry[] = [];

  // Track simple nesting depth via <ol> open/close tags
  const tokenRe = /<ol\b[^>]*>|<\/ol>|<a\b[^>]*>[\s\S]*?<\/a>/gi;
  let depth = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(sectionHtml)) !== null) {
    const token = match[0];
    if (/^<ol\b/i.test(token)) {
      depth += 1;
      continue;
    }
    if (/^<\/ol>/i.test(token)) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (entries.length >= MAX_TOC_ENTRIES) break;

    const href = getAttr(token, 'href');
    const title = sanitizeMetadataText(stripTags(token));
    if (!href || !title) continue;

    const resolved = resolveRelativeArchivePath(navPath, href);
    const spineIndex = resolved ? spineIndexByPath.get(resolved) : undefined;
    if (spineIndex !== undefined) {
      entries.push({
        title: title.slice(0, 140),
        level: Math.min(Math.max(depth, 1), 6),
        section: spineIndex,
      });
    }
  }

  return entries;
}

function parseNcxToc(
  ncxXml: string,
  ncxPath: string,
  spineIndexByPath: Map<string, number>,
): TocEntry[] {
  const entries: TocEntry[] = [];
  const tokenRe = /<navPoint\b[^>]*>|<\/navPoint>|<navLabel\b[^>]*>[\s\S]*?<\/navLabel>|<content\b[^>]*\/?>/gi;
  const stack: Array<{ title: string | null; src: string | null; level: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(ncxXml)) !== null) {
    const token = match[0];
    if (/^<navPoint\b/i.test(token)) {
      stack.push({ title: null, src: null, level: Math.min(Math.max(stack.length + 1, 1), 6) });
      continue;
    }
    if (/^<navLabel\b/i.test(token)) {
      const current = stack[stack.length - 1];
      if (current && !current.title) {
        current.title = extractFirstTagText(token, 'text');
      }
      continue;
    }
    if (/^<content\b/i.test(token)) {
      const current = stack[stack.length - 1];
      if (current && !current.src) {
        current.src = getAttr(token, 'src');
      }
      continue;
    }
    if (/^<\/navPoint>/i.test(token)) {
      const finished = stack.pop();
      if (finished?.title && finished.src && entries.length < MAX_TOC_ENTRIES) {
        const resolved = resolveRelativeArchivePath(ncxPath, finished.src);
        const spineIndex = resolved ? spineIndexByPath.get(resolved) : undefined;
        if (spineIndex !== undefined) {
          entries.push({
            title: finished.title.slice(0, 140),
            level: finished.level,
            section: spineIndex,
          });
        }
      }
    }
  }

  return entries;
}

export async function inspectEpubBuffer(
  buffer: Buffer,
  originalName: string,
): Promise<EpubMetadataResult> {
  const zipJs = await import('@zip.js/zip.js');
  zipJs.configure({ useWebWorkers: false });

  const reader = new zipJs.ZipReader(new zipJs.Uint8ArrayReader(Uint8Array.from(buffer)));

  try {
    let entries;
    try {
      entries = await reader.getEntries();
    } catch {
      throw new EpubParseError('Unable to read EPUB archive. File may be corrupted.');
    }

    if (entries.length === 0) {
      throw new EpubParseError('EPUB archive is empty.');
    }
    if (entries.length > MAX_EPUB_ENTRIES) {
      throw new EpubParseError(`EPUB exceeds maximum entry limit (${MAX_EPUB_ENTRIES}).`);
    }

    let totalUncompressed = 0;
    const entryMap = new Map<string, (typeof entries)[number]>();
    for (const entry of entries) {
      totalUncompressed += Number(entry.uncompressedSize) || 0;
      if (totalUncompressed > MAX_EPUB_UNCOMPRESSED_BYTES) {
        throw new EpubParseError('EPUB exceeds maximum uncompressed size limit (100 MB).');
      }
      if (!entry.filename.includes('\0') && !entry.filename.includes('\\')) {
        entryMap.set(entry.filename, entry);
      }
    }

    const readTextEntry = async (archivePath: string): Promise<string | null> => {
      const entry = entryMap.get(archivePath);
      if (!entry || entry.directory || typeof entry.getData !== 'function') return null;
      return entry.getData(new zipJs.TextWriter());
    };

    const mimeText = await readTextEntry('mimetype');
    if (!mimeText || mimeText.trim() !== 'application/epub+zip') {
      throw new EpubParseError('Invalid EPUB: missing or invalid mimetype entry.');
    }

    const containerXml = await readTextEntry('META-INF/container.xml');
    if (!containerXml) {
      throw new EpubParseError('Invalid EPUB: missing META-INF/container.xml.');
    }

    const rootfileMatch = /<rootfile\b[^>]*>/i.exec(containerXml);
    const rawOpfPath = rootfileMatch ? getAttr(rootfileMatch[0], 'full-path') : null;
    if (!rawOpfPath) {
      throw new EpubParseError('Invalid EPUB: container.xml does not specify a rootfile path.');
    }

    const opfPath = normalizeArchivePath(rawOpfPath);
    const opfXml = await readTextEntry(opfPath);
    if (!opfXml) {
      throw new EpubParseError('Invalid EPUB: OPF package document not found.');
    }

    const title = extractFirstTagText(opfXml, 'dc:title') ?? sanitizeFilenameStem(originalName);
    const author = extractFirstTagText(opfXml, 'dc:creator');

    // Parse manifest items
    const manifestById = new Map<string, { href: string; mediaType: string; properties: string }>();
    let navPath: string | null = null;
    let ncxPath: string | null = null;

    const itemRe = /<item\b[^>]*\/?>/gi;
    let itemMatch: RegExpExecArray | null;
    while ((itemMatch = itemRe.exec(opfXml)) !== null) {
      const tag = itemMatch[0];
      const id = getAttr(tag, 'id');
      const href = getAttr(tag, 'href');
      const mediaType = (getAttr(tag, 'media-type') || '').toLowerCase();
      const properties = (getAttr(tag, 'properties') || '').toLowerCase();
      if (!id || !href) continue;

      const resolved = resolveRelativeArchivePath(opfPath, href);
      if (!resolved) continue;

      manifestById.set(id, { href: resolved, mediaType, properties });
      if (properties.split(/\s+/).includes('nav')) {
        navPath = resolved;
      }
      if (mediaType === 'application/x-dtbncx+xml') {
        ncxPath = resolved;
      }
    }

    // Parse spine order
    const spineMatch = /<spine\b([^>]*)>([\s\S]*?)<\/spine>/i.exec(opfXml);
    if (!spineMatch) {
      throw new EpubParseError('Invalid EPUB: OPF missing <spine> element.');
    }
    const spineTocAttr = getAttr(`<spine ${spineMatch[1]}>`, 'toc');
    if (!ncxPath && spineTocAttr) {
      ncxPath = manifestById.get(spineTocAttr)?.href ?? null;
    }

    const spinePaths: string[] = [];
    const spineIndexByPath = new Map<string, number>();
    const itemRefRe = /<itemref\b[^>]*\/?>/gi;
    let refMatch: RegExpExecArray | null;
    while ((refMatch = itemRefRe.exec(spineMatch[2])) !== null) {
      const idref = getAttr(refMatch[0], 'idref');
      if (!idref) continue;
      const item = manifestById.get(idref);
      if (!item) continue;
      const idx = spinePaths.length;
      spinePaths.push(item.href);
      if (!spineIndexByPath.has(item.href)) {
        spineIndexByPath.set(item.href, idx);
      }
    }

    if (spinePaths.length === 0) {
      throw new EpubParseError('Invalid EPUB: spine contains no readable chapters.');
    }

    let toc: TocEntry[] = [];
    if (navPath) {
      const navText = await readTextEntry(navPath);
      if (navText) {
        toc = parseNavToc(navText, navPath, spineIndexByPath);
      }
    }
    if (toc.length === 0 && ncxPath) {
      const ncxText = await readTextEntry(ncxPath);
      if (ncxText) {
        toc = parseNcxToc(ncxText, ncxPath, spineIndexByPath);
      }
    }

    const pages: EpubExtractedPage[] = [];
    for (let idx = 0; idx < spinePaths.length; idx += 1) {
      const chapterHtml = await readTextEntry(spinePaths[idx]);
      if (!chapterHtml) continue;
      const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(chapterHtml);
      const plain = stripTags(bodyMatch ? bodyMatch[1] : chapterHtml);
      if (plain.length > 0) {
        pages.push({
          section: idx,
          textContent: plain.slice(0, MAX_EPUB_CHAPTER_TEXT_CHARS),
          source: 'epub',
        });
      }
    }

    return {
      pageCount: spinePaths.length,
      title,
      author,
      toc,
      pages,
    };
  } catch (err) {
    if (err instanceof EpubParseError) {
      throw err;
    }
    throw new EpubParseError('Unable to parse EPUB archive. It may be corrupted or invalid.');
  } finally {
    try {
      await reader.close();
    } catch {
      // ignore close errors
    }
  }
}
