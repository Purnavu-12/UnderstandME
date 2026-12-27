import type { DocumentRecord, HighlightWithExplanations } from '../shared/types.ts';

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

export function formatStudyPackMarkdown(
  doc: DocumentRecord,
  highlights: HighlightWithExplanations[],
  exportedAt = new Date().toISOString(),
): string {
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
          lines.push(`![${alt}](${img.assetUrl})`);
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
