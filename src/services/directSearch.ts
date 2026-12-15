import { nativeFetchWithTimeout } from '../lib/nativeFetch';
import {
  CoverTheme,
  DiscoverItem,
  FileFormat,
  SearchSource,
  SourceReleaseOption,
  SourceSearchStatus,
} from '../types/nocturne';
import { groupAndMergeSearchResults } from './searchGrouping';

export const SEARCH_SOURCE_TIMEOUT_MS = 5000;

const COVER_THEMES: CoverTheme[] = [
  'dune',
  'hail-mary',
  'neuromancer',
  'foundation',
  'snow-crash',
  'hobbit',
  'expanse',
  'hyperion',
  'akira',
  'blame',
  'three-body',
  'frankenstein',
  'children-time',
  'piranesi',
];

export function pickCoverTheme(seed: string): CoverTheme {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_THEMES[Math.abs(hash) % COVER_THEMES.length];
}

export interface SourceSearchOutcome {
  status: SourceSearchStatus;
  items: DiscoverItem[];
}

function stripHtml(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatAuthorName(raw?: string | null): string {
  if (!raw) return 'Unknown Author';
  const cleaned = raw.trim();
  if (cleaned.includes(',')) {
    const [last, first] = cleaned.split(',', 2).map((s) => s.trim());
    if (first && last) return `${first} ${last}`;
  }
  return cleaned || 'Unknown Author';
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.message.toLowerCase().includes('timed out')) {
      return 'Request timed out';
    }
    return err.message;
  }
  return 'Source unreachable';
}

function extractArchiveIdFromUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(/archive\.org\/(?:details|download|metadata)\/([^/?#]+)/i);
  return match?.[1];
}

function formatDurationLabel(totalSeconds?: number, fallbackStr?: string): string | undefined {
  if (totalSeconds && totalSeconds > 0) {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
    return `${Math.max(1, mins)}m`;
  }
  if (fallbackStr && fallbackStr.includes(':')) {
    const parts = fallbackStr.split(':').map((n) => Number(n) || 0);
    if (parts.length === 3) {
      const [h, m] = parts;
      return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${Math.max(1, m)}m`;
    }
  }
  return undefined;
}

/**
 * 1. Project Gutenberg (Gutendex API) — Free Public Domain EPUBs
 */
export async function searchGutendex(
  query: string,
  page = 1,
  sourceName = 'Project Gutenberg (Gutendex API)',
  signal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const started = performance.now();
  const trimmed = query.trim();
  const url = trimmed
    ? `https://gutendex.com/books?search=${encodeURIComponent(trimmed)}&languages=en&page=${page}`
    : `https://gutendex.com/books?sort=popular&languages=en&page=${page}`;

  try {
    const res = await nativeFetchWithTimeout(
      url,
      { method: 'GET', signal },
      SEARCH_SOURCE_TIMEOUT_MS
    );
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) {
      return {
        items: [],
        status: {
          sourceId: 'gutenberg',
          sourceName,
          status: 'error',
          count: 0,
          hasMore: false,
          error: `HTTP ${res.status}`,
          latencyMs,
        },
      };
    }

    const data = (await res.json()) as {
      next?: string | null;
      results?: Array<{
        id: number;
        title: string;
        authors?: Array<{ name: string }>;
        summaries?: string[];
        subjects?: string[];
        download_count?: number;
        formats?: Record<string, string>;
      }>;
    };

    const rawResults = data.results ?? [];
    const items: DiscoverItem[] = rawResults.slice(0, 16).map((book) => {
      const author = formatAuthorName(book.authors?.[0]?.name);
      const epubUrl =
        book.formats?.['application/epub+zip'] ||
        book.formats?.['application/epub'] ||
        '';
      const pdfUrl = book.formats?.['application/pdf'] || '';
      const coverUrl =
        book.formats?.['image/jpeg'] ||
        `https://www.gutenberg.org/cache/epub/${book.id}/pg${book.id}.cover.medium.jpg`;

      const releases: SourceReleaseOption[] = [];
      if (epubUrl) {
        releases.push({
          id: `rel-gutenberg-${book.id}-epub`,
          sourceId: 'gutenberg',
          sourceName,
          sourceTier: 'direct',
          format: 'EPUB',
          sizeLabel: '1.6 MB',
          sizeMb: 1.6,
          isDirect: true,
          qualityNote: 'Public Domain EPUB',
          downloadUrl: epubUrl,
        });
      }
      if (pdfUrl) {
        releases.push({
          id: `rel-gutenberg-${book.id}-pdf`,
          sourceId: 'gutenberg',
          sourceName,
          sourceTier: 'direct',
          format: 'PDF',
          sizeLabel: '3.2 MB',
          sizeMb: 3.2,
          isDirect: true,
          qualityNote: 'Public Domain PDF',
          downloadUrl: pdfUrl,
        });
      }
      if (releases.length === 0) {
        const fallbackEpub = `https://www.gutenberg.org/ebooks/${book.id}.epub3.images`;
        releases.push({
          id: `rel-gutenberg-${book.id}-epub3`,
          sourceId: 'gutenberg',
          sourceName,
          sourceTier: 'direct',
          format: 'EPUB',
          sizeLabel: '1.6 MB',
          sizeMb: 1.6,
          isDirect: true,
          qualityNote: 'Gutenberg EPUB3',
          downloadUrl: fallbackEpub,
        });
      }

      const primary = releases[0];
      const synopsis =
        book.summaries?.[0] ||
        (book.subjects?.length
          ? `Topics: ${book.subjects.slice(0, 3).join(' · ')}.`
          : 'Public domain edition available directly from Project Gutenberg.');

      return {
        id: `gutenberg-${book.id}`,
        title: book.title,
        author,
        kind: 'book',
        format: primary.format,
        sizeLabel: primary.sizeLabel,
        sizeMb: primary.sizeMb,
        sourceId: 'gutenberg',
        sourceName,
        sourceTier: 'direct',
        sourcesCount: releases.length,
        seeds: book.download_count ?? 0,
        coverTheme: pickCoverTheme(book.title),
        coverImageUrl: coverUrl,
        downloadUrl: primary.downloadUrl,
        synopsis,
        year: 0,
        releases,
      };
    });

    return {
      items,
      status: {
        sourceId: 'gutenberg',
        sourceName,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        hasMore: Boolean(data.next),
        latencyMs,
      },
    };
  } catch (err) {
    return {
      items: [],
      status: {
        sourceId: 'gutenberg',
        sourceName,
        status: 'error',
        count: 0,
        hasMore: false,
        error: formatErrorMessage(err),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      },
    };
  }
}

/**
 * 2. Open Library — Books, Editions & Public Archive EPUB/PDF Downloads
 */
export async function searchOpenLibrary(
  query: string,
  page = 1,
  sourceName = 'Open Library',
  signal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const started = performance.now();
  const trimmed = query.trim();
  const limit = trimmed ? 16 : 12;
  const fields =
    'key,title,author_name,first_publish_year,cover_i,isbn,edition_key,ia,ebook_access,subject,number_of_pages_median';
  const url = trimmed
    ? `https://openlibrary.org/search.json?q=${encodeURIComponent(trimmed)}&language=eng&has_fulltext=true&page=${page}&limit=${limit}&fields=${fields}`
    : `https://openlibrary.org/search.json?q=subject:fiction&language=eng&has_fulltext=true&sort=rating&page=${page}&limit=${limit}&fields=${fields}`;

  try {
    const res = await nativeFetchWithTimeout(
      url,
      { method: 'GET', signal },
      SEARCH_SOURCE_TIMEOUT_MS
    );
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) {
      return {
        items: [],
        status: {
          sourceId: 'openlibrary',
          sourceName,
          status: 'error',
          count: 0,
          hasMore: false,
          error: `HTTP ${res.status}`,
          latencyMs,
        },
      };
    }

    const data = (await res.json()) as {
      numFound?: number;
      docs?: Array<{
        key?: string;
        title?: string;
        author_name?: string[];
        first_publish_year?: number;
        cover_i?: number;
        isbn?: string[];
        edition_key?: string[];
        ia?: string[];
        ebook_access?: string;
        subject?: string[];
        number_of_pages_median?: number;
      }>;
    };

    // Keep only Open Library records that actually have readable/downloadable public fulltext
    const docs = (data.docs ?? []).filter(
      (d) =>
        Boolean(d.title) &&
        Boolean(d.ia?.[0]) &&
        (d.ebook_access === 'public' || !trimmed)
    );
    const items: DiscoverItem[] = docs.slice(0, limit).map((doc, idx) => {
      const title = doc.title ?? 'Untitled';
      const author = doc.author_name?.[0] ?? 'Unknown Author';
      const id = `ol-${(doc.key ?? `${page}-${idx}`).replace(/[^a-zA-Z0-9_-]/g, '')}`;
      const coverImageUrl = doc.cover_i
        ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`
        : doc.isbn?.[0]
          ? `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(doc.isbn[0])}-M.jpg`
          : doc.edition_key?.[0]
            ? `https://covers.openlibrary.org/b/olid/${encodeURIComponent(doc.edition_key[0])}-M.jpg`
            : doc.ia?.[0]
              ? `https://archive.org/services/img/${encodeURIComponent(doc.ia[0])}`
              : undefined;

      const iaId = doc.ia?.[0];
      const isPublic = doc.ebook_access === 'public' || Boolean(iaId && !trimmed);
      const epubUrl =
        iaId && isPublic
          ? `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}.epub`
          : undefined;
      const pdfUrl =
        iaId && isPublic
          ? `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(iaId)}.pdf`
          : undefined;

      const releases: SourceReleaseOption[] = [
        {
          id: `rel-${id}-epub`,
          sourceId: 'openlibrary',
          sourceName,
          sourceTier: 'direct',
          format: 'EPUB',
          sizeLabel: doc.number_of_pages_median
            ? `${Math.max(1, +(doc.number_of_pages_median * 0.008).toFixed(1))} MB`
            : '2.4 MB',
          sizeMb: 2.4,
          isDirect: true,
          qualityNote: epubUrl ? 'Public Archive EPUB' : 'Open Library Edition',
          downloadUrl: epubUrl,
          archiveIdentifier: isPublic ? iaId : undefined,
        },
      ];

      if (pdfUrl && iaId) {
        releases.push({
          id: `rel-${id}-pdf`,
          sourceId: 'openlibrary',
          sourceName,
          sourceTier: 'direct',
          format: 'PDF',
          sizeLabel: '5.8 MB',
          sizeMb: 5.8,
          isDirect: true,
          qualityNote: 'Public Archive PDF',
          downloadUrl: pdfUrl,
          archiveIdentifier: iaId,
        });
      }

      const subjectsText = doc.subject?.slice(0, 3).join(' · ');
      return {
        id,
        title,
        author,
        kind: 'book',
        format: 'EPUB',
        sizeLabel: releases[0].sizeLabel,
        sizeMb: releases[0].sizeMb,
        sourceId: 'openlibrary',
        sourceName,
        sourceTier: 'direct',
        sourcesCount: releases.length,
        seeds: 0,
        coverTheme: pickCoverTheme(title),
        coverImageUrl,
        downloadUrl: epubUrl,
        synopsis: subjectsText
          ? `${subjectsText} · Indexed via Open Library.`
          : epubUrl
            ? 'Public domain ebook indexed via Open Library & Internet Archive.'
            : 'Edition indexed via Open Library.',
        year: doc.first_publish_year ?? 0,
        releases,
      };
    });

    const total = data.numFound ?? 0;
    return {
      items,
      status: {
        sourceId: 'openlibrary',
        sourceName,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        hasMore: page * limit < total,
        latencyMs,
      },
    };
  } catch (err) {
    return {
      items: [],
      status: {
        sourceId: 'openlibrary',
        sourceName,
        status: 'error',
        count: 0,
        hasMore: false,
        error: formatErrorMessage(err),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      },
    };
  }
}

/**
 * Shared OPDS (Atom / RSS XML) Parser used by Standard Ebooks, Feedbooks, ManyBooks, and Custom OPDS Feeds
 */
function parseOpdsXmlEntries(
  xmlText: string,
  baseUrl: string,
  source: Pick<SearchSource, 'id' | 'name' | 'protocol'>,
  page = 1,
  pageSize = 15
): { items: DiscoverItem[]; hasMore: boolean } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid OPDS/XML feed format');
  }

  const allEntries = Array.from(doc.querySelectorAll('entry, item'));
  const start = (page - 1) * pageSize;
  const pageEntries = allEntries.slice(start, start + pageSize);

  const items: DiscoverItem[] = [];

  for (let idx = 0; idx < pageEntries.length; idx += 1) {
    const entry = pageEntries[idx];
    const title = entry.querySelector('title')?.textContent?.trim();
    if (!title) continue;

    const author = formatAuthorName(
      entry.querySelector('author > name')?.textContent?.trim() ||
        entry.querySelector('author')?.textContent?.trim() ||
        entry.getElementsByTagNameNS('*', 'creator')?.[0]?.textContent?.trim() ||
        source.name
    );

    const rawSummary =
      entry.querySelector('summary')?.textContent ||
      entry.querySelector('content')?.textContent ||
      entry.querySelector('description')?.textContent ||
      '';
    const synopsis =
      stripHtml(rawSummary).slice(0, 260) ||
      `Formatted edition available directly via ${source.name}.`;

    const links = Array.from(entry.querySelectorAll('link'));
    const acqLinks = links.filter((l) => {
      const rel = (l.getAttribute('rel') || '').toLowerCase();
      const type = (l.getAttribute('type') || '').toLowerCase();
      return (
        rel.includes('acquisition') ||
        type.includes('epub') ||
        type.includes('pdf') ||
        type.includes('cbz') ||
        type.includes('audio')
      );
    });

    // Prefer standard EPUB over kepub/azw3/pdf
    const sortedAcq = [...acqLinks].sort((a, b) => {
      const aHref = (a.getAttribute('href') || '').toLowerCase();
      const bHref = (b.getAttribute('href') || '').toLowerCase();
      const aType = (a.getAttribute('type') || '').toLowerCase();
      const bType = (b.getAttribute('type') || '').toLowerCase();
      const score = (href: string, type: string) => {
        if (type.includes('epub') && !href.includes('kepub') && !href.includes('advanced')) return 0;
        if (type.includes('epub')) return 1;
        if (type.includes('cbz')) return 2;
        if (type.includes('pdf')) return 3;
        return 4;
      };
      return score(aHref, aType) - score(bHref, bType);
    });

    // Skip navigation-only OPDS catalog entries that have no acquisition link when feed has mixed links
    const hasSubsectionLink = links.some((l) =>
      (l.getAttribute('type') || '').includes('profile=opds-catalog')
    );
    if (sortedAcq.length === 0 && hasSubsectionLink) {
      continue;
    }

    const imgLink =
      links.find(
        (l) => (l.getAttribute('rel') || '').toLowerCase() === 'http://opds-spec.org/image/thumbnail'
      ) ||
      links.find(
        (l) => (l.getAttribute('rel') || '').toLowerCase() === 'http://opds-spec.org/image'
      ) ||
      links.find((l) => (l.getAttribute('rel') || '').toLowerCase().includes('image/thumbnail')) ||
      links.find((l) => (l.getAttribute('rel') || '').toLowerCase().includes('image')) ||
      links.find((l) => (l.getAttribute('type') || '').toLowerCase().startsWith('image/'));

    let coverImageUrl: string | undefined;
    const rawImgHref = imgLink?.getAttribute('href');
    if (rawImgHref) {
      try {
        coverImageUrl = new URL(rawImgHref, baseUrl).toString();
      } catch {
        coverImageUrl = undefined;
      }
    }

    const rawId =
      entry.querySelector('id')?.textContent?.trim() || `${source.id}-${start + idx}-${title}`;
    const safeId = `${source.id}-${rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-32)}`;

    const releases: SourceReleaseOption[] = [];
    for (let rIdx = 0; rIdx < sortedAcq.slice(0, 3).length; rIdx += 1) {
      const l = sortedAcq[rIdx];
      const href = l.getAttribute('href');
      if (!href) continue;
      let resolvedUrl: string;
      try {
        resolvedUrl = new URL(href, baseUrl).toString();
      } catch {
        continue;
      }
      const mime = (l.getAttribute('type') || '').toLowerCase();
      const lowerHref = resolvedUrl.toLowerCase();
      const format: FileFormat =
        mime.includes('cbz') || lowerHref.endsWith('.cbz')
          ? 'CBZ'
          : mime.includes('pdf') || lowerHref.endsWith('.pdf')
            ? 'PDF'
            : mime.includes('mpeg') || lowerHref.endsWith('.mp3')
              ? 'MP3'
              : 'EPUB';

      releases.push({
        id: `rel-${safeId}-${rIdx}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceTier: 'direct',
        format,
        sizeLabel: format === 'PDF' ? '4.0 MB' : format === 'CBZ' ? '32 MB' : '1.4 MB',
        sizeMb: format === 'PDF' ? 4.0 : format === 'CBZ' ? 32 : 1.4,
        isDirect: true,
        qualityNote: l.getAttribute('title') || `${source.protocol} Direct`,
        downloadUrl: resolvedUrl,
      });
    }

    if (releases.length === 0) {
      const fallbackLink = links.find((l) => l.getAttribute('href'))?.getAttribute('href');
      let downloadUrl: string | undefined;
      if (fallbackLink) {
        try {
          downloadUrl = new URL(fallbackLink, baseUrl).toString();
        } catch {
          downloadUrl = undefined;
        }
      }
      releases.push({
        id: `rel-${safeId}-0`,
        sourceId: source.id,
        sourceName: source.name,
        sourceTier: 'direct',
        format: 'EPUB',
        sizeLabel: '1.8 MB',
        sizeMb: 1.8,
        isDirect: true,
        qualityNote: source.protocol,
        downloadUrl,
      });
    }

    const published =
      entry.querySelector('published, issued, updated')?.textContent?.trim() || '';
    const yearMatch = published.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
    const year = yearMatch ? Number(yearMatch[1]) : 0;

    const primary = releases[0];
    items.push({
      id: safeId,
      title,
      author,
      kind: primary.format === 'CBZ' ? 'manga' : primary.format === 'MP3' ? 'audiobook' : 'book',
      format: primary.format,
      sizeLabel: primary.sizeLabel,
      sizeMb: primary.sizeMb,
      sourceId: source.id,
      sourceName: source.name,
      sourceTier: 'direct',
      sourcesCount: releases.length,
      seeds: 0,
      coverTheme: pickCoverTheme(title),
      coverImageUrl,
      downloadUrl: primary.downloadUrl,
      synopsis,
      year,
      releases,
    });
  }

  const nextLink = doc.querySelector('link[rel="next"]');
  return {
    items,
    hasMore: start + pageSize < allEntries.length || Boolean(nextLink),
  };
}

/**
 * 3. Standard Ebooks (OPDS) — High-Quality Formatted Public Domain EPUBs
 */
export async function searchStandardEbooks(
  query: string,
  page = 1,
  sourceName = 'Standard Ebooks (OPDS)',
  signal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const started = performance.now();
  const trimmed = query.trim();
  const url = trimmed
    ? `https://standardebooks.org/feeds/opds/all?query=${encodeURIComponent(trimmed)}`
    : 'https://standardebooks.org/feeds/opds/new-releases';

  try {
    const res = await nativeFetchWithTimeout(
      url,
      {
        method: 'GET',
        signal,
        headers: {
          Accept: 'application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
      },
      SEARCH_SOURCE_TIMEOUT_MS
    );
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) {
      return {
        items: [],
        status: {
          sourceId: 'standard-ebooks',
          sourceName,
          status: 'error',
          count: 0,
          hasMore: false,
          error: `HTTP ${res.status}`,
          latencyMs,
        },
      };
    }

    const xmlText = await res.text();
    const parsed = parseOpdsXmlEntries(
      xmlText,
      url,
      { id: 'standard-ebooks', name: sourceName, protocol: 'OPDS' },
      page,
      15
    );

    return {
      items: parsed.items,
      status: {
        sourceId: 'standard-ebooks',
        sourceName,
        status: parsed.items.length > 0 ? 'ok' : 'empty',
        count: parsed.items.length,
        hasMore: parsed.hasMore,
        latencyMs,
      },
    };
  } catch (err) {
    return {
      items: [],
      status: {
        sourceId: 'standard-ebooks',
        sourceName,
        status: 'error',
        count: 0,
        hasMore: false,
        error: formatErrorMessage(err),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      },
    };
  }
}

/**
 * 4. LibriVox — Free Public-Domain Audiobooks
 */
interface LibriVoxBookPayload {
  id?: string | number;
  title?: string;
  language?: string;
  description?: string;
  url_zip_file?: string;
  url_rss?: string;
  url_iarchive?: string;
  totaltime?: string;
  totaltimesecs?: number;
  copyright_year?: string;
  authors?: Array<{ first_name?: string; last_name?: string }>;
}

async function fetchLibriVoxEndpoint(
  url: string,
  signal?: AbortSignal
): Promise<LibriVoxBookPayload[]> {
  const res = await nativeFetchWithTimeout(
    url,
    { method: 'GET', signal },
    SEARCH_SOURCE_TIMEOUT_MS
  );
  // LibriVox returns 404 with {"error":"Audiobooks could not be found"} for zero matches
  if (res.status === 404) {
    return [];
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as { books?: LibriVoxBookPayload[]; error?: string };
  return Array.isArray(data.books) ? data.books : [];
}

export async function searchLibriVox(
  query: string,
  page = 1,
  sourceName = 'LibriVox',
  signal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const started = performance.now();
  const trimmed = query.trim();
  const limit = trimmed ? 15 : 10;
  const offset = (page - 1) * limit;

  try {
    let books: LibriVoxBookPayload[];
    if (trimmed) {
      const titleUrl = `https://librivox.org/api/feed/audiobooks?title=%5E${encodeURIComponent(trimmed)}&format=json&limit=${limit}&offset=${offset}&extended=1`;
      books = await fetchLibriVoxEndpoint(titleUrl, signal);

      // If searching by author name (e.g. "Jane Austen"), also check author filter when title has few hits
      if (books.length < 3 && page === 1 && !signal?.aborted) {
        const authorUrl = `https://librivox.org/api/feed/audiobooks?author=%5E${encodeURIComponent(trimmed)}&format=json&limit=${limit}&offset=0&extended=1`;
        const byAuthor = await fetchLibriVoxEndpoint(authorUrl, signal).catch(() => []);
        const seen = new Set(books.map((b) => String(b.id ?? b.title)));
        for (const ab of byAuthor) {
          const key = String(ab.id ?? ab.title);
          if (!seen.has(key)) {
            seen.add(key);
            books.push(ab);
          }
        }
      }
    } else {
      const browseUrl = `https://librivox.org/api/feed/audiobooks?format=json&limit=${limit}&offset=${offset}&extended=1`;
      books = await fetchLibriVoxEndpoint(browseUrl, signal);
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const englishBooks = books.filter(
      (b) => !b.language || b.language.trim().toLowerCase() === 'english'
    );

    const items: DiscoverItem[] = englishBooks.slice(0, limit).map((b, idx) => {
      const title = stripHtml(b.title) || 'Untitled Audiobook';
      const firstAuthor = b.authors?.[0];
      const author = firstAuthor
        ? [firstAuthor.first_name, firstAuthor.last_name].filter(Boolean).join(' ').trim() ||
          'LibriVox Volunteer'
        : 'LibriVox Volunteer';

      const iaId = extractArchiveIdFromUrl(b.url_iarchive);
      const coverImageUrl = iaId
        ? `https://archive.org/services/img/${encodeURIComponent(iaId)}`
        : undefined;
      const durationSecs = Number(b.totaltimesecs) || 0;
      const durationLabel = formatDurationLabel(durationSecs, b.totaltime) || 'Audiobook';
      const estimatedMb = durationSecs > 0 ? Math.max(8, Math.round((durationSecs / 60) * 0.9)) : 85;
      const sizeLabel = `${estimatedMb} MB`;
      const id = `librivox-${b.id ?? `${page}-${idx}`}`;

      const releases: SourceReleaseOption[] = [];
      if (b.url_rss || iaId) {
        releases.push({
          id: `rel-${id}-mp3`,
          sourceId: 'librivox',
          sourceName,
          sourceTier: 'direct',
          format: 'MP3',
          sizeLabel,
          sizeMb: estimatedMb,
          durationLabel,
          isDirect: true,
          qualityNote: 'LibriVox Public Domain MP3',
          downloadUrl: b.url_rss || b.url_zip_file,
          audioRssUrl: b.url_rss,
          archiveIdentifier: iaId,
        });
      }
      if (b.url_zip_file && b.url_zip_file !== b.url_rss) {
        releases.push({
          id: `rel-${id}-zip`,
          sourceId: 'librivox',
          sourceName,
          sourceTier: 'direct',
          format: 'MP3',
          sizeLabel,
          sizeMb: estimatedMb,
          durationLabel,
          isDirect: true,
          qualityNote: 'Full MP3 Archive ZIP',
          downloadUrl: b.url_zip_file,
          audioRssUrl: b.url_rss,
          archiveIdentifier: iaId,
        });
      }

      const primary = releases[0] ?? {
        id: `rel-${id}-fallback`,
        sourceId: 'librivox',
        sourceName,
        sourceTier: 'direct' as const,
        format: 'MP3' as const,
        sizeLabel,
        sizeMb: estimatedMb,
        durationLabel,
        isDirect: true,
        qualityNote: 'LibriVox Direct',
        downloadUrl: b.url_zip_file || b.url_rss,
        audioRssUrl: b.url_rss,
        archiveIdentifier: iaId,
      };

      const yearNum = Number(b.copyright_year) || 0;
      return {
        id,
        title,
        author,
        kind: 'audiobook',
        format: 'MP3',
        sizeLabel,
        sizeMb: estimatedMb,
        durationLabel,
        sourceId: 'librivox',
        sourceName,
        sourceTier: 'direct',
        sourcesCount: Math.max(1, releases.length),
        seeds: 0,
        coverTheme: pickCoverTheme(title),
        coverImageUrl,
        downloadUrl: primary.downloadUrl,
        synopsis:
          stripHtml(b.description).slice(0, 260) ||
          'Free public-domain audiobook recorded by LibriVox volunteers.',
        year: yearNum > 1000 && yearNum <= 2100 ? yearNum : 0,
        releases: releases.length > 0 ? releases : [primary],
      };
    });

    return {
      items,
      status: {
        sourceId: 'librivox',
        sourceName,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        hasMore: books.length >= limit,
        latencyMs,
      },
    };
  } catch (err) {
    return {
      items: [],
      status: {
        sourceId: 'librivox',
        sourceName,
        status: 'error',
        count: 0,
        hasMore: false,
        error: formatErrorMessage(err),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      },
    };
  }
}

/**
 * 5. MangaDex — Live Manga Chapters & Covers
 */
export async function searchMangaDex(
  query: string,
  page = 1,
  sourceName = 'MangaDex',
  signal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const started = performance.now();
  const trimmed = query.trim();
  const limit = trimmed ? 15 : 12;
  const offset = (page - 1) * limit;
  const base = 'https://api.mangadex.org/manga';
  const ratingParams =
    'contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica';
  const langParams =
    'availableTranslatedLanguage[]=en&hasAvailableChapters=true';
  const url = trimmed
    ? `${base}?title=${encodeURIComponent(trimmed)}&limit=${limit}&offset=${offset}&includes[]=cover_art&includes[]=author&${ratingParams}&${langParams}&order[relevance]=desc&order[followedCount]=desc`
    : `${base}?limit=${limit}&offset=${offset}&order[followedCount]=desc&includes[]=cover_art&includes[]=author&${ratingParams}&${langParams}`;

  try {
    const res = await nativeFetchWithTimeout(
      url,
      { method: 'GET', signal },
      SEARCH_SOURCE_TIMEOUT_MS
    );
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) {
      return {
        items: [],
        status: {
          sourceId: 'mangadex',
          sourceName,
          status: 'error',
          count: 0,
          hasMore: false,
          error: `HTTP ${res.status}`,
          latencyMs,
        },
      };
    }

    const data = (await res.json()) as {
      total?: number;
      data?: Array<{
        id: string;
        attributes?: {
          title?: Record<string, string>;
          altTitles?: Array<Record<string, string>>;
          description?: Record<string, string>;
          availableTranslatedLanguages?: string[];
          year?: number;
          lastChapter?: string | null;
        };
        relationships?: Array<{
          type?: string;
          attributes?: {
            fileName?: string;
            name?: string;
          };
        }>;
      }>;
    };

    const raw = (data.data ?? []).filter((item) => {
      const langs = item.attributes?.availableTranslatedLanguages;
      if (Array.isArray(langs) && langs.length > 0 && !langs.includes('en')) {
        return false;
      }
      return true;
    });
    const items: DiscoverItem[] = raw.map((item) => {
      const titles = item.attributes?.title ?? {};
      const altEnTitle = item.attributes?.altTitles?.find((a) => Boolean(a.en))?.en;
      const title =
        titles.en ||
        altEnTitle ||
        titles['ja-ro'] ||
        Object.values(titles)[0] ||
        'Untitled Manga';
      const descriptions = item.attributes?.description ?? {};
      const synopsis =
        stripHtml(descriptions.en || Object.values(descriptions)[0]).slice(0, 260) ||
        'Live manga series with direct chapter downloads from MangaDex.';
      const coverRel = item.relationships?.find((r) => r.type === 'cover_art');
      const authorRel = item.relationships?.find((r) => r.type === 'author');
      const coverFile = coverRel?.attributes?.fileName;
      const coverImageUrl = coverFile
        ? `https://uploads.mangadex.org/covers/${item.id}/${coverFile}.256.jpg`
        : undefined;
      const author = authorRel?.attributes?.name || 'MangaDex';
      const release: SourceReleaseOption = {
        id: `rel-md-${item.id}`,
        sourceId: 'mangadex',
        sourceName,
        sourceTier: 'direct',
        format: 'CBZ',
        sizeLabel: 'Chapter CBZ',
        sizeMb: 28,
        isDirect: true,
        qualityNote: 'Live MangaDex Chapters',
      };
      const parsedLastCh = item.attributes?.lastChapter
        ? Math.floor(Number(item.attributes.lastChapter))
        : 0;
      return {
        id: `mangadex-${item.id}`,
        title,
        author,
        kind: 'manga',
        format: 'CBZ',
        sizeLabel: 'Chapter CBZ',
        sizeMb: 28,
        sourceId: 'mangadex',
        sourceName,
        sourceTier: 'direct',
        sourcesCount: 1,
        seeds: 0,
        coverTheme: pickCoverTheme(title),
        coverImageUrl,
        mangadexMangaId: item.id,
        synopsis,
        volumeCount: parsedLastCh > 1 ? parsedLastCh : undefined,
        year: item.attributes?.year ?? 0,
        releases: [release],
      };
    });

    const total = data.total ?? 0;
    return {
      items,
      status: {
        sourceId: 'mangadex',
        sourceName,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        hasMore: offset + limit < total,
        latencyMs,
      },
    };
  } catch (err) {
    return {
      items: [],
      status: {
        sourceId: 'mangadex',
        sourceName,
        status: 'error',
        count: 0,
        hasMore: false,
        error: formatErrorMessage(err),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      },
    };
  }
}

/**
 * 6. Internet Archive (Books & Audio) — Preset 1-Tap Standalone Source
 */
export async function searchInternetArchive(
  query: string,
  page = 1,
  sourceName = 'Internet Archive (Books & Audio)',
  mediaScope: 'books' | 'audiobooks' | 'both' = 'both',
  signal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const started = performance.now();
  const trimmed = query.trim();
  const limit = 15;
  const safeQ = trimmed.replace(/[":()]/g, ' ').trim();

  const textClause = `(mediatype:texts AND format:(EPUB OR PDF))`;
  const audioClause = `(mediatype:audio AND (collection:librivoxaudio OR subject:audiobooks OR subject:"audio book" OR subject:"spoken word") AND format:("VBR MP3" OR MP3 OR "64Kbps MP3" OR M4B))`;
  const scopeClause =
    mediaScope === 'books'
      ? textClause
      : mediaScope === 'audiobooks'
      ? audioClause
      : `(${textClause} OR ${audioClause})`;

  const iaQuery = safeQ
    ? `(title:(${safeQ}) OR creator:(${safeQ})) AND language:(eng OR English) AND ${scopeClause}`
    : mediaScope === 'audiobooks'
    ? `language:(eng OR English) AND ${audioClause}`
    : `language:(eng OR English) AND ((mediatype:texts AND collection:gutenberg AND format:(EPUB OR PDF)) OR ${audioClause})`;

  const url =
    `https://archive.org/advancedsearch.php?q=${encodeURIComponent(iaQuery)}` +
    `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=mediatype&fl[]=year&fl[]=description&fl[]=format&fl[]=item_size` +
    `&sort[]=downloads+desc&rows=${limit}&page=${page}&output=json`;

  try {
    const res = await nativeFetchWithTimeout(
      url,
      { method: 'GET', signal },
      SEARCH_SOURCE_TIMEOUT_MS
    );
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) {
      return {
        items: [],
        status: {
          sourceId: 'internet-archive',
          sourceName,
          status: 'error',
          count: 0,
          hasMore: false,
          error: `HTTP ${res.status}`,
          latencyMs,
        },
      };
    }

    const data = (await res.json()) as {
      response?: {
        numFound?: number;
        docs?: Array<{
          identifier?: string;
          title?: string | string[];
          creator?: string | string[];
          mediatype?: string;
          year?: string | number;
          description?: string | string[];
          format?: string[];
          item_size?: number;
        }>;
      };
    };

    const docs = (data.response?.docs ?? []).filter((d) => Boolean(d.identifier && d.title));
    const items: DiscoverItem[] = docs.map((doc) => {
      const identifier = doc.identifier!;
      const title = Array.isArray(doc.title) ? doc.title[0] : doc.title || 'Untitled';
      const rawCreator = Array.isArray(doc.creator) ? doc.creator[0] : doc.creator;
      const author = formatAuthorName(rawCreator || 'Internet Archive');
      const isAudio = doc.mediatype === 'audio';
      const formats = (doc.format ?? []).map((f) => f.toLowerCase());
      const hasEpub = formats.some((f) => f.includes('epub'));
      const hasPdf = formats.some((f) => f.includes('pdf'));
      const format: FileFormat = isAudio ? 'MP3' : hasEpub ? 'EPUB' : 'PDF';
      const sizeMb = doc.item_size
        ? Math.max(0.5, +(doc.item_size / (1024 * 1024)).toFixed(1))
        : isAudio
          ? 75
          : 2.5;
      const sizeLabel = `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb} MB`;

      const primaryUrl = isAudio
        ? undefined
        : hasEpub
          ? `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(identifier)}.epub`
          : `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(identifier)}.pdf`;

      const releases: SourceReleaseOption[] = [
        {
          id: `rel-ia-${identifier}-${format.toLowerCase()}`,
          sourceId: 'internet-archive',
          sourceName,
          sourceTier: 'direct',
          format,
          sizeLabel,
          sizeMb,
          isDirect: true,
          qualityNote: isAudio ? 'Internet Archive Audio' : `Internet Archive ${format}`,
          downloadUrl: primaryUrl,
          archiveIdentifier: identifier,
        },
      ];

      if (!isAudio && hasEpub && hasPdf) {
        releases.push({
          id: `rel-ia-${identifier}-pdf`,
          sourceId: 'internet-archive',
          sourceName,
          sourceTier: 'direct',
          format: 'PDF',
          sizeLabel: `${Math.max(2, Math.round(sizeMb * 1.5))} MB`,
          sizeMb: Math.max(2, Math.round(sizeMb * 1.5)),
          isDirect: true,
          qualityNote: 'Internet Archive PDF',
          downloadUrl: `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(identifier)}.pdf`,
          archiveIdentifier: identifier,
        });
      }

      const rawDesc = Array.isArray(doc.description) ? doc.description[0] : doc.description;
      const yearNum = Number(doc.year) || 0;

      return {
        id: `ia-${identifier}`,
        title,
        author,
        kind: isAudio ? 'audiobook' : 'book',
        format,
        sizeLabel,
        sizeMb,
        sourceId: 'internet-archive',
        sourceName,
        sourceTier: 'direct',
        sourcesCount: releases.length,
        seeds: 0,
        coverTheme: pickCoverTheme(title),
        coverImageUrl: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
        downloadUrl: primaryUrl,
        synopsis:
          stripHtml(rawDesc).slice(0, 260) ||
          'Open-access archive edition available directly from Internet Archive.',
        year: yearNum > 1000 && yearNum <= 2100 ? yearNum : 0,
        releases,
      };
    });

    const total = data.response?.numFound ?? 0;
    return {
      items,
      status: {
        sourceId: 'internet-archive',
        sourceName,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        hasMore: page * limit < total,
        latencyMs,
      },
    };
  } catch (err) {
    return {
      items: [],
      status: {
        sourceId: 'internet-archive',
        sourceName,
        status: 'error',
        count: 0,
        hasMore: false,
        error: formatErrorMessage(err),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      },
    };
  }
}

function extractHtmlImageUrl(img: Element | null, baseUrl: string): string | undefined {
  if (!img) return undefined;
  const srcsetRaw = img.getAttribute('data-srcset') || img.getAttribute('srcset') || '';
  const firstSrcset = srcsetRaw
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0])
    .find(Boolean);
  const raw =
    img.getAttribute('data-src') ||
    img.getAttribute('data-lazy-src') ||
    img.getAttribute('data-original') ||
    firstSrcset ||
    img.getAttribute('src') ||
    '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:image/svg')) return undefined;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return undefined;
  }
}

