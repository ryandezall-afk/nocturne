import { nativeFetchWithTimeout } from '../lib/nativeFetch';
import type {
  CatalogSeriesBook,
  CoverTheme,
  DiscoverFilter,
  DiscoverItem,
  FileFormat,
  MediaKind,
  SearchSource,
  SourceSearchStatus,
} from '../types/nocturne';
import { getAdapterForSource } from './sources/registry';
import { normalizeKey, parseSeriesTitle, stripTitleNoise } from './searchGrouping';
import { classifySeriesBookRole } from './seriesMetadata';

const CATALOG_TIMEOUT_MS = 6000;
const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const GOOGLE_BOOKS_COOLDOWN_MS = 5 * 60 * 1000;
export const GOOGLE_BOOKS_API_KEY_STORAGE_KEY = 'nocturne_google_books_api_key';

let googleBooksCooldownUntil = 0;

export function isGoogleBooksInCooldown(now = Date.now()): boolean {
  return googleBooksCooldownUntil > now;
}

export function resetGoogleBooksCooldown(): void {
  googleBooksCooldownUntil = 0;
}

export function getGoogleBooksApiKey(explicitKey?: string): string | undefined {
  if (explicitKey && explicitKey.trim()) return explicitKey.trim();
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      const saved = globalThis.localStorage.getItem(GOOGLE_BOOKS_API_KEY_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    }
  } catch {
    // ignore storage errors in restricted environments
  }
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const viteKey = env?.VITE_GOOGLE_BOOKS_API_KEY;
    if (viteKey && viteKey.trim()) return viteKey.trim();
  } catch {
    // ignore
  }
  try {
    const nodeEnv = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } })
      .process?.env;
    const procKey = nodeEnv?.VITE_GOOGLE_BOOKS_API_KEY;
    if (procKey && procKey.trim()) return procKey.trim();
  } catch {
    // ignore
  }
  return undefined;
}

export function setGoogleBooksApiKeyOverride(apiKey?: string): void {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      const trimmed = apiKey?.trim();
      if (trimmed) {
        globalThis.localStorage.setItem(GOOGLE_BOOKS_API_KEY_STORAGE_KEY, trimmed);
      } else {
        globalThis.localStorage.removeItem(GOOGLE_BOOKS_API_KEY_STORAGE_KEY);
      }
    }
  } catch {
    // ignore
  }
}

export function buildGoogleBooksUrl(query: string, apiKey?: string): string {
  const effectiveQuery = query.trim() || 'bestselling fiction';
  const params = new URLSearchParams();
  params.set('q', effectiveQuery);
  params.set('printType', 'books');
  params.set('maxResults', '20');
  // Apply English language restriction when the query uses Latin characters
  if (/^[\x20-\x7E\u00C0-\u024F]+$/.test(effectiveQuery)) {
    params.set('langRestrict', 'en');
  }
  const resolvedKey = getGoogleBooksApiKey(apiKey);
  if (resolvedKey) {
    params.set('key', resolvedKey);
  }
  return `https://www.googleapis.com/books/v1/volumes?${params.toString()}`;
}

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

function pickCoverTheme(seed: string): CoverTheme {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_THEMES[Math.abs(hash) % COVER_THEMES.length];
}

const JUNK_CATALOG_RE =
  /\b(summary of|study guide|cliff\s*notes|sparknotes|book\s*summary|analysis of|workbook|companion guide|trivia|quiz book|coloring book|sheet music|songbook|piano\s+solo|guitar\s+tab|vocal\s+score|soundtrack|live at|concert|bootleg|fan\s*edit)\b/i;

const STUDY_PENALTY_RE =
  /\b(summary|guide|companion|unofficial|annotated\s+edition|abridged|trivia|journal|notebook)\b/i;

const MUSIC_SUBJECT_RE =
  /\b(sheet music|piano music|songs and music|librettos|scores|discography)\b/i;

export interface CatalogHit {
  id: string;
  title: string;
  author: string;
  kind: MediaKind;
  format: FileFormat;
  catalogSource: 'open-library' | 'google-books' | 'apple-books' | 'anilist' | 'mangadex' | 'web-novel';
  isLightNovel?: boolean;
  aliases: string[];
  isbn?: string;
  mangadexMangaId?: string;
  coverImageUrl?: string;
  synopsis: string;
  year: number;
  status?: string;
  totalChapters?: number;
  totalVolumes?: number;
  seriesName?: string;
  seriesPosition?: number;
  popularityScore: number;
  /** Optional direct download/page URL for web-novel fallback hits */
  directUrl?: string;
  directSourceId?: string;
  directSourceName?: string;
}

export interface CatalogSearchResult {
  items: DiscoverItem[];
  statuses: SourceSearchStatus[];
  fromCache: boolean;
  latencyMs: number;
}

const catalogCache = new Map<string, { result: CatalogSearchResult; expiresAt: number }>();

export function clearCatalogSearchCache(): void {
  catalogCache.clear();
}

