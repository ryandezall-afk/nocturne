import { formatAuthorName, getAttr, resolveUrl, stripHtml } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { ResolvedDownload, SourceAdapter, SourceSearchResult } from './types';

const STANDARD_EBOOKS_BASE = 'https://standardebooks.org';

function parseStandardEbooksHtml(html: string, domain: string): SourceSearchResult[] {
  const results: SourceSearchResult[] = [];
  const seen = new Set<string>();

  const liRe = /<li\b[^>]*typeof=["']schema:Book["'][^>]*>([\s\S]*?)<\/li>/gi;
  let m: RegExpExecArray | null;

  while ((m = liRe.exec(html)) !== null) {
    const fullTag = m[0];
    const block = m[1];
    const about = getAttr(fullTag, 'about');
    const hrefMatch = block.match(/<a\b[^>]*href=["'](\/ebooks\/[^"']+)["']/i);
    const relPath = about || hrefMatch?.[1];
    if (!relPath || seen.has(relPath)) continue;

    // Cover image
    const imgMatch = block.match(/<img\b[^>]*>/i);
    const rawCover = imgMatch ? getAttr(imgMatch[0], 'src') : undefined;
    const coverUrl = resolveUrl(rawCover, domain);

    // Title & author from schema:name / author links
    const titleMatch = block.match(/<span\b[^>]*property=["']schema:name["'][^>]*>([\s\S]*?)<\/span>/i);
    const authorMatch = block.match(/<p\b[^>]*class=["'][^"']*author[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    const title = stripHtml(titleMatch?.[1] || '');
    if (!title) continue;
    const author = formatAuthorName(authorMatch?.[1] || 'Standard Ebooks');

    // Standard Ebooks canonical EPUB path: /ebooks/<author>/<title>/downloads/<author>_<title>.epub
    const slugParts = relPath.replace(/^\/ebooks\//, '').split('/').filter(Boolean);
    const epubFilename = `${slugParts.join('_')}.epub`;
    const downloadUrl = `${domain}${relPath}/downloads/${epubFilename}?source=download`;

    seen.add(relPath);
    results.push({
      id: `standard-ebooks-${slugParts.join('-')}`,
      sourceId: 'standard-ebooks',
      sourceName: 'Standard Ebooks',
      title,
      author,
      category: 'ebooks',
      kind: 'book',
      format: 'EPUB',
      coverUrl,
      synopsis: 'Carefully typeset & proofread public-domain edition from Standard Ebooks.',
      year: 0,
      sizeLabel: '1.2 MB',
      sizeMb: 1.2,
      pageUrl: `${domain}${relPath}`,
      downloadUrl,
      externalId: relPath,
    });

    if (results.length >= 16) break;
  }

  return results;
}

export const standardEbooksAdapter: SourceAdapter = {
  id: 'standard-ebooks',
  name: 'Standard Ebooks',
  subtitle: 'Carefully Typeset Public-Domain EPUBs',
  category: 'ebooks',
  adapterType: 'html_scraper',
  defaultEnabled: true,
  baseUrl: `${STANDARD_EBOOKS_BASE}/ebooks`,

  async search(query, signal) {
    const trimmed = query.trim();
    const { text, domain } = await fetchTextWithMirrors(
      [STANDARD_EBOOKS_BASE],
      (d) =>
        trimmed
          ? `${d}/ebooks?query=${encodeURIComponent(trimmed)}`
          : `${d}/ebooks?sort=newest`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );
    return parseStandardEbooksHtml(text, domain);
  },

  async getDownloadUrl(item, signal): Promise<ResolvedDownload> {
    const candidateUrl = item.downloadUrl;
    if (!candidateUrl) {
      throw new Error('No Standard Ebooks EPUB download URL available');
    }

    // Standard Ebooks returns a 0s meta-refresh interstitial containing a signed ?download-token=... URL
    try {
      const { text } = await fetchTextWithMirrors([STANDARD_EBOOKS_BASE], () => candidateUrl, {
        signal,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
      });
      const refreshMatch = text.match(
        /<meta\b[^>]*http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'\s>]+)["']/i
      );
      if (refreshMatch?.[1]) {
        const signedUrl = resolveUrl(refreshMatch[1], STANDARD_EBOOKS_BASE);
        if (signedUrl) {
          return { url: signedUrl, format: 'EPUB' };
        }
      }
    } catch {
      // fall through
    }

    return { url: candidateUrl, format: 'EPUB' };
  },

  async healthCheck(signal) {
    return probeHealth([`${STANDARD_EBOOKS_BASE}/ebooks`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
  },
};
