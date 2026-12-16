import { stripHtml } from './html';
import { fetchJsonWithMirrors, probeHealth, SEARCH_TIMEOUT_MS } from './http';
import type { ResolvedDownload, SourceAdapter, SourceSearchResult } from './types';

const WIKISOURCE_API = 'https://en.wikisource.org/w/api.php';
const WSEXPORT_BASE = 'https://ws-export.wmcloud.org';

interface WikiSearchResponse {
  query?: {
    search?: Array<{
      pageid: number;
      title: string;
      snippet?: string;
      wordcount?: number;
      size?: number;
    }>;
  };
}

interface WikiPageImagesResponse {
  query?: {
    pages?: Record<
      string,
      {
        pageid?: number;
        title?: string;
        thumbnail?: { source?: string };
      }
    >;
  };
}

export const wikisourceAdapter: SourceAdapter = {
  id: 'wikisource',
  name: 'Wikisource',
  subtitle: 'Free Multilingual Source Texts with Direct EPUB Export',
  category: 'ebooks',
  adapterType: 'json_api',
  defaultEnabled: true,
  baseUrl: WIKISOURCE_API,

  async search(query, signal) {
    const trimmed = query.trim() || 'sherlock holmes';
    const { data } = await fetchJsonWithMirrors<WikiSearchResponse>(
      ['https://en.wikisource.org'],
      (d) =>
        `${d}/w/api.php?action=query&list=search&srnamespace=0&srsearch=${encodeURIComponent(trimmed)}&srlimit=15&format=json`,
      {
        signal,
        timeoutMs: SEARCH_TIMEOUT_MS,
        headers: { 'User-Agent': 'Nocturne/1.0 (ebook reader)' },
      }
    );

    const hits = (data.query?.search ?? []).filter(
      (h) => !h.title.includes('/') // prefer root works over sub-chapters
    );
    const chosen = hits.length > 0 ? hits : (data.query?.search ?? []);
    if (chosen.length === 0) return [];

    // Batch-fetch thumbnail covers via MediaWiki pageimages API
    const pageIds = chosen.slice(0, 14).map((h) => h.pageid).join('|');
    const coverById = new Map<number, string>();
    try {
      const { data: imgData } = await fetchJsonWithMirrors<WikiPageImagesResponse>(
        ['https://en.wikisource.org'],
        (d) =>
          `${d}/w/api.php?action=query&pageids=${pageIds}&prop=pageimages&pithumbsize=400&format=json`,
        {
          signal,
          timeoutMs: SEARCH_TIMEOUT_MS,
          headers: { 'User-Agent': 'Nocturne/1.0 (ebook reader)' },
        }
      );
      for (const page of Object.values(imgData.query?.pages ?? {})) {
        if (page.pageid && page.thumbnail?.source) {
          coverById.set(page.pageid, page.thumbnail.source);
        }
      }
    } catch {
      // covers optional
    }

    return chosen.slice(0, 14).map((hit): SourceSearchResult => {
      const pageSlug = hit.title.replace(/\s+/g, '_');
      const downloadUrl = `${WSEXPORT_BASE}/?lang=en&format=epub&page=${encodeURIComponent(pageSlug)}`;
      const snippet = stripHtml(hit.snippet);
      const authorMatch = snippet.match(/\bby\s+([A-Z][a-zA-Z.\s-]{2,40})/);
      const author = authorMatch ? authorMatch[1].trim() : 'Wikisource';

      return {
        id: `wikisource-${hit.pageid}`,
        sourceId: 'wikisource',
        sourceName: 'Wikisource',
        title: hit.title,
        author,
        category: 'ebooks',
        kind: 'book',
        format: 'EPUB',
        coverUrl:
          coverById.get(hit.pageid) ||
          'https://upload.wikimedia.org/wikipedia/commons/thumb/4/4c/Wikisource-logo.svg/320px-Wikisource-logo.svg.png',
        synopsis: snippet || 'Public-domain text exported directly to EPUB via Wikimedia WSExport.',
        year: 0,
        sizeLabel: '1.0 MB',
        sizeMb: 1.0,
        downloadUrl,
        pageUrl: `https://en.wikisource.org/wiki/${encodeURIComponent(pageSlug)}`,
        externalId: pageSlug,
      };
    });
  },

  async getDownloadUrl(item): Promise<ResolvedDownload> {
    if (item.downloadUrl && item.downloadUrl.includes('ws-export.wmcloud.org')) {
      return {
        url: item.downloadUrl,
        format: 'EPUB',
        headers: { 'User-Agent': 'Nocturne/1.0 (ebook reader)' },
      };
    }
    const slug =
      (item.externalId && !/^\d+$/.test(item.externalId) ? item.externalId : undefined) ||
      item.pageUrl?.match(/\/wiki\/([^?#]+)/)?.[1] ||
      item.title.replace(/\s+/g, '_');
    return {
      url: `${WSEXPORT_BASE}/?lang=en&format=epub&page=${encodeURIComponent(decodeURIComponent(slug))}`,
      format: 'EPUB',
      filename: `${slug}.epub`,
      headers: { 'User-Agent': 'Nocturne/1.0 (ebook reader)' },
    };
  },

  async healthCheck(signal) {
    return probeHealth(
      [`${WIKISOURCE_API}?action=query&meta=siteinfo&format=json`],
      {
        signal,
        timeoutMs: SEARCH_TIMEOUT_MS,
        headers: { 'User-Agent': 'Nocturne/1.0 (ebook reader)' },
        accept: 'application/json',
      }
    );
  },
};
