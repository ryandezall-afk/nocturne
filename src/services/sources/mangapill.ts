import { getAttr, resolveUrl, stripHtml } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { SourceAdapter, SourceChapter, SourceSearchResult } from './types';

const MANGAPILL_BASE = 'https://mangapill.com';
const NOVEL_OR_ANTHOLOGY_RE = /\b(light\s+novel|web\s+novel|novel|anthology)\b/i;

/**
 * MangaPill's cover <img alt="..."> often concatenates the title twice
 * (e.g. "Solo Leveling Novel Solo Leveling Novel"). Deduplicate repeated halves.
 */
export function dedupeRepeatedTitle(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  if (words.length >= 2 && words.length % 2 === 0) {
    const half = words.length / 2;
    const first = words.slice(0, half).join(' ');
    const second = words.slice(half).join(' ');
    if (first.toLowerCase() === second.toLowerCase()) {
      return first;
    }
  }
  return cleaned;
}

function parseMangaPillSearch(
  html: string,
  domain: string,
  query = ''
): SourceSearchResult[] {
  const results: SourceSearchResult[] = [];
  const seen = new Set<string>();

  // Split by each result card's cover anchor (<a href="/manga/<id>/<slug>" class="relative block">)
  // so the inner title <a href="/manga/<id>/<slug>" class="mb-2"> stays inside the card slice.
  const cardStartRe =
    /<a\b[^>]*href=["'](\/manga\/(\d+)\/[^"']+)["'][^>]*class=["'][^"']*relative\s+block[^"']*["'][^>]*>/gi;
  const starts: Array<{ index: number; relPath: string; id: string }> = [];
  let sm: RegExpExecArray | null;
  while ((sm = cardStartRe.exec(html)) !== null) {
    starts.push({ index: sm.index, relPath: sm[1], id: sm[2] });
  }

  for (let i = 0; i < starts.length; i += 1) {
    const { index, relPath, id } = starts[i];
    if (seen.has(id)) continue;

    const nextIndex = i + 1 < starts.length ? starts[i + 1].index : Math.min(html.length, index + 2500);
    const cardHtml = html.slice(index, Math.min(nextIndex, index + 2500));

    const imgMatch = cardHtml.match(/<img\b[^>]*>/i);
    const rawCover = imgMatch
      ? getAttr(imgMatch[0], 'data-src') || getAttr(imgMatch[0], 'src')
      : undefined;
    const coverUrl = resolveUrl(rawCover, domain);

    const titleDiv = cardHtml.match(
      /<div\b[^>]*class=["'][^"']*font-black[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
    );
    const rawTitle = titleDiv?.[1]
      ? stripHtml(titleDiv[1])
      : imgMatch
        ? stripHtml(getAttr(imgMatch[0], 'alt') || '')
        : '';
    const title = dedupeRepeatedTitle(rawTitle);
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

    if (results.length >= 20) break;
  }

  // When searching for a manga/manhwa (query doesn't ask for Novel/Anthology),
  // deprioritize Novel / Anthology entries below regular manga/manhwa entries.
  const queryWantsNovel = NOVEL_OR_ANTHOLOGY_RE.test(query);
  if (!queryWantsNovel && results.length > 1) {
    results.sort((a, b) => {
      const aPen = NOVEL_OR_ANTHOLOGY_RE.test(a.title) ? 1 : 0;
      const bPen = NOVEL_OR_ANTHOLOGY_RE.test(b.title) ? 1 : 0;
      return aPen - bPen;
    });
  }

  return results.slice(0, 16);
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
    return parseMangaPillSearch(text, domain, trimmed);
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    let seriesUrl = item.pageUrl;
    if (!seriesUrl) return [];

    // If opened directly from a chapter URL, resolve the parent /manga/<id>/... series page
    if (/\/chapters\//i.test(seriesUrl)) {
      try {
        const { text: chHtml, domain: chDomain } = await fetchTextWithMirrors(
          [MANGAPILL_BASE],
          () => seriesUrl!,
          {
            signal,
            timeoutMs: DOWNLOAD_TIMEOUT_MS,
            referer: `${MANGAPILL_BASE}/`,
          }
        );
        const seriesLink = chHtml.match(/<a\b[^>]*href=["'](\/manga\/\d+(?:\/[^"']*)?)["']/i)?.[1];
        if (!seriesLink) return [];
        seriesUrl = resolveUrl(seriesLink, chDomain) ?? '';
        if (!seriesUrl) return [];
      } catch {
        return [];
      }
    }

    const { text, domain } = await fetchTextWithMirrors([MANGAPILL_BASE], () => seriesUrl!, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      referer: `${MANGAPILL_BASE}/`,
    });

    const chapters: SourceChapter[] = [];
    const seen = new Set<string>();
    // Match only real chapter paths (/chapters/<mangaId>-<chapterId>/...) and ignore nav links
    const chRe = /<a\b[^>]*href=["'](\/chapters\/(\d+-[^"']+))["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;

    while ((m = chRe.exec(text)) !== null) {
      const chUrl = resolveUrl(m[1], domain);
      const chKey = m[2];
      if (!chUrl || seen.has(chKey)) continue;
      seen.add(chKey);
      const label = stripHtml(m[3]) || `Chapter ${chapters.length + 1}`;
      const numMatch =
        label.match(/chapter\s*(\d+(?:\.\d+)?)/i) || chKey.match(/chapter-(\d+(?:\.\d+)?)/i);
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

    const extractFromTags = (tags: string[], strictExt: boolean): string[] => {
      const urls: string[] = [];
      const seen = new Set<string>();
      for (const tag of tags) {
        // MangaPill lazy-loads chapter pages inside `data-src` (<img class="js-page" data-src="...">)
        const raw =
          getAttr(tag, 'data-src') ||
          getAttr(tag, 'data-original') ||
          getAttr(tag, 'data-lazy-src') ||
          getAttr(tag, 'src');
        const abs = resolveUrl(raw, chapter.url);
        if (!abs || seen.has(abs)) continue;
        if (/logo|avatar|icon|favicon|banner|ads|spinner|loading/i.test(abs)) continue;
        if (strictExt && !/\.(png|jpe?g|webp|avif)(?:\?|$)/i.test(abs)) continue;
        seen.add(abs);
        urls.push(abs);
      }
      return urls;
    };

    const allImgTags = text.match(/<img\b[^>]*>/gi) ?? [];
    const jsPageTags = allImgTags.filter((tag) =>
      /\bclass=["'][^"']*\bjs-page\b[^"']*["']/i.test(tag)
    );

    if (jsPageTags.length > 0) {
      const pageUrls = extractFromTags(jsPageTags, false);
      if (pageUrls.length > 0) return pageUrls;
    }

    return extractFromTags(allImgTags, true);
  },

  async healthCheck(signal) {
    return probeHealth([`${MANGAPILL_BASE}/`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
  },
};