function cleanSynopsis(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function isJunkCatalogEntry(title: string, subjects: string[] = []): boolean {
  if (!title.trim()) return true;
  if (JUNK_CATALOG_RE.test(title)) return true;
  if (subjects.some((s) => MUSIC_SUBJECT_RE.test(s))) return true;
  return false;
}

export interface GoogleBooksImageLinks {
  extraLarge?: string;
  large?: string;
  medium?: string;
  thumbnail?: string;
  smallThumbnail?: string;
}

/**
 * Picks the highest available Google Books cover URL, forces HTTPS (required on Android WebView),
 * and strips `&edge=curl` without blindly mutating `zoom=` parameters.
 */
export function normalizeGoogleBooksCover(
  imageLinks?: GoogleBooksImageLinks | string
): string | undefined {
  const raw =
    typeof imageLinks === 'string'
      ? imageLinks
      : imageLinks?.extraLarge ||
        imageLinks?.large ||
        imageLinks?.medium ||
        imageLinks?.thumbnail ||
        imageLinks?.smallThumbnail;

  if (!raw || !raw.trim()) return undefined;
  let normalized = raw.trim().replace(/^http:\/\//i, 'https://');
  normalized = normalized.replace(/([?&])edge=curl(&?)/gi, (_m, sep: string, trailing: string) => {
    if (sep === '?' && trailing === '&') return '?';
    if (sep === '&' && trailing === '&') return '&';
    return '';
  });
  normalized = normalized.replace(/[?&]+$/, '');
  return normalized;
}

function dedupeStrings(values: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    const trimmed = val?.trim();
    if (!trimmed) continue;
    const key = normalizeKey(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function matchesFilter(hit: CatalogHit, filter: DiscoverFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'manga':
      return hit.kind === 'manga' && !hit.isLightNovel;
    case 'light-novel':
      return Boolean(hit.isLightNovel) || hit.catalogSource === 'web-novel';
    case 'audiobook':
      return hit.kind === 'audiobook' || (hit.kind === 'book' && !hit.isLightNovel);
    case 'book':
      return (hit.kind === 'book' || hit.kind === 'series') && !hit.isLightNovel;
    default:
      return true;
  }
}

function computeCatalogScore(hit: CatalogHit, query: string): number {
  const nq = normalizeKey(query);
  const nt = normalizeKey(hit.title);
  const na = normalizeKey(hit.author);
  const aliasesNorm = hit.aliases.map((a) => normalizeKey(a));

  let score = 0;
  if (nq) {
    if (nt === nq || aliasesNorm.includes(nq)) {
      score += 320;
    } else if (nt.startsWith(nq) || aliasesNorm.some((a) => a.startsWith(nq))) {
      score += 220;
    } else if (nt.includes(nq) || aliasesNorm.some((a) => a.includes(nq))) {
      score += 140;
    } else if (na.includes(nq)) {
      score += 90;
    } else {
      const qTokens = nq.split(/\s+/).filter((t) => t.length >= 2);
      const matched = qTokens.filter((t) => nt.includes(t) || na.includes(t) || aliasesNorm.some((a) => a.includes(t)));
      score += matched.length * 28;
    }
  }

  // Popularity & completeness
  score += Math.min(180, hit.popularityScore);
  if (hit.coverImageUrl) score += 25;
  if (hit.synopsis.length > 40) score += 15;
  if (hit.isbn) score += 10;

  // Prefer official manga/book entries over study guides/companions
  if (STUDY_PENALTY_RE.test(hit.title)) {
    score -= 180;
  }

  return score;
}

/**
 * Pure deduplication, series grouping, junk filtering, and official-first ranking
 * for Stage 1 catalog hits. Exported for unit testing.
 */
export function processCatalogHits(
  rawHits: CatalogHit[],
  query: string,
  filter: DiscoverFilter = 'all'
): DiscoverItem[] {
  // 1. Filter out junk & non-matching filter entries
  const filtered = rawHits.filter(
    (h) => !isJunkCatalogEntry(h.title) && matchesFilter(h, filter)
  );

  // 2. Deduplicate identical titles across catalog providers (including alias matches in the same kindBucket)
  const dedupedMap = new Map<string, CatalogHit>();
  const aliasToMergeKey = new Map<string, string>();

  for (const hit of filtered) {
    const parsed = parseSeriesTitle(hit.title, hit.seriesName, hit.seriesPosition);
    const titleKey = normalizeKey(parsed.cleanTitle || hit.title);
    const kindBucket =
      hit.isLightNovel ? 'ln' : hit.kind === 'manga' ? 'manga' : 'book';
    let mergeKey = `${kindBucket}::${titleKey}`;

    if (!dedupedMap.has(mergeKey)) {
      const candidateAliases = [hit.title, ...hit.aliases]
        .map((a) => normalizeKey(a))
        .filter((a) => a.length >= 4);
      for (const aKey of candidateAliases) {
        const mapped = aliasToMergeKey.get(`${kindBucket}::${aKey}`);
        if (mapped && dedupedMap.has(mapped)) {
          mergeKey = mapped;
          break;
        }
      }
    }

    const existing = dedupedMap.get(mergeKey);
    if (!existing) {
      const entry: CatalogHit = {
        ...hit,
        title: parsed.cleanTitle || hit.title,
        seriesName: hit.seriesName || (parsed.number !== undefined ? parsed.seriesTitle : undefined),
        seriesPosition: hit.seriesPosition ?? parsed.number,
        aliases: dedupeStrings([hit.title, ...hit.aliases]),
      };
      dedupedMap.set(mergeKey, entry);
      for (const a of entry.aliases) {
        const ak = normalizeKey(a);
        if (ak.length >= 4) aliasToMergeKey.set(`${kindBucket}::${ak}`, mergeKey);
      }
    } else {
      // Merge metadata into canonical entry
      const mergedAliases = dedupeStrings([
        existing.title,
        ...existing.aliases,
        hit.title,
        ...hit.aliases,
      ]);
      const pickAuthor =
        existing.author === 'Unknown Author' && hit.author !== 'Unknown Author'
          ? hit.author
          : existing.author;
      const pickCover = existing.coverImageUrl || hit.coverImageUrl;
      const pickSynopsis =
        hit.synopsis.length > existing.synopsis.length ? hit.synopsis : existing.synopsis;

      dedupedMap.set(mergeKey, {
        ...existing,
        author: pickAuthor,
        coverImageUrl: pickCover,
        synopsis: pickSynopsis,
        isbn: existing.isbn || hit.isbn,
        mangadexMangaId: existing.mangadexMangaId || hit.mangadexMangaId,
        year: existing.year || hit.year,
        status: existing.status || hit.status,
        totalChapters: Math.max(existing.totalChapters ?? 0, hit.totalChapters ?? 0) || undefined,
        totalVolumes: Math.max(existing.totalVolumes ?? 0, hit.totalVolumes ?? 0) || undefined,
        seriesName: existing.seriesName || hit.seriesName,
        seriesPosition: existing.seriesPosition ?? hit.seriesPosition,
        popularityScore: Math.max(existing.popularityScore, hit.popularityScore) + 15,
        aliases: mergedAliases,
      });
    }
  }

  const deduped = Array.from(dedupedMap.values());

  // 3. Group multi-book series (for books / light novels when seriesName is present)
  const seriesBuckets = new Map<string, CatalogHit[]>();
  const standaloneHits: CatalogHit[] = [];

  for (const hit of deduped) {
    if (hit.kind === 'manga') {
      // Manga are already single series entries on AniList / MangaDex
      standaloneHits.push(hit);
      continue;
    }
    const parsed = parseSeriesTitle(hit.title, hit.seriesName, hit.seriesPosition);
    if (hit.seriesName || (parsed.number !== undefined && parsed.seriesKey.length >= 3)) {
      const sKey = normalizeKey(hit.seriesName || parsed.seriesTitle);
      const list = seriesBuckets.get(sKey) ?? [];
      list.push({
        ...hit,
        seriesName: hit.seriesName || parsed.seriesTitle,
        seriesPosition: hit.seriesPosition ?? parsed.number,
      });
      seriesBuckets.set(sKey, list);
    } else {
      standaloneHits.push(hit);
    }
  }

  const results: Array<{ item: DiscoverItem; score: number }> = [];

  const toDiscoverItem = (hit: CatalogHit, score: number): DiscoverItem => {
    const effectiveKind: MediaKind =
      filter === 'audiobook' && hit.kind === 'book' ? 'audiobook' : hit.kind;
    const effectiveFormat: FileFormat =
      effectiveKind === 'audiobook'
        ? 'M4B'
        : hit.kind === 'manga'
          ? 'CBZ'
          : 'EPUB';

    const countBadge =
      hit.kind === 'manga' && hit.totalChapters
        ? `${hit.totalChapters} Chapters`
        : hit.totalVolumes && hit.totalVolumes > 1
          ? `${hit.totalVolumes} Volumes`
          : hit.isLightNovel
            ? 'Light Novel'
            : undefined;

    const isCanonicalAuthority =
      hit.catalogSource === 'anilist' || hit.catalogSource === 'mangadex';
    const hasOfficialCount =
      isCanonicalAuthority &&
      ((hit.totalChapters !== undefined && hit.totalChapters > 0) ||
        (hit.totalVolumes !== undefined && hit.totalVolumes > 0));

    return {
      id: hit.id,
      title: hit.title,
      author: hit.author || 'Unknown Author',
      kind: effectiveKind,
      format: effectiveFormat,
      sizeLabel: hit.kind === 'manga' ? 'Catalog' : 'Metadata',
      sizeMb: 0,
      sourceId: `catalog-${hit.catalogSource}`,
      sourceName:
        hit.catalogSource === 'anilist'
          ? 'AniList'
          : hit.catalogSource === 'mangadex'
            ? 'MangaDex'
            : hit.catalogSource === 'google-books'
              ? 'Google Books'
              : hit.catalogSource === 'apple-books'
                ? 'Apple Books'
                : hit.catalogSource === 'open-library'
                  ? 'Open Library'
                  : hit.directSourceName || 'Web Novel',
      sourceTier: 'direct',
      sourcesCount: 0,
      seeds: 0,
      coverTheme: pickCoverTheme(hit.title),
      coverImageUrl: hit.coverImageUrl,
      downloadUrl: hit.directUrl,
      mangadexMangaId: hit.mangadexMangaId,
      synopsis:
        hit.synopsis ||
        `${hit.title}${hit.author ? ` by ${hit.author}` : ''}. Tap to resolve live sources.`,
      volumeCount: hit.totalChapters ?? hit.totalVolumes,
      year: hit.year || 0,
      releases: [],
      seriesKey: hit.seriesName ? normalizeKey(hit.seriesName) : undefined,
      seriesName: hit.seriesName,
      seriesNumber: hit.seriesPosition,
      totalCountLabel: countBadge,
      bestItemCount: hit.totalChapters ?? hit.totalVolumes ?? 1,
      countUnit: hit.kind === 'manga' ? 'chapters' : 'books',
      isCatalogOnly: hit.catalogSource !== 'web-novel',
      isLightNovel: hit.isLightNovel,
      catalogSource: hit.catalogSource,
      aliases: hit.aliases,
      isbn: hit.isbn,
      status: hit.status,
      totalChapters: hit.totalChapters,
      totalVolumes: hit.totalVolumes,
      officialChapterCount: isCanonicalAuthority ? hit.totalChapters : undefined,
      officialVolumeCount: isCanonicalAuthority ? hit.totalVolumes : undefined,
      seriesStatus: hit.status,
      officialCountSource:
        hasOfficialCount && (hit.catalogSource === 'anilist' || hit.catalogSource === 'mangadex')
          ? hit.catalogSource
          : 'inferred',
      officialCountVerified: hasOfficialCount,
      popularityScore: score,
    };
  };

  for (const hit of standaloneHits) {
    const score = computeCatalogScore(hit, query);
    results.push({ item: toDiscoverItem(hit, score), score });
  }

  for (const [sKey, members] of seriesBuckets.entries()) {
    if (members.length === 1) {
      const single = members[0];
      const score = computeCatalogScore(single, query);
      results.push({ item: toDiscoverItem(single, score), score });
      continue;
    }

    const sortedMembers = [...members].sort((a, b) => {
      const posA = a.seriesPosition ?? 999;
      const posB = b.seriesPosition ?? 999;
      if (posA !== posB) return posA - posB;
      return (a.year || 9999) - (b.year || 9999);
    });

    const lead = sortedMembers[0];
    const seriesTitle = lead.seriesName || stripTitleNoise(lead.title);
    const seriesBooks: CatalogSeriesBook[] = sortedMembers.map((m, idx) => {
      const pos = m.seriesPosition ?? idx + 1;
      const cls = classifySeriesBookRole(m.title, m.seriesPosition);
      return {
        id: m.id,
        title: m.title,
        author: m.author,
        seriesPosition: pos,
        year: m.year || undefined,
        isbn: m.isbn,
        coverImageUrl: m.coverImageUrl,
        synopsis: m.synopsis,
        role: cls.role,
        isMainLine: cls.isMainLine,
      };
    });
    const mainLineBookCount =
      seriesBooks.filter((b) => b.isMainLine !== false).length || seriesBooks.length;

    const bestCover = sortedMembers.find((m) => m.coverImageUrl)?.coverImageUrl;
    const bestSynopsis =
      sortedMembers.find((m) => m.synopsis.length > 40)?.synopsis || lead.synopsis;
    const allAliases = dedupeStrings([
      seriesTitle,
      ...sortedMembers.flatMap((m) => [m.title, ...m.aliases]),
    ]);
    const maxPop = Math.max(...sortedMembers.map((m) => m.popularityScore));
    const seriesScore =
      computeCatalogScore(
        { ...lead, title: seriesTitle, aliases: allAliases, popularityScore: maxPop },
        query
      ) + 25;

    const effectiveFormat: FileFormat = filter === 'audiobook' ? 'M4B' : 'EPUB';

    results.push({
      score: seriesScore,
      item: {
        id: `series-${sKey}`,
        title: seriesTitle,
        author: lead.author || 'Unknown Author',
        kind: 'series',
        format: effectiveFormat,
        sizeLabel: `${seriesBooks.length} Books`,
        sizeMb: 0,
        sourceId: `catalog-${lead.catalogSource}`,
        sourceName: 'Series Catalog',
        sourceTier: 'direct',
        sourcesCount: 0,
        seeds: 0,
        coverTheme: pickCoverTheme(seriesTitle),
        coverImageUrl: bestCover,
        synopsis:
          bestSynopsis ||
          `${seriesTitle} (${seriesBooks.length} books). Tap to resolve sources for every book in this series.`,
        volumeCount: seriesBooks.length,
        year: lead.year || 0,
        releases: [],
        seriesKey: sKey,
        seriesName: seriesTitle,
        isSeriesGroup: true,
        totalCountLabel: `${seriesBooks.length} Books in Series`,
        bestItemCount: seriesBooks.length,
        countUnit: 'books',
        isCatalogOnly: true,
        isLightNovel: lead.isLightNovel,
        catalogSource: lead.catalogSource,
        aliases: allAliases,
        isbn: lead.isbn,
        seriesBooks,
        officialBookCount: mainLineBookCount,
        officialCountSource: 'inferred',
        officialCountVerified: false,
        seriesStatus: lead.status,
        popularityScore: seriesScore,
      },
    });
  }

  return results
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

// ============================================================================
// Stage 1 Catalog Provider Queries
// ============================================================================

async function queryOpenLibraryCatalog(
  query: string,
  signal?: AbortSignal
): Promise<CatalogHit[]> {
  const effectiveQuery = query.trim() || 'science fiction fantasy';
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(effectiveQuery)}&limit=16&fields=key,title,author_name,first_publish_year,isbn,cover_i,subject,edition_count,series`;
  const res = await nativeFetchWithTimeout(
    url,
    { method: 'GET', headers: { Accept: 'application/json' }, signal },
    CATALOG_TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`Open Library HTTP ${res.status}`);
  const data = (await res.json()) as {
    docs?: Array<{
      key?: string;
      title?: string;
      author_name?: string[];
      first_publish_year?: number;
      isbn?: string[];
      cover_i?: number;
      subject?: string[];
      edition_count?: number;
      series?: string[];
    }>;
  };

  const docs = data.docs ?? [];
  return docs
    .filter((d) => d.title && !isJunkCatalogEntry(d.title, d.subject ?? []))
    .map((d, idx) => {
      const title = d.title!.trim();
      const author = d.author_name?.[0]?.trim() || 'Unknown Author';
      const isbn13 = d.isbn?.find((i) => i.length === 13) || d.isbn?.[0];
      const coverUrl = d.cover_i
        ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`
        : undefined;
      const rawSeries = d.series?.[0];
      let seriesName: string | undefined;
      let seriesPos: number | undefined;
      if (rawSeries) {
        const m = rawSeries.match(/^(.+?)(?:,\s*#?(\d+(?:\.\d+)?))?$/);
        if (m) {
          seriesName = m[1].trim();
          if (m[2]) seriesPos = Number(m[2]);
        }
      }
      return {
        id: `ol-${(d.key || `${idx}`).replace(/[^a-zA-Z0-9_-]/g, '')}`,
        title,
        author,
        kind: 'book' as const,
        format: 'EPUB' as const,
        catalogSource: 'open-library' as const,
        aliases: [title],
        isbn: isbn13,
        coverImageUrl: coverUrl,
        synopsis: d.subject?.slice(0, 4).join(' · ') || '',
        year: d.first_publish_year || 0,
        seriesName,
        seriesPosition: seriesPos,
        popularityScore: Math.min(140, (d.edition_count ?? 1) * 2),
      };
    });
}

async function queryGoogleBooksCatalog(
  query: string,
  signal?: AbortSignal,
  apiKey?: string
): Promise<CatalogHit[]> {
  if (isGoogleBooksInCooldown()) {
    return [];
  }

  const url = buildGoogleBooksUrl(query, apiKey);
  const res = await nativeFetchWithTimeout(
    url,
    { method: 'GET', headers: { Accept: 'application/json' }, signal },
    CATALOG_TIMEOUT_MS
  );
  if (res.status === 429 || res.status === 403) {
    googleBooksCooldownUntil = Date.now() + GOOGLE_BOOKS_COOLDOWN_MS;
    console.warn(
      `[Nocturne] Google Books returned HTTP ${res.status}; pausing Google Books requests for 5 minutes and falling back to Open Library & Apple Books.`
    );
    return [];
  }
  if (!res.ok) throw new Error(`Google Books HTTP ${res.status}`);
  const data = (await res.json()) as {
    items?: Array<{
      id?: string;
      volumeInfo?: {
        title?: string;
        subtitle?: string;
        authors?: string[];
        publishedDate?: string;
        description?: string;
        categories?: string[];
        ratingsCount?: number;
        industryIdentifiers?: Array<{ type?: string; identifier?: string }>;
        imageLinks?: GoogleBooksImageLinks;
      };
    }>;
  };

  const items = data.items ?? [];
  return items
    .filter((item) => {
      const vi = item.volumeInfo;
      if (!vi?.title) return false;
      const cats = vi.categories ?? [];
      if (cats.some((c) => /music|study aids/i.test(c))) return false;
      return !isJunkCatalogEntry(vi.title, cats);
    })
    .map((item, idx) => {
      const vi = item.volumeInfo!;
      const title = vi.title!.trim();
      const author = vi.authors?.[0]?.trim() || 'Unknown Author';
      const isbn13 =
        vi.industryIdentifiers?.find((i) => i.type === 'ISBN_13')?.identifier ||
        vi.industryIdentifiers?.find((i) => i.type === 'ISBN_10')?.identifier;
      const yearMatch = vi.publishedDate?.match(/\d{4}/);
      const year = yearMatch ? Number(yearMatch[0]) : 0;
      const coverUrl = normalizeGoogleBooksCover(vi.imageLinks);
      const parsed = parseSeriesTitle(vi.subtitle ? `${title}: ${vi.subtitle}` : title);

      return {
        id: `gb-${item.id || idx}`,
        title,
        author,
        kind: 'book' as const,
        format: 'EPUB' as const,
        catalogSource: 'google-books' as const,
        aliases: dedupeStrings([title, vi.subtitle ? `${title}: ${vi.subtitle}` : undefined]),
        isbn: isbn13,
        coverImageUrl: coverUrl,
        synopsis: cleanSynopsis(vi.description),
        year,
        seriesName: parsed.number !== undefined ? parsed.seriesTitle : undefined,
        seriesPosition: parsed.number,
        popularityScore: Math.min(150, 40 + (vi.ratingsCount ?? 0) / 20),
      };
    });
}

async function queryAppleBooksCatalog(
  query: string,
  filter: DiscoverFilter,
  signal?: AbortSignal
): Promise<CatalogHit[]> {
  const effectiveQuery = query.trim() || 'bestselling fiction';
  const isAudioFilter = filter === 'audiobook';
  const media = isAudioFilter ? 'audiobook' : 'ebook';
  const params = new URLSearchParams();
  params.set('term', effectiveQuery);
  params.set('media', media);
  params.set('limit', '20');
  params.set('country', 'US');

  const url = `https://itunes.apple.com/search?${params.toString()}`;
  const res = await nativeFetchWithTimeout(
    url,
    { method: 'GET', headers: { Accept: 'application/json' }, signal },
    CATALOG_TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`Apple Books HTTP ${res.status}`);

  const data = (await res.json()) as {
    results?: Array<{
      trackId?: number;
      collectionId?: number;
      trackName?: string;
      collectionName?: string;
      artistName?: string;
      description?: string;
      releaseDate?: string;
      artworkUrl100?: string;
      artworkUrl60?: string;
      genres?: string[];
      primaryGenreName?: string;
      averageUserRating?: number;
      userRatingCount?: number;
    }>;
  };

  const results = data.results ?? [];
  return results
    .filter((entry) => {
      const rawTitle = (entry.trackName || entry.collectionName || '').trim();
      if (!rawTitle) return false;
      const genres = [
        ...(entry.genres ?? []),
        ...(entry.primaryGenreName ? [entry.primaryGenreName] : []),
      ];
      return !isJunkCatalogEntry(rawTitle, genres);
    })
    .map((entry, idx) => {
      const rawTitle = (entry.trackName || entry.collectionName || '').trim();
      const author = entry.artistName?.trim() || 'Unknown Author';
      const rawArtwork = (entry.artworkUrl100 || entry.artworkUrl60 || '')
        .trim()
        .replace(/^http:\/\//i, 'https://');
      const coverUrl = rawArtwork
        ? rawArtwork.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/i, '/600x600bb.$1')
        : undefined;
      const yearMatch = entry.releaseDate?.match(/\d{4}/);
      const year = yearMatch ? Number(yearMatch[0]) : 0;
      const parsed = parseSeriesTitle(rawTitle);
      const cleanTitle = parsed.cleanTitle || rawTitle;
      const ratingBoost = Math.min(90, Math.round((entry.userRatingCount ?? 0) / 15));

      return {
        id: `ab-${entry.trackId ?? entry.collectionId ?? idx}`,
        title: cleanTitle,
        author,
        kind: isAudioFilter ? ('audiobook' as const) : ('book' as const),
        format: isAudioFilter ? ('M4B' as const) : ('EPUB' as const),
        catalogSource: 'apple-books' as const,
        aliases: dedupeStrings([rawTitle, cleanTitle]),
        coverImageUrl: coverUrl,
        synopsis: cleanSynopsis(entry.description),
        year,
        seriesName: parsed.number !== undefined ? parsed.seriesTitle : undefined,
        seriesPosition: parsed.number,
        popularityScore: 55 + ratingBoost,
      };
    });
}

async function queryAniListCatalog(
  query: string,
  filter: DiscoverFilter,
  signal?: AbortSignal
): Promise<CatalogHit[]> {
  const hasQuery = query.trim().length > 0;
  const formatIn =
    filter === 'light-novel'
      ? ['NOVEL']
      : filter === 'manga'
        ? ['MANGA', 'ONE_SHOT']
        : ['MANGA', 'ONE_SHOT', 'NOVEL'];

  const graphqlQuery = hasQuery
    ? `query ($search: String, $formats: [MediaFormat]) {
        Page(page: 1, perPage: 16) {
          media(search: $search, type: MANGA, format_in: $formats, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
            id
            title { romaji english native }
            synonyms
            format
            status
            chapters
            volumes
            startDate { year }
            description(asHtml: false)
            coverImage { extraLarge large }
            popularity
            staff(perPage: 4) {
              edges {
                role
                node { name { full } }
              }
            }
          }
        }
      }`
    : `query ($formats: [MediaFormat]) {
        Page(page: 1, perPage: 16) {
          media(type: MANGA, format_in: $formats, isAdult: false, sort: [TRENDING_DESC, POPULARITY_DESC]) {
            id
            title { romaji english native }
            synonyms
            format
            status
            chapters
            volumes
            startDate { year }
            description(asHtml: false)
            coverImage { extraLarge large }
            popularity
            staff(perPage: 4) {
              edges {
                role
                node { name { full } }
              }
            }
          }
        }
      }`;

  const res = await nativeFetchWithTimeout(
    'https://graphql.anilist.co',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: graphqlQuery,
        variables: hasQuery
          ? { search: query.trim(), formats: formatIn }
          : { formats: formatIn },
      }),
      signal,
    },
    CATALOG_TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`AniList HTTP ${res.status}`);

  const json = (await res.json()) as {
    data?: {
      Page?: {
        media?: Array<{
          id: number;
          title?: { romaji?: string; english?: string; native?: string };
          synonyms?: string[];
          format?: 'MANGA' | 'ONE_SHOT' | 'NOVEL';
          status?: string;
          chapters?: number | null;
          volumes?: number | null;
          startDate?: { year?: number | null };
          description?: string | null;
          coverImage?: { extraLarge?: string; large?: string };
          popularity?: number;
          staff?: {
            edges?: Array<{ role?: string; node?: { name?: { full?: string } } }>;
          };
        }>;
      };
    };
  };

  const media = json.data?.Page?.media ?? [];
  return media.map((m) => {
    const isLN = m.format === 'NOVEL';
    const canonicalTitle =
      m.title?.english?.trim() || m.title?.romaji?.trim() || m.title?.native?.trim() || 'Untitled';
    const storyStaff =
      m.staff?.edges?.find((e) => /story|author|original/i.test(e.role || '')) ??
      m.staff?.edges?.[0];
    const author = storyStaff?.node?.name?.full?.trim() || 'Unknown Author';
    const aliases = dedupeStrings([
      m.title?.english,
      m.title?.romaji,
      m.title?.native,
      ...(m.synonyms ?? []),
    ]);
    const statusMap: Record<string, string> = {
      RELEASING: 'Releasing',
      FINISHED: 'Finished',
      HIATUS: 'Hiatus',
      CANCELLED: 'Cancelled',
    };

    return {
      id: `anilist-${m.id}`,
      title: canonicalTitle,
      author,
      kind: isLN ? ('book' as const) : ('manga' as const),
      format: isLN ? ('EPUB' as const) : ('CBZ' as const),
      catalogSource: 'anilist' as const,
      isLightNovel: isLN,
      aliases,
      coverImageUrl: m.coverImage?.extraLarge || m.coverImage?.large,
      synopsis: cleanSynopsis(m.description),
      year: m.startDate?.year ?? 0,
      status: m.status ? statusMap[m.status] || m.status : undefined,
      totalChapters: m.chapters ?? undefined,
      totalVolumes: m.volumes ?? undefined,
      popularityScore: Math.min(180, Math.round((m.popularity ?? 0) / 1000)),
    };
  });
}