function parseHtmlCatalogEntries(
  htmlText: string,
  baseUrl: string,
  source: SearchSource,
  page = 1,
  pageSize = 15
): { items: DiscoverItem[]; hasMore: boolean } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');
  const candidates = Array.from(
    doc.querySelectorAll('article, .book, .fiction-list-item, .manga-item, .story_item, .search-story-item, li')
  );

  const isManga = source.mediaTypes.includes('manga') && !source.mediaTypes.includes('books');
  const isAudio = source.mediaTypes.includes('audiobooks') && !source.mediaTypes.includes('books');
  const defaultFormat: FileFormat = isManga ? 'CBZ' : isAudio ? 'MP3' : 'EPUB';
  const defaultKind: DiscoverItem['kind'] = isManga ? 'manga' : isAudio ? 'audiobook' : 'book';

  const items: DiscoverItem[] = [];
  const seenTitles = new Set<string>();

  for (let idx = 0; idx < candidates.length; idx += 1) {
    const el = candidates[idx];
    const linkEl = el.querySelector('a[href]');
    const titleEl = el.querySelector('h1, h2, h3, h4, .title, .book-title, a[title]') || linkEl;
    const title = (titleEl?.getAttribute('title') || titleEl?.textContent || '').replace(/\s+/g, ' ').trim();
    if (!title || title.length < 2 || title.length > 160) continue;

    const norm = title.toLowerCase();
    if (seenTitles.has(norm)) continue;
    seenTitles.add(norm);

    const imgEl = el.querySelector('img');
    const coverImageUrl = extractHtmlImageUrl(imgEl, baseUrl);
    const href = linkEl?.getAttribute('href');
    let resolvedHref: string | undefined;
    if (href) {
      try {
        resolvedHref = new URL(href, baseUrl).toString();
      } catch {
        resolvedHref = undefined;
      }
    }

    const authorEl = el.querySelector('.author, .creator, [rel="author"]');
    const author = formatAuthorName(authorEl?.textContent?.trim() || source.name);
    const id = `${source.id}-html-${idx}-${title.slice(0, 14).replace(/[^a-zA-Z0-9]/g, '')}`;

    const release: SourceReleaseOption = {
      id: `rel-${id}`,
      sourceId: source.id,
      sourceName: source.name,
      sourceTier: 'direct',
      format: defaultFormat,
      sizeLabel: isManga ? 'Chapter CBZ' : isAudio ? '65 MB' : '2.0 MB',
      sizeMb: isManga ? 24 : isAudio ? 65 : 2.0,
      isDirect: true,
      qualityNote: `${source.protocol} Direct`,
      downloadUrl: resolvedHref,
    };

    items.push({
      id,
      title,
      author,
      kind: defaultKind,
      format: defaultFormat,
      sizeLabel: release.sizeLabel,
      sizeMb: release.sizeMb,
      sourceId: source.id,
      sourceName: source.name,
      sourceTier: 'direct',
      sourcesCount: 1,
      seeds: 0,
      coverTheme: pickCoverTheme(title),
      coverImageUrl,
      downloadUrl: resolvedHref,
      synopsis: `Indexed from ${source.name}.`,
      year: 0,
      releases: [release],
    });
  }

  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    hasMore: start + pageSize < items.length,
  };
}

