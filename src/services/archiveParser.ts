import JSZip from 'jszip';
import type { BookChapter } from '../types/nocturne';

export interface ParsedEpubResult {
  title: string;
  author: string;
  description: string;
  coverDataUrl?: string;
  chapters: BookChapter[];
}

export interface ParsedCbzResult {
  pageNames: string[];
  coverDataUrl?: string;
}

function resolveRelativePath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0].split('?')[0]);
  if (!baseDir) return cleanHref.replace(/^\/+/, '');
  const parts = (baseDir + '/' + cleanHref).split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

function extractParagraphsFromXhtml(xhtml: string): { heading?: string; paragraphs: string[] } {
  const parser = new DOMParser();
  let doc = parser.parseFromString(xhtml, 'application/xhtml+xml');
  if (doc.querySelector('parsererror')) {
    doc = parser.parseFromString(xhtml, 'text/html');
  }

  doc.querySelectorAll('script, style, svg, head').forEach((el) => el.remove());

  const hEl = doc.querySelector('h1, h2, h3, title');
  const heading = hEl?.textContent?.replace(/\s+/g, ' ').trim() || undefined;

  const paragraphs: string[] = [];
  const blocks = doc.querySelectorAll('p, h1, h2, h3, h4, blockquote, li');
  blocks.forEach((el) => {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text && text.length > 1) {
      paragraphs.push(text);
    }
  });

  if (paragraphs.length === 0 && doc.body) {
    const raw = (doc.body.textContent || '')
      .split(/\n{2,}/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter((s) => s.length > 0);
    paragraphs.push(...raw);
  }

  return { heading, paragraphs };
}

export async function parseEpubBlob(blob: Blob, fallbackTitle = 'Untitled EPUB'): Promise<ParsedEpubResult> {
  const zip = await JSZip.loadAsync(blob);

  // 1. Locate OPF path via META-INF/container.xml
  let opfPath = '';
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('text');
    const cDoc = new DOMParser().parseFromString(containerXml, 'application/xml');
    const rootfile = cDoc.querySelector('rootfile');
    opfPath = rootfile?.getAttribute('full-path') || '';
  }

  if (!opfPath || !zip.file(opfPath)) {
    const anyOpf = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.opf'));
    if (anyOpf) opfPath = anyOpf;
  }

  if (!opfPath || !zip.file(opfPath)) {
    throw new Error('Invalid EPUB: missing package OPF.');
  }

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const opfText = await zip.file(opfPath)!.async('text');
  const opfDoc = new DOMParser().parseFromString(opfText, 'application/xml');

  const getMetaText = (selector: string) =>
    opfDoc.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() || '';

  const title = getMetaText('metadata > title, title') || fallbackTitle;
  const author = getMetaText('metadata > creator, creator') || 'Unknown Author';
  const description = getMetaText('metadata > description, description') || '';

  // 2. Build manifest map
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  opfDoc.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    const mediaType = item.getAttribute('media-type') || '';
    const properties = item.getAttribute('properties') || '';
    if (id && href) {
      manifest.set(id, { href, mediaType, properties });
    }
  });

  // 3. Extract cover image if present
  let coverDataUrl: string | undefined;
  const coverMetaId = opfDoc.querySelector('metadata > meta[name="cover"]')?.getAttribute('content') || '';
  let coverHref = coverMetaId ? manifest.get(coverMetaId)?.href : undefined;
  if (!coverHref) {
    for (const [, entry] of manifest.entries()) {
      if (entry.properties.split(/\s+/).includes('cover-image')) {
        coverHref = entry.href;
        break;
      }
    }
  }
  if (!coverHref) {
    for (const [id, entry] of manifest.entries()) {
      if (
        entry.mediaType.startsWith('image/') &&
        (id.toLowerCase().includes('cover') || entry.href.toLowerCase().includes('cover'))
      ) {
        coverHref = entry.href;
        break;
      }
    }
  }
  if (coverHref) {
    const fullCoverPath = resolveRelativePath(opfDir, coverHref);
    const coverFile = zip.file(fullCoverPath);
    if (coverFile) {
      const coverBuf = await coverFile.async('blob');
      const typedBlob = new Blob([coverBuf], { type: 'image/jpeg' });
      coverDataUrl = await blobToDataUrl(typedBlob);
    }
  }

  // 4. Parse TOC labels from NCX or NAV
  const tocLabels = new Map<string, string>();
  const ncxId = opfDoc.querySelector('spine')?.getAttribute('toc') || '';
  const ncxItem =
    (ncxId ? manifest.get(ncxId) : undefined) ||
    Array.from(manifest.values()).find((m) => m.mediaType === 'application/x-dtbncx+xml');

  if (ncxItem) {
    const ncxPath = resolveRelativePath(opfDir, ncxItem.href);
    const ncxFile = zip.file(ncxPath);
    if (ncxFile) {
      const ncxText = await ncxFile.async('text');
      const ncxDoc = new DOMParser().parseFromString(ncxText, 'application/xml');
      const ncxDir = ncxPath.includes('/') ? ncxPath.slice(0, ncxPath.lastIndexOf('/')) : '';
      ncxDoc.querySelectorAll('navPoint').forEach((np) => {
        const label = np.querySelector('navLabel > text')?.textContent?.replace(/\s+/g, ' ').trim();
        const src = np.querySelector('content')?.getAttribute('src');
        if (label && src) {
          tocLabels.set(resolveRelativePath(ncxDir, src), label);
        }
      });
    }
  }

  // EPUB3 nav fallback
  if (tocLabels.size === 0) {
    const navItem = Array.from(manifest.values()).find((m) =>
      m.properties.split(/\s+/).includes('nav')
    );
    if (navItem) {
      const navPath = resolveRelativePath(opfDir, navItem.href);
      const navFile = zip.file(navPath);
      if (navFile) {
        const navText = await navFile.async('text');
        const navDoc = new DOMParser().parseFromString(navText, 'text/html');
        const navDir = navPath.includes('/') ? navPath.slice(0, navPath.lastIndexOf('/')) : '';
        navDoc.querySelectorAll('nav a[href]').forEach((a) => {
          const label = a.textContent?.replace(/\s+/g, ' ').trim();
          const href = a.getAttribute('href');
          if (label && href) {
            tocLabels.set(resolveRelativePath(navDir, href), label);
          }
        });
      }
    }
  }

  // 5. Read spine chapters in order
  const spineIds: string[] = [];
  opfDoc.querySelectorAll('spine > itemref').forEach((ref) => {
    const idref = ref.getAttribute('idref');
    if (idref) spineIds.push(idref);
  });

  const chapters: BookChapter[] = [];
  let idx = 0;
  for (const idref of spineIds) {
    const entry = manifest.get(idref);
    if (!entry) continue;
    const fullPath = resolveRelativePath(opfDir, entry.href);
    const file = zip.file(fullPath);
    if (!file) continue;
    const html = await file.async('text');
    const { heading, paragraphs } = extractParagraphsFromXhtml(html);
    if (paragraphs.length === 0) continue;
    idx += 1;
    const chapterTitle = tocLabels.get(fullPath) || heading || `Chapter ${idx}`;
    chapters.push({
      id: `ch-${idx}-${idref}`,
      title: chapterTitle,
      paragraphs,
    });
  }

  if (chapters.length === 0) {
    throw new Error('No readable chapters found inside EPUB.');
  }

  return {
    title,
    author,
    description,
    coverDataUrl,
    chapters,
  };
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