async function queryMangaDexCatalog(
  query: string,
  signal?: AbortSignal
): Promise<CatalogHit[]> {
  const hasQuery = query.trim().length > 0;
  const params = new URLSearchParams();
  params.set('limit', '16');
  params.append('includes[]', 'cover_art');
  params.append('includes[]', 'author');
  params.append('contentRating[]', 'safe');
  params.append('contentRating[]', 'suggestive');
  if (hasQuery) {
    params.set('title', query.trim());
    params.set('order[relevance]', 'desc');
  } else {
    params.set('order[followedCount]', 'desc');
  }

  const url = `https://api.mangadex.org/manga?${params.toString()}`;
  const res = await nativeFetchWithTimeout(
    url,
    { method: 'GET', headers: { Accept: 'application/json' }, signal },
    CATALOG_TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`MangaDex Metadata HTTP ${res.status}`);

  const json = (await res.json()) as {
    data?: Array<{
      id: string;
      attributes?: {
        title?: Record<string, string>;
        altTitles?: Array<Record<string, string>>;
        description?: Record<string, string>;
        status?: string;
        year?: number | null;
        lastChapter?: string | null;
        lastVolume?: string | null;
      };
      relationships?: Array<{
        type: string;
        attributes?: { name?: string; fileName?: string };
      }>;
    }>;
  };

  return (json.data ?? []).map((m) => {
    const attrs = m.attributes ?? {};
    const titleObj = attrs.title ?? {};
    const title =
      titleObj.en ||
      titleObj['ja-ro'] ||
      Object.values(titleObj)[0] ||
      'Untitled Manga';
    const altStrings = (attrs.altTitles ?? []).flatMap((obj) => Object.values(obj));
    const aliases = dedupeStrings([title, ...Object.values(titleObj), ...altStrings]);

    const authorRel = m.relationships?.find((r) => r.type === 'author');
    const coverRel = m.relationships?.find((r) => r.type === 'cover_art');
    const coverFile = coverRel?.attributes?.fileName;
    const coverImageUrl = coverFile
      ? `https://uploads.mangadex.org/covers/${m.id}/${coverFile}.512.jpg`
      : undefined;

    const lastCh = attrs.lastChapter ? Number(attrs.lastChapter) : undefined;
    const lastVol = attrs.lastVolume ? Number(attrs.lastVolume) : undefined;
    const statusRaw = attrs.status;
    const status = statusRaw
      ? statusRaw.charAt(0).toUpperCase() + statusRaw.slice(1)
      : undefined;

    return {
      id: `mdcat-${m.id}`,
      title,
      author: authorRel?.attributes?.name || 'Unknown Author',
      kind: 'manga' as const,
      format: 'CBZ' as const,
      catalogSource: 'mangadex' as const,
      aliases,
      mangadexMangaId: m.id,
      coverImageUrl,
      synopsis: cleanSynopsis(attrs.description?.en || Object.values(attrs.description ?? {})[0]),
      year: attrs.year ?? 0,
      status,
      totalChapters: Number.isFinite(lastCh) && (lastCh ?? 0) > 0 ? lastCh : undefined,
      totalVolumes: Number.isFinite(lastVol) && (lastVol ?? 0) > 0 ? lastVol : undefined,
      popularityScore: 85,
    };
  });
}

