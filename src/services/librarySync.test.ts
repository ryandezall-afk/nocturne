import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { DiscoverItem, SearchSource, SourceReleaseOption } from '../types/nocturne';
import type { NocturneLibraryItem } from '@pos/ecosystem-core';
import { mapSourceResultToDiscoverItem } from './directSearch';
import {
  clearAllDeletedLibraryTombstonesForTests,
  clearDeletedLibraryTombstone,
  cloudRowToLibraryBook,
  createStreamLibraryBook,
  dedupeLibraryBooks,
  deleteLibraryItemCompletely,
  isBookOffline,
  isLibraryBookDeletedTombstone,
  libraryBookToCloudInput,
  mergeLibraryWithCloud,
  removeBookFromLibraryState,
  toggleBookToOffline,
  toggleBookToOnline,
  upsertLibraryBook,
} from './librarySync';

const sampleRelease: SourceReleaseOption = {
  id: 'rel-1',
  sourceId: 'standard-ebooks',
  sourceName: 'Standard Ebooks',
  sourceTier: 'direct',
  format: 'EPUB',
  sizeLabel: '1.8 MB',
  sizeMb: 1.8,
  isDirect: true,
  downloadUrl: 'https://standardebooks.org/ebooks/frank-herbert/dune/downloads/dune.epub',
};

const sampleDiscover: DiscoverItem = {
  id: 'se-dune',
  title: 'Dune',
  author: 'Frank Herbert',
  kind: 'book',
  format: 'EPUB',
  sizeLabel: '1.8 MB',
  sizeMb: 1.8,
  sourceId: 'standard-ebooks',
  sourceName: 'Standard Ebooks',
  sourceTier: 'direct',
  sourcesCount: 1,
  seeds: 0,
  coverTheme: 'dune',
  coverImageUrl: 'https://example.com/dune.jpg',
  downloadUrl: sampleRelease.downloadUrl,
  synopsis: 'Desert planet sci-fi classic.',
  year: 1965,
  releases: [sampleRelease],
};

describe('librarySync Online <-> Offline toggling', () => {
  it('creates lightweight Online (stream) items with zero local storage flags', () => {
    const online = createStreamLibraryBook(sampleDiscover, sampleRelease);
    assert.equal(online.storageMode, 'stream');
    assert.equal(online.cachedLocally, false);
    assert.equal(online.location, 'stream');
    assert.equal(isBookOffline(online), false);
    assert.equal(online.sourceUrl, sampleRelease.downloadUrl);
  });

  it('toggles Online -> Offline and back to Online while preserving progress & metadata', () => {
    const online = {
      ...createStreamLibraryBook(sampleDiscover, sampleRelease),
      progress: 42,
      statusLabel: '42% READ',
    };

    const offline = toggleBookToOffline(online, {
      localFilePath: '/Documents/Nocturne/Dune.epub',
    });
    assert.equal(offline.storageMode, 'offline');
    assert.equal(offline.cachedLocally, true);
    assert.equal(offline.location, 'local');
    assert.equal(isBookOffline(offline), true);
    assert.equal(offline.progress, 42);
    assert.equal(offline.localFilePath, '/Documents/Nocturne/Dune.epub');

    const backOnline = toggleBookToOnline(offline);
    assert.equal(backOnline.storageMode, 'stream');
    assert.equal(backOnline.cachedLocally, false);
    assert.equal(backOnline.location, 'stream');
    assert.equal(isBookOffline(backOnline), false);
    assert.equal(backOnline.progress, 42);
    assert.equal(backOnline.statusLabel, '42% READ');
    assert.equal(backOnline.sourceUrl, sampleRelease.downloadUrl);
    assert.equal(backOnline.localFilePath, undefined);
  });
});

