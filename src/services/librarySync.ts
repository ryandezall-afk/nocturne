import type {
  ChapterProgressEntry,
  CoverTheme,
  DiscoverItem,
  FileFormat,
  LibraryBook,
  MediaKind,
  SeriesChapterEntry,
  SourceReleaseOption,
} from '../types/nocturne';
import type {
  NocturneLibraryItem,
  UpsertNocturneLibraryItemInput,
} from '@pos/ecosystem-core';

const DELETED_LIBRARY_TOMBSTONES_KEY = 'nocturne_deleted_library_keys_v1';
const inMemoryDeletedKeys = new Set<string>();

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

export function normalizeLibraryTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeLibraryKindGroup(kind?: MediaKind): 'audiobook' | 'manga' | 'book' {
  if (kind === 'audiobook') return 'audiobook';
  if (kind === 'manga') return 'manga';
  return 'book';
}

export function buildCanonicalLibraryKey(title: string, kind?: MediaKind): string {
  return `${normalizeLibraryKindGroup(kind)}::${normalizeLibraryTitleKey(title)}`;
}

function getAllNormalizedTitles(book: Pick<LibraryBook, 'title' | 'aliases'>): Set<string> {
  const set = new Set<string>();
  const primary = normalizeLibraryTitleKey(book.title || '');
  if (primary) set.add(primary);
  for (const alias of book.aliases ?? []) {
    const norm = normalizeLibraryTitleKey(alias);
    if (norm) set.add(norm);
  }
  return set;
}

function stripVaultPrefix(id: string): string {
  return id.startsWith('vault-') ? id.slice('vault-'.length) : id;
}

/**
 * Returns true if two LibraryBooks represent the same work across any sources
 * (matching by ID, vault-ID, server/MangaDex external IDs, or normalized title/aliases
 * within the same media family).
 */
export function areSameLibraryBook(
  a: Pick<
    LibraryBook,
    'id' | 'title' | 'kind' | 'aliases' | 'mangadexMangaId' | 'kavitaSeriesId' | 'komgaSeriesId' | 'audiobookshelfItemId'
  >,
  b: Pick<
    LibraryBook,
    'id' | 'title' | 'kind' | 'aliases' | 'mangadexMangaId' | 'kavitaSeriesId' | 'komgaSeriesId' | 'audiobookshelfItemId'
  >
): boolean {
  if (a.id === b.id) return true;
  if (stripVaultPrefix(a.id) === stripVaultPrefix(b.id)) return true;
  if (a.mangadexMangaId && b.mangadexMangaId && a.mangadexMangaId === b.mangadexMangaId) {
    return true;
  }
  if (a.kavitaSeriesId && b.kavitaSeriesId && a.kavitaSeriesId === b.kavitaSeriesId) {
    return true;
  }
  if (a.komgaSeriesId && b.komgaSeriesId && a.komgaSeriesId === b.komgaSeriesId) {
    return true;
  }
  if (
    a.audiobookshelfItemId &&
    b.audiobookshelfItemId &&
    a.audiobookshelfItemId === b.audiobookshelfItemId
  ) {
    return true;
  }

  if (normalizeLibraryKindGroup(a.kind) !== normalizeLibraryKindGroup(b.kind)) {
    return false;
  }

  const titlesA = getAllNormalizedTitles(a);
  const titlesB = getAllNormalizedTitles(b);
  for (const t of titlesA) {
    if (titlesB.has(t)) return true;
  }
  return false;
}

