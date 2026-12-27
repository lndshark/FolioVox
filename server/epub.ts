import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import path from 'path';

export interface ParsedChapter {
  index: number;
  title: string;
  text: string;
  wordCount: number;
  estimatedSeconds: number;
}

export interface ParsedBook {
  title: string;
  author: string;
  description?: string;
  language: string;
  chapters: ParsedChapter[];
  coverBuffer?: Buffer;
  coverExt?: string;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  allowBooleanAttributes: true,
  trimValues: false,
});

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function getText(node: unknown): string {
  if (typeof node === 'string') return node.trim();
  if (typeof node === 'number') return String(node);
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (typeof obj['#text'] === 'string') return obj['#text'].trim();
    if (typeof obj['#text'] === 'number') return String(obj['#text']);
  }
  return '';
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&lsquo;|&rsquo;/gi, "'");
}

function htmlToPlainText(html: string): { heading?: string; text: string } {
  // Remove scripts, styles, head, svg, and comments safely using pure regex stripping
  const withoutNoise = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ');

  const headingMatch = withoutNoise.match(/<(h1|h2|h3|title)[^>]*>([\s\S]*?)<\/\1>/i);
  const rawHeading = headingMatch
    ? decodeHtmlEntities(headingMatch[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    : '';

  // Keep paragraph & line breaks readable for natural TTS pacing
  const textWithBreaks = withoutNoise
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|blockquote|section|article|tr)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(textWithBreaks);
  const normalized = decoded
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    heading: rawHeading && rawHeading.length <= 120 ? rawHeading : undefined,
    text: normalized,
  };
}

function countWords(text: string): number {
  const matches = text.match(/\S+/g);
  return matches ? matches.length : 0;
}

function estimateSeconds(words: number): number {
  // Average expressive audiobook narration pace ~150 wpm
  return Math.max(5, Math.round((words / 150) * 60));
}

function resolveZipPath(baseDir: string, relativeHref: string): string {
  const cleanHref = decodeURIComponent(relativeHref.split('#')[0]).replace(/^\/+/, '');
  const joined = baseDir ? path.posix.join(baseDir, cleanHref) : cleanHref;
  return path.posix.normalize(joined).replace(/^(\.\.\/)+/, '');
}

function getZipFileCaseInsensitive(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const direct = zip.file(targetPath);
  if (direct) return direct;
  const lower = targetPath.toLowerCase();
  for (const name of Object.keys(zip.files)) {
    if (name.toLowerCase() === lower && !zip.files[name].dir) {
      return zip.files[name];
    }
  }
  return null;
}

