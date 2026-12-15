import JSZip from 'jszip';
import type { BookChapter } from '../types/nocturne';
import { sanitizeReaderHtml } from '../lib/sanitizeHtml';

export interface ParsedEpubResult {
  title: string;
  author: string;
  description: string;
  coverDataUrl?: string;
  chapters: BookChapter[];
  blobUrls: string[];
  isImageHeavy: boolean;
}

export interface ParsedCbzResult {
  pageNames: string[];
  coverDataUrl?: string;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp|svg)$/i;

function guessImageMime(path: string, fallback = 'image/jpeg'): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return fallback;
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

function getXmlMetadataText(doc: Document, localNames: string[]): string {
  for (const name of localNames) {
    // 1. Namespace-aware lookup (handles dc:title, dc:creator, etc.)
    const nsEls = doc.getElementsByTagNameNS('*', name);
    for (let i = 0; i < nsEls.length; i += 1) {
      const text = nsEls[i]?.textContent?.replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
    // 2. Fallback direct tag name lookup
    const tagEls = doc.getElementsByTagName(name);
    for (let i = 0; i < tagEls.length; i += 1) {
      const text = tagEls[i]?.textContent?.replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
  }
  return '';
}

function sanitizeAndResolveXhtml(
  xhtml: string,
  chapterDir: string,
  resolveBlobUrl: (zipPath: string, mimeHint?: string) => Promise<string | null>
): Promise<{
  heading?: string;
  paragraphs: string[];
  html: string;
  isImageHeavy: boolean;
}> {
  return (async () => {
    const parser = new DOMParser();
    let doc = parser.parseFromString(xhtml, 'application/xhtml+xml');
    if (doc.querySelector('parsererror')) {
      doc = parser.parseFromString(xhtml, 'text/html');
    }

    // Remove dangerous or non-body elements
    doc
      .querySelectorAll('script, iframe, object, embed, link, meta, style, head, title')
      .forEach((el) => el.remove());

    // Strip inline event handlers & javascript: URLs
    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if (
          (name === 'href' || name === 'src' || name === 'xlink:href') &&
          val.startsWith('javascript:')
        ) {
          el.removeAttribute(attr.name);
        }
      }
    });

    const hEl = doc.querySelector('h1, h2, h3');
    const heading = hEl?.textContent?.replace(/\s+/g, ' ').trim() || undefined;

    // Resolve all <img> src attributes inside the ZIP
    let imageCount = 0;
    const imgEls = Array.from(doc.querySelectorAll('img'));
    for (const img of imgEls) {
      const src = img.getAttribute('src') || '';
      if (!src || src.startsWith('data:') || src.startsWith('blob:') || /^https?:\/\//i.test(src)) {
        if (src) imageCount += 1;
        continue;
      }
      const zipPath = resolveRelativePath(chapterDir, src);
      const blobUrl = await resolveBlobUrl(zipPath);
      if (blobUrl) {
        img.setAttribute('src', blobUrl);
        img.setAttribute('loading', 'lazy');
        imageCount += 1;
      }
    }

    // Resolve all SVG <image xlink:href="..."> and <image href="...">
    const svgImages = Array.from(doc.querySelectorAll('image'));
    for (const svgImg of svgImages) {
      const href =
        svgImg.getAttribute('xlink:href') ||
        svgImg.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
        svgImg.getAttribute('href') ||
        '';
      if (!href || href.startsWith('data:') || href.startsWith('blob:') || /^https?:\/\//i.test(href)) {
        if (href) imageCount += 1;
        continue;
      }
      const zipPath = resolveRelativePath(chapterDir, href);
      const blobUrl = await resolveBlobUrl(zipPath);
      if (blobUrl) {
        svgImg.setAttribute('href', blobUrl);
        svgImg.setAttribute('xlink:href', blobUrl);
        imageCount += 1;
      }
    }

    // Extract plain paragraphs for search, highlights, and text-only fallback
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

    // Serialize body innerHTML cleanly
    const bodyEl = doc.body || doc.documentElement;
    let html = '';
    if (bodyEl) {
      if (typeof XMLSerializer !== 'undefined' && doc.contentType === 'application/xhtml+xml') {
        const serializer = new XMLSerializer();
        html = Array.from(bodyEl.childNodes)
          .map((n) => serializer.serializeToString(n))
          .join('');
      } else {
        html = bodyEl.innerHTML || '';
      }
    }

    const totalTextLen = paragraphs.join(' ').length;
    const isImageHeavy = imageCount > 0 && totalTextLen < 120;

    return { heading, paragraphs, html: sanitizeReaderHtml(html), isImageHeavy };
  })();
}