function mergeSeriesChapterLists(
  existing?: SeriesChapterEntry[],
  incoming?: SeriesChapterEntry[]
): SeriesChapterEntry[] | undefined {
  if (!existing?.length && !incoming?.length) return undefined;
  if (!existing?.length) return incoming;
  if (!incoming?.length) return existing;

  const byKey = new Map<string, SeriesChapterEntry>();
  const keyFor = (ch: SeriesChapterEntry) =>
    ch.chapterNumber !== undefined && Number.isFinite(ch.chapterNumber)
      ? `num:${ch.chapterNumber}`
      : `id:${ch.id}`;

  for (const ch of existing) {
    byKey.set(keyFor(ch), ch);
  }
  for (const ch of incoming) {
    const k = keyFor(ch);
    const prev = byKey.get(k);
    if (!prev) {
      byKey.set(k, ch);
    } else {
      byKey.set(k, {
        ...ch,
        ...prev,
        offlineDownloaded: Boolean(prev.offlineDownloaded || ch.offlineDownloaded),
        offlineSizeBytes: prev.offlineSizeBytes ?? ch.offlineSizeBytes,
        url: prev.url || ch.url,
        mangadexChapterId: prev.mangadexChapterId || ch.mangadexChapterId,
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.chapterNumber !== undefined && b.chapterNumber !== undefined) {
      return a.chapterNumber - b.chapterNumber;
    }
    return a.id.localeCompare(b.id);
  });
}

function pickPreferredCoverUrl(existingUrl?: string, incomingUrl?: string): string | undefined {
  const a = existingUrl?.trim() || '';
  const b = incomingUrl?.trim() || '';
  if (!a) return b || undefined;
  if (!b) return a || undefined;
  // Prefer high-res HTTPS catalog artwork over local/proxy or empty strings when existing is not HTTPS
  const aIsHttp = /^https?:\/\//i.test(a);
  const bIsHttp = /^https?:\/\//i.test(b);
  if (!aIsHttp && bIsHttp) return b;
  return a;
}

function isGenericSynopsis(text?: string): boolean {
  if (!text || !text.trim()) return true;
  return /^(streamed directly from|hosted on |synced from your|imported .+ file stored|managed by readarr|downloadable via)/i.test(
    text.trim()
  );
}

/**
 * Merges an incoming LibraryBook (from another source, download, server sync, or cloud)
 * into an existing LibraryBook card without creating a duplicate card.
 */
export function mergeLibraryBookEntries(
  existing: LibraryBook,
  incoming: LibraryBook
): LibraryBook {
  const bestProgress = Math.max(existing.progress ?? 0, incoming.progress ?? 0);
  const bestSeconds =
    existing.kind === 'audiobook'
      ? Math.max(existing.currentSeconds ?? 0, incoming.currentSeconds ?? 0)
      : existing.currentSeconds;
  const statusLabel =
    bestProgress >= 100
      ? '100% DONE'
      : bestProgress <= 0
        ? 'NEW'
        : existing.kind === 'audiobook'
          ? `${bestProgress}% LISTENED`
          : `${bestProgress}% READ`;

  const anyOffline = isBookOffline(existing) || isBookOffline(incoming);
  const hasServer =
    existing.location === 'server' ||
    existing.location === 'both' ||
    incoming.location === 'server' ||
    incoming.location === 'both';
  const nextLocation: LibraryBook['location'] =
    anyOffline && hasServer
      ? 'both'
      : anyOffline
        ? 'local'
        : hasServer
          ? 'server'
          : 'stream';

  const mergedAliases = Array.from(
    new Set([...(existing.aliases ?? []), ...(incoming.aliases ?? [])])
  );
  const mergedDownloadedIds = Array.from(
    new Set([
      ...(existing.downloadedChapterIds ?? []),
      ...(incoming.downloadedChapterIds ?? []),
    ])
  );
  const mergedChapters = mergeSeriesChapterLists(
    existing.seriesChapters,
    incoming.seriesChapters
  );

  const synopsis =
    !isGenericSynopsis(existing.synopsis)
      ? existing.synopsis
      : !isGenericSynopsis(incoming.synopsis)
        ? incoming.synopsis
        : existing.synopsis || incoming.synopsis;

  const mergedTotalChapters = Math.max(
    existing.totalChapters ?? 0,
    incoming.totalChapters ?? 0,
    mergedChapters?.length ?? 0
  );
  const mergedOfficialTotal = Math.max(
    existing.officialTotalChapters ?? 0,
    incoming.officialTotalChapters ?? 0
  );

  return {
    ...incoming,
    ...existing,
    id: existing.id,
    coverImageUrl: pickPreferredCoverUrl(existing.coverImageUrl, incoming.coverImageUrl),
    author:
      existing.author && existing.author !== 'Unknown Author'
        ? existing.author
        : incoming.author || existing.author,
    synopsis,
    year: existing.year || incoming.year || 0,
    aliases: mergedAliases.length > 0 ? mergedAliases : undefined,
    sourceId: existing.sourceId || incoming.sourceId,
    sourceUrl: existing.sourceUrl || incoming.sourceUrl,
    streamUrl: existing.streamUrl || incoming.streamUrl,
    primarySourceName: existing.primarySourceName || incoming.primarySourceName,
    localFilePath: existing.localFilePath || incoming.localFilePath,
    chapters: existing.chapters ?? incoming.chapters,
    seriesChapters: mergedChapters,
    downloadedChapterIds: mergedDownloadedIds.length > 0 ? mergedDownloadedIds : undefined,
    totalChapters: mergedTotalChapters > 0 ? mergedTotalChapters : undefined,
    officialTotalChapters: mergedOfficialTotal > 0 ? mergedOfficialTotal : undefined,
    mangadexMangaId: existing.mangadexMangaId || incoming.mangadexMangaId,
    mangadexChapterId: existing.mangadexChapterId || incoming.mangadexChapterId,
    audioRssUrl: existing.audioRssUrl || incoming.audioRssUrl,
    archiveIdentifier: existing.archiveIdentifier || incoming.archiveIdentifier,
    komgaSeriesId: existing.komgaSeriesId || incoming.komgaSeriesId,
    kavitaSeriesId: existing.kavitaSeriesId || incoming.kavitaSeriesId,
    audiobookshelfItemId: existing.audiobookshelfItemId || incoming.audiobookshelfItemId,
    audioChapters:
      existing.audioChapters && existing.audioChapters.length > 0
        ? existing.audioChapters
        : incoming.audioChapters,
    durationSeconds: existing.durationSeconds || incoming.durationSeconds,
    durationLabel: existing.durationLabel || incoming.durationLabel,
    progress: bestProgress,
    currentSeconds: bestSeconds,
    currentChapter: Math.max(existing.currentChapter ?? 1, incoming.currentChapter ?? 1),
    statusLabel,
    chapterProgress:
      existing.chapterProgress || incoming.chapterProgress
        ? { ...(incoming.chapterProgress ?? {}), ...(existing.chapterProgress ?? {}) }
        : undefined,
    lastReadChapterId: existing.lastReadChapterId || incoming.lastReadChapterId,
    lastReadChapterTitle: existing.lastReadChapterTitle || incoming.lastReadChapterTitle,
    lastReadChapterUrl: existing.lastReadChapterUrl || incoming.lastReadChapterUrl,
    serverRequestedChapterIds: Array.from(
      new Set([
        ...(existing.serverRequestedChapterIds ?? []),
        ...(incoming.serverRequestedChapterIds ?? []),
      ])
    ),
    serverRequestedCount: Math.max(
      existing.serverRequestedCount ?? 0,
      incoming.serverRequestedCount ?? 0
    ) || undefined,
    serverTotalChapters: Math.max(
      existing.serverTotalChapters ?? 0,
      incoming.serverTotalChapters ?? 0
    ) || undefined,
    serverBackendId: existing.serverBackendId || incoming.serverBackendId,
    serverMangaId: existing.serverMangaId || incoming.serverMangaId,
    cachedLocally: anyOffline,
    storageMode: anyOffline ? 'offline' : 'stream',
    location: nextLocation,
    lastOpenedAt: Math.max(existing.lastOpenedAt ?? 0, incoming.lastOpenedAt ?? 0) || Date.now(),
    updatedAt: Date.now(),
  };
}

/**
 * Inserts a LibraryBook or merges it into an existing matching card so multi-source
 * additions never create duplicate cards in Library.
 */
export function upsertLibraryBook(
  library: LibraryBook[],
  incoming: LibraryBook
): { updatedLibrary: LibraryBook[]; savedBook: LibraryBook; merged: boolean } {
  const idx = library.findIndex((b) => areSameLibraryBook(b, incoming));
  if (idx >= 0) {
    const mergedBook = mergeLibraryBookEntries(library[idx], incoming);
    const next = [...library];
    next[idx] = mergedBook;
    return { updatedLibrary: next, savedBook: mergedBook, merged: true };
  }
  return {
    updatedLibrary: [incoming, ...library],
    savedBook: incoming,
    merged: false,
  };
}

/**
 * Collapses any duplicate cards across local, vault, cloud, and server sources.
 */
export function dedupeLibraryBooks(books: LibraryBook[]): LibraryBook[] {
  const result: LibraryBook[] = [];
  for (const book of books) {
    const idx = result.findIndex((existing) => areSameLibraryBook(existing, book));
    if (idx >= 0) {
      result[idx] = mergeLibraryBookEntries(result[idx], book);
    } else {
      result.push(book);
    }
  }
  return result;
}

export function loadDeletedLibraryKeys(): Set<string> {
  const combined = new Set<string>(inMemoryDeletedKeys);
  if (!hasLocalStorage()) return combined;
  try {
    const raw = localStorage.getItem(DELETED_LIBRARY_TOMBSTONES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.trim()) {
            combined.add(item);
            inMemoryDeletedKeys.add(item);
          }
        }
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return combined;
}

function saveDeletedLibraryKeys(keys: Set<string>): void {
  inMemoryDeletedKeys.clear();
  for (const k of keys) inMemoryDeletedKeys.add(k);
  if (!hasLocalStorage()) return;
  try {
    localStorage.setItem(DELETED_LIBRARY_TOMBSTONES_KEY, JSON.stringify(Array.from(keys)));
  } catch {
    // ignore quota errors
  }
}

export function recordDeletedLibraryTombstone(
  book: Pick<LibraryBook, 'id' | 'title' | 'kind'>
): void {
  const keys = loadDeletedLibraryKeys();
  keys.add(`id:${book.id}`);
  keys.add(`id:${stripVaultPrefix(book.id)}`);
  const canon = buildCanonicalLibraryKey(book.title, book.kind);
  if (canon) keys.add(`canon:${canon}`);
  saveDeletedLibraryKeys(keys);
}

export function clearDeletedLibraryTombstone(
  book: Pick<LibraryBook, 'id' | 'title' | 'kind'>
): void {
  const keys = loadDeletedLibraryKeys();
  let changed = false;
  for (const candidate of [
    `id:${book.id}`,
    `id:${stripVaultPrefix(book.id)}`,
    `canon:${buildCanonicalLibraryKey(book.title, book.kind)}`,
  ]) {
    if (keys.delete(candidate)) changed = true;
  }
  if (changed) saveDeletedLibraryKeys(keys);
}

export function isLibraryBookDeletedTombstone(
  book: Pick<LibraryBook, 'id' | 'title' | 'kind'>
): boolean {
  const keys = loadDeletedLibraryKeys();
  if (keys.size === 0) return false;
  return (
    keys.has(`id:${book.id}`) ||
    keys.has(`id:${stripVaultPrefix(book.id)}`) ||
    keys.has(`canon:${buildCanonicalLibraryKey(book.title, book.kind)}`)
  );
}

export function clearAllDeletedLibraryTombstonesForTests(): void {
  inMemoryDeletedKeys.clear();
  if (hasLocalStorage()) {
    try {
      localStorage.removeItem(DELETED_LIBRARY_TOMBSTONES_KEY);
    } catch {
      // ignore
    }
  }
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

export function isBookOffline(book: Pick<LibraryBook, 'cachedLocally' | 'storageMode'>): boolean {
  if (book.storageMode === 'offline') return true;
  if (book.storageMode === 'stream') return false;
  return Boolean(book.cachedLocally);
}

/**
 * Builds a lightweight Online (`storageMode: 'stream'`) LibraryBook from a DiscoverItem
 * without downloading or writing any media bytes to localVault.ts.
 */
export function createStreamLibraryBook(
  item: DiscoverItem,
  release?: SourceReleaseOption,
  overrides?: Partial<LibraryBook>
): LibraryBook {
  const chosenFormat: FileFormat = release?.format ?? item.format;
  const isAudio =
    item.kind === 'audiobook' || chosenFormat === 'M4B' || chosenFormat === 'MP3';
  const isManga =
    !isAudio &&
    (item.kind === 'manga' || chosenFormat === 'CBZ' || chosenFormat === 'CBR');
  const sourceId = release?.sourceId ?? item.sourceId;
  const rawSourceUrl =
    release?.downloadUrl ||
    release?.audioRssUrl ||
    item.downloadUrl ||
    undefined;
  const isUnplayableAudioPage =
    isAudio &&
    Boolean(
      rawSourceUrl &&
        (/archive\.org\/details\//i.test(rawSourceUrl) ||
          /librivox\.org\/rss\//i.test(rawSourceUrl))
    );
  const sourceUrl = isUnplayableAudioPage ? release?.audioRssUrl : rawSourceUrl;
  const streamUrl = isUnplayableAudioPage ? undefined : rawSourceUrl;
  const now = Date.now();

  return {
    id: item.id,
    title: item.title,
    author: item.author || 'Unknown Author',
    kind: isAudio ? 'audiobook' : isManga ? 'manga' : 'book',
    format: chosenFormat,
    sizeLabel: release?.sizeLabel || item.sizeLabel || 'Stream',
    sizeMb: release?.sizeMb ?? item.sizeMb ?? 0,
    durationLabel: release?.durationLabel ?? item.durationLabel,
    currentSeconds: isAudio ? 0 : undefined,
    currentChapter: 1,
    progress: 0,
    statusLabel: 'NEW',
    coverTheme: item.coverTheme || pickCoverTheme(item.title),
    coverImageUrl: item.coverImageUrl,
    seriesId: item.seriesKey,
    seriesOrder: item.seriesNumber,
    location: 'stream',
    storageMode: 'stream',
    cachedLocally: false,
    synopsis: item.synopsis || `Streamed directly from ${release?.sourceName || item.sourceName}.`,
    year: item.year || 0,
    lastOpenedAt: now,
    addedAt: now,
    updatedAt: now,
    sourceId,
    sourceUrl,
    streamUrl,
    primarySourceName: release?.sourceName || item.sourceName,
    officialTotalChapters: item.officialChapterCount ?? item.totalChapters,
    totalChapters: item.officialChapterCount ?? item.totalChapters,
    aliases: item.aliases,
    serviceSource:
      sourceId === 'kavita-server'
        ? 'kavita'
        : sourceId === 'komga-server'
          ? 'komga'
          : sourceId === 'mangadex' || item.mangadexMangaId
            ? 'mangadex'
            : 'direct',
    kavitaSeriesId: sourceId === 'kavita-server' ? release?.foreignBookId : undefined,
    komgaSeriesId: sourceId === 'komga-server' ? release?.foreignBookId : undefined,
    mangadexMangaId: item.mangadexMangaId,
    mangadexChapterId: release?.mangadexChapterId,
    audioRssUrl: release?.audioRssUrl,
    archiveIdentifier: release?.archiveIdentifier,
    ...overrides,
  };
}

/**
 * Flips an Online item to Offline once its file has been saved locally.
 */
export function toggleBookToOffline(
  book: LibraryBook,
  updates?: Partial<LibraryBook>
): LibraryBook {
  const nextLocation: LibraryBook['location'] =
    book.location === 'server' || book.location === 'both' ? 'both' : 'local';
  return {
    ...book,
    ...updates,
    storageMode: 'offline',
    cachedLocally: true,
    location: nextLocation,
    updatedAt: Date.now(),
  };
}

/**
 * Flips an Offline item back to Online (`storageMode: 'stream'`) after deleting its
 * heavy local file, preserving the Library entry, metadata, and reading/listening progress.
 */
export function toggleBookToOnline(book: LibraryBook): LibraryBook {
  const nextLocation: LibraryBook['location'] =
    book.location === 'both'
      ? 'server'
      : book.location === 'local'
      ? 'stream'
      : book.location;

  return {
    ...book,
    storageMode: 'stream',
    cachedLocally: false,
    location: nextLocation,
    localFilePath: undefined,
    downloadedChapterIds: [],
    seriesChapters: book.seriesChapters?.map((c) => ({
      ...c,
      offlineDownloaded: false,
      offlineSizeBytes: undefined,
    })),
    updatedAt: Date.now(),
  };
}

/**
 * Marks a specific subset of chapters as 📱 Offline while keeping all other chapters ☁️ Online.
 */
export function markChaptersDownloaded(
  book: LibraryBook,
  chapterUpdates: Array<{ chapterId: string; sizeBytes?: number }>
): LibraryBook {
  if (chapterUpdates.length === 0) return book;
  const sizeById = new Map(chapterUpdates.map((u) => [u.chapterId, u.sizeBytes]));
  const nextIds = new Set(book.downloadedChapterIds ?? []);
  for (const u of chapterUpdates) {
    nextIds.add(u.chapterId);
  }

  const nextSeriesChapters = book.seriesChapters?.map((ch) =>
    sizeById.has(ch.id)
      ? {
          ...ch,
          offlineDownloaded: true,
          offlineSizeBytes: sizeById.get(ch.id) ?? ch.offlineSizeBytes,
        }
      : ch
  );

  const allDownloaded =
    Boolean(nextSeriesChapters && nextSeriesChapters.length > 0) &&
    nextSeriesChapters!.every((ch) => nextIds.has(ch.id));

  return {
    ...book,
    downloadedChapterIds: Array.from(nextIds),
    seriesChapters: nextSeriesChapters,
    cachedLocally: allDownloaded ? true : book.cachedLocally,
    storageMode: allDownloaded ? 'offline' : book.storageMode ?? 'stream',
    updatedAt: Date.now(),
  };
}

/**
 * Removes offline copies for a specific subset of chapters while keeping them in Library as ☁️ Online.
 */
export function markChaptersRemovedOffline(
  book: LibraryBook,
  chapterIds: string[]
): LibraryBook {
  if (chapterIds.length === 0) return book;
  const removeSet = new Set(chapterIds);
  const nextIds = (book.downloadedChapterIds ?? []).filter((id) => !removeSet.has(id));
  const nextSeriesChapters = book.seriesChapters?.map((ch) =>
    removeSet.has(ch.id)
      ? { ...ch, offlineDownloaded: false, offlineSizeBytes: undefined }
      : ch
  );

  return {
    ...book,
    downloadedChapterIds: nextIds,
    seriesChapters: nextSeriesChapters,
    cachedLocally: nextIds.length === 0 && book.seriesChapters?.length ? false : book.cachedLocally,
    storageMode:
      nextIds.length === 0 && book.seriesChapters?.length ? 'stream' : book.storageMode,
    updatedAt: Date.now(),
  };
}

/**
 * Converts a LibraryBook into a lightweight Supabase `nocturne_library` upsert payload.
 * Never includes heavy chapters or binary blobs.
 */
export function libraryBookToCloudInput(book: LibraryBook): UpsertNocturneLibraryItemInput {
  return {
    item_key: book.id,
    title: book.title,
    author: book.author || 'Unknown Author',
    cover_url:
      book.coverImageUrl && /^https?:\/\//i.test(book.coverImageUrl)
        ? book.coverImageUrl
        : null,
    media_type: book.kind,
    format: book.format,
    source_id: book.sourceId ?? book.serviceSource ?? null,
    source_url: book.sourceUrl ?? book.streamUrl ?? null,
    series_id: book.seriesId ?? null,
    metadata: {
      sizeLabel: book.sizeLabel,
      sizeMb: book.sizeMb,
      durationLabel: book.durationLabel,
      durationSeconds: book.durationSeconds,
      synopsis: book.synopsis,
      year: book.year,
      seriesOrder: book.seriesOrder,
      coverTheme: book.coverTheme,
      serviceSource: book.serviceSource,
      mangadexMangaId: book.mangadexMangaId,
      mangadexChapterId: book.mangadexChapterId,
      audioRssUrl: book.audioRssUrl,
      archiveIdentifier: book.archiveIdentifier,
      komgaSeriesId: book.komgaSeriesId,
      kavitaSeriesId: book.kavitaSeriesId,
      audiobookshelfItemId: book.audiobookshelfItemId,
      progress: book.progress,
      currentSeconds: book.currentSeconds,
      currentChapter: book.currentChapter,
      chapterProgress: book.chapterProgress,
      lastReadChapterId: book.lastReadChapterId,
      lastReadChapterTitle: book.lastReadChapterTitle,
      lastReadChapterUrl: book.lastReadChapterUrl,
      officialTotalChapters: book.officialTotalChapters,
      primarySourceName: book.primarySourceName,
      totalChapters: book.totalChapters,
    },
    added_at: book.addedAt ? new Date(book.addedAt).toISOString() : undefined,
  };
}

/**
 * Converts a Supabase `nocturne_library` row back into a lightweight Online LibraryBook.
 */
export function cloudRowToLibraryBook(row: NocturneLibraryItem): LibraryBook {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  const rawFormat = String(row.format || 'EPUB').toUpperCase();
  const format: FileFormat =
    rawFormat === 'PDF' ||
    rawFormat === 'M4B' ||
    rawFormat === 'MP3' ||
    rawFormat === 'CBZ' ||
    rawFormat === 'CBR'
      ? rawFormat
      : 'EPUB';

  const kind: LibraryBook['kind'] =
    row.media_type === 'audiobook' || format === 'M4B' || format === 'MP3'
      ? 'audiobook'
      : row.media_type === 'manga' || format === 'CBZ' || format === 'CBR'
      ? 'manga'
      : 'book';

  const progress = typeof meta.progress === 'number' ? Math.max(0, Math.min(100, Math.round(meta.progress))) : 0;
  const statusLabel =
    progress >= 100
      ? '100% DONE'
      : progress <= 0
      ? 'NEW'
      : kind === 'audiobook'
      ? `${progress}% LISTENED`
      : `${progress}% READ`;

  const parsedAdded = Date.parse(row.added_at);
  const parsedUpdated = Date.parse(row.updated_at);

  return {
    id: row.item_key,
    title: row.title,
    author: row.author || 'Unknown Author',
    kind,
    format,
    sizeLabel: typeof meta.sizeLabel === 'string' ? meta.sizeLabel : 'Stream',
    sizeMb: typeof meta.sizeMb === 'number' ? meta.sizeMb : 0,
    durationLabel: typeof meta.durationLabel === 'string' ? meta.durationLabel : undefined,
    durationSeconds: typeof meta.durationSeconds === 'number' ? meta.durationSeconds : undefined,
    currentSeconds: typeof meta.currentSeconds === 'number' ? meta.currentSeconds : kind === 'audiobook' ? 0 : undefined,
    currentChapter: typeof meta.currentChapter === 'number' ? meta.currentChapter : 1,
    progress,
    statusLabel,
    coverTheme:
      typeof meta.coverTheme === 'string'
        ? (meta.coverTheme as CoverTheme)
        : pickCoverTheme(row.title),
    coverImageUrl: row.cover_url || undefined,
    seriesId: row.series_id || undefined,
    seriesOrder: typeof meta.seriesOrder === 'number' ? meta.seriesOrder : undefined,
    location:
      meta.serviceSource === 'audiobookshelf' ||
      meta.serviceSource === 'komga' ||
      meta.serviceSource === 'kavita' ||
      meta.serviceSource === 'readarr'
        ? 'server'
        : 'stream',
    storageMode: 'stream',
    cachedLocally: false,
    synopsis: typeof meta.synopsis === 'string' ? meta.synopsis : 'Synced from your Power of Simple library.',
    year: typeof meta.year === 'number' ? meta.year : 0,
    lastOpenedAt: Number.isFinite(parsedUpdated) ? parsedUpdated : Date.now(),
    addedAt: Number.isFinite(parsedAdded) ? parsedAdded : Date.now(),
    updatedAt: Number.isFinite(parsedUpdated) ? parsedUpdated : Date.now(),
    sourceId: row.source_id || undefined,
    sourceUrl: row.source_url || undefined,
    streamUrl: row.source_url || undefined,
    serviceSource:
      typeof meta.serviceSource === 'string'
        ? (meta.serviceSource as LibraryBook['serviceSource'])
        : 'direct',
    mangadexMangaId: typeof meta.mangadexMangaId === 'string' ? meta.mangadexMangaId : undefined,
    mangadexChapterId: typeof meta.mangadexChapterId === 'string' ? meta.mangadexChapterId : undefined,
    audioRssUrl: typeof meta.audioRssUrl === 'string' ? meta.audioRssUrl : undefined,
    archiveIdentifier: typeof meta.archiveIdentifier === 'string' ? meta.archiveIdentifier : undefined,
    komgaSeriesId: typeof meta.komgaSeriesId === 'string' ? meta.komgaSeriesId : undefined,
    kavitaSeriesId: typeof meta.kavitaSeriesId === 'string' ? meta.kavitaSeriesId : undefined,
    audiobookshelfItemId:
      typeof meta.audiobookshelfItemId === 'string' ? meta.audiobookshelfItemId : undefined,
    chapterProgress:
      meta.chapterProgress && typeof meta.chapterProgress === 'object'
        ? (meta.chapterProgress as Record<string, ChapterProgressEntry>)
        : undefined,
    lastReadChapterId: typeof meta.lastReadChapterId === 'string' ? meta.lastReadChapterId : undefined,
    lastReadChapterTitle:
      typeof meta.lastReadChapterTitle === 'string' ? meta.lastReadChapterTitle : undefined,
    lastReadChapterUrl:
      typeof meta.lastReadChapterUrl === 'string' ? meta.lastReadChapterUrl : undefined,
  };
}

/**
 * Merges local Library items with Supabase `nocturne_library` rows.
 * - Preserves local offline status (`cachedLocally`, `storageMode: 'offline'`, `localFilePath`)
 * - Preserves whichever progress is higher / more recent
 * - Restores cloud-only items as `☁️ Online` (`storageMode: 'stream'`, `cachedLocally: false`)
 */
export function mergeLibraryWithCloud(
  localBooks: LibraryBook[],
  cloudItems: NocturneLibraryItem[]
): LibraryBook[] {
  const merged = dedupeLibraryBooks(localBooks);

  for (const row of cloudItems) {
    const cloudBook = cloudRowToLibraryBook(row);
    if (isLibraryBookDeletedTombstone(cloudBook)) {
      continue;
    }
    const idx = merged.findIndex((existing) => areSameLibraryBook(existing, cloudBook));
    if (idx < 0) {
      merged.push(cloudBook);
      continue;
    }
    merged[idx] = mergeLibraryBookEntries(merged[idx], cloudBook);
  }

  return merged.sort(
    (a, b) => (b.lastOpenedAt || b.updatedAt || 0) - (a.lastOpenedAt || a.updatedAt || 0)
  );
}

/**
 * Removes an item from the in-memory library array and returns the updated list
 * alongside the removed book (or null if not found).
 */
export function removeBookFromLibraryState(
  library: LibraryBook[],
  bookId: string
): { updatedLibrary: LibraryBook[]; removedBook: LibraryBook | null } {
  const removedBook = library.find((b) => b.id === bookId) ?? null;
  if (!removedBook) {
    return { updatedLibrary: library, removedBook: null };
  }
  return {
    updatedLibrary: library.filter((b) => b.id !== bookId),
    removedBook,
  };
}

export interface DeleteLibraryItemDeps {
  deleteLocalVault: (id: string) => Promise<void>;
  deleteCloudItem?: (id: string) => Promise<void>;
  isSignedIn: boolean;
}

/**
 * Fully deletes a book or audiobook from Library state, local IndexedDB vault
 * (blobs + covers + book record), and Supabase `nocturne_library` when signed in.
 */
export async function deleteLibraryItemCompletely(
  library: LibraryBook[],
  bookId: string,
  deps: DeleteLibraryItemDeps
): Promise<{
  updatedLibrary: LibraryBook[];
  removedBook: LibraryBook | null;
  vaultDeleted: boolean;
  cloudDeleted: boolean;
}> {
  const { updatedLibrary, removedBook } = removeBookFromLibraryState(library, bookId);
  let vaultDeleted = false;
  let cloudDeleted = false;

  if (removedBook) {
    recordDeletedLibraryTombstone(removedBook);
  }

  const candidateIds = Array.from(
    new Set([bookId, stripVaultPrefix(bookId), `vault-${stripVaultPrefix(bookId)}`])
  );

  for (const cid of candidateIds) {
    try {
      await deps.deleteLocalVault(cid);
      vaultDeleted = true;
    } catch {
      // Best-effort local vault cleanup
    }
  }

  if (deps.isSignedIn && deps.deleteCloudItem) {
    for (const cid of candidateIds) {
      try {
        await deps.deleteCloudItem(cid);
        cloudDeleted = true;
      } catch {
        // Best-effort cloud cleanup; local removal still succeeds
      }
    }
  }

  return {
    updatedLibrary,
    removedBook,
    vaultDeleted,
    cloudDeleted,
  };
}
