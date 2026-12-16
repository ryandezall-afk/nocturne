import {
  formatAuthorName,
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

const SYOSETU_API = 'https://api.syosetu.com/novelapi/api/';
const SYOSETU_NCODE = 'https://ncode.syosetu.com';

interface SyosetuNovelEntry {
  allcount?: number;
  title?: string;
  ncode?: string;
  writer?: string;
  story?: string;
  general_all_no?: number;
  general_firstup?: string;
}

export const syosetuAdapter: SourceAdapter = {
  id: 'syosetu',
  name: 'Syosetu (Narou)',
  subtitle: 'Official Web Novel API (Shousetsuka ni Narou)',
  category: 'novels',
  adapterType: 'json_api',
  defaultEnabled: true,
  baseUrl: SYOSETU_API,

  async search(query, signal) {
    const trimmed = query.trim() || 'reborn';
    const { data } = await fetchJsonWithMirrors<SyosetuNovelEntry[]>(
      ['https://api.syosetu.com'],
      (d) =>
        `${d}/novelapi/api/?out=json&word=${encodeURIComponent(trimmed)}&lim=16&order=favnovelcnt`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );

    const entries = (Array.isArray(data) ? data : []).filter(
      (item): item is SyosetuNovelEntry & { title: string; ncode: string } =>
        Boolean(item && item.ncode && item.title)
    );

    return entries.map((n): SourceSearchResult => {
      const ncodeLower = n.ncode.toLowerCase();
      const yearMatch = (n.general_firstup || '').match(/^(\d{4})/);
      return {
        id: `syosetu-${ncodeLower}`,
        sourceId: 'syosetu',
        sourceName: 'Syosetu (Narou)',
        title: stripHtml(n.title),
        author: formatAuthorName(n.writer || 'Syosetu Author'),
        category: 'novels',
        kind: 'book',
        format: 'EPUB',
        coverUrl: 'https://static.syosetu.com/view/images/common/social/narou_icon_512.png',
        synopsis: stripHtml(n.story).slice(0, 300) || 'Web novel hosted on Syosetu.',
        year: yearMatch ? Number(yearMatch[1]) : 0,
        sizeLabel: n.general_all_no ? `${n.general_all_no} Chapters` : 'Web Novel',
        sizeMb: 1.2,
        chapterCount: n.general_all_no || 1,
        pageUrl: `${SYOSETU_NCODE}/${ncodeLower}/`,
        externalId: ncodeLower,
      };
    });
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    const ncode = (
      (item.externalId && /^n[a-z0-9]+$/i.test(item.externalId) ? item.externalId : undefined) ||
      (item.pageUrl || item.downloadUrl)?.match(/ncode\.syosetu\.com\/(n[a-z0-9]+)/i)?.[1] ||
      item.id.match(/syosetu-(n[a-z0-9]+)/i)?.[1] ||
      ''
    ).toLowerCase();
    if (!ncode) return [];

    const { text } = await fetchTextWithMirrors(
      [SYOSETU_NCODE],
      (d) => `${d}/${encodeURIComponent(ncode)}/`,
      { signal, timeoutMs: DOWNLOAD_TIMEOUT_MS }
    );

    const chapters: SourceChapter[] = [];
    const seen = new Set<string>();
    const chRe = new RegExp(
      `<a\\b[^>]*href=["'](\\/${ncode}\\/(\\d+)\\/)["'][^>]*>([\\s\\S]*?)<\\/a>`,
      'gi'
    );
    let m: RegExpExecArray | null;
    while ((m = chRe.exec(text)) !== null) {
      const chUrl = resolveUrl(m[1], SYOSETU_NCODE);
      const num = m[2];
      if (!chUrl || seen.has(num)) continue;
      seen.add(num);
      chapters.push({
        id: `${ncode}-${num}`,
        sourceId: 'syosetu',
        title: stripHtml(m[3]) || `Chapter ${num}`,
        chapterNumber: num,
        url: chUrl,
      });
    }

    // One-shot novels have their body directly on /<ncode>/
    if (chapters.length === 0) {
      return [
        {
          id: `${ncode}-1`,
          sourceId: 'syosetu',
          title: item.title,
          chapterNumber: '1',
          url: `${SYOSETU_NCODE}/${ncode}/`,
        },
      ];
    }

    return chapters;
  },

  async getChapterHtml(chapter, signal): Promise<string> {
    const { text } = await fetchTextWithMirrors([SYOSETU_NCODE], () => chapter.url, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    });

    // Syosetu uses <div class="js-novel-text p-novel__text"> blocks
    const blocks = text.match(/<div\b[^>]*class=["'][^"']*p-novel__text[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi);
    if (blocks && blocks.length > 0) {
      return sanitizeChapterHtml(blocks.join('\n'));
    }

    const legacy = text.match(/<div\b[^>]*id=["']novel_honbun["'][^>]*>([\s\S]*?)<\/div>/i);
    if (legacy) {
      return sanitizeChapterHtml(legacy[1]);
    }

    throw new Error('Could not extract chapter text from Syosetu');
  },

  async healthCheck(signal) {
    return probeHealth([`${SYOSETU_API}?out=json&lim=1`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
      accept: 'application/json',
    });
  },
};
