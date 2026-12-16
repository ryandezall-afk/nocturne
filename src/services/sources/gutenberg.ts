import {
  extractFirstTagText,
  extractSelfClosingOrOpenTags,
  extractTagContents,
  formatAuthorName,
  getAttr,
  resolveUrl,
} from './html';
import {
  fetchJsonWithMirrors,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { ResolvedDownload, SourceAdapter, SourceSearchResult } from './types';

const GUTENBERG_BASE = 'https://www.gutenberg.org';
const GUTENDEX_BASE = 'https://gutendex.com';

interface GutendexResponse {
  results?: Array<{
    id: number;
    title: string;
    authors?: Array<{ name: string }>;
    summaries?: string[];
    subjects?: string[];
    formats?: Record<string, string>;
  }>;
}

function parseGutenbergOpds(xml: string, baseUrl: string): SourceSearchResult[] {
  const entries = extractTagContents(xml, 'entry');
  const results: SourceSearchResult[] = [];

  for (const entry of entries) {
    const idText = extractFirstTagText(entry, 'id');
    const bookIdMatch = idText.match(/\/ebooks\/(\d+)/);
    if (!bookIdMatch) continue; // skip navigation subsections like Subjects/Authors

    const bookId = bookIdMatch[1];
    const title = extractFirstTagText(entry, 'title');
    if (!title) continue;

    const authorBlock = extractTagContents(entry, 'author')[0] || '';
    const author = formatAuthorName(
      extractFirstTagText(authorBlock, 'name') || extractFirstTagText(entry, 'content') || 'Project Gutenberg'
    );

    const linkTags = extractSelfClosingOrOpenTags(entry, 'link');
    let coverUrl: string | undefined;
    let epubUrl: string | undefined;
    let epubRank = -1;

    const rankGutenbergEpub = (u: string): number => {
      const lower = u.toLowerCase();
      if (lower.includes('epub3.images')) return 4;
      if (lower.includes('epub.images')) return 3;
      if (lower.includes('noimages')) return 0;
      if (lower.includes('epub3')) return 2;
      return 1;
    };

    for (const tag of linkTags) {
      const rel = (getAttr(tag, 'rel') || '').toLowerCase();
      const type = (getAttr(tag, 'type') || '').toLowerCase();
      const href = getAttr(tag, 'href');
      const abs = resolveUrl(href, baseUrl);
      if (!abs) continue;

      if (!coverUrl && (rel.includes('image') || type.startsWith('image/'))) {
        coverUrl = abs;
      } else if (type.includes('epub') || abs.includes('.epub')) {
        const rank = rankGutenbergEpub(abs);
        if (rank > epubRank) {
          epubRank = rank;
          epubUrl = abs;
        }
      }
    }

    results.push({
      id: `gutenberg-${bookId}`,
      sourceId: 'gutenberg',
      sourceName: 'Project Gutenberg',
      title,
      author,
      category: 'ebooks',
      kind: 'book',
      format: 'EPUB',
      coverUrl:
        coverUrl ||
        `https://www.gutenberg.org/cache/epub/${bookId}/pg${bookId}.cover.medium.jpg`,
      synopsis:
        extractFirstTagText(entry, 'content') ||
        'Public domain edition available directly from Project Gutenberg.',
      year: 0,
      sizeLabel: '1.6 MB',
      sizeMb: 1.6,
      downloadUrl: epubUrl || `https://www.gutenberg.org/ebooks/${bookId}.epub3.images`,
      pageUrl: `https://www.gutenberg.org/ebooks/${bookId}`,
      externalId: bookId,
    });

    if (results.length >= 16) break;
  }

  return results;
}

export const gutenbergAdapter: SourceAdapter = {
  id: 'gutenberg',
  name: 'Project Gutenberg',
  subtitle: '70,000+ Public Domain EPUBs (OPDS & Gutendex)',
  category: 'ebooks',
  adapterType: 'opds',
  defaultEnabled: true,
  baseUrl: `${GUTENBERG_BASE}/ebooks/search.opds/`,
  mirrorUrls: [`${GUTENDEX_BASE}/books`],

  async search(query, signal) {
    const trimmed = query.trim();

    // Primary: fast official Project Gutenberg OPDS Atom feed
    try {
      const { text, url } = await fetchTextWithMirrors(
        [GUTENBERG_BASE],
        (d) =>
          trimmed
            ? `${d}/ebooks/search.opds/?query=${encodeURIComponent(trimmed)}`
            : `${d}/ebooks/search.opds/?sort_order=downloads`,
        {
          signal,
          timeoutMs: SEARCH_TIMEOUT_MS,
          accept: 'application/atom+xml, application/xml, text/xml;q=0.9',
        }
      );
      const parsed = parseGutenbergOpds(text, url);
      if (parsed.length > 0) return parsed;
    } catch {
      // Fall back to Gutendex JSON API
    }

    const { data } = await fetchJsonWithMirrors<GutendexResponse>(
      [GUTENDEX_BASE],
      (d) =>
        trimmed
          ? `${d}/books?search=${encodeURIComponent(trimmed)}&languages=en`
          : `${d}/books?sort=popular&languages=en`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );

    return (data.results ?? []).slice(0, 16).map((book): SourceSearchResult => ({
      id: `gutenberg-${book.id}`,
      sourceId: 'gutenberg',
      sourceName: 'Project Gutenberg',
      title: book.title,
      author: formatAuthorName(book.authors?.[0]?.name),
      category: 'ebooks',
      kind: 'book',
      format: 'EPUB',
      coverUrl:
        book.formats?.['image/jpeg'] ||
        `https://www.gutenberg.org/cache/epub/${book.id}/pg${book.id}.cover.medium.jpg`,
      synopsis:
        book.summaries?.[0] ||
        'Public domain edition available directly from Project Gutenberg.',
      year: 0,
      sizeLabel: '1.6 MB',
      sizeMb: 1.6,
      downloadUrl:
        book.formats?.['application/epub+zip'] ||
        `https://www.gutenberg.org/ebooks/${book.id}.epub3.images`,
      externalId: String(book.id),
    }));
  },

  async getDownloadUrl(item): Promise<ResolvedDownload> {
    const url =
      item.downloadUrl ||
      (item.externalId
        ? `https://www.gutenberg.org/ebooks/${item.externalId}.epub3.images`
        : undefined);
    if (!url) throw new Error('No Gutenberg EPUB URL available');
    return { url, format: 'EPUB' };
  },

  async healthCheck(signal) {
    return probeHealth(
      [
        `${GUTENBERG_BASE}/ebooks/search.opds/?sort_order=downloads`,
        `${GUTENDEX_BASE}/books?page=1`,
      ],
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );
  },
};
