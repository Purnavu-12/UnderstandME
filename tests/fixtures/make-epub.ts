import { configure, TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';

export interface MakeEpubOptions {
  title?: string;
  author?: string;
  chapters?: Array<{ title: string; paragraphs: string[] }>;
  containerRootfile?: string;
  omitMimetype?: boolean;
}

export async function buildMinimalEpub(options: MakeEpubOptions = {}): Promise<Buffer> {
  configure({ useWebWorkers: false });

  const title = options.title ?? 'Systems Reading Guide';
  const author = options.author ?? 'UnderstandME Fixtures';
  const chapters = options.chapters ?? [
    {
      title: 'Chapter One: Feedback',
      paragraphs: [
        'Negative feedback regulates systems by narrowing the gap between actual and target states.',
        'Long measurement delays can turn stabilizing loops into overshoot and oscillation.',
      ],
    },
    {
      title: 'Chapter Two: Leverage Points',
      paragraphs: [
        'Changing information flows often creates deeper stability than tweaking constants.',
        'Careful readers pause whenever a causal loop becomes difficult to visualize.',
      ],
    },
  ];

  const writer = new Uint8ArrayWriter();
  const zip = new ZipWriter(writer);

  if (!options.omitMimetype) {
    await zip.add('mimetype', new TextReader('application/epub+zip'), { level: 0 });
  }

  const rootfile = options.containerRootfile ?? 'OEBPS/content.opf';
  await zip.add(
    'META-INF/container.xml',
    new TextReader(
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${rootfile}" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    ),
  );

  const manifestItems = chapters
    .map(
      (_c, idx) =>
        `<item id="ch${idx}" href="ch${idx}.xhtml" media-type="application/xhtml+xml"/>`,
    )
    .join('\n    ');
  const spineItems = chapters.map((_c, idx) => `<itemref idref="ch${idx}"/>`).join('\n    ');

  await zip.add(
    'OEBPS/content.opf',
    new TextReader(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:00000000-0000-4000-8000-000000000001</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    ${manifestItems}
  </manifest>
  <spine>
    ${spineItems}
  </spine>
</package>`,
    ),
  );

  const navLinks = chapters
    .map((c, idx) => `<li><a href="ch${idx}.xhtml">${c.title}</a></li>`)
    .join('\n        ');

  await zip.add(
    'OEBPS/nav.xhtml',
    new TextReader(
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Contents</title></head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Contents</h1>
      <ol>
        ${navLinks}
      </ol>
    </nav>
  </body>
</html>`,
    ),
  );

  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    const body = ch.paragraphs.map((p) => `    <p>${p}</p>`).join('\n');
    await zip.add(
      `OEBPS/ch${i}.xhtml`,
      new TextReader(
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>${ch.title}</title></head>
  <body>
    <h1>${ch.title}</h1>
${body}
  </body>
</html>`,
      ),
    );
  }

  await zip.close();
  return Buffer.from(await writer.getData());
}
