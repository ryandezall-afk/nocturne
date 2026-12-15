import { formatAuthorName, getAttr, resolveUrl, stripHtml } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { SourceAdapter, SourceChapter, SourceSearchResult } from './types';

const MANGABAT_DOMAINS = [
  'https://www.mangabats.com',
  'https://www.natomanga.com',
  'https://www.nelomanga.net',
  'https://h.mangabat.com',
];

function slugifyQuery(query: string): string {
  return query
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function parseMangaBatSearch(html: string, domain: string): SourceSearchResult[] {
  const results: SourceSearchResult[] = [];
  const seen = new Set<string>();

  // Match .list-story-item or .search-story-item blocks
  const itemRe =
    /<div\b[^>]*class=["'][^"']*(?:search-story-item|list-story-item|story_item)[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*(?=<div\b[^>]*class=["'][^"']*(?:search-story-item|list-story-item|story_item)|<\/div>)/gi;

  const blocks: string[] = [];
  let bm: RegExpExecArray | null;
  while ((bm = itemRe.exec(html)) !== null) {
    blocks.push(bm[1]);
  }

  // Fallback: scan all <a href=".../manga/..."> cards with img
  if (blocks.length === 0) {
    const aRe = /<a\b[^>]*href=["']([^"']*\/manga\/[^"']+)["'][^>]*>[\s\S]*?<\/a>/gi;
    let am: RegExpExecArray | null;
    while ((am = aRe.exec(html)) !== null) {
      const pageUrl = resolveUrl(am[1], domain);
      if (!pageUrl || seen.has(pageUrl)) continue;
      const chunk = html.slice(am.index, Math.min(html.length, am.index + 900));
      const imgTag = chunk.match(/<img\b[^>]*>/i)?.[0];
      const titleAttr = getAttr(am[0], 'title') || (imgTag ? getAttr(imgTag, 'alt') : undefined);
      const title = stripHtml(titleAttr || am[0]);
      if (!title || title.length < 2) continue;
      const rawCover = imgTag ? getAttr(imgTag, 'src') || getAttr(imgTag, 'data-src') : undefined;
      seen.add(pageUrl);
      results.push({
        id: `mangabat-${pageUrl.split('/').filter(Boolean).pop() || results.length}`,
        sourceId: 'mangabat',
        sourceName: 'MangaBat / MangaNato',
        title,
        author: 'MangaBat',
        category: 'manga',
        kind: 'manga',
        format: 'CBZ',
        coverUrl: resolveUrl(rawCover, domain),
        coverHeaders: { Referer: `${domain}/` },
        synopsis: 'Manga series indexed on MangaBat / MangaNato.',
        year: 0,
        sizeLabel: 'Stream / CBZ',
        sizeMb: 24,
        pageUrl,
        externalId: pageUrl,
        meta: { domain },
      });
      if (results.length >= 16) break;
    }
    return results;
  }

  for (const block of blocks) {
    const linkMatch = block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/i);
    const pageUrl = resolveUrl(linkMatch?.[1], domain);
    if (!pageUrl || seen.has(pageUrl)) continue;

    const h3Match = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const imgTag = block.match(/<img\b[^>]*>/i)?.[0];
    const title = stripHtml(
      h3Match?.[1] ||
        (linkMatch ? getAttr(linkMatch[0], 'title') : undefined) ||
        (imgTag ? getAttr(imgTag, 'alt') : undefined)
    );
    if (!title || title.length < 2) continue;

    const rawCover = imgTag
      ? getAttr(imgTag, 'src') || getAttr(imgTag, 'data-src')
      : undefined;
    const authorMatch = block.match(/class=["'][^"']*item-author[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);

    seen.add(pageUrl);
    results.push({
      id: `mangabat-${pageUrl.split('/').filter(Boolean).pop() || results.length}`,
      sourceId: 'mangabat',
      sourceName: 'MangaBat / MangaNato',
      title,
      author: formatAuthorName(authorMatch?.[1] || 'MangaBat'),
      category: 'manga',
      kind: 'manga',
      format: 'CBZ',
      coverUrl: resolveUrl(rawCover, domain),
      coverHeaders: { Referer: `${domain}/` },
      synopsis: 'Manga series indexed on MangaBat / MangaNato.',
      year: 0,
      sizeLabel: 'Stream / CBZ',
      sizeMb: 24,
      pageUrl,
      externalId: pageUrl,
      meta: { domain },
    });

    if (results.length >= 16) break;
  }

  return results;
}

export const mangabatAdapter: SourceAdapter = {
  id: 'mangabat',
  name: 'MangaBat / MangaNato',
  subtitle: 'Manga & Manhwa Mirror Network',
  category: 'manga',
  adapterType: 'html_scraper',
  defaultEnabled: true,
  baseUrl: MANGABAT_DOMAINS[0],
  mirrorUrls: MANGABAT_DOMAINS.slice(1),
  imageReferer: `${MANGABAT_DOMAINS[0]}/`,

  async search(query, signal) {
    const slug = slugifyQuery(query || 'one piece') || 'one_piece';
    const { text, domain } = await fetchTextWithMirrors(
      MANGABAT_DOMAINS,
      (d) => `${d}/search/story/${encodeURIComponent(slug)}`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );
    return parseMangaBatSearch(text, domain);
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    const pageUrl = item.pageUrl || item.externalId;
    if (!pageUrl) return [];
    const origin = new URL(pageUrl).origin;

    const { text } = await fetchTextWithMirrors([origin], () => pageUrl, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      referer: `${origin}/`,
    });

    const chapters: SourceChapter[] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["']([^"']*\/chapter[-_][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;

    while ((m = chRe.exec(text)) !== null) {
      const chUrl = resolveUrl(m[1], pageUrl);
      if (!chUrl || seen.has(chUrl)) continue;
      seen.add(chUrl);
      const label = stripHtml(m[2]) || `Chapter ${chapters.length + 1}`;
      const numMatch = label.match(/chapter\s*(\d+(?:\.\d+)?)/i) || chUrl.match(/chapter[-_](\d+(?:\.\d+)?)/i);
      chapters.push({
        id: chUrl,
        sourceId: 'mangabat',
        title: label,
        chapterNumber: numMatch?.[1],
        url: chUrl,
        headers: { Referer: `${origin}/` },
      });
    }

    return chapters.reverse();
  },

  async getStreamPages(chapter, signal): Promise<string[]> {
    const origin = new URL(chapter.url).origin;
    const { text } = await fetchTextWithMirrors([origin], () => chapter.url, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      referer: `${origin}/`,
    });

    // Restrict to reader container when present
    const containerMatch =
      text.match(/class=["'][^"']*container-chapter-reader[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const scope = containerMatch ? containerMatch[1] : text;

    const urls: string[] = [];
    const seen = new Set<string>();
    const imgRe = /<img\b[^>]*>/gi;
    let im: RegExpExecArray | null;
    while ((im = imgRe.exec(scope)) !== null) {
      const raw = getAttr(im[0], 'data-src') || getAttr(im[0], 'src');
      const abs = resolveUrl(raw, chapter.url);
      if (!abs || seen.has(abs)) continue;
      if (/logo|avatar|icon|banner|ads|themes\/|favicon/i.test(abs)) continue;
      if (!/\.(jpe?g|png|webp|avif)(?:\?|$)/i.test(abs) && !abs.includes('/chapter')) continue;
      seen.add(abs);
      urls.push(abs);
    }

    return urls;
  },

  async healthCheck(signal) {
    return probeHealth(
      MANGABAT_DOMAINS.map((d) => `${d}/`),
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );
  },
};
