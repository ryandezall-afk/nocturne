import { nativeFetchWithTimeout } from '../lib/nativeFetch';
import type {
  CatalogSeriesBook,
  DiscoverItem,
  OfficialCountSource,
  SeriesBookRole,
} from '../types/nocturne';
import { normalizeKey } from './searchGrouping';

const ENRICH_TIMEOUT_MS = 4500;
const POSITIVE_CACHE_TTL_MS = 30 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;

const OMNIBUS_OR_BOXSET_RE =
  /\b(box\s*set|boxed\s*set|omnibus|complete\s+(?:series|collection|trilogy|set)|3\s*-?\s*in\s*-?\s*1|2\s*-?\s*in\s*-?\s*1|collection\s*:|books?\s+\d+\s*(?:-|to|through|&)\s*\d+|volumes?\s+\d+\s*(?:-|to|through|&)\s*\d+|trilogy\s+bundle|bundle)\b/i;

const COMPANION_RE =
  /\b(companion|world\s+of|guide\s+to|encyclopedia|handbook|atlas|art\s+of|making\s+of|cookbook|coloring\s+book|study\s+guide|summary|trivia|almanac|chronicle\s+guide|behind\s+the\s+scenes|illustrated\s+guide|dictionary)\b/i;

const SPINOFF_RE =
  /\b(spin[\s-]?off|side\s+stor(?:y|ies)|short\s+stor(?:y|ies)|novella|anthology|gaiden|prequel\s+novella|bonus\s+story|extra\s+stories|tales\s+(?:of|from)|secret\s+history|interlude|deleted\s+scenes|origin\s+story)\b/i;

export interface SeriesBookClassification {
  role: SeriesBookRole;
  isMainLine: boolean;
}

/**
 * Classifies a book entry within a series into main-line vs. spinoff, companion, or omnibus/box set.
 */
export function classifySeriesBookRole(
  title: string,
  position?: number
): SeriesBookClassification {
  const cleanTitle = title.trim();
  if (OMNIBUS_OR_BOXSET_RE.test(cleanTitle)) {
    return { role: 'omnibus', isMainLine: false };
  }
  if (COMPANION_RE.test(cleanTitle)) {
    return { role: 'companion', isMainLine: false };
  }
  if (SPINOFF_RE.test(cleanTitle)) {
    return { role: 'spinoff', isMainLine: false };
  }
  // Fractional positions (e.g. 0.5, 1.5, 2.5) or Book 0 are typically novellas/prequels/spinoffs
  if (position !== undefined && Number.isFinite(position)) {
    if (position <= 0 || !Number.isInteger(position)) {
      return { role: 'spinoff', isMainLine: false };
    }
  }
  return { role: 'main', isMainLine: true };
}

export interface OfficialSeriesMetadata {
  seriesName: string;
  officialBookCount: number;
  seriesStatus?: string;
  officialCountSource: OfficialCountSource;
  officialCountVerified: boolean;
  mainLineBooks: CatalogSeriesBook[];
  spinoffOrCompanionBooks: CatalogSeriesBook[];
}

export interface EnrichBookSeriesOptions {
  signal?: AbortSignal;
  hardcoverApiKey?: string;
  bypassCache?: boolean;
}

interface CacheEntry {
  value: OfficialSeriesMetadata | null;
  expiresAt: number;
}

const seriesMetadataCache = new Map<string, CacheEntry>();

export function clearSeriesMetadataCache(): void {
  seriesMetadataCache.clear();
}

function getConfiguredHardcoverKey(explicit?: string): string | undefined {
  if (explicit && explicit.trim()) return explicit.trim();
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const key = env?.VITE_HARDCOVER_API_KEY;
    return key && key.trim() ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}