describe('librarySync Cloud Library merge & restore', () => {
  it('restores cloud-only items as Online and preserves local Offline status & higher progress', () => {
    const localOffline = toggleBookToOffline({
      ...createStreamLibraryBook(sampleDiscover, sampleRelease),
      progress: 60,
      statusLabel: '60% READ',
    });

    const cloudRows: NocturneLibraryItem[] = [
      {
        id: 'uuid-1',
        user_id: 'user-1',
        item_key: 'se-dune',
        title: 'Dune',
        author: 'Frank Herbert',
        cover_url: 'https://example.com/dune.jpg',
        media_type: 'book',
        format: 'EPUB',
        source_id: 'standard-ebooks',
        source_url: sampleRelease.downloadUrl ?? null,
        series_id: null,
        metadata: { progress: 35 },
        added_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-02T00:00:00.000Z',
      },
      {
        id: 'uuid-2',
        user_id: 'user-1',
        item_key: 'lv-frankenstein',
        title: 'Frankenstein',
        author: 'Mary Shelley',
        cover_url: null,
        media_type: 'audiobook',
        format: 'MP3',
        source_id: 'librivox',
        source_url: 'https://librivox.org/rss/123',
        series_id: null,
        metadata: {
          progress: 75,
          currentSeconds: 1800,
          audioRssUrl: 'https://librivox.org/rss/123',
        },
        added_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-03T00:00:00.000Z',
      },
    ];

    const merged = mergeLibraryWithCloud([localOffline], cloudRows);
    assert.equal(merged.length, 2);

    const dune = merged.find((b) => b.id === 'se-dune');
    assert.ok(dune);
    assert.equal(dune.cachedLocally, true);
    assert.equal(dune.storageMode, 'offline');
    assert.equal(dune.progress, 60);

    const frank = merged.find((b) => b.id === 'lv-frankenstein');
    assert.ok(frank);
    assert.equal(frank.kind, 'audiobook');
    assert.equal(frank.cachedLocally, false);
    assert.equal(frank.storageMode, 'stream');
    assert.equal(frank.progress, 75);
    assert.equal(frank.currentSeconds, 1800);
    assert.equal(frank.audioRssUrl, 'https://librivox.org/rss/123');
  });

  it('round-trips LibraryBook -> cloud input -> LibraryBook without heavy chapters', () => {
    const book = createStreamLibraryBook(sampleDiscover, sampleRelease);
    const input = libraryBookToCloudInput(book);
    assert.equal(input.item_key, 'se-dune');
    assert.equal(input.source_url, sampleRelease.downloadUrl);

    const restored = cloudRowToLibraryBook({
      id: 'uuid-3',
      user_id: 'user-1',
      item_key: input.item_key,
      title: input.title,
      author: input.author ?? 'Unknown',
      cover_url: input.cover_url ?? null,
      media_type: input.media_type ?? 'book',
      format: input.format ?? null,
      source_id: input.source_id ?? null,
      source_url: input.source_url ?? null,
      series_id: input.series_id ?? null,
      metadata: input.metadata ?? {},
      added_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(restored.id, book.id);
    assert.equal(restored.title, book.title);
    assert.equal(restored.storageMode, 'stream');
  });
});

describe('librarySync Delete from Library cleanup', () => {
  beforeEach(() => {
    clearAllDeletedLibraryTombstonesForTests();
  });

  it('removes item from library state and deletes local vault + cloud when signed in', async () => {
    const bookA = toggleBookToOffline(createStreamLibraryBook(sampleDiscover, sampleRelease));
    const bookB = createStreamLibraryBook(
      { ...sampleDiscover, id: 'se-foundation', title: 'Foundation' },
      sampleRelease
    );

    const vaultDeletedIds: string[] = [];
    const cloudDeletedIds: string[] = [];

    const res = await deleteLibraryItemCompletely([bookA, bookB], bookA.id, {
      isSignedIn: true,
      deleteLocalVault: async (id) => {
        vaultDeletedIds.push(id);
      },
      deleteCloudItem: async (id) => {
        cloudDeletedIds.push(id);
      },
    });

    assert.equal(res.removedBook?.id, bookA.id);
    assert.equal(res.updatedLibrary.length, 1);
    assert.equal(res.updatedLibrary[0].id, bookB.id);
    assert.ok(vaultDeletedIds.includes(bookA.id));
    assert.ok(vaultDeletedIds.includes(`vault-${bookA.id}`));
    assert.ok(cloudDeletedIds.includes(bookA.id));
    assert.equal(isLibraryBookDeletedTombstone(bookA), true);
    assert.equal(res.vaultDeleted, true);
    assert.equal(res.cloudDeleted, true);
  });

  it('skips cloud deletion when signed out while still cleaning local state and vault', async () => {
    const bookA = createStreamLibraryBook(sampleDiscover, sampleRelease);
    const vaultDeletedIds: string[] = [];
    const cloudDeletedIds: string[] = [];

    const stateOnly = removeBookFromLibraryState([bookA], 'missing-id');
    assert.equal(stateOnly.removedBook, null);
    assert.equal(stateOnly.updatedLibrary.length, 1);

    const res = await deleteLibraryItemCompletely([bookA], bookA.id, {
      isSignedIn: false,
      deleteLocalVault: async (id) => {
        vaultDeletedIds.push(id);
      },
      deleteCloudItem: async (id) => {
        cloudDeletedIds.push(id);
      },
    });

    assert.equal(res.updatedLibrary.length, 0);
    assert.ok(vaultDeletedIds.includes(bookA.id));
    assert.deepEqual(cloudDeletedIds, []);
    assert.equal(res.vaultDeleted, true);
    assert.equal(res.cloudDeleted, false);
  });

  it('prevents deleted items from being resurrected by cloud sync until explicitly re-added', async () => {
    const bookA = createStreamLibraryBook(sampleDiscover, sampleRelease);
    await deleteLibraryItemCompletely([bookA], bookA.id, {
      isSignedIn: false,
      deleteLocalVault: async () => {},
    });

    const cloudRow: NocturneLibraryItem = {
      id: 'uuid-deleted',
      user_id: 'user-1',
      item_key: bookA.id,
      title: bookA.title,
      author: bookA.author,
      cover_url: bookA.coverImageUrl ?? null,
      media_type: 'book',
      format: 'EPUB',
      source_id: 'standard-ebooks',
      source_url: bookA.sourceUrl ?? null,
      series_id: null,
      metadata: {},
      added_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
    };

    const afterSync = mergeLibraryWithCloud([], [cloudRow]);
    assert.equal(afterSync.length, 0);

    clearDeletedLibraryTombstone(bookA);
    const afterReAdd = mergeLibraryWithCloud([], [cloudRow]);
    assert.equal(afterReAdd.length, 1);
  });
});

describe('librarySync cross-source deduplication', () => {
  it('merges additions from multiple sources into one single card without duplicating', () => {
    const fromOpenLibrary = createStreamLibraryBook(
      {
        ...sampleDiscover,
        id: 'ol-dune',
        sourceId: 'openlibrary',
        sourceName: 'Open Library',
        coverImageUrl: 'https://covers.openlibrary.org/b/id/999-L.jpg',
      },
      { ...sampleRelease, sourceId: 'openlibrary', sourceName: 'Open Library' }
    );
    const fromGutenberg = {
      ...createStreamLibraryBook(
        {
          ...sampleDiscover,
          id: 'gutenberg-dune',
          title: 'Dune (Unabridged)',
          sourceId: 'gutenberg',
          sourceName: 'Project Gutenberg',
          coverImageUrl: undefined,
        },
        { ...sampleRelease, sourceId: 'gutenberg', sourceName: 'Project Gutenberg' }
      ),
      progress: 40,
      cachedLocally: true,
      storageMode: 'offline' as const,
      location: 'local' as const,
    };

    const first = upsertLibraryBook([], fromOpenLibrary);
    assert.equal(first.updatedLibrary.length, 1);
    assert.equal(first.merged, false);

    const second = upsertLibraryBook(first.updatedLibrary, fromGutenberg);
    assert.equal(second.updatedLibrary.length, 1);
    assert.equal(second.merged, true);
    assert.equal(second.savedBook.coverImageUrl, 'https://covers.openlibrary.org/b/id/999-L.jpg');
    assert.equal(second.savedBook.progress, 40);
    assert.equal(second.savedBook.cachedLocally, true);

    // Distinct media kind (audiobook vs ebook) stays separate
    const audioDune = createStreamLibraryBook(
      {
        ...sampleDiscover,
        id: 'lv-dune-audio',
        kind: 'audiobook',
        format: 'M4B',
      },
      { ...sampleRelease, format: 'M4B' }
    );
    const third = upsertLibraryBook(second.updatedLibrary, audioDune);
    assert.equal(third.updatedLibrary.length, 2);

    // dedupeLibraryBooks collapses alias matches too
    const mangaA = createStreamLibraryBook({
      ...sampleDiscover,
      id: 'md-solo',
      title: 'Solo Leveling',
      kind: 'manga',
      format: 'CBZ',
      aliases: ['Ore dake Level Up na Ken'],
    });
    const mangaB = createStreamLibraryBook({
      ...sampleDiscover,
      id: 'wc-solo',
      title: 'Ore dake Level Up na Ken',
      kind: 'manga',
      format: 'CBZ',
    });
    const deduped = dedupeLibraryBooks([mangaA, mangaB]);
    assert.equal(deduped.length, 1);
  });
});

describe('audiobook streaming metadata resolution', () => {
  it('omits HTML archive.org/details and RSS URLs from streamUrl while keeping archiveIdentifier & audioRssUrl', () => {
    const lvSource: SearchSource = {
      id: 'librivox',
      name: 'LibriVox',
      subtitle: 'Public Domain Audiobooks',
      tier: 'direct',
      priority: 1,
      protocol: 'API',
      url: 'https://librivox.org/api/feed/audiobooks',
      enabled: true,
      mediaTypes: ['audiobooks'],
      status: 'online',
      latencyMs: 120,
    };

    const lvDiscover = mapSourceResultToDiscoverItem(
      {
        id: 'librivox-ia-sherlock_holmes',
        sourceId: 'librivox',
        sourceName: 'LibriVox',
        title: 'The Adventures of Sherlock Holmes',
        author: 'Arthur Conan Doyle',
        category: 'audiobooks',
        kind: 'audiobook',
        format: 'MP3',
        externalId: 'sherlock_holmes_librivox',
        pageUrl: 'https://archive.org/details/sherlock_holmes_librivox',
        audioRssUrl: 'https://librivox.org/rss/456',
      },
      lvSource
    );

    assert.equal(lvDiscover.releases?.[0]?.archiveIdentifier, 'sherlock_holmes_librivox');
    assert.equal(lvDiscover.releases?.[0]?.downloadUrl, undefined);

    const streamBook = createStreamLibraryBook(lvDiscover, lvDiscover.releases?.[0]);
    assert.equal(streamBook.kind, 'audiobook');
    assert.equal(streamBook.streamUrl, undefined);
    assert.equal(streamBook.audioRssUrl, 'https://librivox.org/rss/456');
    assert.equal(streamBook.archiveIdentifier, 'sherlock_holmes_librivox');

    const rawHtmlAudioBook = createStreamLibraryBook(
      {
        ...lvDiscover,
        downloadUrl: 'https://archive.org/details/sherlock_holmes_librivox',
      },
      {
        ...lvDiscover.releases![0],
        downloadUrl: 'https://archive.org/details/sherlock_holmes_librivox',
      }
    );
    assert.equal(rawHtmlAudioBook.streamUrl, undefined);
  });
});
