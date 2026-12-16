import {
  formatAuthorName,
  getAttr,
  resolveUrl,
  sanitizeChapterHtml,
  stripHtml,
} from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchJsonWithMirrors,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { SourceAdapter, SourceChapter, SourceSearchResult } from './types';

const TAPAS_BASE = 'https://tapas.io';

interface TapasEpisodesResponse {
  data?: {
    body?: string;
  };
}

function parseTapasSearch(html: string, domain: string): SourceSearchResult[] {
  const results: SourceSearchResult[] = [];
  const seen = new Set<string>();

  const chunks = html.split(/class=["'][^"']*search-item-wrap[^"']*["']/i).slice(1);
  for (const chunk of chunks) {
    const idMatch = chunk.match(/data-series-id=["'](\d+)["']/i);
    if (!idMatch) continue;
    const seriesId = idMatch[1];
    if (seen.has(seriesId)) continue;

    const linkMatch = chunk.match(/<a\b[^>]*href=["'](\/series\/[^"']+)["'][^>]*>/i);
    const pageUrl = resolveUrl(linkMatch?.[1], domain) || `${domain}/series/${seriesId}`;

    const imgMatch = chunk.match(/<img\b[^>]*>/i);
    const rawCover = imgMatch
      ? getAttr(imgMatch[0], 'src') || getAttr(imgMatch[0], 'data-src')
      : undefined;
    const coverUrl = resolveUrl(rawCover, domain);

    const titleMatch = chunk.match(/class=["'][^"']*title-section[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)
      || chunk.match(/<a\b[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const title = stripHtml(titleMatch?.[1] || (imgMatch ? getAttr(imgMatch[0], 'alt') || '' : ''));
    if (!title || title.length < 2) continue;

    const authorMatch = chunk.match(/class=["'][^"']*creator[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const author = formatAuthorName(authorMatch?.[1] || 'Tapas Author');

    const descMatch = chunk.match(/class=["'][^"']*desc[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    const synopsis = stripHtml(descMatch?.[1]).slice(0, 280) || 'Web novel series on Tapas.';

    seen.add(seriesId);
    results.push({
      id: `tapas-${seriesId}`,
      sourceId: 'tapas-novels',
      sourceName: 'Tapas Novels',
      title,
      author,
      category: 'novels',
      kind: 'book',
      format: 'EPUB',
      coverUrl,
      synopsis,
      year: 0,
      sizeLabel: 'Web Novel',
      sizeMb: 1.4,
      pageUrl,
      externalId: seriesId,
    });

    if (results.length >= 16) break;
  }

  return results;
}

export const tapasNovelsAdapter: SourceAdapter = {
  id: 'tapas-novels',
  name: 'Tapas Novels',
  subtitle: 'Serialized Web Novels, Fantasy & LitRPG Fiction',
  category: 'novels',
  adapterType: 'html_scraper',
  defaultEnabled: true,
  baseUrl: TAPAS_BASE,

  async search(query, signal) {
    const trimmed = query.trim() || 'reborn';
    const { text, domain } = await fetchTextWithMirrors(
      [TAPAS_BASE],
      (d) => `${d}/search?q=${encodeURIComponent(trimmed)}&t=NOVELS`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );
    return parseTapasSearch(text, domain);
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    let seriesId =
      (item.externalId && /^\d+$/.test(item.externalId) ? item.externalId : undefined) ||
      item.id.match(/tapas-(\d+)/)?.[1] ||
      item.pageUrl?.match(/\/series\/(\d+)/)?.[1];

    // If opened directly from a /episode/<id> URL, extract data-series-id from the episode page
    const candidateUrl = item.pageUrl || item.downloadUrl;
    if (!seriesId && candidateUrl && /\/episode\/\d+/i.test(candidateUrl)) {
      try {
        const { text: epHtml } = await fetchTextWithMirrors([TAPAS_BASE], () => candidateUrl, {
          signal,
          timeoutMs: DOWNLOAD_TIMEOUT_MS,
          referer: `${TAPAS_BASE}/`,
        });
        seriesId =
          epHtml.match(/data-series-id=["'](\d+)["']/i)?.[1] ||
          epHtml.match(/seriesId\s*[:=]\s*["']?(\d+)/i)?.[1];
      } catch {
        // Caller will fall back to streaming the direct episode URL
      }
    }

    if (!seriesId) return [];

    const { data } = await fetchJsonWithMirrors<TapasEpisodesResponse>(
      [TAPAS_BASE],
      (d) => `${d}/series/${encodeURIComponent(seriesId)}/episodes?page=1&sort=OLDEST&large=true`,
      {
        signal,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        referer: item.pageUrl || `${TAPAS_BASE}/`,
      }
    );

    const bodyHtml = data.data?.body || '';
    const chapters: SourceChapter[] = [];
    const seen = new Set<string>();
    const liChunks = bodyHtml.split(/<li\b[^>]*class=["'][^"']*episode-li[^"']*["'][^>]*>/i).slice(1);
    for (const block of liChunks) {
      const idMatch =
        block.match(/data-id=["'](\d+)["']/i) || block.match(/\/episode\/(\d+)/i);
      if (!idMatch) continue;
      const epId = idMatch[1];
      if (seen.has(epId)) continue;
      if (block.includes('ico--lock') || block.includes('sp-ico-lock')) continue;
      seen.add(epId);
      const titleMatch =
        block.match(/class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|p|a)>/i) ||
        block.match(/title=["']([^"']+)["']/i);
      const label = stripHtml(titleMatch?.[1]) || `Episode ${chapters.length + 1}`;
      chapters.push({
        id: epId,
        sourceId: 'tapas-novels',
        title: label,
        chapterNumber: String(chapters.length + 1),
        url: `${TAPAS_BASE}/episode/${epId}`,
      });
    }

    return chapters;
  },

  async getChapterHtml(chapter, signal): Promise<string> {
    const { text } = await fetchTextWithMirrors([TAPAS_BASE], () => chapter.url, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    });

    const match =
      text.match(/<article\b[^>]*class=["'][^"']*js-episode-article[^"']*["'][^>]*>([\s\S]*?)<\/article>/i) ||
      text.match(/<div\b[^>]*class=["'][^"']*ep-html-contents[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    if (!match) {
      throw new Error('Could not extract episode HTML from Tapas');
    }
    return sanitizeChapterHtml(match[1]);
  },

  async healthCheck(signal) {
    return probeHealth([`${TAPAS_BASE}/novels`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
  },
};
