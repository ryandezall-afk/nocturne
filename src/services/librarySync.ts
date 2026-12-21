import type {
  ChapterProgressEntry,
  CoverTheme,
  DiscoverItem,
  FileFormat,
  LibraryBook,
  SourceReleaseOption,
} from '../types/nocturne';
import type {
  NocturneLibraryItem,
  UpsertNocturneLibraryItemInput,
} from '../lib/ecosystem-core/types';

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
  const byId = new Map<string, LibraryBook>();

  for (const book of localBooks) {
    byId.set(book.id, book);
  }

  for (const row of cloudItems) {
    const cloudBook = cloudRowToLibraryBook(row);
    const existing = byId.get(cloudBook.id);
    if (!existing) {
      byId.set(cloudBook.id, cloudBook);
      continue;
    }

    const bestProgress = Math.max(existing.progress ?? 0, cloudBook.progress ?? 0);
    const bestSeconds =
      existing.kind === 'audiobook'
        ? Math.max(existing.currentSeconds ?? 0, cloudBook.currentSeconds ?? 0)
        : existing.currentSeconds;
    const statusLabel =
      bestProgress >= 100
        ? '100% DONE'
        : bestProgress <= 0
        ? 'NEW'
        : existing.kind === 'audiobook'
        ? `${bestProgress}% LISTENED`
        : `${bestProgress}% READ`;

    byId.set(cloudBook.id, {
      ...cloudBook,
      ...existing,
      coverImageUrl: existing.coverImageUrl || cloudBook.coverImageUrl,
      sourceUrl: existing.sourceUrl || cloudBook.sourceUrl,
      streamUrl: existing.streamUrl || cloudBook.streamUrl,
      mangadexMangaId: existing.mangadexMangaId || cloudBook.mangadexMangaId,
      mangadexChapterId: existing.mangadexChapterId || cloudBook.mangadexChapterId,
      audioRssUrl: existing.audioRssUrl || cloudBook.audioRssUrl,
      archiveIdentifier: existing.archiveIdentifier || cloudBook.archiveIdentifier,
      progress: bestProgress,
      currentSeconds: bestSeconds,
      statusLabel,
      chapterProgress:
        existing.chapterProgress || cloudBook.chapterProgress
          ? { ...(cloudBook.chapterProgress ?? {}), ...(existing.chapterProgress ?? {}) }
          : undefined,
      lastReadChapterId: existing.lastReadChapterId || cloudBook.lastReadChapterId,
      lastReadChapterTitle: existing.lastReadChapterTitle || cloudBook.lastReadChapterTitle,
      lastReadChapterUrl: existing.lastReadChapterUrl || cloudBook.lastReadChapterUrl,
      cachedLocally: existing.cachedLocally,
      storageMode: existing.cachedLocally ? 'offline' : existing.storageMode ?? 'stream',
      location: existing.location,
    });
  }

  return Array.from(byId.values()).sort(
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

  try {
    await deps.deleteLocalVault(bookId);
    vaultDeleted = true;
  } catch {
    // Best-effort local vault cleanup
  }

  if (deps.isSignedIn && deps.deleteCloudItem) {
    try {
      await deps.deleteCloudItem(bookId);
      cloudDeleted = true;
    } catch {
      // Best-effort cloud cleanup; local removal still succeeds
    }
  }

  return {
    updatedLibrary,
    removedBook,
    vaultDeleted,
    cloudDeleted,
  };
}
