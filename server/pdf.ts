import type { TocEntry } from '../shared/types.ts';
import { sanitizeFilenameStem, sanitizeMetadataText } from './security.ts';

const OCR_SAMPLE_PAGES = 5;
const OCR_MIN_AVG_CHARS = 25;
const MAX_TOC_ENTRIES = 200;
const MAX_PDF_PAGE_TEXT_CHARS = 50_000;

export class PdfParseError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'PdfParseError';
    this.status = status;
  }
}

export interface PdfExtractedPage {
  section: number;
  textContent: string;
  source: 'pdf';
}

export interface PdfMetadataResult {
  pageCount: number;
  title: string;
  author: string | null;
  toc: TocEntry[];
  needsOcr: boolean;
  pages: PdfExtractedPage[];
}

interface OutlineNodeLike {
  title?: string;
  dest?: string | unknown[] | null;
  items?: OutlineNodeLike[];
}

export async function inspectPdfBuffer(
  buffer: Buffer,
  originalName: string,
): Promise<PdfMetadataResult> {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = Uint8Array.from(buffer);

  const loadingTask = pdfjsLib.getDocument({
    data,
    useWorkerFetch: false,
    useSystemFonts: true,
    verbosity: 0,
  });

  try {
    const pdf = await loadingTask.promise;
    const pageCount = pdf.numPages;

    if (!Number.isInteger(pageCount) || pageCount <= 0) {
      throw new PdfParseError('PDF contains no readable pages.');
    }

    let metaTitle: string | null = null;
    let metaAuthor: string | null = null;
    try {
      const meta = await pdf.getMetadata();
      const info = (meta?.info ?? {}) as Record<string, unknown>;
      metaTitle = sanitizeMetadataText(info.Title);
      metaAuthor = sanitizeMetadataText(info.Author);
    } catch {
      // Metadata is optional; fall back to filename stem.
    }

    // Extract plain text per page and sample first 5 pages to detect scanned/image-only PDFs.
    const pagesToSample = Math.min(pageCount, OCR_SAMPLE_PAGES);
    let totalChars = 0;
    const pages: PdfExtractedPage[] = [];
    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        const parts: string[] = [];
        for (const item of textContent.items) {
          if ('str' in item && typeof item.str === 'string') {
            if (pageNum <= pagesToSample) {
              totalChars += item.str.replace(/\s+/g, '').length;
            }
            if (item.str.trim().length > 0) {
              parts.push(item.str);
            }
          }
        }
        const normalized = parts.join(' ').replace(/\s+/g, ' ').trim();
        if (normalized.length > 0) {
          pages.push({
            section: pageNum,
            textContent: normalized.slice(0, MAX_PDF_PAGE_TEXT_CHARS),
            source: 'pdf',
          });
        }
      } finally {
        page.cleanup();
      }
    }

    const avgCharsPerPage = pagesToSample > 0 ? totalChars / pagesToSample : 0;
    const needsOcr = avgCharsPerPage < OCR_MIN_AVG_CHARS;

    const toc: TocEntry[] = [];
    try {
      const outline = (await pdf.getOutline()) as OutlineNodeLike[] | null;
      if (Array.isArray(outline) && outline.length > 0) {
        const walkOutline = async (nodes: OutlineNodeLike[], level: number): Promise<void> => {
          for (const node of nodes) {
            if (toc.length >= MAX_TOC_ENTRIES) return;
            const entryTitle = sanitizeMetadataText(node.title);
            let pageNumber: number | null = null;

            if (node.dest) {
              try {
                const resolvedDest =
                  typeof node.dest === 'string'
                    ? await pdf.getDestination(node.dest)
                    : node.dest;
                if (Array.isArray(resolvedDest) && resolvedDest[0]) {
                  const pageIndex = await pdf.getPageIndex(resolvedDest[0] as any);
                  if (Number.isInteger(pageIndex) && pageIndex >= 0 && pageIndex < pageCount) {
                    pageNumber = pageIndex + 1;
                  }
                }
              } catch {
                // Skip unresolvable outline destination.
              }
            }

            if (entryTitle && pageNumber !== null) {
              toc.push({
                title: entryTitle.slice(0, 140),
                level: Math.min(Math.max(level, 1), 6),
                section: pageNumber,
              });
            }

            if (Array.isArray(node.items) && node.items.length > 0 && toc.length < MAX_TOC_ENTRIES) {
              await walkOutline(node.items, level + 1);
            }
          }
        };

        await walkOutline(outline, 1);
      }
    } catch {
      // Outline extraction is best-effort.
    }

    return {
      pageCount,
      title: metaTitle ?? sanitizeFilenameStem(originalName),
      author: metaAuthor,
      toc,
      needsOcr,
      pages,
    };
  } catch (err) {
    if (err instanceof PdfParseError) {
      throw err;
    }
    const name = err instanceof Error ? err.name : '';
    const message = err instanceof Error ? err.message : '';
    if (name === 'PasswordException' || /password/i.test(message)) {
      throw new PdfParseError(
        'This PDF is password-protected or encrypted. Remove the password before uploading.',
      );
    }
    throw new PdfParseError(
      'Unable to parse PDF file. It may be corrupted, malformed, or unsupported.',
    );
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignore destroy errors
    }
  }
}