export async function parseEpubBlob(
  blob: Blob,
  fallbackTitle = 'Untitled EPUB',
  options?: { metadataOnly?: boolean }
): Promise<ParsedEpubResult> {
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

  const title = getXmlMetadataText(opfDoc, ['title', 'dc:title']) || fallbackTitle;
  const author = getXmlMetadataText(opfDoc, ['creator', 'dc:creator']) || 'Unknown Author';
  const description = getXmlMetadataText(opfDoc, ['description', 'dc:description']) || '';

  // Check for fixed-layout / pre-paginated EPUB (common in manga EPUBs)
  const isPrePaginated = Array.from(opfDoc.querySelectorAll('meta')).some(
    (m) =>
      m.getAttribute('property') === 'rendition:layout' &&
      m.textContent?.trim().toLowerCase() === 'pre-paginated'
  );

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

  // 3. Extract cover image if present (meta cover -> cover-image property -> cover id/href -> first image in manifest/zip)
  let coverDataUrl: string | undefined;
  const coverMetaId = opfDoc.querySelector('metadata > meta[name="cover"]')?.getAttribute('content') || '';
  let coverEntry = coverMetaId ? manifest.get(coverMetaId) : undefined;
  let coverHref = coverEntry?.href;

  if (!coverHref) {
    for (const [, entry] of manifest.entries()) {
      if (entry.properties.split(/\s+/).includes('cover-image')) {
        coverHref = entry.href;
        coverEntry = entry;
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
        coverEntry = entry;
        break;
      }
    }
  }
  if (!coverHref) {
    for (const [, entry] of manifest.entries()) {
      if (entry.mediaType.startsWith('image/') && !entry.mediaType.includes('svg')) {
        coverHref = entry.href;
        coverEntry = entry;
        break;
      }
    }
  }

  let resolvedCoverZipPath = coverHref ? resolveRelativePath(opfDir, coverHref) : '';
  if (!resolvedCoverZipPath || !zip.file(resolvedCoverZipPath)) {
    const firstZipImage = Object.keys(zip.files)
      .filter((k) => {
        const entry = zip.files[k];
        return entry && !entry.dir && !k.startsWith('__MACOSX/') && /\.(jpe?g|png|webp|gif)$/i.test(k);
      })
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))[0];
    if (firstZipImage) {
      resolvedCoverZipPath = firstZipImage;
    }
  }

  if (resolvedCoverZipPath) {
    const coverFile = zip.file(resolvedCoverZipPath);
    if (coverFile) {
      const coverBuf = await coverFile.async('blob');
      const mime = coverEntry?.mediaType || guessImageMime(resolvedCoverZipPath, 'image/jpeg');
      const typedBlob = new Blob([coverBuf], { type: mime });
      coverDataUrl = await blobToDataUrl(typedBlob);
    }
  }

  if (options?.metadataOnly) {
    return {
      title,
      author,
      description,
      coverDataUrl,
      chapters: [],
      blobUrls: [],
      isImageHeavy: isPrePaginated,
    };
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

  // Cache blob URLs by zip path so shared assets aren't duplicated
  const blobUrlCache = new Map<string, string>();
  const blobUrls: string[] = [];
  const manifestByPath = new Map<string, string>();
  for (const [, m] of manifest.entries()) {
    manifestByPath.set(resolveRelativePath(opfDir, m.href), m.mediaType);
  }

  const resolveBlobUrl = async (zipPath: string, mimeHint?: string): Promise<string | null> => {
    const cached = blobUrlCache.get(zipPath);
    if (cached) return cached;
    const zf = zip.file(zipPath);
    if (!zf) return null;
    const rawBlob = await zf.async('blob');
    const mime = mimeHint || manifestByPath.get(zipPath) || guessImageMime(zipPath);
    const typed = new Blob([rawBlob], { type: mime });
    const url = URL.createObjectURL(typed);
    blobUrlCache.set(zipPath, url);
    blobUrls.push(url);
    return url;
  };

  // 5. Read spine chapters in order
  const spineIds: string[] = [];
  opfDoc.querySelectorAll('spine > itemref').forEach((ref) => {
    const idref = ref.getAttribute('idref');
    if (idref) spineIds.push(idref);
  });

  const chapters: BookChapter[] = [];
  let idx = 0;
  let imageHeavyCount = 0;

  for (const idref of spineIds) {
    const entry = manifest.get(idref);
    if (!entry) continue;
    const fullPath = resolveRelativePath(opfDir, entry.href);
    const file = zip.file(fullPath);
    if (!file) continue;
    const chapterDir = fullPath.includes('/') ? fullPath.slice(0, fullPath.lastIndexOf('/')) : '';
    const htmlRaw = await file.async('text');
    const { heading, paragraphs, html, isImageHeavy } = await sanitizeAndResolveXhtml(
      htmlRaw,
      chapterDir,
      resolveBlobUrl
    );
    const hasRenderableMedia = html.includes('<img') || html.includes('<image');
    if (paragraphs.length === 0 && !hasRenderableMedia) continue;

    idx += 1;
    if (isImageHeavy || isPrePaginated) imageHeavyCount += 1;
    const chapterTitle = tocLabels.get(fullPath) || heading || `Page ${idx}`;
    chapters.push({
      id: `ch-${idx}-${idref}`,
      title: chapterTitle,
      paragraphs: paragraphs.length > 0 ? paragraphs : [`[Illustrated Page ${idx}]`],
      html,
      isImageHeavy: isImageHeavy || isPrePaginated,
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
    blobUrls,
    isImageHeavy: isPrePaginated || imageHeavyCount > chapters.length / 2,
  };
}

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
      const typed = new Blob([firstBlob], { type: guessImageMime(pageNames[0]) });
      coverDataUrl = await blobToDataUrl(typed);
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

/**
 * Extract embedded artwork from MP3 (ID3v2 APIC) or M4B/MP4 (covr atom) files.
 */
export async function extractAudioCoverDataUrl(blob: Blob): Promise<string | undefined> {
  try {
    // Read up to first 4 MB (tags/metadata atoms are almost always at the start)
    const sliceSize = Math.min(blob.size, 4 * 1024 * 1024);
    const buf = await blob.slice(0, sliceSize).arrayBuffer();
    const bytes = new Uint8Array(buf);

    // 1. Check for ID3v2 header ("ID3") for MP3
    if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
      const versionMajor = bytes[3];
      const tagSize =
        ((bytes[6] & 0x7f) << 21) |
        ((bytes[7] & 0x7f) << 14) |
        ((bytes[8] & 0x7f) << 7) |
        (bytes[9] & 0x7f);
      let pos = 10;
      const end = Math.min(bytes.length, 10 + tagSize);

      while (pos + 10 < end) {
        const frameId = String.fromCharCode(
          bytes[pos],
          bytes[pos + 1],
          bytes[pos + 2],
          bytes[pos + 3]
        );
        if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
        const frameSize =
          versionMajor >= 4
            ? ((bytes[pos + 4] & 0x7f) << 21) |
              ((bytes[pos + 5] & 0x7f) << 14) |
              ((bytes[pos + 6] & 0x7f) << 7) |
              (bytes[pos + 7] & 0x7f)
            : (bytes[pos + 4] << 24) |
              (bytes[pos + 5] << 16) |
              (bytes[pos + 6] << 8) |
              bytes[pos + 7];
        pos += 10;
        if (frameSize <= 0 || pos + frameSize > end) break;

        if (frameId === 'APIC') {
          const encoding = bytes[pos];
          let cursor = pos + 1;
          // Read null-terminated MIME type
          let mime = '';
          while (cursor < pos + frameSize && bytes[cursor] !== 0) {
            mime += String.fromCharCode(bytes[cursor]);
            cursor += 1;
          }
          cursor += 1; // skip null
          if (cursor < pos + frameSize) {
            cursor += 1; // skip picture type byte
          }
          // Skip null-terminated description (UTF-16 uses 2-byte null)
          if (encoding === 1 || encoding === 2) {
            while (cursor + 1 < pos + frameSize && !(bytes[cursor] === 0 && bytes[cursor + 1] === 0)) {
              cursor += 2;
            }
            cursor += 2;
          } else {
            while (cursor < pos + frameSize && bytes[cursor] !== 0) {
              cursor += 1;
            }
            cursor += 1;
          }
          if (cursor < pos + frameSize) {
            const imgBytes = bytes.slice(cursor, pos + frameSize);
            const safeMime = mime.startsWith('image/') ? mime : 'image/jpeg';
            return await blobToDataUrl(new Blob([imgBytes], { type: safeMime }));
          }
        }
        pos += frameSize;
      }
    }

    // 2. Check for MP4/M4B 'covr' atom
    for (let i = 0; i + 16 < bytes.length; i += 1) {
      if (
        bytes[i] === 0x63 && // c
        bytes[i + 1] === 0x6f && // o
        bytes[i + 2] === 0x76 && // v
        bytes[i + 3] === 0x72 // r
      ) {
        // Look for 'data' sub-atom right after 'covr'
        if (
          i + 20 < bytes.length &&
          bytes[i + 8] === 0x64 && // d
          bytes[i + 9] === 0x61 && // a
          bytes[i + 10] === 0x74 && // t
          bytes[i + 11] === 0x61 // a
        ) {
          const dataSize =
            (bytes[i + 4] << 24) |
            (bytes[i + 5] << 16) |
            (bytes[i + 6] << 8) |
            bytes[i + 7];
          const payloadStart = i + 20;
          const payloadEnd = Math.min(bytes.length, i + 4 + dataSize);
          if (payloadEnd > payloadStart + 16) {
            const imgBytes = bytes.slice(payloadStart, payloadEnd);
            const isPng =
              imgBytes[0] === 0x89 &&
              imgBytes[1] === 0x50 &&
              imgBytes[2] === 0x4e &&
              imgBytes[3] === 0x47;
            const mime = isPng ? 'image/png' : 'image/jpeg';
            return await blobToDataUrl(new Blob([imgBytes], { type: mime }));
          }
        }
      }
    }
  } catch {
    // ignore malformed audio tag headers
  }
  return undefined;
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