export async function inspectCbzBlob(blob: Blob): Promise<ParsedCbzResult> {
  const zip = await JSZip.loadAsync(blob);
  const pageNames = Object.keys(zip.files)
    .filter((name) => {
      const entry = zip.files[name];
      if (!entry || entry.dir) return false;
      if (name.startsWith('__MACOSX/') || name.split('/').some((p) => p.startsWith('.'))) return false;
      return IMAGE_EXT_RE.test(name);
    })
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  let coverDataUrl: string | undefined;
  if (pageNames.length > 0) {
    const firstFile = zip.file(pageNames[0]);
    if (firstFile) {
      const firstBlob = await firstFile.async('blob');
      coverDataUrl = await blobToDataUrl(firstBlob);
    }
  }

  return { pageNames, coverDataUrl };
}

export async function extractCbzPageUrls(blob: Blob): Promise<string[]> {
  const zip = await JSZip.loadAsync(blob);
  const pageNames = Object.keys(zip.files)
    .filter((name) => {
      const entry = zip.files[name];
      if (!entry || entry.dir) return false;
      if (name.startsWith('__MACOSX/') || name.split('/').some((p) => p.startsWith('.'))) return false;
      return IMAGE_EXT_RE.test(name);
    })
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  const urls: string[] = [];
  for (const name of pageNames) {
    const file = zip.file(name);
    if (!file) continue;
    const imgBlob = await file.async('blob');
    urls.push(URL.createObjectURL(imgBlob));
  }
  return urls;
}

export function probeAudioDurationSeconds(fileOrBlob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(fileOrBlob);
    const audio = new Audio();
    const cleanup = () => {
      URL.revokeObjectURL(url);
      audio.src = '';
    };
    audio.addEventListener('loadedmetadata', () => {
      const dur = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
      cleanup();
      resolve(dur);
    });
    audio.addEventListener('error', () => {
      cleanup();
      resolve(0);
    });
    audio.src = url;
  });
}