/**
 * 7. Generic OPDS Feed / Direct Site Searcher (Feedbooks, ManyBooks, Custom OPDS, Custom Direct Site)
 */
export async function searchOpdsOrCustomSource(
  source: SearchSource,
  query: string,
  page = 1,
  signal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const started = performance.now();
  const rawUrl = source.url.trim();
  if (!/^https?:\/\//i.test(rawUrl)) {
    return {
      items: [],
      status: {
        sourceId: source.id,
        sourceName: source.name,
        status: 'error',
        count: 0,
        hasMore: false,
        error: 'Invalid source URL',
        latencyMs: 0,
      },
    };
  }

  const trimmed = query.trim();
  let targetUrl = rawUrl;
  if (trimmed) {
    if (source.searchUrlTemplate && source.searchUrlTemplate.includes('{query}')) {
      targetUrl = source.searchUrlTemplate.replace('{query}', encodeURIComponent(trimmed));
    } else if (rawUrl.includes('{query}')) {
      targetUrl = rawUrl.replace('{query}', encodeURIComponent(trimmed));
    } else {
      const sep = rawUrl.includes('?') ? '&' : '?';
      targetUrl = `${rawUrl}${sep}query=${encodeURIComponent(trimmed)}`;
    }
  } else {
    targetUrl = rawUrl.replace('{query}', '');
  }

  try {
    const res = await nativeFetchWithTimeout(
      targetUrl,
      {
        method: 'GET',
        signal,
        headers: {
          Accept:
            source.protocol === 'OPDS'
              ? 'application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
              : 'application/json, application/atom+xml, application/xml, text/xml;q=0.9, text/html;q=0.8, */*;q=0.7',
        },
      },
      SEARCH_SOURCE_TIMEOUT_MS
    );
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!res.ok) {
      return {
        items: [],
        status: {
          sourceId: source.id,
          sourceName: source.name,
          status: 'error',
          count: 0,
          hasMore: false,
          error: `HTTP ${res.status}`,
          latencyMs,
        },
      };
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const text = await res.text();

    if (
      contentType.includes('xml') ||
      text.trim().startsWith('<?xml') ||
      text.trim().startsWith('<feed') ||
      text.trim().startsWith('<rss')
    ) {
      const parsed = parseOpdsXmlEntries(text, targetUrl, source, page, 15);
      return {
        items: parsed.items,
        status: {
          sourceId: source.id,
          sourceName: source.name,
          status: parsed.items.length > 0 ? 'ok' : 'empty',
          count: parsed.items.length,
          hasMore: parsed.hasMore,
          latencyMs,
        },
      };
    }

    if (contentType.includes('html') || /^\s*<!doctype\s+html|^\s*<html/i.test(text)) {
      const parsed = parseHtmlCatalogEntries(text, targetUrl, source, page, 15);
      return {
        items: parsed.items,
        status: {
          sourceId: source.id,
          sourceName: source.name,
          status: parsed.items.length > 0 ? 'ok' : 'empty',
          count: parsed.items.length,
          hasMore: parsed.hasMore,
          latencyMs,
        },
      };
    }

    // Try JSON catalog array / { results | items | books | data }
    if (contentType.includes('json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
      const parsedJson = JSON.parse(text) as unknown;
      const list = Array.isArray(parsedJson)
        ? parsedJson
        : Array.isArray((parsedJson as Record<string, unknown>)?.results)
          ? ((parsedJson as Record<string, unknown>).results as unknown[])
          : Array.isArray((parsedJson as Record<string, unknown>)?.items)
            ? ((parsedJson as Record<string, unknown>).items as unknown[])
            : Array.isArray((parsedJson as Record<string, unknown>)?.books)
              ? ((parsedJson as Record<string, unknown>).books as unknown[])
              : [];

      const start = (page - 1) * 15;
      const slice = list.slice(start, start + 15);
      const items: DiscoverItem[] = slice
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
        .map((entry, idx) => {
          const title = String(entry.title ?? entry.name ?? 'Untitled');
          const author = formatAuthorName(
            typeof entry.author === 'string'
              ? entry.author
              : typeof entry.creator === 'string'
                ? entry.creator
                : source.name
          );
          const dl =
            typeof entry.downloadUrl === 'string'
              ? entry.downloadUrl
              : typeof entry.url === 'string'
                ? entry.url
                : undefined;
          const cover =
            typeof entry.cover === 'string'
              ? entry.cover
              : typeof entry.coverImageUrl === 'string'
                ? entry.coverImageUrl
                : undefined;
          const id = `${source.id}-${start + idx}-${title.slice(0, 14).replace(/[^a-zA-Z0-9]/g, '')}`;
          const release: SourceReleaseOption = {
            id: `rel-${id}`,
            sourceId: source.id,
            sourceName: source.name,
            sourceTier: 'direct',
            format: 'EPUB',
            sizeLabel: '2.2 MB',
            sizeMb: 2.2,
            isDirect: true,
            qualityNote: source.protocol,
            downloadUrl: dl,
          };
          return {
            id,
            title,
            author,
            kind: 'book',
            format: 'EPUB',
            sizeLabel: '2.2 MB',
            sizeMb: 2.2,
            sourceId: source.id,
            sourceName: source.name,
            sourceTier: 'direct',
            sourcesCount: 1,
            seeds: 0,
            coverTheme: pickCoverTheme(title),
            coverImageUrl: cover,
            downloadUrl: dl,
            synopsis: stripHtml(String(entry.synopsis ?? entry.description ?? '')) || `Indexed from ${source.name}.`,
            year: Number(entry.year) || 0,
            releases: [release],
          };
        });

      return {
        items,
        status: {
          sourceId: source.id,
          sourceName: source.name,
          status: items.length > 0 ? 'ok' : 'empty',
          count: items.length,
          hasMore: start + 15 < list.length,
          latencyMs,
        },
      };
    }

    return {
      items: [],
      status: {
        sourceId: source.id,
        sourceName: source.name,
        status: 'error',
        count: 0,
        hasMore: false,
        error: 'Unsupported response (expected OPDS XML or JSON)',
        latencyMs,
      },
    };
  } catch (err) {
    return {
      items: [],
      status: {
        sourceId: source.id,
        sourceName: source.name,
        status: 'error',
        count: 0,
        hasMore: false,
        error: formatErrorMessage(err),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      },
    };
  }
}

/**
 * Returns the best live reachability probe URL for a given direct source.
 */
export function getDirectSourceProbeUrl(source: SearchSource): string {
  switch (source.id) {
    case 'gutenberg':
      return 'https://gutendex.com/books?page=1';
    case 'openlibrary':
      return 'https://openlibrary.org/search.json?q=book&limit=1';
    case 'standard-ebooks':
      return 'https://standardebooks.org/feeds/opds/new-releases';
    case 'librivox':
      return 'https://librivox.org/api/feed/audiobooks?format=json&limit=1';
    case 'mangadex':
      return 'https://api.mangadex.org/manga?limit=1';
    case 'internet-archive':
      return 'https://archive.org/advancedsearch.php?q=mediatype:texts&rows=1&output=json';
    default:
      return source.url.trim().replace('{query}', 'test');
  }
}

/**
 * Interleaves items across sources round-robin and deduplicates identical (title, author, kind)
 * entries by merging their releases into a single Discover card with multi-source releases.
 */
export function mergeAndInterleaveDiscoverItems(
  buckets: DiscoverItem[][],
  query = ''
): DiscoverItem[] {
  return groupAndMergeSearchResults(buckets, query);
}
