import {
  formatAuthorName,
  getAttr,
  resolveUrl,
  sanitizeChapterHtml,
  stripHtml,
} from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { SourceAdapter, SourceChapter, SourceSearchResult } from './types';

const RNF_BASE = 'https://readnovelfull.com';

function parseReadNovelFullSearch(html: string, domain: string): SourceSearchResult[] {
  const results: SourceSearchResult[] = [];
  const seen = new Set<string>();

  const listIdx = html.indexOf('list-novel');
  const scope = listIdx >= 0 ? html.slice(listIdx) : html;
  const rows = scope.split(/<div\b[^>]*class=["'][^"']*\brow\b[^"']*["'][^>]*>/i).slice(1);

  for (const row of rows) {
    const titleMatch = row.match(
      /<h3\b[^>]*class=["'][^"']*novel-title[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i
    );
    if (!titleMatch) continue;
    const pageUrl = resolveUrl(titleMatch[1], domain);
    const title = stripHtml(titleMatch[2]);
    if (!pageUrl || !title || seen.has(pageUrl)) continue;

    const imgMatch = row.match(/<img\b[^>]*>/i);
    const rawCover = imgMatch
      ? getAttr(imgMatch[0], 'src') || getAttr(imgMatch[0], 'data-src')
      : undefined;
    // Upgrade small thumb to full cover if possible
    const coverUrl = resolveUrl(rawCover?.replace('/t-200x89/', '/t-300x439/'), domain);

    const authorMatch = row.match(/<span\b[^>]*class=["'][^"']*author[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const author = formatAuthorName(authorMatch?.[1] || 'ReadNovelFull');

    const latestMatch = row.match(/<span\b[^>]*class=["'][^"']*chr-text[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const chNumMatch = stripHtml(latestMatch?.[1]).match(/chapter\s*(\d+)/i);
    const chapterCount = chNumMatch ? Number(chNumMatch[1]) : undefined;

    const slug = pageUrl.split('/').pop()?.replace(/\.html$/i, '') || String(results.length);
    seen.add(pageUrl);
    results.push({
      id: `readnovelfull-${slug}`,
      sourceId: 'readnovelfull',
      sourceName: 'ReadNovelFull',
      title,
      author,
      category: 'novels',
      kind: 'book',
      format: 'EPUB',
      coverUrl,
      synopsis: 'Translated light novels & web fiction on ReadNovelFull.',
      year: 0,
      sizeLabel: chapterCount ? `${chapterCount} Chapters` : 'Web Novel',
      sizeMb: 1.8,
      chapterCount,
      pageUrl,
      externalId: slug,
    });

    if (results.length >= 16) break;
  }

  return results;
}

export const readNovelFullAdapter: SourceAdapter = {
  id: 'readnovelfull',
  name: 'ReadNovelFull',
  subtitle: 'Translated Light Novels & Web Fiction Serials',
  category: 'novels',
  adapterType: 'html_scraper',
  defaultEnabled: true,
  baseUrl: RNF_BASE,

  async search(query, signal) {
    const trimmed = query.trim() || 'reborn';
    const { text, domain } = await fetchTextWithMirrors(
      [RNF_BASE],
      (d) => `${d}/novel-list/search?keyword=${encodeURIComponent(trimmed)}`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );
    return parseReadNovelFullSearch(text, domain);
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    let pageUrl = item.pageUrl || item.downloadUrl;
    if (!pageUrl) return [];

    const { text: initialHtml, domain } = await fetchTextWithMirrors([RNF_BASE], () => pageUrl!, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      referer: `${RNF_BASE}/`,
    });

    let novelId = initialHtml.match(/data-novel-id=["'](\d+)["']/i)?.[1];
    // If opened directly from a chapter URL, follow the novel breadcrumb/title link to get data-novel-id
    if (!novelId) {
      const novelLink = initialHtml.match(
        /<a\b[^>]*class=["'][^"']*novel-title[^"']*["'][^>]*href=["']([^"']+)["']/i
      )?.[1];
      const resolvedNovelUrl = resolveUrl(novelLink, domain);
      if (resolvedNovelUrl && resolvedNovelUrl !== pageUrl) {
        pageUrl = resolvedNovelUrl;
        const { text: novelHtml } = await fetchTextWithMirrors([RNF_BASE], () => pageUrl!, {
          signal,
          timeoutMs: DOWNLOAD_TIMEOUT_MS,
          referer: `${RNF_BASE}/`,
        });
        novelId = novelHtml.match(/data-novel-id=["'](\d+)["']/i)?.[1];
      }
    }
    if (!novelId) return [];

    const { text: ajaxHtml } = await fetchTextWithMirrors(
      [RNF_BASE],
      (d) => `${d}/ajax/chapter-archive?novelId=${encodeURIComponent(novelId)}`,
      {
        signal,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        referer: pageUrl,
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      }
    );

    const chapters: SourceChapter[] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = chRe.exec(ajaxHtml)) !== null) {
      const chUrl = resolveUrl(m[1], RNF_BASE);
      if (!chUrl || seen.has(chUrl)) continue;
      seen.add(chUrl);
      const label = stripHtml(m[2]) || `Chapter ${chapters.length + 1}`;
      chapters.push({
        id: `${novelId}-ch-${chapters.length + 1}`,
        sourceId: 'readnovelfull',
        title: label,
        chapterNumber: String(chapters.length + 1),
        url: chUrl,
      });
    }

    return chapters;
  },

  async getChapterHtml(chapter, signal): Promise<string> {
    const { text } = await fetchTextWithMirrors([RNF_BASE], () => chapter.url, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    });

    const match =
      text.match(/<div\b[^>]*id=["']chr-content["'][^>]*>([\s\S]*?)<\/div>\s*<hr/i) ||
      text.match(/<div\b[^>]*id=["']chr-content["'][^>]*>([\s\S]*?)<\/div>/i);
    if (!match) {
      throw new Error('Could not extract chapter body from ReadNovelFull');
    }
    return sanitizeChapterHtml(match[1]);
  },

  async healthCheck(signal) {
    return probeHealth([`${RNF_BASE}/`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
  },
};