async function queryHardcoverSeriesMetadata(
  seriesName: string,
  author: string,
  apiKey: string,
  signal?: AbortSignal
): Promise<OfficialSeriesMetadata | null> {
  const gql = `query ($name: String!) {
    series(where: { name: { _ilike: $name } }, limit: 5) {
      id
      name
      books_count
      primary_books_count
      is_completed
      book_series(order_by: { position: asc }) {
        position
        book {
          id
          title
          release_year
        }
      }
    }
  }`;

  const res = await nativeFetchWithTimeout(
    'https://api.hardcover.app/v1/graphql',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ query: gql, variables: { name: seriesName } }),
      signal,
    },
    ENRICH_TIMEOUT_MS
  );
  if (!res.ok) return null;

  const json = (await res.json()) as {
    data?: {
      series?: Array<{
        id: number;
        name?: string;
        books_count?: number;
        primary_books_count?: number;
        is_completed?: boolean;
        book_series?: Array<{
          position?: number | null;
          book?: { id: number; title?: string; release_year?: number | null };
        }>;
      }>;
    };
  };

  const candidates = json.data?.series ?? [];
  if (candidates.length === 0) return null;

  const targetNorm = normalizeKey(seriesName);
  const best =
    candidates.find((s) => normalizeKey(s.name ?? '') === targetNorm) ?? candidates[0];

  const mainLineBooks: CatalogSeriesBook[] = [];
  const spinoffOrCompanionBooks: CatalogSeriesBook[] = [];
  const seenPos = new Set<number>();

  for (const bs of best.book_series ?? []) {
    const title = bs.book?.title?.trim();
    if (!title) continue;
    const pos = bs.position ?? undefined;
    const cls = classifySeriesBookRole(title, pos);
    const entry: CatalogSeriesBook = {
      id: `hc-${bs.book?.id ?? normalizeKey(title)}`,
      title,
      author,
      seriesPosition: pos,
      year: bs.book?.release_year ?? undefined,
      role: cls.role,
      isMainLine: cls.isMainLine,
    };
    if (cls.isMainLine) {
      if (pos !== undefined && seenPos.has(pos)) continue;
      if (pos !== undefined) seenPos.add(pos);
      mainLineBooks.push(entry);
    } else {
      spinoffOrCompanionBooks.push(entry);
    }
  }

  const officialCount =
    best.primary_books_count && best.primary_books_count > 0
      ? best.primary_books_count
      : mainLineBooks.length > 0
        ? mainLineBooks.length
        : best.books_count ?? 0;

  if (officialCount <= 0) return null;

  return {
    seriesName: best.name?.trim() || seriesName,
    officialBookCount: officialCount,
    seriesStatus: best.is_completed ? 'Finished' : undefined,
    officialCountSource: 'hardcover',
    officialCountVerified: true,
    mainLineBooks,
    spinoffOrCompanionBooks,
  };
}

async function queryWikidataSeriesMetadata(
  seriesName: string,
  author: string,
  signal?: AbortSignal
): Promise<OfficialSeriesMetadata | null> {
  // 1. Search Wikidata entities for the book series
  const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
    seriesName
  )}&language=en&format=json&limit=6&origin=*`;

  const searchRes = await nativeFetchWithTimeout(
    searchUrl,
    { method: 'GET', headers: { Accept: 'application/json' }, signal },
    ENRICH_TIMEOUT_MS
  );
  if (!searchRes.ok) return null;

  const searchJson = (await searchRes.json()) as {
    search?: Array<{
      id: string;
      label?: string;
      description?: string;
    }>;
  };

  const targetNorm = normalizeKey(seriesName);
  const candidates = searchJson.search ?? [];
  const seriesEntity = candidates.find((c) => {
    const desc = (c.description ?? '').toLowerCase();
    const labelNorm = normalizeKey(c.label ?? '');
    const isBookSeries =
      /\b(book series|novel series|trilogy|tetralogy|fantasy series|science fiction series|literary series|series of novels|book cycle)\b/i.test(
        desc
      );
    return isBookSeries && (labelNorm === targetNorm || labelNorm.includes(targetNorm) || targetNorm.includes(labelNorm));
  });

  if (!seriesEntity?.id || !/^Q\d+$/.test(seriesEntity.id)) {
    return null;
  }

  // 2. Query SPARQL for works with P179 (part of the series) or series P527 (has part) + P1545 (series ordinal)
  const sparql = `
    SELECT DISTINCT ?item ?itemLabel ?ordinal ?pubYear WHERE {
      {
        ?item p:P179 ?stmt .
        ?stmt ps:P179 wd:${seriesEntity.id} .
        OPTIONAL { ?stmt pq:P1545 ?ordinal . }
      } UNION {
        wd:${seriesEntity.id} p:P527 ?stmt2 .
        ?stmt2 ps:P527 ?item .
        OPTIONAL { ?stmt2 pq:P1545 ?ordinal . }
      }
      OPTIONAL {
        ?item wdt:P577 ?pubDate .
        BIND(YEAR(?pubDate) AS ?pubYear)
      }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }
    LIMIT 60
  `;

  const sparqlUrl = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(
    sparql
  )}`;
  const sparqlRes = await nativeFetchWithTimeout(
    sparqlUrl,
    {
      method: 'GET',
      headers: {
        Accept: 'application/sparql-results+json',
        'User-Agent': 'NocturneReader/1.0 (https://github.com/ryandezall-afk/nocturne)',
      },
      signal,
    },
    ENRICH_TIMEOUT_MS
  );
  if (!sparqlRes.ok) return null;

  const sparqlJson = (await sparqlRes.json()) as {
    results?: {
      bindings?: Array<{
        item?: { value?: string };
        itemLabel?: { value?: string };
        ordinal?: { value?: string };
        pubYear?: { value?: string };
      }>;
    };
  };

  const rows = sparqlJson.results?.bindings ?? [];
  if (rows.length === 0) return null;

  const dedupedByKey = new Map<
    string,
    { id: string; title: string; ordinal?: number; year?: number }
  >();

  for (const row of rows) {
    const rawLabel = row.itemLabel?.value?.trim();
    if (!rawLabel || /^Q\d+$/.test(rawLabel)) continue;
    const key = normalizeKey(rawLabel);
    if (!key) continue;
    const ordNum = row.ordinal?.value ? Number(row.ordinal.value) : undefined;
    const ordinal = ordNum !== undefined && Number.isFinite(ordNum) ? ordNum : undefined;
    const yearNum = row.pubYear?.value ? Number(row.pubYear.value) : undefined;
    const year = yearNum !== undefined && Number.isFinite(yearNum) ? yearNum : undefined;
    const qid = row.item?.value?.split('/').pop() || key;

    const existing = dedupedByKey.get(key);
    if (!existing) {
      dedupedByKey.set(key, { id: `wd-${qid}`, title: rawLabel, ordinal, year });
    } else {
      if (existing.ordinal === undefined && ordinal !== undefined) existing.ordinal = ordinal;
      if (existing.year === undefined && year !== undefined) existing.year = year;
    }
  }

  const mainLineBooks: CatalogSeriesBook[] = [];
  const spinoffOrCompanionBooks: CatalogSeriesBook[] = [];
  const seenMainOrdinals = new Set<number>();

  const sorted = Array.from(dedupedByKey.values()).sort((a, b) => {
    const oa = a.ordinal ?? 9999;
    const ob = b.ordinal ?? 9999;
    if (oa !== ob) return oa - ob;
    return (a.year ?? 9999) - (b.year ?? 9999);
  });

  for (const entry of sorted) {
    const cls = classifySeriesBookRole(entry.title, entry.ordinal);
    const book: CatalogSeriesBook = {
      id: entry.id,
      title: entry.title,
      author,
      seriesPosition: entry.ordinal,
      year: entry.year,
      role: cls.role,
      isMainLine: cls.isMainLine,
    };
    if (cls.isMainLine) {
      if (entry.ordinal !== undefined && seenMainOrdinals.has(entry.ordinal)) {
        continue;
      }
      if (entry.ordinal !== undefined) seenMainOrdinals.add(entry.ordinal);
      mainLineBooks.push(book);
    } else {
      spinoffOrCompanionBooks.push(book);
    }
  }

  if (mainLineBooks.length === 0) return null;

  return {
    seriesName: seriesEntity.label?.trim() || seriesName,
    officialBookCount: mainLineBooks.length,
    officialCountSource: 'wikidata',
    officialCountVerified: true,
    mainLineBooks,
    spinoffOrCompanionBooks,
  };
}