async function queryWebNovelFallback(
  query: string,
  enabledSources: SearchSource[],
  signal?: AbortSignal
): Promise<CatalogHit[]> {
  const novelSources = enabledSources.filter(
    (s) => s.enabled && s.tier === 'direct' && s.mediaTypes.includes('light-novels')
  );
  if (novelSources.length === 0) return [];

  const settled = await Promise.allSettled(
    novelSources.map(async (src) => {
      const adapter = getAdapterForSource(src);
      const results = await adapter.search(query, signal);
      return results.slice(0, 8).map((r) => ({
        id: `wn-${src.id}-${r.id}`,
        title: r.title,
        author: r.author || src.name,
        kind: 'book' as const,
        format: r.format,
        catalogSource: 'web-novel' as const,
        isLightNovel: true,
        aliases: [r.title],
        coverImageUrl: r.coverUrl,
        synopsis: r.synopsis || `Web novel available on ${src.name}.`,
        year: r.year ?? 0,
        totalChapters: r.chapterCount,
        popularityScore: 55,
        directUrl: r.downloadUrl || r.pageUrl,
        directSourceId: src.id,
        directSourceName: src.name,
      }));
    })
  );

  const hits: CatalogHit[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      hits.push(...res.value);
    }
  }
  return hits;
}

