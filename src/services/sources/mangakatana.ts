import { getAttr, resolveUrl, stripHtml } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { SourceAdapter, SourceChapter, SourceSearchResult } from './types';

const MANGAKATANA_BASE = 'https://mangakatana.com';

function parseMangaKatanaSearch(html: string, domain: string): SourceSearchResult[] {
  const results: SourceSearchResult[] = [];
  const seen = new Set<string>();

  // If MangaKatana redirected directly to a single manga detail page (exact match)
  const ogUrl = html.match(/property=["']og:url["'][^>]*content=["']([^"']*\/manga\/[^"']+)["']/i)?.[1];
  if (ogUrl && !html.includes('id="book_list"')) {
    const title = stripHtml(
      html.match(/<h1\b[^>]*class=["'][^"']*heading[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i)?.[1] || ''
    );
    const cover = html.match(/<div\b[^>]*class=["'][^"']*cover[^"']*["'][^>]*>[\s\S]*?<img\b[^>]*src=["']([^"']+)["']/i)?.[1];
    if (title) {
      return [
        {
          id: `mangakatana-${ogUrl.split('.').pop() || '1'}`,
          sourceId: 'mangakatana',
          sourceName: 'MangaKatana',
          title,
          author: 'MangaKatana',
          category: 'manga',
          kind: 'manga',
          format: 'CBZ',
          coverUrl: resolveUrl(cover, domain),
          coverHeaders: { Referer: `${domain}/` },
          synopsis: 'Manga & manhwa series on MangaKatana.',
          year: 0,
          sizeLabel: 'Stream / CBZ',
          sizeMb: 28,
          pageUrl: ogUrl,
          externalId: ogUrl,
        },
      ];
    }
  }

  const items = html.split(/<div\b[^>]*class=["'][^"']*\bitem\b[^"']*["'][^>]*data-id=/i).slice(1);
  for (const chunk of items) {
    const idMatch = chunk.match(/^["'](\d+)["']/);
    const id = idMatch?.[1] || String(results.length);
    if (seen.has(id)) continue;

    const titleMatch = chunk.match(/<h3\b[^>]*class=["'][^"']*title[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!titleMatch) continue;
    const pageUrl = resolveUrl(titleMatch[1], domain);
    const title = stripHtml(titleMatch[2]);
    if (!pageUrl || !title) continue;

    const imgMatch = chunk.match(/<img\b[^>]*>/i);
    const rawCover = imgMatch ? getAttr(imgMatch[0], 'src') || getAttr(imgMatch[0], 'data-src') : undefined;
    const summaryMatch = chunk.match(/<div\b[^>]*class=["'][^"']*summary[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);

    seen.add(id);
    results.push({
      id: `mangakatana-${id}`,
      sourceId: 'mangakatana',
      sourceName: 'MangaKatana',
      title,
      author: 'MangaKatana',
      category: 'manga',
      kind: 'manga',
      format: 'CBZ',
      coverUrl: resolveUrl(rawCover, domain),
      coverHeaders: { Referer: `${domain}/` },
      synopsis: stripHtml(summaryMatch?.[1]).slice(0, 280) || 'Manga & manhwa series on MangaKatana.',
      year: 0,
      sizeLabel: 'Stream / CBZ',
      sizeMb: 28,
      pageUrl,
      externalId: id,
    });

    if (results.length >= 16) break;
  }

  return results;
}

export const mangakatanaAdapter: SourceAdapter = {
  id: 'mangakatana',
  name: 'MangaKatana',
  subtitle: 'High-Speed Manga & Manhwa Scans',
  category: 'manga',
  adapterType: 'html_scraper',
  defaultEnabled: true,
  baseUrl: MANGAKATANA_BASE,
  imageReferer: `${MANGAKATANA_BASE}/`,

  async search(query, signal) {
    const trimmed = query.trim() || 'solo leveling';
    const { text, domain } = await fetchTextWithMirrors(
      [MANGAKATANA_BASE],
      (d) => `${d}/?search=${encodeURIComponent(trimmed)}&search_by=book_name`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );
    return parseMangaKatanaSearch(text, domain);
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    const pageUrl = item.pageUrl;
    if (!pageUrl) return [];

    const { text, domain } = await fetchTextWithMirrors([MANGAKATANA_BASE], () => pageUrl, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      referer: `${MANGAKATANA_BASE}/`,
    });

    const chapters: SourceChapter[] = [];
    const seen = new Set<string>();
    const chRe = /<div\b[^>]*class=["'][^"']*chapter[^"']*["'][^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = chRe.exec(text)) !== null) {
      const chUrl = resolveUrl(m[1], domain);
      if (!chUrl || seen.has(chUrl)) continue;
      seen.add(chUrl);
      const label = stripHtml(m[2]) || `Chapter ${chapters.length + 1}`;
      const numMatch = label.match(/chapter\s*(\d+(?:\.\d+)?)/i) || chUrl.match(/\/c(\d+(?:\.\d+)?)/i);
      chapters.push({
        id: chUrl,
        sourceId: 'mangakatana',
        title: label,
        chapterNumber: numMatch?.[1],
        url: chUrl,
        headers: { Referer: `${domain}/` },
      });
    }

    return chapters.reverse();
  },

  async getStreamPages(chapter, signal): Promise<string[]> {
    const { text } = await fetchTextWithMirrors([MANGAKATANA_BASE], () => chapter.url, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      referer: `${MANGAKATANA_BASE}/`,
    });

    // MangaKatana embeds image arrays as `var thzq=['https://...','...'];` or `var ytaw=[...]`
    const arrRe = /var\s+(?:thzq|ytaw|htnc)\s*=\s*\[([\s\S]*?)\];/i;
    const match = text.match(arrRe);
    if (match) {
      const urls = match[1]
        .match(/['"](https?:\/\/[^'"]+)['"]/g)
        ?.map((s) => s.slice(1, -1))
        .filter((u) => /\.(jpe?g|png|webp|avif)(?:\?|$)/i.test(u) || u.includes('/i'));
      if (urls && urls.length > 0) return urls;
    }

    return [];
  },

  async healthCheck(signal) {
    return probeHealth([`${MANGAKATANA_BASE}/`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
  },
};