async function queryOpenLibrarySeriesMetadata(
  seriesName: string,
  author: string,
  signal?: AbortSignal
): Promise<OfficialSeriesMetadata | null> {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(
    `series:"${seriesName}"`
  )}&limit=40&fields=key,title,author_name,first_publish_year,series,isbn,cover_i`;

  const res = await nativeFetchWithTimeout(
    url,
    { method: 'GET', headers: { Accept: 'application/json' }, signal },
    ENRICH_TIMEOUT_MS
  );
  if (!res.ok) return null;

  const json = (await res.json()) as {
    docs?: Array<{
      key?: string;
      title?: string;
      author_name?: string[];
      first_publish_year?: number;
      series?: string[];
      isbn?: string[];
      cover_i?: number;
    }>;
  };

  const targetNorm = normalizeKey(seriesName);
  const mainLineBooks: CatalogSeriesBook[] = [];
  const spinoffOrCompanionBooks: CatalogSeriesBook[] = [];
  const seenKeys = new Set<string>();
  const seenPositions = new Set<number>();

  for (const doc of json.docs ?? []) {
    const title = doc.title?.trim();
    if (!title) continue;
    const tKey = normalizeKey(title);
    if (!tKey || seenKeys.has(tKey)) continue;

    // Match the specific series tag to extract ordinal if present
    let pos: number | undefined;
    let matchesSeries = false;
    for (const rawS of doc.series ?? []) {
      const m = rawS.match(/^(.+?)(?:,\s*#?(\d+(?:\.\d+)?))?$/);
      if (m) {
        const sNorm = normalizeKey(m[1]);
        if (sNorm === targetNorm || sNorm.includes(targetNorm) || targetNorm.includes(sNorm)) {
          matchesSeries = true;
          if (m[2]) {
            const parsed = Number(m[2]);
            if (Number.isFinite(parsed)) pos = parsed;
          }
          break;
        }
      }
    }
    if (!matchesSeries) continue;

    seenKeys.add(tKey);
    const cls = classifySeriesBookRole(title, pos);
    const book: CatalogSeriesBook = {
      id: `ol-${(doc.key || tKey).replace(/[^a-zA-Z0-9_-]/g, '')}`,
      title,
      author: doc.author_name?.[0]?.trim() || author,
      seriesPosition: pos,
      year: doc.first_publish_year || undefined,
      isbn: doc.isbn?.find((i) => i.length === 13) || doc.isbn?.[0],
      coverImageUrl: doc.cover_i
        ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
        : undefined,
      role: cls.role,
      isMainLine: cls.isMainLine,
    };

    if (cls.isMainLine) {
      if (pos !== undefined && seenPositions.has(pos)) continue;
      if (pos !== undefined) seenPositions.add(pos);
      mainLineBooks.push(book);
    } else {
      spinoffOrCompanionBooks.push(book);
    }
  }

  if (mainLineBooks.length < 2) return null;

  mainLineBooks.sort((a, b) => {
    const pa = a.seriesPosition ?? 999;
    const pb = b.seriesPosition ?? 999;
    if (pa !== pb) return pa - pb;
    return (a.year ?? 9999) - (b.year ?? 9999);
  });

  return {
    seriesName,
    officialBookCount: mainLineBooks.length,
    officialCountSource: 'open-library',
    officialCountVerified: true,
    mainLineBooks,
    spinoffOrCompanionBooks,
  };
}

/**
 * Non-blocking official book-series metadata enrichment with caching & graceful fallback.
 * Queries Hardcover (if API key configured) -> Wikidata (P179/P527/P1545) -> Open Library series.
 * Clearly separates main-line books from spinoffs, companions, and box sets.
 */
export async function enrichBookSeriesMetadata(
  item: DiscoverItem,
  options: EnrichBookSeriesOptions = {}
): Promise<OfficialSeriesMetadata | null> {
  // Manga & Light Novels already carry official counts from AniList / MangaDex
  if (item.kind === 'manga' || item.isLightNovel) {
    return null;
  }

  const seriesName = (item.seriesName || (item.isSeriesGroup ? item.title : '')).trim();
  if (!seriesName || seriesName.length < 2) {
    return null;
  }

  const cacheKey = normalizeKey(seriesName);
  if (!options.bypassCache) {
    const cached = seriesMetadataCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }

  if (options.signal?.aborted) return null;

  let result: OfficialSeriesMetadata | null = null;
  const author = item.author || 'Unknown Author';

  try {
    const hcKey = getConfiguredHardcoverKey(options.hardcoverApiKey);
    if (hcKey) {
      result = await queryHardcoverSeriesMetadata(seriesName, author, hcKey, options.signal).catch(
        () => null
      );
    }

    if (!result && !options.signal?.aborted) {
      result = await queryWikidataSeriesMetadata(seriesName, author, options.signal).catch(
        () => null
      );
    }

    if (!result && !options.signal?.aborted) {
      result = await queryOpenLibrarySeriesMetadata(seriesName, author, options.signal).catch(
        () => null
      );
    }
  } catch {
    result = null;
  }

  if (!options.signal?.aborted) {
    seriesMetadataCache.set(cacheKey, {
      value: result,
      expiresAt: Date.now() + (result ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS),
    });
  }

  return result;
}

/**
 * Applies enriched official book-series metadata onto a DiscoverItem without mutating the original.
 */
export function applyOfficialSeriesMetadata(
  item: DiscoverItem,
  meta: OfficialSeriesMetadata
): DiscoverItem {
  const existingBooks = item.seriesBooks ?? [];
  const mergedBooks: CatalogSeriesBook[] = [...existingBooks];
  const existingKeys = new Set(existingBooks.map((b) => normalizeKey(b.title)));

  for (const book of meta.mainLineBooks) {
    const key = normalizeKey(book.title);
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      mergedBooks.push(book);
    }
  }

  mergedBooks.sort((a, b) => {
    const pa = a.seriesPosition ?? 999;
    const pb = b.seriesPosition ?? 999;
    if (pa !== pb) return pa - pb;
    return (a.year ?? 9999) - (b.year ?? 9999);
  });

  return {
    ...item,
    officialBookCount: meta.officialBookCount,
    officialCountSource: meta.officialCountSource,
    officialCountVerified: meta.officialCountVerified,
    seriesStatus: meta.seriesStatus ?? item.seriesStatus ?? item.status,
    volumeCount: meta.officialBookCount,
    totalCountLabel: `${meta.officialBookCount} Main Books in Series`,
    seriesBooks: mergedBooks.length > 0 ? mergedBooks : item.seriesBooks,
  };
}
