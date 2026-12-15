import { getAttr, resolveUrl, stripHtml } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { SourceAdapter, SourceChapter, SourceSearchResult } from './types';

const MANGAPILL_BASE = 'https://mangapill.com';

function parseMangaPillSearch(html: string, domain: string): SourceSearchResult[] {
  const results: SourceSearchResult[] = [];
  const seen = new Set<string>();

  const cardRe =
    /<a\b[^>]*href=["'](\/manga\/(\d+)\/[^"']+)["'][^>]*class=["'][^"']*relative\s+block[^"']*["'][^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a\b[^>]*href=["']\/manga\/\d+\/|<!--|<\/div>\s*<\/div>\s*<\/div>)/gi;
  let m: RegExpExecArray | null;

  while ((m = cardRe.exec(html)) !== null) {
    const relPath = m[1];
    const id = m[2];
    if (seen.has(id)) continue;

    const imgMatch = m[3].match(/<img\b[^>]*>/i);
    const rawCover = imgMatch
      ? getAttr(imgMatch[0], 'data-src') || getAttr(imgMatch[0], 'src')
      : undefined;
    const coverUrl = resolveUrl(rawCover, domain);

    const titleDiv = m[4].match(/<div\b[^>]*class=["'][^"']*font-black[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const title = stripHtml(titleDiv?.[1] || (imgMatch ? getAttr(imgMatch[0], 'alt') || '' : ''));
    if (!title || title.length < 2) continue;

    seen.add(id);
    results.push({
      id: `mangapill-${id}`,
      sourceId: 'mangapill',
      sourceName: 'MangaPill',
      title,
      author: 'MangaPill',
      category: 'manga',
      kind: 'manga',
      format: 'CBZ',
      coverUrl,
      coverHeaders: { Referer: `${domain}/` },
      synopsis: 'Fast, clean manga & manhwa archive on MangaPill.',
      year: 0,
      sizeLabel: 'Stream / CBZ',
      sizeMb: 26,
      pageUrl: `${domain}${relPath}`,
      externalId: id,
    });

    if (results.length >= 16) break;
  }

  return results;
}

export const mangapillAdapter: SourceAdapter = {
  id: 'mangapill',
  name: 'MangaPill',
  subtitle: 'Fast Manga & Manhwa Reader Archive',
  category: 'manga',
  adapterType: 'html_scraper',
  defaultEnabled: true,
  baseUrl: MANGAPILL_BASE,
  imageReferer: `${MANGAPILL_BASE}/`,

  async search(query, signal) {
    const trimmed = query.trim() || 'solo leveling';
    const { text, domain } = await fetchTextWithMirrors(
      [MANGAPILL_BASE],
      (d) => `${d}/search?q=${encodeURIComponent(trimmed)}`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );
    return parseMangaPillSearch(text, domain);
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    const pageUrl = item.pageUrl;
    if (!pageUrl) return [];

    const { text, domain } = await fetchTextWithMirrors([MANGAPILL_BASE], () => pageUrl, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      referer: `${MANGAPILL_BASE}/`,
    });

    const chapters: SourceChapter[] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["'](\/chapters\/([^"']+))["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;

    while ((m = chRe.exec(text)) !== null) {
      const chUrl = resolveUrl(m[1], domain);
      const chKey = m[2];
      if (!chUrl || seen.has(chKey)) continue;
      seen.add(chKey);
      const label = stripHtml(m[3]) || `Chapter ${chapters.length + 1}`;
      const numMatch = label.match(/chapter\s*(\d+(?:\.\d+)?)/i) || chKey.match(/chapter-(\d+(?:\.\d+)?)/i);
      chapters.push({
        id: chKey,
        sourceId: 'mangapill',
        title: label,
        chapterNumber: numMatch?.[1],
        url: chUrl,
        headers: { Referer: `${domain}/` },
      });
    }

    return chapters.reverse();
  },

  async getStreamPages(chapter, signal): Promise<string[]> {
    const { text } = await fetchTextWithMirrors([MANGAPILL_BASE], () => chapter.url, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      referer: `${MANGAPILL_BASE}/`,
    });

    const urls: string[] = [];
    const seen = new Set<string>();
    const imgRe = /<img\b[^>]*>/gi;
    let im: RegExpExecArray | null;
    while ((im = imgRe.exec(text)) !== null) {
      const raw = getAttr(im[0], 'data-src') || getAttr(im[0], 'src');
      const abs = resolveUrl(raw, chapter.url);
      if (!abs || seen.has(abs)) continue;
      if (/logo|avatar|icon|favicon/i.test(abs)) continue;
      if (/\.(png|jpe?g|webp|avif)(?:\?|$)/i.test(abs)) {
        seen.add(abs);
        urls.push(abs);
      }
    }

    return urls;
  },

  async healthCheck(signal) {
    return probeHealth([`${MANGAPILL_BASE}/`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
  },
};