export interface SearchCatalogStage1Options {
  filter?: DiscoverFilter;
  enabledSources?: SearchSource[];
  bypassCache?: boolean;
  signal?: AbortSignal;
}

/**
 * Stage 1: Fast Canonical Metadata Catalog Search (<300–500ms typical).
 * Queries Open Library + Google Books (for books/audiobooks) and AniList + MangaDex
 * (for manga/light novels), deduplicates, groups series, and caches results.
 */
export async function searchMetadataCatalog(
  query = '',
  options: SearchCatalogStage1Options = {}
): Promise<CatalogSearchResult> {
  const started = performance.now();
  const filter = options.filter ?? 'all';
  const trimmedQuery = query.trim();
  const cacheKey = `${trimmedQuery.toLowerCase()}::${filter}`;

  if (!options.bypassCache) {
    const cached = catalogCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.result, fromCache: true };
    }
  }

  const wantBooks = filter === 'all' || filter === 'book' || filter === 'audiobook';
  const wantMangaOrLN =
    filter === 'all' || filter === 'manga' || filter === 'light-novel';

  interface CatalogJob {
    id: string;
    name: string;
    run: () => Promise<CatalogHit[]>;
  }

  const jobs: CatalogJob[] = [];

  if (wantBooks) {
    jobs.push({
      id: 'catalog-open-library',
      name: 'Open Library',
      run: () => queryOpenLibraryCatalog(trimmedQuery, options.signal),
    });
    jobs.push({
      id: 'catalog-google-books',
      name: 'Google Books',
      run: () => queryGoogleBooksCatalog(trimmedQuery, options.signal),
    });
    jobs.push({
      id: 'catalog-apple-books',
      name: 'Apple Books',
      run: () => queryAppleBooksCatalog(trimmedQuery, filter, options.signal),
    });
  }

  if (wantMangaOrLN) {
    jobs.push({
      id: 'catalog-anilist',
      name: 'AniList',
      run: () => queryAniListCatalog(trimmedQuery, filter, options.signal),
    });
    if (filter !== 'light-novel') {
      jobs.push({
        id: 'catalog-mangadex',
        name: 'MangaDex Catalog',
        run: () => queryMangaDexCatalog(trimmedQuery, options.signal),
      });
    }
  }

  const allHits: CatalogHit[] = [];
  const statuses: SourceSearchStatus[] = [];

  const settled = await Promise.all(
    jobs.map(async (job) => {
      const t0 = performance.now();
      try {
        const hits = await job.run();
        const latencyMs = Math.max(1, Math.round(performance.now() - t0));
        return {
          hits,
          status: {
            sourceId: job.id,
            sourceName: job.name,
            status: hits.length > 0 ? ('ok' as const) : ('empty' as const),
            count: hits.length,
            hasMore: false,
            latencyMs,
          },
        };
      } catch (err) {
        return {
          hits: [] as CatalogHit[],
          status: {
            sourceId: job.id,
            sourceName: job.name,
            status: 'error' as const,
            count: 0,
            hasMore: false,
            error: err instanceof Error ? err.message : 'Catalog error',
            latencyMs: Math.max(1, Math.round(performance.now() - t0)),
          },
        };
      }
    })
  );

  for (const s of settled) {
    allHits.push(...s.hits);
    statuses.push(s.status);
  }

  // Indie Web Novel Fallback: active for Light Novels filter or sparse query results
  let items = processCatalogHits(allHits, trimmedQuery, filter);
  const shouldRunWebNovelFallback =
    (filter === 'light-novel' || (trimmedQuery.length > 0 && items.length < 3)) &&
    (options.enabledSources?.length ?? 0) > 0 &&
    !options.signal?.aborted;

  if (shouldRunWebNovelFallback) {
    const t0 = performance.now();
    const wnHits = await queryWebNovelFallback(
      trimmedQuery || 'fantasy',
      options.enabledSources!,
      options.signal
    );
    statuses.push({
      sourceId: 'catalog-web-novels',
      sourceName: 'Web Novel Mirrors',
      status: wnHits.length > 0 ? 'ok' : 'empty',
      count: wnHits.length,
      hasMore: false,
      latencyMs: Math.max(1, Math.round(performance.now() - t0)),
    });
    if (wnHits.length > 0) {
      allHits.push(...wnHits);
      items = processCatalogHits(allHits, trimmedQuery, filter);
    }
  }

  const result: CatalogSearchResult = {
    items,
    statuses,
    fromCache: false,
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
  };

  if (!options.signal?.aborted && items.length > 0) {
    catalogCache.set(cacheKey, {
      result,
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
    });
  }

  return result;
}
