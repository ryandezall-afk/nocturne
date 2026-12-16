import { getAttr, resolveUrl, stripHtml } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { SourceAdapter, SourceChapter, SourceSearchResult } from './types';

const WEEBCENTRAL_BASE = 'https://weebcentral.com';

function parseWeebCentralSearch(html: string, domain: string): SourceSearchResult[] {
  const results: SourceSearchResult[] = [];
  const seen = new Set<string>();

  // WeebCentral search returns <article> cards or <a href=".../series/<ID>/<slug>">
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let am: RegExpExecArray | null;

  while ((am = articleRe.exec(html)) !== null) {
    const card = am[1];
    const linkMatch = card.match(/<a\b[^>]*href=["']([^"']*\/series\/([A-Za-z0-9]+)\/[^"']*)["'][^>]*>/i);
    if (!linkMatch) continue;
    const pageUrl = resolveUrl(linkMatch[1], domain);
    const seriesId = linkMatch[2];
    if (!pageUrl || seen.has(seriesId)) continue;

    // Extract title from link/heading/alt
    const titleMatch =
      card.match(/<a\b[^>]*class=["'][^"']*link-hover[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ||
      card.match(/<div\b[^>]*class=["'][^"']*font-semibold[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
      card.match(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/i);
    const imgMatch = card.match(/<(?:img|source)\b[^>]*>/i);
    const imgAlt = imgMatch ? getAttr(imgMatch[0], 'alt') : undefined;
    const title = stripHtml(titleMatch?.[1] || imgAlt || '')
      .replace(/^Official\s+/i, '')
      .replace(/\s+cover$/i, '')
      .trim();
    if (!title || title.length < 2) continue;

    const rawCover = imgMatch
      ? getAttr(imgMatch[0], 'src') || getAttr(imgMatch[0], 'srcset')?.split(' ')[0] || getAttr(imgMatch[0], 'data-src')
      : undefined;
    const coverUrl =
      resolveUrl(rawCover, domain) || `https://temp.compsci88.com/cover/normal/${seriesId}.webp`;

    const authorMatch = card.match(/Author\(s\):[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i);
    const author = stripHtml(authorMatch?.[1]) || 'Weeb Central';
    const yearMatch = card.match(/\b(19[89]\d|20[0-2]\d)\b/);

    seen.add(seriesId);
    results.push({
      id: `weebcentral-${seriesId}`,
      sourceId: 'weebcentral',
      sourceName: 'Weeb Central',
      title,
      author,
      category: 'manga',
      kind: 'manga',
      format: 'CBZ',
      coverUrl,
      coverHeaders: { Referer: `${domain}/` },
      synopsis: `High-resolution manga scans available on Weeb Central.`,
      year: yearMatch ? Number(yearMatch[1]) : 0,
      sizeLabel: 'Stream / CBZ',
      sizeMb: 28,
      pageUrl,
      externalId: seriesId,
    });

    if (results.length >= 16) break;
  }

  // Fallback if results came from quick-search partial without <article>
  if (results.length === 0) {
    const linkRe = /<a\b[^>]*href=["']([^"']*\/series\/([A-Za-z0-9]+)\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let lm: RegExpExecArray | null;
    while ((lm = linkRe.exec(html)) !== null) {
      const pageUrl = resolveUrl(lm[1], domain);
      const seriesId = lm[2];
      if (!pageUrl || seen.has(seriesId)) continue;
      const inner = lm[3];
      const imgMatch = inner.match(/<img\b[^>]*>/i);
      const rawCover = imgMatch ? getAttr(imgMatch[0], 'src') : undefined;
      const title = stripHtml(inner) || (imgMatch ? getAttr(imgMatch[0], 'alt') || '' : '');
      if (!title || title.length < 2) continue;
      seen.add(seriesId);
      results.push({
        id: `weebcentral-${seriesId}`,
        sourceId: 'weebcentral',
        sourceName: 'Weeb Central',
        title,
        author: 'Weeb Central',
        category: 'manga',
        kind: 'manga',
        format: 'CBZ',
        coverUrl: resolveUrl(rawCover, domain) || `https://temp.compsci88.com/cover/normal/${seriesId}.webp`,
        coverHeaders: { Referer: `${domain}/` },
        synopsis: 'High-resolution manga scans available on Weeb Central.',
        year: 0,
        sizeLabel: 'Stream / CBZ',
        sizeMb: 28,
        pageUrl,
        externalId: seriesId,
      });
      if (results.length >= 16) break;
    }
  }

  return results;
}

export const weebCentralAdapter: SourceAdapter = {
  id: 'weebcentral',
  name: 'Weeb Central',
  subtitle: 'High-Resolution Manga & Manhwa Scans',
  category: 'manga',
  adapterType: 'html_scraper',
  defaultEnabled: true,
  baseUrl: WEEBCENTRAL_BASE,
  imageReferer: `${WEEBCENTRAL_BASE}/`,

  async search(query, signal) {
    const trimmed = query.trim() || 'solo leveling';
    const { text, domain } = await fetchTextWithMirrors(
      [WEEBCENTRAL_BASE],
      (d) =>
        `${d}/search/data?text=${encodeURIComponent(trimmed)}&sort=Best%20Match&order=Descending&official=Any&anime=Any&adult=Any&display_mode=Full%20Display`,
      {
        signal,
        timeoutMs: SEARCH_TIMEOUT_MS,
        headers: { 'HX-Request': 'true' },
      }
    );
    return parseWeebCentralSearch(text, domain);
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    let seriesId =
      item.pageUrl?.match(/\/series\/([A-Za-z0-9]+)/)?.[1] ||
      (item.externalId && /^[A-Za-z0-9]{20,32}$/.test(item.externalId) ? item.externalId : undefined);

    // If opened directly from a chapter URL, resolve the parent series ID from the chapter page
    const candidateUrl = item.pageUrl || item.downloadUrl;
    if (!seriesId && candidateUrl && /\/chapters\/[A-Za-z0-9]+/.test(candidateUrl)) {
      try {
        const { text: chPageHtml } = await fetchTextWithMirrors(
          [WEEBCENTRAL_BASE],
          () => candidateUrl,
          {
            signal,
            timeoutMs: DOWNLOAD_TIMEOUT_MS,
            referer: `${WEEBCENTRAL_BASE}/`,
          }
        );
        seriesId = chPageHtml.match(/\/series\/([A-Za-z0-9]{16,32})\//)?.[1];
      } catch {
        // Caller will fall back to streaming the direct chapter URL
      }
    }

    if (!seriesId) return [];

    const { text, domain } = await fetchTextWithMirrors(
      [WEEBCENTRAL_BASE],
      (d) => `${d}/series/${encodeURIComponent(seriesId!)}/full-chapter-list`,
      {
        signal,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        headers: { 'HX-Request': 'true' },
        referer: `${WEEBCENTRAL_BASE}/`,
      }
    );

    const chapters: SourceChapter[] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["']([^"']*\/chapters\/([A-Za-z0-9]+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;

    while ((m = chRe.exec(text)) !== null) {
      const chUrl = resolveUrl(m[1], domain);
      const chId = m[2];
      if (!chUrl || seen.has(chId)) continue;
      seen.add(chId);

      const labelText = stripHtml(m[3]).replace(/\b\d{4}-\d{2}-\d{2}\b.*$/, '').trim();
      const numMatch = labelText.match(/(?:chapter|episode|ch\.?|ep\.?)\s*(\d+(?:\.\d+)?)/i);
      chapters.push({
        id: chId,
        sourceId: 'weebcentral',
        title: labelText || `Chapter ${chapters.length + 1}`,
        chapterNumber: numMatch?.[1],
        url: chUrl,
        headers: { Referer: `${domain}/` },
      });
    }

    // WeebCentral lists newest first; reverse to ascending chapter order
    return chapters.reverse();
  },

  async getStreamPages(chapter, signal): Promise<string[]> {
    const chId =
      chapter.url.match(/\/chapters\/([A-Za-z0-9]+)/)?.[1] ||
      (/^[A-Za-z0-9]{16,32}$/.test(chapter.id) ? chapter.id : undefined);
    if (!chId) return [];

    const { text, domain } = await fetchTextWithMirrors(
      [WEEBCENTRAL_BASE],
      (d) =>
        `${d}/chapters/${encodeURIComponent(chId)}/images?is_prev=False&current_page=1&reading_style=long_strip`,
      {
        signal,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        headers: { 'HX-Request': 'true' },
        referer: `${WEEBCENTRAL_BASE}/`,
      }
    );

    const urls: string[] = [];
    const seen = new Set<string>();
    const imgRe = /<img\b[^>]*>/gi;
    let im: RegExpExecArray | null;
    while ((im = imgRe.exec(text)) !== null) {
      const src = getAttr(im[0], 'src') || getAttr(im[0], 'data-src');
      const abs = resolveUrl(src, domain);
      if (!abs || seen.has(abs)) continue;
      if (/logo|avatar|icon|brand|favicon|spinner|loading/i.test(abs)) continue;
      seen.add(abs);
      urls.push(abs);
    }

    return urls;
  },

  async healthCheck(signal) {
    return probeHealth([`${WEEBCENTRAL_BASE}/`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
  },
};
