import {
  DOWNLOAD_TIMEOUT_MS,
  fetchJsonWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { SourceAdapter, SourceChapter, SourceSearchResult } from './types';

const MANGADEX_API = 'https://api.mangadex.org';

interface MangaDexSearchResponse {
  data?: Array<{
    id: string;
    attributes?: {
      title?: Record<string, string>;
      description?: Record<string, string>;
      year?: number | null;
      lastChapter?: string | null;
    };
    relationships?: Array<{
      type?: string;
      attributes?: {
        name?: string;
        fileName?: string;
      };
    }>;
  }>;
}

interface MangaDexFeedResponse {
  data?: Array<{
    id: string;
    attributes?: {
      chapter?: string | null;
      title?: string | null;
      volume?: string | null;
      pages?: number;
      externalUrl?: string | null;
    };
  }>;
}

interface MangaDexAtHomeResponse {
  baseUrl?: string;
  chapter?: {
    hash?: string;
    data?: string[];
    dataSaver?: string[];
  };
}

export const mangadexAdapter: SourceAdapter = {
  id: 'mangadex',
  name: 'MangaDex',
  subtitle: 'Official MangaDex API — Covers, Chapters & Streaming',
  category: 'manga',
  adapterType: 'json_api',
  defaultEnabled: true,
  baseUrl: MANGADEX_API,
  imageReferer: 'https://mangadex.org/',

  async search(query, signal) {
    const trimmed = query.trim();
    const ratings = 'contentRating[]=safe&contentRating[]=suggestive';
    const { data } = await fetchJsonWithMirrors<MangaDexSearchResponse>(
      [MANGADEX_API],
      (d) =>
        trimmed
          ? `${d}/manga?title=${encodeURIComponent(trimmed)}&limit=15&hasAvailableChapters=true&availableTranslatedLanguage[]=en&includes[]=cover_art&includes[]=author&${ratings}&order[relevance]=desc`
          : `${d}/manga?limit=15&hasAvailableChapters=true&availableTranslatedLanguage[]=en&includes[]=cover_art&includes[]=author&${ratings}&order[followedCount]=desc`,
      {
        signal,
        timeoutMs: SEARCH_TIMEOUT_MS,
        headers: { 'User-Agent': 'Nocturne/1.0' },
        referer: '',
      }
    );

    return (data.data ?? []).map((manga): SourceSearchResult => {
      const titles = manga.attributes?.title ?? {};
      const title = titles.en || Object.values(titles)[0] || 'Untitled Manga';
      const authorRel = manga.relationships?.find((r) => r.type === 'author');
      const author = authorRel?.attributes?.name || 'MangaDex';
      const coverRel = manga.relationships?.find((r) => r.type === 'cover_art');
      const fileName = coverRel?.attributes?.fileName;
      const coverUrl = fileName
        ? `https://uploads.mangadex.org/covers/${manga.id}/${fileName}.512.jpg`
        : undefined;
      const desc = manga.attributes?.description?.en || Object.values(manga.attributes?.description ?? {})[0] || '';

      return {
        id: `mangadex-${manga.id}`,
        sourceId: 'mangadex',
        sourceName: 'MangaDex',
        title,
        author,
        category: 'manga',
        kind: 'manga',
        format: 'CBZ',
        coverUrl,
        synopsis: desc.slice(0, 320) || 'Live manga chapters via MangaDex.',
        year: manga.attributes?.year ?? 0,
        sizeLabel: 'Stream / CBZ',
        sizeMb: 28,
        chapterCount: manga.attributes?.lastChapter ? Number(manga.attributes.lastChapter) || undefined : undefined,
        externalId: manga.id,
        pageUrl: `https://mangadex.org/title/${manga.id}`,
      };
    });
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    const mangaId = item.externalId || item.id.replace(/^mangadex-/, '');
    const ratings =
      'contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic';
    const { data } = await fetchJsonWithMirrors<MangaDexFeedResponse>(
      [MANGADEX_API],
      (d) =>
        `${d}/manga/${encodeURIComponent(mangaId)}/feed?translatedLanguage[]=en&order[chapter]=asc&limit=100&includeEmptyPages=0&includeFuturePublishAt=0&includeExternalUrl=0&${ratings}`,
      {
        signal,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        headers: { 'User-Agent': 'Nocturne/1.0' },
        referer: '',
      }
    );

    const seenNums = new Set<string>();
    const chapters: SourceChapter[] = [];
    for (const ch of data.data ?? []) {
      if (ch.attributes?.externalUrl || !ch.attributes?.pages || ch.attributes.pages <= 0) {
        continue;
      }
      const chNum =
        ch.attributes?.chapter?.trim() ||
        (ch.attributes?.title ? `OS-${chapters.length + 1}` : String(chapters.length + 1));
      if (seenNums.has(chNum)) continue;
      seenNums.add(chNum);

      const isOneShot = chNum.startsWith('OS-');
      const displayTitle = ch.attributes?.title?.trim()
        ? isOneShot
          ? ch.attributes.title.trim()
          : `Ch. ${chNum} — ${ch.attributes.title.trim()}`
        : isOneShot
          ? 'Oneshot'
          : `Chapter ${chNum}`;

      chapters.push({
        id: ch.id,
        sourceId: 'mangadex',
        title: displayTitle,
        chapterNumber: isOneShot ? '1' : chNum,
        volume: ch.attributes?.volume || undefined,
        url: `${MANGADEX_API}/at-home/server/${ch.id}`,
        pagesCount: ch.attributes?.pages,
      });
    }

    return chapters;
  },

  async getStreamPages(chapter, signal): Promise<string[]> {
    const { data } = await fetchJsonWithMirrors<MangaDexAtHomeResponse>(
      [MANGADEX_API],
      (d) => `${d}/at-home/server/${encodeURIComponent(chapter.id)}`,
      {
        signal,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        headers: { 'User-Agent': 'Nocturne/1.0' },
        referer: '',
      }
    );

    const base = data.baseUrl;
    const hash = data.chapter?.hash;
    const files = data.chapter?.data?.length ? data.chapter.data : data.chapter?.dataSaver;
    const mode = data.chapter?.data?.length ? 'data' : 'data-saver';
    if (!base || !hash || !files?.length) return [];
    return files.map((file) => `${base}/${mode}/${hash}/${file}`);
  },

  async healthCheck(signal) {
    return probeHealth([`${MANGADEX_API}/ping`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
      headers: { 'User-Agent': 'Nocturne/1.0' },
    });
  },
};
