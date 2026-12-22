import { nativeFetchWithTimeout } from '../lib/nativeFetch';
import { DiscoverFilter, MediaKind } from '../types/nocturne';
import { searchMetadataCatalog } from './catalogSearch';
import { normalizeLibraryTitleKey } from './librarySync';
import { IMAGE_ACCEPT_HEADER, sourceFetch } from './sources/http';
import { getImageRefererForUrl } from './sources/registry';

const MAX_BLOB_CACHE = 200;
const FALLBACK_TTL_MS = 10 * 60 * 1000;

const blobUrlCache = new Map<string, string | null>();
const inflightBlobFetches = new Map<string, Promise<string | null>>();

const fallbackCoverCache = new Map<string, { url: string | null; expiresAt: number }>();
const inflightFallbackLookups = new Map<string, Promise<string | null>>();

function setBlobCache(key: string, value: string | null) {
  if (blobUrlCache.size >= MAX_BLOB_CACHE && !blobUrlCache.has(key)) {
    const oldestKey = blobUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldestVal = blobUrlCache.get(oldestKey);
      if (oldestVal && oldestVal.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(oldestVal);
        } catch {
          // ignore
        }
      }
      blobUrlCache.delete(oldestKey);
    }
  }
  blobUrlCache.set(key, value);
}

/**
 * Fetches a cover image using Tauri's native HTTP plugin (or browser fetch) and
 * returns a cached Blob object URL. Used as an anti-hotlink fallback when a normal
 * <img referrerPolicy="no-referrer"> fails to load in WebView.
 */
export async function fetchCoverAsBlobUrl(
  imageUrl: string,
  sourceId?: string
): Promise<string | null> {
  const cleanUrl = imageUrl.trim();
  if (!cleanUrl || cleanUrl.startsWith('blob:') || cleanUrl.startsWith('data:')) {
    return cleanUrl || null;
  }

  if (blobUrlCache.has(cleanUrl)) {
    return blobUrlCache.get(cleanUrl) ?? null;
  }

  const existing = inflightBlobFetches.get(cleanUrl);
  if (existing) return existing;

  const referer = getImageRefererForUrl(cleanUrl, sourceId);

  const task = (async (): Promise<string | null> => {
    try {
      const res = await sourceFetch(cleanUrl, {
        method: 'GET',
        referer,
        accept: IMAGE_ACCEPT_HEADER,
        timeoutMs: 8000,
      });
      if (!res.ok) {
        setBlobCache(cleanUrl, null);
        return null;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType && !contentType.startsWith('image/') && !contentType.includes('octet-stream')) {
        setBlobCache(cleanUrl, null);
        return null;
      }

      const blob = await res.blob();
      if (!blob || blob.size < 256) {
        setBlobCache(cleanUrl, null);
        return null;
      }

      const objectUrl = URL.createObjectURL(blob);
      setBlobCache(cleanUrl, objectUrl);
      return objectUrl;
    } catch {
      setBlobCache(cleanUrl, null);
      return null;
    } finally {
      inflightBlobFetches.delete(cleanUrl);
    }
  })();

  inflightBlobFetches.set(cleanUrl, task);
  return task;
}

async function queryMangaDexCover(title: string): Promise<string | null> {
  try {
    const url = `https://api.mangadex.org/manga?title=${encodeURIComponent(
      title
    )}&limit=1&includes[]=cover_art&contentRating[]=safe&contentRating[]=suggestive&order[relevance]=desc`;
    const res = await nativeFetchWithTimeout(url, { method: 'GET' }, 4000);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      data?: Array<{
        id: string;
        relationships?: Array<{ type?: string; attributes?: { fileName?: string } }>;
      }>;
    };
    const first = data.data?.[0];
    const fileName = first?.relationships?.find((r) => r.type === 'cover_art')?.attributes?.fileName;
    if (first?.id && fileName) {
      return `https://uploads.mangadex.org/covers/${first.id}/${fileName}.256.jpg`;
    }
    return null;
  } catch {
    return null;
  }
}

