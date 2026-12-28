import fs from 'fs';
import path from 'path';
import type { DocumentRecord, HighlightWithExplanations } from '../shared/types.ts';
import type { DatabaseService } from './db.ts';
import type { StorageService } from './storage.ts';

function blockquoteText(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
}

function sectionHeading(doc: DocumentRecord, section: number): string {
  if (doc.format === 'pdf') {
    return `Page ${section}`;
  }
  const tocMatch = doc.toc.find((entry) => entry.section === section);
  if (tocMatch) {
    return tocMatch.title;
  }
  return doc.format === 'epub' ? `Chapter ${section + 1}` : `Section ${section}`;
}

export function safeExportFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${slug || 'understandme-document'}-notes.md`;
}

export function safeZipFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${slug || 'understandme-document'}-study-pack.zip`;
}

export interface FormatStudyPackOptions {
  exportedAt?: string;
  assetPathMap?: Map<string, string>;
}

export function formatStudyPackMarkdown(
  doc: DocumentRecord,
  highlights: HighlightWithExplanations[],
  optionsOrExportedAt?: string | FormatStudyPackOptions,
): string {
  const exportedAt =
    typeof optionsOrExportedAt === 'string'
      ? optionsOrExportedAt
      : (optionsOrExportedAt?.exportedAt ?? new Date().toISOString());
  const assetPathMap =
    typeof optionsOrExportedAt === 'object' && optionsOrExportedAt !== null
      ? optionsOrExportedAt.assetPathMap
      : undefined;
  const lines: string[] = [];

  lines.push(`# ${doc.title} — Study Pack`);
  lines.push('');
  if (doc.author) {
    lines.push(`- **Author**: ${doc.author}`);
  }
  lines.push(`- **Format**: ${doc.format.toUpperCase()}`);
  lines.push(`- **Exported**: ${exportedAt}`);
  lines.push(`- **Highlights**: ${highlights.length}`);
  lines.push('');

  if (highlights.length === 0) {
    lines.push('_No highlights saved for this document yet._');
    lines.push('');
    return lines.join('\n');
  }

  const grouped = new Map<number, HighlightWithExplanations[]>();
  for (const h of highlights) {
    const existing = grouped.get(h.section);
    if (existing) {
      existing.push(h);
    } else {
      grouped.set(h.section, [h]);
    }
  }

  const sections = Array.from(grouped.keys()).sort((a, b) => a - b);

  for (const section of sections) {
    lines.push(`## ${sectionHeading(doc, section)}`);
    lines.push('');

    for (const h of grouped.get(section)!) {
      lines.push(blockquoteText(h.exact));
      lines.push('');

      const textExplanations = h.explanations.filter((e) => e.modality === 'text');
      for (const exp of textExplanations) {
        const levelLabel = exp.variant.charAt(0).toUpperCase() + exp.variant.slice(1);
        lines.push(`### Explanation (${levelLabel})`);
        lines.push('');
        if (exp.contentMd) {
          lines.push(exp.contentMd.trim());
          lines.push('');
        }
      }

      if (h.messages.length > 0) {
        lines.push('### Follow-up Q&A');
        lines.push('');
        for (const msg of h.messages) {
          const speaker = msg.role === 'user' ? 'Question' : 'Answer';
          lines.push(`**${speaker}:** ${msg.contentMd.trim()}`);
          lines.push('');
        }
      }

      const imageExplanations = h.explanations.filter((e) => e.modality === 'image');
      for (const img of imageExplanations) {
        const styleLabel = img.variant.charAt(0).toUpperCase() + img.variant.slice(1);
        lines.push(`### Visual (${styleLabel})`);
        lines.push('');
        if (img.assetUrl) {
          const alt = (img.contentMd || img.caption || 'Visual explanation').replace(/[\[\]]/g, '');
          const resolvedUrl = assetPathMap?.get(img.id) ?? img.assetUrl;
          lines.push(`![${alt}](${resolvedUrl})`);
          lines.push('');
        }
        if (img.caption) {
          lines.push(`*${img.caption.trim()}*`);
          lines.push('');
        }
      }

      lines.push('---');
      lines.push('');
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}

export async function buildStudyPackZipBuffer(
  doc: DocumentRecord,
  highlights: HighlightWithExplanations[],
  db: DatabaseService,
  storage: StorageService,
  exportedAt = new Date().toISOString(),
): Promise<Buffer> {
  const zipJs = await import('@zip.js/zip.js');
  zipJs.configure({ useWebWorkers: false });

  const assetPathMap = new Map<string, string>();
  const assetsToBundle: Array<{ archivePath: string; bytes: Uint8Array }> = [];

  for (const h of highlights) {
    for (const exp of h.explanations) {
      if (exp.modality !== 'image' || !exp.assetUrl) continue;
      if (assetPathMap.has(exp.id)) continue;
      const stored = db.getExplanationById(exp.id);
      if (!stored?.assetKey || !storage.exists(stored.assetKey)) continue;

      const rawExt = path.extname(stored.assetKey).toLowerCase() || '.png';
      const ext = ['.png', '.jpg', '.jpeg', '.webp'].includes(rawExt) ? rawExt : '.png';
      const archivePath = `assets/${exp.id}${ext}`;
      const absPath = storage.resolveSafePath(stored.assetKey);
      const bytes = Uint8Array.from(fs.readFileSync(absPath));

      assetPathMap.set(exp.id, `./${archivePath}`);
      assetsToBundle.push({ archivePath, bytes });
    }
  }

  const markdown = formatStudyPackMarkdown(doc, highlights, { exportedAt, assetPathMap });

  const writer = new zipJs.ZipWriter(new zipJs.Uint8ArrayWriter());
  await writer.add('notes.md', new zipJs.TextReader(markdown));
  for (const asset of assetsToBundle) {
    await writer.add(asset.archivePath, new zipJs.Uint8ArrayReader(asset.bytes));
  }
  const zipBytes = await writer.close();
  return Buffer.from(zipBytes);
}