export async function parseEpubBuffer(buffer: Buffer, fallbackFileName: string): Promise<ParsedBook> {
  const zip = await JSZip.loadAsync(buffer);

  // Locate container.xml to find OPF rootfile
  const containerFile = getZipFileCaseInsensitive(zip, 'META-INF/container.xml');
  if (!containerFile) {
    throw new Error('Invalid EPUB: missing META-INF/container.xml');
  }

  const containerXml = await containerFile.async('string');
  const containerData = xmlParser.parse(containerXml);
  const rootfiles = toArray(containerData?.container?.rootfiles?.rootfile);
  const opfPath = String(rootfiles[0]?.['@_full-path'] || '').trim();
  if (!opfPath) {
    throw new Error('Invalid EPUB: no OPF package rootfile found');
  }

  const opfFile = getZipFileCaseInsensitive(zip, opfPath);
  if (!opfFile) {
    throw new Error(`Invalid EPUB: OPF file not found at ${opfPath}`);
  }

  const opfDir = path.posix.dirname(opfPath);
  const opfXml = await opfFile.async('string');
  const opfData = xmlParser.parse(opfXml);
  const pkg = opfData?.package || opfData?.['opf:package'] || {};
  const metadata = pkg.metadata || pkg['opf:metadata'] || {};
  const manifest = pkg.manifest || pkg['opf:manifest'] || {};
  const spine = pkg.spine || pkg['opf:spine'] || {};

  const title =
    getText(toArray(metadata['dc:title'] ?? metadata.title)[0]) ||
    path.basename(fallbackFileName, path.extname(fallbackFileName)).replace(/[_-]+/g, ' ');
  const author =
    getText(toArray(metadata['dc:creator'] ?? metadata.creator)[0]) || 'Unknown Author';
  const descriptionRaw = getText(toArray(metadata['dc:description'] ?? metadata.description)[0]);
  const description = descriptionRaw
    ? htmlToPlainText(descriptionRaw).text.slice(0, 600)
    : undefined;
  const language = getText(toArray(metadata['dc:language'] ?? metadata.language)[0]) || 'en';

  const manifestItems = toArray(manifest.item || manifest['opf:item']);
  const manifestMap = new Map<string, { href: string; mediaType: string; properties: string }>();
  let coverHref: string | undefined;
  let coverMediaType: string | undefined;

  // Check metadata cover meta tag (EPUB 2)
  const metaTags = toArray(metadata.meta || metadata['opf:meta']);
  let coverMetaId = '';
  for (const tag of metaTags) {
    if (tag && typeof tag === 'object') {
      const m = tag as Record<string, unknown>;
      if (String(m['@_name'] || '').toLowerCase() === 'cover') {
        coverMetaId = String(m['@_content'] || '');
      }
    }
  }

  for (const item of manifestItems) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = String(obj['@_id'] || '');
    const href = String(obj['@_href'] || '');
    const mediaType = String(obj['@_media-type'] || '');
    const properties = String(obj['@_properties'] || '');
    if (id && href) {
      manifestMap.set(id, { href, mediaType, properties });
      if (
        (properties.includes('cover-image') || (coverMetaId && id === coverMetaId)) &&
        mediaType.startsWith('image/')
      ) {
        coverHref = href;
        coverMediaType = mediaType;
      }
    }
  }

  // Fallback cover detection by filename/id heuristic
  if (!coverHref) {
    for (const [id, entry] of manifestMap.entries()) {
      if (entry.mediaType.startsWith('image/') && /cover/i.test(`${id} ${entry.href}`)) {
        coverHref = entry.href;
        coverMediaType = entry.mediaType;
        break;
      }
    }
  }

  let coverBuffer: Buffer | undefined;
  let coverExt: string | undefined;
  if (coverHref) {
    const resolvedCover = resolveZipPath(opfDir === '.' ? '' : opfDir, coverHref);
    const coverEntry = getZipFileCaseInsensitive(zip, resolvedCover);
    if (coverEntry) {
      coverBuffer = await coverEntry.async('nodebuffer');
      if (coverMediaType?.includes('png')) coverExt = 'png';
      else if (coverMediaType?.includes('webp')) coverExt = 'webp';
      else coverExt = 'jpg';
    }
  }

  // Try extracting chapter titles from EPUB 2 NCX or EPUB 3 nav document
  const tocTitles = new Map<string, string>();
  const ncxId = String(spine['@_toc'] || '');
  if (ncxId && manifestMap.has(ncxId)) {
    const ncxEntry = manifestMap.get(ncxId)!;
    const ncxFile = getZipFileCaseInsensitive(
      zip,
      resolveZipPath(opfDir === '.' ? '' : opfDir, ncxEntry.href),
    );
    if (ncxFile) {
      try {
        const ncxData = xmlParser.parse(await ncxFile.async('string'));
        const walkNav = (nodes: unknown[]) => {
          for (const n of nodes) {
            if (!n || typeof n !== 'object') continue;
            const obj = n as Record<string, unknown>;
            const label = getText((obj.navLabel as Record<string, unknown>)?.text);
            const src = String((obj.content as Record<string, unknown>)?.['@_src'] || '');
            if (label && src) {
              const base = src.split('#')[0].toLowerCase();
              if (!tocTitles.has(base)) tocTitles.set(base, label);
              const fileOnly = path.posix.basename(base);
              if (!tocTitles.has(fileOnly)) tocTitles.set(fileOnly, label);
            }
            if (obj.navPoint) walkNav(toArray(obj.navPoint));
          }
        };
        walkNav(toArray(ncxData?.ncx?.navMap?.navPoint));
      } catch {
        // Ignore malformed NCX and fall back to document headings
      }
    }
  }

  const spineItems = toArray(spine.itemref || spine['opf:itemref']);
  const chapters: ParsedChapter[] = [];

  for (const ref of spineItems) {
    if (!ref || typeof ref !== 'object') continue;
    const idref = String((ref as Record<string, unknown>)['@_idref'] || '');
    const entry = manifestMap.get(idref);
    if (!entry) continue;
    if (!/xhtml|html|xml/i.test(entry.mediaType)) continue;
    if (entry.properties.includes('nav')) continue;

    const fullPath = resolveZipPath(opfDir === '.' ? '' : opfDir, entry.href);
    const file = getZipFileCaseInsensitive(zip, fullPath);
    if (!file) continue;

    const html = await file.async('string');
    const { heading, text } = htmlToPlainText(html);
    const wordCount = countWords(text);
    // Skip empty or ultra-short cover/spacer documents (< 15 words)
    if (wordCount < 15) continue;

    const hrefLower = entry.href.toLowerCase();
    const tocLabel = tocTitles.get(hrefLower) || tocTitles.get(path.posix.basename(hrefLower));
    const chapterTitle = tocLabel || heading || `Chapter ${chapters.length + 1}`;

    chapters.push({
      index: chapters.length,
      title: chapterTitle,
      text,
      wordCount,
      estimatedSeconds: estimateSeconds(wordCount),
    });
  }

  if (chapters.length === 0) {
    throw new Error('Could not extract readable chapter text from this EPUB file.');
  }

  return {
    title,
    author,
    description,
    language,
    chapters,
    coverBuffer,
    coverExt,
  };
}