async function queryOpenLibraryCover(title: string, author?: string): Promise<string | null> {
  try {
    const params = new URLSearchParams({
      title,
      limit: '1',
      fields: 'cover_i,isbn,edition_key',
    });
    if (author && author !== 'Unknown Author' && !author.toLowerCase().includes('indexer')) {
      params.set('author', author);
    }
    const url = `https://openlibrary.org/search.json?${params.toString()}`;
    const res = await nativeFetchWithTimeout(url, { method: 'GET' }, 4000);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      docs?: Array<{ cover_i?: number; isbn?: string[]; edition_key?: string[] }>;
    };
    const doc = data.docs?.[0];
    if (!doc) return null;
    if (doc.cover_i) {
      return `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`;
    }
    if (doc.isbn?.[0]) {
      return `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(doc.isbn[0])}-M.jpg`;
    }
    if (doc.edition_key?.[0]) {
      return `https://covers.openlibrary.org/b/olid/${encodeURIComponent(doc.edition_key[0])}-M.jpg`;
    }
    return null;
  } catch {
    return null;
  }
}

async function queryCatalogMetadataCover(
  title: string,
  author?: string,
  kind?: MediaKind
): Promise<string | null> {
  try {
    const filter: DiscoverFilter =
      kind === 'manga'
        ? 'manga'
        : kind === 'audiobook'
          ? 'audiobook'
          : 'book';
    const res = await searchMetadataCatalog(title, { filter });
    const items = (res.items ?? []).filter(
      (it) => typeof it.coverImageUrl === 'string' && it.coverImageUrl.trim().length > 0
    );
    if (items.length === 0) return null;

    const targetTitle = normalizeLibraryTitleKey(title);
    const targetAuthor =
      author && author !== 'Unknown Author' ? normalizeLibraryTitleKey(author) : '';

    const ranked = [...items].sort((a, b) => {
      const scoreItem = (it: (typeof items)[number]) => {
        let s = 0;
        const itTitle = normalizeLibraryTitleKey(it.title || '');
        if (itTitle === targetTitle) s += 100;
        else if (itTitle.includes(targetTitle) || targetTitle.includes(itTitle)) s += 60;
        if (it.aliases?.some((al) => normalizeLibraryTitleKey(al) === targetTitle)) s += 90;
        if (targetAuthor) {
          const itAuthor = normalizeLibraryTitleKey(it.author || '');
          if (itAuthor && (itAuthor.includes(targetAuthor) || targetAuthor.includes(itAuthor))) {
            s += 30;
          }
        }
        if (kind === 'manga' && it.kind === 'manga') s += 20;
        if (kind === 'audiobook' && it.kind === 'audiobook') s += 20;
        return s;
      };
      return scoreItem(b) - scoreItem(a);
    });

    return ranked[0]?.coverImageUrl?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Background cover lookup using our canonical Search Metadata Catalog
 * (AniList, MangaDex, Google Books, Apple Books, Open Library) with direct
 * MangaDex / Open Library fallback.
 */
export async function lookupFallbackCover(
  title: string,
  author?: string,
  kind?: MediaKind
): Promise<string | null> {
  const cleanTitle = title.trim();
  if (!cleanTitle || cleanTitle.length < 2) return null;

  const cacheKey = `${kind ?? 'book'}::${cleanTitle.toLowerCase()}::${(author ?? '').toLowerCase().trim()}`;
  const cached = fallbackCoverCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  const inflight = inflightFallbackLookups.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<string | null> => {
    try {
      let found: string | null = await queryCatalogMetadataCover(cleanTitle, author, kind);
      if (!found) {
        if (kind === 'manga') {
          found = await queryMangaDexCover(cleanTitle);
          if (!found) {
            found = await queryOpenLibraryCover(cleanTitle, author);
          }
        } else {
          found = await queryOpenLibraryCover(cleanTitle, author);
        }
      }
      fallbackCoverCache.set(cacheKey, {
        url: found,
        expiresAt: Date.now() + FALLBACK_TTL_MS,
      });
      return found;
    } finally {
      inflightFallbackLookups.delete(cacheKey);
    }
  })();

  inflightFallbackLookups.set(cacheKey, task);
  return task;
}
