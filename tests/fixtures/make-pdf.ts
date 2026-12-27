/**
 * Minimal pure-TypeScript PDF 1.4 fixture builder with accurate byte offsets
 * and xref table. Generates clean selectable-text or blank/scanned-style PDFs
 * without committing opaque binary blobs.
 */
function escapePdfString(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export interface BuildPdfOptions {
  pages: string[][];
  title?: string;
  author?: string;
}

export function buildMinimalPdf(options: BuildPdfOptions): Buffer {
  const { pages, title, author } = options;
  const objects: string[] = [];

  const addObject = (body: string): number => {
    objects.push(body);
    return objects.length; // 1-indexed PDF object number
  };

  const catalogId = addObject(''); // placeholder 1
  const pagesId = addObject(''); // placeholder 2
  const fontId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const pageIds: number[] = [];
  for (const lines of pages) {
    const streamCommands: string[] = [];
    if (lines.length > 0) {
      streamCommands.push('BT', '/F1 12 Tf', '50 740 Td', '18 TL');
      lines.forEach((line, idx) => {
        if (idx === 0) {
          streamCommands.push(`(${escapePdfString(line)}) Tj`);
        } else {
          streamCommands.push(`T* (${escapePdfString(line)}) Tj`);
        }
      });
      streamCommands.push('ET');
    }
    const stream = streamCommands.join('\n');
    const contentId = addObject(
      `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`,
    );
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  let infoRef = '';
  if (title || author) {
    const parts: string[] = [];
    if (title) parts.push(`/Title (${escapePdfString(title)})`);
    if (author) parts.push(`/Author (${escapePdfString(author)})`);
    const infoId = addObject(`<< ${parts.join(' ')} >>`);
    infoRef = `/Info ${infoId} 0 R`;
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets: number[] = [0];
  let cursor = chunks[0].byteLength;

  objects.forEach((body, idx) => {
    offsets.push(cursor);
    const chunk = Buffer.from(`${idx + 1} 0 obj\n${body}\nendobj\n`, 'ascii');
    chunks.push(chunk);
    cursor += chunk.byteLength;
  });

  const xrefStart = cursor;
  const xrefLines = [`xref`, `0 ${objects.length + 1}`, `0000000000 65535 f `];
  for (let i = 1; i <= objects.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer = [
    ...xrefLines,
    'trailer',
    `<< /Size ${objects.length + 1} /Root ${catalogId} 0 R ${infoRef} >>`,
    'startxref',
    String(xrefStart),
    '%%EOF\n',
  ].join('\n');

  chunks.push(Buffer.from(trailer, 'ascii'));
  return Buffer.concat(chunks);
}