export function parsePlainTextBuffer(buffer: Buffer, fileName: string): ParsedBook {
  const raw = buffer.toString('utf8').replace(/\r\n/g, '\n').trim();
  const baseTitle = path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, ' ').trim();
  // Split on common chapter markers if present
  const sections = raw
    .split(/\n(?=(?:chapter|part|section)\s+(?:\d+|[ivxlcdm]+)\b)/i)
    .map((s) => s.trim())
    .filter((s) => countWords(s) >= 10);

  const rawChunks = sections.length > 0 ? sections : [raw];
  const chapters: ParsedChapter[] = rawChunks.map((chunk, index) => {
    const firstLine = chunk.split('\n')[0]?.trim() || '';
    const hasHeading = firstLine.length > 0 && firstLine.length <= 90 && /^(chapter|part|section|\d+\.)/i.test(firstLine);
    const wordCount = countWords(chunk);
    return {
      index,
      title: hasHeading ? firstLine : `Chapter ${index + 1}`,
      text: chunk,
      wordCount,
      estimatedSeconds: estimateSeconds(wordCount),
    };
  });

  if (chapters.length === 0 || chapters[0].wordCount === 0) {
    throw new Error('The uploaded text file is empty.');
  }

  return {
    title: baseTitle || 'Untitled Book',
    author: 'Local Upload',
    language: 'en',
    chapters,
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function buildSampleEpubBuffer(variant: 'voyage' | 'essay'): Promise<{
  buffer: Buffer;
  fileName: string;
}> {
  const book =
    variant === 'voyage'
      ? {
          fileName: 'the-time-machine-excerpt.epub',
          title: 'The Time Machine (Selected Chapters)',
          author: 'H. G. Wells',
          language: 'en',
          description:
            'A short public-domain excerpt prepared as a genuine multi-chapter EPUB for testing on-the-fly narration and batch conversion.',
          chapters: [
            {
              title: 'Chapter 1: The Time Traveller',
              paragraphs: [
                'The Time Traveller, for so it will be convenient to speak of him, was expounding a recondite matter to us. His grey eyes shone and twinkled, and his usually pale face was flushed and animated. The fire burned brightly, and the soft radiance of the incandescent lights in the lilies of silver caught the bubbles that flashed and passed in our glasses.',
                'You must follow me carefully. I shall have to controvert one or two ideas that are almost universally accepted. The geometry, for instance, they taught you at school is founded on a misconception.',
                'Clearly, he said, any real body must have extension in four directions: it must have Length, Breadth, Thickness, and Duration. But through a natural infirmity of the flesh, we incline to overlook this fact. There are really four dimensions, three which we call the three planes of Space, and a fourth, Time.',
              ],
            },
            {
              title: 'Chapter 2: The Machine',
              paragraphs: [
                'It was at ten o’clock today that the first of all Time Machines began its career. I gave it a last tap, tried all the screws again, put one more drop of oil on the quartz rod, and sat myself in the saddle. I suppose a suicide who holds a pistol to his skull feels much the same wonder at what will come next as I felt then.',
                'I took the starting lever in one hand and the stopping one in the other, pressed the first, and almost immediately the second. I seemed to reel; I felt a nightmare sensation of falling; and, looking round, I saw the laboratory exactly as before.',
                'Then I noted the clock. A moment before, as it seemed, it had stood at a minute or so past ten; now it was nearly half-past three. I drew a breath, set my teeth, gripped the starting lever with both hands, and went off with a thud.',
              ],
            },
            {
              title: 'Chapter 3: The Golden Age',
              paragraphs: [
                'The sun had already gone beneath the horizon and the west was flaming gold, touched with some horizontal bars of purple and crimson. Below was the valley of the Thames, in which the river lay like a band of burnished steel.',
                'I saw great and splendid architecture rising about me, more massive than any buildings of our own time, and yet, as it seemed, built of glimmer and mist. A richer green flowed up the hillside, and remained there without any winter intermission.',
                'Presently, stepping lightly from the shelter of the flowering bushes, came a figure clad in a purple tunic, gazing with calm curiosity at the brass and ivory machine resting on the lawn.',
              ],
            },
          ],
        }
      : {
          fileName: 'walden-solitude-excerpt.epub',
          title: 'Walden: Where I Lived (Excerpt)',
          author: 'Henry David Thoreau',
          language: 'en',
          description:
            'Two contemplative public-domain chapters formatted as a standard EPUB for auditioning calm, steady audiobook voices.',
          chapters: [
            {
              title: 'Chapter 1: Morning at the Pond',
              paragraphs: [
                'Every morning was a cheerful invitation to make my life of equal simplicity, and I may say innocence, with Nature herself. I have been as sincere a worshipper of Aurora as the Greeks. I got up early and bathed in the pond; that was a religious exercise, and one of the best things which I did.',
                'Morning brings back the heroic ages. I was as much affected by the faint hum of a mosquito making its invisible and unimaginable tour through my apartment at earliest dawn, when I was sitting with door and windows open, as I could be by any trumpet that ever sang of fame.',
                'We must learn to reawaken and keep ourselves awake, not by mechanical aids, but by an infinite expectation of the dawn, which does not forsake us in our soundest sleep.',
              ],
            },
            {
              title: 'Chapter 2: The Quiet House',
              paragraphs: [
                'I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived.',
                'Simplicity, simplicity, simplicity! Let your affairs be as two or three, and not a hundred or a thousand. Instead of three meals a day, if it be necessary eat but one; instead of a hundred dishes, five; and reduce other things in proportion.',
                'Time is but the stream I go a-fishing in. I drink at it; but while I drink I see the sandy bottom and detect how shallow it is. Its thin current slides away, but eternity remains.',
              ],
            },
          ],
        };

  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );

  const manifestItems = book.chapters
    .map(
      (_, i) =>
        `    <item id="ch${i + 1}" href="chapter-${i + 1}.xhtml" media-type="application/xhtml+xml"/>`,
    )
    .join('\n');
  const spineItems = book.chapters
    .map((_, i) => `    <itemref idref="ch${i + 1}"/>`)
    .join('\n');
  const navPoints = book.chapters
    .map(
      (ch, i) => `    <navPoint id="np-${i + 1}" playOrder="${i + 1}">
      <navLabel><text>${escapeXml(ch.title)}</text></navLabel>
      <content src="chapter-${i + 1}.xhtml"/>
    </navPoint>`,
    )
    .join('\n');

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">foliovox-sample-${variant}</dc:identifier>
    <dc:title>${escapeXml(book.title)}</dc:title>
    <dc:creator>${escapeXml(book.author)}</dc:creator>
    <dc:language>${escapeXml(book.language)}</dc:language>
    <dc:description>${escapeXml(book.description)}</dc:description>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
${manifestItems}
  </manifest>
  <spine toc="ncx">
${spineItems}
  </spine>
</package>`,
  );

  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="foliovox-sample-${variant}"/>
  </head>
  <docTitle><text>${escapeXml(book.title)}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>`,
  );

  book.chapters.forEach((ch, i) => {
    const body = ch.paragraphs.map((p) => `  <p>${escapeXml(p)}</p>`).join('\n');
    zip.file(
      `OEBPS/chapter-${i + 1}.xhtml`,
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escapeXml(ch.title)}</title></head>
<body>
  <h1>${escapeXml(ch.title)}</h1>
${body}
</body>
</html>`,
    );
  });

  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  return { buffer, fileName: book.fileName };
}
